// Contrat CLI de scripts/release-archive.js (create/verify) : archive chiffrée
// `.magebak`, options --output/--force, clé en variable ou fichier, détection
// de corruption, mauvaise clé et erreurs d'arguments.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  createMageDatabase,
  fileMode,
  makeTempDir,
  runCli,
} from "./helpers";

const SCRIPT = "scripts/release-archive.js";
const KEY = "phrase-secrete-de-test-tres-longue";
const MAGIC = "MAGEBKP1";

describe("CLI release-archive — création et vérification", () => {
  it("crée une archive chiffrée privée par défaut dans BACKUP_DIR puis la vérifie", () => {
    const dir = makeTempDir("archive-create");
    const dbPath = path.join(dir, "mage.db");
    const backupDir = path.join(dir, "backups");
    createMageDatabase(dbPath, { marker: "donnee-sensible-unique" });

    const created = runCli(SCRIPT, ["create"], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: backupDir,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(created.status).toBe(0);
    expect(created.stdout).toContain("Archive chiffrée créée");
    expect(created.stdout).toContain("sha256=");
    expect(created.stdout).not.toContain(KEY);

    const archives = fs.readdirSync(backupDir);
    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatch(/^mage-release-.+\.magebak$/);
    const archivePath = path.join(backupDir, archives[0]);
    expect(fileMode(archivePath)).toBe(0o600);
    const bytes = fs.readFileSync(archivePath);
    expect(bytes.subarray(0, MAGIC.length).toString("ascii")).toBe(MAGIC);
    expect(bytes.toString("utf8")).not.toContain("donnee-sensible-unique");

    const verified = runCli(SCRIPT, ["verify", archivePath], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(verified.status).toBe(0);
    expect(verified.stdout).toContain("Archive valide");
    expect(verified.stdout).toContain("Créée le");
    expect(verified.stdout).toContain("version 1.0.0");
    expect(verified.stdout).toContain("sha256=");
    expect(verified.stdout).not.toContain(KEY);
  });

  it("accepte --output, --output= et refuse d'écraser sans --force", () => {
    const dir = makeTempDir("archive-output");
    const dbPath = path.join(dir, "mage.db");
    createMageDatabase(dbPath, { marker: "v1" });
    const archivePath = path.join(dir, "exports", "release.magebak");

    const created = runCli(SCRIPT, ["create", `--output=${archivePath}`], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: path.join(dir, "backups"),
      MAGE_BACKUP_KEY: KEY,
    });
    expect(created.status).toBe(0);
    expect(fs.existsSync(archivePath)).toBe(true);
    const firstBytes = fs.readFileSync(archivePath);

    const duplicate = runCli(SCRIPT, ["create", "--output", archivePath], {
      DATABASE_PATH: dbPath,
      BACKUP_DIR: path.join(dir, "backups"),
      MAGE_BACKUP_KEY: KEY,
    });
    expect(duplicate.status).toBe(1);
    expect(duplicate.stderr).toContain("existe déjà");
    expect(duplicate.stderr).toContain("--force");
    expect(fs.readFileSync(archivePath).equals(firstBytes)).toBe(true);

    const forced = runCli(
      SCRIPT,
      ["create", "--output", archivePath, "--force"],
      {
        DATABASE_PATH: dbPath,
        BACKUP_DIR: path.join(dir, "backups"),
        MAGE_BACKUP_KEY: KEY,
      },
    );
    expect(forced.status).toBe(0);
    expect(fs.readFileSync(archivePath).equals(firstBytes)).toBe(false);
    const verified = runCli(SCRIPT, ["verify", archivePath], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(verified.status).toBe(0);
  });

  it("refuse une mauvaise clé, une archive altérée ou tronquée", () => {
    const dir = makeTempDir("archive-tamper");
    const dbPath = path.join(dir, "mage.db");
    const archivePath = path.join(dir, "release.magebak");
    createMageDatabase(dbPath, { marker: "integrite" });
    const created = runCli(SCRIPT, ["create", "--output", archivePath], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(created.status).toBe(0);

    const wrongKey = runCli(SCRIPT, ["verify", archivePath], {
      MAGE_BACKUP_KEY: "une-autre-phrase-secrete",
    });
    expect(wrongKey.status).toBe(1);
    expect(wrongKey.stderr).toContain("Impossible de déchiffrer");

    const tamperedPath = path.join(dir, "alteree.magebak");
    const tampered = Buffer.from(fs.readFileSync(archivePath));
    tampered[tampered.length - 1] ^= 0xff;
    fs.writeFileSync(tamperedPath, tampered);
    const tamperedResult = runCli(SCRIPT, ["verify", tamperedPath], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(tamperedResult.status).toBe(1);
    expect(tamperedResult.stderr).toContain("Impossible de déchiffrer");

    const truncatedPath = path.join(dir, "tronquee.magebak");
    fs.writeFileSync(truncatedPath, fs.readFileSync(archivePath).subarray(0, 40));
    const truncated = runCli(SCRIPT, ["verify", truncatedPath], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(truncated.status).toBe(1);
    expect(truncated.stderr).toContain("tronquée ou invalide");

    const wrongMagic = path.join(dir, "mauvais-format.magebak");
    const badMagic = Buffer.from(fs.readFileSync(archivePath));
    badMagic.write("XXXXXXXX", 0, "ascii");
    fs.writeFileSync(wrongMagic, badMagic);
    const badMagicResult = runCli(SCRIPT, ["verify", wrongMagic], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(badMagicResult.status).toBe(1);
    expect(badMagicResult.stderr).toContain("Format d'archive");
  });

  it("gère les clés via MAGE_BACKUP_KEY_FILE (texte, hexadécimal et 32 octets)", () => {
    const dir = makeTempDir("archive-keyfile");
    const dbPath = path.join(dir, "mage.db");
    createMageDatabase(dbPath);
    const textKeyFile = path.join(dir, "phrase.key");
    fs.writeFileSync(textKeyFile, `${KEY}\n`);
    const archiveText = path.join(dir, "texte.magebak");

    const createText = runCli(SCRIPT, ["create", "--output", archiveText], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY_FILE: textKeyFile,
    });
    expect(createText.status).toBe(0);
    // La même phrase via MAGE_BACKUP_KEY doit déchiffrer l'archive.
    const verifyText = runCli(SCRIPT, ["verify", archiveText], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(verifyText.status).toBe(0);

    const hexKeyFile = path.join(dir, "hex.key");
    fs.writeFileSync(hexKeyFile, "ab".repeat(32));
    const archiveHex = path.join(dir, "hex.magebak");
    const createHex = runCli(SCRIPT, ["create", "--output", archiveHex], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY_FILE: hexKeyFile,
    });
    expect(createHex.status).toBe(0);
    const verifyHex = runCli(SCRIPT, ["verify", archiveHex], {
      MAGE_BACKUP_KEY_FILE: hexKeyFile,
    });
    expect(verifyHex.status).toBe(0);

    const binaryKeyFile = path.join(dir, "binaire.key");
    fs.writeFileSync(binaryKeyFile, Buffer.alloc(32, 0x5a));
    const archiveBinary = path.join(dir, "binaire.magebak");
    const createBinary = runCli(SCRIPT, ["create", "--output", archiveBinary], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY_FILE: binaryKeyFile,
    });
    expect(createBinary.status).toBe(0);
    const verifyBinary = runCli(SCRIPT, ["verify", archiveBinary], {
      MAGE_BACKUP_KEY_FILE: binaryKeyFile,
    });
    expect(verifyBinary.status).toBe(0);
  });

  it("renvoie des erreurs propres pour clé/base/archive/options invalides", () => {
    const dir = makeTempDir("archive-errors");
    const dbPath = path.join(dir, "mage.db");
    createMageDatabase(dbPath);
    const archivePath = path.join(dir, "release.magebak");

    const missingKey = runCli(SCRIPT, ["create", "--output", archivePath], {
      DATABASE_PATH: dbPath,
    });
    expect(missingKey.status).toBe(1);
    expect(missingKey.stderr).toContain("Clé de sauvegarde manquante");

    const emptyKey = runCli(SCRIPT, ["create", "--output", archivePath], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY: "   ",
    });
    expect(emptyKey.status).toBe(1);
    expect(emptyKey.stderr).toContain("Clé de sauvegarde manquante");

    const missingDb = runCli(SCRIPT, ["create", "--output", archivePath], {
      DATABASE_PATH: path.join(dir, "absente.db"),
      MAGE_BACKUP_KEY: KEY,
    });
    expect(missingDb.status).toBe(1);
    expect(missingDb.stderr).toContain("Base de données introuvable");
    expect(fs.existsSync(archivePath)).toBe(false);

    const missingFile = runCli(SCRIPT, ["verify", path.join(dir, "absente.magebak")], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(missingFile.status).toBe(1);

    const missingArg = runCli(SCRIPT, ["verify"], { MAGE_BACKUP_KEY: KEY });
    expect(missingArg.status).toBe(1);
    expect(missingArg.stderr).toContain("Fichier d'archive manquant");

    const unknownCommand = runCli(SCRIPT, ["bogus", archivePath], {
      MAGE_BACKUP_KEY: KEY,
    });
    expect(unknownCommand.status).toBe(1);
    expect(unknownCommand.stderr).toContain("Commande inconnue");

    const unknownOption = runCli(SCRIPT, ["create", "--inconnue"], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(unknownOption.status).toBe(1);
    expect(unknownOption.stderr).toContain("Option inconnue");

    const missingOutputValue = runCli(SCRIPT, ["create", "--output"], {
      DATABASE_PATH: dbPath,
      MAGE_BACKUP_KEY: KEY,
    });
    expect(missingOutputValue.status).toBe(1);
    expect(missingOutputValue.stderr).toContain("Valeur manquante pour --output");

    const help = runCli(SCRIPT, ["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Utilisation");
    const noArgs = runCli(SCRIPT, []);
    expect(noArgs.status).toBe(0);
    expect(noArgs.stdout).toContain("Utilisation");
  });
});
