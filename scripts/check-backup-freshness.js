#!/usr/bin/env node
// Contrôle de fraîcheur de la dernière sauvegarde SQLite.
//
// Usage :
//   npm run db:check-backup
//   npm run db:check-backup -- --max-age-hours 12
//
// Variables d'environnement : BACKUP_DIR, BACKUP_MAX_AGE_HOURS (24 par défaut).
// Échoue (code 1) si aucune sauvegarde mage-backup-*.db n'existe dans
// BACKUP_DIR, si la plus récente est vide ou dépasse l'âge maximal.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const DEFAULT_MAX_AGE_HOURS = 24;
const BACKUP_FILE_RE = /^mage-backup-.+\.db$/;

const parseMaxAgeHours = (value) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_AGE_HOURS;
  return parsed;
};

const args = process.argv.slice(2);
const maxAgeIndex = args.indexOf("--max-age-hours");
const requestedMaxAge =
  maxAgeIndex >= 0 ? args[maxAgeIndex + 1] : process.env.BACKUP_MAX_AGE_HOURS;
const maxAgeHours = parseMaxAgeHours(requestedMaxAge);

const backupDir = path.resolve(
  process.env.BACKUP_DIR || path.join(REPO_ROOT, "backups"),
);

if (!fs.existsSync(backupDir)) {
  console.error(`❌ Dossier de sauvegardes introuvable : ${backupDir}`);
  process.exit(1);
}

let newest = null;
for (const name of fs.readdirSync(backupDir)) {
  if (!BACKUP_FILE_RE.test(name)) continue;
  const filePath = path.join(backupDir, name);
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    continue;
  }
  if (!stat.isFile()) continue;
  if (!newest || stat.mtimeMs > newest.mtimeMs) {
    newest = { name, mtimeMs: stat.mtimeMs, size: stat.size };
  }
}

if (!newest) {
  console.error(
    `❌ Aucune sauvegarde trouvée dans ${backupDir} (attendu : mage-backup-*.db).`,
  );
  process.exit(1);
}

if (newest.size <= 0) {
  console.error(`❌ Dernière sauvegarde vide : ${newest.name}`);
  process.exit(1);
}

const ageHours = Math.max(0, Date.now() - newest.mtimeMs) / (60 * 60 * 1000);
if (ageHours > maxAgeHours) {
  console.error(
    `❌ Sauvegarde trop ancienne : ${newest.name} (${ageHours.toFixed(1)} h > ${maxAgeHours} h).`,
  );
  process.exit(1);
}

console.log(
  `✅ Sauvegarde récente : ${newest.name} (âge ${ageHours.toFixed(2)} h, maximum ${maxAgeHours} h).`,
);
