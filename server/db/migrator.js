// Migrateur de schéma SQLite versionné et synchrone.
//
// Les migrations vivent dans server/db/migrations/*.cjs (modules CommonJS
// chargeables de façon synchrone, car initializeMageSchema est appelé de façon
// synchrone au démarrage et dans les tests). Chaque migration exporte :
//   module.exports = { version: 1, name: "description", up(db) { ... } }
//
// La table schema_migrations mémorise la version, le nom, le checksum SHA-256
// du fichier et la date d'application. Un checksum modifié sur une migration
// déjà appliquée est refusé, ainsi que les versions dupliquées ou non
// séquentielles (1, 2, 3…).

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MIGRATIONS_DIR = path.join(__dirname, "migrations");
const DEFAULT_NAMESPACE = "mage";
const MIGRATION_FILE_RE = /\.cjs$/;
const require = createRequire(import.meta.url);

const ensureMigrationsTable = (db) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      namespace  TEXT NOT NULL,
      version    INTEGER NOT NULL,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at TEXT NOT NULL,
      PRIMARY KEY (namespace, version)
    );
  `);
};

const checksumFile = (filepath) =>
  crypto.createHash("sha256").update(fs.readFileSync(filepath)).digest("hex");

const loadMigrationFile = (filepath) => {
  const resolved = path.resolve(filepath);
  try {
    delete require.cache[require.resolve(resolved)];
  } catch {
    // Pas encore en cache : rien à supprimer.
  }
  const loaded = require(resolved);
  const migration = loaded?.default && !loaded.up ? loaded.default : loaded;
  if (!migration || typeof migration.up !== "function") {
    throw new Error(`Migration invalide (fonction up manquante) : ${filepath}`);
  }
  const version = Number(migration.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`Version de migration invalide dans ${filepath}`);
  }
  return {
    version,
    name: String(migration.name || path.basename(filepath, ".cjs")),
    up: migration.up,
    file: path.basename(filepath),
    filepath: resolved,
    checksum: checksumFile(resolved),
  };
};

/**
 * Liste et valide les migrations disponibles dans un dossier, triées par
 * version. Refuse les versions dupliquées ou non séquentielles.
 */
export const listMigrations = ({
  migrationsDir = DEFAULT_MIGRATIONS_DIR,
} = {}) => {
  const dir = path.resolve(migrationsDir);
  if (!fs.existsSync(dir)) {
    throw new Error(`Dossier de migrations introuvable : ${dir}`);
  }
  const files = fs
    .readdirSync(dir)
    .filter((file) => MIGRATION_FILE_RE.test(file))
    .sort()
    .map((file) => loadMigrationFile(path.join(dir, file)));

  const sorted = [...files].sort((a, b) => a.version - b.version);
  const seen = new Set();
  for (const migration of sorted) {
    if (seen.has(migration.version)) {
      throw new Error(
        `Version de migration dupliquée : ${migration.version} (${migration.file})`,
      );
    }
    seen.add(migration.version);
  }
  sorted.forEach((migration, index) => {
    const expected = index + 1;
    if (migration.version !== expected) {
      throw new Error(
        `Migrations non séquentielles : version ${expected} attendue, ` +
          `version ${migration.version} trouvée (${migration.file})`,
      );
    }
  });
  return sorted.map(({ up, ...meta }) => ({ ...meta, up }));
};

export const getAppliedMigrations = (
  db,
  namespace = DEFAULT_NAMESPACE,
) => {
  ensureMigrationsTable(db);
  return db
    .prepare(
      `SELECT namespace, version, name, checksum, applied_at
         FROM schema_migrations
        WHERE namespace = ?
        ORDER BY version ASC`,
    )
    .all(namespace);
};

export const currentVersion = (db, namespace = DEFAULT_NAMESPACE) => {
  const row = db
    .prepare(
      "SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations WHERE namespace = ?",
    )
    .get(namespace);
  return Number(row?.version) || 0;
};

/**
 * Applique les migrations en attente. Retourne le nombre de migrations
 * appliquées, le total disponible et la version courante.
 */
export const runMigrations = (
  db,
  {
    namespace = DEFAULT_NAMESPACE,
    migrationsDir = DEFAULT_MIGRATIONS_DIR,
    logger = null,
  } = {},
) => {
  if (!db) throw new Error("Base de données requise pour les migrations");
  ensureMigrationsTable(db);
  const migrations = listMigrations({ migrationsDir });
  const appliedRows = db
    .prepare(
      `SELECT version, name, checksum
         FROM schema_migrations
        WHERE namespace = ?
        ORDER BY version ASC`,
    )
    .all(namespace);
  const appliedByVersion = new Map(
    appliedRows.map((row) => [Number(row.version), row]),
  );

  // Une migration appliquée mais absente du dossier ou modifiée est une
  // incohérence de déploiement : on refuse de continuer.
  for (const row of appliedRows) {
    const version = Number(row.version);
    const migration = migrations.find((item) => item.version === version);
    if (!migration) {
      throw new Error(
        `Migration appliquée introuvable dans le dossier : version ${version} (${row.name})`,
      );
    }
    if (migration.checksum !== row.checksum) {
      throw new Error(
        `Checksum modifié pour la migration ${version} (${migration.name}) : ` +
          "une migration appliquée ne doit jamais être réécrite.",
      );
    }
  }

  const insert = db.prepare(
    `INSERT INTO schema_migrations
       (namespace, version, name, checksum, applied_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  const pending = migrations.filter(
    (migration) => !appliedByVersion.has(migration.version),
  );
  // Sauvegarde automatique du fichier SQLite avant toute migration en attente
  // sur une base déjà initialisée (version ≥ 1). Une base neuve n'a aucune
  // donnée à protéger et ne crée pas de sauvegarde inutile.
  const fromVersion = currentVersion(db, namespace);
  if (pending.length > 0 && fromVersion > 0 && db.name && db.name !== ":memory:") {
    try {
      if (!db.memory) db.pragma("wal_checkpoint(PASSIVE)");
      const backupDir = process.env.BACKUP_DIR
        ? path.resolve(process.env.BACKUP_DIR)
        : path.join(path.dirname(db.name), "backups");
      fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupPath = path.join(
        backupDir,
        `mage-pre-migration-v${fromVersion}-to-v${migrations.length}-${stamp}.db`,
      );
      fs.copyFileSync(db.name, backupPath);
      if (logger) logger(`💾 Sauvegarde avant migration : ${backupPath}`);
    } catch (error) {
      if (logger) logger(`⚠️ Sauvegarde avant migration impossible : ${error.message}`);
    }
  }
  const appliedVersions = [];
  for (const migration of migrations) {
    if (appliedByVersion.has(migration.version)) continue;
    const applyOne = db.transaction(() => {
      migration.up(db);
      insert.run(
        namespace,
        migration.version,
        migration.name,
        migration.checksum,
        new Date().toISOString(),
      );
    });
    applyOne();
    appliedVersions.push(migration.version);
    if (logger) {
      const line = `[migrations:${namespace}] ${migration.version} — ${migration.name}`;
      if (typeof logger === "function") logger(line);
      else if (typeof logger.info === "function") logger.info(line);
    }
  }

  const version = currentVersion(db, namespace);
  return {
    applied: appliedVersions.length,
    appliedVersions,
    total: migrations.length,
    currentVersion: version,
  };
};

export const MIGRATIONS_DIR = DEFAULT_MIGRATIONS_DIR;
export const MIGRATIONS_NAMESPACE = DEFAULT_NAMESPACE;

export default {
  runMigrations,
  listMigrations,
  getAppliedMigrations,
  currentVersion,
  MIGRATIONS_DIR,
  MIGRATIONS_NAMESPACE,
};
