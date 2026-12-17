// Contrat CLI de scripts/prune-backups.js : options --days, --dry-run,
// variables d'environnement, filtrage des fichiers et suppression des
// fichiers annexes -wal/-shm.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  makeTempDir,
  runCli,
  setAgeDays,
} from "./helpers";

const SCRIPT = "scripts/prune-backups.js";

const seedFile = (dir: string, name: string, ageDays: number): string => {
  const filepath = path.join(dir, name);
  fs.writeFileSync(filepath, name);
  setAgeDays(filepath, ageDays);
  return filepath;
};

describe("CLI prune-backups", () => {
  it("réussit sans effet quand le dossier de sauvegardes est absent", () => {
    const dir = makeTempDir("prune-missing");
    const result = runCli(SCRIPT, [], {
      BACKUP_DIR: path.join(dir, "backups-absents"),
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Rétention 30 jour(s)");
    expect(result.stdout).toContain("0 sauvegarde(s) supprimée(s), 0 conservée(s)");
  });

  it("applique la rétention par défaut de 30 jours et ignore les autres fichiers", () => {
    const dir = makeTempDir("prune-default");
    const oldBackup = seedFile(dir, "mage-backup-vieille.db", 40);
    const oldRestore = seedFile(dir, "mage-before-restore-vieille.db", 40);
    const recent = seedFile(dir, "mage-backup-recente.db", 10);
    const unrelated = seedFile(dir, "notes.db", 400);
    const uppercase = seedFile(dir, "MAGE-backup-maj.db", 400);
    const oldWal = `${oldBackup}-wal`;
    const oldShm = `${oldBackup}-shm`;
    const recentWal = `${recent}-wal`;
    fs.writeFileSync(oldWal, "wal");
    fs.writeFileSync(oldShm, "shm");
    fs.writeFileSync(recentWal, "wal");
    fs.mkdirSync(path.join(dir, "mage-backup-dossier.db"));
    fs.utimesSync(
      path.join(dir, "mage-backup-dossier.db"),
      new Date(Date.now() - 100 * 86400000),
      new Date(Date.now() - 100 * 86400000),
    );

    const result = runCli(SCRIPT, [], { BACKUP_DIR: dir });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Rétention 30 jour(s)");
    expect(result.stdout).toContain("2 sauvegarde(s) supprimée(s)");
    expect(result.stdout).toContain("1 conservée(s)");
    expect(fs.existsSync(oldBackup)).toBe(false);
    expect(fs.existsSync(oldRestore)).toBe(false);
    expect(fs.existsSync(oldWal)).toBe(false);
    expect(fs.existsSync(oldShm)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(recentWal)).toBe(true);
    expect(fs.existsSync(unrelated)).toBe(true);
    expect(fs.existsSync(uppercase)).toBe(true);
    expect(fs.statSync(path.join(dir, "mage-backup-dossier.db")).isDirectory()).toBe(
      true,
    );

    const second = runCli(SCRIPT, [], { BACKUP_DIR: dir });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("0 sauvegarde(s) supprimée(s)");
  });

  it("respecte --days et --dry-run sans supprimer de fichiers", () => {
    const dir = makeTempDir("prune-dry-run");
    const oldFile = seedFile(dir, "mage-backup-10j.db", 10);
    const recentFile = seedFile(dir, "mage-backup-3j.db", 3);

    const result = runCli(SCRIPT, ["--days", "7", "--dry-run"], {
      BACKUP_DIR: dir,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Rétention 7 jour(s)");
    expect(result.stdout).toContain("1 sauvegarde(s) à supprimer");
    expect(result.stdout).toContain(path.basename(oldFile));
    expect(fs.existsSync(oldFile)).toBe(true);
    expect(fs.existsSync(recentFile)).toBe(true);
  });

  it("supprime réellement avec --days et accepte --days 0", () => {
    const dir = makeTempDir("prune-days");
    const oldFile = seedFile(dir, "mage-backup-10j.db", 10);
    const recentFile = seedFile(dir, "mage-backup-3j.db", 3);

    const result = runCli(SCRIPT, ["--days", "7"], { BACKUP_DIR: dir });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Rétention 7 jour(s)");
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(recentFile)).toBe(true);

    const recentOld = seedFile(dir, "mage-backup-recente.db", 1);
    const zero = runCli(SCRIPT, ["--days", "0"], { BACKUP_DIR: dir });
    expect(zero.status).toBe(0);
    expect(zero.stdout).toContain("Rétention 0 jour(s)");
    expect(fs.existsSync(recentFile)).toBe(false);
    expect(fs.existsSync(recentOld)).toBe(false);
  });

  it("utilise BACKUP_RETENTION_DAYS mais laisse --days prioritaire", () => {
    const dir = makeTempDir("prune-env");
    const age10 = seedFile(dir, "mage-backup-10j.db", 10);
    const age4 = seedFile(dir, "mage-backup-4j.db", 4);

    const envResult = runCli(SCRIPT, [], {
      BACKUP_DIR: dir,
      BACKUP_RETENTION_DAYS: "7",
    });
    expect(envResult.status).toBe(0);
    expect(envResult.stdout).toContain("Rétention 7 jour(s)");
    expect(fs.existsSync(age10)).toBe(false);
    expect(fs.existsSync(age4)).toBe(true);

    const age12 = seedFile(dir, "mage-backup-12j.db", 12);
    const flagResult = runCli(SCRIPT, ["--days", "30"], {
      BACKUP_DIR: dir,
      BACKUP_RETENTION_DAYS: "7",
    });
    expect(flagResult.status).toBe(0);
    expect(flagResult.stdout).toContain("Rétention 30 jour(s)");
    expect(flagResult.stdout).toContain("0 sauvegarde(s) supprimée(s)");
    expect(fs.existsSync(age12)).toBe(true);
  });

  it("retombe sur 30 jours pour une valeur --days invalide ou négative", () => {
    const dir = makeTempDir("prune-invalid");
    const oldFile = seedFile(dir, "mage-backup-40j.db", 40);
    const recent = seedFile(dir, "mage-backup-10j.db", 10);

    const negative = runCli(SCRIPT, ["--days", "-5"], { BACKUP_DIR: dir });
    expect(negative.status).toBe(0);
    expect(negative.stdout).toContain("Rétention 30 jour(s)");
    expect(fs.existsSync(oldFile)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);

    const oldText = seedFile(dir, "mage-before-restore-texte.db", 50);
    const text = runCli(SCRIPT, ["--days", "abc"], { BACKUP_DIR: dir });
    expect(text.status).toBe(0);
    expect(text.stdout).toContain("Rétention 30 jour(s)");
    expect(fs.existsSync(oldText)).toBe(false);
  });
});
