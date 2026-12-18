// Tests du migrateur de schéma versionné : application, idempotence, index
// réels, détection de checksum modifié, versions dupliquées ou non séquentielles.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  getAppliedMigrations,
  listMigrations,
  runMigrations,
} from "../server/db/migrator.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const makeTempDir = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), "mage-migrations-"));

const writeMigration = (
  dir: string,
  filename: string,
  { version, name = `m${version}`, sql = "SELECT 1;" }: {
    version: number;
    name?: string;
    sql?: string;
  },
) => {
  fs.writeFileSync(
    path.join(dir, filename),
    `module.exports = { version: ${version}, name: ${JSON.stringify(name)}, ` +
      `up(db) { db.exec(${JSON.stringify(sql)}); } };\n`,
  );
};

const indexExists = (db: Database.Database, name: string) =>
  Boolean(
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ? LIMIT 1",
      )
      .get(name),
  );

describe("migrateur de schéma", () => {
  it("applique toutes les migrations sur une base mémoire et reste idempotent", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const migrations = listMigrations();
      expect(migrations.length).toBeGreaterThanOrEqual(3);
      expect(migrations.map((m) => m.version)).toEqual(
        migrations.map((_, index) => index + 1),
      );

      const applied = getAppliedMigrations(db);
      expect(applied).toHaveLength(migrations.length);
      expect(applied.map((row) => row.version)).toEqual(
        migrations.map((m) => m.version),
      );

      const secondRun = runMigrations(db);
      expect(secondRun.applied).toBe(0);
      expect(secondRun.total).toBe(migrations.length);
      expect(secondRun.currentVersion).toBe(migrations.length);

      // Les tables de sécurité et les index de performance sont présents.
      for (const table of [
        "auth_sessions",
        "remember_tokens",
        "user_totp",
        "user_recovery_codes",
        "audit_log",
        "api_tokens",
        "oauth_clients",
        "oauth_authorization_codes",
        "oauth_access_tokens",
        "oidc_identities",
        "schema_migrations",
      ]) {
        expect(
          db
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            )
            .get(table),
          table,
        ).toBeTruthy();
      }
      for (const index of [
        "idx_transactions_user_date",
        "idx_transactions_user_category",
        "idx_holdings_user",
        "idx_snapshots_user_date",
        "idx_sync_runs_user_started",
        "idx_auth_sessions_expires",
        "idx_remember_family_active",
        "idx_oauth_codes_client_expires",
        "idx_ownership_owner",
      ]) {
        expect(indexExists(db, index), index).toBe(true);
      }
      // La migration 006 supprime les tables Tricount multi-membres mais
      // conserve le partage de comptes.
      expect(
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_shares'")
          .get(),
      ).toBeTruthy();
      for (const table of [
        "tricount_groups",
        "tricount_group_members",
        "tricount_group_invitations",
        "tricount_group_expenses",
        "tricount_group_incomes",
        "tricount_legacy_migrations",
      ]) {
        expect(
          db
            .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
            .get(table),
          table,
        ).toBeUndefined();
      }

      // Un second initializeMageSchema ne casse rien et ne réapplique rien.
      expect(() => initializeMageSchema(db)).not.toThrow();
      expect(getAppliedMigrations(db)).toHaveLength(migrations.length);
    } finally {
      db.close();
    }
  });

  it("refuse une migration déjà appliquée dont le fichier a changé", () => {
    const dir = makeTempDir();
    const db = new Database(":memory:");
    try {
      writeMigration(dir, "001_first.cjs", { version: 1, sql: "CREATE TABLE t1 (id TEXT)" });
      const first = runMigrations(db, { migrationsDir: dir });
      expect(first.applied).toBe(1);
      expect(first.total).toBe(1);

      // Le contenu change : le checksum ne correspond plus à celui enregistré.
      fs.appendFileSync(
        path.join(dir, "001_first.cjs"),
        "\n// modification ultérieure interdite\n",
      );
      expect(() => runMigrations(db, { migrationsDir: dir })).toThrow(
        /checksum modifié/i,
      );
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuse les versions dupliquées ou non séquentielles", () => {
    const duplicateDir = makeTempDir();
    const gapDir = makeTempDir();
    try {
      writeMigration(duplicateDir, "001_a.cjs", { version: 1 });
      writeMigration(duplicateDir, "002_b.cjs", { version: 1 });
      expect(() => listMigrations({ migrationsDir: duplicateDir })).toThrow(
        /dupliquée/i,
      );

      writeMigration(gapDir, "001_a.cjs", { version: 1 });
      writeMigration(gapDir, "002_c.cjs", { version: 3 });
      expect(() => listMigrations({ migrationsDir: gapDir })).toThrow(
        /non séquentielles/i,
      );
    } finally {
      fs.rmSync(duplicateDir, { recursive: true, force: true });
      fs.rmSync(gapDir, { recursive: true, force: true });
    }
  });

  it("préserve les checksums des migrations déjà publiées", () => {
    // Une migration appliquée ne doit jamais être modifiée, même dans un
    // commentaire : le checksum porte sur le fichier entier et les bases
    // existantes refuseraient de démarrer.
    const dir = path.join(REPO_ROOT, "server", "db", "migrations");
    const expectedChecksums: Record<string, string> = {
      "001_auth_security.cjs":
        "e1f87f81078d7a974afbb62180e5d2a0ea848897f4e5df9de3635ad973f89ff3",
      "002_query_indexes.cjs":
        "4ede584670b61b0e76f5475de30c3379ed52249125eb28f8d973b260f135ebd2",
      "003_auth_lookup_indexes.cjs":
        "2d23dee732ac94d124b15d0ccd56b0ecc73c57ae5f1413b924ade7139d05f7a0",
      "004_accounts_setup.cjs":
        "d3128f31d8e9070c12866d0c5e0ac6541f751403edc3badf5cfb1de58c6b0679",
      "005_sharing_tricount_groups.cjs":
        "ac59439eda4655efcefe83ad887d6dde7c4a410fa7120c7ef520d46fdc4bbef2",
      "006_drop_tricount_groups.cjs":
        "e711f7e8bdf5645ef138e4df85d2bdeafe5a7197e65636d38a970486a443266a",
      "007_budget_households.cjs":
        "ef0d48084c5ff30e8d06b877e9d2377fa048fcdaa5395efccfbc2ba24727fafd",
      "008_legacy_couple_household.cjs":
        "d4544f9e96791310515c387459582500c6537f6f255e735185d42a3b50a69bb1",
      "009_budget_backups.cjs":
        "fbe4b2175f052a96d07c0202662528a74f9da24ae5d3be2ea23cf3802f5e0477",
      "010_budget_scope_revisions.cjs":
        "9efe9ee5f4f46936fdba86f29a661fde99473415b4b47d7059cd93d99d818fba",
    };
    for (const [file, expected] of Object.entries(expectedChecksums)) {
      const checksum = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(dir, file)))
        .digest("hex");
      expect(checksum, file).toBe(expected);
    }
  });

  it("répare la migration 5 appliquée avec l'ancien checksum de développement", () => {
    const tmpDir = makeTempDir();
    const dbPath = path.join(tmpDir, "legacy.db");
    const db = new Database(dbPath);
    try {
      initializeMageSchema(db);
      const migrations = listMigrations();
      const migration5 = migrations.find((m) => m.version === 5)!;
      const migration6 = migrations.find((m) => m.version === 6)!;
      const migration7 = migrations.find((m) => m.version === 7)!;
      const migration8 = migrations.find((m) => m.version === 8)!;
      const migration9 = migrations.find((m) => m.version === 9)!;
      const migration10 = migrations.find((m) => m.version === 10)!;
      const legacyChecksum =
        "cc13ef77bcf34e9c542c124d6a3aef2c0861e39a21241b39daf239a761fc4889";
      // Simule une base en version 5 migrée avant la publication du fichier
      // 005 : tables recréées, table des revenus absente, ancienne empreinte
      // enregistrée et données métier existantes à préserver.
      db.prepare("DELETE FROM schema_migrations WHERE version >= 6").run();
      require("../server/db/migrations/005_sharing_tricount_groups.cjs").up(db);
      db.prepare(
        `INSERT INTO accounts
           (id, user_id, provider, name, type, currency, balance, is_manual, is_archived, created_at, updated_at)
         VALUES ('acc-keep', 'romain', 'manual', 'Compte conservé', 'CHECKING', 'EUR', 1500, 1, 0, '2026-01-01', '2026-01-01')`,
      ).run();
      db.exec("DROP TABLE tricount_group_incomes");
      db.prepare(
        "UPDATE schema_migrations SET checksum = ? WHERE namespace = 'mage' AND version = 5",
      ).run(legacyChecksum);
      fs.rmSync(path.join(tmpDir, "backups"), { recursive: true, force: true });

      const result = runMigrations(db);
      expect(result.repairedVersions).toEqual([5]);
      expect(result.repaired).toBe(1);
      expect(result.appliedVersions).toEqual([6, 7, 8, 9, 10]);
      expect(result.applied).toBe(5);
      const appliedRows = getAppliedMigrations(db);
      expect(appliedRows.find((item) => item.version === 5)?.checksum).toBe(
        migration5.checksum,
      );
      expect(appliedRows.find((item) => item.version === 6)?.checksum).toBe(
        migration6.checksum,
      );
      expect(appliedRows.find((item) => item.version === 7)?.checksum).toBe(
        migration7.checksum,
      );
      expect(appliedRows.find((item) => item.version === 8)?.checksum).toBe(
        migration8.checksum,
      );
      expect(appliedRows.find((item) => item.version === 9)?.checksum).toBe(
        migration9.checksum,
      );
      expect(appliedRows.find((item) => item.version === 10)?.checksum).toBe(
        migration10.checksum,
      );
      expect(
        db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tricount_group_incomes'",
          )
          .get(),
      ).toBeUndefined();
      expect(
        db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_shares'",
          )
          .get(),
      ).toBeTruthy();
      expect(
        db
          .prepare("SELECT name, balance FROM accounts WHERE id = 'acc-keep'")
          .get(),
      ).toEqual({ name: "Compte conservé", balance: 1500 });

      // La sauvegarde automatique conserve l'état antérieur à la réparation.
      const backupDir = path.join(tmpDir, "backups");
      const backups = fs
        .readdirSync(backupDir)
        .filter((name) => name.startsWith("mage-pre-migration-v5-to-v10-"));
      expect(backups).toHaveLength(1);
      const backupDb = new Database(path.join(backupDir, backups[0]), {
        readonly: true,
      });
      try {
        expect(
          backupDb
            .prepare(
              "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'tricount_group_incomes'",
            )
            .get(),
        ).toBeUndefined();
        expect(
          getAppliedMigrations(backupDb).find((item) => item.version === 5)
            ?.checksum,
        ).toBe(legacyChecksum);
        expect(getAppliedMigrations(backupDb).map((item) => item.version)).toEqual([
          1, 2, 3, 4, 5,
        ]);
      } finally {
        backupDb.close();
      }

      // Un second démarrage ne répare plus rien et ne crée pas de sauvegarde.
      const second = runMigrations(db);
      expect(second.repaired).toBe(0);
      expect(second.applied).toBe(0);
      expect(
        fs
          .readdirSync(backupDir)
          .filter((name) => name.startsWith("mage-pre-migration-")),
      ).toHaveLength(1);

      // Une empreinte inconnue reste refusée.
      db.prepare(
        "UPDATE schema_migrations SET checksum = 'deadbeef' WHERE namespace = 'mage' AND version = 5",
      ).run();
      expect(() => runMigrations(db)).toThrow(/checksum modifié/i);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enregistre le checksum SHA-256 et la date d'application de chaque migration", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const dir = path.join(REPO_ROOT, "server", "db", "migrations");
      const files = fs
        .readdirSync(dir)
        .filter((file) => file.endsWith(".cjs"))
        .sort();
      const rows = getAppliedMigrations(db);
      expect(rows).toHaveLength(files.length);
      for (const row of rows) {
        expect(row.namespace).toBe("mage");
        expect(row.checksum).toMatch(/^[a-f0-9]{64}$/);
        expect(row.applied_at).toBeTruthy();
        expect(Number.isNaN(new Date(row.applied_at).getTime())).toBe(false);
      }
      const checksums = new Set(rows.map((row) => row.checksum));
      expect(checksums.size).toBe(rows.length);
      const expected = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(dir, files[0])))
        .digest("hex");
      expect(rows[0].checksum).toBe(expected);
    } finally {
      db.close();
    }
  });
});
