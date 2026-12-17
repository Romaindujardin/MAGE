// Tricount multi-membres (étape 4).
//
// Groupes de 1 (solo), 2 (couple) ou plus (3, 4…), invitations de membres
// existants, dépenses/revenus par groupe, parts configurables et soldes
// généralisés. Tous les montants sont calculés en centimes entiers.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";
import { isActiveAccount } from "./accountService.js";

export class TricountError extends Error {
  constructor(message, status = 400, code = "TRICOUNT_ERROR") {
    super(message);
    this.name = "TricountError";
    this.status = status;
    this.code = code;
  }
}

export const SPLIT_MODES = ["equal", "proportional", "fixed", "full"];

const toCents = (amount) => {
  const numeric =
    typeof amount === "number" ? amount : Number.parseFloat(String(amount ?? ""));
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new TricountError("Montant invalide (doit être positif).", 400, "INVALID_AMOUNT");
  }
  const cents = Math.round(numeric * 100);
  if (cents <= 0 || cents > 100_000_000_00) {
    throw new TricountError("Montant invalide (doit être positif).", 400, "INVALID_AMOUNT");
  }
  return cents;
};

const cleanName = (value, label, max = 120) => {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!clean) throw new TricountError(`${label} requis.`, 400, "INVALID_NAME");
  if (clean.length > max) {
    throw new TricountError(`${label} trop long (${max} caractères max).`, 400, "INVALID_NAME");
  }
  return clean;
};

const membersOf = (db, groupId, { statuses = ["active"] } = {}) => {
  const placeholders = statuses.map(() => "?").join(", ");
  return db
    .prepare(
      `SELECT m.group_id, m.username, m.role, m.status, m.invited_by,
              m.created_at, m.joined_at,
              COALESCE(NULLIF(TRIM(u.display_name), ''), m.username) AS display_name
         FROM tricount_group_members m
         LEFT JOIN user_credentials u ON u.username = m.username
        WHERE m.group_id = ? AND m.status IN (${placeholders})
        ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END,
                 m.username COLLATE NOCASE ASC`,
    )
    .all(String(groupId), ...statuses)
    .map((row) => ({
      groupId: row.group_id,
      username: row.username,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      invitedBy: row.invited_by || null,
      createdAt: row.created_at,
      joinedAt: row.joined_at || null,
    }));
};

const getMembership = (db, groupId, username) =>
  db
    .prepare(
      "SELECT group_id, username, role, status FROM tricount_group_members WHERE group_id = ? AND username = ?",
    )
    .get(String(groupId || ""), String(username || "")) || null;

const requireGroupMember = (db, groupId, username, { roles = null } = {}) => {
  const membership = getMembership(db, groupId, username);
  if (!membership || membership.status !== "active") {
    // 404 volontaire pour ne pas révéler l'existence d'un groupe étranger.
    throw new TricountError("Groupe introuvable.", 404, "GROUP_NOT_FOUND");
  }
  if (roles && !roles.includes(membership.role)) {
    throw new TricountError(
      "Seul le créateur du groupe peut effectuer cette action.",
      403,
      "GROUP_FORBIDDEN",
    );
  }
  return membership;
};

const getGroupRow = (db, groupId) =>
  db
    .prepare(
      "SELECT id, name, created_by, created_at, updated_at FROM tricount_groups WHERE id = ?",
    )
    .get(String(groupId || "")) || null;

const mapGroup = (row) => ({
  id: row.id,
  name: row.name,
  createdBy: row.created_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const computeSharesCents = ({
  amountCents,
  splitMode = "equal",
  payerUsername,
  members,
  shares = null,
}) => {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new TricountError("Montant invalide.", 400, "INVALID_AMOUNT");
  }
  if (!SPLIT_MODES.includes(splitMode)) {
    throw new TricountError("Mode de répartition invalide.", 400, "INVALID_SPLIT");
  }
  const active = [...new Set((members || []).map((m) => String(m)))];
  if (active.length === 0) {
    throw new TricountError("Aucun membre actif dans le groupe.", 400, "NO_MEMBERS");
  }
  const ensureMember = (username) => {
    if (!active.includes(username)) {
      throw new TricountError(
        `Le membre « ${username} » n'appartient pas au groupe.`,
        400,
        "INVALID_MEMBER",
      );
    }
  };

  if (splitMode === "full") {
    const target =
      Array.isArray(shares) && shares.length > 0
        ? String(shares[0].username ?? shares[0])
        : payerUsername;
    ensureMember(target);
    if (Array.isArray(shares) && shares.length > 1) {
      throw new TricountError(
        "La répartition 100 % accepte un seul bénéficiaire.",
        400,
        "INVALID_SPLIT",
      );
    }
    return [{ username: target, amountCents }];
  }

  if (splitMode === "fixed") {
    if (!Array.isArray(shares) || shares.length === 0) {
      throw new TricountError(
        "Parts fixes requises pour ce mode de répartition.",
        400,
        "INVALID_SPLIT",
      );
    }
    const seen = new Set();
    let total = 0;
    const result = [];
    for (const share of shares) {
      const username = String(share?.username ?? share?.member ?? "").trim();
      ensureMember(username);
      if (seen.has(username)) {
        throw new TricountError("Membre en double dans les parts.", 400, "INVALID_SPLIT");
      }
      seen.add(username);
      const raw = share?.amountCents ?? share?.amount;
      const cents =
        share?.amountCents != null
          ? Math.round(Number(share.amountCents))
          : Math.round(Number(raw) * 100);
      if (!Number.isInteger(cents) || cents < 0) {
        throw new TricountError("Part fixe invalide.", 400, "INVALID_SPLIT");
      }
      if (cents > 0) {
        result.push({ username, amountCents: cents });
        total += cents;
      }
    }
    if (total !== amountCents) {
      throw new TricountError(
        "La somme des parts fixes doit égaler le montant total.",
        400,
        "INVALID_SPLIT",
      );
    }
    return result.sort((a, b) => a.username.localeCompare(b.username));
  }

  // Participants : liste fournie ou tous les membres actifs.
  const requestedParticipants =
    Array.isArray(shares) && shares.length > 0
      ? shares.map((share) => String(share?.username ?? share).trim())
      : active;
  const participants = [...new Set(requestedParticipants)];
  for (const participant of participants) ensureMember(participant);

  if (splitMode === "equal") {
    const base = Math.floor(amountCents / participants.length);
    let remainder = amountCents - base * participants.length;
    const sorted = [...participants].sort((a, b) => a.localeCompare(b));
    return sorted.map((username) => {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      return { username, amountCents: base + extra };
    });
  }

  // Proportionnel : poids explicites par membre (1 par défaut).
  const weightByUser = new Map();
  if (Array.isArray(shares)) {
    for (const share of shares) {
      if (share && typeof share === "object" && share.weight != null) {
        const weight = Number(share.weight);
        if (!Number.isFinite(weight) || weight < 0) {
          throw new TricountError("Poids de répartition invalide.", 400, "INVALID_SPLIT");
        }
        weightByUser.set(String(share.username), weight);
      }
    }
  }
  const weighted = participants
    .map((username) => ({
      username,
      weight: weightByUser.has(username) ? weightByUser.get(username) : 1,
    }))
    .filter((entry) => entry.weight > 0);
  const weightTotal = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  if (weighted.length === 0 || weightTotal <= 0) {
    throw new TricountError(
      "Poids de répartition invalides.",
      400,
      "INVALID_SPLIT",
    );
  }
  const exact = weighted.map((entry) => ({
    username: entry.username,
    raw: (amountCents * entry.weight) / weightTotal,
  }));
  const result = exact.map((entry) => ({
    username: entry.username,
    amountCents: Math.floor(entry.raw),
    remainder: entry.raw - Math.floor(entry.raw),
  }));
  let remaining =
    amountCents - result.reduce((sum, entry) => sum + entry.amountCents, 0);
  const order = [...result].sort((a, b) =>
    b.remainder !== a.remainder
      ? b.remainder - a.remainder
      : a.username.localeCompare(b.username),
  );
  for (let i = 0; remaining > 0; i = (i + 1) % order.length) {
    order[i].amountCents += 1;
    remaining -= 1;
  }
  return result
    .map(({ username, amountCents: cents }) => ({ username, amountCents: cents }))
    .sort((a, b) => a.username.localeCompare(b.username));
};

const mapExpense = (row) => {
  let shares = [];
  try {
    const parsed = JSON.parse(row.shares_json || "[]");
    if (Array.isArray(parsed)) shares = parsed;
  } catch {
    shares = [];
  }
  return {
    id: row.id,
    groupId: row.group_id,
    month: row.month,
    date: row.date,
    label: row.label,
    amount: row.amount_cents / 100,
    amountCents: row.amount_cents,
    payerUsername: row.payer_username,
    splitMode: row.split_mode,
    shares: shares.map((share) => ({
      username: share.username,
      amount: share.amountCents / 100,
      amountCents: share.amountCents,
    })),
    pocketId: row.pocket_id,
    pocketName: row.pocket_name || null,
    nature: row.nature,
    source: row.source,
    notes: row.notes || null,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapIncome = (row) => ({
  id: row.id,
  groupId: row.group_id,
  month: row.month,
  date: row.date,
  label: row.label,
  amount: row.amount_cents / 100,
  amountCents: row.amount_cents,
  beneficiaryUsername: row.beneficiary_username,
  source: row.source,
  createdBy: row.created_by,
  createdAt: row.created_at,
});

export const suggestSettlements = (balances) => {
  const debtors = balances
    .filter((entry) => entry.balanceCents < 0)
    .map((entry) => ({ username: entry.username, cents: -entry.balanceCents }))
    .sort((a, b) => a.username.localeCompare(b.username));
  const creditors = balances
    .filter((entry) => entry.balanceCents > 0)
    .map((entry) => ({ username: entry.username, cents: entry.balanceCents }))
    .sort((a, b) => a.username.localeCompare(b.username));
  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].cents, creditors[j].cents);
    if (amount > 0) {
      transfers.push({
        from: debtors[i].username,
        to: creditors[j].username,
        amount: amount / 100,
        amountCents: amount,
      });
    }
    debtors[i].cents -= amount;
    creditors[j].cents -= amount;
    if (debtors[i].cents === 0) i += 1;
    if (creditors[j].cents === 0) j += 1;
  }
  return transfers;
};

export const computeBalancesFromOperations = (members, expenses) => {
  const balances = new Map(members.map((username) => [username, 0]));
  for (const expense of expenses) {
    const amountCents = Number(expense.amountCents ?? expense.amount_cents) || 0;
    const payer = expense.payerUsername ?? expense.payer_username;
    if (balances.has(payer)) {
      balances.set(payer, balances.get(payer) + amountCents);
    }
    const shares = Array.isArray(expense.shares)
      ? expense.shares.map((share) => ({
          username: share.username,
          amountCents: Number(share.amountCents ?? share.amount_cents) || 0,
        }))
      : [];
    for (const share of shares) {
      if (balances.has(share.username)) {
        balances.set(share.username, balances.get(share.username) - share.amountCents);
      }
    }
  }
  const list = members
    .map((username) => ({
      username,
      balanceCents: balances.get(username) || 0,
      balance: (balances.get(username) || 0) / 100,
    }))
    .sort((a, b) => a.username.localeCompare(b.username));
  return { balances: list, settlements: suggestSettlements(list) };
};

export const getGroupBalances = (db, groupId) => {
  const members = membersOf(db, groupId).map((member) => member.username);
  const rows = db
    .prepare(
      `SELECT amount_cents, payer_username, shares_json
         FROM tricount_group_expenses WHERE group_id = ?`,
    )
    .all(String(groupId));
  return computeBalancesFromOperations(
    members,
    rows.map((row) => ({
      amountCents: row.amount_cents,
      payerUsername: row.payer_username,
      shares: JSON.parse(row.shares_json || "[]"),
    })),
  );
};

export const emptyGroupDetail = (db, groupId, username) => {
  requireGroupMember(db, groupId, username);
  const group = getGroupRow(db, groupId);
  if (!group) throw new TricountError("Groupe introuvable.", 404, "GROUP_NOT_FOUND");
  const members = membersOf(db, groupId);
  const balances = getGroupBalances(db, groupId);
  const invitations =
    members.find((m) => m.username === username)?.role === "owner"
      ? db
          .prepare(
            `SELECT id, group_id, username, invited_by, status, created_at, responded_at
               FROM tricount_group_invitations
              WHERE group_id = ? AND status = 'pending'
              ORDER BY created_at DESC`,
          )
          .all(group.id)
          .map((row) => ({
            id: row.id,
            groupId: row.group_id,
            username: row.username,
            invitedBy: row.invited_by,
            status: row.status,
            createdAt: row.created_at,
          }))
      : [];
  return {
    group: mapGroup(group),
    members,
    invitations,
    balances: balances.balances,
    settlements: balances.settlements,
  };
};

export const createGroup = (db, { creator, name, members = [] }) => {
  const groupName = cleanName(name, "Nom du groupe", 80);
  if (!isActiveAccount(db, creator)) {
    throw new TricountError("Compte actif requis.", 403, "ACCOUNT_INACTIVE");
  }
  const now = nowIso();
  const id = crypto.randomUUID();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO tricount_groups (id, name, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(id, groupName, creator, now, now);
    db.prepare(
      `INSERT INTO tricount_group_members
         (group_id, username, role, status, invited_by, created_at, joined_at)
       VALUES (?, ?, 'owner', 'active', ?, ?, ?)`,
    ).run(id, creator, creator, now, now);
  })();
  for (const raw of Array.isArray(members) ? members : []) {
    const username = String(raw || "").trim();
    if (!username || username === creator) continue;
    try {
      inviteGroupMember(db, { groupId: id, actor: creator, username });
    } catch (error) {
      // Un membre inconnu ne bloque pas la création : il est simplement ignoré.
      if (error instanceof TricountError && error.code === "MEMBER_NOT_FOUND") {
        continue;
      }
      throw error;
    }
  }
  return emptyGroupDetail(db, id, creator);
};

export const listGroupsForUser = (db, username) => {
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.created_by, g.created_at, g.updated_at, m.role
         FROM tricount_groups g
         JOIN tricount_group_members m ON m.group_id = g.id
        WHERE m.username = ? AND m.status = 'active'
        ORDER BY g.updated_at DESC, g.name ASC`,
    )
    .all(String(username || ""));
  return rows.map((row) => {
    const detail = emptyGroupDetail(db, row.id, username);
    return {
      ...detail,
      myRole: row.role,
      memberCount: detail.members.length,
    };
  });
};

export const inviteGroupMember = (db, { groupId, actor, username }) => {
  requireGroupMember(db, groupId, actor, { roles: ["owner"] });
  const target = String(username || "").trim();
  if (!target) throw new TricountError("Identifiant du membre requis.", 400, "INVALID_MEMBER");
  if (target === actor) {
    throw new TricountError("Vous êtes déjà membre de ce groupe.", 400, "ALREADY_MEMBER");
  }
  if (!isActiveAccount(db, target)) {
    throw new TricountError(
      "Ce membre n'existe pas ou n'est pas actif.",
      400,
      "MEMBER_NOT_FOUND",
    );
  }
  const existing = getMembership(db, groupId, target);
  if (existing && existing.status === "active") {
    throw new TricountError("Ce membre fait déjà partie du groupe.", 409, "ALREADY_MEMBER");
  }
  if (existing && existing.status === "invited") {
    throw new TricountError("Une invitation est déjà en attente.", 409, "INVITATION_PENDING");
  }
  const pending = db
    .prepare(
      "SELECT id FROM tricount_group_invitations WHERE group_id = ? AND username = ? AND status = 'pending'",
    )
    .get(groupId, target);
  if (pending) {
    throw new TricountError("Une invitation est déjà en attente.", 409, "INVITATION_PENDING");
  }
  const now = nowIso();
  const id = crypto.randomUUID();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO tricount_group_invitations
         (id, group_id, username, invited_by, status, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?)`,
    ).run(id, groupId, target, actor, now);
    if (existing) {
      db.prepare(
        "UPDATE tricount_group_members SET status = 'invited', invited_by = ?, created_at = ? WHERE group_id = ? AND username = ?",
      ).run(actor, now, groupId, target);
    } else {
      db.prepare(
        `INSERT INTO tricount_group_members
           (group_id, username, role, status, invited_by, created_at)
         VALUES (?, ?, 'member', 'invited', ?, ?)`,
      ).run(groupId, target, actor, now);
    }
    db.prepare("UPDATE tricount_groups SET updated_at = ? WHERE id = ?").run(
      now,
      groupId,
    );
  })();
  return {
    id,
    groupId,
    username: target,
    invitedBy: actor,
    status: "pending",
    createdAt: now,
  };
};

export const listInvitationsForUser = (db, username) =>
  db
    .prepare(
      `SELECT i.id, i.group_id, i.username, i.invited_by, i.status, i.created_at,
              g.name AS group_name,
              COALESCE(NULLIF(TRIM(u.display_name), ''), i.invited_by) AS inviter_name
         FROM tricount_group_invitations i
         JOIN tricount_groups g ON g.id = i.group_id
         LEFT JOIN user_credentials u ON u.username = i.invited_by
        WHERE i.username = ? AND i.status = 'pending'
        ORDER BY i.created_at DESC`,
    )
    .all(String(username || ""))
    .map((row) => ({
      id: row.id,
      groupId: row.group_id,
      groupName: row.group_name,
      username: row.username,
      invitedBy: row.invited_by,
      inviterName: row.inviter_name,
      status: row.status,
      createdAt: row.created_at,
    }));

export const respondToInvitation = (db, { invitationId, username, accept }) => {
  const invitation = db
    .prepare(
      "SELECT id, group_id, username, status FROM tricount_group_invitations WHERE id = ?",
    )
    .get(String(invitationId || ""));
  if (!invitation || invitation.username !== username) {
    throw new TricountError("Invitation introuvable.", 404, "INVITATION_NOT_FOUND");
  }
  if (invitation.status !== "pending") {
    throw new TricountError(
      "Cette invitation a déjà été traitée.",
      409,
      "INVITATION_HANDLED",
    );
  }
  if (!isActiveAccount(db, username)) {
    throw new TricountError("Compte actif requis.", 403, "ACCOUNT_INACTIVE");
  }
  const now = nowIso();
  const accepted = Boolean(accept);
  db.transaction(() => {
    db.prepare(
      "UPDATE tricount_group_invitations SET status = ?, responded_at = ? WHERE id = ?",
    ).run(accepted ? "accepted" : "declined", now, invitation.id);
    if (accepted) {
      db.prepare(
        "UPDATE tricount_group_members SET status = 'active', joined_at = ? WHERE group_id = ? AND username = ?",
      ).run(now, invitation.group_id, username);
      db.prepare("UPDATE tricount_groups SET updated_at = ? WHERE id = ?").run(
        now,
        invitation.group_id,
      );
    } else {
      db.prepare(
        "DELETE FROM tricount_group_members WHERE group_id = ? AND username = ? AND status = 'invited'",
      ).run(invitation.group_id, username);
    }
  })();
  return {
    id: invitation.id,
    groupId: invitation.group_id,
    username,
    status: accepted ? "accepted" : "declined",
  };
};

export const removeGroupMember = (db, { groupId, actor, username }) => {
  const membership = requireGroupMember(db, groupId, actor);
  const target = String(username || "");
  // Un membre lié à des dépenses ou revenus ne peut pas être retiré : sinon
  // ses parts disparaîtraient du calcul et la somme des soldes ne serait plus
  // nulle. Il faut d'abord régler les comptes.
  const expenseRows = db
    .prepare(
      "SELECT payer_username, shares_json FROM tricount_group_expenses WHERE group_id = ?",
    )
    .all(groupId);
  const hasExpenseActivity = expenseRows.some((row) => {
    if (row.payer_username === target) return true;
    try {
      const shares = JSON.parse(row.shares_json || "[]");
      return (
        Array.isArray(shares) &&
        shares.some((share) => share?.username === target)
      );
    } catch {
      return false;
    }
  });
  const hasIncomeActivity = Boolean(
    db
      .prepare(
        "SELECT 1 FROM tricount_group_incomes WHERE group_id = ? AND beneficiary_username = ? LIMIT 1",
      )
      .get(groupId, target),
  );
  if (hasExpenseActivity || hasIncomeActivity) {
    throw new TricountError(
      "Ce membre a des dépenses ou revenus dans le groupe : réglez les comptes avant de le retirer.",
      409,
      "MEMBER_HAS_ACTIVITY",
    );
  }
  if (target === actor) {
    if (membership.role === "owner") {
      throw new TricountError(
        "Le créateur ne peut pas quitter son groupe : supprimez le groupe.",
        400,
        "OWNER_CANNOT_LEAVE",
      );
    }
    db.prepare(
      "DELETE FROM tricount_group_members WHERE group_id = ? AND username = ?",
    ).run(groupId, target);
  } else {
    if (membership.role !== "owner") {
      throw new TricountError(
        "Seul le créateur du groupe peut retirer un membre.",
        403,
        "GROUP_FORBIDDEN",
      );
    }
    const result = db
      .prepare(
        "DELETE FROM tricount_group_members WHERE group_id = ? AND username = ?",
      )
      .run(groupId, target);
    if (result.changes === 0) {
      throw new TricountError("Membre introuvable.", 404, "MEMBER_NOT_FOUND");
    }
  }
  db.prepare(
    "DELETE FROM tricount_group_invitations WHERE group_id = ? AND username = ? AND status = 'pending'",
  ).run(groupId, target);
  db.prepare("UPDATE tricount_groups SET updated_at = ? WHERE id = ?").run(
    nowIso(),
    groupId,
  );
  return { success: true };
};

export const deleteGroup = (db, { groupId, actor }) => {
  requireGroupMember(db, groupId, actor, { roles: ["owner"] });
  db.prepare("DELETE FROM tricount_groups WHERE id = ?").run(groupId);
  return { success: true };
};

const parseDateAndMonth = (date, month) => {
  const cleanDate = String(date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new TricountError("Date invalide (AAAA-MM-JJ).", 400, "INVALID_DATE");
  }
  const cleanMonth = month ? String(month) : cleanDate.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(cleanMonth)) {
    throw new TricountError("Mois invalide (AAAA-MM).", 400, "INVALID_DATE");
  }
  return { date: cleanDate, month: cleanMonth };
};

export const addGroupExpense = (
  db,
  {
    groupId,
    actor,
    label,
    amount,
    date,
    month = null,
    payerUsername,
    splitMode = "equal",
    shares = null,
    pocketId = "unallocated",
    pocketName = null,
    nature = "expense",
    source = "manual",
    notes = null,
  },
) => {
  requireGroupMember(db, groupId, actor);
  const activeMembers = membersOf(db, groupId).map((m) => m.username);
  const payer = String(payerUsername || actor);
  if (!activeMembers.includes(payer)) {
    throw new TricountError(
      "Le payeur doit être un membre actif du groupe.",
      400,
      "INVALID_MEMBER",
    );
  }
  const amountCents = toCents(amount);
  const cleanLabel = cleanName(label, "Libellé", 120);
  const { date: cleanDate, month: cleanMonth } = parseDateAndMonth(date, month);
  const shareList = computeSharesCents({
    amountCents,
    splitMode,
    payerUsername: payer,
    members: activeMembers,
    shares,
  });
  const now = nowIso();
  const id = crypto.randomUUID();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO tricount_group_expenses
         (id, group_id, month, date, label, amount_cents, payer_username,
          split_mode, shares_json, pocket_id, pocket_name, nature, source,
          notes, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      groupId,
      cleanMonth,
      cleanDate,
      cleanLabel,
      amountCents,
      payer,
      splitMode,
      JSON.stringify(shareList),
      String(pocketId || "unallocated").slice(0, 80),
      pocketName ? String(pocketName).slice(0, 120) : null,
      String(nature || "expense").slice(0, 40),
      String(source || "manual").slice(0, 40),
      notes ? String(notes).slice(0, 1000) : null,
      actor,
      now,
      now,
    );
    db.prepare("UPDATE tricount_groups SET updated_at = ? WHERE id = ?").run(
      now,
      groupId,
    );
  })();
  return mapExpense(
    db
      .prepare("SELECT * FROM tricount_group_expenses WHERE id = ?")
      .get(id),
  );
};

export const addGroupSettlement = (
  db,
  { groupId, actor, fromUsername, toUsername, amount, date, notes = null },
) => {
  requireGroupMember(db, groupId, actor);
  const from = String(fromUsername || "");
  const to = String(toUsername || "");
  if (!from || !to || from === to) {
    throw new TricountError(
      "Règlement invalide : deux membres distincts sont requis.",
      400,
      "INVALID_SETTLEMENT",
    );
  }
  return addGroupExpense(db, {
    groupId,
    actor,
    label: `Règlement de ${from} à ${to}`,
    amount,
    date,
    payerUsername: from,
    splitMode: "full",
    shares: [{ username: to }],
    nature: "settlement",
    source: "settlement",
    notes,
  });
};

export const listGroupExpenses = (db, { groupId, actor, month = null }) => {
  requireGroupMember(db, groupId, actor);
  const rows = month
    ? db
        .prepare(
          `SELECT * FROM tricount_group_expenses
            WHERE group_id = ? AND month = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(groupId, month)
    : db
        .prepare(
          `SELECT * FROM tricount_group_expenses
            WHERE group_id = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(groupId);
  return rows.map(mapExpense);
};

export const addGroupIncome = (
  db,
  { groupId, actor, label, amount, date, month = null, beneficiaryUsername, source = "manual" },
) => {
  requireGroupMember(db, groupId, actor);
  const activeMembers = membersOf(db, groupId).map((m) => m.username);
  const beneficiary = String(beneficiaryUsername || actor);
  if (!activeMembers.includes(beneficiary)) {
    throw new TricountError(
      "Le bénéficiaire doit être un membre actif du groupe.",
      400,
      "INVALID_MEMBER",
    );
  }
  const amountCents = toCents(amount);
  const cleanLabel = cleanName(label, "Libellé", 120);
  const { date: cleanDate, month: cleanMonth } = parseDateAndMonth(date, month);
  const now = nowIso();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO tricount_group_incomes
       (id, group_id, month, date, label, amount_cents, beneficiary_username,
        source, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    groupId,
    cleanMonth,
    cleanDate,
    cleanLabel,
    amountCents,
    beneficiary,
    String(source || "manual").slice(0, 40),
    actor,
    now,
  );
  db.prepare("UPDATE tricount_groups SET updated_at = ? WHERE id = ?").run(
    now,
    groupId,
  );
  return mapIncome(
    db.prepare("SELECT * FROM tricount_group_incomes WHERE id = ?").get(id),
  );
};

export const listGroupIncomes = (db, { groupId, actor, month = null }) => {
  requireGroupMember(db, groupId, actor);
  const rows = month
    ? db
        .prepare(
          `SELECT * FROM tricount_group_incomes
            WHERE group_id = ? AND month = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(groupId, month)
    : db
        .prepare(
          `SELECT * FROM tricount_group_incomes
            WHERE group_id = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(groupId);
  return rows.map(mapIncome);
};

// ─── Migration des anciennes données de couple (consentement des deux) ─────

const mapLegacyMigration = (row) => ({
  id: row.id,
  requester: row.requester,
  partner: row.partner,
  groupName: row.group_name,
  status: row.status,
  createdAt: row.created_at,
  respondedAt: row.responded_at || null,
  groupId: row.group_id || null,
});

export const requestLegacyMigration = (
  db,
  { requester, partner, groupName = "Foyer" },
) => {
  const target = String(partner || "").trim();
  if (!target || target === requester) {
    throw new TricountError("Partenaire invalide.", 400, "INVALID_PARTNER");
  }
  if (!isActiveAccount(db, requester)) {
    throw new TricountError("Compte actif requis.", 403, "ACCOUNT_INACTIVE");
  }
  if (!isActiveAccount(db, target)) {
    throw new TricountError(
      "Ce membre n'existe pas ou n'est pas actif.",
      400,
      "MEMBER_NOT_FOUND",
    );
  }
  const reverse = db
    .prepare(
      "SELECT * FROM tricount_legacy_migrations WHERE requester = ? AND partner = ? AND status = 'accepted'",
    )
    .get(target, requester);
  if (reverse) {
    throw new TricountError(
      "Les données de ce couple sont déjà migrées.",
      409,
      "ALREADY_MIGRATED",
    );
  }
  const existing = db
    .prepare(
      "SELECT * FROM tricount_legacy_migrations WHERE requester = ? AND partner = ?",
    )
    .get(requester, target);
  if (existing) {
    if (existing.status === "accepted") {
      throw new TricountError(
        "Les données de ce couple sont déjà migrées.",
        409,
        "ALREADY_MIGRATED",
      );
    }
    if (existing.status === "pending") {
      return mapLegacyMigration(existing);
    }
    db.prepare(
      "UPDATE tricount_legacy_migrations SET status = 'pending', group_name = ?, created_at = ?, responded_at = NULL WHERE id = ?",
    ).run(cleanName(groupName, "Nom du groupe", 80), nowIso(), existing.id);
    return mapLegacyMigration(
      db.prepare("SELECT * FROM tricount_legacy_migrations WHERE id = ?").get(existing.id),
    );
  }
  const id = crypto.randomUUID();
  const now = nowIso();
  db.prepare(
    `INSERT INTO tricount_legacy_migrations
       (id, requester, partner, group_name, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
  ).run(id, requester, target, cleanName(groupName, "Nom du groupe", 80), now);
  return mapLegacyMigration(
    db.prepare("SELECT * FROM tricount_legacy_migrations WHERE id = ?").get(id),
  );
};

export const listLegacyMigrationsForUser = (db, username) =>
  db
    .prepare(
      `SELECT * FROM tricount_legacy_migrations
        WHERE requester = ? OR partner = ?
        ORDER BY created_at DESC`,
    )
    .all(String(username || ""), String(username || ""))
    .map(mapLegacyMigration);

const tableExists = (db, table) =>
  Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(table),
  );

const mapLegacyPerson = (personId, selfUsername, otherUsername) => {
  const raw = String(personId || "").trim().toLowerCase();
  if (raw === "person2" || raw === "2") return otherUsername;
  return selfUsername;
};

export const respondLegacyMigration = (
  db,
  { id, actor, accept },
) => {
  const migration = db
    .prepare("SELECT * FROM tricount_legacy_migrations WHERE id = ?")
    .get(String(id || ""));
  if (!migration) {
    throw new TricountError("Demande de migration introuvable.", 404, "MIGRATION_NOT_FOUND");
  }
  if (migration.partner !== actor) {
    // Seul le partenaire invité peut donner son consentement (404 discret).
    throw new TricountError("Demande de migration introuvable.", 404, "MIGRATION_NOT_FOUND");
  }
  if (migration.status !== "pending") {
    throw new TricountError(
      "Cette demande de migration a déjà été traitée.",
      409,
      "MIGRATION_HANDLED",
    );
  }
  const now = nowIso();
  if (!accept) {
    db.prepare(
      "UPDATE tricount_legacy_migrations SET status = 'declined', responded_at = ? WHERE id = ?",
    ).run(now, migration.id);
    return mapLegacyMigration(
      db.prepare("SELECT * FROM tricount_legacy_migrations WHERE id = ?").get(migration.id),
    );
  }
  if (!isActiveAccount(db, migration.requester) || !isActiveAccount(db, actor)) {
    throw new TricountError("Les deux comptes doivent être actifs.", 400, "ACCOUNT_INACTIVE");
  }
  const groupId = crypto.randomUUID();
  db.transaction(() => {
    const claimed = db
      .prepare(
        "UPDATE tricount_legacy_migrations SET status = 'accepted', responded_at = ?, group_id = ? WHERE id = ? AND status = 'pending'",
      )
      .run(now, groupId, migration.id);
    if (claimed.changes !== 1) {
      throw new TricountError(
        "Cette demande de migration a déjà été traitée.",
        409,
        "MIGRATION_HANDLED",
      );
    }
    db.prepare(
      `INSERT INTO tricount_groups (id, name, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(groupId, migration.group_name, migration.requester, now, now);
    const insertMember = db.prepare(
      `INSERT OR IGNORE INTO tricount_group_members
         (group_id, username, role, status, invited_by, created_at, joined_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`,
    );
    insertMember.run(groupId, migration.requester, "owner", migration.requester, now, now);
    insertMember.run(groupId, actor, "member", migration.requester, now, now);

    // Copier les dépenses/revenus historiques des deux profils (les lignes
    // partagées ont le même id legacy et ne sont copiées qu'une fois).
    // person1 = porteur du profil source, person2 = l'autre membre.
    const legacyIso = (value) => {
      if (value == null) return now;
      const raw =
        typeof value === "number" || /^\d+$/.test(String(value))
          ? Number(value)
          : value;
      const date = new Date(raw);
      return Number.isNaN(date.getTime()) ? now : date.toISOString();
    };
    const legacyWeights = (sourceUser, month) => {
      let w1 = 1;
      let w2 = 1;
      if (tableExists(db, "tricount_configs")) {
        const config = db
          .prepare(
            "SELECT p1_income, p2_income FROM tricount_configs WHERE user_id = ? AND month = ?",
          )
          .get(sourceUser, month);
        const p1 = Number(config?.p1_income) || 0;
        const p2 = Number(config?.p2_income) || 0;
        if (p1 + p2 > 0) {
          w1 = p1;
          w2 = p2;
        }
      }
      return { w1, w2 };
    };

    if (tableExists(db, "tricount_expenses")) {
      const insertExpense = db.prepare(
        `INSERT OR IGNORE INTO tricount_group_expenses
           (id, group_id, month, date, label, amount_cents, payer_username,
            split_mode, shares_json, pocket_id, pocket_name, nature, source,
            notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const seenExpenseIds = new Set();
      for (const sourceUser of [migration.requester, actor]) {
        const otherUser =
          sourceUser === migration.requester ? actor : migration.requester;
        const legacyExpenses = db
          .prepare(
            `SELECT * FROM tricount_expenses WHERE user_id = ? ORDER BY date ASC, created_at ASC`,
          )
          .all(sourceUser);
        for (const expense of legacyExpenses) {
          if (seenExpenseIds.has(expense.id)) continue;
          seenExpenseIds.add(expense.id);
          const amountCents = Math.max(
            0,
            Math.round((Number(expense.amount) || 0) * 100),
          );
          if (amountCents <= 0) continue;
          const month =
            expense.month || String(expense.date || "").slice(0, 7) || now.slice(0, 7);
          const payer = mapLegacyPerson(
            expense.payer_person_id,
            sourceUser,
            otherUser,
          );
          const method = String(expense.split_method || "50_50");
          let splitMode = "equal";
          let shares = null;
          if (method === "100_person1" || method === "100_person2") {
            splitMode = "full";
            shares = [
              {
                username: mapLegacyPerson(
                  method.endsWith("1") ? "person1" : "person2",
                  sourceUser,
                  otherUser,
                ),
              },
            ];
          } else if (method === "proportional") {
            splitMode = "proportional";
            const { w1, w2 } = legacyWeights(sourceUser, month);
            shares = [
              {
                username: mapLegacyPerson("person1", sourceUser, otherUser),
                weight: w1,
              },
              {
                username: mapLegacyPerson("person2", sourceUser, otherUser),
                weight: w2,
              },
            ];
          }
          const shareList = computeSharesCents({
            amountCents,
            splitMode,
            payerUsername: payer,
            members: [migration.requester, actor],
            shares,
          });
          const isSettlement = String(expense.source || "") === "settlement";
          insertExpense.run(
            `legacy-${expense.id}`,
            groupId,
            month,
            String(expense.date || now.slice(0, 10)).slice(0, 10),
            String(expense.label || "Dépense").slice(0, 120),
            amountCents,
            payer,
            splitMode,
            JSON.stringify(shareList),
            String(expense.pocket_id || "unallocated").slice(0, 80),
            expense.pocket_name || null,
            isSettlement
              ? "settlement"
              : String(expense.nature || "expense").slice(0, 40),
            isSettlement
              ? "settlement"
              : String(expense.source || "manual").slice(0, 40),
            expense.notes || null,
            sourceUser,
            legacyIso(expense.created_at),
            now,
          );
        }
      }
    }
    if (tableExists(db, "tricount_incomes")) {
      const insertIncome = db.prepare(
        `INSERT OR IGNORE INTO tricount_group_incomes
           (id, group_id, month, date, label, amount_cents, beneficiary_username,
            source, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const seenIncomeIds = new Set();
      for (const sourceUser of [migration.requester, actor]) {
        const otherUser =
          sourceUser === migration.requester ? actor : migration.requester;
        const legacyIncomes = db
          .prepare(
            `SELECT * FROM tricount_incomes WHERE user_id = ? ORDER BY date ASC, created_at ASC`,
          )
          .all(sourceUser);
        for (const income of legacyIncomes) {
          if (seenIncomeIds.has(income.id)) continue;
          seenIncomeIds.add(income.id);
          const amountCents = Math.max(
            0,
            Math.round((Number(income.amount) || 0) * 100),
          );
          if (amountCents <= 0) continue;
          insertIncome.run(
            `legacy-${income.id}`,
            groupId,
            income.month || String(income.date || "").slice(0, 7),
            String(income.date || now.slice(0, 10)).slice(0, 10),
            String(income.label || "Revenu").slice(0, 120),
            amountCents,
            mapLegacyPerson(income.beneficiary_person_id, sourceUser, otherUser),
            String(income.source || "manual").slice(0, 40),
            sourceUser,
            legacyIso(income.created_at),
          );
        }
      }
    }
  })();
  return mapLegacyMigration(
    db.prepare("SELECT * FROM tricount_legacy_migrations WHERE id = ?").get(migration.id),
  );
};

export default {
  TricountError,
  SPLIT_MODES,
  computeSharesCents,
  computeBalancesFromOperations,
  suggestSettlements,
  createGroup,
  listGroupsForUser,
  emptyGroupDetail,
  inviteGroupMember,
  listInvitationsForUser,
  respondToInvitation,
  removeGroupMember,
  deleteGroup,
  addGroupExpense,
  addGroupSettlement,
  listGroupExpenses,
  addGroupIncome,
  listGroupIncomes,
  getGroupBalances,
  requestLegacyMigration,
  listLegacyMigrationsForUser,
  respondLegacyMigration,
};
