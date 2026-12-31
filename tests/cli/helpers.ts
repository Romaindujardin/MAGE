// Outils partagés pour les tests CLI de bout en bout : lancement des vrais
// scripts Node dans des répertoires temporaires isolés, création de bases
// SQLite MAGE valides et nettoyage systématique.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { afterEach } from "vitest";
import { initializeMageSchema } from "../../server/db/mageSchema.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../..");

const tempDirs: string[] = [];

export const cleanupTempDirs = (): void => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
};

afterEach(() => {
  cleanupTempDirs();
});

export const makeTempDir = (label = "cli"): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `mage-${label}-`));
  tempDirs.push(dir);
  return dir;
};

const SCRUBBED_ENV_KEYS = [
  "DATABASE_PATH",
  "BACKUP_DIR",
  "SOURCE_DATABASE_PATH",
  "DOCKER_DATABASE_PATH",
  "MAGE_BACKUP_KEY",
  "MAGE_BACKUP_KEY_FILE",
  "BACKUP_RETENTION_DAYS",
  "BACKUP_MAX_AGE_HOURS",
  "MAGE_SECRET_KEY",
  "MAGE_SESSION_SECRET",
  "BASIC_AUTH_USER",
  "BASIC_AUTH_PASSWORD",
  "REQUIRE_AUTH",
];

export interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
  signal: NodeJS.Signals | null;
  error?: Error;
}

export const runCli = (
  scriptRelativeToRepo: string,
  args: string[] = [],
  env: Record<string, string | undefined> = {},
  cwd: string = REPO_ROOT,
): CliResult => {
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const key of SCRUBBED_ENV_KEYS) delete cleanEnv[key];
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete cleanEnv[key];
    else cleanEnv[key] = value;
  }
  const result = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, scriptRelativeToRepo), ...args],
    {
      cwd,
      env: cleanEnv,
      encoding: "utf8",
      timeout: 20000,
    },
  );
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    signal: result.signal,
    error: result.error,
  };
};

export const createMageDatabase = (
  filePath: string,
  { marker = "mage-test", withAccount = false } = {},
): void => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const db = new Database(filePath);
  try {
    initializeMageSchema(db);
    // Table héritée du schéma historique, créée par DatabaseManager avant les
    // migrations : les scripts d'exploitation vérifient sa présence.
    db.exec(
      `CREATE TABLE IF NOT EXISTS user_settings (
         user_id TEXT PRIMARY KEY,
         settings_json TEXT NOT NULL DEFAULT '{}',
         updated_at TEXT
       )`,
    );
    db.exec("CREATE TABLE IF NOT EXISTS test_marker (value TEXT NOT NULL)");
    db.prepare("INSERT INTO test_marker (value) VALUES (?)").run(marker);
    if (withAccount) {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO accounts (id, user_id, provider, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run("acc-cli", "CliUser", "manual", "Compte CLI", now, now);
    }
  } finally {
    db.close();
  }
};

export const readMarker = (dbPath: string): string | null => {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const row = db
      .prepare("SELECT value FROM test_marker ORDER BY rowid DESC LIMIT 1")
      .get() as { value: string } | undefined;
    return row?.value ?? null;
  } finally {
    db.close();
  }
};

export const fileMode = (filePath: string): number =>
  fs.statSync(filePath).mode & 0o777;

export const listBackupDbFiles = (dir: string): string[] =>
  fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".db"))
    .sort();

export const setAgeDays = (filePath: string, days: number): void => {
  const time = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  fs.utimesSync(filePath, time, time);
};
