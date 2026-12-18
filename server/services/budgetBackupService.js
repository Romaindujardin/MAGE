// Sauvegardes internes du Budget & de la Stratégie d'épargne.
//
// Un instantané capture l'espace Budget actif du compte : son espace solo
// (scope = nom du compte) ou l'espace partagé de son foyer (scope = hh_<id>).
// Les sauvegardes sont listées, créées et restaurées uniquement dans le scope
// actif, ce qui empêche un compte d'accéder aux données d'un autre espace.

import crypto from "crypto";
import { nowIso } from "../lib/validate.js";

export class BudgetBackupError extends Error {
  constructor(message, status = 400, code = "BUDGET_BACKUP_ERROR") {
    super(message);
    this.name = "BudgetBackupError";
    this.status = status;
    this.code = code;
  }
}

export const MAX_BACKUPS_PER_SCOPE = 50;
const MAX_LABEL_LENGTH = 80;
const DELETED_CREATOR_LABEL = "Compte supprimé";
const BACKUP_PAYLOAD_VERSION = 1;
const ALLOWED_REASONS = new Set([
  "manual",
  "pre_restore",
  "pre_household_create",
  "pre_household_change",
  "pre_migration",
]);

const tableExists = (db, table) =>
  Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(table),
  );

// Schéma identique à la migration 009 : permet de conserver la sauvegarde
// Budget même sur une base antérieure à la migration 009 (avant son application).
const ensureBudgetBackupsSchema = (db) => {
  if (tableExists(db, "budget_backups")) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS budget_backups (
      id           TEXT PRIMARY KEY,
      scope_id     TEXT NOT NULL,
      household_id TEXT,
      label        TEXT,
      reason       TEXT NOT NULL DEFAULT 'manual',
      created_by   TEXT NOT NULL,
      created_at   TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary_json TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_budget_backups_scope
      ON budget_backups (scope_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_budget_backups_household
      ON budget_backups (household_id, created_at DESC);
  `);
};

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

const safeParseJson = (value, fallback = null) => {
  if (typeof value !== "string" || !value.trim()) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const normalizeLabel = (label) => {
  if (label == null) return null;
  const withoutControls = Array.from(String(label))
    .map((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || code === 127 ? " " : char;
    })
    .join("");
  const clean = withoutControls
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_LABEL_LENGTH);
  return clean || null;
};

/**
 * Détermine l'espace Budget actif d'un compte : foyer explicite s'il existe,
 * sinon espace personnel du compte.
 */
export const resolveBudgetBackupScope = (db, username) => {
  const clean = String(username || "").trim();
  if (!clean) {
    throw new BudgetBackupError("Compte requis.", 400, "ACCOUNT_REQUIRED");
  }
  let householdId = null;
  if (
    tableExists(db, "budget_household_members") &&
    tableExists(db, "budget_households")
  ) {
    const membership = db
      .prepare(
        `SELECT m.household_id
           FROM budget_household_members m
           JOIN budget_households h ON h.id = m.household_id
          WHERE m.username = ?`,
      )
      .get(clean);
    householdId = membership?.household_id || null;
  }
  if (householdId) {
    return {
      username: clean,
      scopeId: `hh_${householdId}`,
      householdId,
    };
  }
  return { username: clean, scopeId: clean, householdId: null };
};

const mapExpenseRow = (row) => ({
  id: row.id,
  month: row.month,
  date: row.date,
  label: row.label,
  amount: row.amount,
  payerPersonId: row.payer_person_id,
  pocketId: row.pocket_id,
  pocketName: row.pocket_name,
  subPocketId: row.sub_pocket_id,
  subPocketName: row.sub_pocket_name,
  splitMethod: row.split_method,
  nature: row.nature,
  source: row.source,
  bankAccount: row.bank_account,
  bankReference: row.bank_reference,
  bankRowId: row.bank_row_id,
  notes: row.notes,
  splitAmounts: safeParseJson(row.split_amounts_json, undefined),
  createdAt: row.created_at,
});

const mapIncomeRow = (row) => ({
  id: row.id,
  month: row.month,
  date: row.date,
  label: row.label,
  amount: row.amount,
  beneficiaryPersonId: row.beneficiary_person_id,
  source: row.source,
  bankAccount: row.bank_account,
  bankReference: row.bank_reference,
  bankRowId: row.bank_row_id,
  notes: row.notes,
  createdAt: row.created_at,
});

const mapConfigRow = (row) => ({
  month: row.month,
  p1Income: row.p1_income,
  p2Income: row.p2_income,
  isStrategyApplied: Boolean(row.is_strategy_applied),
  appliedStrategyDate: row.applied_strategy_date,
  targetSavingsRate: row.target_savings_rate,
  notes: row.notes,
  memberIncomes: safeParseJson(row.member_incomes_json, undefined),
});

/** Capture l'état complet d'un espace Budget dans un objet JSON versionné. */
export const captureBudgetPayload = (db, scopeId) => {
  const scope = String(scopeId || "");
  const expenses = tableExists(db, "tricount_expenses")
    ? db
        .prepare(
          `SELECT * FROM tricount_expenses
            WHERE user_id = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(scope)
        .map(mapExpenseRow)
    : [];

  const incomes = tableExists(db, "tricount_incomes")
    ? db
        .prepare(
          `SELECT * FROM tricount_incomes
            WHERE user_id = ?
            ORDER BY date DESC, created_at DESC`,
        )
        .all(scope)
        .map(mapIncomeRow)
    : [];

  const configs = {};
  if (tableExists(db, "tricount_configs")) {
    const rows = db
      .prepare("SELECT * FROM tricount_configs WHERE user_id = ?")
      .all(scope);
    for (const row of rows) {
      if (!row.month) continue;
      configs[row.month] = mapConfigRow(row);
    }
  }

  let savingsStrategy = null;
  if (tableExists(db, "savings_strategies")) {
    const row = db
      .prepare(
        `SELECT strategy_json FROM savings_strategies
          WHERE user_id = ?
          ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(scope);
    savingsStrategy = row ? safeParseJson(row.strategy_json, null) : null;
  }

  const monthlyStrategies = {};
  if (tableExists(db, "savings_monthly_strategies")) {
    const rows = db
      .prepare(
        `SELECT month, strategy_json FROM savings_monthly_strategies
          WHERE user_id = ?
          ORDER BY updated_at ASC`,
      )
      .all(scope);
    for (const row of rows) {
      if (!row.month) continue;
      const parsed = safeParseJson(row.strategy_json, null);
      if (parsed != null) monthlyStrategies[row.month] = parsed;
    }
  }

  return {
    version: BACKUP_PAYLOAD_VERSION,
    expenses,
    incomes,
    configs,
    savingsStrategy,
    monthlyStrategies,
  };
};

const summarizePayload = (payload) => ({
  expenses: payload.expenses.length,
  incomes: payload.incomes.length,
  configs: Object.keys(payload.configs).length,
  monthlyStrategies: Object.keys(payload.monthlyStrategies).length,
  hasStrategy: payload.savingsStrategy != null,
});

const isEmptySummary = (summary) =>
  summary.expenses === 0 &&
  summary.incomes === 0 &&
  summary.configs === 0 &&
  summary.monthlyStrategies === 0 &&
  !summary.hasStrategy;

const rowToBackup = (row) => {
  const parsedSummary = safeParseJson(row.summary_json, null);
  const summary = isPlainObject(parsedSummary)
    ? {
        expenses: Number(parsedSummary.expenses) || 0,
        incomes: Number(parsedSummary.incomes) || 0,
        configs: Number(parsedSummary.configs) || 0,
        monthlyStrategies: Number(parsedSummary.monthlyStrategies) || 0,
        hasStrategy: Boolean(parsedSummary.hasStrategy),
      }
    : {
        expenses: 0,
        incomes: 0,
        configs: 0,
        monthlyStrategies: 0,
        hasStrategy: false,
      };
  return {
    id: row.id,
    label: row.label || null,
    reason: row.reason || "manual",
    createdBy: row.created_by || "",
    createdAt: row.created_at,
    summary,
  };
};

const insertBackupRow = (db, { scope, username, label, reason, payload }) => {
  const id = crypto.randomUUID();
  const createdAt = nowIso();
  const summary = summarizePayload(payload);
  db.prepare(
    `INSERT INTO budget_backups (
       id, scope_id, household_id, label, reason, created_by,
       created_at, payload_json, summary_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    scope.scopeId,
    scope.householdId,
    label,
    reason,
    username,
    createdAt,
    JSON.stringify(payload),
    JSON.stringify(summary),
  );
  return { id, label, reason, createdBy: username, createdAt, summary };
};

const pruneScopeBackups = (db, scopeId) => {
  db.prepare(
    `DELETE FROM budget_backups
      WHERE scope_id = ?
        AND id NOT IN (
          SELECT id FROM budget_backups
           WHERE scope_id = ?
           ORDER BY created_at DESC, rowid DESC
           LIMIT ?
        )`,
  ).run(scopeId, scopeId, MAX_BACKUPS_PER_SCOPE);
};

/** Liste les sauvegardes du scope Budget actif, sans leur contenu complet. */
export const listBudgetBackups = (db, { username, limit } = {}) => {
  const scope = resolveBudgetBackupScope(db, username);
  const max = Math.min(
    Math.max(Number(limit) || MAX_BACKUPS_PER_SCOPE, 1),
    MAX_BACKUPS_PER_SCOPE,
  );
  return db
    .prepare(
      `SELECT id, label, reason, created_by, created_at, summary_json
         FROM budget_backups
        WHERE scope_id = ?
        ORDER BY created_at DESC, rowid DESC
        LIMIT ?`,
    )
    .all(scope.scopeId, max)
    .map(rowToBackup);
};

/**
 * Enregistre un instantané pour un scope explicite (solo ou foyer), sans
 * résoudre le scope actif. Utilisé par les sauvegardes automatiques avant une
 * opération à risque (foyer, migration). Retourne null si l'espace est vide.
 */
export const createBudgetBackupSnapshot = (
  db,
  {
    scopeId,
    householdId = null,
    username,
    label = null,
    reason = "manual",
    payload = null,
  } = {},
) => {
  if (!tableExists(db, "budget_backups")) return null;
  const cleanScopeId = String(scopeId || "").trim();
  const cleanUsername = String(username || "").trim();
  if (!cleanScopeId || !cleanUsername) return null;
  const snapshot = payload || captureBudgetPayload(db, cleanScopeId);
  if (isEmptySummary(summarizePayload(snapshot))) return null;
  const cleanReason = ALLOWED_REASONS.has(reason) ? reason : "manual";
  const writeBackup = () => {
    const backup = insertBackupRow(db, {
      scope: { scopeId: cleanScopeId, householdId: householdId || null },
      username: cleanUsername,
      label: normalizeLabel(label),
      reason: cleanReason,
      payload: snapshot,
    });
    pruneScopeBackups(db, cleanScopeId);
    return backup;
  };
  return db.inTransaction ? writeBackup() : db.transaction(writeBackup)();
};

/** Enregistre un nouvel instantané du scope Budget actif. */
export const createBudgetBackup = (
  db,
  { username, label = null, reason = "manual" } = {},
) => {
  const scope = resolveBudgetBackupScope(db, username);
  const payload = captureBudgetPayload(db, scope.scopeId);
  const summary = summarizePayload(payload);
  if (isEmptySummary(summary)) {
    throw new BudgetBackupError(
      "Aucune donnée Budget à sauvegarder pour cet espace.",
      400,
      "EMPTY_BUDGET",
    );
  }
  const cleanReason = ALLOWED_REASONS.has(reason) ? reason : "manual";
  let backup = null;
  db.transaction(() => {
    backup = insertBackupRow(db, {
      scope,
      username: scope.username,
      label: normalizeLabel(label),
      reason: cleanReason,
      payload,
    });
    pruneScopeBackups(db, scope.scopeId);
  })();
  return backup;
};

const listBudgetScopesForMigration = (db) => {
  const scopeIds = new Set();
  for (const table of [
    "tricount_expenses",
    "tricount_incomes",
    "tricount_configs",
    "savings_strategies",
    "savings_monthly_strategies",
  ]) {
    if (!tableExists(db, table)) continue;
    try {
      const rows = db
        .prepare(
          `SELECT DISTINCT user_id FROM ${table}
            WHERE user_id IS NOT NULL AND user_id <> ''`,
        )
        .all();
      for (const row of rows) {
        if (row?.user_id) scopeIds.add(String(row.user_id));
      }
    } catch {
      // Table ancienne ou incomplète : on continue avec les autres tables.
    }
  }
  const scopes = [];
  for (const scopeId of scopeIds) {
    if (scopeId.startsWith("hh_")) {
      const householdId = scopeId.slice(3);
      let username = null;
      let householdFound = false;
      if (tableExists(db, "budget_households")) {
        try {
          const household = db
            .prepare("SELECT created_by FROM budget_households WHERE id = ?")
            .get(householdId);
          if (household) {
            householdFound = true;
            username = household.created_by || null;
          }
        } catch {
          username = null;
        }
      }
      if (!username && tableExists(db, "budget_household_members")) {
        try {
          const member = db
            .prepare(
              `SELECT username FROM budget_household_members
                WHERE household_id = ? ORDER BY joined_at ASC LIMIT 1`,
            )
            .get(householdId);
          if (member) {
            householdFound = true;
            username = member.username || null;
          }
        } catch {
          username = null;
        }
      }
      // Un compte solo peut aussi porter un nom commençant par hh_ : il n'est
      // classé comme foyer que si le foyer existe réellement.
      if (householdFound) {
        scopes.push({ scopeId, householdId, username: username || "system" });
      } else {
        scopes.push({ scopeId, householdId: null, username: scopeId });
      }
    } else {
      scopes.push({ scopeId, householdId: null, username: scopeId });
    }
  }
  return scopes;
};

/**
 * Crée une sauvegarde interne de chaque espace Budget non vide avant une
 * migration. La copie disque du migrateur reste la sécurité principale ; cette
 * sauvegarde rend aussi l'état précédent restaurable depuis l'application,
 * y compris sur une base antérieure à la migration 009.
 */
export const createBudgetBackupsBeforeMigration = (
  db,
  { fromVersion = null, toVersion = null, logger = null } = {},
) => {
  ensureBudgetBackupsSchema(db);
  const label =
    fromVersion != null && toVersion != null
      ? `Avant migration v${fromVersion} → v${toVersion}`
      : "Avant migration";
  const created = [];
  for (const scope of listBudgetScopesForMigration(db)) {
    try {
      const backup = createBudgetBackupSnapshot(db, {
        scopeId: scope.scopeId,
        householdId: scope.householdId,
        username: scope.username,
        label,
        reason: "pre_migration",
      });
      if (backup) {
        created.push({ scopeId: scope.scopeId, backupId: backup.id });
      }
    } catch (error) {
      if (logger) {
        logger(
          `⚠️ Sauvegarde Budget avant migration impossible pour ${scope.scopeId} : ${error.message}`,
        );
      }
    }
  }
  return { created: created.length, scopes: created };
};

const validatePayload = (rawPayload) => {
  let payload = rawPayload;
  if (typeof rawPayload === "string") {
    payload = safeParseJson(rawPayload, null);
  }
  if (
    !isPlainObject(payload) ||
    Number(payload.version) !== BACKUP_PAYLOAD_VERSION ||
    !Array.isArray(payload.expenses) ||
    !Array.isArray(payload.incomes) ||
    !isPlainObject(payload.configs) ||
    !isPlainObject(payload.monthlyStrategies) ||
    (payload.savingsStrategy != null && !isPlainObject(payload.savingsStrategy))
  ) {
    throw new BudgetBackupError(
      "Le contenu de cette sauvegarde est invalide.",
      400,
      "INVALID_BACKUP_PAYLOAD",
    );
  }

  const expenses = payload.expenses.map((expense) => {
    if (
      !isPlainObject(expense) ||
      !String(expense.id || "").trim() ||
      typeof expense.month !== "string" ||
      typeof expense.date !== "string" ||
      typeof expense.label !== "string" ||
      !Number.isFinite(Number(expense.amount))
    ) {
      throw new BudgetBackupError(
        "Une dépense de la sauvegarde est invalide.",
        400,
        "INVALID_BACKUP_PAYLOAD",
      );
    }
    return expense;
  });

  const incomes = payload.incomes.map((income) => {
    if (
      !isPlainObject(income) ||
      !String(income.id || "").trim() ||
      typeof income.month !== "string" ||
      typeof income.date !== "string" ||
      typeof income.label !== "string" ||
      !Number.isFinite(Number(income.amount))
    ) {
      throw new BudgetBackupError(
        "Un revenu de la sauvegarde est invalide.",
        400,
        "INVALID_BACKUP_PAYLOAD",
      );
    }
    return income;
  });

  const configs = {};
  for (const [month, config] of Object.entries(payload.configs)) {
    if (!month || !isPlainObject(config)) {
      throw new BudgetBackupError(
        "Une configuration mensuelle de la sauvegarde est invalide.",
        400,
        "INVALID_BACKUP_PAYLOAD",
      );
    }
    configs[month] = config;
  }

  const monthlyStrategies = {};
  for (const [month, strategy] of Object.entries(payload.monthlyStrategies)) {
    if (!month || !isPlainObject(strategy)) {
      throw new BudgetBackupError(
        "Une stratégie mensuelle de la sauvegarde est invalide.",
        400,
        "INVALID_BACKUP_PAYLOAD",
      );
    }
    monthlyStrategies[month] = strategy;
  }

  return {
    version: BACKUP_PAYLOAD_VERSION,
    expenses,
    incomes,
    configs,
    savingsStrategy: payload.savingsStrategy ?? null,
    monthlyStrategies,
  };
};

const deleteScopeData = (db, scopeId) => {
  for (const table of [
    "tricount_expenses",
    "tricount_incomes",
    "tricount_configs",
    "tricount_tombstones",
    "savings_strategies",
    "savings_monthly_strategies",
  ]) {
    if (!tableExists(db, table)) continue;
    db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(scopeId);
  }
};

const idFitsAnotherScope = (db, table, id, scopeId) => {
  if (!tableExists(db, table)) return false;
  const row = db.prepare(`SELECT user_id FROM ${table} WHERE id = ?`).get(id);
  return Boolean(row && row.user_id !== scopeId);
};

const insertExpense = (db, scopeId, expense) => {
  if (!tableExists(db, "tricount_expenses")) return;
  let id = String(expense.id);
  if (idFitsAnotherScope(db, "tricount_expenses", id, scopeId)) {
    id = `exp-${crypto.randomUUID()}`;
  }
  const hasSplitAmounts = columnExists(
    db,
    "tricount_expenses",
    "split_amounts_json",
  );
  const splitAmountsJson =
    expense.splitAmounts && typeof expense.splitAmounts === "object"
      ? JSON.stringify(expense.splitAmounts)
      : null;
  if (hasSplitAmounts) {
    db.prepare(
      `INSERT INTO tricount_expenses (
         id, user_id, month, date, label, amount, payer_person_id,
         pocket_id, pocket_name, sub_pocket_id, sub_pocket_name,
         split_method, nature, source, bank_account, bank_reference,
         bank_row_id, notes, split_amounts_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      scopeId,
      expense.month,
      expense.date,
      expense.label,
      Number(expense.amount) || 0,
      expense.payerPersonId || "person1",
      expense.pocketId || "unallocated",
      expense.pocketName ?? null,
      expense.subPocketId ?? null,
      expense.subPocketName ?? null,
      expense.splitMethod || "50_50",
      expense.nature || "expense",
      expense.source || "manual",
      expense.bankAccount ?? null,
      expense.bankReference ?? null,
      expense.bankRowId ?? null,
      expense.notes ?? null,
      splitAmountsJson,
      Number(expense.createdAt) || Date.now(),
    );
  } else {
    db.prepare(
      `INSERT INTO tricount_expenses (
         id, user_id, month, date, label, amount, payer_person_id,
         pocket_id, pocket_name, sub_pocket_id, sub_pocket_name,
         split_method, nature, source, bank_account, bank_reference,
         bank_row_id, notes, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      scopeId,
      expense.month,
      expense.date,
      expense.label,
      Number(expense.amount) || 0,
      expense.payerPersonId || "person1",
      expense.pocketId || "unallocated",
      expense.pocketName ?? null,
      expense.subPocketId ?? null,
      expense.subPocketName ?? null,
      expense.splitMethod || "50_50",
      expense.nature || "expense",
      expense.source || "manual",
      expense.bankAccount ?? null,
      expense.bankReference ?? null,
      expense.bankRowId ?? null,
      expense.notes ?? null,
      Number(expense.createdAt) || Date.now(),
    );
  }
};

const insertIncome = (db, scopeId, income) => {
  if (!tableExists(db, "tricount_incomes")) return;
  let id = String(income.id);
  if (idFitsAnotherScope(db, "tricount_incomes", id, scopeId)) {
    id = `inc-${crypto.randomUUID()}`;
  }
  db.prepare(
    `INSERT INTO tricount_incomes (
       id, user_id, month, date, label, amount, beneficiary_person_id,
       source, bank_account, bank_reference, bank_row_id, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    scopeId,
    income.month,
    income.date,
    income.label,
    Number(income.amount) || 0,
    income.beneficiaryPersonId || "person1",
    income.source || "manual",
    income.bankAccount ?? null,
    income.bankReference ?? null,
    income.bankRowId ?? null,
    income.notes ?? null,
    Number(income.createdAt) || Date.now(),
  );
};

const insertConfig = (db, scopeId, month, config) => {
  if (!tableExists(db, "tricount_configs")) return;
  const hasMemberIncomes = columnExists(
    db,
    "tricount_configs",
    "member_incomes_json",
  );
  const hasNotes = columnExists(db, "tricount_configs", "notes");
  const values = [
    `${scopeId}_${month}`,
    month,
    scopeId,
    Number(config.p1Income) || 0,
    Number(config.p2Income) || 0,
    config.isStrategyApplied ? 1 : 0,
    config.appliedStrategyDate || null,
    config.targetSavingsRate ?? null,
  ];
  if (hasNotes) values.push(config.notes ?? null);
  if (hasMemberIncomes) {
    values.push(
      config.memberIncomes && typeof config.memberIncomes === "object"
        ? JSON.stringify(config.memberIncomes)
        : null,
    );
  }
  const columns = [
    "id",
    "month",
    "user_id",
    "p1_income",
    "p2_income",
    "is_strategy_applied",
    "applied_strategy_date",
    "target_savings_rate",
  ];
  if (hasNotes) columns.push("notes");
  if (hasMemberIncomes) columns.push("member_incomes_json");
  const placeholders = columns.map(() => "?").join(", ");
  db.prepare(
    `INSERT INTO tricount_configs (${columns.join(", ")})
     VALUES (${placeholders})`,
  ).run(...values);
};

const insertPayloadIntoScope = (db, scopeId, payload) => {
  for (const expense of payload.expenses) insertExpense(db, scopeId, expense);
  for (const income of payload.incomes) insertIncome(db, scopeId, income);
  for (const [month, config] of Object.entries(payload.configs)) {
    insertConfig(db, scopeId, month, config);
  }

  const now = nowIso();
  if (payload.savingsStrategy && tableExists(db, "savings_strategies")) {
    db.prepare(
      `INSERT INTO savings_strategies (user_id, strategy_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         strategy_json = excluded.strategy_json,
         updated_at = excluded.updated_at`,
    ).run(scopeId, JSON.stringify(payload.savingsStrategy), now);
  }

  if (tableExists(db, "savings_monthly_strategies")) {
    const stmt = db.prepare(
      `INSERT INTO savings_monthly_strategies
         (id, user_id, month, strategy_json, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const [month, strategy] of Object.entries(
      payload.monthlyStrategies,
    )) {
      stmt.run(
        `${scopeId}_${month}`,
        scopeId,
        month,
        JSON.stringify(strategy),
        now,
      );
    }
  }
};

/**
 * Restaure une sauvegarde du scope actif. L'état courant est d'abord sauvé
 * automatiquement (raison pre_restore), puis remplacé par le contenu choisi.
 */
export const restoreBudgetBackup = (db, { username, backupId } = {}) => {
  const scope = resolveBudgetBackupScope(db, username);
  const cleanId = String(backupId || "").trim();
  if (!cleanId) {
    throw new BudgetBackupError("Sauvegarde requise.", 400, "BACKUP_REQUIRED");
  }
  const row = db
    .prepare(
      "SELECT * FROM budget_backups WHERE id = ? AND scope_id = ?",
    )
    .get(cleanId, scope.scopeId);
  if (!row) {
    throw new BudgetBackupError(
      "Sauvegarde introuvable pour cet espace Budget.",
      404,
      "BACKUP_NOT_FOUND",
    );
  }
  const payload = validatePayload(row.payload_json);
  const backup = rowToBackup(row);

  let safetyBackup = null;
  db.transaction(() => {
    const currentPayload = captureBudgetPayload(db, scope.scopeId);
    if (!isEmptySummary(summarizePayload(currentPayload))) {
      safetyBackup = insertBackupRow(db, {
        scope,
        username: scope.username,
        label: "Avant restauration",
        reason: "pre_restore",
        payload: currentPayload,
      });
    }
    deleteScopeData(db, scope.scopeId);
    insertPayloadIntoScope(db, scope.scopeId, payload);
    if (tableExists(db, "budget_scope_revisions")) {
      db.prepare(
        `INSERT INTO budget_scope_revisions (scope_id, revision, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(scope_id) DO UPDATE SET
           revision = excluded.revision,
           updated_at = excluded.updated_at`,
      ).run(scope.scopeId, crypto.randomUUID(), nowIso());
    }
    pruneScopeBackups(db, scope.scopeId);
  })();

  return {
    restored: backup,
    safetyBackup,
    summary: summarizePayload(payload),
    scopeId: scope.scopeId,
    payload,
  };
};

export const deleteBudgetBackup = (db, { username, backupId } = {}) => {
  const scope = resolveBudgetBackupScope(db, username);
  const cleanId = String(backupId || "").trim();
  if (!cleanId) {
    throw new BudgetBackupError("Sauvegarde requise.", 400, "BACKUP_REQUIRED");
  }
  const result = db
    .prepare("DELETE FROM budget_backups WHERE id = ? AND scope_id = ?")
    .run(cleanId, scope.scopeId);
  if (!result.changes) {
    throw new BudgetBackupError(
      "Sauvegarde introuvable pour cet espace Budget.",
      404,
      "BACKUP_NOT_FOUND",
    );
  }
  return { success: true };
};

/** Supprime toutes les sauvegardes d'un espace Budget supprimé (foyer vide). */
export const deleteBudgetBackupsForScope = (db, scopeId) => {
  const cleanScope = String(scopeId || "");
  if (tableExists(db, "budget_scope_revisions")) {
    db.prepare("DELETE FROM budget_scope_revisions WHERE scope_id = ?").run(
      cleanScope,
    );
  }
  if (!tableExists(db, "budget_backups")) return 0;
  return db
    .prepare("DELETE FROM budget_backups WHERE scope_id = ?")
    .run(cleanScope).changes;
};

/**
 * Purge les sauvegardes personnelles d'un compte supprimé et anonymise son
 * nom sur les sauvegardes d'un foyer encore actif.
 */
export const purgeBudgetBackupUserRows = (db, username, counts = {}) => {
  const clean = String(username || "").trim();
  if (!clean || !tableExists(db, "budget_backups")) return counts;
  counts.budget_backups = db
    .prepare("DELETE FROM budget_backups WHERE scope_id = ?")
    .run(clean).changes;
  db.prepare(
    "UPDATE budget_backups SET created_by = ? WHERE created_by = ?",
  ).run(DELETED_CREATOR_LABEL, clean);
  if (tableExists(db, "budget_scope_revisions")) {
    db.prepare("DELETE FROM budget_scope_revisions WHERE scope_id = ?").run(
      clean,
    );
  }
  return counts;
};

export default {
  BudgetBackupError,
  MAX_BACKUPS_PER_SCOPE,
  resolveBudgetBackupScope,
  captureBudgetPayload,
  listBudgetBackups,
  createBudgetBackupSnapshot,
  createBudgetBackup,
  createBudgetBackupsBeforeMigration,
  restoreBudgetBackup,
  deleteBudgetBackup,
  deleteBudgetBackupsForScope,
  purgeBudgetBackupUserRows,
};
