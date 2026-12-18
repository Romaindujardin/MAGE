// Foyers Budget & Stratégie : un seul foyer actif par compte.
//
// Un foyer regroupe un hôte (créateur) et des membres invités par identifiant
// de compte réel. Les données Budget/Stratégie du foyer vivent dans un espace
// dédié (`hh_<householdId>`), copié depuis l'hôte à la création. Les données
// personnelles de chaque compte restent intactes et reviennent dès qu'il
// quitte le foyer.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import { isActiveAccount, listPublicAccounts } from "./accountService.js";
import {
  captureBudgetPayload,
  createBudgetBackupSnapshot,
} from "./budgetBackupService.js";

export class BudgetHouseholdError extends Error {
  constructor(message, status = 400, code = "BUDGET_HOUSEHOLD_ERROR") {
    super(message);
    this.name = "BudgetHouseholdError";
    this.status = status;
    this.code = code;
  }
}

export const BUDGET_HOUSEHOLD_MODES = ["couple", "family"];
export const budgetScopeId = (householdId) => `hh_${householdId}`;

const tableExists = (db, table) =>
  Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(table),
  );

const columnExists = (db, table, column) => {
  if (!tableExists(db, table)) return false;
  try {
    return db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .some((row) => row.name === column);
  } catch {
    return false;
  }
};

const displayName = (db, username) => {
  try {
    const row = db
      .prepare("SELECT display_name FROM user_credentials WHERE username = ?")
      .get(username);
    return row?.display_name || username;
  } catch {
    return username;
  }
};

const uniqueUsernames = (raw) => {
  if (!Array.isArray(raw)) {
    throw new BudgetHouseholdError(
      "Liste d'invitations invalide.",
      400,
      "INVALID_INVITEES",
    );
  }
  const seen = [];
  for (const value of raw) {
    const clean = String(value ?? "").trim();
    if (!clean || seen.includes(clean)) continue;
    seen.push(clean);
  }
  return seen;
};

const getMembership = (db, username) => {
  if (!tableExists(db, "budget_household_members")) return null;
  return (
    db
      .prepare(
        `SELECT m.household_id, m.username, m.role, m.slot_id, m.joined_at,
                h.name, h.mode, h.created_by, h.created_at, h.updated_at
           FROM budget_household_members m
           JOIN budget_households h ON h.id = m.household_id
          WHERE m.username = ?`,
      )
      .get(String(username || "")) || null
  );
};

const listSlotMembers = (db, householdId) => {
  if (!tableExists(db, "budget_household_members")) return [];
  try {
    return db
      .prepare(
        `SELECT m.username, m.role, m.slot_id, m.joined_at,
                u.display_name
           FROM budget_household_members m
           LEFT JOIN user_credentials u ON u.username = m.username
          WHERE m.household_id = ?
          ORDER BY CAST(SUBSTR(m.slot_id, 7) AS INTEGER) ASC, m.joined_at ASC`,
      )
      .all(String(householdId));
  } catch {
    return db
      .prepare(
        `SELECT username, role, slot_id, joined_at, NULL AS display_name
           FROM budget_household_members
          WHERE household_id = ?
          ORDER BY joined_at ASC`,
      )
      .all(String(householdId));
  }
};

const formatMember = (row) => ({
  username: row.username,
  displayName: row.display_name || row.username,
  role: row.role === "owner" ? "owner" : "member",
  slotId: row.slot_id,
  joinedAt: row.joined_at,
});

const listHouseholdInvitations = (db, householdId) => {
  if (!tableExists(db, "budget_household_invitations")) return [];
  return db
    .prepare(
      `SELECT i.id, i.household_id, i.username, i.invited_by, i.status,
              i.created_at, i.responded_at,
              u.display_name AS invited_display_name,
              inv.display_name AS inviter_display_name
         FROM budget_household_invitations i
         LEFT JOIN user_credentials u ON u.username = i.username
         LEFT JOIN user_credentials inv ON inv.username = i.invited_by
        WHERE i.household_id = ? AND i.status = 'pending'
        ORDER BY i.created_at ASC`,
    )
    .all(String(householdId))
    .map((row) => ({
      id: row.id,
      householdId: row.household_id,
      username: row.username,
      displayName: row.invited_display_name || row.username,
      invitedBy: row.invited_by,
      inviterName: row.inviter_display_name || row.invited_by,
      status: row.status,
      createdAt: row.created_at,
      respondedAt: row.responded_at,
    }));
};

const listReceivedInvitations = (db, username) => {
  if (!tableExists(db, "budget_household_invitations")) return [];
  return db
    .prepare(
      `SELECT i.id, i.household_id, i.username, i.invited_by, i.status,
              i.created_at, h.name AS household_name, h.mode AS household_mode,
              inv.display_name AS inviter_display_name,
              (SELECT COUNT(*) FROM budget_household_members m
                WHERE m.household_id = i.household_id) AS member_count
         FROM budget_household_invitations i
         JOIN budget_households h ON h.id = i.household_id
         LEFT JOIN user_credentials inv ON inv.username = i.invited_by
        WHERE i.username = ? AND i.status = 'pending'
        ORDER BY i.created_at ASC`,
    )
    .all(String(username || ""))
    .map((row) => ({
      id: row.id,
      householdId: row.household_id,
      householdName: row.household_name,
      mode: row.household_mode === "family" ? "family" : "couple",
      username: row.username,
      invitedBy: row.invited_by,
      inviterName: row.inviter_display_name || row.invited_by,
      status: row.status,
      createdAt: row.created_at,
      memberCount: Number(row.member_count) || 0,
    }));
};

export const getBudgetHouseholdState = (db, username) => {
  const membership = getMembership(db, username);
  let household = null;
  if (membership) {
    const members = listSlotMembers(db, membership.household_id);
    household = {
      id: membership.household_id,
      name: membership.name,
      mode: membership.mode === "family" ? "family" : "couple",
      owner: membership.created_by,
      createdAt: membership.created_at,
      updatedAt: membership.updated_at,
      myRole: membership.role === "owner" ? "owner" : "member",
      members: members.map(formatMember),
      invitations: listHouseholdInvitations(db, membership.household_id),
    };
  }
  let accounts = [];
  try {
    accounts = listPublicAccounts(db).map((account) => ({
      username: account.username,
      displayName: account.displayName || account.username,
    }));
  } catch {
    accounts = [];
  }
  return {
    household,
    invitations: listReceivedInvitations(db, username),
    accounts,
  };
};

export const getReceivedBudgetHouseholdInvitations = (db, username) =>
  listReceivedInvitations(db, username);

const nextSlotId = (db, householdId) => {
  const rows = db
    .prepare("SELECT slot_id FROM budget_household_members WHERE household_id = ?")
    .all(householdId);
  let max = 0;
  for (const row of rows) {
    const match = /^person(\d+)$/.exec(String(row.slot_id || ""));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `person${max + 1}`;
};

const assertCanJoinHousehold = (db, username, targetHouseholdId) => {
  const existing = getMembership(db, username);
  if (existing && existing.household_id !== targetHouseholdId) {
    throw new BudgetHouseholdError(
      "Ce compte fait déjà partie d'un foyer Budget & Stratégie.",
      409,
      "ALREADY_IN_HOUSEHOLD",
    );
  }
};

const countPendingAndMembers = (db, householdId) => {
  const members = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM budget_household_members WHERE household_id = ?",
      )
      .get(householdId)?.count || 0,
  );
  const pending = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM budget_household_invitations WHERE household_id = ? AND status = 'pending'",
      )
      .get(householdId)?.count || 0,
  );
  return { members, pending };
};

// ─── Copie et suppression des données du foyer ────────────────────────────

const copyBudgetDataToScope = (db, fromUser, scopeId) => {
  const now = nowIso();

  if (tableExists(db, "savings_strategies")) {
    const row = db
      .prepare("SELECT strategy_json, updated_at FROM savings_strategies WHERE user_id = ?")
      .get(fromUser);
    if (row) {
      db.prepare(
        `INSERT OR REPLACE INTO savings_strategies (user_id, strategy_json, updated_at)
         VALUES (?, ?, ?)`,
      ).run(scopeId, row.strategy_json, row.updated_at || now);
    }
  }

  if (tableExists(db, "savings_monthly_strategies")) {
    const rows = db
      .prepare(
        "SELECT month, strategy_json, updated_at FROM savings_monthly_strategies WHERE user_id = ?",
      )
      .all(fromUser);
    const insert = db.prepare(
      `INSERT OR REPLACE INTO savings_monthly_strategies
         (id, user_id, month, strategy_json, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(
        `${scopeId}_${row.month}`,
        scopeId,
        row.month,
        row.strategy_json,
        row.updated_at || now,
      );
    }
  }

  if (tableExists(db, "tricount_expenses")) {
    const hasSplitAmounts = columnExists(db, "tricount_expenses", "split_amounts_json");
    const rows = db
      .prepare("SELECT * FROM tricount_expenses WHERE user_id = ?")
      .all(fromUser);
    const insert = db.prepare(
      `INSERT INTO tricount_expenses (
         id, user_id, month, date, label, amount, payer_person_id,
         pocket_id, pocket_name, sub_pocket_id, sub_pocket_name,
         split_method, nature, source, bank_account, bank_reference,
         bank_row_id, notes, created_at${hasSplitAmounts ? ", split_amounts_json" : ""}
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${hasSplitAmounts ? ", ?" : ""})`,
    );
    for (const row of rows) {
      const values = [
        crypto.randomUUID(),
        scopeId,
        row.month,
        row.date,
        row.label,
        row.amount,
        row.payer_person_id,
        row.pocket_id,
        row.pocket_name,
        row.sub_pocket_id,
        row.sub_pocket_name,
        row.split_method,
        row.nature,
        row.source,
        row.bank_account,
        row.bank_reference,
        row.bank_row_id,
        row.notes,
        row.created_at,
      ];
      if (hasSplitAmounts) values.push(row.split_amounts_json ?? null);
      insert.run(...values);
    }
  }

  if (tableExists(db, "tricount_incomes")) {
    const rows = db
      .prepare("SELECT * FROM tricount_incomes WHERE user_id = ?")
      .all(fromUser);
    const insert = db.prepare(
      `INSERT INTO tricount_incomes (
         id, user_id, month, date, label, amount, beneficiary_person_id,
         source, bank_account, bank_reference, bank_row_id, notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(
        crypto.randomUUID(),
        scopeId,
        row.month,
        row.date,
        row.label,
        row.amount,
        row.beneficiary_person_id,
        row.source,
        row.bank_account,
        row.bank_reference,
        row.bank_row_id,
        row.notes,
        row.created_at,
      );
    }
  }

  if (tableExists(db, "tricount_configs")) {
    const hasMemberIncomes = columnExists(db, "tricount_configs", "member_incomes_json");
    const rows = db
      .prepare("SELECT * FROM tricount_configs WHERE user_id = ?")
      .all(fromUser);
    const insert = db.prepare(
      `INSERT OR REPLACE INTO tricount_configs (
         id, month, user_id, p1_income, p2_income, is_strategy_applied,
         applied_strategy_date, target_savings_rate, notes${hasMemberIncomes ? ", member_incomes_json" : ""}
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?${hasMemberIncomes ? ", ?" : ""})`,
    );
    for (const row of rows) {
      const values = [
        `${scopeId}_${row.month}`,
        row.month,
        scopeId,
        row.p1_income,
        row.p2_income,
        row.is_strategy_applied,
        row.applied_strategy_date,
        row.target_savings_rate,
        row.notes,
      ];
      if (hasMemberIncomes) values.push(row.member_incomes_json ?? null);
      insert.run(...values);
    }
  }
};

export const deleteBudgetScopeData = (db, scopeId) => {
  const cleanScope = String(scopeId);
  for (const table of [
    "tricount_expenses",
    "tricount_incomes",
    "tricount_configs",
    "tricount_tombstones",
    "savings_strategies",
    "savings_monthly_strategies",
  ]) {
    if (!tableExists(db, table)) continue;
    db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(cleanScope);
  }
  // Les sauvegardes internes de l'espace supprimé ne doivent pas survivre à
  // la disparition du foyer (dernier membre parti ou compte supprimé).
  if (tableExists(db, "budget_backups")) {
    db.prepare("DELETE FROM budget_backups WHERE scope_id = ?").run(cleanScope);
  }
  if (tableExists(db, "budget_scope_revisions")) {
    db.prepare("DELETE FROM budget_scope_revisions WHERE scope_id = ?").run(
      cleanScope,
    );
  }
};

const transferOwnershipIfNeeded = (db, householdId, leavingUsername) => {
  const household = db
    .prepare("SELECT created_by FROM budget_households WHERE id = ?")
    .get(householdId);
  if (!household || household.created_by !== leavingUsername) return;
  const remaining = listSlotMembers(db, householdId);
  if (remaining.length === 0) return;
  const nextOwner = remaining[0];
  const now = nowIso();
  db.prepare(
    "UPDATE budget_households SET created_by = ?, updated_at = ? WHERE id = ?",
  ).run(nextOwner.username, now, householdId);
  db.prepare(
    "UPDATE budget_household_members SET role = 'owner' WHERE household_id = ? AND username = ?",
  ).run(householdId, nextOwner.username);
};

const removeMembershipInternal = (db, membership) => {
  db.prepare(
    "DELETE FROM budget_household_members WHERE household_id = ? AND username = ?",
  ).run(membership.household_id, membership.username);
  const remaining = db
    .prepare(
      "SELECT COUNT(*) AS count FROM budget_household_members WHERE household_id = ?",
    )
    .get(membership.household_id);
  if (Number(remaining?.count || 0) === 0) {
    db.prepare("DELETE FROM budget_household_invitations WHERE household_id = ?").run(
      membership.household_id,
    );
    db.prepare("DELETE FROM budget_households WHERE id = ?").run(
      membership.household_id,
    );
    deleteBudgetScopeData(db, budgetScopeId(membership.household_id));
    return;
  }
  transferOwnershipIfNeeded(db, membership.household_id, membership.username);
  db.prepare("UPDATE budget_households SET updated_at = ? WHERE id = ?").run(
    nowIso(),
    membership.household_id,
  );
};

// ─── Opérations métier ─────────────────────────────────────────────────────

export const createBudgetHousehold = (
  db,
  { owner, mode, invite, name } = {},
) => {
  const cleanOwner = String(owner || "").trim();
  if (!cleanOwner || !isActiveAccount(db, cleanOwner)) {
    throw new BudgetHouseholdError("Compte introuvable.", 404, "ACCOUNT_NOT_FOUND");
  }
  const cleanMode = mode === "family" ? "family" : mode === "couple" ? "couple" : null;
  if (!cleanMode) {
    throw new BudgetHouseholdError(
      "Mode de foyer invalide (couple ou family).",
      400,
      "INVALID_MODE",
    );
  }
  if (getMembership(db, cleanOwner)) {
    throw new BudgetHouseholdError(
      "Vous avez déjà un foyer Budget & Stratégie actif.",
      409,
      "ALREADY_IN_HOUSEHOLD",
    );
  }
  const invitees = uniqueUsernames(invite).filter((user) => user !== cleanOwner);
  if (cleanMode === "couple" && invitees.length !== 1) {
    throw new BudgetHouseholdError(
      "Le mode Couple demande exactement un compte invité.",
      400,
      "COUPLE_REQUIRES_ONE_INVITEE",
    );
  }
  if (cleanMode === "family" && invitees.length < 2) {
    throw new BudgetHouseholdError(
      "Le mode Famille demande au moins deux comptes invités.",
      400,
      "FAMILY_REQUIRES_TWO_INVITEES",
    );
  }
  for (const username of invitees) {
    if (!isActiveAccount(db, username)) {
      throw new BudgetHouseholdError(
        `Le compte « ${username} » n'existe pas ou n'est pas actif.`,
        400,
        "MEMBER_NOT_FOUND",
      );
    }
    if (getMembership(db, username)) {
      throw new BudgetHouseholdError(
        `Le compte « ${username} » fait déjà partie d'un foyer.`,
        409,
        "MEMBER_ALREADY_IN_HOUSEHOLD",
      );
    }
  }

  const householdId = crypto.randomUUID();
  const scopeId = budgetScopeId(householdId);
  const now = nowIso();
  const ownerName = displayName(db, cleanOwner);
  const ownerPayload = captureBudgetPayload(db, cleanOwner);
  db.transaction(() => {
    db.prepare(
      `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      householdId,
      String(name || "").trim() || `Foyer de ${ownerName}`,
      cleanMode,
      cleanOwner,
      now,
      now,
    );
    copyBudgetDataToScope(db, cleanOwner, scopeId);
    createBudgetBackupSnapshot(db, {
      scopeId,
      householdId,
      username: cleanOwner,
      label: "Avant création du foyer",
      reason: "pre_household_create",
      payload: ownerPayload,
    });
    db.prepare(
      `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
       VALUES (?, ?, 'owner', 'person1', ?)`,
    ).run(householdId, cleanOwner, now);
    const insertInvite = db.prepare(
      `INSERT INTO budget_household_invitations
         (id, household_id, username, invited_by, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
    );
    for (const username of invitees) {
      insertInvite.run(crypto.randomUUID(), householdId, username, cleanOwner, now);
    }
  })();
  return getBudgetHouseholdState(db, cleanOwner);
};

export const updateBudgetHouseholdMode = (db, { actor, mode } = {}) => {
  const membership = getMembership(db, actor);
  if (!membership) {
    throw new BudgetHouseholdError(
      "Aucun foyer Budget & Stratégie actif.",
      404,
      "NO_HOUSEHOLD",
    );
  }
  if (membership.role !== "owner") {
    throw new BudgetHouseholdError(
      "Seul l'hôte du foyer peut changer le mode.",
      403,
      "OWNER_REQUIRED",
    );
  }
  const cleanMode = mode === "family" ? "family" : mode === "couple" ? "couple" : null;
  if (!cleanMode) {
    throw new BudgetHouseholdError(
      "Mode de foyer invalide (couple ou family).",
      400,
      "INVALID_MODE",
    );
  }
  if (cleanMode === "couple") {
    const { members, pending } = countPendingAndMembers(db, membership.household_id);
    if (members + pending > 2) {
      throw new BudgetHouseholdError(
        "Le mode Couple est limité à 2 membres au total.",
        409,
        "HOUSEHOLD_FULL",
      );
    }
  }
  if (membership.mode !== cleanMode) {
    db.transaction(() => {
      createBudgetBackupSnapshot(db, {
        scopeId: budgetScopeId(membership.household_id),
        householdId: membership.household_id,
        username: actor,
        label: "Avant changement de mode du foyer",
        reason: "pre_household_change",
      });
      db.prepare(
        "UPDATE budget_households SET mode = ?, updated_at = ? WHERE id = ?",
      ).run(cleanMode, nowIso(), membership.household_id);
    })();
  }
  return getBudgetHouseholdState(db, actor);
};

export const inviteToBudgetHousehold = (db, { actor, username } = {}) => {
  const membership = getMembership(db, actor);
  if (!membership) {
    throw new BudgetHouseholdError(
      "Aucun foyer Budget & Stratégie actif.",
      404,
      "NO_HOUSEHOLD",
    );
  }
  if (membership.role !== "owner") {
    throw new BudgetHouseholdError(
      "Seul l'hôte du foyer peut envoyer des invitations.",
      403,
      "OWNER_REQUIRED",
    );
  }
  const target = String(username ?? "").trim();
  if (!target) {
    throw new BudgetHouseholdError("Identifiant invité requis.", 400, "INVALID_INVITEES");
  }
  if (target === actor) {
    throw new BudgetHouseholdError("Vous ne pouvez pas vous inviter.", 400, "SELF_INVITE");
  }
  if (!isActiveAccount(db, target)) {
    throw new BudgetHouseholdError(
      `Le compte « ${target} » n'existe pas ou n'est pas actif.`,
      400,
      "MEMBER_NOT_FOUND",
    );
  }
  const targetMembership = getMembership(db, target);
  if (targetMembership) {
    if (targetMembership.household_id === membership.household_id) {
      throw new BudgetHouseholdError(
        "Ce compte est déjà membre de votre foyer.",
        409,
        "ALREADY_MEMBER",
      );
    }
    throw new BudgetHouseholdError(
      "Ce compte fait déjà partie d'un autre foyer Budget & Stratégie.",
      409,
      "MEMBER_ALREADY_IN_HOUSEHOLD",
    );
  }
  const existing = db
    .prepare(
      `SELECT id FROM budget_household_invitations
        WHERE household_id = ? AND username = ? AND status = 'pending'`,
    )
    .get(membership.household_id, target);
  if (existing) {
    throw new BudgetHouseholdError(
      "Une invitation est déjà en attente pour ce compte.",
      409,
      "INVITATION_PENDING",
    );
  }
  if (membership.mode === "couple") {
    const { members, pending } = countPendingAndMembers(db, membership.household_id);
    if (members + pending >= 2) {
      throw new BudgetHouseholdError(
        "Le foyer Couple est complet (2 membres maximum). Passez en mode Famille pour inviter davantage de comptes.",
        409,
        "HOUSEHOLD_FULL",
      );
    }
  }
  const now = nowIso();
  db.prepare(
    `INSERT INTO budget_household_invitations
       (id, household_id, username, invited_by, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
  ).run(crypto.randomUUID(), membership.household_id, target, actor, now);
  db.prepare("UPDATE budget_households SET updated_at = ? WHERE id = ?").run(
    now,
    membership.household_id,
  );
  return getBudgetHouseholdState(db, actor);
};

export const respondToBudgetHouseholdInvitation = (
  db,
  { invitationId, username, accept } = {},
) => {
  const invitation = db
    .prepare(
      `SELECT id, household_id, username, status FROM budget_household_invitations
        WHERE id = ? AND username = ?`,
    )
    .get(String(invitationId || ""), String(username || ""));
  if (!invitation || invitation.status !== "pending") {
    throw new BudgetHouseholdError(
      "Invitation introuvable ou déjà traitée.",
      404,
      "INVITATION_NOT_FOUND",
    );
  }
  const now = nowIso();
  if (!accept) {
    db.prepare(
      "UPDATE budget_household_invitations SET status = 'declined', responded_at = ? WHERE id = ?",
    ).run(now, invitation.id);
    return getBudgetHouseholdState(db, username);
  }
  assertCanJoinHousehold(db, username, invitation.household_id);
  const household = db
    .prepare("SELECT id, mode FROM budget_households WHERE id = ?")
    .get(invitation.household_id);
  if (!household) {
    throw new BudgetHouseholdError("Foyer introuvable.", 404, "NO_HOUSEHOLD");
  }
  const members = Number(
    db
      .prepare(
        "SELECT COUNT(*) AS count FROM budget_household_members WHERE household_id = ?",
      )
      .get(household.id)?.count || 0,
  );
  if (household.mode === "couple" && members >= 2) {
    throw new BudgetHouseholdError(
      "Ce foyer Couple est déjà complet.",
      409,
      "HOUSEHOLD_FULL",
    );
  }
  db.transaction(() => {
    createBudgetBackupSnapshot(db, {
      scopeId: budgetScopeId(household.id),
      householdId: household.id,
      username,
      label: "Avant arrivée d'un membre",
      reason: "pre_household_change",
    });
    const slotId = nextSlotId(db, household.id);
    db.prepare(
      `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
       VALUES (?, ?, 'member', ?, ?)`,
    ).run(household.id, username, slotId, now);
    db.prepare(
      "UPDATE budget_household_invitations SET status = 'accepted', responded_at = ? WHERE id = ?",
    ).run(now, invitation.id);
    // Un seul foyer actif : les autres invitations en attente sont refusées.
    db.prepare(
      `UPDATE budget_household_invitations
          SET status = 'declined', responded_at = ?
        WHERE username = ? AND status = 'pending' AND id <> ?`,
    ).run(now, username, invitation.id);
    db.prepare("UPDATE budget_households SET updated_at = ? WHERE id = ?").run(
      now,
      household.id,
    );
  })();
  return getBudgetHouseholdState(db, username);
};

export const cancelBudgetHouseholdInvitation = (db, { actor, invitationId } = {}) => {
  const membership = getMembership(db, actor);
  if (!membership) {
    throw new BudgetHouseholdError("Aucun foyer actif.", 404, "NO_HOUSEHOLD");
  }
  if (membership.role !== "owner") {
    throw new BudgetHouseholdError(
      "Seul l'hôte du foyer peut annuler une invitation.",
      403,
      "OWNER_REQUIRED",
    );
  }
  const result = db
    .prepare(
      `DELETE FROM budget_household_invitations
        WHERE id = ? AND household_id = ? AND status = 'pending'`,
    )
    .run(String(invitationId || ""), membership.household_id);
  if (result.changes === 0) {
    throw new BudgetHouseholdError(
      "Invitation introuvable.",
      404,
      "INVITATION_NOT_FOUND",
    );
  }
  return getBudgetHouseholdState(db, actor);
};

export const removeBudgetHouseholdMember = (db, { actor, username } = {}) => {
  const membership = getMembership(db, actor);
  if (!membership) {
    throw new BudgetHouseholdError("Aucun foyer actif.", 404, "NO_HOUSEHOLD");
  }
  if (membership.role !== "owner") {
    throw new BudgetHouseholdError(
      "Seul l'hôte du foyer peut retirer un membre.",
      403,
      "OWNER_REQUIRED",
    );
  }
  const target = String(username || "").trim();
  if (!target || target === actor) {
    throw new BudgetHouseholdError(
      "Utilisez « Quitter le foyer » pour quitter votre propre foyer.",
      400,
      "INVALID_MEMBER",
    );
  }
  const targetMembership = getMembership(db, target);
  if (!targetMembership || targetMembership.household_id !== membership.household_id) {
    throw new BudgetHouseholdError("Membre introuvable.", 404, "MEMBER_NOT_FOUND");
  }
  db.transaction(() => {
    createBudgetBackupSnapshot(db, {
      scopeId: budgetScopeId(membership.household_id),
      householdId: membership.household_id,
      username: actor,
      label: "Avant retrait d'un membre",
      reason: "pre_household_change",
    });
    removeMembershipInternal(db, targetMembership);
  })();
  return getBudgetHouseholdState(db, actor);
};

export const leaveBudgetHousehold = (db, { username } = {}) => {
  const membership = getMembership(db, username);
  if (!membership) {
    throw new BudgetHouseholdError(
      "Aucun foyer Budget & Stratégie actif.",
      404,
      "NO_HOUSEHOLD",
    );
  }
  db.transaction(() => {
    // Les invitations envoyées par ce membre depuis ce foyer sont annulées.
    db.prepare(
      `DELETE FROM budget_household_invitations
        WHERE household_id = ? AND invited_by = ? AND status = 'pending'`,
    ).run(membership.household_id, username);
    const householdScope = budgetScopeId(membership.household_id);
    const remaining = db
      .prepare(
        `SELECT COUNT(*) AS count FROM budget_household_members
          WHERE household_id = ? AND username <> ?`,
      )
      .get(membership.household_id, username);
    if (Number(remaining?.count || 0) === 0) {
      // Dernier membre : le foyer et ses sauvegardes vont être supprimés. On
      // conserve l'état du foyer dans une sauvegarde du compte pour permettre
      // une restauration dans l'espace solo après le départ.
      const payload = captureBudgetPayload(db, householdScope);
      createBudgetBackupSnapshot(db, {
        scopeId: username,
        householdId: null,
        username,
        label: "Avant suppression du foyer",
        reason: "pre_household_change",
        payload,
      });
    } else {
      createBudgetBackupSnapshot(db, {
        scopeId: householdScope,
        householdId: membership.household_id,
        username,
        label: "Avant départ d'un membre",
        reason: "pre_household_change",
      });
    }
    removeMembershipInternal(db, membership);
  })();
  return getBudgetHouseholdState(db, username);
};

/**
 * Nettoie les appartenances et invitations d'un profil supprimé. Utilisé à la
 * fois sur la base live et sur les copies de sauvegarde (tables optionnelles).
 */
export const purgeBudgetHouseholdUserRows = (db, username, counts = {}) => {
  if (!username) return counts;
  if (!tableExists(db, "budget_households")) return counts;
  const membership = getMembership(db, username);
  if (tableExists(db, "budget_household_invitations")) {
    counts.budget_household_invitations = db
      .prepare(
        "DELETE FROM budget_household_invitations WHERE username = ? OR invited_by = ?",
      )
      .run(username, username).changes;
  }
  if (membership) {
    db.prepare(
      "DELETE FROM budget_household_members WHERE household_id = ? AND username = ?",
    ).run(membership.household_id, membership.username);
    counts.budget_household_members = 1;
    const remaining = db
      .prepare(
        "SELECT COUNT(*) AS count FROM budget_household_members WHERE household_id = ?",
      )
      .get(membership.household_id);
    if (Number(remaining?.count || 0) === 0) {
      db.prepare("DELETE FROM budget_household_invitations WHERE household_id = ?").run(
        membership.household_id,
      );
      db.prepare("DELETE FROM budget_households WHERE id = ?").run(
        membership.household_id,
      );
      deleteBudgetScopeData(db, budgetScopeId(membership.household_id));
      counts.budget_households = 1;
    } else {
      transferOwnershipIfNeeded(db, membership.household_id, username);
    }
  }
  return counts;
};

export default {
  BudgetHouseholdError,
  budgetScopeId,
  getBudgetHouseholdState,
  getReceivedBudgetHouseholdInvitations,
  createBudgetHousehold,
  updateBudgetHouseholdMode,
  inviteToBudgetHousehold,
  respondToBudgetHouseholdInvitation,
  cancelBudgetHouseholdInvitation,
  removeBudgetHouseholdMember,
  leaveBudgetHousehold,
  purgeBudgetHouseholdUserRows,
  deleteBudgetScopeData,
};
