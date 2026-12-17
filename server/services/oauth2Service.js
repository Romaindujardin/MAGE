// Serveur OAuth2 minimal (authorization code + PKCE S256) pour les clients MCP.
// Aucune dépendance externe : codes et jetons aléatoires, stockés hachés.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import {
  hashToken,
  normalizeScopes,
  parseStoredScopes,
  SUPPORTED_SCOPES,
} from "./apiTokenService.js";

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_SECONDS = 3600;

export class OAuthError extends Error {
  constructor(message, { status = 400, code = "invalid_request" } = {}) {
    super(message);
    this.name = "OAuthError";
    this.status = status;
    this.code = code;
  }
}

export const normalizeRedirectUri = (value) => {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 2000) {
    throw new OAuthError("redirect_uri invalide", { code: "invalid_redirect_uri" });
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new OAuthError("redirect_uri invalide", { code: "invalid_redirect_uri" });
  }
  if (url.hash) {
    throw new OAuthError("redirect_uri ne doit pas contenir de fragment", {
      code: "invalid_redirect_uri",
    });
  }
  if (url.username || url.password) {
    throw new OAuthError("redirect_uri ne doit pas contenir d'identifiants", {
      code: "invalid_redirect_uri",
    });
  }
  const isLocalHttp =
    url.protocol === "http:" &&
    ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !isLocalHttp) {
    throw new OAuthError(
      "redirect_uri doit utiliser https ou localhost en http",
      { code: "invalid_redirect_uri" },
    );
  }
  return url.toString();
};

export const getOAuthClient = (db, clientId) => {
  const row = db
    .prepare(
      `SELECT client_id, name, secret_hash, redirect_uris, scopes, created_at
         FROM oauth_clients WHERE client_id = ?`,
    )
    .get(String(clientId || ""));
  if (!row) return null;
  let redirectUris = [];
  try {
    const parsed = JSON.parse(row.redirect_uris);
    if (Array.isArray(parsed)) redirectUris = parsed.map(String);
  } catch {
    redirectUris = [];
  }
  return {
    clientId: row.client_id,
    name: row.name,
    redirectUris,
    scopes: parseStoredScopes(row.scopes),
    createdAt: row.created_at,
  };
};

export const registerOAuthClient = (
  db,
  { clientName, redirectUris, scopes = null } = {},
) => {
  const name = String(clientName || "").trim();
  if (!name || name.length > 120) {
    throw new OAuthError("client_name requis (120 caractères maximum)", {
      code: "invalid_client_metadata",
    });
  }
  if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
    throw new OAuthError("redirect_uris doit être une liste non vide", {
      code: "invalid_redirect_uri",
    });
  }
  if (redirectUris.length > 10) {
    throw new OAuthError("Trop de redirect_uris (10 maximum)", {
      code: "invalid_redirect_uri",
    });
  }
  const normalizedRedirects = [
    ...new Set(redirectUris.map((uri) => normalizeRedirectUri(uri))),
  ];
  const normalizedScopes = normalizeScopes(scopes, {
    defaultScopes: SUPPORTED_SCOPES,
  });
  const clientId = `mage_client_${crypto.randomBytes(16).toString("hex")}`;
  db.prepare(
    `INSERT INTO oauth_clients
       (client_id, name, secret_hash, redirect_uris, scopes, created_at)
     VALUES (?, ?, NULL, ?, ?, ?)`,
  ).run(
    clientId,
    name,
    JSON.stringify(normalizedRedirects),
    JSON.stringify(normalizedScopes),
    nowIso(),
  );
  return {
    client_id: clientId,
    client_name: name,
    redirect_uris: normalizedRedirects,
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: normalizedScopes.join(" "),
  };
};

const validatePkceChallenge = (challenge, method) => {
  if (String(method || "") !== "S256") {
    throw new OAuthError("code_challenge_method doit être S256", {
      code: "invalid_request",
    });
  }
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(String(challenge || ""))) {
    throw new OAuthError("code_challenge invalide", { code: "invalid_request" });
  }
};

export const validateAuthorizeRequest = (
  db,
  {
    clientId,
    redirectUri,
    responseType,
    codeChallenge,
    codeChallengeMethod,
    scope,
  },
) => {
  const client = getOAuthClient(db, clientId);
  if (!client) {
    throw new OAuthError("Client OAuth2 inconnu", {
      code: "invalid_client",
    });
  }
  let normalizedRedirect;
  try {
    normalizedRedirect = normalizeRedirectUri(redirectUri);
  } catch {
    throw new OAuthError("redirect_uri invalide", {
      code: "invalid_redirect_uri",
    });
  }
  if (!client.redirectUris.includes(normalizedRedirect)) {
    throw new OAuthError("redirect_uri non enregistrée pour ce client", {
      code: "invalid_redirect_uri",
    });
  }
  if (String(responseType || "") !== "code") {
    throw new OAuthError("response_type doit être code", {
      code: "unsupported_response_type",
    });
  }
  validatePkceChallenge(codeChallenge, codeChallengeMethod);
  let scopes;
  try {
    scopes = normalizeScopes(scope, { defaultScopes: client.scopes });
  } catch {
    throw new OAuthError("Portée demandée invalide", {
      code: "invalid_scope",
    });
  }
  if (!scopes.every((entry) => client.scopes.includes(entry))) {
    throw new OAuthError("Portée non autorisée pour ce client", {
      code: "invalid_scope",
    });
  }
  return { client, redirectUri: normalizedRedirect, scopes };
};

export const createAuthorizationCode = (
  db,
  { clientId, username, redirectUri, scopes, codeChallenge },
) => {
  validatePkceChallenge(codeChallenge, "S256");
  const code = crypto.randomBytes(32).toString("base64url");
  const codeHash = hashToken(code);
  const now = Date.now();
  db.prepare(
    `INSERT INTO oauth_authorization_codes
       (code_hash, client_id, username, redirect_uri, scopes, code_challenge,
        code_challenge_method, expires_at, used_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'S256', ?, NULL, ?)`,
  ).run(
    codeHash,
    clientId,
    username,
    redirectUri,
    JSON.stringify(scopes),
    codeChallenge,
    new Date(now + AUTH_CODE_TTL_MS).toISOString(),
    nowIso(),
  );
  return code;
};

export const exchangeAuthorizationCode = (
  db,
  { code, clientId, redirectUri, codeVerifier } = {},
) => {
  const cleanCode = String(code || "").trim();
  const cleanClientId = String(clientId || "").trim();
  const cleanVerifier = String(codeVerifier || "").trim();
  if (!cleanCode || !cleanClientId || !cleanVerifier) {
    throw new OAuthError("Paramètres token manquants", {
      code: "invalid_request",
    });
  }
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(cleanVerifier)) {
    throw new OAuthError("code_verifier invalide", { code: "invalid_grant" });
  }
  const client = getOAuthClient(db, cleanClientId);
  if (!client) {
    throw new OAuthError("Client OAuth2 inconnu", { code: "invalid_client" });
  }
  let normalizedRedirect;
  try {
    normalizedRedirect = normalizeRedirectUri(redirectUri);
  } catch {
    throw new OAuthError("redirect_uri invalide", { code: "invalid_grant" });
  }
  const codeHash = hashToken(cleanCode);
  const row = db
    .prepare(
      `SELECT code_hash, client_id, username, redirect_uri, scopes,
              code_challenge, code_challenge_method, expires_at, used_at
         FROM oauth_authorization_codes WHERE code_hash = ?`,
    )
    .get(codeHash);
  if (!row) {
    throw new OAuthError("Code d'autorisation invalide", {
      code: "invalid_grant",
    });
  }
  if (row.used_at) {
    throw new OAuthError("Code d'autorisation déjà utilisé", {
      code: "invalid_grant",
    });
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    throw new OAuthError("Code d'autorisation expiré", { code: "invalid_grant" });
  }
  if (row.client_id !== cleanClientId) {
    throw new OAuthError("Client OAuth2 incorrect", { code: "invalid_grant" });
  }
  if (row.redirect_uri !== normalizedRedirect) {
    throw new OAuthError("redirect_uri incorrecte", { code: "invalid_grant" });
  }
  if (row.code_challenge_method !== "S256") {
    throw new OAuthError("Méthode PKCE non supportée", {
      code: "invalid_grant",
    });
  }
  const computedChallenge = crypto
    .createHash("sha256")
    .update(cleanVerifier)
    .digest("base64url");
  const expected = Buffer.from(String(row.code_challenge || ""));
  const provided = Buffer.from(computedChallenge);
  if (
    expected.length !== provided.length ||
    !crypto.timingSafeEqual(expected, provided)
  ) {
    throw new OAuthError("Preuve PKCE invalide", { code: "invalid_grant" });
  }

  const now = Date.now();
  const used = db
    .prepare(
      `UPDATE oauth_authorization_codes SET used_at = ?
        WHERE code_hash = ? AND used_at IS NULL`,
    )
    .run(nowIso(), codeHash);
  if (used.changes !== 1) {
    throw new OAuthError("Code d'autorisation déjà utilisé", {
      code: "invalid_grant",
    });
  }

  const scopes = parseStoredScopes(row.scopes);
  const accessToken = `mage_oa_${crypto.randomBytes(32).toString("base64url")}`;
  const tokenHash = hashToken(accessToken);
  const expiresAt = new Date(now + ACCESS_TOKEN_TTL_SECONDS * 1000).toISOString();
  db.prepare(
    `INSERT INTO oauth_access_tokens
       (token_hash, client_id, username, scopes, created_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  ).run(
    tokenHash,
    row.client_id,
    row.username,
    JSON.stringify(scopes),
    nowIso(),
    expiresAt,
  );
  return {
    tokenResponse: {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: scopes.join(" "),
    },
    username: row.username,
    clientId: row.client_id,
    scopes,
  };
};

export const revokeOAuthAccessToken = (db, { token, clientId = null } = {}) => {
  const raw = String(token || "").trim();
  if (!raw) return { revoked: false, username: null };
  const tokenHash = hashToken(raw);
  if (raw.startsWith("mage_oa_")) {
    const row = db
      .prepare(
        "SELECT username, client_id, revoked_at FROM oauth_access_tokens WHERE token_hash = ?",
      )
      .get(tokenHash);
    if (!row) return { revoked: false, username: null };
    if (clientId && row.client_id !== String(clientId)) {
      return { revoked: false, username: null };
    }
    if (!row.revoked_at) {
      db.prepare(
        "UPDATE oauth_access_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
      ).run(nowIso(), tokenHash);
    }
    return { revoked: true, username: row.username };
  }
  if (raw.startsWith("mage_pat_")) {
    const row = db
      .prepare(
        "SELECT username, revoked_at FROM api_tokens WHERE token_hash = ?",
      )
      .get(tokenHash);
    if (!row) return { revoked: false, username: null };
    if (!row.revoked_at) {
      db.prepare(
        "UPDATE api_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL",
      ).run(nowIso(), tokenHash);
    }
    return { revoked: true, username: row.username };
  }
  return { revoked: false, username: null };
};

export default {
  registerOAuthClient,
  getOAuthClient,
  validateAuthorizeRequest,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  revokeOAuthAccessToken,
  normalizeRedirectUri,
};
