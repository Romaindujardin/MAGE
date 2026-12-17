#!/usr/bin/env node
// Applique les migrations de schéma versionnées à une base MAGE existante.
// N'crée jamais une base absente : utilisez npm run db:init pour une nouvelle base.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { runMigrations } from "../server/db/migrator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const dbPath = path.resolve(
  process.env.DATABASE_PATH || path.join(repoRoot, "mage.db"),
);

if (!fs.existsSync(dbPath)) {
  console.error(`❌ Base introuvable : ${dbPath}`);
  process.exit(1);
}

let db;
try {
  db = new Database(dbPath, { fileMustExist: true });
  db.pragma("foreign_keys = ON");
  const result = runMigrations(db, {
    logger: (line) => console.log(line),
  });
  console.log(
    `✅ Migrations MAGE : ${result.applied} appliquée(s), ` +
      `version ${result.currentVersion}/${result.total}.`,
  );
  if (result.applied === 0) {
    console.log("ℹ️  Schéma déjà à jour.");
  }
} catch (error) {
  console.error(`❌ Migration impossible : ${error.message}`);
  process.exitCode = 1;
} finally {
  db?.close();
}
