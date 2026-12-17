// Tests étape 5 : migration 005 versionnée et idempotente sur une base
// existante, sauvegarde automatique avant migration, et contrôles d'accès.
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { getAppliedMigrations } from "../server/db/migrator.js";
import {
  SharingError,
  replaceAccountShares,
} from "../server/services/sharingService.js";
import {
  TricountError,
  emptyGroupDetail,
} from "../server/services/tricountService.js";
import { createFirstAdminAsync } from "../server/services/accountService.js";
import { deleteUserData } from "../server/services/userDataService.js";

const require = createRequire(import.meta.url);

const makeTempDir = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), "mage-step5-"));

const NEW_TABLES = [
  "account_shares",
  "tricount_groups",
  "tricount_group_members",
  "tricount_group_invitations",
  "tricount_group_expenses",
  "tricount_group_incomes",
  "tricount_legacy_migrations",
];

describe("étape 5 — migration 005 et sauvegarde automatique", () => {
  it("migre une base existante en version 4 sans perte de données et sauvegarde avant", () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "existing.db");
    const db = new Database(dbPath);
    try {
      // Base complète, puis retour simulé à l'état « version 4 » : les tables
      // de l'étape 2-4 n'existent pas encore et la version 5 n'est pas appliquée.
      initializeMageSchema(db);
      for (const table of NEW_TABLES) {
        db.exec(`DROP TABLE IF EXISTS ${table}`);
      }
      db.prepare("DELETE FROM schema_migrations WHERE version = 5").run();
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

      // Passage en version 5 via le schéma applicatif standard.
      initializeMageSchema(db);

      const versions = getAppliedMigrations(db).map((row) => row.version);
      expect(versions).toEqual([1, 2, 3, 4, 5]);
      const tables = (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((row) => row.name);
      for (const table of NEW_TABLES) {
        expect(tables).toContain(table);
      }
      const account = db
        .prepare("SELECT name, balance FROM accounts WHERE id = 'acc-1'")
        .get() as { name: string; balance: number };
      expect(account).toEqual({ name: "Compte Historique", balance: 1234.56 });
      expect(
        db.prepare("SELECT role FROM user_credentials WHERE username = 'ancien'").get(),
      ).toEqual({ role: "admin" });

      // Sauvegarde automatique créée avant l'application de la migration.
      const backupDir = path.join(tmpDir, "backups");
      expect(fs.existsSync(backupDir)).toBe(true);
      const backups = fs
        .readdirSync(backupDir)
        .filter((name) => name.startsWith("mage-pre-migration-v4-to-v5-"));
      expect(backups.length).toBe(1);
      // La sauvegarde contient bien la version 4, avant migration.
      const backupDb = new Database(path.join(backupDir, backups[0]), {
        readonly: true,
      });
      try {
        expect(getAppliedMigrations(backupDb).map((row) => row.version)).toEqual([
          1, 2, 3, 4,
        ]);
        expect(
          backupDb
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_shares'",
            )
            .get(),
        ).toBeUndefined();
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

  it("reste idempotente si la migration 005 est rejouée", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const migration = require("../server/db/migrations/005_sharing_tricount_groups.cjs");
      expect(() => migration.up(db)).not.toThrow();
      expect(() => migration.up(db)).not.toThrow();
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'account_shares'",
          )
          .get(),
      ).toEqual({ count: 1 });
    } finally {
      db.close();
    }
  });
});

describe("étape 5 — erreurs d'accès discrètes (404)", () => {
  it("ne révèle pas l'existence d'un compte ou d'un groupe étranger", () => {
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
      try {
        emptyGroupDetail(db, "groupe-inconnu", "intrus");
      } catch (error) {
        expect(error).toBeInstanceOf(TricountError);
        expect((error as TricountError).status).toBe(404);
      }
    } finally {
      db.close();
    }
  });
});
