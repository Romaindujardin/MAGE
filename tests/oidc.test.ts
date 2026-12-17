// Tests du SSO OIDC avec un fournisseur local simulé : découverte, PKCE,
// échange de code, vérification JWT RS256, nonce/état et création de session.
import "./shims";
import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { setUserPassword } from "../server/services/authService.js";
import { enableTotp, startTotpSetup } from "../server/services/twoFactorService.js";
import { totp } from "../server/lib/totp.js";
import { getSessionUser } from "../server/lib/session.js";
import { validateAuthSession } from "../server/services/sessionService.js";
import {
  resolveOidcConfig,
  verifyIdTokenSignature,
} from "../server/services/oidcService.js";
import { createMcpRouter } from "../server/routes/mcp.js";

const listen = (server: http.Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve(port);
    });
  });

const close = (server: http.Server) =>
  new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );

const cookieHeaderFrom = (response: Response, name: string): string => {
  const header = getSetCookies(response).find((value) =>
    value.startsWith(`${name}=`),
  );
  return header ? header.split(";")[0] : "";
};

const getSetCookies = (response: Response): string[] => {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
};

describe("SSO OIDC", () => {
  it("se configure via l'environnement et refuse une signature altérée", () => {
    expect(resolveOidcConfig({}).enabled).toBe(false);
    const config = resolveOidcConfig({
      OIDC_ISSUER: "https://id.example.com/",
      OIDC_CLIENT_ID: "client",
      OIDC_CLIENT_SECRET: "secret",
      APP_URL: "https://mage.example.com",
    });
    expect(config.enabled).toBe(true);
    expect(config.issuer).toBe("https://id.example.com");
    expect(config.redirectUri).toBe(
      "https://mage.example.com/api/oidc/callback",
    );
  });

  it("parcourt le flux complet avec un fournisseur OIDC simulé et refuse mauvais état/nonce", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const publicJwk = publicKey.export({ format: "jwk" }) as Record<
      string,
      unknown
    >;
    publicJwk.kid = "test-key";
    publicJwk.use = "sig";
    publicJwk.alg = "RS256";

    let mockBase = "";
    let expectedNonce = "";
    let expectedChallenge = "";
    let nonceOverride: string | null = null;
    let claimUsername = "OidcUser";

    const signIdToken = (claims: Record<string, unknown>): string => {
      const header = Buffer.from(
        JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key" }),
      ).toString("base64url");
      const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const signature = crypto
        .sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey)
        .toString("base64url");
      return `${header}.${payload}.${signature}`;
    };

    const mockProvider = http.createServer((req, res) => {
      const url = new URL(req.url || "/", mockBase || "http://127.0.0.1");
      if (url.pathname === "/.well-known/openid-configuration") {
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            issuer: mockBase,
            authorization_endpoint: `${mockBase}/authorize`,
            token_endpoint: `${mockBase}/token`,
            jwks_uri: `${mockBase}/jwks`,
            response_types_supported: ["code"],
            id_token_signing_alg_values_supported: ["RS256"],
            token_endpoint_auth_methods_supported: ["client_secret_basic"],
          }),
        );
        return;
      }
      if (url.pathname === "/jwks") {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ keys: [publicJwk] }));
        return;
      }
      if (url.pathname === "/token") {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const params = new URLSearchParams(Buffer.concat(chunks).toString());
          const verifier = params.get("code_verifier") || "";
          const computed = crypto
            .createHash("sha256")
            .update(verifier)
            .digest("base64url");
          const basicOk = String(req.headers.authorization || "").startsWith(
            "Basic ",
          );
          if (
            params.get("code") !== "mock-auth-code" ||
            computed !== expectedChallenge ||
            params.get("redirect_uri") !==
              "https://mage.test/api/oidc/callback" ||
            !basicOk
          ) {
            res.statusCode = 400;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "invalid_grant" }));
            return;
          }
          const now = Math.floor(Date.now() / 1000);
          const idToken = signIdToken({
            iss: mockBase,
            aud: "mage-oidc-client",
            sub: "sub-oidc-123",
            preferred_username: claimUsername,
            email: "oidc@example.com",
            nonce: nonceOverride ?? expectedNonce,
            iat: now,
            exp: now + 300,
          });
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              access_token: "mock-access-token",
              token_type: "Bearer",
              id_token: idToken,
            }),
          );
        });
        return;
      }
      res.statusCode = 404;
      res.end("not found");
    });

    const mockPort = await listen(mockProvider);
    mockBase = `http://127.0.0.1:${mockPort}`;

    const db = new Database(":memory:");
    initializeMageSchema(db);
    setUserPassword(db, "OidcUser", "Oidc-Password-123!");
    setUserPassword(db, "OidcAutre", "Oidc-Password-123!");

    const env: Record<string, string | undefined> = {
      OIDC_ISSUER: mockBase,
      OIDC_CLIENT_ID: "mage-oidc-client",
      OIDC_CLIENT_SECRET: "oidc-client-secret",
      OIDC_REDIRECT_URI: "https://mage.test/api/oidc/callback",
      APP_URL: "https://mage.test",
    };
    const app = express();
    // Simule le middleware de session global de server.js pour /api/oidc/link.
    app.use((req, _res, next) => {
      const testUser = req.header("x-test-user");
      if (testUser) {
        (req as unknown as { sessionUser?: string }).sessionUser = testUser;
      }
      next();
    });
    app.use(createMcpRouter({ db, env, appUrl: "https://mage.test" }));
    const appServer = http.createServer(app);
    const appPort = await listen(appServer);
    const appBase = `http://127.0.0.1:${appPort}`;

    let stateCookie = "";
    const startLogin = async () => {
      const response = await fetch(`${appBase}/api/oidc/login`, {
        redirect: "manual",
      });
      expect(response.status).toBe(302);
      const stateCookieHeader = getSetCookies(response).find((header) =>
        header.startsWith("mage_oidc_state="),
      );
      expect(stateCookieHeader).toBeTruthy();
      expect(stateCookieHeader).toMatch(/HttpOnly/i);
      stateCookie = (stateCookieHeader || "").split(";")[0];
      const location = response.headers.get("location") || "";
      expect(location.startsWith(`${mockBase}/authorize`)).toBe(true);
      const url = new URL(location);
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("client_id")).toBe("mage-oidc-client");
      expect(url.searchParams.get("redirect_uri")).toBe(
        "https://mage.test/api/oidc/callback",
      );
      expect(url.searchParams.get("scope")).toContain("openid");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toMatch(
        /^[A-Za-z0-9_-]{43}$/,
      );
      expectedNonce = url.searchParams.get("nonce") || "";
      expectedChallenge = url.searchParams.get("code_challenge") || "";
      expect(expectedNonce).toBeTruthy();
      return url.searchParams.get("state") || "";
    };

    try {
      const status = await fetch(`${appBase}/api/oidc/status`);
      expect(status.status).toBe(200);
      expect(await status.json()).toEqual({ enabled: true });

      // State valide mais sans le cookie de liaison au navigateur : refusé
      // (protège contre le login CSRF / session swap OIDC).
      const missingCookieState = await startLogin();
      const missingCookie = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(missingCookieState)}`,
        { headers: { Accept: "application/json" } },
      );
      expect(missingCookie.status).toBe(400);
      expect((await missingCookie.json()).error).toBe("invalid_state");

      // Mauvais état : refusé, le state légitime n'est pas consommé.
      const validState = await startLogin();
      const badState = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=inconnu`,
        { headers: { Accept: "application/json", Cookie: stateCookie } },
      );
      expect(badState.status).toBe(400);
      expect((await badState.json()).error).toBe("invalid_state");

      // Mauvais nonce : le jeton est signé mais refusé.
      nonceOverride = "mauvais-nonce";
      const nonceCallback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(validState)}`,
        { headers: { Accept: "application/json", Cookie: stateCookie } },
      );
      expect(nonceCallback.status).toBe(400);
      expect((await nonceCallback.json()).error).toBe("invalid_nonce");
      nonceOverride = null;

      // Profil MAGE inconnu : refusé.
      const unknownState = await startLogin();
      claimUsername = "ProfilOidcInconnu";
      const unknownProfile = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(unknownState)}`,
        { headers: { Accept: "application/json", Cookie: stateCookie } },
      );
      expect(unknownProfile.status).toBe(403);
      expect((await unknownProfile.json()).error).toBe("profile_not_found");
      claimUsername = "OidcUser";

      // Connexion OIDC sans identité liée : refusée, aucune écriture, aucune session.
      const unlinkedState = await startLogin();
      const unlinked = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(unlinkedState)}`,
        {
          redirect: "manual",
          headers: { Cookie: stateCookie, Accept: "application/json" },
        },
      );
      expect(unlinked.status).toBe(403);
      expect((await unlinked.json()).error).toBe("identity_not_linked");
      expect(
        getSetCookies(unlinked).some((header) =>
          header.startsWith("mage_session="),
        ),
      ).toBe(false);
      expect(
        (
          db
            .prepare("SELECT COUNT(*) AS count FROM oidc_identities")
            .get() as { count: number }
        ).count,
      ).toBe(0);

      // Liaison explicite : session obligatoire.
      const linkWithoutSession = await fetch(`${appBase}/api/oidc/link`, {
        redirect: "manual",
      });
      expect(linkWithoutSession.status).toBe(401);
      expect((await linkWithoutSession.json()).code).toBe("AUTH_REQUIRED");

      const startLink = async (sessionUser: string) => {
        const response = await fetch(`${appBase}/api/oidc/link`, {
          redirect: "manual",
          headers: { "x-test-user": sessionUser },
        });
        expect(response.status).toBe(302);
        const stateHeader = getSetCookies(response).find((header) =>
          header.startsWith("mage_oidc_state="),
        );
        const linkHeader = getSetCookies(response).find((header) =>
          header.startsWith("mage_oidc_link="),
        );
        expect(stateHeader).toBeTruthy();
        expect(stateHeader).toMatch(/HttpOnly/i);
        expect(linkHeader).toBeTruthy();
        expect(linkHeader).toMatch(/HttpOnly/i);
        const location = response.headers.get("location") || "";
        expect(location.startsWith(`${mockBase}/authorize`)).toBe(true);
        const url = new URL(location);
        expectedNonce = url.searchParams.get("nonce") || "";
        expectedChallenge = url.searchParams.get("code_challenge") || "";
        return {
          state: url.searchParams.get("state") || "",
          cookie: `${cookieHeaderFrom(response, "mage_oidc_state")}; ${cookieHeaderFrom(response, "mage_oidc_link")}`,
        };
      };

      // Liaison explicite : l'identité est enregistrée sans ouvrir de session.
      const linkFlow = await startLink("OidcUser");
      const linkCallback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(linkFlow.state)}`,
        {
          redirect: "manual",
          headers: { Cookie: linkFlow.cookie, "x-test-user": "OidcUser" },
        },
      );
      expect(linkCallback.status).toBe(302);
      expect(linkCallback.headers.get("location")).toBe("https://mage.test/");
      expect(
        getSetCookies(linkCallback).some((header) =>
          header.startsWith("mage_session="),
        ),
      ).toBe(false);
      const linkedIdentity = db
        .prepare(
          "SELECT subject, username, last_login_at FROM oidc_identities WHERE issuer = ? AND subject = ?",
        )
        .get(mockBase, "sub-oidc-123") as
        | { subject: string; username: string; last_login_at: string | null }
        | undefined;
      expect(linkedIdentity).toEqual({
        subject: "sub-oidc-123",
        username: "OidcUser",
        last_login_at: null,
      });
      const linkAudit = db
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE username = ? AND action = ? AND status = 'success'",
        )
        .get("OidcUser", "auth.oidc_linked") as { count: number };
      expect(linkAudit.count).toBeGreaterThanOrEqual(1);

      // Le cookie de liaison n'est valable que pour la session qui l'a émis.
      const sessionMismatch = await startLink("OidcAutre");
      const sessionMismatchCallback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(sessionMismatch.state)}`,
        {
          redirect: "manual",
          headers: {
            Cookie: sessionMismatch.cookie,
            "x-test-user": "OidcUser",
            Accept: "application/json",
          },
        },
      );
      expect(sessionMismatchCallback.status).toBe(401);
      expect((await sessionMismatchCallback.json()).error).toBe(
        "link_session_required",
      );

      // Un même sujet OIDC ne peut pas être lié à un second profil.
      claimUsername = "OidcAutre";
      const identityMismatch = await startLink("OidcAutre");
      const identityMismatchCallback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(identityMismatch.state)}`,
        {
          redirect: "manual",
          headers: {
            Cookie: identityMismatch.cookie,
            "x-test-user": "OidcAutre",
            Accept: "application/json",
          },
        },
      );
      expect(identityMismatchCallback.status).toBe(403);
      expect((await identityMismatchCallback.json()).error).toBe(
        "identity_mismatch",
      );
      expect(
        (
          db
            .prepare(
              "SELECT COUNT(*) AS count FROM oidc_identities WHERE username = ?",
            )
            .get("OidcAutre") as { count: number }
        ).count,
      ).toBe(0);
      claimUsername = "OidcUser";

      // Connexion normale après liaison : session + last_login_at + audit.
      const successState = await startLogin();
      const callback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(successState)}`,
        { redirect: "manual", headers: { Cookie: stateCookie } },
      );
      expect(callback.status).toBe(302);
      expect(callback.headers.get("location")).toBe("https://mage.test/");
      const sessionHeader = getSetCookies(callback).find((header) =>
        header.startsWith("mage_session="),
      );
      expect(sessionHeader).toBeTruthy();
      expect(sessionHeader).toMatch(/HttpOnly/i);
      expect(sessionHeader).toMatch(/SameSite=Lax/i);
      const cookie = (sessionHeader || "").split(";")[0];
      const sessionUser = getSessionUser({ headers: { cookie } });
      expect(sessionUser?.username).toBe("OidcUser");
      expect(
        validateAuthSession(db, {
          sessionId: sessionUser!.sessionId,
          username: sessionUser!.username,
          sessionVersion: sessionUser!.sessionVersion,
        }),
      ).toBeTruthy();
      const loginIdentity = db
        .prepare(
          "SELECT last_login_at FROM oidc_identities WHERE issuer = ? AND subject = ?",
        )
        .get(mockBase, "sub-oidc-123") as { last_login_at: string | null };
      expect(loginIdentity.last_login_at).toBeTruthy();
      const audit = db
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE username = ? AND action = ? AND status = 'success'",
        )
        .get("OidcUser", "auth.oidc_login") as { count: number };
      expect(audit.count).toBeGreaterThanOrEqual(1);

      // Un profil avec 2FA active ne peut pas contourner le second facteur via OIDC.
      const setup = startTotpSetup(db, "OidcUser");
      enableTotp(db, "OidcUser", totp(setup.secret));
      const lastLoginBeforeMfa = loginIdentity.last_login_at;
      const identityCountBeforeMfa = (
        db
          .prepare("SELECT COUNT(*) AS count FROM oidc_identities")
          .get() as { count: number }
      ).count;
      const mfaState = await startLogin();
      const mfaCallback = await fetch(
        `${appBase}/api/oidc/callback?code=mock-auth-code&state=${encodeURIComponent(mfaState)}`,
        { redirect: "manual", headers: { Cookie: stateCookie } },
      );
      expect(mfaCallback.status).toBe(302);
      expect(mfaCallback.headers.get("location")).toBe(
        "https://mage.test/?oidc_error=mfa_required",
      );
      expect(
        getSetCookies(mfaCallback).some((header) =>
          header.startsWith("mage_session="),
        ),
      ).toBe(false);
      const afterMfa = db
        .prepare(
          "SELECT last_login_at FROM oidc_identities WHERE issuer = ? AND subject = ?",
        )
        .get(mockBase, "sub-oidc-123") as { last_login_at: string | null };
      expect(afterMfa.last_login_at).toBe(lastLoginBeforeMfa);
      expect(
        (
          db
            .prepare("SELECT COUNT(*) AS count FROM oidc_identities")
            .get() as { count: number }
        ).count,
      ).toBe(identityCountBeforeMfa);

      // Refus explicite du fournisseur.
      const denied = await fetch(
        `${appBase}/api/oidc/callback?error=access_denied&state=peu-importe`,
        { headers: { Accept: "application/json" } },
      );
      expect(denied.status).toBe(400);
      expect((await denied.json()).error).toBe("access_denied");

      // Signature altérée refusée par le vérificateur.
      const config = resolveOidcConfig(env, { appUrl: "https://mage.test" });
      const now = Math.floor(Date.now() / 1000);
      const token = signIdToken({
        iss: mockBase,
        aud: "mage-oidc-client",
        sub: "sub-x",
        nonce: "n",
        iat: now,
        exp: now + 300,
      });
      const [h, p, s] = token.split(".");
      // On altère le premier caractère de la signature : modifier la fin
      // pourrait ne changer que les bits de bourrage base64url.
      const flipped = s.startsWith("A") ? "B" : "A";
      const tampered = `${h}.${p}.${flipped}${s.slice(1)}`;
      expect(() =>
        verifyIdTokenSignature(config, tampered, { keys: [publicJwk] }),
      ).toThrow();
    } finally {
      await close(appServer);
      await close(mockProvider);
      db.close();
    }
  });
});
