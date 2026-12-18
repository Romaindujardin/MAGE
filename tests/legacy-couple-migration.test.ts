// Tests de la migration 008 : reprise de l'ancien couple implicite
// Romain/Sophie dans un foyer explicite, avec fusion des données sans
// suppression des espaces solo.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { getAppliedMigrations, runMigrations } from "../server/db/migrator.js";

const require = createRequire(import.meta.url);
const migration8 = require("../server/db/migrations/008_legacy_couple_household.cjs");

const NOW = "2026-12-18T15:00:00.000Z";

const createBusinessTables = (db: Database.Database) => {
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

const insertAccount = (
  db: Database.Database,
  username: string,
  { status = "active", role = "member", displayName = username } = {},
) => {
  db.prepare(
    `INSERT INTO user_credentials
       (username, password_hash, salt, session_version, created_at, updated_at,
        display_name, role, status)
     VALUES (?, 'hash', 'salt', 1, ?, ?, ?, ?, ?)`,
  ).run(username, NOW, NOW, displayName, role, status);
};

const insertExpense = (
  db: Database.Database,
  id: string,
  userId: string,
  label: string,
  amount: number,
  month = "2026-12",
) => {
  db.prepare(
    `INSERT INTO tricount_expenses
       (id, user_id, month, date, label, amount, payer_person_id, pocket_id,
        pocket_name, split_method, nature, source, notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'person1', 'pocket-1', 'Loisirs', '50_50',
             'expense', 'manual', NULL, ?)`,
  ).run(id, userId, month, `${month}-05`, label, amount, 1766000000000);
};

const insertIncome = (
  db: Database.Database,
  id: string,
  userId: string,
  label: string,
  amount: number,
  month = "2026-12",
) => {
  db.prepare(
    `INSERT INTO tricount_incomes
       (id, user_id, month, date, label, amount, beneficiary_person_id, source,
        notes, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'person1', 'manual', NULL, ?)`,
  ).run(id, userId, month, `${month}-01`, label, amount, 1766000000000);
};

const insertConfig = (
  db: Database.Database,
  userId: string,
  month: string,
  { p1 = 773, p2 = 1850, memberIncomes = null as string | null } = {},
) => {
  db.prepare(
    `INSERT INTO tricount_configs
       (id, month, user_id, p1_income, p2_income, is_strategy_applied,
        applied_strategy_date, target_savings_rate, notes, member_incomes_json)
     VALUES (?, ?, ?, ?, ?, 0, NULL, 10, NULL, ?)`,
  ).run(`${userId}_${month}`, month, userId, p1, p2, memberIncomes);
};

const legacyStrategy = (label = "Ancienne stratégie") =>
  JSON.stringify({
    household: {
      enabled: true,
      person1: { id: "person1", name: "Romain", color: "#3b82f6" },
      person2: { id: "person2", name: "Sophie", color: "#10b981" },
      splitMode: "proportional",
    },
    incomes: [
      { id: "inc-1", name: "Chômage", amount: 773, personId: "person1" },
      { id: "inc-2", name: "Salaire", amount: 1850, personId: "person2" },
    ],
    pockets: [{ id: "pocket-1", name: label, person1Amount: 150, person2Amount: 150 }],
    horizonYears: 20,
  });

const insertStrategy = (
  db: Database.Database,
  userId: string,
  strategyJson: string,
  updatedAt = NOW,
) => {
  db.prepare(
    "INSERT OR REPLACE INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
  ).run(userId, strategyJson, updatedAt);
};

const insertMonthly = (
  db: Database.Database,
  userId: string,
  month: string,
  strategyJson: string,
) => {
  db.prepare(
    `INSERT INTO savings_monthly_strategies (id, user_id, month, strategy_json, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(`${userId}_${month}`, userId, month, strategyJson, NOW);
};

const setupLegacyAccounts = (db: Database.Database) => {
  insertAccount(db, "Romain", { role: "admin" });
  insertAccount(db, "Sophie");
};

const replayMigration8 = (db: Database.Database) => {
  db.prepare(
    "DELETE FROM schema_migrations WHERE namespace = 'mage' AND version = 8",
  ).run();
  return runMigrations(db);
};

const scopeStats = (db: Database.Database, scope: string) => ({
  expenses: db
    .prepare("SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = ?")
    .get(scope),
  incomes: db
    .prepare("SELECT COUNT(*) AS count FROM tricount_incomes WHERE user_id = ?")
    .get(scope),
  configs: db
    .prepare("SELECT COUNT(*) AS count FROM tricount_configs WHERE user_id = ?")
    .get(scope),
  monthly: db
    .prepare(
      "SELECT COUNT(*) AS count FROM savings_monthly_strategies WHERE user_id = ?",
    )
    .get(scope),
});

describe("migration 008 — ancien couple implicite Romain/Sophie", () => {
  it("crée le foyer Couple, regroupe les données et conserve les espaces solo", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      createBusinessTables(db);
      setupLegacyAccounts(db);

      insertStrategy(db, "Romain", legacyStrategy("Stratégie Romain"));
      insertStrategy(db, "Sophie", legacyStrategy("Stratégie Sophie"));
      insertMonthly(db, "Romain", "2026-09", legacyStrategy("Sep"));
      insertMonthly(db, "Sophie", "2026-09", legacyStrategy("Sep"));
      insertMonthly(db, "Sophie", "2026-10", legacyStrategy("Oct"));
      insertExpense(db, "exp-r1", "Romain", "Loyer", 700);
      insertExpense(db, "exp-r2", "Romain", "Courses", 120);
      insertExpense(db, "exp-s1", "Sophie", "Pharmacie", 35);
      insertIncome(db, "inc-r1", "Romain", "Chômage", 773, "2026-11");
      insertIncome(db, "inc-s1", "Sophie", "Salaire", 1850, "2026-11");
      insertConfig(db, "Romain", "2026-11");
      insertConfig(db, "Sophie", "2026-11");
      insertConfig(db, "Romain", "2026-12", {
        memberIncomes: JSON.stringify({ person1: 773, person2: 1850 }),
      });
      insertConfig(db, "Sophie", "2026-12");

      const result = replayMigration8(db);
      expect(result.appliedVersions).toEqual([8]);

      const households = db
        .prepare("SELECT id, name, mode, created_by FROM budget_households")
        .all() as Array<{
        id: string;
        name: string;
        mode: string;
        created_by: string;
      }>;
      expect(households).toHaveLength(1);
      expect(households[0]).toMatchObject({
        name: "Foyer de Romain",
        mode: "couple",
        created_by: "Romain",
      });
      const householdId = households[0].id;
      const scope = `hh_${householdId}`;

      const members = db
        .prepare(
          "SELECT username, role, slot_id FROM budget_household_members WHERE household_id = ? ORDER BY slot_id",
        )
        .all(householdId);
      expect(members).toEqual([
        { username: "Romain", role: "owner", slot_id: "person1" },
        { username: "Sophie", role: "member", slot_id: "person2" },
      ]);

      // Données du foyer regroupées : 3 dépenses, 2 revenus, 2 configs, 2 mois.
      expect(scopeStats(db, scope)).toEqual({
        expenses: { count: 3 },
        incomes: { count: 2 },
        configs: { count: 2 },
        monthly: { count: 2 },
      });

      // Aucune donnée solo supprimée ni modifiée.
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = 'Romain'",
          )
          .get(),
      ).toEqual({ count: 2 });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = 'Sophie'",
          )
          .get(),
      ).toEqual({ count: 1 });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_incomes WHERE user_id = 'Sophie'",
          )
          .get(),
      ).toEqual({ count: 1 });

      // Les configs du foyer sont uniques par mois et conservent les revenus
      // par membre quand ils existent.
      const configs = db
        .prepare(
          "SELECT month, member_incomes_json FROM tricount_configs WHERE user_id = ? ORDER BY month",
        )
        .all(scope) as Array<{ month: string; member_incomes_json: string | null }>;
      expect(configs.map((row) => row.month)).toEqual(["2026-11", "2026-12"]);
      expect(configs[1].member_incomes_json).toBe(
        JSON.stringify({ person1: 773, person2: 1850 }),
      );

      // La stratégie du foyer est au format Couple Romain + Sophie.
      const strategyRow = db
        .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
        .get(scope) as { strategy_json: string };
      const strategy = JSON.parse(strategyRow.strategy_json);
      expect(strategy.household).toMatchObject({
        enabled: true,
        mode: "couple",
        householdId,
        splitMode: "proportional",
      });
      expect(strategy.household.members.map((m: any) => m.name)).toEqual([
        "Romain",
        "Sophie",
      ]);
      expect(strategy.household.person1).toMatchObject({
        id: "person1",
        name: "Romain",
        displayName: "Romain",
        color: "#3b82f6",
      });
      expect(strategy.household.person2).toMatchObject({
        id: "person2",
        name: "Sophie",
        displayName: "Sophie",
        color: "#10b981",
      });
      expect(strategy.incomes).toHaveLength(2);
      expect(strategy.pockets).toHaveLength(1);

      // Les stratégies solo restent intactes.
      expect(
        db
          .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = 'Romain'")
          .get(),
      ).toEqual({ strategy_json: legacyStrategy("Stratégie Romain") });

      // Rejouer la migration ne duplique rien.
      const before = {
        ...scopeStats(db, scope),
        households: db.prepare("SELECT COUNT(*) AS count FROM budget_households").get(),
        members: db
          .prepare("SELECT COUNT(*) AS count FROM budget_household_members")
          .get(),
        updatedAt: (
          db
            .prepare("SELECT updated_at FROM savings_strategies WHERE user_id = ?")
            .get(scope) as { updated_at: string }
        ).updated_at,
      };
      migration8.up(db);
      const after = {
        ...scopeStats(db, scope),
        households: db.prepare("SELECT COUNT(*) AS count FROM budget_households").get(),
        members: db
          .prepare("SELECT COUNT(*) AS count FROM budget_household_members")
          .get(),
        updatedAt: (
          db
            .prepare("SELECT updated_at FROM savings_strategies WHERE user_id = ?")
            .get(scope) as { updated_at: string }
        ).updated_at,
      };
      expect(after).toEqual(before);
    } finally {
      db.close();
    }
  });

  it("complète le foyer existant de Romain et fusionne les données de Sophie", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      createBusinessTables(db);
      setupLegacyAccounts(db);

      // État actuel simulé : Romain a créé un foyer Couple, Sophie est invitée
      // et le foyer contient déjà une copie des données de Romain.
      const householdId = "357ff56f-9d08-48af-9302-9c6710349c24";
      const scope = `hh_${householdId}`;
      db.prepare(
        `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
         VALUES (?, 'Foyer de Romain', 'couple', 'Romain', ?, ?)`,
      ).run(householdId, NOW, NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES (?, 'Romain', 'owner', 'person1', ?)`,
      ).run(householdId, NOW);
      db.prepare(
        `INSERT INTO budget_household_invitations
           (id, household_id, username, invited_by, status, created_at, responded_at)
         VALUES ('inv-1', ?, 'Sophie', 'Romain', 'pending', ?, NULL)`,
      ).run(householdId, NOW);

      const soloNormalized = JSON.stringify({
        household: {
          enabled: false,
          mode: "solo",
          members: [
            {
              id: "person1",
              name: "Romain",
              displayName: "Romain",
              color: "#3b82f6",
            },
          ],
          person1: {
            id: "person1",
            name: "Romain",
            displayName: "Romain",
            color: "#3b82f6",
          },
          person2: {
            id: "person2",
            name: "Personne 2",
            displayName: "Personne 2",
            color: "#3b82f6",
          },
          splitMode: "proportional",
        },
        incomes: [
          { id: "inc-1", name: "Chômage", amount: 773, personId: "person1" },
          { id: "inc-2", name: "Salaire", amount: 1850, personId: "person2" },
        ],
        pockets: [{ id: "pocket-1", name: "Loisirs", person1Amount: 150, person2Amount: 150 }],
        horizonYears: 20,
      });
      insertStrategy(db, "Romain", soloNormalized);
      insertStrategy(db, scope, soloNormalized);
      insertStrategy(db, "Sophie", legacyStrategy("Stratégie Sophie"));

      insertExpense(db, "exp-r1", "Romain", "Loyer", 700);
      insertExpense(db, "exp-r2", "Romain", "Courses", 120);
      insertExpense(db, "exp-h1", scope, "Loyer", 700);
      insertExpense(db, "exp-h2", scope, "Courses", 120);
      // Les identifiants diffèrent entre le solo et la copie du foyer, mais
      // les signatures sont identiques : aucune duplication ne doit survenir.
      insertExpense(db, "exp-s1", "Sophie", "Pharmacie", 35);
      insertExpense(db, "exp-s2", "Sophie", "Essence", 60);
      insertIncome(db, "inc-r1", "Romain", "Chômage", 773, "2026-11");
      insertIncome(db, "inc-h1", scope, "Chômage", 773, "2026-11");
      insertIncome(db, "inc-s1", "Sophie", "Salaire", 1850, "2026-11");
      insertConfig(db, "Romain", "2026-11");
      insertConfig(db, scope, "2026-11");
      insertConfig(db, "Sophie", "2026-11");

      const result = replayMigration8(db);
      expect(result.appliedVersions).toEqual([8]);

      expect(
        db.prepare("SELECT COUNT(*) AS count FROM budget_households").get(),
      ).toEqual({ count: 1 });
      expect(
        db
          .prepare(
            "SELECT username, role, slot_id FROM budget_household_members WHERE household_id = ? ORDER BY slot_id",
          )
          .all(householdId),
      ).toEqual([
        { username: "Romain", role: "owner", slot_id: "person1" },
        { username: "Sophie", role: "member", slot_id: "person2" },
      ]);
      expect(
        db
          .prepare(
            "SELECT status, responded_at FROM budget_household_invitations WHERE id = 'inv-1'",
          )
          .get(),
      ).toEqual({ status: "accepted", responded_at: expect.any(String) });

      // Le foyer contient les 2 dépenses de Romain + les 2 de Sophie, sans
      // doublon, et les revenus des deux comptes.
      expect(scopeStats(db, scope)).toEqual({
        expenses: { count: 4 },
        incomes: { count: 2 },
        configs: { count: 1 },
        monthly: { count: 0 },
      });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = 'Sophie'",
          )
          .get(),
      ).toEqual({ count: 2 });

      // La stratégie du foyer redevient Couple Romain + Sophie ; les stratégies
      // solo ne sont pas modifiées.
      const scopeStrategy = JSON.parse(
        (
          db
            .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
            .get(scope) as { strategy_json: string }
        ).strategy_json,
      );
      expect(scopeStrategy.household).toMatchObject({
        enabled: true,
        mode: "couple",
        householdId,
      });
      expect(scopeStrategy.household.person1.name).toBe("Romain");
      expect(scopeStrategy.household.person2).toMatchObject({
        name: "Sophie",
        color: "#10b981",
      });
      expect(scopeStrategy.incomes.map((i: any) => i.personId)).toEqual([
        "person1",
        "person2",
      ]);
      expect(
        db
          .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = 'Romain'")
          .get(),
      ).toEqual({ strategy_json: soloNormalized });
      expect(
        db
          .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = 'Sophie'")
          .get(),
      ).toEqual({ strategy_json: legacyStrategy("Stratégie Sophie") });

      // Rejouer la migration reste sans effet.
      migration8.up(db);
      expect(scopeStats(db, scope)).toEqual({
        expenses: { count: 4 },
        incomes: { count: 2 },
        configs: { count: 1 },
        monthly: { count: 0 },
      });
    } finally {
      db.close();
    }
  });

  it("regroupe les deux comptes si le foyer existe déjà sans espace de données", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      createBusinessTables(db);
      setupLegacyAccounts(db);
      const householdId = "foyer-vide";
      const scope = `hh_${householdId}`;
      db.prepare(
        `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
         VALUES (?, 'Foyer de Romain', 'couple', 'Romain', ?, ?)`,
      ).run(householdId, NOW, NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES (?, 'Romain', 'owner', 'person1', ?)`,
      ).run(householdId, NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES (?, 'Sophie', 'member', 'person2', ?)`,
      ).run(householdId, NOW);

      insertStrategy(db, "Romain", legacyStrategy("Stratégie Romain"));
      insertStrategy(db, "Sophie", legacyStrategy("Stratégie Sophie"));
      insertExpense(db, "exp-r1", "Romain", "Loyer", 700);
      insertExpense(db, "exp-r2", "Romain", "Courses", 120);
      // Dépense identique dans les deux comptes : les deux lignes doivent être
      // conservées dans la fusion (pas de dédoublonnage abusif).
      insertExpense(db, "exp-s1", "Sophie", "Loyer", 700);
      insertExpense(db, "exp-s2", "Sophie", "Pharmacie", 35);
      insertIncome(db, "inc-r1", "Romain", "Chômage", 773, "2026-11");
      insertIncome(db, "inc-s1", "Sophie", "Salaire", 1850, "2026-11");

      replayMigration8(db);
      expect(scopeStats(db, scope)).toMatchObject({
        expenses: { count: 4 },
        incomes: { count: 2 },
      });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = ? AND label = 'Loyer'",
          )
          .get(scope),
      ).toEqual({ count: 2 });
      const strategy = JSON.parse(
        (
          db
            .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
            .get(scope) as { strategy_json: string }
        ).strategy_json,
      );
      expect(strategy.household.person2.name).toBe("Sophie");

      migration8.up(db);
      expect(scopeStats(db, scope).expenses).toEqual({ count: 4 });
    } finally {
      db.close();
    }
  });

  it("complète un foyer créé par Sophie seule et rétablit Romain comme hôte", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      createBusinessTables(db);
      setupLegacyAccounts(db);
      const householdId = "foyer-sophie";
      const scope = `hh_${householdId}`;
      db.prepare(
        `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
         VALUES (?, 'Foyer de Sophie', 'couple', 'Sophie', ?, ?)`,
      ).run(householdId, NOW, NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES (?, 'Sophie', 'owner', 'person1', ?)`,
      ).run(householdId, NOW);
      db.prepare(
        `INSERT INTO budget_household_invitations
           (id, household_id, username, invited_by, status, created_at, responded_at)
         VALUES ('inv-r', ?, 'Romain', 'Sophie', 'pending', ?, NULL)`,
      ).run(householdId, NOW);

      insertStrategy(db, "Sophie", legacyStrategy("Stratégie Sophie"));
      insertStrategy(db, scope, legacyStrategy("Stratégie Sophie"));
      insertExpense(db, "exp-s1", "Sophie", "Pharmacie", 35);
      insertExpense(db, "exp-h1", scope, "Pharmacie", 35);
      insertExpense(db, "exp-r1", "Romain", "Loyer", 700);

      replayMigration8(db);
      expect(
        db
          .prepare("SELECT name, created_by FROM budget_households WHERE id = ?")
          .get(householdId),
      ).toEqual({ name: "Foyer de Sophie", created_by: "Romain" });
      expect(
        db
          .prepare(
            "SELECT username, role, slot_id FROM budget_household_members WHERE household_id = ? ORDER BY slot_id",
          )
          .all(householdId),
      ).toEqual([
        { username: "Romain", role: "owner", slot_id: "person1" },
        { username: "Sophie", role: "member", slot_id: "person2" },
      ]);
      expect(
        db
          .prepare(
            "SELECT status, responded_at IS NOT NULL AS responded FROM budget_household_invitations WHERE id = 'inv-r'",
          )
          .get(),
      ).toEqual({ status: "accepted", responded: 1 });
      expect(scopeStats(db, scope)).toMatchObject({
        expenses: { count: 2 },
      });
      const strategy = JSON.parse(
        (
          db
            .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
            .get(scope) as { strategy_json: string }
        ).strategy_json,
      );
      expect(strategy.household.mode).toBe("couple");
      expect(strategy.household.person1.name).toBe("Romain");
      expect(strategy.household.person2.name).toBe("Sophie");
    } finally {
      db.close();
    }
  });

  it("ne crée rien sans les deux comptes actifs et ne touche pas aux autres foyers", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      createBusinessTables(db);
      insertAccount(db, "Romain", { role: "admin" });
      insertAccount(db, "Sophie", { status: "disabled" });
      insertExpense(db, "exp-r1", "Romain", "Loyer", 700);
      insertExpense(db, "exp-s1", "Sophie", "Pharmacie", 35);

      replayMigration8(db);
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM budget_households").get(),
      ).toEqual({ count: 0 });
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id = 'Romain'",
          )
          .get(),
      ).toEqual({ count: 1 });

      // Romain déjà membre d'un foyer avec un autre compte : la migration ne
      // force pas l'ajout de Sophie.
      db.prepare("UPDATE user_credentials SET status = 'active' WHERE username = 'Sophie'").run();
      db.prepare(
        `INSERT INTO budget_households (id, name, mode, created_by, created_at, updated_at)
         VALUES ('hh-other', 'Foyer existant', 'family', 'Romain', ?, ?)`,
      ).run(NOW, NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES ('hh-other', 'Romain', 'owner', 'person1', ?)`,
      ).run(NOW);
      db.prepare(
        `INSERT INTO budget_household_members (household_id, username, role, slot_id, joined_at)
         VALUES ('hh-other', 'Alice', 'member', 'person2', ?)`,
      ).run(NOW);
      db.prepare(
        "DELETE FROM schema_migrations WHERE namespace = 'mage' AND version = 8",
      ).run();
      runMigrations(db);

      expect(
        db
          .prepare("SELECT username FROM budget_household_members WHERE household_id = 'hh-other' ORDER BY slot_id")
          .all(),
      ).toEqual([{ username: "Romain" }, { username: "Alice" }]);
      expect(
        db
          .prepare("SELECT COUNT(*) AS count FROM tricount_expenses WHERE user_id LIKE 'hh_%'")
          .get(),
      ).toEqual({ count: 0 });
      expect(
        getAppliedMigrations(db).some((row) => row.version === 8),
      ).toBe(true);
    } finally {
      db.close();
    }
  });
});
