// Service d'intégration du sidecar BoursoBank (bourso-cli).
// Permet d'extraire l'ensemble des comptes (Courants, Livrets, PEA, CTO, Assurance-Vie)
// ainsi que les positions de trading et l'historique complet des transactions
// sans les restrictions de la DSP2 (qui limite à 90 jours et exclut le PEA/CTO).

import { spawn } from "child_process";
import { randomUUID } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { decryptJson } from "../lib/secrets.js";
import { nowIso, round2 } from "../lib/validate.js";
import { PROVIDERS } from "../connectors/types.js";
import { convertBoursoSymbolToYahoo } from "./marketData.js";
import { archiveMissingSidecarAccounts } from "./sidecarReconciliation.js";
import { markSidecarPriority } from "./sidecarPriority.js";
import {
  findOnPath,
  redactSecrets,
  resolveExecutable,
} from "./sidecarProcess.js";
import {
  createSidecarHttpJob,
  delayWithSignal,
  deleteSidecarHttpJob,
  getSidecarHttpJob,
  isSidecarHttpConfigured,
} from "./sidecarHttp.js";
import { isEmployeeSavingsLabel } from "./sidecarFormat.js";
import {
  deleteUserSecret,
  deleteUserSecretRaw,
  getUserSecret,
  setUserSecret,
} from "./userSecretsService.js";

export const BOURSO_PROVIDER = PROVIDERS.BOURSO_SIDECAR || "bourso-sidecar";
const BOURSO_CUSTOMER_ID_KEY = "boursoCustomerId";
const BOURSO_PASSWORD_KEY = "boursoPassword";

const boursoError = (message, { status = 400, code = "BOURSO_ERROR" } = {}) => {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
};

export const resolveBoursoCliPath = () => {
  const candidates = [
    process.env.BOURSO_CLI_PATH,
    path.resolve(process.cwd(), "../bourso-api/target/release/bourso-cli"),
    path.resolve(process.cwd(), "../bourso-api/target/debug/bourso-cli"),
    path.join(os.homedir(), ".local/bin/bourso-cli"),
    findOnPath("bourso-cli"),
  ];
  return resolveExecutable(candidates, "bourso-cli", "BOURSO_CLI_PATH");
};

export const isBoursoCliAvailable = () => {
  if (isSidecarHttpConfigured("bourso")) return true;
  try {
    resolveBoursoCliPath();
    return true;
  } catch {
    return false;
  }
};

const createBoursoSandboxHome = (customerId, password) => {
  const sandboxHome = fs.mkdtempSync(path.join(os.tmpdir(), "bourso-home-"));
  const boursoDir = path.join(sandboxHome, ".bourso");
  fs.mkdirSync(boursoDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(boursoDir, "settings.json"),
    JSON.stringify({ clientId: customerId, password }, null, 2),
    { mode: 0o600 },
  );
  return sandboxHome;
};

const removeBoursoSandboxHome = (sandboxHome) => {
  try {
    fs.rmSync(sandboxHome, { recursive: true, force: true });
  } catch (error) {
    console.warn("⚠️ Impossible de nettoyer le HOME temporaire bourso:", error);
  }
};

const BOURSO_TIMEOUT_MS =
  Number(process.env.BOURSO_TIMEOUT_MS) > 0
    ? Number(process.env.BOURSO_TIMEOUT_MS)
    : 300_000;
const BOURSO_MAX_OUTPUT_BYTES =
  Number(process.env.BOURSO_MAX_OUTPUT_BYTES) > 0
    ? Number(process.env.BOURSO_MAX_OUTPUT_BYTES)
    : 10 * 1024 * 1024;

const BOURSO_ENV_ALLOWLIST = new Set([
  "PATH",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LANGUAGE",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "RUST_LOG",
  "RUST_BACKTRACE",
]);

// Le CLI ne doit pas hériter des secrets du serveur (clé de coffre, secret de
// session, mot de passe Basic, clés d'intégration…). On ne transmet que le
// strict nécessaire, plus les variables propres au CLI Bourso.
const buildBoursoEnv = (sandboxHome) => {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      BOURSO_ENV_ALLOWLIST.has(key) ||
      key.startsWith("BOURSO_") ||
      key.startsWith("LC_")
    ) {
      env[key] = value;
    }
  }
  env.HOME = sandboxHome || process.env.HOME || os.tmpdir();
  return env;
};

const parseBoursoRemoteAction = (args) => {
  const list = Array.isArray(args) ? args.map(String) : [];
  if (list.length === 1 && list[0] === "accounts") {
    return { action: "accounts" };
  }
  if (
    list.length === 3 &&
    list[0] === "summary" &&
    list[1] === "--account"
  ) {
    return { action: "summary", accountId: list[2] };
  }
  if (
    list.length === 7 &&
    list[0] === "transactions" &&
    list[1] === "--account" &&
    list[3] === "--pages" &&
    list[5] === "--format" &&
    list[6] === "csv"
  ) {
    return {
      action: "transactions",
      accountId: list[2],
      pages: Number(list[4]),
    };
  }
  throw new Error("Commande sidecar BoursoBank non prise en charge.");
};

const runBoursoCliRemote = async ({
  args,
  customerId,
  password,
  signal = null,
  onOutput = null,
}) => {
  const cancelError = () => new Error("Synchronisation BoursoBank annulée.");
  if (signal?.aborted) throw cancelError();
  const actionSpec = parseBoursoRemoteAction(args);
  const redact = [password, customerId];
  const started = await createSidecarHttpJob(
    "bourso",
    {
      ...actionSpec,
      customerId,
      password,
      timeoutMs: BOURSO_TIMEOUT_MS,
    },
    { redact },
  );
  const remoteJobId = String(started?.jobId || "");
  if (!remoteJobId) {
    throw new Error("Réponse invalide du sidecar BoursoBank.");
  }
  const cleanup = () =>
    deleteSidecarHttpJob("bourso", remoteJobId, {
      redact,
      timeoutMs: 5000,
    }).catch(() => {});
  if (signal?.aborted) {
    await cleanup();
    throw cancelError();
  }

  let lastQrCode = null;
  let lastMfa = false;
  let consecutiveFailures = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw cancelError();
      let remote;
      try {
        remote = await getSidecarHttpJob("bourso", remoteJobId, {
          redact,
          signal,
        });
        consecutiveFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw cancelError();
        consecutiveFailures += 1;
        if (consecutiveFailures >= 3) throw error;
        await delayWithSignal(300, signal);
        continue;
      }

      const qrCode = remote?.qrCode ? String(remote.qrCode) : null;
      if (qrCode && qrCode !== lastQrCode) {
        lastQrCode = qrCode;
        if (onOutput) {
          try {
            onOutput(qrCode, "stdout");
          } catch (callbackError) {
            console.warn(
              "⚠️ Callback de sortie bourso-cli en erreur:",
              callbackError,
            );
          }
        }
      }
      if (remote?.mfaRequired && !lastMfa) {
        lastMfa = true;
        if (onOutput) {
          try {
            onOutput("open the BoursoBank app and validate", "stdout");
          } catch (callbackError) {
            console.warn(
              "⚠️ Callback de sortie bourso-cli en erreur:",
              callbackError,
            );
          }
        }
      }

      if (remote?.status === "success") {
        return {
          stdout: String(remote.result?.stdout || ""),
          stderr: String(remote.result?.stderr || ""),
        };
      }
      if (remote?.status === "error") {
        throw new Error(
          redactSecrets(
            String(remote.error || "Échec de la synchronisation BoursoBank."),
            redact,
          ),
        );
      }
      if (remote?.status === "cancelled") throw cancelError();
      await delayWithSignal(300, signal);
    }
  } catch (error) {
    await cleanup();
    if (signal?.aborted) throw cancelError();
    throw error;
  }
};

export const runBoursoCli = ({
  args,
  customerId,
  password,
  signal = null,
  onOutput = null,
}) => {
  if (isSidecarHttpConfigured("bourso")) {
    return runBoursoCliRemote({
      args,
      customerId,
      password,
      signal,
      onOutput,
    });
  }
  const cliPath = resolveBoursoCliPath();
  const sandboxHome = password
    ? createBoursoSandboxHome(customerId, password)
    : null;

  const execCommand = () =>
    new Promise((resolve, reject) => {
      const child = spawn(cliPath, args, {
        cwd: process.cwd(),
        env: buildBoursoEnv(sandboxHome),
        stdio: "pipe",
      });

      let stdout = "";
      let stderr = "";
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let timedOut = false;
      let outputLimitReached = false;
      let aborted = false;

      const abort = () => {
        aborted = true;
        child.kill("SIGKILL");
      };
      if (signal) {
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      }

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, BOURSO_TIMEOUT_MS);
      timer.unref?.();

      const append = (current, chunk, stream) => {
        const bytes = Buffer.byteLength(chunk);
        const nextBytes =
          stream === "stdout" ? stdoutBytes + bytes : stderrBytes + bytes;
        if (stream === "stdout") stdoutBytes = nextBytes;
        else stderrBytes = nextBytes;
        if (nextBytes > BOURSO_MAX_OUTPUT_BYTES) {
          outputLimitReached = true;
          child.kill("SIGKILL");
          return current;
        }
        const next = current + chunk;
        if (onOutput) {
          try {
            onOutput(next, stream);
          } catch (callbackError) {
            console.warn(
              "⚠️ Callback de sortie bourso-cli en erreur:",
              callbackError,
            );
          }
        }
        return next;
      };

      child.stdout.on("data", (data) => {
        stdout = append(stdout, data.toString(), "stdout");
      });
      child.stderr.on("data", (data) => {
        stderr = append(stderr, data.toString(), "stderr");
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (aborted) {
          return reject(new Error("Synchronisation BoursoBank annulée."));
        }
        if (timedOut) {
          return reject(
            new Error(`bourso-cli n'a pas répondu en ${BOURSO_TIMEOUT_MS} ms`),
          );
        }
        if (outputLimitReached) {
          return reject(
            new Error(
              `bourso-cli a dépassé la limite de ${BOURSO_MAX_OUTPUT_BYTES} octets`,
            ),
          );
        }
        if (code !== 0) {
          return reject(
            new Error(stderr || stdout || `bourso-cli exit ${code}`),
          );
        }
        return resolve({ stdout, stderr });
      });
    });

  return execCommand()
    .catch((error) => {
      let message = String(error?.message || error);
      if (password) message = message.split(password).join("***");
      if (customerId) message = message.split(customerId).join("***");
      throw new Error(message);
    })
    .finally(() => {
      if (sandboxHome) removeBoursoSandboxHome(sandboxHome);
    });
};

export const decodeHtmlEntities = (str) => {
  if (!str) return "";
  return String(str)
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/\u00a0/g, " ")
    .trim();
};

export const parseAccountsFromOutput = (stdout) => {
  const accounts = [];
  const matches = (stdout || "").matchAll(/Account\s*\{([\s\S]*?)\}/g);

  for (const match of matches) {
    const block = match[1];
    const idMatch = block.match(/id:\s*"([^"]+)"/);
    const nameMatch = block.match(/name:\s*"([^"]+)"/);
    const balanceMatch = block.match(/balance:\s*([0-9.-]+)/);
    const bankMatch = block.match(/bank_name:\s*"([^"]+)"/);
    const kindMatch = block.match(/kind:\s*([A-Za-z]+)/);
    if (!idMatch || !nameMatch || !balanceMatch || !bankMatch || !kindMatch) {
      continue;
    }

    const rawBalStr = balanceMatch[1];
    let balanceEuros = Number(rawBalStr) || 0;
    // In bourso-api, `Account.balance: isize` is an integer count of cents (centimes).
    // If output is an integer without decimal point, divide by 100 to convert to euros.
    if (!rawBalStr.includes(".")) {
      balanceEuros = round2(balanceEuros / 100);
    }

    accounts.push({
      id: idMatch[1],
      name: decodeHtmlEntities(nameMatch[1]),
      balance: balanceEuros,
      bankName: decodeHtmlEntities(bankMatch[1]),
      kind: kindMatch[1],
    });
  }

  return accounts;
};

const parseCsvLine = (line, delimiter) => {
  const out = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && ch === delimiter) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }

  out.push(cur);
  return out.map((v) => v.trim());
};

export const parseCsvText = (text) => {
  const cleaned = (text || "").replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [], delimiter: ";" };

  const sample = lines[0];
  const delimiter = sample.includes(";") ? ";" : ",";
  const headers = parseCsvLine(lines[0], delimiter).map(
    (h, idx) => h || `col_${idx}`,
  );
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCsvLine(lines[i], delimiter);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = (values[idx] ?? "").trim();
    });
    rows.push(row);
  }

  return { headers, rows, delimiter };
};

export const extractCsvFromOutput = (stdout, headerStartsWith) => {
  const lines = (stdout || "").split(/\r?\n/);
  const idx = lines.findIndex((line) =>
    line.trim().startsWith(headerStartsWith),
  );
  if (idx === -1) {
    throw new Error(`CSV introuvable dans la sortie bourso-cli (en-tête attendu commençant par: ${headerStartsWith})`);
  }
  return lines.slice(idx).join("\n").trim();
};

export const extractJsonFromOutput = (stdout) => {
  const lines = (stdout || "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      return JSON.parse(line);
    } catch {
      // La ligne peut être un log : on continue vers le haut.
    }
  }
  throw new Error("JSON introuvable dans la sortie bourso-cli.");
};

export const getBoursoSavedCustomerId = (repository, userId) => {
  if (!userId) return null;
  return getUserSecret(repository.db, userId, BOURSO_CUSTOMER_ID_KEY);
};

export const saveBoursoCustomerId = (repository, userId, customerId) => {
  if (!userId) throw new Error("Profil requis pour les identifiants BoursoBank");
  const clean = String(customerId || "").trim();
  if (!clean) throw new Error("Identifiant client BoursoBank requis");
  setUserSecret(repository.db, userId, BOURSO_CUSTOMER_ID_KEY, clean);
};

export const deleteBoursoCredentials = (repository, userId) => {
  if (!userId) return false;
  const customerIdDeleted = deleteUserSecret(
    repository.db,
    userId,
    BOURSO_CUSTOMER_ID_KEY,
  );
  // Supprime aussi un éventuel mot de passe hérité des anciennes versions.
  const passwordDeleted = deleteUserSecretRaw(
    repository.db,
    userId,
    BOURSO_PASSWORD_KEY,
  );
  return customerIdDeleted || passwordDeleted;
};

/**
 * Supprime les mots de passe BoursoBank des anciennes versions. Le mot de
 * passe n'est plus jamais stocké : il est demandé à chaque synchronisation.
 */
export const purgeBoursoPasswordSecrets = (db) => {
  let purged = 0;
  try {
    const table = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_secrets'",
      )
      .get();
    if (!table) return 0;
    const result = db
      .prepare("DELETE FROM user_secrets WHERE key_name = ?")
      .run(BOURSO_PASSWORD_KEY);
    purged = result.changes;
  } catch (error) {
    console.warn(
      `⚠️ Purge des mots de passe BoursoBank impossible: ${error.message}`,
    );
  }
  return purged;
};

export const getBoursoStatus = (repository, userId) => {
  const available = isBoursoCliAvailable();
  const customerId = getBoursoSavedCustomerId(repository, userId);
  return {
    available,
    configured: Boolean(customerId),
    customerIdSaved: Boolean(customerId),
    passwordRequired: true,
  };
};

/**
 * Migre l'identifiant client BoursoBank historiquement stocké dans
 * integration_settings (global) vers le coffre du profil propriétaire.
 * Le mot de passe éventuel n'est jamais recopié : il est supprimé avec la
 * ligne historique. La migration n'est faite que si un seul profil possède
 * une connexion BoursoBank, pour ne jamais attribuer l'identifiant au mauvais
 * profil.
 */
export const migrateLegacyBoursoCredentials = (db) => {
  try {
    const row = db
      .prepare(
        "SELECT encrypted_json FROM integration_settings WHERE provider = ?",
      )
      .get(BOURSO_PROVIDER);
    if (!row?.encrypted_json) return 0;

    let legacy = null;
    try {
      legacy = decryptJson(row.encrypted_json);
    } catch (error) {
      console.warn(
        `⚠️ Identifiants BoursoBank historiques illisibles: ${error.message}`,
      );
      // Le mot de passe historique est supprimé même s'il est illisible.
      db.prepare("DELETE FROM integration_settings WHERE provider = ?").run(
        BOURSO_PROVIDER,
      );
      return 0;
    }
    const customerId =
      typeof legacy?.customerId === "string" ? legacy.customerId.trim() : "";
    if (!customerId) {
      // La ligne ne contient pas d'identifiant exploitable : on la supprime
      // pour ne pas conserver un éventuel mot de passe hérité.
      db.prepare("DELETE FROM integration_settings WHERE provider = ?").run(
        BOURSO_PROVIDER,
      );
      return 0;
    }

    const owners = db
      .prepare(
        "SELECT DISTINCT user_id FROM connectors WHERE provider = ?",
      )
      .all(BOURSO_PROVIDER)
      .map((owner) => owner.user_id)
      .filter(Boolean);
    if (owners.length !== 1) {
      console.warn(
        "⚠️ Identifiant BoursoBank historique non migré : propriétaire ambigu. La ligne est supprimée pour ne pas conserver le mot de passe.",
      );
      db.prepare("DELETE FROM integration_settings WHERE provider = ?").run(
        BOURSO_PROVIDER,
      );
      return 0;
    }

    const userId = owners[0];
    if (!getUserSecret(db, userId, BOURSO_CUSTOMER_ID_KEY)) {
      setUserSecret(db, userId, BOURSO_CUSTOMER_ID_KEY, customerId);
    }
    db.prepare("DELETE FROM integration_settings WHERE provider = ?").run(
      BOURSO_PROVIDER,
    );
    return 1;
  } catch (error) {
    console.warn(
      `⚠️ Migration des identifiants BoursoBank impossible: ${error.message}`,
    );
    return 0;
  }
};

/**
 * Retire l'identifiant et le mot de passe en clair des métadonnées de
 * connexions BoursoBank. L'identifiant encore présent est migré vers le
 * coffre du profil ; le mot de passe est supprimé, jamais recopié.
 */
export const sanitizeBoursoConnectorMetadata = (db) => {
  let sanitized = 0;
  try {
    const rows = db
      .prepare(
        "SELECT id, user_id, metadata_json FROM connectors WHERE provider = ?",
      )
      .all(BOURSO_PROVIDER);
    for (const row of rows) {
      let metadata;
      try {
        metadata = JSON.parse(row.metadata_json || "{}");
      } catch {
        continue;
      }
      if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
        continue;
      }
      const hasCustomerId = Object.prototype.hasOwnProperty.call(
        metadata,
        "customerId",
      );
      const hasPassword = Object.prototype.hasOwnProperty.call(
        metadata,
        "password",
      );
      if (!hasCustomerId && !hasPassword) continue;
      const customerId =
        typeof metadata.customerId === "string"
          ? metadata.customerId.trim()
          : "";

      if (row.user_id) {
        try {
          if (
            customerId &&
            !getUserSecret(db, row.user_id, BOURSO_CUSTOMER_ID_KEY)
          ) {
            setUserSecret(db, row.user_id, BOURSO_CUSTOMER_ID_KEY, customerId);
          }
        } catch (error) {
          console.warn(
            `⚠️ Migration des métadonnées BoursoBank impossible: ${error.message}`,
          );
        }
      }

      delete metadata.customerId;
      delete metadata.password;
      db.prepare(
        "UPDATE connectors SET metadata_json = ?, updated_at = ? WHERE id = ? AND user_id = ?",
      ).run(JSON.stringify(metadata), nowIso(), row.id, row.user_id);
      sanitized += 1;
    }
  } catch (error) {
    console.warn(
      `⚠️ Nettoyage des métadonnées BoursoBank impossible: ${error.message}`,
    );
  }
  return sanitized;
};

export const resolveBoursoCredentials = ({
  repository,
  userId,
  customerId: directCustomerId = null,
  password: directPassword = null,
}) => {
  let customerId = String(directCustomerId || "").trim();
  if (!customerId) {
    customerId = getBoursoSavedCustomerId(repository, userId) || "";
  }
  if (!customerId) {
    throw boursoError("Identifiant client BoursoBank requis.", {
      status: 400,
      code: "CUSTOMER_ID_REQUIRED",
    });
  }
  if (!directPassword) {
    throw boursoError(
      "Mot de passe BoursoBank requis à chaque synchronisation (il n'est jamais enregistré).",
      { status: 400, code: "PASSWORD_REQUIRED" },
    );
  }
  return { customerId, password: directPassword };
};

export const resolveBoursoConnection = ({
  repository,
  userId,
  connectionId = null,
}) => {
  // Trouver ou créer la connexion dans la table `connections`.
  let connection = null;
  if (connectionId) {
    connection = repository.getConnector(connectionId, userId);
    if (!connection) {
      throw boursoError("Connexion BoursoBank introuvable.", {
        status: 404,
        code: "CONNECTION_NOT_FOUND",
      });
    }
  } else {
    connection = repository
      .listConnectors(userId)
      .find((c) => c.provider === BOURSO_PROVIDER);
  }

  // Le connectionId vient du client : il ne doit jamais permettre de
  // réutiliser la connexion d'un autre provider pour la synchro Bourso.
  if (connection && connection.provider !== BOURSO_PROVIDER) {
    throw boursoError(
      "La connexion fournie n'est pas une connexion BoursoBank.",
      { status: 400, code: "INVALID_CONNECTION" },
    );
  }

  if (!connection) {
    connection = repository.createConnector(userId, {
      provider: BOURSO_PROVIDER,
      label: "BoursoBank (Sidecar)",
      status: "active",
      aspspName: "BoursoBank",
      aspspCountry: "FR",
      psuType: "personal",
      metadata: {
        type: "sidecar",
        createdAt: nowIso(),
      },
    });
  } else {
    // L'identifiant client est un secret : il reste exclusivement dans le
    // coffre chiffré, jamais dans les métadonnées de la connexion.
    const metadata = { ...(connection.metadata || {}) };
    for (const key of [
      "customerId",
      "password",
      "credentialsEncrypted",
      "apiKey",
      "apiSecret",
      "privateKey",
    ]) {
      delete metadata[key];
    }
    repository.updateConnector(connection.id, userId, {
      status: "active",
      lastSyncAt: nowIso(),
      lastError: null,
      metadata,
    });
  }

  return connection;
};

export const mapBoursoAccountType = (account = {}) => {
  const kind = String(account.kind || "").toLowerCase();
  const nameUpper = String(account.name || "").toUpperCase();

  if (kind === "loans" || kind === "loan") return "LOAN";
  // Un PEE/PERCO peut être exposé comme un compte de trading ou d'épargne :
  // le libellé prime sur le kind pour ne pas le classer en titres ordinaires.
  if (isEmployeeSavingsLabel(nameUpper)) return "EMPLOYEE_SAVINGS";
  if (kind === "banking") return "CHECKING";
  if (kind === "savings" || kind === "saving") return "SAVINGS";
  if (kind === "trading") {
    return nameUpper.includes("PEA") ? "PEA" : "SECURITIES";
  }
  if (
    nameUpper.includes("LIVRET") ||
    nameUpper.includes("LDDS") ||
    nameUpper.includes("EPARGNE") ||
    nameUpper.includes("ÉPARGNE") ||
    nameUpper.includes("CSL")
  ) {
    return "SAVINGS";
  }
  if (nameUpper.includes("PEA")) return "PEA";
  if (
    nameUpper.includes("ASSURANCE") ||
    nameUpper.includes("VIE") ||
    nameUpper.includes("PER") ||
    nameUpper.includes("CTO") ||
    nameUpper.includes("TITRES")
  ) {
    return "SECURITIES";
  }
  return "CHECKING";
};

/**
 * Synchronise les comptes BoursoBank via le sidecar CLI
 * - Extrait comptes bancaires, livrets, PEA, CTO, Assurance-Vie
 * - Met à jour les comptes dans la table `accounts` (provider: 'bourso-sidecar')
 * - Extrait les positions de titres pour les comptes de trading (PEA/CTO) et les enregistre dans `holdings`
 * - Extrait les transactions historiques complètes et les insère dans `transactions`
 */
export const syncBoursoSidecar = async ({
  repository,
  userId,
  customerId: directCustomerId = null,
  password: directPassword = null,
  pages = 10,
  connectionId = null,
  saveCustomerId = true,
  signal = null,
  onOutput = null,
}) => {
  if (!userId) {
    throw boursoError("user_id requis pour la synchronisation", {
      status: 400,
      code: "USER_REQUIRED",
    });
  }

  const { customerId, password } = resolveBoursoCredentials({
    repository,
    userId,
    customerId: directCustomerId,
    password: directPassword,
  });

  if (saveCustomerId && directCustomerId) {
    saveBoursoCustomerId(repository, userId, customerId);
  }

  const connection = resolveBoursoConnection({
    repository,
    userId,
    connectionId,
  });

  const runId = repository.startSyncRun(userId, connection.id, BOURSO_PROVIDER);
  let accountsSynced = 0;
  let transactionsImported = 0;
  let holdingsSynced = 0;
  const errors = [];
  const seenExternalIds = new Set();
  const today = new Date().toISOString().slice(0, 10);

  try {
    // 1. Lister les comptes via bourso-cli accounts
    const { stdout: accStdout } = await runBoursoCli({
      args: ["accounts"],
      customerId,
      password,
      signal,
      onOutput,
    });

    const rawAccounts = parseAccountsFromOutput(accStdout);
    if (!rawAccounts.length) {
      throw new Error("Aucun compte détecté dans la sortie bourso-cli.");
    }

    for (const rawAcc of rawAccounts) {
      try {
        const accountType = mapBoursoAccountType(rawAcc);
        const kind = String(rawAcc.kind || "").toLowerCase();
        const isTrading = kind === "trading";
        const bankName = String(rawAcc.bankName || "").trim();
        // Les comptes de trading externes (ex. PEE Natixis) ne sont pas gérés
        // par le résumé Bourso : leur solde de la liste des comptes suffit.
        const hasBoursoSummary =
          isTrading && (!bankName || /bourso/i.test(bankName));
        let snapshot = null;
        let snapshotError = null;

        // Le cash d'un compte-titres Bourso est fourni par le résumé de
        // trading. On ne le recalcule jamais à partir du solde et des positions.
        if (hasBoursoSummary) {
          try {
            const { stdout: summaryStdout } = await runBoursoCli({
              args: ["summary", "--account", rawAcc.id],
              customerId,
              password,
              signal,
              onOutput,
            });
            snapshot = extractJsonFromOutput(summaryStdout);
            if (snapshot?.schema !== "bourso-sidecar/trading-summary/v1") {
              throw new Error(
                "Schéma de résumé de trading bourso-cli inattendu.",
              );
            }
            if (
              snapshot?.cash == null ||
              !Number.isFinite(Number(snapshot.cash))
            ) {
              throw new Error(
                "Le résumé de trading bourso-cli ne contient pas de cash valide.",
              );
            }
          } catch (summaryErr) {
            snapshotError = summaryErr;
          }
        }

        // Le solde et le cash doivent venir du même appel : un mouvement entre
        // les deux commandes rendrait la poche de liquidités incohérente.
        // Si le résumé échoue, le cash précédent est effacé : le solde du
        // compte (qui inclut les positions) sert de valeur de repli.
        const summaryBalance = Number(snapshot?.balance);
        const accountBalance = Number.isFinite(summaryBalance)
          ? round2(summaryBalance)
          : rawAcc.balance;

        const syncedAccount = repository.upsertSyncedAccount(userId, {
          provider: BOURSO_PROVIDER,
          externalId: `bourso-${rawAcc.id}`,
          connectionId: connection.id,
          name: decodeHtmlEntities(rawAcc.name),
          type: accountType,
          currency: "EUR",
          balance: accountBalance,
          cashBalance: snapshot ? round2(Number(snapshot.cash)) : null,
          lastSyncAt: nowIso(),
          metadata: {
            boursoId: rawAcc.id,
            kind: rawAcc.kind,
            bankName: rawAcc.bankName,
          },
        });

        accountsSynced++;
        seenExternalIds.add(`bourso-${rawAcc.id}`);
        repository.saveSnapshot(
          userId,
          syncedAccount.id,
          today,
          accountBalance,
          "EUR",
          BOURSO_PROVIDER,
        );

        // 2. Si compte de trading Bourso (PEA / CTO) : importer les positions
        //    depuis le résumé. Une erreur de résumé efface le cash précédent.
        if (hasBoursoSummary) {
          if (snapshotError) {
            errors.push({
              accountId: rawAcc.id,
              name: rawAcc.name,
              step: "summary",
              error: snapshotError.message,
            });
          } else {
            try {
              if (!Array.isArray(snapshot.positions)) {
                throw new Error(
                  "Le résumé de trading bourso-cli ne contient pas de liste de positions.",
                );
              }

              const seenHoldingIds = new Set();

              for (const position of snapshot.positions) {
                const qty = Number(position?.quantity?.value) || 0;
                if (qty <= 0) continue;
                const lastPrice = Number(position?.last?.value) || 0;
                const buyingPrice = Number(position?.buyingPrice?.value) || 0;
                const amount =
                  Number(position?.amount?.value) || qty * lastPrice;
                const costBasis = buyingPrice > 0 ? buyingPrice * qty : null;
                const rawSymbol = String(position?.symbol || "").trim();
                const yahooTicker = convertBoursoSymbolToYahoo(rawSymbol);

                const holding = repository.upsertHolding(
                  userId,
                  syncedAccount.id,
                  {
                    isin: /^[A-Z]{2}[A-Z0-9]{10}$/i.test(rawSymbol)
                      ? rawSymbol.toUpperCase()
                      : null,
                    ticker: yahooTicker || rawSymbol || null,
                    name: decodeHtmlEntities(
                      position?.label || rawSymbol || "Position Bourso",
                    ),
                    quantity: qty,
                    costBasis,
                    price: lastPrice,
                    value: amount,
                    assetClass: "EQUITY",
                  },
                );
                seenHoldingIds.add(holding.id);
                holdingsSynced++;
              }

              // Réconciliation : une position absente du résumé a été vendue.
              // On ne supprime qu'après un résumé réussi.
              for (const existing of repository.listHoldings(
                syncedAccount.id,
                userId,
              )) {
                if (!seenHoldingIds.has(existing.id)) {
                  repository.deleteHolding(
                    existing.id,
                    syncedAccount.id,
                    userId,
                  );
                }
              }
            } catch (posErr) {
              errors.push({
                accountId: rawAcc.id,
                name: rawAcc.name,
                step: "positions",
                error: posErr.message,
              });
            }
          }
        }

        // 3. Si compte bancaire (Courant) : extraire les transactions
        if (kind === "banking") {
          try {
            const { stdout: txStdout } = await runBoursoCli({
              args: [
                "transactions",
                "--account",
                rawAcc.id,
                "--pages",
                String(Math.min(Math.max(pages, 1), 50)),
                "--format",
                "csv",
              ],
              customerId,
              password,
              signal,
              onOutput,
            });
            const txCsv = extractCsvFromOutput(txStdout, "date,");
            const parsedTx = parseCsvText(txCsv);

            const items = parsedTx.rows.map((row) => {
              let dateOp = (row.date || row.date_op || "").trim();
              let dateVal = (row.value_date || row.valueDate || "").trim();
              const ref = (row.reference || "").trim();
              const label = decodeHtmlEntities(row.label || "");

              // 1. Extraire la date réelle encodée dans l'ObjectId MongoDB de BoursoBank
              let refIso = null;
              let refTimestamp = null;
              if (ref && /^[0-9a-f]{24}$/i.test(ref)) {
                refTimestamp = parseInt(ref.substring(0, 8), 16) * 1000;
                const refDate = new Date(refTimestamp);
                if (
                  !isNaN(refDate.getTime()) &&
                  refDate.getFullYear() >= 2010 &&
                  refDate.getFullYear() <= 2040
                ) {
                  refIso = refDate.toISOString().split("T")[0];
                }
              }

              // 2. Extraire la date de carte bancaire si présente dans le libellé
              let labelDateIso = null;
              const cardDateMatch = label.match(
                /(?:CARTE|Carte|Avoir|AVOIR|Retrait|RETRAIT)\s+(\d{2})\/(\d{2})\/(\d{2,4})/,
              );
              if (cardDateMatch) {
                const day = cardDateMatch[1];
                const month = cardDateMatch[2];
                let year = cardDateMatch[3];
                if (year.length === 2) year = `20${year}`;
                labelDateIso = `${year}-${month}-${day}`;
              }

              // 3. bourso-cli attribue par défaut la date du jour (chrono::Utc::now())
              // si l'en-tête de section n'a pas pu être lu.
              // Si la date opération est absente, ou si elle est égale à aujourd'hui alors que
              // l'opération date d'avant, ou si l'écart dépasse 30 jours, on utilise refIso.
              const todayIso = new Date().toISOString().split("T")[0];
              if (!dateOp || (dateOp === todayIso && refIso && refIso !== todayIso)) {
                if (refIso) {
                  dateOp = refIso;
                } else if (labelDateIso) {
                  dateOp = labelDateIso;
                }
              } else if (refIso && refTimestamp) {
                const opTimestamp = new Date(dateOp).getTime();
                const diffDays = Math.abs(opTimestamp - refTimestamp) / (24 * 3600 * 1000);
                if (diffDays > 30) {
                  dateOp = refIso;
                }
              }

              if (!dateVal && labelDateIso) {
                dateVal = labelDateIso;
              } else if (!dateVal && refIso) {
                dateVal = refIso;
              }

              return {
                externalId: ref || null,
                dedupKey: ref
                  ? `bourso:${ref}`
                  : `bourso:${rawAcc.id}:${dateOp}:${label}:${row.amount}:${row.balance}`,
                date: dateOp,
                valueDate: dateVal || null,
                amount: Number(row.amount) || 0,
                currency: row.currency || "EUR",
                label,
                category: decodeHtmlEntities(row.category || "") || null,
              };
            });

            const inserted = repository.insertTransactions(
              userId,
              syncedAccount.id,
              BOURSO_PROVIDER,
              items,
            );
            transactionsImported += inserted;

            // Nettoyage automatique des autorisations en cours remplacées par un débit réel
            repository.cleanAuthorizationDuplicates(syncedAccount.id, userId);
          } catch (txErr) {
            console.warn(`Transactions non extraites pour le compte ${rawAcc.name}:`, txErr.message);
            errors.push({
              accountId: rawAcc.id,
              name: rawAcc.name,
              step: "transactions",
              error: txErr.message,
            });
          }
        }
      } catch (accErr) {
        errors.push({ accountId: rawAcc.id, name: rawAcc.name, error: accErr.message });
      }
    }

    // Comme BNP et Fortuneo, le sidecar BoursoBank remplace Enable Banking
    // pour cette banque : les comptes DSP2 déjà importés sont archivés pour
    // éviter les doublons dans la synthèse.
    if (accountsSynced > 0) {
      markSidecarPriority({
        repository,
        userId,
        bankKey: "bourso",
        sidecarConnectionId: connection.id,
        archiveAccounts: true,
      });
    }

    const archivedAccounts =
      errors.length === 0
        ? archiveMissingSidecarAccounts({
            repository,
            userId,
            provider: BOURSO_PROVIDER,
            connectionId: connection.id,
            seenExternalIds,
          })
        : 0;

    repository.finishSyncRun(runId, {
      status: errors.length > 0 ? "partial" : "success",
      accountsSynced,
      transactionsImported,
      errors: errors.length > 0 ? errors : null,
    });

    return {
      status: "OK",
      accountsSynced,
      transactionsImported,
      holdingsSynced,
      archivedAccounts,
      errors,
      connection: repository.getConnector(connection.id, userId),
    };
  } catch (err) {
    repository.finishSyncRun(runId, {
      status: "error",
      accountsSynced,
      transactionsImported,
      errors: [{ error: err.message }],
    });
    repository.updateConnector(connection.id, userId, {
      status: "error",
      lastError: err.message,
    });
    throw err;
  }
};

// ─── Jobs de synchronisation BoursoBank ────────────────────────────────────
// Le CLI peut attendre une validation dans l'application mobile (MFA). La
// requête HTTP ne doit donc pas rester ouverte : on renvoie un jobId et le
// client interroge son état. Quand bourso-cli affiche un QR code dans le
// terminal, on le capture et on l'expose au client pour qu'il le scanne.

const BOURSO_JOB_TTL_MS = 15 * 60 * 1000;
const BOURSO_ACTIVE_STATUSES = new Set(["PENDING", "running", "mfa_required"]);
const BOURSO_MFA_PATTERN =
  /(open the BoursoBank app and validate|attente de la notification|scan the latest qr code)/i;
const BOURSO_QR_LINE = /^(?=.*[\u2588\u2580\u2584])[\u2588\u2580\u2584 ]{12,}$/;
const boursoJobs = new Map();
const activeBoursoJobsByUser = new Map();

const detectBoursoMfa = (text) => BOURSO_MFA_PATTERN.test(String(text || ""));

/**
 * bourso-cli imprime le QR code de validation en Unicode (Dense1x2) sur
 * stdout, entre des lignes de log. On isole le dernier bloc de lignes qui ne
 * contient que des blocs pleins, des demi-blocs et des espaces.
 */
export const extractBoursoQrCode = (text) => {
  const lines = String(text || "").split(/\r?\n/);
  let best = [];
  let current = [];
  for (const line of lines) {
    const candidate = line.replace(/\r/g, "");
    if (candidate.length >= 12 && BOURSO_QR_LINE.test(candidate)) {
      current.push(candidate);
    } else {
      if (current.length > best.length) best = current;
      current = [];
    }
  }
  if (current.length > best.length) best = current;
  if (best.length < 8) return null;
  const width = Math.max(...best.map((line) => line.length));
  return best.map((line) => line.padEnd(width, " ")).join("\n");
};

const pruneBoursoJobs = () => {
  const cutoff = Date.now() - BOURSO_JOB_TTL_MS;
  for (const [jobId, job] of boursoJobs) {
    if (BOURSO_ACTIVE_STATUSES.has(job.status)) continue;
    const updatedAt = Date.parse(job.updatedAt);
    if (!Number.isFinite(updatedAt) || updatedAt < cutoff) {
      boursoJobs.delete(jobId);
    }
  }
};

const executeBoursoJob = async ({
  job,
  repository,
  userId,
  connection,
  customerId,
  password,
  pages,
}) => {
  try {
    if (job.cancelled) {
      job.status = "cancelled";
      job.code = "CANCELLED";
      job.error = "Synchronisation BoursoBank annulée.";
      job.message = job.error;
      return;
    }
    job.status = "running";
    job.message = "Synchronisation BoursoBank en cours...";
    job.updatedAt = nowIso();

    const result = await syncBoursoSidecar({
      repository,
      userId,
      connectionId: connection.id,
      customerId,
      password,
      pages,
      saveCustomerId: false,
      signal: job.controller.signal,
      onOutput: (text, stream) => {
        if (job.cancelled) return;
        if (stream === "stdout") {
          const qrCode = extractBoursoQrCode(text);
          if (qrCode && qrCode !== job.qrCode) {
            job.qrCode = qrCode;
            job.updatedAt = nowIso();
            if (job.status === "running") {
              job.status = "mfa_required";
              job.message =
                "Scannez le QR code avec l'application BoursoBank, puis validez la connexion.";
              job.updatedAt = nowIso();
            }
          }
        }
        if (
          (job.status === "running" || job.status === "mfa_required") &&
          detectBoursoMfa(text) &&
          !job.qrCode
        ) {
          job.status = "mfa_required";
          job.message =
            "Validez la connexion dans l'application BoursoBank. Le dashboard attend.";
          job.updatedAt = nowIso();
        }
      },
    });

    job.result = result;
    if (job.cancelled) {
      job.status = "cancelled";
      job.code = "CANCELLED";
      job.error = "Synchronisation BoursoBank annulée.";
      job.message = job.error;
    } else {
      job.status = "success";
      job.code = null;
      job.error = null;
      job.message = "Synchronisation BoursoBank terminée.";
    }
  } catch (error) {
    if (job.cancelled) {
      job.status = "cancelled";
      job.code = "CANCELLED";
      job.error = "Synchronisation BoursoBank annulée.";
    } else {
      job.status = "error";
      job.code = error.code || "BOURSO_SYNC_ERROR";
      job.error = error.message;
    }
    job.message = job.error;
  } finally {
    job.qrCode = null;
    job.updatedAt = nowIso();
    activeBoursoJobsByUser.delete(userId);
  }
};

export const startBoursoSidecarSync = ({
  repository,
  userId,
  customerId = null,
  password = null,
  pages = 10,
  connectionId = null,
  saveCustomerId = true,
}) => {
  if (!userId) {
    throw boursoError("user_id requis pour la synchronisation", {
      status: 400,
      code: "USER_REQUIRED",
    });
  }

  pruneBoursoJobs();
  const { customerId: resolvedCustomerId, password: secret } =
    resolveBoursoCredentials({
      repository,
      userId,
      customerId,
      password,
    });

  if (saveCustomerId && customerId) {
    saveBoursoCustomerId(repository, userId, resolvedCustomerId);
  }

  if (activeBoursoJobsByUser.has(userId)) {
    throw boursoError(
      "Une synchronisation BoursoBank est déjà en cours pour ce profil.",
      { status: 409, code: "JOB_ALREADY_RUNNING" },
    );
  }

  const connection = resolveBoursoConnection({
    repository,
    userId,
    connectionId,
  });
  const job = {
    id: randomUUID(),
    userId,
    status: "PENDING",
    message: "Synchronisation BoursoBank en attente...",
    result: null,
    error: null,
    code: null,
    qrCode: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    cancelled: false,
    controller: new AbortController(),
  };

  boursoJobs.set(job.id, job);
  activeBoursoJobsByUser.set(userId, job.id);

  void executeBoursoJob({
    job,
    repository,
    userId,
    connection,
    customerId: resolvedCustomerId,
    password: secret,
    pages,
  }).catch((error) => {
    console.error("❌ Job BoursoBank inattendu:", error);
    job.status = "error";
    job.code = "BOURSO_SYNC_ERROR";
    job.error = error.message;
    job.message = error.message;
    job.updatedAt = nowIso();
    activeBoursoJobsByUser.delete(userId);
  });

  return { jobId: job.id, status: "PENDING" };
};

export const getBoursoJob = (userId, jobId) => {
  const job = boursoJobs.get(String(jobId || ""));
  if (!job || job.userId !== userId) return null;
  return {
    jobId: job.id,
    status: job.status,
    message: job.message,
    result: job.result,
    error: job.error,
    code: job.code,
    qrCode: job.qrCode,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
};

export const cancelBoursoJob = (userId, jobId) => {
  const job = boursoJobs.get(String(jobId || ""));
  if (!job || job.userId !== userId) {
    throw boursoError("Tâche de synchronisation BoursoBank introuvable.", {
      status: 404,
      code: "JOB_NOT_FOUND",
    });
  }
  if (!BOURSO_ACTIVE_STATUSES.has(job.status)) {
    return { accepted: false, cancelled: false };
  }
  job.cancelled = true;
  job.message = "Annulation de la synchronisation BoursoBank...";
  job.updatedAt = nowIso();
  job.controller.abort();
  return { accepted: true, cancelled: true };
};
