// Migration 004 : reprise d'une base existante sans perte d'accès.
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { createRequire } from "node:module";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { getAppliedMigrations } from "../server/db/migrator.js";

const require = createRequire(import.meta.url);

describe("migration 004 — comptes, rôles et jetons", () => {
  it("ajoute les colonnes et promeut le plus ancien compte admin sur une base existante", () => {
    const db = new Database(":memory:");
    try {
      // Ancien schéma minimal, avant l'étape 1.
      db.exec(`
        CREATE TABLE user_credentials (
          username        TEXT PRIMARY KEY,
          password_hash   TEXT NOT NULL,
          salt            TEXT NOT NULL,
          session_version INTEGER NOT NULL DEFAULT 1,
          created_at      TEXT NOT NULL,
          updated_at      TEXT NOT NULL
        );
      `);
      const insert = db.prepare(
        `INSERT INTO user_credentials
           (username, password_hash, salt, session_version, created_at, updated_at)
         VALUES (?, 'hash', 'salt', 1, ?, ?)`,
      );
      insert.run("ancien", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
      insert.run("recent", "2026-06-01T00:00:00.000Z", "2026-06-01T00:00:00.000Z");

      initializeMageSchema(db);

      const columns = db
        .prepare("PRAGMA table_info(user_credentials)")
        .all()
        .map((column: { name: string }) => column.name);
      for (const name of [
        "display_name",
        "role",
        "status",
        "created_by",
        "activated_at",
        "disabled_at",
      ]) {
        expect(columns).toContain(name);
      }

      const rows = db
        .prepare(
          "SELECT username, display_name, role, status FROM user_credentials ORDER BY username",
        )
        .all() as Array<{
        username: string;
        display_name: string;
        role: string;
        status: string;
      }>;
      expect(rows).toEqual([
        { username: "ancien", display_name: "ancien", role: "admin", status: "active" },
        { username: "recent", display_name: "recent", role: "member", status: "active" },
      ]);
      expect(
        db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_tokens'",
          )
          .get(),
      ).toBeTruthy();
      const versions = getAppliedMigrations(db).map((row) => row.version);
      expect(versions).toContain(4);
    } finally {
      db.close();
    }
  });

  it("reste idempotente si la migration est rejouée sur une base déjà migrée", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const migration = require("../server/db/migrations/004_accounts_setup.cjs");
      expect(() => migration.up(db)).not.toThrow();
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM user_credentials").get(),
      ).toEqual({ count: 0 });
    } finally {
      db.close();
    }
  });
});
