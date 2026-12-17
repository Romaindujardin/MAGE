// Tests du migrateur de schéma versionné : application, idempotence, index
// réels, détection de checksum modifié, versions dupliquées ou non séquentielles.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  getAppliedMigrations,
  listMigrations,
  runMigrations,
} from "../server/db/migrator.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
    };
    for (const [file, expected] of Object.entries(expectedChecksums)) {
      const checksum = crypto
        .createHash("sha256")
        .update(fs.readFileSync(path.join(dir, file)))
        .digest("hex");
      expect(checksum, file).toBe(expected);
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
