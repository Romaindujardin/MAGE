// Jetons d'API personnels avec portées pour MCP et automatisations. Seul le
// hash SHA-256 est stocké ; le jeton clair n'est renvoyé qu'à la création.
// Par défaut, un jeton reçoit uniquement les portées de lecture.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import { isActiveAccount } from "./accountService.js";

export const READ_SCOPES = [
  "read:profile",
  "read:accounts",
  "read:holdings",
  "read:transactions",
  "read:budget",
  "read:savings",
  "read:properties",
  "read:loans",
  "read:market",
  "read:crypto",
  "read:connections",
  "read:settings",
];

export const WRITE_SCOPES = [
  "write:accounts",
  "write:holdings",
  "write:transactions",
  "write:budget",
  "write:savings",
  "write:properties",
  "write:loans",
  "write:settings",
];

export const TRIGGER_SCOPES = ["sync:trigger"];

export const SUPPORTED_SCOPES = [
  ...READ_SCOPES,
  ...WRITE_SCOPES,
  ...TRIGGER_SCOPES,
];

export const SCOPE_DESCRIPTIONS = {
  "read:profile": "Nom du profil",
  "read:accounts": "Comptes, partages et valeur nette",
  "read:holdings": "Positions d'investissement",
  "read:transactions": "Transactions récentes",
  "read:budget": "Budget, Tricount et sauvegardes",
  "read:savings": "Stratégie et épargne",
  "read:properties": "Biens immobiliers et valorisations",
  "read:loans": "Prêts et amortissements",
  "read:market": "Cours de marché et analyse ETF",
  "read:crypto": "Comptes crypto et positions",
  "read:connections": "Connexions bancaires et synchronisation",
  "read:settings": "Paramètres d'affichage du profil",
  "write:accounts": "Créer et modifier des comptes, parts, partages et relevés",
  "write:holdings": "Créer et modifier des positions",
  "write:transactions": "Ajouter et supprimer des transactions",
  "write:budget": "Gérer le budget, les dépenses, revenus, règlements et sauvegardes",
  "write:savings": "Gérer la stratégie et les poches d'épargne",
  "write:properties": "Créer et modifier des biens immobiliers",
  "write:loans": "Créer et modifier des prêts",
  "write:settings": "Modifier les paramètres d'affichage",
  "sync:trigger": "Déclencher les synchronisations bancaires, marché et crypto",
};

export const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest("hex");

export class TokenScopeError extends Error {
  constructor(message) {
    super(message);
    this.name = "TokenScopeError";
    this.status = 400;
    this.code = "INVALID_SCOPE";
  }
}

export const normalizeScopes = (input, { defaultScopes = null } = {}) => {
  let raw = input;
  if (raw == null || raw === "") {
    if (defaultScopes) return [...defaultScopes];
    throw new TokenScopeError("Au moins une portée est requise.");
  }
  if (typeof raw === "string") {
    raw = raw.split(/[\s,]+/);
  }
  if (!Array.isArray(raw)) {
    throw new TokenScopeError("Format de portées invalide.");
  }
  const scopes = [];
  for (const entry of raw) {
    const scope = String(entry || "").trim();
    if (!scope) continue;
    if (!SUPPORTED_SCOPES.includes(scope)) {
      throw new TokenScopeError(`Portée inconnue : ${scope}`);
    }
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  if (scopes.length === 0) {
    if (defaultScopes) return [...defaultScopes];
    throw new TokenScopeError("Au moins une portée est requise.");
  }
  return scopes;
};

export const parseStoredScopes = (value) => {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed)
      ? parsed.filter((scope) => SUPPORTED_SCOPES.includes(scope))
      : [];
  } catch {
    return [];
  }
};

const mapToken = (row) => ({
  id: row.id,
  name: row.name,
  tokenPrefix: row.token_prefix,
  scopes: parseStoredScopes(row.scopes),
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

export const listApiTokens = (db, username) =>
  db
    .prepare(
      `SELECT id, name, token_prefix, scopes, created_at, last_used_at,
              expires_at, revoked_at
         FROM api_tokens
        WHERE username = ? AND revoked_at IS NULL
        ORDER BY created_at DESC`,
    )
    .all(String(username || ""))
    .map(mapToken);

export const createApiToken = (
  db,
  username,
  { name, scopes = null, expiresInDays = null } = {},
) => {
  const cleanName = String(name || "").trim();
  if (!cleanName || cleanName.length > 80) {
    const error = new Error("Nom de jeton requis (80 caractères maximum).");
    error.status = 400;
    error.code = "INVALID_TOKEN_NAME";
    throw error;
  }
  const normalizedScopes = normalizeScopes(scopes, {
    defaultScopes: READ_SCOPES,
  });
  let expiresAt = null;
  if (expiresInDays != null && expiresInDays !== "") {
    const days = Number(expiresInDays);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      const error = new Error("Durée du jeton invalide (1 à 3650 jours).");
      error.status = 400;
      error.code = "INVALID_TOKEN_EXPIRY";
      throw error;
    }
    expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }
  const token = `mage_pat_${crypto.randomBytes(32).toString("base64url")}`;
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO api_tokens
       (id, username, name, token_prefix, token_hash, scopes, created_at,
        last_used_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL)`,
  ).run(
    id,
    String(username),
    cleanName,
    token.slice(0, 16),
    hashToken(token),
    JSON.stringify(normalizedScopes),
    createdAt,
    expiresAt,
  );
  const row = db
    .prepare(
      `SELECT id, name, token_prefix, scopes, created_at, last_used_at,
              expires_at, revoked_at
         FROM api_tokens WHERE id = ?`,
    )
    .get(id);
  return { token, apiToken: mapToken(row) };
};

export const revokeApiToken = (db, username, id) => {
  const cleanId = String(id || "");
  if (!cleanId) return 0;
  return db
    .prepare(
      `UPDATE api_tokens SET revoked_at = ?
        WHERE id = ? AND username = ? AND revoked_at IS NULL`,
    )
    .run(nowIso(), cleanId, String(username)).changes;
};

/**
 * Vérifie un jeton Bearer (jeton d'API `mage_pat_` ou jeton OAuth2 `mage_oa_`).
 * Retourne null si absent, révoqué, expiré ou inconnu.
 */
export const verifyBearerToken = (db, rawToken) => {
  const token = String(rawToken || "").trim();
  if (!token) return null;
  const tokenHash = hashToken(token);
  if (token.startsWith("mage_pat_")) {
    const row = db
      .prepare(
        `SELECT id, username, scopes, expires_at, revoked_at
           FROM api_tokens WHERE token_hash = ?`,
      )
      .get(tokenHash);
    if (!row || row.revoked_at) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
      return null;
    }
    if (!isActiveAccount(db, row.username)) return null;
    try {
      db.prepare(
        "UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND revoked_at IS NULL",
      ).run(nowIso(), row.id);
    } catch {
      // Le suivi d'utilisation ne doit pas invalider le jeton.
    }
    return {
      kind: "api_token",
      tokenId: row.id,
      tokenHash,
      username: row.username,
      scopes: parseStoredScopes(row.scopes),
    };
  }
  if (token.startsWith("mage_oa_")) {
    const row = db
      .prepare(
        `SELECT token_hash, client_id, username, scopes, expires_at, revoked_at
           FROM oauth_access_tokens WHERE token_hash = ?`,
      )
      .get(tokenHash);
    if (!row || row.revoked_at) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) return null;
    if (!isActiveAccount(db, row.username)) return null;
    return {
      kind: "oauth",
      tokenHash: row.token_hash,
      clientId: row.client_id,
      username: row.username,
      scopes: parseStoredScopes(row.scopes),
    };
  }
  return null;
};

export default {
  SUPPORTED_SCOPES,
  normalizeScopes,
  parseStoredScopes,
  listApiTokens,
  createApiToken,
  revokeApiToken,
  verifyBearerToken,
  hashToken,
};
