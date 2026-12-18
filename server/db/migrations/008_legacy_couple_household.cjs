// 008 — Reprise de l'ancien couple implicite Romain/Sophie dans un foyer.
//
// Avant les foyers explicites, l'application considérait toujours les comptes
// Romain et Sophie comme un couple : chacun voyait les données des deux. Cette
// migration crée (ou complète) leur foyer Couple et regroupe leurs données
// Budget/Stratégie dans l'espace `hh_<id>`.
//
// Aucune donnée personnelle n'est supprimée : les lignes solo de Romain et de
// Sophie restent intactes, seules des copies manquantes sont ajoutées au foyer.
// La migration est idempotente : les lignes déjà présentes dans le foyer ne
// sont pas dupliquées.

const crypto = require("crypto");

const OWNER = "Romain";
const PARTNER = "Sophie";
const LEGACY_MEMBERS = [OWNER, PARTNER];
const HOUSEHOLD_MODE = "couple";
const DEFAULT_COLORS = {
  [OWNER]: "#3b82f6",
  [PARTNER]: "#10b981",
};

const EXPENSE_COLUMNS = [
  "month",
  "date",
  "label",
  "amount",
  "payer_person_id",
  "pocket_id",
  "pocket_name",
  "sub_pocket_id",
  "sub_pocket_name",
  "split_method",
  "nature",
  "source",
  "bank_account",
  "bank_reference",
  "bank_row_id",
  "notes",
  "split_amounts_json",
  "created_at",
];

const INCOME_COLUMNS = [
  "month",
  "date",
  "label",
  "amount",
  "beneficiary_person_id",
  "source",
  "bank_account",
  "bank_reference",
  "bank_row_id",
  "notes",
  "created_at",
];

const CONFIG_COLUMNS = [
  "month",
  "p1_income",
  "p2_income",
  "is_strategy_applied",
  "applied_strategy_date",
  "target_savings_rate",
  "notes",
  "member_incomes_json",
];

const nowIso = () => new Date().toISOString();
const scopeId = (householdId) => `hh_${householdId}`;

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

const isActiveAccount = (db, username) => {
  if (!tableExists(db, "user_credentials")) return false;
  try {
    const row = db
      .prepare("SELECT status FROM user_credentials WHERE username = ?")
      .get(username);
    return Boolean(row) && row.status === "active";
  } catch {
    return false;
  }
};

const getDisplayName = (db, username) => {
  try {
    const row = db
      .prepare("SELECT display_name FROM user_credentials WHERE username = ?")
      .get(username);
    return row?.display_name || username;
  } catch {
    return username;
  }
};

const getMembership = (db, username) => {
  try {
    return (
      db
        .prepare(
          `SELECT m.household_id, m.username, m.role, m.slot_id, m.joined_at,
                  h.mode, h.created_by, h.name
             FROM budget_household_members m
             JOIN budget_households h ON h.id = m.household_id
            WHERE m.username = ?`,
        )
        .get(username) || null
    );
  } catch {
    return null;
  }
};

const listMemberUsernames = (db, householdId) =>
  db
    .prepare(
      "SELECT username FROM budget_household_members WHERE household_id = ? ORDER BY CAST(SUBSTR(slot_id, 7) AS INTEGER) ASC, joined_at ASC",
    )
    .all(householdId)
    .map((row) => row.username)
    .filter(Boolean);

const updateHouseholdTimestamp = (db, householdId, now) => {
  db.prepare("UPDATE budget_households SET updated_at = ? WHERE id = ?").run(
    now,
    householdId,
  );
};

const acceptLegacyInvitations = (db, householdId, username, now) => {
  if (!tableExists(db, "budget_household_invitations")) return;
  db.prepare(
    `UPDATE budget_household_invitations
        SET status = 'accepted', responded_at = ?
      WHERE household_id = ? AND username = ? AND status = 'pending'`,
  ).run(now, householdId, username);
  // Un seul foyer actif : les autres invitations du compte sont closes.
  db.prepare(
    `UPDATE budget_household_invitations
        SET status = 'declined', responded_at = ?
      WHERE username = ? AND status = 'pending' AND household_id <> ?`,
  ).run(now, username, householdId);
};

const scopeHasData = (db, scope) => {
  for (const table of [
    "tricount_expenses",
    "tricount_incomes",
    "tricount_configs",
    "savings_strategies",
    "savings_monthly_strategies",
  ]) {
    if (!tableExists(db, table)) continue;
    if (
      db.prepare(`SELECT 1 FROM ${table} WHERE user_id = ? LIMIT 1`).get(scope)
    ) {
      return true;
    }
  }
  return false;
};

const canAttachLegacyPartner = (db, householdId, existingUsername) => {
  if (!tableExists(db, "budget_household_members")) return false;
  const members = listMemberUsernames(db, householdId);
  return members.length === 1 && members[0] === existingUsername;
};

const addLegacyMember = (db, householdId, username, role, slotId, now) => {
  db.prepare(
    `INSERT INTO budget_household_members
       (household_id, username, role, slot_id, joined_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(householdId, username, role, slotId, now);
};

const prepareMemberSlot = (db, householdId, username, slotId) => {
  db.prepare(
    "UPDATE budget_household_members SET slot_id = ? WHERE household_id = ? AND username = ?",
  ).run(slotId, householdId, username);
};

// Détermine le foyer legacy et les comptes dont les données doivent être
// fusionnées dans l'espace du foyer. Retourne null si la configuration ne
// correspond pas au couple legacy (comptes absents ou foyers incompatibles).
const resolveLegacyHousehold = (db) => {
  if (
    !tableExists(db, "budget_households") ||
    !tableExists(db, "budget_household_members")
  ) {
    return null;
  }
  if (!isActiveAccount(db, OWNER) || !isActiveAccount(db, PARTNER)) return null;

  const ownerMembership = getMembership(db, OWNER);
  const partnerMembership = getMembership(db, PARTNER);
  const now = nowIso();

  if (ownerMembership && partnerMembership) {
    if (ownerMembership.household_id !== partnerMembership.household_id) {
      return null;
    }
    const household = db
      .prepare("SELECT created_by FROM budget_households WHERE id = ?")
      .get(ownerMembership.household_id);
    const host = household?.created_by;
    const householdId = ownerMembership.household_id;
    const members = listMemberUsernames(db, householdId);
    // L'hôte a déjà été copié dans le foyer à sa création : on ajoute les
    // données des autres membres legacy, sans recopier celles de l'hôte.
    // Si l'espace du foyer est vide (copie initiale absente), on regroupe
    // les données des deux comptes.
    if (!scopeHasData(db, scopeId(householdId))) {
      return { householdId, sources: [...LEGACY_MEMBERS] };
    }
    const sources = members.filter(
      (username) => username !== host && LEGACY_MEMBERS.includes(username),
    );
    return { householdId, sources };
  }

  if (ownerMembership && !partnerMembership) {
    const householdId = ownerMembership.household_id;
    if (!canAttachLegacyPartner(db, householdId, OWNER)) return null;
    // Slots canoniques : Romain = person1, Sophie = person2 (ordre historique
    // des revenus et des poches de la stratégie).
    prepareMemberSlot(db, householdId, OWNER, "person1");
    addLegacyMember(db, householdId, PARTNER, "member", "person2", now);
    acceptLegacyInvitations(db, householdId, PARTNER, now);
    updateHouseholdTimestamp(db, householdId, now);
    return { householdId, sources: [PARTNER] };
  }

  if (!ownerMembership && partnerMembership) {
    const householdId = partnerMembership.household_id;
    if (!canAttachLegacyPartner(db, householdId, PARTNER)) return null;
    // Foyer créé par Sophie seule : rétablir l'ordre historique du couple
    // (Romain hôte et person1, Sophie person2).
    db.prepare(
      "UPDATE budget_households SET created_by = ?, updated_at = ? WHERE id = ?",
    ).run(OWNER, now, householdId);
    db.prepare(
      "UPDATE budget_household_members SET role = 'member', slot_id = 'person2' WHERE household_id = ? AND username = ?",
    ).run(householdId, PARTNER);
    addLegacyMember(db, householdId, OWNER, "owner", "person1", now);
    acceptLegacyInvitations(db, householdId, OWNER, now);
    return { householdId, sources: [OWNER] };
  }

  // Aucun foyer : créer le foyer Couple avec les deux comptes.
  const householdId = crypto.randomUUID();
  const ownerName = getDisplayName(db, OWNER) || OWNER;
  db.prepare(
    `INSERT INTO budget_households
       (id, name, mode, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    householdId,
    `Foyer de ${ownerName}`,
    HOUSEHOLD_MODE,
    OWNER,
    now,
    now,
  );
  addLegacyMember(db, householdId, OWNER, "owner", "person1", now);
  addLegacyMember(db, householdId, PARTNER, "member", "person2", now);
  if (tableExists(db, "budget_household_invitations")) {
    // D'éventuelles invitations en attente entre ces deux comptes sont closes.
    db.prepare(
      `UPDATE budget_household_invitations
          SET status = 'declined', responded_at = ?
        WHERE status = 'pending' AND username IN (?, ?)`,
    ).run(now, OWNER, PARTNER);
  }
  return { householdId, sources: [OWNER, PARTNER] };
};

// Copie les lignes absentes de l'espace foyer en comparant la signature
// complète de chaque ligne (hors id/user_id). La comparaison en multi-ensemble
// gère les doublons légitimes et rend l'opération idempotente.
const mergeRows = (db, table, sources, scope, wantedColumns) => {
  if (!tableExists(db, table)) return 0;
  const columns = wantedColumns.filter((column) =>
    columnExists(db, table, column),
  );
  if (columns.length === 0) return 0;
  const selected = columns.join(", ");
  const selectRows = db.prepare(
    `SELECT ${selected} FROM ${table} WHERE user_id = ? ORDER BY rowid ASC`,
  );
  const signatureOf = (row) =>
    JSON.stringify(columns.map((column) => row[column] ?? null));

  const remaining = new Map();
  for (const row of selectRows.all(scope)) {
    const signature = signatureOf(row);
    remaining.set(signature, (remaining.get(signature) || 0) + 1);
  }

  const insertColumns = ["id", "user_id", ...columns];
  const insert = db.prepare(
    `INSERT INTO ${table} (${insertColumns.join(", ")})
     VALUES (${insertColumns.map(() => "?").join(", ")})`,
  );
  let inserted = 0;
  for (const source of sources) {
    for (const row of selectRows.all(source)) {
      const signature = signatureOf(row);
      const available = remaining.get(signature) || 0;
      if (available > 0) {
        remaining.set(signature, available - 1);
        continue;
      }
      insert.run(
        crypto.randomUUID(),
        scope,
        ...columns.map((column) => row[column] ?? null),
      );
      inserted += 1;
    }
  }
  return inserted;
};

const mergeConfigs = (db, sources, scope) => {
  if (!tableExists(db, "tricount_configs")) return 0;
  const columns = CONFIG_COLUMNS.filter((column) =>
    columnExists(db, "tricount_configs", column),
  );
  if (!columns.includes("month")) return 0;
  const selected = columns.join(", ");
  const existingMonths = new Set(
    db
      .prepare("SELECT month FROM tricount_configs WHERE user_id = ?")
      .all(scope)
      .map((row) => row.month),
  );
  const rowsByMonth = new Map();
  for (const source of sources) {
    const rows = db
      .prepare(
        `SELECT ${selected} FROM tricount_configs WHERE user_id = ? ORDER BY rowid ASC`,
      )
      .all(source);
    for (const row of rows) {
      if (existingMonths.has(row.month)) continue;
      const list = rowsByMonth.get(row.month) || [];
      list.push(row);
      rowsByMonth.set(row.month, list);
    }
  }
  const valueColumns = columns.filter((column) => column !== "month");
  const insertColumns = ["id", "month", "user_id", ...valueColumns];
  const insert = db.prepare(
    `INSERT INTO tricount_configs (${insertColumns.join(", ")})
     VALUES (${insertColumns.map(() => "?").join(", ")})`,
  );
  let inserted = 0;
  for (const [month, candidates] of rowsByMonth) {
    const preferred =
      candidates.find(
        (row) =>
          typeof row.member_incomes_json === "string" &&
          row.member_incomes_json.trim() !== "",
      ) || candidates[0];
    insert.run(
      `${scope}_${month}`,
      month,
      scope,
      ...valueColumns.map((column) => preferred[column] ?? null),
    );
    inserted += 1;
  }
  return inserted;
};

const mergeMonthlyStrategies = (db, sources, scope) => {
  if (!tableExists(db, "savings_monthly_strategies")) return 0;
  const existingMonths = new Set(
    db
      .prepare("SELECT month FROM savings_monthly_strategies WHERE user_id = ?")
      .all(scope)
      .map((row) => row.month),
  );
  const byMonth = new Map();
  for (const source of sources) {
    const rows = db
      .prepare(
        "SELECT month, strategy_json, updated_at FROM savings_monthly_strategies WHERE user_id = ?",
      )
      .all(source);
    for (const row of rows) {
      if (existingMonths.has(row.month)) continue;
      const current = byMonth.get(row.month);
      if (
        !current ||
        String(row.updated_at || "") > String(current.updated_at || "")
      ) {
        byMonth.set(row.month, row);
      }
    }
  }
  const insert = db.prepare(
    `INSERT INTO savings_monthly_strategies (id, user_id, month, strategy_json, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  let inserted = 0;
  for (const [month, row] of [...byMonth.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    insert.run(
      `${scope}_${month}`,
      scope,
      month,
      row.strategy_json,
      row.updated_at || nowIso(),
    );
    inserted += 1;
  }
  return inserted;
};

const readStrategyRow = (db, userId) => {
  if (!tableExists(db, "savings_strategies")) return null;
  return (
    db
      .prepare(
        "SELECT strategy_json, updated_at FROM savings_strategies WHERE user_id = ?",
      )
      .get(userId) || null
  );
};

const collectHouseholdPeople = (strategy) => {
  const household = strategy?.household;
  if (!household || typeof household !== "object") return [];
  const people = [];
  if (Array.isArray(household.members)) people.push(...household.members);
  if (household.person1) people.push(household.person1);
  if (household.person2) people.push(household.person2);
  return people.filter((person) => person && typeof person === "object");
};

const findMemberColor = (strategies, username, fallback) => {
  for (const strategy of strategies) {
    for (const person of collectHouseholdPeople(strategy)) {
      const names = [person.name, person.displayName].filter(
        (value) => typeof value === "string",
      );
      if (
        names.includes(username) &&
        typeof person.color === "string" &&
        person.color.trim()
      ) {
        return person.color;
      }
    }
  }
  return fallback;
};

const buildLegacyCoupleStrategy = (
  raw,
  householdId,
  relatedStrategies,
  displayNames,
) => {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return raw;
  }
  const existing =
    parsed.household && typeof parsed.household === "object"
      ? parsed.household
      : {};
  const person1 = {
    id: "person1",
    name: OWNER,
    displayName: displayNames[OWNER] || OWNER,
    color: findMemberColor(
      relatedStrategies,
      OWNER,
      DEFAULT_COLORS[OWNER],
    ),
  };
  const person2 = {
    id: "person2",
    name: PARTNER,
    displayName: displayNames[PARTNER] || PARTNER,
    color: findMemberColor(
      relatedStrategies,
      PARTNER,
      DEFAULT_COLORS[PARTNER],
    ),
  };
  return JSON.stringify({
    ...parsed,
    household: {
      ...existing,
      enabled: true,
      mode: HOUSEHOLD_MODE,
      householdId,
      members: [person1, person2],
      person1,
      person2,
      splitMode: existing.splitMode || "proportional",
    },
  });
};

const mergeSavingsStrategy = (db, scope, householdId) => {
  if (!tableExists(db, "savings_strategies")) return false;
  const scopeRow = readStrategyRow(db, scope);
  let baseRow = scopeRow;
  if (!baseRow) {
    const candidates = LEGACY_MEMBERS.map((username) => ({
      username,
      row: readStrategyRow(db, username),
    })).filter((candidate) => candidate.row);
    candidates.sort((a, b) =>
      String(b.row.updated_at || "").localeCompare(
        String(a.row.updated_at || ""),
      ),
    );
    baseRow = candidates[0]?.row || null;
  }
  if (!baseRow) return false;

  const relatedStrategies = [];
  for (const username of [...LEGACY_MEMBERS, scope]) {
    const row = readStrategyRow(db, username);
    if (!row?.strategy_json) continue;
    try {
      const parsed = JSON.parse(row.strategy_json);
      if (parsed && typeof parsed === "object") relatedStrategies.push(parsed);
    } catch {
      // Stratégie illisible : on conserve la ligne telle quelle.
    }
  }
  const displayNames = {
    [OWNER]: getDisplayName(db, OWNER),
    [PARTNER]: getDisplayName(db, PARTNER),
  };
  const nextJson = buildLegacyCoupleStrategy(
    baseRow.strategy_json,
    householdId,
    relatedStrategies,
    displayNames,
  );
  if (scopeRow) {
    if (scopeRow.strategy_json === nextJson) return false;
    db.prepare(
      "UPDATE savings_strategies SET strategy_json = ?, updated_at = ? WHERE user_id = ?",
    ).run(nextJson, nowIso(), scope);
    return true;
  }
  db.prepare(
    "INSERT INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
  ).run(scope, nextJson, nowIso());
  return true;
};

module.exports = {
  version: 8,
  name: "legacy_couple_household",
  up(db) {
    const resolved = resolveLegacyHousehold(db);
    if (!resolved) return;
    const scope = scopeId(resolved.householdId);
    mergeSavingsStrategy(db, scope, resolved.householdId);
    mergeMonthlyStrategies(db, resolved.sources, scope);
    mergeConfigs(db, resolved.sources, scope);
    mergeRows(db, "tricount_expenses", resolved.sources, scope, EXPENSE_COLUMNS);
    mergeRows(db, "tricount_incomes", resolved.sources, scope, INCOME_COLUMNS);
  },
};
