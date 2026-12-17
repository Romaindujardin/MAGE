// Contrat CLI de restore-database.js : restauration depuis un fichier ou la
// sauvegarde la plus récente, validation préalable, sauvegarde de sécurité et
// garde-fous -wal/-shm.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  createMageDatabase,
  fileMode,
  makeTempDir,
  readMarker,
  runCli,
  setAgeDays,
} from "./helpers";

const SCRIPT = "restore-database.js";

describe("CLI restore-database", () => {
  it("restaure une sauvegarde explicite et sauvegarde la base actuelle", () => {
    const dir = makeTempDir("restore-db");
    const backupDir = path.join(dir, "backups");
    const target = path.join(dir, "mage.db");
    const backupPath = path.join(backupDir, "mage-backup-a.db");
    createMageDatabase(backupPath, { marker: "restauree" });
    createMageDatabase(target, { marker: "actuelle" });
    const backupBytes = fs.readFileSync(backupPath);

    const result = runCli(SCRIPT, [backupPath], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Restauration terminée");
    expect(result.stdout).toContain("Base actuelle sauvegardée");
    expect(readMarker(target)).toBe("restauree");
    expect(fileMode(target)).toBe(0o600);
    expect(fs.readFileSync(backupPath).equals(backupBytes)).toBe(true);

    const safety = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith("mage-before-restore-"));
    expect(safety).toHaveLength(1);
    expect(fileMode(path.join(backupDir, safety[0]))).toBe(0o600);
    expect(readMarker(path.join(backupDir, safety[0]))).toBe("actuelle");
    expect(fs.readdirSync(dir).some((name) => name.includes(".restore-"))).toBe(
      false,
    );
  });

  it("choisit automatiquement la sauvegarde la plus récente du dossier", () => {
    const dir = makeTempDir("restore-auto");
    const backupDir = path.join(dir, "backups");
    const target = path.join(dir, "mage.db");
    createMageDatabase(target, { marker: "actuelle" });
    const older = path.join(backupDir, "mage-backup-ancienne.db");
    const newer = path.join(backupDir, "mage-backup-recente.db");
    createMageDatabase(older, { marker: "ancienne" });
    createMageDatabase(newer, { marker: "recente" });
    setAgeDays(older, 5);
    setAgeDays(newer, 1);

    const result = runCli(SCRIPT, [], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Sauvegarde sélectionnée");
    expect(result.stdout).toContain("mage-backup-recente.db");
    expect(readMarker(target)).toBe("recente");
  });

  it("restaure vers une base absente sans créer de sauvegarde de sécurité", () => {
    const dir = makeTempDir("restore-new");
    const backupDir = path.join(dir, "backups");
    const backupPath = path.join(backupDir, "mage-backup-a.db");
    const target = path.join(dir, "nouvelle.db");
    createMageDatabase(backupPath, { marker: "nouvelle" });

    const result = runCli(SCRIPT, [backupPath], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("Base actuelle sauvegardée");
    expect(readMarker(target)).toBe("nouvelle");
    expect(fileMode(target)).toBe(0o600);
    expect(
      fs.readdirSync(backupDir).filter((n) => n.startsWith("mage-before-restore-")),
    ).toHaveLength(0);
  });

  it("refuse un dossier vide, une sauvegarde absente ou invalide sans toucher la base", () => {
    const dir = makeTempDir("restore-refus");
    const backupDir = path.join(dir, "backups");
    const target = path.join(dir, "mage.db");
    createMageDatabase(target, { marker: "intacte" });
    fs.mkdirSync(backupDir, { recursive: true });

    const noBackup = runCli(SCRIPT, [], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(noBackup.status).toBe(1);
    expect(noBackup.stderr).toContain("Aucune sauvegarde trouvée");

    const absent = runCli(SCRIPT, [path.join(backupDir, "absente.db")], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(absent.status).toBe(1);
    expect(absent.stderr).toContain("Fichier introuvable");

    const notSqlite = path.join(backupDir, "mage-backup-texte.db");
    fs.writeFileSync(notSqlite, "pas une base sqlite");
    const corrupt = runCli(SCRIPT, [notSqlite], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(corrupt.status).not.toBe(0);
    expect(readMarker(target)).toBe("intacte");

    const wrongSchema = path.join(backupDir, "mage-backup-autre.db");
    const fsBackup = path.join(dir, "fs.db");
    const db = new Database(fsBackup);
    try {
      db.exec("CREATE TABLE autre (id INTEGER PRIMARY KEY)");
    } finally {
      db.close();
    }
    fs.copyFileSync(fsBackup, wrongSchema);
    const wrong = runCli(SCRIPT, [wrongSchema], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain("ne ressemble pas à une base MAGE");
    expect(readMarker(target)).toBe("intacte");
  });

  it("refuse les annexes -wal/-shm sans --force puis restaure avec --force", () => {
    const dir = makeTempDir("restore-wal");
    const backupDir = path.join(dir, "backups");
    const target = path.join(dir, "mage.db");
    const backupPath = path.join(backupDir, "mage-backup-a.db");
    createMageDatabase(backupPath, { marker: "restauree-force" });
    createMageDatabase(target, { marker: "avant" });
    const wal = `${target}-wal`;
    const shm = `${target}-shm`;
    fs.writeFileSync(wal, "wal");
    fs.writeFileSync(shm, "shm");

    const refused = runCli(SCRIPT, [backupPath], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("fichiers -wal/-shm");
    expect(readMarker(target)).toBe("avant");

    const forced = runCli(SCRIPT, [backupPath, "--force"], {
      DATABASE_PATH: target,
      BACKUP_DIR: backupDir,
    });
    expect(forced.status).toBe(0);
    expect(readMarker(target)).toBe("restauree-force");
    expect(fs.existsSync(wal)).toBe(false);
    expect(fs.existsSync(shm)).toBe(false);
  });
});
