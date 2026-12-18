// Tests du service de sauvegardes internes du Budget : capture, liste,
// restauration avec sauvegarde de sécurité, isolation solo/foyer, nettoyage.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { runMigrations } from "../server/db/migrator.js";
import {
  BudgetBackupError,
  captureBudgetPayload,
  createBudgetBackup,
  deleteBudgetBackup,
  deleteBudgetBackupsForScope,
  listBudgetBackups,
  purgeBudgetBackupUserRows,
  restoreBudgetBackup,
} from "../server/services/budgetBackupService.js";
import { deleteBudgetScopeData } from "../server/services/budgetHouseholdService.js";

const NOW = "2026-12-18T10:00:00.000Z";

const createBudgetTables = (db: Database.Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tricount_expenses (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'Romain',
      month TEXT NOT NULL,
      date TEXT NOT NULL,
      label TEXT NOT NULL,
      amount REAL NOT NULL,
      payer_person_id TEXT NOT NULL DEFAULT 'person1',
      pocket_id TEXT NOT NULL DEFAULT 'unallocated',
      pocket_name TEXT,
      sub_pocket_id TEXT,
      sub_pocket_name TEXT,
      split_method TEXT NOT NULL DEFAULT '50_50',
      nature TEXT NOT NULL DEFAULT 'expense',
      source TEXT DEFAULT 'manual',
      bank_account TEXT,
      bank_reference TEXT,
      bank_row_id TEXT,
      notes TEXT,
      split_amounts_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tricount_incomes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL DEFAULT 'Romain',
      month TEXT NOT NULL,
      date TEXT NOT NULL,
      label TEXT NOT NULL,
      amount REAL NOT NULL,
      beneficiary_person_id TEXT NOT NULL DEFAULT 'person1',
      source TEXT DEFAULT 'manual',
      bank_account TEXT,
      bank_reference TEXT,
      bank_row_id TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tricount_configs (
      id TEXT PRIMARY KEY,
      month TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT 'Romain',
      p1_income REAL NOT NULL DEFAULT 0,
      p2_income REAL NOT NULL DEFAULT 0,
      is_strategy_applied INTEGER NOT NULL DEFAULT 0,
      applied_strategy_date TEXT,
      target_savings_rate REAL,
      notes TEXT,
      member_incomes_json TEXT
    );
    CREATE TABLE IF NOT EXISTS tricount_tombstones (
      user_id TEXT NOT NULL,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      deleted_at TEXT NOT NULL,
      PRIMARY KEY (user_id, item_type, item_id)
    );
    CREATE TABLE IF NOT EXISTS savings_strategies (
      user_id TEXT PRIMARY KEY,
      strategy_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS savings_monthly_strategies (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      month TEXT NOT NULL,
      strategy_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
};

const makeDb = () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  initializeMageSchema(db);
  createBudgetTables(db);
  return db;
};

const insertExpense = (
  db: Database.Database,
  id: string,
  scope: string,
  label: string,
  amount: number,
  extra: Partial<{ month: string; splitAmounts: Record<string, number> }> = {},
) => {
  db.prepare(
    `INSERT INTO tricount_expenses (
       id, user_id, month, date, label, amount, payer_person_id,
       pocket_id, pocket_name, split_method, nature, source,
       notes, split_amounts_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'person1', 'poc-1', 'Loyer', '50_50',
               'expense', 'manual', ?, ?, ?)`,
  ).run(
    id,
    scope,
    extra.month || "2026-12",
    `${extra.month || "2026-12"}-05`,
    label,
    amount,
    `note ${label}`,
    extra.splitAmounts ? JSON.stringify(extra.splitAmounts) : null,
    Date.now(),
  );
};

const insertIncome = (
  db: Database.Database,
  id: string,
  scope: string,
  label: string,
  amount: number,
) => {
  db.prepare(
    `INSERT INTO tricount_incomes (
       id, user_id, month, date, label, amount, beneficiary_person_id,
       source, notes, created_at
     ) VALUES (?, ?, '2026-12', '2026-12-01', ?, ?, 'person1', 'manual', NULL, ?)`,
  ).run(id, scope, label, amount, Date.now());
};

const insertConfig = (db: Database.Database, scope: string, month: string) => {
  db.prepare(
    `INSERT INTO tricount_configs (
       id, month, user_id, p1_income, p2_income, is_strategy_applied,
       target_savings_rate, notes, member_incomes_json
     ) VALUES (?, ?, ?, 3000, 1800, 1, 25, 'config', ?)`,
  ).run(`${scope}_${month}`, month, scope, JSON.stringify({ person1: 3000, person2: 1800 }));
};

const insertStrategy = (db: Database.Database, scope: string, tag: string) => {
  db.prepare(
    `INSERT INTO savings_strategies (user_id, strategy_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       strategy_json = excluded.strategy_json,
       updated_at = excluded.updated_at`,
  ).run(scope, JSON.stringify({ tag, pockets: [] }), NOW);
};

const insertMonthly = (
  db: Database.Database,
  scope: string,
  month: string,
  tag: string,
) => {
  db.prepare(
    `INSERT INTO savings_monthly_strategies (id, user_id, month, strategy_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET strategy_json = excluded.strategy_json`,
  ).run(`${scope}_${month}`, scope, month, JSON.stringify({ tag }), NOW);
};

const addHouseholdMember = (
  db: Database.Database,
  householdId: string,
  username: string,
  slotId: string,
) => {
  db.prepare(
    `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
     VALUES (?, 'Foyer Test', 'couple', 'alice', ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  ).run(householdId, NOW, NOW);
  db.prepare(
    `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(householdId, username, slotId === "person1" ? "owner" : "member", slotId, NOW);
};

const makeMigrationDirWithExtra = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-backup-migration-"));
  const sourceDir = path.join(process.cwd(), "server", "db", "migrations");
  for (const file of fs
    .readdirSync(sourceDir)
    .filter((name) => name.endsWith(".cjs"))) {
    fs.copyFileSync(path.join(sourceDir, file), path.join(dir, file));
  }
  fs.writeFileSync(
    path.join(dir, "011_test_migration.cjs"),
    "module.exports = { version: 11, name: 'test_migration', up(db) { db.exec('CREATE TABLE test_migration_11 (id TEXT)'); } };\n",
  );
  return dir;
};

describe("sauvegardes internes du Budget", () => {
  it("enregistre, liste et restaure un budget solo avec sauvegarde de sécurité", () => {
    const db = makeDb();
    try {
      insertExpense(db, "exp-1", "alice", "Loyer", 700, {
        splitAmounts: { person1: 350, person2: 350 },
      });
      insertExpense(db, "exp-2", "alice", "Courses", 120);
      insertIncome(db, "inc-1", "alice", "Salaire", 2500);
      insertConfig(db, "alice", "2026-12");
      insertStrategy(db, "alice", "v1");
      insertMonthly(db, "alice", "2026-12", "mensuelle-v1");

      // Données d'un autre compte : ne doivent jamais être touchées.
      insertExpense(db, "bob-exp", "bob", "Loyer Bob", 500);

      const created = createBudgetBackup(db, {
        username: "alice",
        label: "  Avant migration  ",
      });
      expect(created).toMatchObject({
        label: "Avant migration",
        reason: "manual",
        createdBy: "alice",
        summary: {
          expenses: 2,
          incomes: 1,
          configs: 1,
          monthlyStrategies: 1,
          hasStrategy: true,
        },
      });

      const listed = listBudgetBackups(db, { username: "alice" });
      expect(listed).toHaveLength(1);
      expect(listed[0].id).toBe(created.id);
      expect(listed[0].summary.expenses).toBe(2);
      // La liste ne divulgue pas le contenu complet.
      expect((listed[0] as any).payload).toBeUndefined();

      // Modifications ultérieures : suppression, ajout, nouvelle stratégie.
      db.prepare("DELETE FROM tricount_expenses WHERE id = 'exp-2'").run();
      db.prepare(
        "INSERT INTO tricount_tombstones (user_id, item_type, item_id, deleted_at) VALUES ('alice', 'expense', 'exp-2', ?)",
      ).run(NOW);
      insertExpense(db, "exp-3", "alice", "Nouvelle dépense", 45);
      db.prepare("UPDATE tricount_incomes SET amount = 999 WHERE id = 'inc-1'").run();
      insertStrategy(db, "alice", "v2");
      insertMonthly(db, "alice", "2027-01", "mensuelle-v2");
      insertExpense(db, "bob-extra", "bob", "Courses Bob", 80);

      expect(
        db
          .prepare("SELECT revision FROM budget_scope_revisions WHERE scope_id = 'alice'")
          .get(),
      ).toBeUndefined();
      const result = restoreBudgetBackup(db, {
        username: "alice",
        backupId: created.id,
      });
      expect(result.restored.id).toBe(created.id);
      const firstRevision = (
        db
          .prepare("SELECT revision FROM budget_scope_revisions WHERE scope_id = 'alice'")
          .get() as { revision: string }
      )?.revision;
      expect(firstRevision).toBeTruthy();
      expect(result.summary).toMatchObject({
        expenses: 2,
        incomes: 1,
        configs: 1,
        monthlyStrategies: 1,
        hasStrategy: true,
      });
      expect(result.safetyBackup).toMatchObject({
        reason: "pre_restore",
        label: "Avant restauration",
        summary: {
          expenses: 2,
          incomes: 1,
          configs: 1,
          monthlyStrategies: 2,
          hasStrategy: true,
        },
      });

      // L'état d'alice est exactement celui de la sauvegarde.
      const expenses = db
        .prepare("SELECT id, label, amount, split_amounts_json FROM tricount_expenses WHERE user_id = 'alice' ORDER BY id")
        .all() as any[];
      expect(expenses.map((row) => row.id)).toEqual(["exp-1", "exp-2"]);
      expect(JSON.parse(expenses[0].split_amounts_json)).toEqual({
        person1: 350,
        person2: 350,
      });
      expect(
        db.prepare("SELECT amount FROM tricount_incomes WHERE id = 'inc-1'").get(),
      ).toEqual({ amount: 2500 });
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM tricount_tombstones WHERE user_id = 'alice'").get(),
      ).toEqual({ count: 0 });
      expect(
        db.prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = 'alice'").get(),
      ).toEqual({ strategy_json: JSON.stringify({ tag: "v1", pockets: [] }) });
      const monthly = db
        .prepare("SELECT month FROM savings_monthly_strategies WHERE user_id = 'alice'")
        .all() as Array<{ month: string }>;
      expect(monthly.map((row) => row.month)).toEqual(["2026-12"]);

      // Les données de bob restent intactes.
      const bobExpenses = db
        .prepare("SELECT id FROM tricount_expenses WHERE user_id = 'bob' ORDER BY id")
        .all() as Array<{ id: string }>;
      expect(bobExpenses.map((row) => row.id)).toEqual(["bob-exp", "bob-extra"]);

      // La sauvegarde de sécurité est listée et restaurable à son tour.
      const after = listBudgetBackups(db, { username: "alice" });
      expect(after.map((item) => item.reason)).toEqual(["pre_restore", "manual"]);
      const backToCurrent = restoreBudgetBackup(db, {
        username: "alice",
        backupId: result.safetyBackup!.id,
      });
      expect(backToCurrent.summary.expenses).toBe(2);
      const secondRevision = (
        db
          .prepare("SELECT revision FROM budget_scope_revisions WHERE scope_id = 'alice'")
          .get() as { revision: string }
      )?.revision;
      expect(secondRevision).toBeTruthy();
      expect(secondRevision).not.toBe(firstRevision);
      expect(
        db
          .prepare("SELECT id FROM tricount_expenses WHERE user_id = 'alice' ORDER BY id")
          .all()
          .map((row: any) => row.id),
      ).toEqual(["exp-1", "exp-3"]);
    } finally {
      db.close();
    }
  });

  it("partage les sauvegardes du foyer entre ses membres et les isole des autres comptes", () => {
    const db = makeDb();
    try {
      addHouseholdMember(db, "foyer-1", "alice", "person1");
      addHouseholdMember(db, "foyer-1", "bob", "person2");
      const scope = "hh_foyer-1";
      insertExpense(db, "share-1", scope, "Loyer foyer", 900);
      insertStrategy(db, scope, "foyer-v1");
      insertExpense(db, "carol-exp", "carol", "Dépense Carol", 50);

      expect(captureBudgetPayload(db, scope).expenses).toHaveLength(1);
      const created = createBudgetBackup(db, {
        username: "alice",
        label: "Budget foyer",
      });

      // Bob voit et restaure la sauvegarde du foyer.
      expect(listBudgetBackups(db, { username: "bob" })).toHaveLength(1);
      db.prepare("UPDATE tricount_expenses SET amount = 1000 WHERE id = 'share-1'").run();
      const restored = restoreBudgetBackup(db, {
        username: "bob",
        backupId: created.id,
      });
      expect(restored.restored.id).toBe(created.id);
      expect(
        db.prepare("SELECT amount FROM tricount_expenses WHERE id = 'share-1'").get(),
      ).toEqual({ amount: 900 });

      // Un compte hors foyer ne voit ni ne restaure ni ne supprime la sauvegarde.
      expect(listBudgetBackups(db, { username: "carol" })).toEqual([]);
      expect(() =>
        restoreBudgetBackup(db, { username: "carol", backupId: created.id }),
      ).toThrowError(BudgetBackupError);
      expect(() =>
        deleteBudgetBackup(db, { username: "carol", backupId: created.id }),
      ).toThrowError(/introuvable/i);

      // La suppression de l'espace foyer supprime ses sauvegardes.
      deleteBudgetScopeData(db, scope);
      expect(deleteBudgetBackupsForScope(db, scope)).toBe(0);
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM budget_backups WHERE scope_id = ?").get(scope),
      ).toEqual({ count: 0 });
      // La sauvegarde et la dépense de Carol restent intactes.
      expect(
        db.prepare("SELECT amount FROM tricount_expenses WHERE id = 'carol-exp'").get(),
      ).toEqual({ amount: 50 });
    } finally {
      db.close();
    }
  });

  it("refuse les sauvegardes vides et les contenus corrompus sans modifier le budget", () => {
    const db = makeDb();
    try {
      expect(() =>
        createBudgetBackup(db, { username: "vide" }),
      ).toThrowError(/Aucune donnée Budget/);

      insertExpense(db, "exp-1", "alice", "Loyer", 700);
      const created = createBudgetBackup(db, { username: "alice" });
      expect(created.label).toBeNull();

      db.prepare("UPDATE tricount_expenses SET amount = 999").run();
      db.prepare("UPDATE budget_backups SET payload_json = ? WHERE id = ?").run(
        JSON.stringify({ version: 1, expenses: "invalide" }),
        created.id,
      );
      expect(() =>
        restoreBudgetBackup(db, { username: "alice", backupId: created.id }),
      ).toThrowError(/invalide/i);
      expect(
        db.prepare("SELECT amount FROM tricount_expenses WHERE id = 'exp-1'").get(),
      ).toEqual({ amount: 999 });
      expect(listBudgetBackups(db, { username: "alice" })).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("restaure une sauvegarde sans stratégie en effaçant la stratégie courante", () => {
    const db = makeDb();
    try {
      insertExpense(db, "exp-1", "alice", "Loyer", 700);
      const created = createBudgetBackup(db, { username: "alice" });
      insertStrategy(db, "alice", "ajoutee-apres");
      insertMonthly(db, "alice", "2026-12", "mensuelle");

      restoreBudgetBackup(db, { username: "alice", backupId: created.id });
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM savings_strategies WHERE user_id = 'alice'").get(),
      ).toEqual({ count: 0 });
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM savings_monthly_strategies WHERE user_id = 'alice'").get(),
      ).toEqual({ count: 0 });
    } finally {
      db.close();
    }
  });

  it("supprime une sauvegarde et purge les sauvegardes personnelles d'un compte", () => {
    const db = makeDb();
    try {
      insertExpense(db, "exp-1", "alice", "Loyer", 700);
      const first = createBudgetBackup(db, { username: "alice" });
      const second = createBudgetBackup(db, { username: "alice", label: "Deuxième" });
      deleteBudgetBackup(db, { username: "alice", backupId: first.id });
      expect(listBudgetBackups(db, { username: "alice" }).map((item) => item.id)).toEqual([
        second.id,
      ]);

      addHouseholdMember(db, "foyer-2", "alice", "person1");
      addHouseholdMember(db, "foyer-2", "bob", "person2");
      insertExpense(db, "share-1", "hh_foyer-2", "Loyer foyer", 900);
      const shared = createBudgetBackup(db, { username: "alice", label: "Foyer" });

      purgeBudgetBackupUserRows(db, "alice");
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM budget_backups WHERE scope_id = 'alice'").get(),
      ).toEqual({ count: 0 });
      const sharedRow = db
        .prepare("SELECT created_by FROM budget_backups WHERE id = ?")
        .get(shared.id) as { created_by: string };
      expect(sharedRow.created_by).toBe("Compte supprimé");
      expect(listBudgetBackups(db, { username: "bob" })).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("crée une sauvegarde automatique par espace non vide avant une migration", () => {
    const db = makeDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-backup-migration-"));
    try {
      insertExpense(db, "exp-solo", "alice", "Loyer solo", 700);
      insertStrategy(db, "alice", "solo");
      addHouseholdMember(db, "foyer-mig", "bob", "person1");
      insertExpense(db, "exp-hh", "hh_foyer-mig", "Loyer foyer", 900);
      insertIncome(db, "inc-hh", "hh_foyer-mig", "Salaire foyer", 3000);

      const sourceDir = path.join(process.cwd(), "server", "db", "migrations");
      for (const file of fs
        .readdirSync(sourceDir)
        .filter((name) => name.endsWith(".cjs"))) {
        fs.copyFileSync(path.join(sourceDir, file), path.join(dir, file));
      }
      fs.writeFileSync(
        path.join(dir, "011_test_migration.cjs"),
        "module.exports = { version: 11, name: 'test_migration', up(db) { db.exec('CREATE TABLE test_migration_11 (id TEXT)'); } };\n",
      );

      const result = runMigrations(db, { migrationsDir: dir });
      expect(result.appliedVersions).toEqual([11]);

      const rows = db
        .prepare(
          `SELECT scope_id, household_id, label, reason, created_by, summary_json
             FROM budget_backups ORDER BY scope_id`,
        )
        .all() as any[];
      expect(rows).toHaveLength(2);
      const soloRow = rows.find((row) => row.scope_id === "alice");
      expect(soloRow).toMatchObject({
        household_id: null,
        label: "Avant migration v10 → v11",
        reason: "pre_migration",
        created_by: "alice",
      });
      expect(JSON.parse(soloRow.summary_json)).toMatchObject({
        expenses: 1,
        hasStrategy: true,
      });
      const householdRow = rows.find((row) => row.scope_id === "hh_foyer-mig");
      expect(householdRow).toMatchObject({
        household_id: "foyer-mig",
        label: "Avant migration v10 → v11",
        reason: "pre_migration",
        created_by: "alice",
      });
      expect(JSON.parse(householdRow.summary_json)).toMatchObject({
        expenses: 1,
        incomes: 1,
      });
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("crée la sauvegarde Budget avant migration sur une base v8 sans table budget_backups", () => {
    const db = makeDb();
    const dir = makeMigrationDirWithExtra();
    try {
      // Simule une base v8 : pas de table budget_backups ni de migrations 9+.
      db.exec("DROP TABLE budget_backups; DROP TABLE budget_scope_revisions;");
      db.prepare("DELETE FROM schema_migrations WHERE version >= 9").run();
      insertExpense(db, "exp-v8", "alice", "Loyer v8", 700);

      const result = runMigrations(db, { migrationsDir: dir });
      expect(result.appliedVersions).toEqual([9, 10, 11]);
      const row = db
        .prepare(
          `SELECT scope_id AS scopeId, household_id AS householdId,
                  label, reason, created_by AS createdBy
             FROM budget_backups WHERE scope_id = 'alice'`,
        )
        .get();
      expect(row).toEqual({
        scopeId: "alice",
        householdId: null,
        label: "Avant migration v8 → v11",
        reason: "pre_migration",
        createdBy: "alice",
      });
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("classe un compte solo nommé hh_* comme solo lors de la migration", () => {
    const db = makeDb();
    const dir = makeMigrationDirWithExtra();
    try {
      insertExpense(db, "exp-hh-user", "hh_alice", "Loyer solo", 400);
      const result = runMigrations(db, { migrationsDir: dir });
      expect(result.appliedVersions).toEqual([11]);
      const row = db
        .prepare(
          `SELECT scope_id AS scopeId, household_id AS householdId,
                  created_by AS createdBy
             FROM budget_backups WHERE scope_id = 'hh_alice'`,
        )
        .get();
      expect(row).toEqual({
        scopeId: "hh_alice",
        householdId: null,
        createdBy: "hh_alice",
      });
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("préserve les données d'un autre espace en cas de collision d'identifiant", () => {
    const db = makeDb();
    try {
      insertExpense(db, "collision-id", "alice", "Dépense Alice", 100);
      const created = createBudgetBackup(db, { username: "alice" });
      db.prepare("DELETE FROM tricount_expenses WHERE id = 'collision-id'").run();
      insertExpense(db, "collision-id", "bob", "Dépense Bob", 200);

      restoreBudgetBackup(db, { username: "alice", backupId: created.id });
      // Bob garde son identifiant et son montant.
      expect(
        db.prepare("SELECT user_id, amount, label FROM tricount_expenses WHERE id = 'collision-id'").get(),
      ).toEqual({ user_id: "bob", amount: 200, label: "Dépense Bob" });
      // Alice récupère sa dépense avec un nouvel identifiant.
      const aliceRows = db
        .prepare("SELECT id, amount, label FROM tricount_expenses WHERE user_id = 'alice'")
        .all() as Array<{ id: string; amount: number; label: string }>;
      expect(aliceRows).toHaveLength(1);
      expect(aliceRows[0].id).not.toBe("collision-id");
      expect(aliceRows[0].amount).toBe(100);
      expect(aliceRows[0].label).toBe("Dépense Alice");
    } finally {
      db.close();
    }
  });
});
