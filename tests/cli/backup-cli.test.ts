// Contrat CLI de scripts/backup-database.js : sauvegarde cohérente, permissions
// privées, intégrité SQLite et application de la rétention.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  createMageDatabase,
  fileMode,
  listBackupDbFiles,
  makeTempDir,
  readMarker,
  runCli,
  setAgeDays,
} from "./helpers";

const SCRIPT = "scripts/backup-database.js";

describe("CLI backup-database", () => {
  it("échoue si la base source n'existe pas", () => {
    const dir = makeTempDir("backup-missing");
    const backupDir = path.join(dir, "backups");
    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: path.join(dir, "absent.db"),
      BACKUP_DIR: backupDir,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Base introuvable");
    expect(fs.existsSync(backupDir)).toBe(false);
  });

  it("crée une sauvegarde unique, privée et intègre avec les données", () => {
    const dir = makeTempDir("backup-ok");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(dbPath, { marker: "sauvegarde-ok", withAccount: true });

    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
      BACKUP_RETENTION_DAYS: "30",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Sauvegarde créée");
    expect(result.stdout).toContain(backupDir);

    expect(fileMode(backupDir)).toBe(0o700);
    const files = listBackupDbFiles(backupDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^mage-backup-.+\.db$/);
    const backupPath = path.join(backupDir, files[0]);
    expect(fileMode(backupPath)).toBe(0o600);
    expect(fs.existsSync(`${backupPath}-wal`)).toBe(false);
    expect(fs.existsSync(`${backupPath}-shm`)).toBe(false);

    expect(readMarker(backupPath)).toBe("sauvegarde-ok");
    const db = new Database(backupPath, { readonly: true });
    try {
      expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
      const count = db.prepare("SELECT COUNT(*) AS n FROM accounts").get() as {
        n: number;
      };
      expect(count.n).toBe(1);
    } finally {
      db.close();
    }
    // La base source reste intacte.
    expect(readMarker(dbPath)).toBe("sauvegarde-ok");
  });

  it("purge les sauvegardes trop anciennes à chaque nouvelle sauvegarde", () => {
    const dir = makeTempDir("backup-retention");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    createMageDatabase(dbPath, { marker: "source" });

    const oldBackup = path.join(backupDir, "mage-backup-2020-01-01.db");
    const oldRestore = path.join(backupDir, "mage-before-restore-2020-01-01.db");
    const recentBackup = path.join(backupDir, "mage-backup-recent.db");
    const unrelated = path.join(backupDir, "autre-fichier.db");
    for (const file of [oldBackup, oldRestore, recentBackup, unrelated]) {
      fs.writeFileSync(file, "x");
    }
    setAgeDays(oldBackup, 45);
    setAgeDays(oldRestore, 60);
    setAgeDays(recentBackup, 5);
    setAgeDays(unrelated, 400);
    fs.writeFileSync(`${oldBackup}-wal`, "wal");
    fs.writeFileSync(`${oldBackup}-shm`, "shm");

    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
      BACKUP_RETENTION_DAYS: "14",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("purgée(s)");
    expect(fs.existsSync(oldBackup)).toBe(false);
    expect(fs.existsSync(`${oldBackup}-wal`)).toBe(false);
    expect(fs.existsSync(`${oldBackup}-shm`)).toBe(false);
    expect(fs.existsSync(oldRestore)).toBe(false);
    expect(fs.existsSync(recentBackup)).toBe(true);
    expect(fs.existsSync(unrelated)).toBe(true);
    expect(listBackupDbFiles(backupDir).some((f) => f.startsWith("mage-backup-2"))).toBe(
      true,
    );
  });

  it("utilise 30 jours par défaut quand la rétention configurée est invalide", () => {
    const dir = makeTempDir("backup-retention-default");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    createMageDatabase(dbPath);
    const oldBackup = path.join(backupDir, "mage-backup-old.db");
    const recentBackup = path.join(backupDir, "mage-backup-recent.db");
    fs.writeFileSync(oldBackup, "x");
    fs.writeFileSync(recentBackup, "x");
    setAgeDays(oldBackup, 35);
    setAgeDays(recentBackup, 20);

    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
      BACKUP_RETENTION_DAYS: "pas-un-nombre",
    });
    expect(result.status).toBe(0);
    expect(fs.existsSync(oldBackup)).toBe(false);
    expect(fs.existsSync(recentBackup)).toBe(true);
  });

  it("passe une rétention de 0 jour sans conserver les anciennes copies", () => {
    const dir = makeTempDir("backup-retention-zero");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    createMageDatabase(dbPath);
    const oldBackup = path.join(backupDir, "mage-backup-ancienne.db");
    fs.writeFileSync(oldBackup, "x");
    setAgeDays(oldBackup, 2);

    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
      BACKUP_RETENTION_DAYS: "0",
    });
    expect(result.status).toBe(0);
    expect(fs.existsSync(oldBackup)).toBe(false);
  });
});
