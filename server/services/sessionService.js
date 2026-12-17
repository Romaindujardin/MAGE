// Sessions serveur révocables et « Remember Me » rotatif avec détection de vol.
//
// - Une session active possède une ligne dans `auth_sessions`. Sa révocation
//   ou l'incrément de `session_version` invalide immédiatement le cookie.
// - Un cookie « Remember Me » contient familyId.tokenId.secret. Seul le hash
//   du secret est stocké. À chaque usage, l'ancien jeton est marqué utilisé et
//   remplacé par un nouveau. Si un jeton déjà utilisé revient, toute la famille
//   est révoquée (vol probable) et les sessions liées sont fermées.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import {
  clearAuthCookies,
  clearSessionCookie,
  getRememberCookieValue,
  getSessionUser,
  rememberCookieName,
  REMEMBER_TTL,
  setRememberCookie,
  setSessionCookie,
  SESSION_TTL,
} from "../lib/session.js";
import { getUserCredential } from "./authService.js";
import { logAudit } from "./auditService.js";
import { hasEnabledTotp } from "./twoFactorService.js";

const REMEMBER_COOKIE_MAX_AGE = REMEMBER_TTL;

const sha256 = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex");

const timingSafeEqualHex = (left, right) => {
  if (!left || !right) return false;
  const a = Buffer.from(String(left), "hex");
  const b = Buffer.from(String(right), "hex");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
};

const requestIp = (req) => {
  if (!req) return null;
  const raw = req.ip || req.socket?.remoteAddress || null;
  return raw ? String(raw).slice(0, 80) : null;
};

const requestUserAgent = (req) => {
  const value = req?.headers?.["user-agent"];
  return value ? String(value).slice(0, 300) : null;
};

const insertAuthSession = (
  db,
  {
    username,
    sessionVersion,
    sessionId,
    familyId = null,
    expiresAt,
    createdAt = nowIso(),
    req = null,
  },
) => {
  db.prepare(
    `INSERT INTO auth_sessions
       (id, username, session_version, remember_family_id, created_at,
        last_seen_at, expires_at, revoked_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
  ).run(
    sessionId,
    username,
    Math.max(1, Number(sessionVersion) || 1),
    familyId,
    createdAt,
    createdAt,
    expiresAt,
    requestIp(req),
    requestUserAgent(req),
  );
};

export const parseRememberCookie = (value) => {
  if (typeof value !== "string") return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [familyId, tokenId, secret] = parts;
  if (!/^[a-f0-9]{32,64}$/i.test(familyId)) return null;
  if (!/^[a-f0-9]{24,64}$/i.test(tokenId)) return null;
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(secret)) return null;
  return { familyId, tokenId, secret };
};

export const createAuthSession = (
  db,
  {
    username,
    sessionVersion,
    remember = false,
    req = null,
    ttlMs = SESSION_TTL,
    familyId = null,
  },
) => {
  const now = Date.now();
  const sessionId = crypto.randomBytes(24).toString("hex");
  const expiresAt = new Date(now + ttlMs).toISOString();
  let rememberResult = null;
  let effectiveFamily = familyId;

  if (remember) {
    if (!effectiveFamily) {
      effectiveFamily = crypto.randomBytes(24).toString("hex");
    }
    const tokenId = crypto.randomBytes(16).toString("hex");
    const secret = crypto.randomBytes(32).toString("base64url");
    const rememberExpiresAt = new Date(
      now + REMEMBER_COOKIE_MAX_AGE,
    ).toISOString();
    db.prepare(
      `INSERT INTO remember_tokens
         (id, family_id, username, session_version, secret_hash, created_at,
          expires_at, used_at, revoked_at, replaced_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`,
    ).run(
      tokenId,
      effectiveFamily,
      username,
      Math.max(1, Number(sessionVersion) || 1),
      sha256(secret),
      nowIso(),
      rememberExpiresAt,
    );
    rememberResult = {
      familyId: effectiveFamily,
      tokenId,
      expiresAt: rememberExpiresAt,
      cookieValue: `${effectiveFamily}.${tokenId}.${secret}`,
    };
  }

  insertAuthSession(db, {
    username,
    sessionVersion,
    sessionId,
    familyId: effectiveFamily,
    expiresAt,
    req,
  });

  return {
    sessionId,
    expiresAt,
    ttlMs,
    remember: rememberResult,
  };
};

export const establishSession = (
  db,
  req,
  res,
  { username, sessionVersion, rememberMe = false },
) => {
  const session = createAuthSession(db, {
    username,
    sessionVersion,
    remember: Boolean(rememberMe),
    req,
  });
  setSessionCookie(req, res, username, sessionVersion, {
    sessionId: session.sessionId,
    ttlMs: session.ttlMs,
  });
  if (session.remember) {
    setRememberCookie(
      req,
      res,
      session.remember.cookieValue,
      session.remember.expiresAt,
    );
  }
  return session;
};

export const validateAuthSession = (
  db,
  { sessionId, username, sessionVersion },
) => {
  if (!sessionId) return null;
  const row = db
    .prepare(
      `SELECT id, username, session_version, remember_family_id, created_at,
              last_seen_at, expires_at, revoked_at
         FROM auth_sessions
        WHERE id = ?`,
    )
    .get(sessionId);
  if (!row) return null;
  const now = Date.now();
  if (row.revoked_at) return null;
  if (row.username !== username) return null;
  if (Number(row.session_version) !== Number(sessionVersion)) return null;
  if (new Date(row.expires_at).getTime() <= now) return null;
  const lastSeen = new Date(row.last_seen_at).getTime();
  if (!Number.isFinite(lastSeen) || now - lastSeen > 60_000) {
    try {
      db.prepare(
        "UPDATE auth_sessions SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL",
      ).run(nowIso(), sessionId);
    } catch {
      // Le suivi de dernière activité ne doit pas invalider la session.
    }
  }
  return row;
};

export const revokeSession = (db, { sessionId, username = null }) => {
  if (!sessionId) return 0;
  if (username) {
    return db
      .prepare(
        "UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND username = ? AND revoked_at IS NULL",
      )
      .run(nowIso(), sessionId, username).changes;
  }
  return db
    .prepare(
      "UPDATE auth_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    )
    .run(nowIso(), sessionId).changes;
};

export const revokeRememberFamily = (db, familyId, { username = null } = {}) => {
  if (!familyId) return 0;
  const now = nowIso();
  db.prepare(
    username
      ? "UPDATE remember_tokens SET revoked_at = ? WHERE family_id = ? AND username = ? AND revoked_at IS NULL"
      : "UPDATE remember_tokens SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL",
  ).run(...(username ? [now, familyId, username] : [now, familyId]));
  const result = db
    .prepare(
      username
        ? "UPDATE auth_sessions SET revoked_at = ? WHERE remember_family_id = ? AND username = ? AND revoked_at IS NULL"
        : "UPDATE auth_sessions SET revoked_at = ? WHERE remember_family_id = ? AND revoked_at IS NULL",
    )
    .run(...(username ? [now, familyId, username] : [now, familyId]));
  return result.changes;
};

export const revokeAllRememberTokens = (db, username) => {
  const clean = String(username || "").trim();
  if (!clean) return 0;
  const now = nowIso();
  let revoked = 0;
  db.transaction(() => {
    revoked = db
      .prepare(
        "UPDATE remember_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
      )
      .run(now, clean).changes;
    db.prepare(
      "UPDATE auth_sessions SET remember_family_id = NULL WHERE username = ? AND remember_family_id IS NOT NULL",
    ).run(clean);
  })();
  return revoked;
};

export const revokeAllSessions = (
  db,
  username,
  { bumpSessionVersion = false } = {},
) => {
  const clean = String(username || "").trim();
  if (!clean) return 0;
  const now = nowIso();
  let revoked = 0;
  db.transaction(() => {
    revoked =
      db
        .prepare(
          "UPDATE auth_sessions SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
        )
        .run(now, clean).changes +
      db
        .prepare(
          "UPDATE remember_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
        )
        .run(now, clean).changes;
    if (bumpSessionVersion) {
      db.prepare(
        "UPDATE user_credentials SET session_version = session_version + 1, updated_at = ? WHERE username = ?",
      ).run(now, clean);
    }
  })();
  return revoked;
};

export const revokeOtherSessions = (db, username, currentSessionId) => {
  const clean = String(username || "").trim();
  if (!clean) return 0;
  const now = nowIso();
  let revoked = 0;
  db.transaction(() => {
    revoked = db
      .prepare(
        "UPDATE auth_sessions SET revoked_at = ? WHERE username = ? AND id <> ? AND revoked_at IS NULL",
      )
      .run(now, clean, currentSessionId || "").changes;
    // Les jetons Remember Me des autres familles sont aussi révoqués, sauf
    // celui de la session courante s'il existe.
    const current = currentSessionId
      ? db
          .prepare(
            "SELECT remember_family_id FROM auth_sessions WHERE id = ? AND username = ?",
          )
          .get(currentSessionId, clean)
      : null;
    if (current?.remember_family_id) {
      db.prepare(
        "UPDATE remember_tokens SET revoked_at = ? WHERE username = ? AND family_id <> ? AND revoked_at IS NULL",
      ).run(now, clean, current.remember_family_id);
    } else {
      db.prepare(
        "UPDATE remember_tokens SET revoked_at = ? WHERE username = ? AND revoked_at IS NULL",
      ).run(now, clean);
    }
  })();
  return revoked;
};

export const listUserSessions = (db, username, currentSessionId = null) => {
  const now = nowIso();
  const rows = db
    .prepare(
      `SELECT id, remember_family_id, created_at, last_seen_at, expires_at, ip, user_agent
         FROM auth_sessions
        WHERE username = ? AND revoked_at IS NULL AND expires_at > ?
        ORDER BY created_at DESC`,
    )
    .all(String(username || ""), now);
  return rows.map((row) => ({
    id: row.id,
    current: row.id === currentSessionId,
    remember: Boolean(row.remember_family_id),
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    ip: row.ip,
    userAgent: row.user_agent,
  }));
};

const rotateRememberToken = (db, row, { req = null } = {}) => {
  const now = Date.now();
  const newTokenId = crypto.randomBytes(16).toString("hex");
  const newSecret = crypto.randomBytes(32).toString("base64url");
  const newRememberExpiresAt = new Date(
    now + REMEMBER_COOKIE_MAX_AGE,
  ).toISOString();
  const sessionId = crypto.randomBytes(24).toString("hex");
  const sessionExpiresAt = new Date(now + SESSION_TTL).toISOString();
  const nowText = nowIso();

  db.transaction(() => {
    const updated = db
      .prepare(
        `UPDATE remember_tokens
            SET used_at = ?, replaced_by = ?
          WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL`,
      )
      .run(nowText, newTokenId, row.id);
    if (updated.changes !== 1) {
      throw new Error("Jeton Remember Me déjà consommé");
    }
    db.prepare(
      `INSERT INTO remember_tokens
         (id, family_id, username, session_version, secret_hash, created_at,
          expires_at, used_at, revoked_at, replaced_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL)`,
    ).run(
      newTokenId,
      row.family_id,
      row.username,
      Number(row.session_version),
      sha256(newSecret),
      nowText,
      newRememberExpiresAt,
    );
    insertAuthSession(db, {
      username: row.username,
      sessionVersion: row.session_version,
      sessionId,
      familyId: row.family_id,
      expiresAt: sessionExpiresAt,
      createdAt: nowText,
      req,
    });
  })();

  return {
    ok: true,
    username: row.username,
    sessionVersion: Number(row.session_version),
    sessionId,
    sessionExpiresAt,
    remember: {
      familyId: row.family_id,
      tokenId: newTokenId,
      expiresAt: newRememberExpiresAt,
      cookieValue: `${row.family_id}.${newTokenId}.${newSecret}`,
    },
  };
};

export const consumeRememberToken = (db, rawValue, { req = null } = {}) => {
  const parsed = parseRememberCookie(rawValue);
  if (!parsed) return { ok: false, reason: "invalid" };
  const row = db
    .prepare(
      `SELECT id, family_id, username, session_version, secret_hash, created_at,
              expires_at, used_at, revoked_at, replaced_by
         FROM remember_tokens
        WHERE id = ?`,
    )
    .get(parsed.tokenId);
  if (!row || row.family_id !== parsed.familyId) {
    return { ok: false, reason: "invalid" };
  }
  const presentedHash = sha256(parsed.secret);
  if (!timingSafeEqualHex(presentedHash, row.secret_hash)) {
    return { ok: false, reason: "invalid" };
  }
  if (row.used_at || row.revoked_at || row.replaced_by) {
    revokeRememberFamily(db, row.family_id, { username: row.username });
    logAudit(db, {
      req,
      username: row.username,
      action: "auth.remember_theft_detected",
      status: "blocked",
      metadata: { familyId: row.family_id, tokenId: row.id },
    });
    return { ok: false, reason: "reused", theft: true };
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare(
      "UPDATE remember_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
    ).run(nowIso(), row.id);
    return { ok: false, reason: "expired" };
  }
  const credential = getUserCredential(db, row.username);
  if (
    !credential ||
    Number(credential.session_version) !== Number(row.session_version) ||
    (credential.status && credential.status !== "active")
  ) {
    revokeRememberFamily(db, row.family_id, { username: row.username });
    return { ok: false, reason: "session_version_mismatch" };
  }
  // Un profil protégé par 2FA ne restaure jamais de session via Remember Me :
  // la session complète exige le second facteur. Tout ancien jeton est révoqué.
  if (hasEnabledTotp(db, row.username)) {
    revokeRememberFamily(db, row.family_id, { username: row.username });
    logAudit(db, {
      req,
      username: row.username,
      action: "auth.remember_rejected",
      status: "blocked",
      metadata: { reason: "mfa_required", tokenId: row.id },
    });
    return { ok: false, reason: "mfa_required" };
  }
  try {
    return rotateRememberToken(db, row, { req });
  } catch {
    revokeRememberFamily(db, row.family_id, { username: row.username });
    logAudit(db, {
      req,
      username: row.username,
      action: "auth.remember_theft_detected",
      status: "blocked",
      metadata: { familyId: row.family_id, tokenId: row.id },
    });
    return { ok: false, reason: "reused", theft: true };
  }
};

/** Invalide un cookie Remember Me après vérification de son secret. */
export const invalidateRememberCookie = (db, rawValue) => {
  const parsed = parseRememberCookie(rawValue);
  if (!parsed) return false;
  const row = db
    .prepare(
      "SELECT id, family_id, secret_hash FROM remember_tokens WHERE id = ?",
    )
    .get(parsed.tokenId);
  if (!row || row.family_id !== parsed.familyId) return false;
  if (!timingSafeEqualHex(sha256(parsed.secret), row.secret_hash)) return false;
  revokeRememberFamily(db, row.family_id, { username: row.username });
  return true;
};

/**
 * Attache la session authentifiée à la requête. Si le cookie de session est
 * absent ou expiré mais qu'un cookie Remember Me valide est présent, la
 * session est recréée et les deux cookies sont tournés. En cas de jeton
 * Remember Me déjà utilisé, la famille est révoquée par consumeRememberToken.
 */
export const resolveRequestAuth = (db, req, res) => {
  const payload = getSessionUser(req);
  if (payload?.sessionId) {
    const credential = getUserCredential(db, payload.username);
    const sessionVersion = Number(credential?.session_version) || 1;
    if (
      credential &&
      sessionVersion === payload.sessionVersion &&
      (!credential.status || credential.status === "active")
    ) {
      const row = validateAuthSession(db, {
        sessionId: payload.sessionId,
        username: payload.username,
        sessionVersion,
      });
      if (row) {
        req.sessionUser = row.username;
        req.authSessionId = row.id;
        req.authSessionVersion = sessionVersion;
        req.authRememberFamilyId = row.remember_family_id || null;
        return;
      }
    }
    if (res) clearSessionCookie(req, res);
  }

  const rawRemember = getRememberCookieValue(req);
  if (rawRemember) {
    const result = consumeRememberToken(db, rawRemember, { req });
    if (result.ok) {
      req.sessionUser = result.username;
      req.authSessionId = result.sessionId;
      req.authSessionVersion = result.sessionVersion;
      req.authRememberFamilyId = result.remember.familyId;
      if (res) {
        setSessionCookie(req, res, result.username, result.sessionVersion, {
          sessionId: result.sessionId,
          ttlMs: SESSION_TTL,
        });
        setRememberCookie(req, res, result.remember.cookieValue, result.remember.expiresAt);
      }
      logAudit(db, {
        req,
        username: result.username,
        action: "auth.remember_rotated",
        status: "success",
      });
      return;
    }
    if (res) clearAuthCookies(req, res);
  }

  req.sessionUser = null;
  req.authSessionId = null;
  req.authSessionVersion = null;
  req.authRememberFamilyId = null;
};

export const logoutRequestSession = (db, req, res) => {
  const payload = getSessionUser(req);
  const sessionId = req.authSessionId || payload?.sessionId || null;
  const username = req.sessionUser || payload?.username || null;
  if (sessionId) {
    revokeSession(db, { sessionId, username: username || undefined });
  }
  const rawRemember = getRememberCookieValue(req);
  if (rawRemember) {
    invalidateRememberCookie(db, rawRemember);
  } else if (req.authRememberFamilyId) {
    revokeRememberFamily(db, req.authRememberFamilyId, {
      username: username || undefined,
    });
  }
  clearAuthCookies(req, res);
};

export const rememberCookieMaxAge = REMEMBER_COOKIE_MAX_AGE;

export default {
  createAuthSession,
  establishSession,
  validateAuthSession,
  revokeSession,
  revokeRememberFamily,
  revokeAllRememberTokens,
  revokeAllSessions,
  revokeOtherSessions,
  listUserSessions,
  consumeRememberToken,
  invalidateRememberCookie,
  resolveRequestAuth,
  logoutRequestSession,
  parseRememberCookie,
  rememberCookieName,
};
