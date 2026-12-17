#!/usr/bin/env node
// Outil de sauvegarde chiffrée et de restauration pour les releases MAGE.
//
//   node scripts/release-archive.js create [--output <fichier>] [--force]
//   node scripts/release-archive.js verify <fichier>
//   node scripts/release-archive.js restore <fichier> [--force]
//
// La clé est lue dans MAGE_BACKUP_KEY ou MAGE_BACKUP_KEY_FILE.
// La base est lue via DATABASE_PATH, les sauvegardes via BACKUP_DIR.

import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARCHIVE_EXTENSION,
  createEncryptedBackup,
  restoreEncryptedBackup,
  verifyEncryptedBackup,
} from "./lib/backupArchive.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const USAGE = `Utilisation :
  node scripts/release-archive.js create [--output <fichier>] [--force]
  node scripts/release-archive.js verify <fichier>
  node scripts/release-archive.js restore <fichier> [--force]

Variables : DATABASE_PATH (base), BACKUP_DIR (sauvegardes),
MAGE_BACKUP_KEY ou MAGE_BACKUP_KEY_FILE (clé de chiffrement).`;

const timestamp = () => new Date().toISOString().replace(/[:.]/g, "-");

const parseArgs = (argv) => {
  const positionals = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--output") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("Valeur manquante pour --output.");
      }
      flags.output = value;
      index += 1;
    } else if (arg.startsWith("--output=")) {
      const value = arg.slice("--output=".length);
      if (!value) throw new Error("Valeur manquante pour --output.");
      flags.output = value;
    } else if (arg === "--force") {
      flags.force = true;
    } else if (arg === "--help" || arg === "-h") {
      flags.help = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`Option inconnue : ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
};

const main = async () => {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const command = positionals[0];

  if (flags.help || !command) {
    console.log(USAGE);
    return;
  }

  const dbPath = path.resolve(
    process.env.DATABASE_PATH || path.join(REPO_ROOT, "mage.db"),
  );
  const backupDir = path.resolve(
    process.env.BACKUP_DIR || path.join(REPO_ROOT, "backups"),
  );

  if (command === "create") {
    const outputPath = path.resolve(
      flags.output || path.join(backupDir, `mage-release-${timestamp()}${ARCHIVE_EXTENSION}`),
    );
    const result = await createEncryptedBackup({
      dbPath,
      outputPath,
      overwrite: Boolean(flags.force),
    });
    const sizeMb = (result.sizeBytes / (1024 * 1024)).toFixed(2);
    console.log(`✅ Archive chiffrée créée : ${result.outputPath} (${sizeMb} MB)`);
    console.log(
      `   Base sauvegardée : ${result.manifest.database.size} octets, sha256=${result.manifest.database.sha256}`,
    );
    return;
  }

  const archivePath = positionals[1];
  if (!archivePath) {
    throw new Error(`Fichier d'archive manquant pour la commande ${command}.`);
  }

  if (command === "verify") {
    const result = verifyEncryptedBackup({ archivePath });
    console.log(`✅ Archive valide : ${path.resolve(archivePath)}`);
    console.log(
      `   Créée le ${result.manifest.createdAt} (version ${result.manifest.appVersion}), base ${result.sizeBytes} octets, sha256=${result.manifest.database.sha256}`,
    );
    return;
  }

  if (command === "restore") {
    const result = await restoreEncryptedBackup({
      archivePath,
      dbPath,
      backupDir,
      force: Boolean(flags.force),
    });
    console.log(`✅ Base restaurée : ${result.dbPath}`);
    if (result.safetyBackup) {
      console.log(`   Sauvegarde de sécurité : ${result.safetyBackup}`);
    }
    return;
  }

  throw new Error(`Commande inconnue : ${command}`);
};

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exitCode = 1;
});
