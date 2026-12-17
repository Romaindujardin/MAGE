import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import {
  createEncryptedBackup,
  restoreEncryptedBackup,
  verifyEncryptedBackup,
} from "../scripts/lib/backupArchive.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const KEY = "phrase-secrete-de-sauvegarde-pour-test";

const createMageLikeDatabase = (filepath: string, marker: string) => {
  const db = new Database(filepath);
  try {
    db.exec(`
      CREATE TABLE user_settings (
        user_id TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE user_credentials (
        username TEXT PRIMARY KEY,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        session_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const now = new Date().toISOString();
    db.prepare(
      "INSERT INTO user_settings (user_id, settings_json, updated_at) VALUES (?, ?, ?)",
    ).run("Alice", JSON.stringify({ marker }), now);
    db.prepare(
      "INSERT INTO user_credentials (username, password_hash, salt, session_version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run("Alice", "hash-factice", "sel-factice", 3, now, now);
  } finally {
    db.close();
  }
};

const readSettings = (filepath: string) => {
  const db = new Database(filepath, { readonly: true, fileMustExist: true });
  try {
    const row = db
      .prepare("SELECT settings_json FROM user_settings WHERE user_id = ?")
      .get("Alice") as { settings_json: string } | undefined;
    return row ? JSON.parse(row.settings_json) : null;
  } finally {
    db.close();
  }
};

describe("archive de sauvegarde chiffrée", () => {
  it("crée, vérifie et restaure une archive, et rejette altération ou mauvaise clé", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-release-test-"));
    const sourceDb = path.join(tempDir, "source.db");
    const archivePath = path.join(tempDir, "release.magebak");
    const targetDb = path.join(tempDir, "target.db");
    const backupDir = path.join(tempDir, "backups");

    try {
      createMageLikeDatabase(sourceDb, "version-1");
      createMageLikeDatabase(targetDb, "ancienne-version");

      await expect(
        createEncryptedBackup({
          dbPath: sourceDb,
          outputPath: path.join(tempDir, "sans-cle.magebak"),
          env: {},
        }),
      ).rejects.toThrow(/MAGE_BACKUP_KEY/);

      const created = await createEncryptedBackup({
        dbPath: sourceDb,
        outputPath: archivePath,
        key: KEY,
        appVersion: "test-1.0.0",
        createdAt: "2026-01-01T00:00:00.000Z",
      });
      expect(created.manifest.database.filename).toBe("source.db");
      expect(created.manifest.database.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(fs.statSync(archivePath).mode & 0o777).toBe(0o600);

      const archiveBytes = fs.readFileSync(archivePath);
      expect(archiveBytes.includes(Buffer.from(KEY))).toBe(false);

      const verified = verifyEncryptedBackup({ archivePath, key: KEY });
      expect(verified.integrityCheck).toBe("ok");
      expect(verified.manifest.appVersion).toBe("test-1.0.0");
      expect(verified.manifest.createdAt).toBe("2026-01-01T00:00:00.000Z");
      expect(verified.manifest.database.filename).toBe("source.db");

      const wrongKeyArchive = Buffer.from(archiveBytes);
      expect(() =>
        verifyEncryptedBackup({ buffer: wrongKeyArchive, key: "mauvaise-cle" }),
      ).toThrow(/clé incorrecte|altérée/i);

      const tampered = Buffer.from(archiveBytes);
      tampered[tampered.length - 1] ^= 0x01;
      expect(() =>
        verifyEncryptedBackup({ buffer: tampered, key: KEY }),
      ).toThrow(/clé incorrecte|altérée/i);

      const tamperedManifest = Buffer.from(archiveBytes);
      tamperedManifest[20] ^= 0x01;
      expect(() =>
        verifyEncryptedBackup({ buffer: tamperedManifest, key: KEY }),
      ).toThrow();

      const restored = await restoreEncryptedBackup({
        archivePath,
        dbPath: targetDb,
        backupDir,
        key: KEY,
      });
      expect(restored.dbPath).toBe(targetDb);
      expect(restored.safetyBackup).toBeTruthy();
      expect(fs.existsSync(restored.safetyBackup!)).toBe(true);
      expect(fs.statSync(targetDb).mode & 0o777).toBe(0o600);
      expect(readSettings(targetDb)).toEqual({ marker: "version-1" });
      expect(readSettings(restored.safetyBackup!)).toEqual({
        marker: "ancienne-version",
      });

      fs.writeFileSync(`${targetDb}-wal`, "verrou factice");
      await expect(
        restoreEncryptedBackup({
          archivePath,
          dbPath: targetDb,
          backupDir,
          key: KEY,
        }),
      ).rejects.toThrow(/-wal\/-shm/);
      fs.rmSync(`${targetDb}-wal`, { force: true });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("expose les commandes CLI create et verify", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-release-cli-"));
    const sourceDb = path.join(tempDir, "source.db");
    const archivePath = path.join(tempDir, "cli.magebak");
    const env = {
      ...process.env,
      DATABASE_PATH: sourceDb,
      BACKUP_DIR: path.join(tempDir, "backups"),
      MAGE_BACKUP_KEY: KEY,
      MAGE_BACKUP_KEY_FILE: "",
    };
    try {
      createMageLikeDatabase(sourceDb, "cli-version");
      execFileSync(
        process.execPath,
        [
          path.join(REPO_ROOT, "scripts", "release-archive.js"),
          "create",
          "--output",
          archivePath,
        ],
        { cwd: REPO_ROOT, env, stdio: "pipe" },
      );
      expect(fs.existsSync(archivePath)).toBe(true);
      const verified = execFileSync(
        process.execPath,
        [
          path.join(REPO_ROOT, "scripts", "release-archive.js"),
          "verify",
          archivePath,
        ],
        { cwd: REPO_ROOT, env, encoding: "utf8" },
      );
      expect(verified).toContain("Archive valide");
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
