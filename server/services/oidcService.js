// SSO OIDC (authorization code + PKCE S256) sans dépendance externe.
// La configuration est lue à l'exécution ; les profils MAGE existants sont
// associés par le claim configuré (preferred_username par défaut).

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import { getUserCredential } from "./authService.js";

const STATE_TTL_MS = 10 * 60 * 1000;
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_STATES = 1000;

export class OidcError extends Error {
  constructor(message, { status = 400, code = "oidc_error" } = {}) {
    super(message);
    this.name = "OidcError";
    this.status = status;
    this.code = code;
  }
}

const normalizeIssuer = (value) => String(value || "").trim().replace(/\/+$/, "");

export const resolveOidcConfig = (
  env = process.env,
  { appUrl = null } = {},
) => {
  const issuer = normalizeIssuer(env.OIDC_ISSUER);
  const clientId = String(env.OIDC_CLIENT_ID || "").trim();
  const clientSecret = String(env.OIDC_CLIENT_SECRET || "").trim() || null;
  const baseApp = String(
    appUrl || env.APP_URL || "https://localhost:5173",
  ).replace(/\/+$/, "");
  const redirectUri =
    String(env.OIDC_REDIRECT_URI || "").trim() ||
    `${baseApp}/api/oidc/callback`;
  const scopes =
    String(env.OIDC_SCOPES || "").trim() || "openid profile email";
  const usernameClaim =
    String(env.OIDC_USERNAME_CLAIM || "").trim() || "preferred_username";
  return {
    enabled: Boolean(issuer && clientId),
    issuer,
    clientId,
    clientSecret,
    redirectUri,
    scopes,
    usernameClaim,
    appUrl: baseApp,
  };
};

const decodeJsonPart = (part) => {
  try {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  } catch {
    throw new OidcError("Jeton OIDC illisible", { code: "invalid_id_token" });
  }
};

export const verifyIdTokenSignature = (
  config,
  idToken,
  jwks,
  { now = Date.now() } = {},
) => {
  if (typeof idToken !== "string") {
    throw new OidcError("ID token manquant", { code: "invalid_id_token" });
  }
  const parts = idToken.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new OidcError("Format de jeton OIDC invalide", {
      code: "invalid_id_token",
    });
  }
  const header = decodeJsonPart(parts[0]);
  const payload = decodeJsonPart(parts[1]);
  const alg = String(header.alg || "");
  const data = Buffer.from(`${parts[0]}.${parts[1]}`);
  const signature = Buffer.from(parts[2], "base64url");

  if (alg === "HS256") {
    if (!config.clientSecret) {
      throw new OidcError("Algorithme HS256 sans secret client", {
        code: "invalid_id_token",
      });
    }
    const expected = crypto
      .createHmac("sha256", config.clientSecret)
      .update(data)
      .digest();
    if (
      expected.length !== signature.length ||
      !crypto.timingSafeEqual(expected, signature)
    ) {
      throw new OidcError("Signature du jeton OIDC invalide", {
        code: "invalid_id_token",
      });
    }
  } else if (alg === "RS256" || alg === "ES256") {
    const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
    const candidates = keys.filter((key) => {
      if (!key || key.kty === "oct") return false;
      if (header.kid && key.kid && key.kid !== header.kid) return false;
      if (key.alg && key.alg !== alg) return false;
      if (key.use && key.use !== "sig") return false;
      if (alg === "RS256" && key.kty !== "RSA") return false;
      if (alg === "ES256" && key.kty !== "EC") return false;
      return true;
    });
    if (candidates.length === 0) {
      throw new OidcError("Clé de signature OIDC introuvable", {
        code: "invalid_id_token",
      });
    }
    let verified = false;
    for (const jwk of candidates) {
      try {
        const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
        if (alg === "RS256") {
          verified = crypto.verify("RSA-SHA256", data, publicKey, signature);
        } else {
          verified = crypto.verify(
            "sha256",
            data,
            { key: publicKey, dsaEncoding: "ieee-p1363" },
            signature,
          );
        }
        if (verified) break;
      } catch {
        verified = false;
      }
    }
    if (!verified) {
      throw new OidcError("Signature du jeton OIDC invalide", {
        code: "invalid_id_token",
      });
    }
  } else {
    throw new OidcError("Algorithme de jeton OIDC non supporté", {
      code: "invalid_id_token",
    });
  }

  const issuer = normalizeIssuer(payload.iss);
  if (issuer !== config.issuer) {
    throw new OidcError("Émetteur OIDC incorrect", {
      code: "invalid_id_token",
    });
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(config.clientId)) {
    throw new OidcError("Audience OIDC incorrecte", {
      code: "invalid_id_token",
    });
  }
  if (!Number.isFinite(payload.exp) || payload.exp * 1000 <= now - 60_000) {
    throw new OidcError("Jeton OIDC expiré", { code: "invalid_id_token" });
  }
  if (!payload.sub || typeof payload.sub !== "string") {
    throw new OidcError("Sujet OIDC manquant", { code: "invalid_id_token" });
  }
  return payload;
};

export const createOidcService = ({
  getConfig,
  fetchImpl = (...args) => fetch(...args),
}) => {
  const states = new Map();
  const discoveryCache = new Map();
  const jwksCache = new Map();

  const pruneStates = (now) => {
    for (const [key, entry] of states) {
      if (entry.expiresAt <= now) states.delete(key);
    }
    while (states.size >= MAX_STATES) {
      const oldest = states.keys().next().value;
      if (!oldest) break;
      states.delete(oldest);
    }
  };

  const fetchJson = async (url, options = {}) => {
    let response;
    try {
      response = await fetchImpl(url, options);
    } catch (error) {
      throw new OidcError(`Fournisseur OIDC injoignable : ${error.message}`, {
        status: 502,
        code: "oidc_unreachable",
      });
    }
    if (!response.ok) {
      throw new OidcError(`Réponse OIDC invalide (HTTP ${response.status})`, {
        status: 502,
        code: "oidc_bad_response",
      });
    }
    try {
      return await response.json();
    } catch {
      throw new OidcError("Réponse OIDC non JSON", {
        status: 502,
        code: "oidc_bad_response",
      });
    }
  };

  const discover = async (config) => {
    const now = Date.now();
    const cached = discoveryCache.get(config.issuer);
    if (cached && cached.expiresAt > now) return cached.document;
    const document = await fetchJson(
      `${config.issuer}/.well-known/openid-configuration`,
    );
    if (
      !document ||
      typeof document.authorization_endpoint !== "string" ||
      typeof document.token_endpoint !== "string" ||
      typeof document.jwks_uri !== "string"
    ) {
      throw new OidcError("Découverte OIDC incomplète", {
        status: 502,
        code: "oidc_discovery_invalid",
      });
    }
    discoveryCache.set(config.issuer, {
      document,
      expiresAt: now + CACHE_TTL_MS,
    });
    return document;
  };

  const getJwks = async (discovery) => {
    const now = Date.now();
    const cached = jwksCache.get(discovery.jwks_uri);
    if (cached && cached.expiresAt > now) return cached.jwks;
    const jwks = await fetchJson(discovery.jwks_uri);
    if (!jwks || !Array.isArray(jwks.keys)) {
      throw new OidcError("JWKS OIDC invalide", {
        status: 502,
        code: "oidc_jwks_invalid",
      });
    }
    jwksCache.set(discovery.jwks_uri, {
      jwks,
      expiresAt: now + CACHE_TTL_MS,
    });
    return jwks;
  };

  const createLoginRedirect = async (config) => {
    if (!config.enabled) {
      throw new OidcError("SSO OIDC non configuré", {
        status: 503,
        code: "oidc_not_configured",
      });
    }
    const discovery = await discover(config);
    const now = Date.now();
    pruneStates(now);
    const state = crypto.randomBytes(24).toString("base64url");
    const nonce = crypto.randomBytes(24).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const stateBinding = crypto.randomBytes(24).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    states.set(state, {
      nonce,
      codeVerifier,
      bindingHash: crypto
        .createHash("sha256")
        .update(stateBinding)
        .digest("hex"),
      expiresAt: now + STATE_TTL_MS,
    });
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("scope", config.scopes);
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.toString(), stateBinding };
  };

  const consumeState = (state) => {
    const key = String(state || "");
    const entry = states.get(key);
    if (!entry) return null;
    states.delete(key);
    if (entry.expiresAt <= Date.now()) return null;
    return entry;
  };

  const exchangeCode = async (config, discovery, { code, codeVerifier }) => {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code: String(code || ""),
      redirect_uri: config.redirectUri,
      client_id: config.clientId,
      code_verifier: codeVerifier,
    });
    const headers = {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    };
    if (config.clientSecret) {
      const methods = Array.isArray(discovery.token_endpoint_auth_methods_supported)
        ? discovery.token_endpoint_auth_methods_supported
        : ["client_secret_basic"];
      if (methods.includes("client_secret_basic")) {
        const basic = Buffer.from(
          `${encodeURIComponent(config.clientId)}:${encodeURIComponent(config.clientSecret)}`,
        ).toString("base64");
        headers.Authorization = `Basic ${basic}`;
      } else {
        body.set("client_secret", config.clientSecret);
      }
    }
    const tokenResponse = await fetchJson(discovery.token_endpoint, {
      method: "POST",
      headers,
      body: body.toString(),
    });
    if (!tokenResponse || typeof tokenResponse.id_token !== "string") {
      throw new OidcError("ID token absent de la réponse OIDC", {
        status: 502,
        code: "invalid_id_token",
      });
    }
    return tokenResponse;
  };

  const completeCallback = async (
    db,
    config,
    query = {},
    { stateBinding = "" } = {},
  ) => {
    if (!config.enabled) {
      throw new OidcError("SSO OIDC non configuré", {
        status: 503,
        code: "oidc_not_configured",
      });
    }
    if (query.error) {
      throw new OidcError("Connexion OIDC refusée par le fournisseur", {
        code: "access_denied",
      });
    }
    const stateEntry = consumeState(query.state);
    if (!stateEntry) {
      throw new OidcError("État OIDC invalide ou expiré", {
        code: "invalid_state",
      });
    }
    // Le state doit être lié au navigateur qui a initié la connexion : un
    // callback valide obtenu par un attaquant ne peut pas être injecté dans
    // le navigateur d'une victime (login CSRF / session swap).
    const providedHash = crypto
      .createHash("sha256")
      .update(String(stateBinding || ""))
      .digest("hex");
    const providedBuf = Buffer.from(providedHash, "hex");
    const expectedBuf = Buffer.from(String(stateEntry.bindingHash || ""), "hex");
    if (
      !stateBinding ||
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new OidcError("État OIDC invalide ou expiré", {
        code: "invalid_state",
      });
    }
    if (typeof query.code !== "string" || !query.code) {
      throw new OidcError("Code d'autorisation OIDC manquant", {
        code: "missing_code",
      });
    }
    const discovery = await discover(config);
    const tokenResponse = await exchangeCode(config, discovery, {
      code: query.code,
      codeVerifier: stateEntry.codeVerifier,
    });
    const jwks = await getJwks(discovery);
    const claims = verifyIdTokenSignature(config, tokenResponse.id_token, jwks);
    if (claims.nonce !== stateEntry.nonce) {
      throw new OidcError("Nonce OIDC incorrect", {
        code: "invalid_nonce",
      });
    }
    const rawUsername = claims[config.usernameClaim];
    const username =
      typeof rawUsername === "string" ? rawUsername.trim() : "";
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(username)) {
      throw new OidcError("Claim utilisateur OIDC invalide", {
        status: 403,
        code: "invalid_username_claim",
      });
    }
    const existing = db
      .prepare(
        "SELECT username FROM oidc_identities WHERE issuer = ? AND subject = ?",
      )
      .get(config.issuer, claims.sub);
    if (existing && existing.username !== username) {
      throw new OidcError("Identité OIDC déjà liée à un autre profil", {
        status: 403,
        code: "identity_mismatch",
      });
    }
    const credential = getUserCredential(db, username);
    if (!credential) {
      throw new OidcError("Profil MAGE introuvable pour cette identité OIDC", {
        status: 403,
        code: "profile_not_found",
      });
    }
    // Aucune écriture ici : la liaison (oidc_identities) et la trace de
    // connexion (last_login_at) ne sont persistées qu'après le contrôle 2FA,
    // par linkIdentity() ou recordLogin().
    return {
      username,
      sessionVersion: Number(credential.session_version) || 1,
      subject: claims.sub,
      issuer: config.issuer,
      email: typeof claims.email === "string" ? claims.email.slice(0, 200) : null,
      linked: Boolean(existing),
    };
  };

  /**
   * Liaison explicite d'une identité OIDC déjà prouvée par un callback à un
   * profil MAGE. Refuse si le sujet est déjà lié à un autre profil.
   */
  const linkIdentity = (
    db,
    config,
    { subject, username, email = null } = {},
  ) => {
    if (!subject || !username) {
      throw new OidcError("Identité OIDC invalide", { code: "invalid_id_token" });
    }
    const existing = db
      .prepare(
        "SELECT username FROM oidc_identities WHERE issuer = ? AND subject = ?",
      )
      .get(config.issuer, subject);
    if (existing && existing.username !== username) {
      throw new OidcError("Identité OIDC déjà liée à un autre profil", {
        status: 403,
        code: "identity_mismatch",
      });
    }
    const now = nowIso();
    db.prepare(
      `INSERT INTO oidc_identities
         (issuer, subject, username, email, created_at, last_login_at)
       VALUES (?, ?, ?, ?, ?, NULL)
       ON CONFLICT(issuer, subject) DO UPDATE SET
         username = excluded.username,
         email = excluded.email`,
    ).run(config.issuer, subject, username, email, now);
    return { username, subject, issuer: config.issuer };
  };

  /** Enregistre une connexion réussie (après contrôle 2FA s'il y a lieu). */
  const recordLogin = (db, config, { subject, email = null } = {}) => {
    db.prepare(
      `UPDATE oidc_identities
          SET email = COALESCE(?, email), last_login_at = ?
        WHERE issuer = ? AND subject = ?`,
    ).run(email, nowIso(), config.issuer, subject);
  };

  return {
    getConfig,
    createLoginRedirect,
    completeCallback,
    linkIdentity,
    recordLogin,
    discover,
    getJwks,
    exchangeCode,
  };
};

export default {
  resolveOidcConfig,
  createOidcService,
  verifyIdTokenSignature,
  OidcError,
};
