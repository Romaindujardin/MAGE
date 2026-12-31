// Contrat CLI de scripts/check-backup-freshness.js : sauvegarde récente
// acceptée, sauvegarde absente/vide/trop ancienne refusée.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  createMageDatabase,
  makeTempDir,
  runCli,
  setAgeDays,
} from "./helpers";

const SCRIPT = "scripts/check-backup-freshness.js";

describe("CLI check-backup-freshness", () => {
  it("accepte la sauvegarde récente créée par backup-database", () => {
    const dir = makeTempDir("freshness-ok");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(dbPath);
    const backup = runCli("scripts/backup-database.js", [], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
    });
    expect(backup.status).toBe(0);

    const result = runCli(SCRIPT, [], { BACKUP_DIR: backupDir });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Sauvegarde récente");
    expect(result.stdout).toContain("mage-backup-");
  });

  it("refuse une sauvegarde trop ancienne selon l'argument ou l'environnement", () => {
    const dir = makeTempDir("freshness-old");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const oldBackup = path.join(backupDir, "mage-backup-ancienne.db");
    fs.writeFileSync(oldBackup, "contenu");
    setAgeDays(oldBackup, 2);

    const byDefault = runCli(SCRIPT, [], { BACKUP_DIR: backupDir });
    expect(byDefault.status).toBe(1);
    expect(byDefault.stderr).toContain("Sauvegarde trop ancienne");

    const byArg = runCli(SCRIPT, ["--max-age-hours", "72"], {
      BACKUP_DIR: backupDir,
    });
    expect(byArg.status).toBe(0);

    const byEnv = runCli(SCRIPT, [], {
      BACKUP_DIR: backupDir,
      BACKUP_MAX_AGE_HOURS: "72",
    });
    expect(byEnv.status).toBe(0);

    const argOverEnv = runCli(SCRIPT, ["--max-age-hours", "24"], {
      BACKUP_DIR: backupDir,
      BACKUP_MAX_AGE_HOURS: "72",
    });
    expect(argOverEnv.status).toBe(1);
    expect(argOverEnv.stderr).toContain("Sauvegarde trop ancienne");
  });

  it("échoue sans sauvegarde ou sans dossier de sauvegardes", () => {
    const dir = makeTempDir("freshness-empty");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    // Les fichiers hors mage-backup-*.db ne comptent pas.
    fs.writeFileSync(path.join(backupDir, "mage-before-restore-2026-12-31.db"), "x");
    fs.writeFileSync(path.join(backupDir, "autre.db"), "x");

    const empty = runCli(SCRIPT, [], { BACKUP_DIR: backupDir });
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("Aucune sauvegarde trouvée");

    const missing = runCli(SCRIPT, [], {
      BACKUP_DIR: path.join(dir, "absent"),
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("introuvable");
  });

  it("refuse une sauvegarde vide et retombe sur 24 h si l'âge est invalide", () => {
    const dir = makeTempDir("freshness-empty-file");
    const backupDir = path.join(dir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const emptyBackup = path.join(backupDir, "mage-backup-vide.db");
    fs.writeFileSync(emptyBackup, "");
    const older = path.join(backupDir, "mage-backup-complete.db");
    fs.writeFileSync(older, "contenu");
    setAgeDays(older, 1);

    const result = runCli(SCRIPT, [], { BACKUP_DIR: backupDir });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Dernière sauvegarde vide");

    setAgeDays(emptyBackup, 2);
    const invalidAge = runCli(SCRIPT, ["--max-age-hours", "beaucoup"], {
      BACKUP_DIR: backupDir,
    });
    expect(invalidAge.status).toBe(1);
    expect(invalidAge.stderr).toContain("Sauvegarde trop ancienne");
  });
});
