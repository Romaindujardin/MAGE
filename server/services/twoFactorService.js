// Gestion du second facteur TOTP et des codes de secours par profil.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import { decryptJson, encryptJson } from "../lib/secrets.js";
import {
  buildOtpAuthUrl,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  normalizeRecoveryCode,
  timingSafeHashEqual,
  verifyTotp,
} from "../lib/totp.js";

const RECOVERY_CODE_COUNT = 10;

export const getTotpRow = (db, username) =>
  db
    .prepare(
      "SELECT username, secret_encrypted, enabled, last_used_counter, created_at, confirmed_at, updated_at FROM user_totp WHERE username = ?",
    )
    .get(String(username || "")) || null;

export const hasEnabledTotp = (db, username) =>
  Boolean(getTotpRow(db, username)?.enabled);

export const getTotpStatus = (db, username) => {
  const row = getTotpRow(db, username);
  const remaining = db
    .prepare(
      "SELECT COUNT(*) AS count FROM user_recovery_codes WHERE username = ? AND used_at IS NULL",
    )
    .get(String(username || ""))?.count;
  return {
    enabled: Boolean(row?.enabled),
    pending: Boolean(row && !row.enabled),
    recoveryCodesRemaining: Number(remaining) || 0,
  };
};

export const startTotpSetup = (db, username) => {
  const clean = String(username || "").trim();
  const existing = getTotpRow(db, clean);
  if (existing?.enabled) {
    throw new Error("Le second facteur est déjà activé pour ce profil.");
  }
  const secret = generateTotpSecret();
  const encrypted = encryptJson({ secret });
  const now = nowIso();
  db.prepare(
    `INSERT INTO user_totp
       (username, secret_encrypted, enabled, last_used_counter, created_at, confirmed_at, updated_at)
     VALUES (?, ?, 0, NULL, ?, NULL, ?)
     ON CONFLICT(username) DO UPDATE SET
       secret_encrypted = excluded.secret_encrypted,
       enabled = 0,
       last_used_counter = NULL,
       confirmed_at = NULL,
       updated_at = excluded.updated_at`,
  ).run(clean, encrypted, now, now);
  return {
    secret,
    otpauthUrl: buildOtpAuthUrl({ username: clean, secret }),
  };
};

const storeRecoveryCodes = (db, username, codes) => {
  db.prepare("DELETE FROM user_recovery_codes WHERE username = ?").run(username);
  const insert = db.prepare(
    `INSERT INTO user_recovery_codes (id, username, code_hash, salt, used_at, created_at)
     VALUES (?, ?, ?, ?, NULL, ?)`,
  );
  const createdAt = nowIso();
  const tx = db.transaction((items) => {
    for (const code of items) {
      const salt = crypto.randomBytes(16).toString("hex");
      insert.run(
        crypto.randomUUID(),
        username,
        hashRecoveryCode(code, salt),
        salt,
        createdAt,
      );
    }
  });
  tx(codes);
};

export const enableTotp = (db, username, code) => {
  const clean = String(username || "").trim();
  const row = getTotpRow(db, clean);
  if (!row) {
    throw new Error("Initialisez d'abord le second facteur.");
  }
  if (row.enabled) {
    throw new Error("Le second facteur est déjà activé.");
  }
  const { secret } = decryptJson(row.secret_encrypted);
  const check = verifyTotp(secret, code, { lastUsedCounter: null });
  if (!check.valid) {
    throw new Error("Code TOTP invalide.");
  }
  const now = nowIso();
  db.prepare(
    `UPDATE user_totp
        SET enabled = 1, last_used_counter = ?, confirmed_at = ?, updated_at = ?
      WHERE username = ?`,
  ).run(check.counter, now, now, clean);
  const recoveryCodes = generateRecoveryCodes(RECOVERY_CODE_COUNT);
  storeRecoveryCodes(db, clean, recoveryCodes);
  return { success: true, recoveryCodes };
};

export const disableTotp = (db, username) => {
  const clean = String(username || "").trim();
  db.transaction(() => {
    db.prepare("DELETE FROM user_totp WHERE username = ?").run(clean);
    db.prepare("DELETE FROM user_recovery_codes WHERE username = ?").run(clean);
  })();
  return { success: true };
};

const verifyRecoveryFactor = (db, username, code) => {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length < 8) return null;
  const rows = db
    .prepare(
      "SELECT id, code_hash, salt FROM user_recovery_codes WHERE username = ? AND used_at IS NULL",
    )
    .all(username);
  for (const row of rows) {
    const hash = hashRecoveryCode(normalized, row.salt);
    if (timingSafeHashEqual(hash, row.code_hash)) {
      const result = db
        .prepare(
          "UPDATE user_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL",
        )
        .run(nowIso(), row.id);
      if (result.changes === 1) return { method: "recovery_code" };
    }
  }
  return null;
};

/**
 * Vérifie un code TOTP ou un code de secours pour un profil dont le second
 * facteur est activé. Un code TOTP déjà utilisé est refusé (anti-rejeu).
 */
export const verifySecondFactor = (db, username, code) => {
  const clean = String(username || "").trim();
  const row = getTotpRow(db, clean);
  if (!row?.enabled) return { valid: false, reason: "totp_disabled" };
  let secret;
  try {
    ({ secret } = decryptJson(row.secret_encrypted));
  } catch {
    return { valid: false, reason: "totp_unreadable" };
  }
  const check = verifyTotp(secret, code, {
    lastUsedCounter: row.last_used_counter,
  });
  if (check.valid) {
    const update = db
      .prepare(
        `UPDATE user_totp
            SET last_used_counter = ?, updated_at = ?
          WHERE username = ?
            AND (last_used_counter IS NULL OR last_used_counter < ?)`,
      )
      .run(check.counter, nowIso(), clean, check.counter);
    if (update.changes === 1) {
      return { valid: true, method: "totp" };
    }
    return { valid: false, reason: "totp_replayed" };
  }
  const recovery = verifyRecoveryFactor(db, clean, code);
  if (recovery) return { valid: true, ...recovery };
  return { valid: false, reason: "invalid_code" };
};

export default {
  getTotpStatus,
  hasEnabledTotp,
  startTotpSetup,
  enableTotp,
  disableTotp,
  verifySecondFactor,
};
