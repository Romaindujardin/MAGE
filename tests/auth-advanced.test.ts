// Tests d'intégration des fonctions de sécurité avancées :
// - TOTP (activation, connexion en deux étapes, rejeu, codes de secours) ;
// - sessions serveur révocables (liste, révocation ciblée, globale, logout) ;
// - « Remember Me » rotatif avec détection de vol ;
// - journal d'audit chaîné ;
// - CSP bloquante en production, no-store, CSRF/CORS.
import "./shims";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { TEST_SERVER } from "./shims";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totp,
  verifyTotp,
} from "../server/lib/totp.js";
import {
  CSP_DIRECTIVES,
  resolveCspMode,
} from "../server/lib/securityHeaders.js";
import { verifyAuditChain } from "../server/services/auditService.js";

const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const setupHeaders = { "X-Setup-Token": TEST_SERVER.setupToken };
const base = TEST_SERVER.baseUrl;

const rawSetCookies = (response: Response): string[] => {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  if (typeof headers.getSetCookie === "function") {
    return headers.getSetCookie();
  }
  const single = response.headers.get("set-cookie");
  return single ? [single] : [];
};

const findCookie = (response: Response, name: string): string => {
  for (const header of rawSetCookies(response)) {
    const pair = header.split(";")[0].trim();
    if (pair.startsWith(`${name}=`)) return pair;
  }
  return "";
};

const jsonRequest = (
  method: string,
  payload: unknown,
  cookie = "",
  extraHeaders: Record<string, string> = {},
): RequestInit => ({
  method,
  headers: {
    "Content-Type": "application/json",
    ...(cookie ? { Cookie: cookie } : { Cookie: "" }),
    ...extraHeaders,
  },
  body: JSON.stringify(payload),
});

const call = (
  pathname: string,
  method: string,
  payload: unknown,
  cookie = "",
  extraHeaders: Record<string, string> = {},
) =>
  fetch(
    `${base}${pathname}`,
    jsonRequest(method, payload, cookie, extraHeaders),
  );

const createAccount = async (username: string, password: string) => {
  const response = await call("/api/mage/auth/setup", "POST", {
    username,
    password,
  }, "", setupHeaders);
  expect(response.status).toBe(201);
  return response;
};

const login = async (username: string, password: string, rememberMe = false) => {
  const response = await call("/api/mage/auth/verify", "POST", {
    username,
    password,
    rememberMe,
  });
  return response;
};

describe("TOTP et codes de secours", () => {
  it("encode/décode le base32 et refuse un code TOTP rejoué", () => {
    const secret = generateTotpSecret();
    expect(base32Decode(base32Encode(Buffer.from("MAGE"))).toString()).toBe(
      "MAGE",
    );
    const code = totp(secret);
    expect(totp(secret)).toBe(code);
    const check = verifyTotp(secret, code);
    expect(check.valid).toBe(true);
    expect(check.counter).not.toBeNull();
    // Un code déjà consommé (compteur <= lastUsedCounter) est refusé.
    expect(
      verifyTotp(secret, code, { lastUsedCounter: check.counter }).valid,
    ).toBe(false);
    expect(verifyTotp(secret, "000000").valid).toBe(false);
  });

  it("active le 2FA, exige le second facteur à la connexion et gère les codes de secours", async () => {
    const username = `TwoFa_${suffix}`;
    const password = `TwoFa-Password-${suffix}-123!`;
    const created = await createAccount(username, password);
    const sessionCookie = findCookie(created, "mage_session");
    expect(sessionCookie).toContain("mage_session=");

    const before = await fetch(`${base}/api/mage/auth/2fa/status`, {
      headers: { Cookie: sessionCookie },
    });
    expect(before.status).toBe(200);
    expect(await before.json()).toEqual({
      enabled: false,
      pending: false,
      recoveryCodesRemaining: 0,
    });

    const setup = await call("/api/mage/auth/2fa/setup", "POST", {}, sessionCookie);
    expect(setup.status).toBe(200);
    const setupBody = (await setup.json()) as {
      secret: string;
      otpauthUrl: string;
    };
    expect(setupBody.secret).toMatch(/^[A-Z2-7]+$/);
    expect(setupBody.otpauthUrl).toContain("otpauth://totp/");
    expect(setupBody.otpauthUrl).toContain(encodeURIComponent("MAGE"));

    const enableCode = totp(setupBody.secret);
    const enabled = await call(
      "/api/mage/auth/2fa/enable",
      "POST",
      { code: enableCode },
      sessionCookie,
    );
    expect(enabled.status).toBe(200);
    const enabledBody = (await enabled.json()) as {
      success: boolean;
      recoveryCodes: string[];
    };
    expect(enabledBody.success).toBe(true);
    expect(enabledBody.recoveryCodes).toHaveLength(10);
    expect(enabledBody.recoveryCodes[0]).toMatch(/^[A-Z2-7]{5}-[A-Z2-7]{5}$/);

    // Le mot de passe seul ne crée plus de session : un challenge est renvoyé.
    const passwordOnly = await login(username, password);
    expect(passwordOnly.status).toBe(200);
    const challengeBody = (await passwordOnly.json()) as {
      mfaRequired: boolean;
      challenge: string;
    };
    expect(challengeBody.mfaRequired).toBe(true);
    expect(findCookie(passwordOnly, "mage_session")).toBe("");

    // Code TOTP valide (compteur suivant pour éviter le rejeu de l'activation).
    const loginCode = totp(setupBody.secret, { now: Date.now() + 30_000 });
    const mfaOk = await call("/api/mage/auth/mfa/verify", "POST", {
      challenge: challengeBody.challenge,
      code: loginCode,
    });
    expect(mfaOk.status).toBe(200);
    const mfaBody = (await mfaOk.json()) as { success: boolean; method: string };
    expect(mfaBody.success).toBe(true);
    expect(mfaBody.method).toBe("totp");
    const mfaCookie = findCookie(mfaOk, "mage_session");
    expect(mfaCookie).toContain("mage_session=");

    const me = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: mfaCookie },
    });
    expect(await me.json()).toEqual({
      authenticated: true,
      username,
    });

    // Rejeu du même code TOTP : refusé.
    const replayChallenge = await login(username, password);
    const replayBody = (await replayChallenge.json()) as { challenge: string };
    const replay = await call("/api/mage/auth/mfa/verify", "POST", {
      challenge: replayBody.challenge,
      code: loginCode,
    });
    expect(replay.status).toBe(401);
    expect((await replay.json()).code).toBe("MFA_INVALID");

    // Code de secours à usage unique.
    const recoveryCode = enabledBody.recoveryCodes[0];
    const recoveryChallenge = await login(username, password);
    const recoveryChallengeBody = (await recoveryChallenge.json()) as {
      challenge: string;
    };
    const recoveryOk = await call("/api/mage/auth/mfa/verify", "POST", {
      challenge: recoveryChallengeBody.challenge,
      code: recoveryCode,
    });
    expect(recoveryOk.status).toBe(200);
    expect((await recoveryOk.json()).method).toBe("recovery_code");

    const recoveryReuseChallenge = await login(username, password);
    const recoveryReuseBody = (await recoveryReuseChallenge.json()) as {
      challenge: string;
    };
    const recoveryReuse = await call("/api/mage/auth/mfa/verify", "POST", {
      challenge: recoveryReuseBody.challenge,
      code: recoveryCode,
    });
    expect(recoveryReuse.status).toBe(401);

    const statusAfter = await fetch(`${base}/api/mage/auth/2fa/status`, {
      headers: { Cookie: mfaCookie },
    });
    expect(await statusAfter.json()).toEqual({
      enabled: true,
      pending: false,
      recoveryCodesRemaining: 9,
    });

    // Désactivation : mot de passe + code de secours restant.
    const disable = await call(
      "/api/mage/auth/2fa/disable",
      "POST",
      { password, code: enabledBody.recoveryCodes[1] },
      mfaCookie,
    );
    expect(disable.status).toBe(200);
    expect(await disable.json()).toEqual({ success: true });

    const afterDisable = await login(username, password);
    expect(afterDisable.status).toBe(200);
    expect((await afterDisable.json()).success).toBe(true);
  });
});

describe("sessions serveur et révocation", () => {
  it("liste, révoque une session distante, révoque tout et refuse un cookie logout", async () => {
    const username = `Sessions_${suffix}`;
    const password = `Sessions-Password-${suffix}-123!`;
    const created = await createAccount(username, password);
    const session1 = findCookie(created, "mage_session");

    const secondLogin = await login(username, password);
    expect(secondLogin.status).toBe(200);
    const session2 = findCookie(secondLogin, "mage_session");
    expect(session2).not.toBe(session1);

    const list = await fetch(`${base}/api/mage/auth/sessions`, {
      headers: { Cookie: session1 },
    });
    expect(list.status).toBe(200);
    const sessions = (await list.json()).sessions as Array<{
      id: string;
      current: boolean;
    }>;
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    expect(sessions.filter((session) => session.current)).toHaveLength(1);
    const remote = sessions.find((session) => !session.current);
    expect(remote).toBeTruthy();

    const revokeRemote = await fetch(
      `${base}/api/mage/auth/sessions/${remote!.id}`,
      { method: "DELETE", headers: { Cookie: session1 } },
    );
    expect(revokeRemote.status).toBe(200);

    const me2 = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: session2 },
    });
    expect(await me2.json()).toEqual({ authenticated: false, username: null });

    const revokeAll = await fetch(`${base}/api/mage/auth/sessions/revoke-all`, {
      method: "POST",
      headers: { Cookie: session1, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(revokeAll.status).toBe(200);
    const me1 = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: session1 },
    });
    expect(await me1.json()).toEqual({ authenticated: false, username: null });

    // Un logout révoque aussi la session côté serveur, pas seulement le cookie.
    const thirdLogin = await login(username, password);
    const session3 = findCookie(thirdLogin, "mage_session");
    expect(session3).toContain("mage_session=");
    const logout = await fetch(`${base}/api/mage/auth/logout`, {
      method: "POST",
      headers: { Cookie: session3, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(logout.status).toBe(200);
    const me3 = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: session3 },
    });
    expect(await me3.json()).toEqual({ authenticated: false, username: null });

    const audit = await fetch(`${base}/api/mage/auth/audit`, {
      headers: { Cookie: session1 },
    });
    // La session 1 a été révoquée par revoke-all : l'audit exige une session.
    expect(audit.status).toBe(401);

    const freshLogin = await login(username, password);
    const freshCookie = findCookie(freshLogin, "mage_session");
    const auditRes = await fetch(`${base}/api/mage/auth/audit`, {
      headers: { Cookie: freshCookie },
    });
    expect(auditRes.status).toBe(200);
    const events = (await auditRes.json()).events as Array<{ action: string }>;
    const actions = events.map((event) => event.action);
    expect(actions).toContain("auth.login");
    expect(actions).toContain("auth.session_revoked");
    expect(actions).toContain("auth.sessions_revoked_all");
    expect(actions).toContain("auth.logout");

    const db = new Database(TEST_SERVER.dbPath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      expect(verifyAuditChain(db)).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe("Remember Me rotatif et détection de vol", () => {
  it("tourne le jeton à chaque usage, stocke un hash et révoque la famille en cas de rejeu", async () => {
    const username = `Remember_${suffix}`;
    const password = `Remember-Password-${suffix}-123!`;
    const created = await createAccount(username, password);
    const setupCookie = findCookie(created, "mage_session");
    expect(setupCookie).toContain("mage_session=");

    const logged = await login(username, password, true);
    expect(logged.status).toBe(200);
    const remember1 = findCookie(logged, "mage_remember");
    expect(remember1).toContain("mage_remember=");
    const rememberHeaders = rawSetCookies(logged).filter((header) =>
      header.startsWith("mage_remember="),
    );
    const rememberHeader = rememberHeaders[0] || "";
    expect(rememberHeader).toMatch(/HttpOnly/i);
    expect(rememberHeader).toMatch(/SameSite=Lax/i);

    // Seul le cookie Remember Me est envoyé (cookie de session absent/expiré).
    const rotated1 = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remember1 },
    });
    expect(await rotated1.json()).toEqual({
      authenticated: true,
      username,
    });
    const sessionA = findCookie(rotated1, "mage_session");
    const remember2 = findCookie(rotated1, "mage_remember");
    expect(sessionA).toContain("mage_session=");
    expect(remember2).toContain("mage_remember=");
    expect(remember2).not.toBe(remember1);

    // Deuxième rotation normale avec le nouveau jeton.
    const rotated2 = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remember2 },
    });
    expect(await rotated2.json()).toEqual({
      authenticated: true,
      username,
    });
    const sessionB = findCookie(rotated2, "mage_session");
    const remember3 = findCookie(rotated2, "mage_remember");
    expect(sessionB).toContain("mage_session=");
    expect(remember3).toContain("mage_remember=");
    expect(remember3).not.toBe(remember2);

    // Rejeu d'un ancien jeton : toute la famille est révoquée.
    const theft = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remember2 },
    });
    expect(await theft.json()).toEqual({
      authenticated: false,
      username: null,
    });
    expect(rawSetCookies(theft).some((header) => header.startsWith("mage_remember=;"))).toBe(true);

    const sessionBRevoked = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: sessionB },
    });
    expect(await sessionBRevoked.json()).toEqual({
      authenticated: false,
      username: null,
    });
    const remember3Revoked = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remember3 },
    });
    expect(await remember3Revoked.json()).toEqual({
      authenticated: false,
      username: null,
    });

    const db = new Database(TEST_SERVER.dbPath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      const row = db
        .prepare(
          "SELECT secret_hash FROM remember_tokens WHERE username = ? ORDER BY created_at DESC LIMIT 1",
        )
        .get(username) as { secret_hash: string } | undefined;
      expect(row?.secret_hash).toMatch(/^[a-f0-9]{64}$/);
      const rawSecret = decodeURIComponent(remember3.split("=")[1] || "").split(".").pop();
      expect(row?.secret_hash).not.toBe(rawSecret);
      const theftAudit = db
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE username = ? AND action = ?",
        )
        .get(username, "auth.remember_theft_detected") as { count: number };
      expect(theftAudit.count).toBeGreaterThanOrEqual(1);
    } finally {
      db.close();
    }
  });

  it("révoque les autres sessions et jetons Remember Me à l'activation de la 2FA", async () => {
    const username = `TwoFaRevoke_${suffix}`;
    const password = `TwoFaRevoke-Password-${suffix}-123!`;
    const created = await createAccount(username, password);
    const ownerSession = findCookie(created, "mage_session");

    const remoteLogin = await login(username, password, true);
    expect(remoteLogin.status).toBe(200);
    const remoteSession = findCookie(remoteLogin, "mage_session");
    const remember = findCookie(remoteLogin, "mage_remember");
    expect(remoteSession).toContain("mage_session=");
    expect(remember).toContain("mage_remember=");

    const setup = await call("/api/mage/auth/2fa/setup", "POST", {}, ownerSession);
    expect(setup.status).toBe(200);
    const setupBody = (await setup.json()) as { secret: string };
    const enabled = await call(
      "/api/mage/auth/2fa/enable",
      "POST",
      { code: totp(setupBody.secret) },
      ownerSession,
    );
    expect(enabled.status).toBe(200);
    const enabledBody = (await enabled.json()) as {
      success: boolean;
      recoveryCodes: string[];
      revokedOtherSessions: number;
      revokedRememberTokens: number;
    };
    expect(enabledBody.success).toBe(true);
    expect(enabledBody.revokedOtherSessions).toBeGreaterThanOrEqual(1);
    expect(enabledBody.revokedRememberTokens).toBeGreaterThanOrEqual(1);

    // La session courante reste valide ; la session distante et le jeton
    // Remember Me émis avant l'activation sont révoqués.
    const ownerMe = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: ownerSession },
    });
    expect(await ownerMe.json()).toEqual({
      authenticated: true,
      username,
    });
    const remoteMe = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remoteSession },
    });
    expect(await remoteMe.json()).toEqual({
      authenticated: false,
      username: null,
    });
    const rememberMe = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: remember },
    });
    expect(await rememberMe.json()).toEqual({
      authenticated: false,
      username: null,
    });

    // Même avec rememberMe demandé, la connexion MFA n'émet pas de cookie
    // Remember Me : le second facteur ne doit pas être contournable.
    const challenge = await login(username, password, true);
    const challengeBody = (await challenge.json()) as { challenge: string };
    const mfa = await call(
      "/api/mage/auth/mfa/verify",
      "POST",
      {
        challenge: challengeBody.challenge,
        code: totp(setupBody.secret, { now: Date.now() + 30_000 }),
        rememberMe: true,
      },
    );
    expect(mfa.status).toBe(200);
    expect(findCookie(mfa, "mage_remember")).toBe("");
  });
});

describe("CSP bloquante, no-store et CSRF/CORS", () => {
  it("active la CSP bloquante par défaut en production sans script inline", () => {
    expect(resolveCspMode({ NODE_ENV: "production" })).toBe("enforce");
    expect(
      resolveCspMode({ NODE_ENV: "production", CSP_MODE: "report-only" }),
    ).toBe("report-only");
    expect(resolveCspMode({ NODE_ENV: "test" })).toBe("report-only");
    expect(CSP_DIRECTIVES["script-src"]).toEqual(["'self'"]);
  });

  it("marque les réponses API no-store et refuse les requêtes CSRF", async () => {
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(health.headers.get("cache-control")).toBe("no-store");

    const evilOrigin = await call(
      "/api/mage/auth/verify",
      "POST",
      { username: "CsrfUser", password: "x" },
      "",
      { Origin: "https://evil.example.com" },
    );
    expect(evilOrigin.status).toBe(403);
    expect((await evilOrigin.json()).code).toBe("CSRF_BLOCKED");

    const crossSite = await call(
      "/api/mage/auth/verify",
      "POST",
      { username: "CsrfUser", password: "x" },
      "",
      { "Sec-Fetch-Site": "cross-site" },
    );
    expect(crossSite.status).toBe(403);

    const evilReferer = await call(
      "/api/mage/auth/verify",
      "POST",
      { username: "CsrfUser", password: "x" },
      "",
      { Referer: "https://evil.example.com/page" },
    );
    expect(evilReferer.status).toBe(403);
  });
});
