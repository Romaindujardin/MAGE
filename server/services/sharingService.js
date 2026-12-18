// Partage explicite en lecture entre membres (étape 3).
//
// Un compte reste privé par défaut. Son propriétaire peut l'ouvrir en lecture
// à des membres actifs choisis. L'écriture reste réservée au propriétaire et
// un administrateur ne contourne jamais cette règle. Toute ressource étrangère
// est signalée par un 404 pour ne pas révéler son existence.

import { nowIso } from "../lib/validate.js";
import { isActiveAccount } from "./accountService.js";

export class SharingError extends Error {
  constructor(message, status = 400, code = "SHARING_ERROR") {
    super(message);
    this.name = "SharingError";
    this.status = status;
    this.code = code;
  }
}

export const listAccountShares = (db, accountId) =>
  db
    .prepare(
      `SELECT account_id, member_username, permission, created_at, created_by
         FROM account_shares
        WHERE account_id = ?
        ORDER BY member_username COLLATE NOCASE ASC`,
    )
    .all(String(accountId || ""))
    .map((row) => ({
      accountId: row.account_id,
      memberUsername: row.member_username,
      permission: row.permission,
      createdAt: row.created_at,
      createdBy: row.created_by,
    }));

const getOwnedAccountRow = (db, accountId, ownerId) =>
  db
    .prepare("SELECT id, user_id, name FROM accounts WHERE id = ? AND user_id = ?")
    .get(String(accountId || ""), String(ownerId || ""));

export const normalizeShareMembers = (members) => {
  if (!Array.isArray(members)) {
    throw new SharingError("Liste de membres invalide", 400, "INVALID_MEMBERS");
  }
  const unique = [];
  for (const raw of members) {
    const clean = String(raw ?? "").trim();
    if (!clean) continue;
    if (!unique.includes(clean)) unique.push(clean);
  }
  return unique;
};

export const replaceAccountShares = (
  db,
  { accountId, ownerId, members, actor = ownerId },
) => {
  const account = getOwnedAccountRow(db, accountId, ownerId);
  if (!account) {
    throw new SharingError("Compte introuvable", 404, "ACCOUNT_NOT_FOUND");
  }
  const cleanMembers = normalizeShareMembers(members).filter(
    (member) => member !== ownerId,
  );
  for (const member of cleanMembers) {
    if (!isActiveAccount(db, member)) {
      throw new SharingError(
        `Le membre « ${member} » n'existe pas ou n'est pas actif.`,
        400,
        "MEMBER_NOT_FOUND",
      );
    }
  }
  const now = nowIso();
  db.transaction(() => {
    db.prepare("DELETE FROM account_shares WHERE account_id = ?").run(
      account.id,
    );
    const insert = db.prepare(
      `INSERT INTO account_shares
         (account_id, member_username, permission, created_at, created_by)
       VALUES (?, ?, 'read', ?, ?)`,
    );
    for (const member of cleanMembers) {
      insert.run(account.id, member, now, String(actor));
    }
  })();
  return listAccountShares(db, account.id);
};

/**
 * Tableau de bord « foyer » : uniquement les comptes du membre et ceux
 * explicitement partagés avec lui. Aucun compte privé d'un autre membre.
 */
export const getHouseholdOverview = (db, userId) => {
  const ownedRows = db
    .prepare(
      `SELECT a.id, a.name, a.type, a.balance, a.currency, a.user_id, a.is_archived,
              a.color, a.provider, a.updated_at,
              (SELECT COUNT(*) FROM account_shares s WHERE s.account_id = a.id) AS share_count,
              u.display_name AS owner_display_name
         FROM accounts a
         LEFT JOIN user_credentials u ON u.username = a.user_id
        WHERE a.user_id = ? AND a.is_archived = 0
        ORDER BY a.type, a.name`,
    )
    .all(userId);
  const sharedRows = db
    .prepare(
      `SELECT a.id, a.name, a.type, a.balance, a.currency, a.user_id, a.is_archived,
              a.color, a.provider, a.updated_at,
              u.display_name AS owner_display_name
         FROM accounts a
         JOIN account_shares s ON s.account_id = a.id
         LEFT JOIN user_credentials u ON u.username = a.user_id
        WHERE s.member_username = ? AND a.user_id <> ? AND a.is_archived = 0
        ORDER BY a.type, a.name`,
    )
    .all(userId, userId);

  const mapRow = (row, access) => ({
    id: row.id,
    name: row.name,
    type: row.type,
    balance: Number(row.balance) || 0,
    currency: row.currency || "EUR",
    ownerId: row.user_id,
    ownerName: row.owner_display_name || row.user_id,
    access,
    shareCount: access === "owner" ? Number(row.share_count) || 0 : 0,
    color: row.color || null,
    provider: row.provider || null,
    updatedAt: row.updated_at || null,
  });
  const accounts = [
    ...ownedRows.map((row) => mapRow(row, "owner")),
    ...sharedRows.map((row) => mapRow(row, "shared")),
  ];
  const byCurrency = new Map();
  for (const account of accounts) {
    byCurrency.set(
      account.currency,
      (byCurrency.get(account.currency) || 0) + account.balance,
    );
  }
  return {
    scope: "household",
    accounts,
    totals: {
      count: accounts.length,
      sharedCount: sharedRows.length,
      byCurrency: Array.from(byCurrency.entries()).map(
        ([currency, balance]) => ({
          currency,
          balance: Math.round(balance * 100) / 100,
        }),
      ),
    },
  };
};

export default {
  SharingError,
  listAccountShares,
  normalizeShareMembers,
  replaceAccountShares,
  getHouseholdOverview,
};
