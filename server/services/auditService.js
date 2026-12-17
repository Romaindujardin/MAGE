// Journal d'audit des événements de sécurité.
//
// Chaque entrée contient le hash de l'entrée précédente : une modification ou
// une suppression silencieuse casse la chaîne. Les erreurs d'écriture ne
// doivent jamais bloquer l'action métier, mais elles sont signalées.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";

const MAX_METADATA_LENGTH = 4000;

const clientIp = (req) => {
  if (!req) return null;
  const forwarded = req.headers?.["x-forwarded-for"];
  const firstForwarded = Array.isArray(forwarded)
    ? forwarded[0]
    : String(forwarded || "").split(",")[0];
  const raw =
    (firstForwarded && firstForwarded.trim()) ||
    req.ip ||
    req.socket?.remoteAddress ||
    null;
  return raw ? String(raw).slice(0, 80) : null;
};

const userAgent = (req) => {
  const value = req?.headers?.["user-agent"];
  return value ? String(value).slice(0, 300) : null;
};

export const hashAuditEntry = ({
  previousHash,
  username,
  action,
  status,
  createdAt,
  metadataJson,
}) =>
  crypto
    .createHash("sha256")
    .update(
      [
        previousHash || "",
        username || "",
        action || "",
        status || "",
        createdAt || "",
        metadataJson || "",
      ].join("|"),
    )
    .digest("hex");

export function logAudit(
  db,
  { req = null, username = null, action, status = "success", metadata = null },
) {
  if (!db || !action) return null;
  try {
    let metadataJson = null;
    if (metadata && typeof metadata === "object") {
      metadataJson = JSON.stringify(metadata).slice(0, MAX_METADATA_LENGTH);
    }
    const previous = db
      .prepare(
        "SELECT entry_hash FROM audit_log ORDER BY rowid DESC LIMIT 1",
      )
      .get();
    const previousHash = previous?.entry_hash || null;
    const createdAt = nowIso();
    const entryHash = hashAuditEntry({
      previousHash,
      username,
      action,
      status,
      createdAt,
      metadataJson,
    });
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO audit_log
         (id, username, action, status, ip, user_agent, metadata_json,
          previous_hash, entry_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      username ? String(username).slice(0, 64) : null,
      String(action).slice(0, 100),
      String(status || "success").slice(0, 32),
      clientIp(req),
      userAgent(req),
      metadataJson,
      previousHash,
      entryHash,
      createdAt,
    );
    return { id, entryHash };
  } catch (error) {
    console.warn(`[audit] écriture impossible : ${error.message}`);
    return null;
  }
}

export function listAudit(db, username, { limit = 100 } = {}) {
  if (!db) return [];
  const bounded = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const rows = db
    .prepare(
      `SELECT id, username, action, status, ip, user_agent, metadata_json,
              entry_hash, created_at
         FROM audit_log
        WHERE username = ?
        ORDER BY rowid DESC
        LIMIT ?`,
    )
    .all(String(username || ""), bounded);
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    status: row.status,
    ip: row.ip,
    userAgent: row.user_agent,
    metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null,
    entryHash: row.entry_hash,
    createdAt: row.created_at,
  }));
}

/** Vérifie l'intégrité de la chaîne d'audit. Retourne false si elle est cassée. */
export function verifyAuditChain(db) {
  try {
    const rows = db
      .prepare(
        `SELECT username, action, status, metadata_json, previous_hash,
                entry_hash, created_at
           FROM audit_log
          ORDER BY rowid ASC`,
      )
      .all();
    let expectedPrevious = null;
    for (const row of rows) {
      if ((row.previous_hash || null) !== expectedPrevious) return false;
      const recomputed = hashAuditEntry({
        previousHash: expectedPrevious,
        username: row.username,
        action: row.action,
        status: row.status,
        createdAt: row.created_at,
        metadataJson: row.metadata_json,
      });
      if (recomputed !== row.entry_hash) return false;
      expectedPrevious = row.entry_hash;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Reconstruit la chaîne d'audit après une suppression autorisée de lignes
 * (suppression d'un profil ou purge d'une sauvegarde) : les entrées restantes
 * sont re-chaînées dans leur ordre d'origine afin que verifyAuditChain reste
 * valide sans conserver les données supprimées.
 */
export function rebuildAuditChain(db) {
  if (!db) return false;
  try {
    const rows = db
      .prepare(
        `SELECT rowid, username, action, status, metadata_json, created_at
           FROM audit_log
          ORDER BY rowid ASC`,
      )
      .all();
    const update = db.prepare(
      "UPDATE audit_log SET previous_hash = ?, entry_hash = ? WHERE rowid = ?",
    );
    let expectedPrevious = null;
    const run = db.transaction(() => {
      for (const row of rows) {
        const entryHash = hashAuditEntry({
          previousHash: expectedPrevious,
          username: row.username,
          action: row.action,
          status: row.status,
          createdAt: row.created_at,
          metadataJson: row.metadata_json,
        });
        update.run(expectedPrevious, entryHash, row.rowid);
        expectedPrevious = entryHash;
      }
    });
    run();
    return true;
  } catch (error) {
    console.warn(`[audit] reconstruction impossible : ${error.message}`);
    return false;
  }
}

export default {
  logAudit,
  listAudit,
  verifyAuditChain,
  rebuildAuditChain,
  hashAuditEntry,
};
