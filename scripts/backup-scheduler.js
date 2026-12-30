#!/usr/bin/env node
// Planificateur de sauvegardes pour le service Compose `backup`.
// Exécute scripts/backup-database.js immédiatement au démarrage, puis toutes
// les BACKUP_INTERVAL_HOURS heures (24 par défaut). En cas d'échec, réessaie
// après BACKUP_RETRY_MINUTES minutes (15 par défaut) sans arrêter le conteneur.
// La rétention reste appliquée par backup-database.js (BACKUP_RETENTION_DAYS).

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backupScript = path.join(__dirname, "backup-database.js");

const positiveNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const intervalHours = positiveNumber(process.env.BACKUP_INTERVAL_HOURS, 24);
const retryMinutes = positiveNumber(process.env.BACKUP_RETRY_MINUTES, 15);
const intervalMs = intervalHours * 60 * 60 * 1000;
const retryMs = Math.min(retryMinutes * 60 * 1000, intervalMs);

let stopped = false;
let timer = null;
let child = null;

const runOnce = () =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      child = null;
      resolve(ok);
    };
    child = spawn(process.execPath, [backupScript], {
      env: process.env,
      stdio: "inherit",
    });
    child.once("error", (error) => {
      console.error(`Sauvegarde impossible : ${error.message}`);
      finish(false);
    });
    child.once("exit", (code, signal) => {
      if (code === 0) {
        console.log("Sauvegarde planifiée terminée.");
        finish(true);
      } else {
        console.error(
          `Échec de la sauvegarde planifiée (code ${code ?? "inconnu"}, signal ${signal ?? "aucun"}).`,
        );
        finish(false);
      }
    });
  });

const schedule = (delayMs) => {
  if (stopped) return;
  timer = setTimeout(() => {
    void tick();
  }, delayMs);
};

const tick = async () => {
  if (stopped) return;
  const ok = await runOnce();
  if (stopped) return;
  if (ok) {
    schedule(intervalMs);
  } else {
    console.error(
      `Nouvel essai dans ${Math.round(retryMs / 60000)} minute(s).`,
    );
    schedule(retryMs);
  }
};

const stop = (signal) => {
  if (stopped) return;
  stopped = true;
  if (timer) clearTimeout(timer);
  if (child) child.kill(signal);
};

process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));

console.log(
  `Sauvegarde planifiée : toutes les ${intervalHours} h (rétention ${process.env.BACKUP_RETENTION_DAYS || "30"} jours).`,
);
void tick();
