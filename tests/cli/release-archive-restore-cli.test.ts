// Contrat CLI de scripts/release-archive.js restore : remplacement atomique de
// la base, sauvegarde de sécurité, refus des fichiers -wal/-shm sans --force.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  createMageDatabase,
  fileMode,
  makeTempDir,
  readMarker,
  runCli,
} from "./helpers";

const SCRIPT = "scripts/release-archive.js";
const KEY = "phrase-de-restauration-de-test";

const seed = (dir: string) => {
  const sourceDb = path.join(dir, "source.db");
  const archive = path.join(dir, "release.magebak");
  createMageDatabase(sourceDb, { marker: "version-archivee" });
  const created = runCli(SCRIPT, ["create", "--output", archive], {
    DATABASE_PATH: sourceDb,
    MAGE_BACKUP_KEY: KEY,
  });
  expect(created.status).toBe(0);
  return archive;
};

describe("CLI release-archive — restauration", () => {
  it("restaure la base, crée une sauvegarde de sécurité privée et supprime les annexes", () => {
    const dir = makeTempDir("restore-ok");
    const archive = seed(dir);
    const targetDb = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(targetDb, { marker: "version-actuelle" });

    const result = runCli(SCRIPT, ["restore", archive], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Base restaurée");
    expect(result.stdout).toContain("Sauvegarde de sécurité");
    expect(result.stdout).not.toContain(KEY);

    expect(readMarker(targetDb)).toBe("version-archivee");
    expect(fileMode(targetDb)).toBe(0o600);
    expect(fileMode(backupDir)).toBe(0o700);
    const safety = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith("mage-before-restore-"));
    expect(safety).toHaveLength(1);
    const safetyPath = path.join(backupDir, safety[0]);
    expect(fileMode(safetyPath)).toBe(0o600);
    expect(readMarker(safetyPath)).toBe("version-actuelle");
    expect(
      fs.readdirSync(dir).some((name) => name.includes(".restore-")),
    ).toBe(false);
  });

  it("restaure vers une base absente sans créer de sauvegarde de sécurité", () => {
    const dir = makeTempDir("restore-new");
    const archive = seed(dir);
    const targetDb = path.join(dir, "nouvelle.db");
    const backupDir = path.join(dir, "backups");

    const result = runCli(SCRIPT, ["restore", archive], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("Sauvegarde de sécurité");
    expect(readMarker(targetDb)).toBe("version-archivee");
    expect(fileMode(targetDb)).toBe(0o600);
    const safety = fs
      .readdirSync(backupDir)
      .filter((name) => name.startsWith("mage-before-restore-"));
    expect(safety).toHaveLength(0);
  });

  it("refuse les fichiers -wal/-shm sans --force puis accepte avec --force", () => {
    const dir = makeTempDir("restore-wal");
    const archive = seed(dir);
    const targetDb = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(targetDb, { marker: "avant-force" });
    const walPath = `${targetDb}-wal`;
    const shmPath = `${targetDb}-shm`;
    fs.writeFileSync(walPath, "wal");
    fs.writeFileSync(shmPath, "shm");

    const refused = runCli(SCRIPT, ["restore", archive], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("fichiers -wal/-shm");
    expect(readMarker(targetDb)).toBe("avant-force");

    const forced = runCli(SCRIPT, ["restore", archive, "--force"], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(forced.status).toBe(0);
    expect(readMarker(targetDb)).toBe("version-archivee");
    expect(fs.existsSync(walPath)).toBe(false);
    expect(fs.existsSync(shmPath)).toBe(false);
  });

  it("refuse une clé incorrecte ou une archive altérée sans toucher à la base", () => {
    const dir = makeTempDir("restore-refus");
    const archive = seed(dir);
    const targetDb = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(targetDb, { marker: "intacte" });

    const wrongKey = runCli(SCRIPT, ["restore", archive], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: "mauvaise-cle",
    });
    expect(wrongKey.status).toBe(1);
    expect(wrongKey.stderr).toContain("Impossible de déchiffrer");
    expect(readMarker(targetDb)).toBe("intacte");
    expect(fs.existsSync(backupDir)).toBe(false);

    const altered = path.join(dir, "alteree.magebak");
    const bytes = Buffer.from(fs.readFileSync(archive));
    bytes[bytes.length - 1] ^= 0x01;
    fs.writeFileSync(altered, bytes);
    const corrupted = runCli(SCRIPT, ["restore", altered], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(corrupted.status).toBe(1);
    expect(readMarker(targetDb)).toBe("intacte");
  });

  it("signale une archive manquante", () => {
    const dir = makeTempDir("restore-missing");
    const targetDb = path.join(dir, "mage.db");
    createMageDatabase(targetDb, { marker: "intacte" });
    const result = runCli(SCRIPT, ["restore"], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: path.join(dir, "backups"),
      MAGE_BACKUP_KEY: KEY,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Fichier d'archive manquant");

    const absent = runCli(SCRIPT, ["restore", path.join(dir, "absente.magebak")], {
      DATABASE_PATH: targetDb,
      BACKUP_DIR: path.join(dir, "backups"),
      MAGE_BACKUP_KEY: KEY,
    });
    expect(absent.status).toBe(1);
    expect(readMarker(targetDb)).toBe("intacte");
  });
});
