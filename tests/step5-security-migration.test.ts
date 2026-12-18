// Tests étape 5 : migration 005 versionnée et idempotente sur une base
// existante, migration 006 de suppression des groupes Tricount, sauvegarde
// automatique avant migration, et contrôles d'accès.
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { getAppliedMigrations, runMigrations } from "../server/db/migrator.js";
import {
  SharingError,
  replaceAccountShares,
} from "../server/services/sharingService.js";
import { createFirstAdminAsync } from "../server/services/accountService.js";
import { deleteUserData } from "../server/services/userDataService.js";
import { TEST_SERVER, ensureTestSession } from "./shims";

const require = createRequire(import.meta.url);

const makeTempDir = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), "mage-step5-"));

const DROPPED_TRICOUNT_TABLES = [
  "tricount_groups",
  "tricount_group_members",
  "tricount_group_invitations",
  "tricount_group_expenses",
  "tricount_group_incomes",
  "tricount_legacy_migrations",
];

const tableExists = (db: Database.Database, table: string) =>
  Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(table),
  );

describe("étape 5 — migrations et sauvegarde automatique", () => {
  it("migre une base existante en version 4 sans perte de données et sauvegarde avant", () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "existing.db");
    const db = new Database(dbPath);
    try {
      // Base complète, puis retour simulé à l'état « version 4 » : les tables
      // des migrations 5 et 6 ne sont pas encore appliquées.
      initializeMageSchema(db);
      for (const table of [
        "account_shares",
        ...DROPPED_TRICOUNT_TABLES,
        "budget_household_members",
        "budget_household_invitations",
        "budget_households",
      ]) {
        db.exec(`DROP TABLE IF EXISTS ${table}`);
      }
      db.prepare("DELETE FROM schema_migrations WHERE version >= 5").run();
      expect(getAppliedMigrations(db).map((row) => row.version)).toEqual([
        1, 2, 3, 4,
      ]);
      fs.rmSync(path.join(tmpDir, "backups"), { recursive: true, force: true });

      // Données existantes d'une base en version 4.
      db.prepare(
        `INSERT INTO user_credentials
           (username, password_hash, salt, session_version, created_at, updated_at,
            display_name, role, status)
         VALUES ('ancien', 'hash', 'salt', 1, '2026-01-01', '2026-01-01',
                 'Ancien', 'admin', 'active')`,
      ).run();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO accounts (id, user_id, provider, name, type, currency, balance, is_manual, is_archived, created_at, updated_at)
         VALUES ('acc-1', 'ancien', 'manual', 'Compte Historique', 'CHECKING', 'EUR', 1234.56, 1, 0, ?, ?)`,
      ).run(now, now);

      // Passage en version 6 via le schéma applicatif standard.
      initializeMageSchema(db);

      const versions = getAppliedMigrations(db).map((row) => row.version);
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(tableExists(db, "account_shares")).toBe(true);
      for (const table of DROPPED_TRICOUNT_TABLES) {
        expect(tableExists(db, table), table).toBe(false);
      }
      const account = db
        .prepare("SELECT name, balance FROM accounts WHERE id = 'acc-1'")
        .get() as { name: string; balance: number };
      expect(account).toEqual({ name: "Compte Historique", balance: 1234.56 });
      expect(
        db.prepare("SELECT role FROM user_credentials WHERE username = 'ancien'").get(),
      ).toEqual({ role: "admin" });

      // Sauvegarde automatique créée avant l'application des migrations.
      const backupDir = path.join(tmpDir, "backups");
      expect(fs.existsSync(backupDir)).toBe(true);
      const backups = fs
        .readdirSync(backupDir)
        .filter((name) => name.startsWith("mage-pre-migration-v4-to-v10-"));
      expect(backups.length).toBe(1);
      // La sauvegarde contient bien la version 4, avant migration.
      const backupDb = new Database(path.join(backupDir, backups[0]), {
        readonly: true,
      });
      try {
        expect(getAppliedMigrations(backupDb).map((row) => row.version)).toEqual([
          1, 2, 3, 4,
        ]);
        expect(tableExists(backupDb, "account_shares")).toBe(false);
      } finally {
        backupDb.close();
      }

      // Relancer ne crée aucune nouvelle sauvegarde (aucune migration en attente).
      initializeMageSchema(db);
      expect(
        fs
          .readdirSync(backupDir)
          .filter((name) => name.startsWith("mage-pre-migration-")).length,
      ).toBe(1);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supprime les tables et données Tricount multi-membres avec la migration 006", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const migration5 = require("../server/db/migrations/005_sharing_tricount_groups.cjs");
      const migration6 = require("../server/db/migrations/006_drop_tricount_groups.cjs");
      // Simule une base en version 5 contenant des groupes et invitations.
      db.prepare("DELETE FROM schema_migrations WHERE version >= 6").run();
      migration5.up(db);
      const now = "2026-12-01T10:00:00.000Z";
      db.prepare(
        "INSERT INTO tricount_groups (id, name, created_by, created_at, updated_at) VALUES ('g1', 'Voyage', 'alice', ?, ?)",
      ).run(now, now);
      db.prepare(
        "INSERT INTO tricount_group_members (group_id, username, role, status, created_at, joined_at) VALUES ('g1', 'alice', 'owner', 'active', ?, ?)",
      ).run(now, now);
      db.prepare(
        "INSERT INTO tricount_group_invitations (id, group_id, username, invited_by, status, created_at) VALUES ('i1', 'g1', 'bob', 'alice', 'pending', ?)",
      ).run(now);
      db.prepare(
        `INSERT INTO tricount_legacy_migrations
           (id, requester, partner, group_name, status, created_at, responded_at, group_id)
         VALUES ('m1', 'alice', 'bob', 'Foyer', 'accepted', ?, ?, 'g1')`,
      ).run(now, now);
      for (const table of DROPPED_TRICOUNT_TABLES) {
        expect(tableExists(db, table), table).toBe(true);
      }
      // Le partage de comptes ne doit pas être touché.
      db.prepare(
        `INSERT INTO accounts (id, user_id, provider, name, type, currency, balance, is_manual, is_archived, created_at, updated_at)
         VALUES ('acc-share', 'alice', 'manual', 'Livret', 'SAVINGS', 'EUR', 500, 1, 0, ?, ?)`,
      ).run(now, now);
      db.prepare(
        "INSERT INTO account_shares (account_id, member_username, permission, created_at, created_by) VALUES ('acc-share', 'bob', 'read', ?, 'alice')",
      ).run(now);

      const result = runMigrations(db);
      expect(result.appliedVersions).toEqual([6, 7, 8, 9, 10]);
      for (const table of DROPPED_TRICOUNT_TABLES) {
        expect(tableExists(db, table), table).toBe(false);
      }
      expect(
        db.prepare("SELECT member_username FROM account_shares WHERE account_id = 'acc-share'").get(),
      ).toEqual({ member_username: "bob" });
      // Rejouer la migration 6 reste sans effet.
      expect(() => migration6.up(db)).not.toThrow();
      expect(tableExists(db, "tricount_groups")).toBe(false);
    } finally {
      db.close();
    }
  });

  it("purge aussi les sauvegardes pré-migration lors de la suppression d'un profil", async () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "mage.db");
    const backupDir = path.join(tmpDir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const db = new Database(dbPath);
    try {
      initializeMageSchema(db);
      await createFirstAdminAsync(db, {
        username: "ancien",
        password: "MotDePasse-123!",
      });
      const backupName = "mage-pre-migration-v4-to-v5-20260101-000000.db";
      const backupPath = path.join(backupDir, backupName);
      await db.backup(backupPath);

      const before = new Database(backupPath, { readonly: true });
      try {
        expect(
          before
            .prepare("SELECT COUNT(*) AS count FROM user_credentials WHERE username = ?")
            .get("ancien"),
        ).toEqual({ count: 1 });
      } finally {
        before.close();
      }

      const result = deleteUserData(db, "ancien", { backupDir });
      expect(result.backups.scanned).toBe(1);
      expect(result.backups.scrubbed).toContain(backupName);

      const after = new Database(backupPath, { readonly: true });
      try {
        expect(
          after
            .prepare("SELECT COUNT(*) AS count FROM user_credentials WHERE username = ?")
            .get("ancien"),
        ).toEqual({ count: 0 });
      } finally {
        after.close();
      }
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("purge les groupes Tricount des sauvegardes antérieures à la migration 006", async () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "mage.db");
    const backupDir = path.join(tmpDir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const db = new Database(dbPath);
    try {
      initializeMageSchema(db);
      await createFirstAdminAsync(db, {
        username: "ancien",
        password: "MotDePasse-123!",
      });
      // Recrée l'état v5 (groupes Tricount présents) pour fabriquer une
      // sauvegarde antérieure à la migration 006.
      db.prepare("DELETE FROM schema_migrations WHERE version >= 6").run();
      require("../server/db/migrations/005_sharing_tricount_groups.cjs").up(db);
      const now = "2026-01-01T00:00:00.000Z";
      db.prepare(
        "INSERT INTO tricount_groups (id, name, created_by, created_at, updated_at) VALUES ('g-old', 'Ancien groupe', 'ancien', ?, ?)",
      ).run(now, now);
      db.prepare(
        "INSERT INTO tricount_group_members (group_id, username, role, status, created_at, joined_at) VALUES ('g-old', 'ancien', 'owner', 'active', ?, ?)",
      ).run(now, now);
      const backupName = "mage-pre-migration-v5-to-v6-20260101-000000.db";
      const backupPath = path.join(backupDir, backupName);
      await db.backup(backupPath);
      // La base live passe en v6 : les tables n'existent plus que dans la copie.
      runMigrations(db);

      const result = deleteUserData(db, "ancien", { backupDir });
      expect(result.backups.scrubbed).toContain(backupName);
      const after = new Database(backupPath, { readonly: true });
      try {
        expect(
          after
            .prepare("SELECT COUNT(*) AS count FROM tricount_groups WHERE created_by = ?")
            .get("ancien"),
        ).toEqual({ count: 0 });
        expect(
          after
            .prepare("SELECT COUNT(*) AS count FROM tricount_group_members WHERE username = ?")
            .get("ancien"),
        ).toEqual({ count: 0 });
      } finally {
        after.close();
      }
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("reste idempotente si les migrations 005 et 006 sont rejouées", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const migration5 = require("../server/db/migrations/005_sharing_tricount_groups.cjs");
      const migration6 = require("../server/db/migrations/006_drop_tricount_groups.cjs");
      expect(() => migration5.up(db)).not.toThrow();
      expect(() => migration5.up(db)).not.toThrow();
      expect(tableExists(db, "account_shares")).toBe(true);
      expect(() => migration6.up(db)).not.toThrow();
      expect(() => migration6.up(db)).not.toThrow();
      for (const table of DROPPED_TRICOUNT_TABLES) {
        expect(tableExists(db, table), table).toBe(false);
      }
      expect(tableExists(db, "account_shares")).toBe(true);
    } finally {
      db.close();
    }
  });
});

describe("étape 5 — erreurs d'accès discrètes (404)", () => {
  it("ne monte plus l'API Tricount multi-membres", async () => {
    const cookie = await ensureTestSession("Romain");
    const response = await fetch(`${TEST_SERVER.baseUrl}/api/mage/tricount/groups`, {
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(404);
  });

  it("ne révèle pas l'existence d'un compte étranger", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      expect(() =>
        replaceAccountShares(db, {
          accountId: "compte-inconnu",
          ownerId: "intrus",
          members: [],
        }),
      ).toThrowError(SharingError);
      try {
        replaceAccountShares(db, {
          accountId: "compte-inconnu",
          ownerId: "intrus",
          members: [],
        });
      } catch (error) {
        expect((error as SharingError).status).toBe(404);
      }
    } finally {
      db.close();
    }
  });
});
