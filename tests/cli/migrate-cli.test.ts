// Contrat CLI de scripts/migrate-database.js : applique les migrations
// versionnées à une base existante, jamais à une base absente ou invalide.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  createMageDatabase,
  makeTempDir,
  runCli,
} from "./helpers";

const SCRIPT = "scripts/migrate-database.js";

describe("CLI migrate-database", () => {
  it("échoue proprement quand la base est introuvable", () => {
    const dir = makeTempDir("migrate-missing");
    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: path.join(dir, "absente.db"),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Base introuvable");
    expect(fs.existsSync(path.join(dir, "absente.db"))).toBe(false);
  });

  it("applique toutes les migrations en attente puis reste idempotent", () => {
    const dir = makeTempDir("migrate-apply");
    const dbPath = path.join(dir, "mage.db");
    createMageDatabase(dbPath, { marker: "conserve" });
    // On simule une base existante antérieure aux migrations versionnées.
    const db = new Database(dbPath);
    try {
      db.exec("DELETE FROM schema_migrations");
      db.exec("DROP TABLE auth_sessions");
    } finally {
      db.close();
    }

    const first = runCli(SCRIPT, [], { DATABASE_PATH: dbPath });
    expect(first.status).toBe(0);
    expect(first.stdout).toContain("Migrations MAGE : 10 appliquée(s), version 10/10.");
    expect(first.stdout).toContain("auth_security_tables");
    expect(first.stdout).toContain("profile_query_indexes");
    expect(first.stdout).toContain("auth_and_ownership_lookup_indexes");
    expect(first.stdout).toContain("accounts_roles_setup");
    expect(first.stdout).toContain("sharing_and_tricount_groups");
    expect(first.stdout).toContain("drop_tricount_groups");
    expect(first.stdout).toContain("budget_households");
    expect(first.stdout).toContain("legacy_couple_household");
    expect(first.stdout).toContain("budget_backups");
    expect(first.stdout).toContain("budget_scope_revisions");

    const check = new Database(dbPath, { readonly: true });
    try {
      const versions = check
        .prepare("SELECT version, checksum FROM schema_migrations ORDER BY version")
        .all() as Array<{ version: number; checksum: string }>;
      expect(versions.map((row) => row.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(versions.every((row) => /^[a-f0-9]{64}$/.test(row.checksum))).toBe(
        true,
      );
      const tables = check
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row: any) => row.name);
      expect(tables).toContain("auth_sessions");
      expect(tables).toContain("api_tokens");
      expect(tables).toContain("oidc_identities");
      expect(tables).toContain("account_shares");
      expect(tables).toContain("budget_households");
      expect(tables).toContain("budget_backups");
      expect(tables).toContain("budget_scope_revisions");
      expect(tables).not.toContain("tricount_groups");
      const marker = check.prepare("SELECT value FROM test_marker").get() as {
        value: string;
      };
      expect(marker.value).toBe("conserve");
    } finally {
      check.close();
    }

    const second = runCli(SCRIPT, [], { DATABASE_PATH: dbPath });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("Migrations MAGE : 0 appliquée(s), version 10/10.");
    expect(second.stdout).toContain("Schéma déjà à jour");
  });

  it("refuse une base sans schéma de base sans laisser un succès trompeur", () => {
    const dir = makeTempDir("migrate-empty");
    const dbPath = path.join(dir, "vide.db");
    const db = new Database(dbPath);
    try {
      // Base SQLite valide mais sans les tables métier attendues par la migration 2.
      db.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)");
    } finally {
      db.close();
    }
    const result = runCli(SCRIPT, [], { DATABASE_PATH: dbPath });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Migration impossible");
    expect(result.stderr.toLowerCase()).toContain("no such table");
  });

  it("refuse un fichier qui n'est pas une base SQLite", () => {
    const dir = makeTempDir("migrate-corrupt");
    const dbPath = path.join(dir, "corrompue.db");
    fs.writeFileSync(dbPath, "ceci n'est pas une base sqlite");
    const result = runCli(SCRIPT, [], { DATABASE_PATH: dbPath });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Migration impossible");
    expect(fs.readFileSync(dbPath, "utf8")).toBe("ceci n'est pas une base sqlite");
  });

  it("accepte un DATABASE_PATH relatif au répertoire courant", () => {
    const dir = makeTempDir("migrate-relative");
    createMageDatabase(path.join(dir, "rel.db"));
    const result = runCli(
      SCRIPT,
      [],
      { DATABASE_PATH: "rel.db" },
      dir,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("version 10/10");
  });
});
