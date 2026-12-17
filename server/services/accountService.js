// Gestion des comptes MAGE : rôle, statut, nom affiché et jetons d'action.
//
// Un compte vit dans `user_credentials` (identifiant immuable = clé `user_id`
// des données). Le premier compte créé par l'assistant d'initialisation est
// administrateur ; les comptes suivants sont membres par défaut.
//
// Les jetons d'activation et de réinitialisation ne sont jamais stockés en
// clair : seul leur hash SHA-256 est conservé, avec une date d'expiration et
// un usage unique.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import {
  USERNAME_RE,
  generateSalt,
  generateSessionVersion,
  hashPasswordAsync,
  validatePassword,
  validateUsername,
} from "./authService.js";
import { revokeAllSessions } from "./sessionService.js";
import { disableTotp } from "./twoFactorService.js";

export const ROLE_ADMIN = "admin";
export const ROLE_MEMBER = "member";
export const ACCOUNT_ROLES = [ROLE_ADMIN, ROLE_MEMBER];

export const STATUS_ACTIVE = "active";
export const STATUS_DISABLED = "disabled";
export const STATUS_INVITED = "invited";
export const ACCOUNT_STATUSES = [STATUS_ACTIVE, STATUS_DISABLED, STATUS_INVITED];

export const DISPLAY_NAME_MAX_LENGTH = 80;

export const ACCOUNT_TOKEN_PURPOSES = ["activation", "password_reset"];
const ACCOUNT_TOKEN_DEFAULT_TTL_MS = {
  activation: 7 * 24 * 60 * 60 * 1000,
  password_reset: 24 * 60 * 60 * 1000,
};

const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex");

const cleanUsername = (value) => {
  const clean = String(value || "").trim();
  return USERNAME_RE.test(clean) ? clean : null;
};

export const normalizeDisplayName = (displayName, fallback = "") => {
  const raw = Array.from(String(displayName ?? fallback ?? ""))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code <= 0x1f || code === 0x7f ? " " : char;
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return String(fallback || "").trim().slice(0, DISPLAY_NAME_MAX_LENGTH);
  return raw.slice(0, DISPLAY_NAME_MAX_LENGTH);
};

export const validateDisplayName = (displayName, fallback = "") => {
  const raw = String(displayName ?? "").trim();
  const normalized = normalizeDisplayName(displayName, fallback);
  if (!normalized) {
    throw new Error("Nom affiché requis");
  }
  if (raw.length > DISPLAY_NAME_MAX_LENGTH) {
    throw new Error(
      `Le nom affiché ne doit pas dépasser ${DISPLAY_NAME_MAX_LENGTH} caractères`,
    );
  }
  return normalized;
};

const formatAccount = (row) => ({
  username: row.username,
  displayName:
    normalizeDisplayName(row.display_name, row.username) || row.username,
  role: ACCOUNT_ROLES.includes(row.role) ? row.role : ROLE_MEMBER,
  status: ACCOUNT_STATUSES.includes(row.status) ? row.status : STATUS_ACTIVE,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by || null,
});

export const countAccounts = (db) => {
  const row = db.prepare("SELECT COUNT(*) AS count FROM user_credentials").get();
  return Number(row?.count) || 0;
};

/** L'initialisation est terminée dès qu'un compte existe. */
export const needsSetup = (db) => countAccounts(db) === 0;

export const getAccount = (db, username) => {
  const clean = cleanUsername(username);
  if (!clean) return null;
  const row = db
    .prepare(
      `SELECT username, password_hash, salt, session_version, created_at,
              updated_at, display_name, role, status, created_by
         FROM user_credentials WHERE username = ?`,
    )
    .get(clean);
  return row ? formatAccount(row) : null;
};

export const listAccounts = (db, { includeDisabled = false } = {}) => {
  const rows = db
    .prepare(
      `SELECT username, display_name, role, status, created_at, updated_at, created_by
         FROM user_credentials
        ${includeDisabled ? "" : "WHERE status = 'active'"}
        ORDER BY created_at ASC, rowid ASC`,
    )
    .all();
  return rows.map(formatAccount);
};

/** Liste publique minimale pour l'écran de connexion. */
export const listPublicAccounts = (db) =>
  listAccounts(db, { includeDisabled: false }).map((account) => ({
    username: account.username,
    displayName: account.displayName,
    role: account.role,
  }));

export const countActiveAdmins = (db) => {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM user_credentials WHERE role = 'admin' AND status = 'active'",
    )
    .get();
  return Number(row?.count) || 0;
};

export const isAdminUser = (db, username) => {
  const clean = cleanUsername(username);
  if (!clean) return false;
  const row = db
    .prepare(
      "SELECT 1 FROM user_credentials WHERE username = ? AND role = 'admin' AND status = 'active'",
    )
    .get(clean);
  return Boolean(row);
};

export const listAdminUsers = (db) => {
  try {
    return db
      .prepare(
        "SELECT username FROM user_credentials WHERE role = 'admin' AND status = 'active' ORDER BY created_at ASC, rowid ASC",
      )
      .all()
      .map((row) => row.username);
  } catch {
    return [];
  }
};

export const isActiveAccount = (db, username) => {
  const clean = cleanUsername(username);
  if (!clean) return false;
  const row = db
    .prepare(
      "SELECT 1 FROM user_credentials WHERE username = ? AND status = 'active'",
    )
    .get(clean);
  return Boolean(row);
};

const DEFAULT_ACCOUNT = {
  role: ROLE_MEMBER,
  status: STATUS_ACTIVE,
  createdBy: null,
};

/**
 * Crée un compte avec mot de passe. Le mot de passe est haché avant la
 * transaction d'écriture pour ne pas bloquer la base pendant scrypt.
 */
export const createAccountAsync = async (
  db,
  {
    username,
    password,
    displayName = null,
    role = DEFAULT_ACCOUNT.role,
    status = DEFAULT_ACCOUNT.status,
    createdBy = DEFAULT_ACCOUNT.createdBy,
  },
) => {
  const cleanUsername = validateUsername(username);
  validatePassword(password);
  if (!ACCOUNT_ROLES.includes(role)) {
    throw new Error("Rôle de compte invalide");
  }
  if (!ACCOUNT_STATUSES.includes(status)) {
    throw new Error("Statut de compte invalide");
  }
  const cleanDisplayName = validateDisplayName(displayName, cleanUsername);
  const existing = db
    .prepare("SELECT 1 FROM user_credentials WHERE username = ?")
    .get(cleanUsername);
  if (existing) {
    throw new Error(
      "Un mot de passe est déjà configuré pour cet utilisateur. Utilisez la modification de mot de passe.",
    );
  }
  const salt = generateSalt();
  const passwordHash = await hashPasswordAsync(password, salt);
  const now = nowIso();
  db.prepare(
    `INSERT INTO user_credentials
       (username, password_hash, salt, session_version, created_at, updated_at,
        display_name, role, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    cleanUsername,
    passwordHash,
    salt,
    generateSessionVersion(),
    now,
    now,
    cleanDisplayName,
    role,
    status,
    createdBy,
  );
  return getAccount(db, cleanUsername);
};

/**
 * Crée un compte invité (sans mot de passe utilisable) et un jeton
 * d'activation à usage unique. Le lien n'est renvoyé qu'à l'admin créateur.
 */
export const createInvitedAccountAsync = async (
  db,
  { username, displayName = null, role = ROLE_MEMBER, createdBy = null },
) => {
  // Mot de passe aléatoire jamais communiqué : la connexion reste impossible
  // tant que le titulaire n'a pas défini son mot de passe via le jeton.
  const randomPassword = `Inv-${crypto.randomBytes(24).toString("base64url")}-Aa1!`;
  const account = await createAccountAsync(db, {
    username,
    password: randomPassword,
    displayName,
    role,
    status: STATUS_INVITED,
    createdBy,
  });
  const invite = createAccountToken(db, {
    username: account.username,
    purpose: "activation",
    createdBy: createdBy || "admin",
  });
  return { account, token: invite.token, expiresAt: invite.expiresAt };
};

/**
 * Crée le premier compte administrateur de façon atomique : si un compte est
 * apparu entre-temps (course au premier admin), la transaction est annulée.
 */
export const createFirstAdminAsync = async (
  db,
  { username, password, displayName = null },
) => {
  const cleanUsername = validateUsername(username);
  validatePassword(password);
  const cleanDisplayName = validateDisplayName(displayName, cleanUsername);
  const salt = generateSalt();
  const passwordHash = await hashPasswordAsync(password, salt);
  const now = nowIso();
  const sessionVersion = generateSessionVersion();
  const run = db.transaction(() => {
    const existing = db.prepare("SELECT COUNT(*) AS count FROM user_credentials").get();
    if (Number(existing?.count) > 0) {
      const error = new Error("L'initialisation est déjà terminée.");
      error.code = "SETUP_ALREADY_CLAIMED";
      throw error;
    }
    db.prepare(
      `INSERT INTO user_credentials
         (username, password_hash, salt, session_version, created_at, updated_at,
          display_name, role, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', 'active', 'setup')`,
    ).run(
      cleanUsername,
      passwordHash,
      salt,
      sessionVersion,
      now,
      now,
      cleanDisplayName,
    );
  });
  run();
  return getAccount(db, cleanUsername);
};

const lastActiveAdminError = () => {
  const error = new Error(
    "Impossible de retirer le dernier administrateur actif.",
  );
  error.code = "LAST_ADMIN";
  return error;
};

/** Révoque tous les accès d'un compte qui n'est plus actif. */
const revokeAccountAccess = (db, username, { bumpSessionVersion = true } = {}) => {
  revokeAllSessions(db, username, { bumpSessionVersion });
  revokeAccountTokens(db, username);
  const now = nowIso();
  db.prepare(
    "UPDATE api_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
  ).run(now, username);
  db.prepare(
    "UPDATE oauth_access_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
  ).run(now, username);
  db.prepare(
    "UPDATE oauth_authorization_codes SET used_at = ? WHERE username = ? AND used_at IS NULL",
  ).run(now, username);
};

export const setAccountStatus = (db, username, status, { actBy = null } = {}) => {
  const clean = validateUsername(username);
  if (!ACCOUNT_STATUSES.includes(status)) {
    throw new Error("Statut de compte invalide");
  }
  const existing = getAccount(db, clean);
  if (!existing) throw new Error("Compte introuvable");
  if (
    existing.role === ROLE_ADMIN &&
    existing.status === STATUS_ACTIVE &&
    status !== STATUS_ACTIVE &&
    countActiveAdmins(db) <= 1
  ) {
    throw lastActiveAdminError();
  }
  const now = nowIso();
  db.prepare(
    `UPDATE user_credentials
        SET status = ?, updated_at = ?,
            disabled_at = CASE WHEN ? = 'disabled' THEN ? ELSE disabled_at END,
            activated_at = CASE WHEN ? = 'active' THEN ? ELSE activated_at END
      WHERE username = ?`,
  ).run(status, now, status, now, status, now, clean);
  if (status !== STATUS_ACTIVE) {
    revokeAccountAccess(db, clean);
  }
  void actBy;
  return getAccount(db, clean);
};

export const setAccountRole = (db, username, role) => {
  const clean = validateUsername(username);
  if (!ACCOUNT_ROLES.includes(role)) {
    throw new Error("Rôle de compte invalide");
  }
  const existing = getAccount(db, clean);
  if (!existing) throw new Error("Compte introuvable");
  if (
    existing.role === ROLE_ADMIN &&
    existing.status === STATUS_ACTIVE &&
    role !== ROLE_ADMIN &&
    countActiveAdmins(db) <= 1
  ) {
    throw lastActiveAdminError();
  }
  db.prepare(
    "UPDATE user_credentials SET role = ?, updated_at = ? WHERE username = ?",
  ).run(role, nowIso(), clean);
  revokeAllSessions(db, clean, { bumpSessionVersion: true });
  return getAccount(db, clean);
};

/**
 * Réinitialise la sécurité d'un compte (2FA, sessions, jetons d'API/OAuth et
 * jetons d'action en attente). Utilisé par l'admin avant un lien de reset.
 */
export const resetAccountSecurity = (db, username) => {
  const clean = validateUsername(username);
  if (!getAccount(db, clean)) throw new Error("Compte introuvable");
  disableTotp(db, clean);
  db.transaction(() => {
    revokeAccountAccess(db, clean);
  })();
  return getAccount(db, clean);
};

// ─── Jetons d'activation et de réinitialisation ────────────────────────────

export const createAccountToken = (
  db,
  { username, purpose = "activation", ttlMs = null, createdBy = null } = {},
) => {
  const clean = validateUsername(username);
  if (!ACCOUNT_TOKEN_PURPOSES.includes(purpose)) {
    throw new Error("Objet du jeton invalide");
  }
  const account = getAccount(db, clean);
  if (!account) throw new Error("Compte introuvable");
  const token = crypto.randomBytes(32).toString("base64url");
  const now = nowIso();
  const effectiveTtl =
    Number(ttlMs) > 0 ? Number(ttlMs) : ACCOUNT_TOKEN_DEFAULT_TTL_MS[purpose];
  const expiresAt = new Date(Date.now() + effectiveTtl).toISOString();
  const run = db.transaction(() => {
    // Un seul jeton actif à la fois par compte et par objet.
    db.prepare(
      `UPDATE account_tokens SET used_at = ?
        WHERE username = ? AND purpose = ? AND used_at IS NULL`,
    ).run(now, clean, purpose);
    db.prepare(
      `INSERT INTO account_tokens
         (id, username, purpose, token_hash, expires_at, used_at, created_at, created_by)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(crypto.randomUUID(), clean, purpose, sha256(token), expiresAt, now, createdBy);
  });
  run();
  return { token, username: clean, purpose, expiresAt };
};

export const consumeAccountToken = (
  db,
  rawToken,
  { purpose = null, nowMs = Date.now() } = {},
) => {
  if (typeof rawToken !== "string" || rawToken.trim().length === 0) {
    return { ok: false, reason: "invalid" };
  }
  const tokenHash = sha256(rawToken.trim());
  const row = db
    .prepare(
      `SELECT id, username, purpose, expires_at, used_at
         FROM account_tokens WHERE token_hash = ?`,
    )
    .get(tokenHash);
  if (!row) return { ok: false, reason: "invalid" };
  if (purpose && row.purpose !== purpose) {
    return { ok: false, reason: "invalid" };
  }
  if (row.used_at) return { ok: false, reason: "used" };
  if (new Date(row.expires_at).getTime() <= nowMs) {
    return { ok: false, reason: "expired" };
  }
  const now = new Date(nowMs).toISOString();
  const updated = db
    .prepare(
      "UPDATE account_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL",
    )
    .run(now, row.id);
  if (updated.changes !== 1) return { ok: false, reason: "used" };
  return { ok: true, username: row.username, purpose: row.purpose };
};

/** Invalide les jetons en attente d'un compte (suppression, reset, etc.). */
export const revokeAccountTokens = (db, username) => {
  const clean = cleanUsername(username);
  if (!clean) return 0;
  return db
    .prepare(
      "UPDATE account_tokens SET used_at = ? WHERE username = ? AND used_at IS NULL",
    )
    .run(nowIso(), clean).changes;
};

const findAccountTokenRow = (db, rawToken) => {
  if (typeof rawToken !== "string" || rawToken.trim().length === 0) return null;
  return (
    db
      .prepare(
        `SELECT id, username, purpose, expires_at, used_at
           FROM account_tokens WHERE token_hash = ?`,
      )
      .get(sha256(rawToken.trim())) || null
  );
};

/** Informations publiques minimales sur un jeton (sans le consommer). */
export const getAccountTokenInfo = (db, rawToken, { nowMs = Date.now() } = {}) => {
  const row = findAccountTokenRow(db, rawToken);
  if (!row || row.used_at) return { valid: false };
  if (new Date(row.expires_at).getTime() <= nowMs) return { valid: false };
  const account = getAccount(db, row.username);
  if (!account || account.status === STATUS_DISABLED) return { valid: false };
  return {
    valid: true,
    username: account.username,
    displayName: account.displayName,
    purpose: row.purpose,
  };
};

/**
 * Active un compte invité ou applique une réinitialisation de mot de passe à
 * partir d'un jeton à usage unique. Révoque toutes les sessions et jetons.
 */
export const completeAccountActivationAsync = async (
  db,
  rawToken,
  password,
) => {
  const row = findAccountTokenRow(db, rawToken);
  if (!row) return { ok: false, reason: "invalid" };
  if (row.used_at) return { ok: false, reason: "used" };
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, reason: "expired" };
  }
  const account = getAccount(db, row.username);
  if (!account) return { ok: false, reason: "invalid" };
  let cleanPassword;
  try {
    validatePassword(password);
    cleanPassword = String(password);
  } catch (error) {
    return { ok: false, reason: "weak_password", message: error.message };
  }
  const salt = generateSalt();
  const passwordHash = await hashPasswordAsync(cleanPassword, salt);
  const now = nowIso();
  try {
    db.transaction(() => {
      const claimed = db
        .prepare(
          "UPDATE account_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL",
        )
        .run(now, row.id);
      if (claimed.changes !== 1) {
        const error = new Error("Jeton déjà utilisé");
        error.code = "TOKEN_USED";
        throw error;
      }
      db.prepare(
        `UPDATE user_credentials
            SET password_hash = ?, salt = ?, status = 'active',
                activated_at = COALESCE(activated_at, ?), disabled_at = NULL,
                updated_at = ?, session_version = session_version + 1
          WHERE username = ?`,
      ).run(passwordHash, salt, now, now, row.username);
      revokeAccountAccess(db, row.username, { bumpSessionVersion: false });
    })();
  } catch (error) {
    if (error?.code === "TOKEN_USED") return { ok: false, reason: "used" };
    throw error;
  }
  return {
    ok: true,
    username: row.username,
    purpose: row.purpose,
    account: getAccount(db, row.username),
  };
};

export default {
  ROLE_ADMIN,
  ROLE_MEMBER,
  STATUS_ACTIVE,
  STATUS_DISABLED,
  STATUS_INVITED,
  countAccounts,
  needsSetup,
  getAccount,
  listAccounts,
  listPublicAccounts,
  countActiveAdmins,
  isAdminUser,
  listAdminUsers,
  isActiveAccount,
  createAccountAsync,
  createFirstAdminAsync,
  setAccountStatus,
  setAccountRole,
  createAccountToken,
  consumeAccountToken,
  revokeAccountTokens,
  getAccountTokenInfo,
  completeAccountActivationAsync,
  createInvitedAccountAsync,
  resetAccountSecurity,
  normalizeDisplayName,
  validateDisplayName,
};
