import "./shims";
import { spawn, spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { MageRepository } from "../server/services/mageRepository.js";
import {
  getBnpJob,
  resetBnpJobsForTests,
  startBnpSidecarSync,
  submitBnpMfa,
} from "../server/services/bnpSidecarService.js";
import {
  getFortuneoJob,
  resetFortuneoJobsForTests,
  startFortuneoSidecarSync,
  submitFortuneoOtp,
} from "../server/services/fortuneoSidecarService.js";
import {
  cancelBoursoJob,
  getBoursoJob,
  runBoursoCli,
  startBoursoSidecarSync,
} from "../server/services/boursoSidecarService.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const BRIDGE_PATH = path.join(REPO_ROOT, "deploy/sidecars/bridge/server.py");
const PYTHON_AVAILABLE =
  spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;
const API_KEY = "sidecar-e2e-test-key-0123456789abcdef012345";
const BNP_USER = "E2eBnpHttp";
const BNP_CUSTOMER = "12345678";
const BNP_PASSWORD = "654321";
const FORTUNEO_USER = "E2eFortuneoHttp";
const FORTUNEO_LOGIN = "client-fortuneo-e2e";
const FORTUNEO_PASSWORD = "mot-de-passe-fortuneo-e2e";
const FORTUNEO_OTP = "654321";
const BOURSO_USER = "E2eBoursoHttp";
const BOURSO_CUSTOMER = "12345678";
const BOURSO_PASSWORD = "mot-de-passe-bourso-e2e";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Bridge = {
  baseUrl: string;
  logs: () => string;
  stop: () => Promise<void>;
};

const activeBridges: Bridge[] = [];
const tempDirs: string[] = [];
let originalEnv = new Map<string, string | undefined>();
let activeBoursoJobId: string | null = null;

const SIDECAR_ENV_KEYS = [
  "BNP_SIDECAR_URL",
  "BNP_SIDECAR_API_KEY",
  "BNP_CLI_PATH",
  "BNP_TIMEOUT_MS",
  "BNP_MFA_TIMEOUT_SECONDS",
  "FORTUNEO_SIDECAR_URL",
  "FORTUNEO_SIDECAR_API_KEY",
  "FORTUNEO_CLI_PATH",
  "FORTUNEO_TIMEOUT_MS",
  "FORTUNEO_OTP_TIMEOUT_SECONDS",
  "BOURSO_SIDECAR_URL",
  "BOURSO_SIDECAR_API_KEY",
  "BOURSO_CLI_PATH",
  "BOURSO_TIMEOUT_MS",
  "BOURSO_MAX_OUTPUT_BYTES",
];

beforeEach(() => {
  originalEnv = new Map();
  for (const key of SIDECAR_ENV_KEYS) {
    originalEnv.set(key, process.env[key]);
    delete process.env[key];
  }
});

const setEnv = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

const restoreEnv = () => {
  for (const [key, value] of originalEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  originalEnv = new Map();
};

const makeTempDir = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mage-e2e-"));
  tempDirs.push(directory);
  return directory;
};

const writeCli = (directory: string, name: string, source: string) => {
  const cliPath = path.join(directory, name);
  fs.writeFileSync(cliPath, source, { mode: 0o755 });
  return cliPath;
};

const startBridge = async (
  bank: "bnp" | "fortuneo" | "bourso",
  cliPath: string,
): Promise<Bridge> => {
  const envKey = {
    bnp: "BNP_CLI_PATH",
    fortuneo: "FORTUNEO_CLI_PATH",
    bourso: "BOURSO_CLI_PATH",
  }[bank];
  const child = spawn("python3", [BRIDGE_PATH], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      SIDECAR_BANK: bank,
      SIDECAR_API_KEY: API_KEY,
      SIDECAR_HOST: "127.0.0.1",
      SIDECAR_PORT: "0",
      [envKey]: cliPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });
  const deadline = Date.now() + 8000;
  let port = 0;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Le pont sidecar s'est arrêté: ${stderr}`);
    }
    const match = stderr.match(/en écoute sur [^:]+:(\d+)/);
    if (match) {
      port = Number(match[1]);
      break;
    }
    await sleep(40);
  }
  if (!port) {
    child.kill("SIGKILL");
    throw new Error(`Port du pont sidecar introuvable: ${stderr}`);
  }
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) return;
      await sleep(50);
    }
    child.kill("SIGKILL");
  };
  const bridge: Bridge = {
    baseUrl: `http://127.0.0.1:${port}`,
    logs: () => `${stdout}\n${stderr}`,
    stop,
  };
  activeBridges.push(bridge);
  return bridge;
};

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 8000,
  label = "condition",
) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`Délai dépassé: ${label}`);
};

const fakeBnpCli = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const fail = (code, message) => {
    console.error(JSON.stringify({ error: { code, message } }));
    process.exit(4);
  };
  const password = input.trim();
  if (process.env.SIDECAR_API_KEY || process.env.BNP_PASSWORD) {
    return fail("ENV_LEAK", "secret d'environnement transmis au CLI");
  }
  if (args.some((arg) => arg.includes(password) || arg.includes("12345678"))) {
    return fail("ARGV_LEAK", "secret transmis en argv");
  }
  if (process.env.BNP_CUSTOMER_ID !== "12345678") {
    return fail("CUSTOMER_MISSING", "numéro client absent");
  }
  const dirIndex = args.indexOf("--mfa-dir");
  const dir = dirIndex >= 0 ? args[dirIndex + 1] : "";
  if (!dir) return fail("MFA_DIR_MISSING", "répertoire MFA absent");
  if ((fs.statSync(dir).mode & 0o777) !== 0o700) {
    return fail("UNSAFE_DIR", "répertoire MFA non privé");
  }
  const requestPath = path.join(dir, "mfa-request.json");
  fs.writeFileSync(requestPath, JSON.stringify({
    schema: "bnp-sidecar/mfa-request/v1",
    id: "req-e2e",
    kind: "sms",
    page: { host: "mabanque.bnpparibas", path: "/validation", queryKeys: [] },
    codeRequired: true,
    actions: []
  }), { mode: 0o600, flag: "wx" });
  if ((fs.statSync(requestPath).mode & 0o777) !== 0o600) {
    return fail("UNSAFE_FILE", "fichier MFA non privé");
  }
  const responsePath = path.join(dir, "mfa-response.json");
  const deadline = Date.now() + 8000;
  const wait = () => {
    if (Date.now() > deadline) return fail("MFA_TIMEOUT", "délai MFA dépassé");
    if (!fs.existsSync(responsePath)) return setTimeout(wait, 30);
    const response = JSON.parse(fs.readFileSync(responsePath, "utf8"));
    if (response.id !== "req-e2e") return setTimeout(wait, 30);
    if (response.code !== "123456") {
      return fail(
        "AUTH_FAILED",
        "Code " + response.code + " refuse pour " + process.env.BNP_CUSTOMER_ID + " (secret " + password + ")"
      );
    }
    process.stdout.write(JSON.stringify({
      schema: "bnp-sidecar/export/v1",
      source: "direct",
      status: "ok",
      accounts: [{
        uid: "checking-e2e",
        externalId: "bnp_e2e_checking",
        name: "Compte BNP E2E",
        product: "Compte courant",
        kind: "banking",
        currency: "EUR",
        balance: 1500.25,
        availableBalance: 1400.25,
        iban: null,
        transactions: [{
          id: "tx-e2e",
          dedupKey: "bnp:checking-e2e:tx-e2e",
          bookingDate: "2026-12-01",
          valueDate: "2026-12-01",
          amount: -12.5,
          currency: "EUR",
          description: "Achat BNP E2E"
        }]
      }],
      errors: []
    }));
  };
  wait();
});
`;

const fakeFortuneoCli = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const args = process.argv.slice(2);
  const fail = (code, message) => {
    console.error(JSON.stringify({ error: { code, message } }));
    process.exit(4);
  };
  if (process.env.SIDECAR_API_KEY) {
    return fail("ENV_LEAK", "clé API transmise au CLI");
  }
  if (process.env.FORTUNEO_LOGIN !== "client-fortuneo-e2e") {
    return fail("LOGIN_MISSING", "identifiant absent");
  }
  if (input.trim() !== "mot-de-passe-fortuneo-e2e") {
    return fail("AUTH_FAILED", "mot de passe absent ou invalide");
  }
  const dirIndex = args.indexOf("--otp-broker-dir");
  const dir = dirIndex >= 0 ? args[dirIndex + 1] : "";
  if (!dir) return fail("OTP_DIR_MISSING", "répertoire OTP absent");
  if ((fs.statSync(dir).mode & 0o777) !== 0o700) {
    return fail("UNSAFE_DIR", "répertoire OTP non privé");
  }
  const requestPath = path.join(dir, "otp-request.json");
  fs.writeFileSync(requestPath, JSON.stringify({
    schema: "fortuneo-sidecar/otp-request/v1",
    id: "otp-e2e",
    kind: "sms",
    label: "Code reçu par SMS",
    codeRequired: true
  }), { mode: 0o600, flag: "wx" });
  const responsePath = path.join(dir, "otp-response.json");
  const deadline = Date.now() + 8000;
  const wait = () => {
    if (Date.now() > deadline) return fail("OTP_TIMEOUT", "délai OTP dépassé");
    if (!fs.existsSync(responsePath)) return setTimeout(wait, 30);
    const response = JSON.parse(fs.readFileSync(responsePath, "utf8"));
    if (response.id !== "otp-e2e") return setTimeout(wait, 30);
    if (response.code !== "654321") return fail("AUTH_FAILED", "code SMS incorrect");
    process.stdout.write(JSON.stringify({
      schema: "fortuneo-sidecar/export/v1",
      status: "ok",
      accounts: [{
        id: "fortuneo-e2e-1",
        label: "Compte Fortuneo E2E",
        kind: "banking",
        type: "checking",
        typeLabel: "Compte courant",
        balance: 500,
        currency: "EUR",
        transactions: [{
          id: "ftx-e2e",
          dedupKey: "fortuneo:fortuneo-e2e-1:ftx-e2e",
          date: "2026-12-02",
          amount: -20,
          currency: "EUR",
          label: "Achat Fortuneo E2E"
        }],
        positions: []
      }],
      errors: []
    }));
  };
  wait();
});
`;

const fakeBoursoCli = (releaseMarkerPath: string, pidFilePath: string) => `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const releaseMarker = ${JSON.stringify(releaseMarkerPath)};
const pidFile = ${JSON.stringify(pidFilePath)};
const command = process.argv[2];
const fail = (code, message) => {
  console.error(JSON.stringify({ error: { code, message } }));
  process.exit(4);
};
if (process.env.SIDECAR_API_KEY) fail("ENV_LEAK", "clé API transmise");
const settingsPath = path.join(process.env.HOME, ".bourso", "settings.json");
if (!fs.existsSync(settingsPath)) fail("SETTINGS_MISSING", "settings absent");
if ((fs.statSync(settingsPath).mode & 0o777) !== 0o600) {
  fail("UNSAFE_SETTINGS", "settings non privé");
}
const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
if (settings.clientId !== "12345678" || settings.password !== "mot-de-passe-bourso-e2e") {
  fail("SETTINGS_INVALID", "identifiants absents");
}
if (command === "accounts") {
  fs.writeFileSync(pidFile, String(process.pid));
  process.stderr.write("To validate your identity, please open the BoursoBank app and validate the login request.\\n");
  const deadline = Date.now() + 8000;
  const wait = () => {
    if (fs.existsSync(releaseMarker)) {
      console.log([
        "Account {",
        '    id: "acc_e2e",',
        '    name: "Compte Bourso E2E",',
        "    balance: 987.65,",
        '    bank_name: "BoursoBank",',
        "    kind: Banking,",
        "}"
      ].join("\\n"));
      process.exit(0);
    }
    if (Date.now() > deadline) {
      fail("RELEASE_TIMEOUT", "marqueur de libération absent");
    }
    setTimeout(wait, 30);
  };
  wait();
} else if (command === "transactions") {
  console.log("date,date_op,label,amount,currency,category,reference,balance");
  console.log("2026-12-02,2026-12-02,Achat Bourso E2E,-25.00,EUR,Test,ref-e2e,962.65");
  process.exit(0);
} else if (command === "summary") {
  const qr = Array.from({ length: 10 }, (_, i) =>
    i % 2 === 0 ? "█▀▄█▀▄█▀▄█▀▄█▀▄█" : "█▄▀█▄▀█▄▀█▄▀█▄▀█"
  ).join("\\n");
  console.log(qr);
  process.stderr.write("Please scan the latest QR code in your BoursoBank app to validate the login request.\\n");
  setTimeout(() => {
    console.log("summary ok");
    process.exit(0);
  }, 900);
} else {
  fail("UNEXPECTED_COMMAND", "commande inattendue");
}
`;

afterEach(async () => {
  if (activeBoursoJobId) {
    try {
      cancelBoursoJob(BOURSO_USER, activeBoursoJobId);
    } catch {
      // La tâche peut déjà être terminée.
    }
    activeBoursoJobId = null;
    await sleep(150);
  }
  for (const bridge of activeBridges.splice(0)) {
    await bridge.stop();
  }
  resetBnpJobsForTests();
  resetFortuneoJobsForTests();
  restoreEnv();
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const createRepository = () => {
  const db = new Database(":memory:");
  initializeMageSchema(db);
  return new MageRepository(db) as any;
};

describe.runIf(PYTHON_AVAILABLE)(
  "bout en bout : client HTTP de l'application, pont réel et faux CLI",
  () => {
    it(
      "synchronise BNP avec validation forte via le pont",
      async () => {
        const directory = makeTempDir();
        const bridge = await startBridge(
          "bnp",
          writeCli(directory, "bnp-direct", fakeBnpCli),
        );
        setEnv({
          BNP_SIDECAR_URL: bridge.baseUrl,
          BNP_SIDECAR_API_KEY: API_KEY,
          BNP_CLI_PATH: "/chemin/inexistant/bnp-direct",
        });
        const repository = createRepository();
        const started = startBnpSidecarSync({
          repository,
          userId: BNP_USER,
          customerId: BNP_CUSTOMER,
          password: BNP_PASSWORD,
          saveCustomerId: true,
        });

        await waitFor(
          () => getBnpJob(BNP_USER, started.jobId)?.status === "mfa_required",
          8000,
          "challenge BNP via le pont",
        );
        const waiting = getBnpJob(BNP_USER, started.jobId);
        expect(waiting?.challenge).toMatchObject({
          kind: "sms",
          codeRequired: true,
          page: { host: "mabanque.bnpparibas", path: "/validation" },
        });
        expect(waiting?.challenge).not.toHaveProperty("id");

        const submitted = await submitBnpMfa(BNP_USER, started.jobId, {
          code: "123456",
        });
        expect(submitted).toMatchObject({
          accepted: true,
          jobId: started.jobId,
        });

        await waitFor(
          () => {
            const status = getBnpJob(BNP_USER, started.jobId)?.status;
            return status === "success" || status === "error";
          },
          8000,
          "fin du job BNP via le pont",
        );
        const finished = getBnpJob(BNP_USER, started.jobId);
        expect(finished?.status).toBe("success");
        expect(finished?.error).toBeNull();
        expect(finished?.result).toMatchObject({
          accountsSynced: 1,
          transactionsImported: 1,
        });
        const accounts = repository.listAccounts(BNP_USER);
        expect(accounts).toHaveLength(1);
        expect(accounts[0].name).toBe("Compte BNP E2E");

        await bridge.stop();
        const logs = bridge.logs();
        expect(logs).not.toContain(API_KEY);
        expect(logs).not.toContain(BNP_PASSWORD);
        expect(logs).not.toContain(BNP_CUSTOMER);
      },
      15000,
    );

    it(
      "synchronise Fortuneo avec code SMS via le pont",
      async () => {
        const directory = makeTempDir();
        const bridge = await startBridge(
          "fortuneo",
          writeCli(directory, "fortuneo-sidecar", fakeFortuneoCli),
        );
        setEnv({
          FORTUNEO_SIDECAR_URL: bridge.baseUrl,
          FORTUNEO_SIDECAR_API_KEY: API_KEY,
          FORTUNEO_CLI_PATH: "/chemin/inexistant/fortuneo-sidecar",
        });
        const repository = createRepository();
        const started = startFortuneoSidecarSync({
          repository,
          userId: FORTUNEO_USER,
          login: FORTUNEO_LOGIN,
          password: FORTUNEO_PASSWORD,
          saveLogin: true,
        });

        await waitFor(
          () =>
            getFortuneoJob(FORTUNEO_USER, started.jobId)?.status ===
            "otp_required",
          8000,
          "challenge Fortuneo via le pont",
        );
        const waiting = getFortuneoJob(FORTUNEO_USER, started.jobId);
        expect(waiting?.challenge).toMatchObject({
          kind: "sms",
          label: "Code reçu par SMS",
          codeRequired: true,
        });

        const submitted = await submitFortuneoOtp(
          FORTUNEO_USER,
          started.jobId,
          { code: FORTUNEO_OTP },
        );
        expect(submitted).toMatchObject({
          accepted: true,
          jobId: started.jobId,
        });

        await waitFor(
          () => {
            const status = getFortuneoJob(FORTUNEO_USER, started.jobId)?.status;
            return status === "success" || status === "error";
          },
          8000,
          "fin du job Fortuneo via le pont",
        );
        const finished = getFortuneoJob(FORTUNEO_USER, started.jobId);
        expect(finished?.status).toBe("success");
        expect(finished?.error).toBeNull();
        expect(finished?.result).toMatchObject({
          accountsSynced: 1,
          transactionsImported: 1,
        });
        const accounts = repository.listAccounts(FORTUNEO_USER);
        expect(accounts).toHaveLength(1);
        expect(accounts[0].name).toBe("Compte Fortuneo E2E");

        await bridge.stop();
        const logs = bridge.logs();
        expect(logs).not.toContain(API_KEY);
        expect(logs).not.toContain(FORTUNEO_PASSWORD);
        expect(logs).not.toContain(FORTUNEO_LOGIN);
      },
      15000,
    );

    it(
      "synchronise BoursoBank en notification seule et relaie le QR code via le pont",
      async () => {
        const directory = makeTempDir();
        const releaseMarker = path.join(directory, "release-accounts");
        const pidFile = path.join(directory, "bourso-notify.pid");
        const bridge = await startBridge(
          "bourso",
          writeCli(
            directory,
            "bourso-cli",
            fakeBoursoCli(releaseMarker, pidFile),
          ),
        );
        setEnv({
          BOURSO_SIDECAR_URL: bridge.baseUrl,
          BOURSO_SIDECAR_API_KEY: API_KEY,
          BOURSO_CLI_PATH: "/chemin/inexistant/bourso-cli",
        });
        const repository = createRepository();
        const started = startBoursoSidecarSync({
          repository,
          userId: BOURSO_USER,
          customerId: BOURSO_CUSTOMER,
          password: BOURSO_PASSWORD,
          saveCustomerId: true,
          pages: 1,
        });
        activeBoursoJobId = started.jobId;

        await waitFor(
          () => {
            const status = getBoursoJob(BOURSO_USER, started.jobId)?.status;
            return (
              status === "mfa_required" ||
              status === "success" ||
              status === "error"
            );
          },
          8000,
          "validation mobile BoursoBank via le pont",
        );
        const waiting = getBoursoJob(BOURSO_USER, started.jobId);
        expect(waiting?.status).toBe("mfa_required");
        expect(waiting?.qrCode).toBeNull();
        expect(waiting?.message).toContain(
          "Validez la connexion dans l'application BoursoBank",
        );
        fs.writeFileSync(releaseMarker, "release");

        await waitFor(
          () => {
            const status = getBoursoJob(BOURSO_USER, started.jobId)?.status;
            return status === "success" || status === "error";
          },
          8000,
          "fin du job BoursoBank via le pont",
        );
        const finished = getBoursoJob(BOURSO_USER, started.jobId);
        if (finished?.status === "success" || finished?.status === "error") {
          activeBoursoJobId = null;
        }
        expect(finished?.status).toBe("success");
        expect(finished?.error).toBeNull();
        expect(finished?.result).toMatchObject({
          accountsSynced: 1,
          transactionsImported: 1,
        });
        const accounts = repository.listAccounts(BOURSO_USER);
        expect(accounts).toHaveLength(1);
        expect(accounts[0].name).toBe("Compte Bourso E2E");

        const outputs: string[] = [];
        const qrResult = await runBoursoCli({
          args: ["summary", "--account", "acc_e2e"],
          customerId: BOURSO_CUSTOMER,
          password: BOURSO_PASSWORD,
          onOutput: (text: string) => {
            outputs.push(text);
          },
        });
        expect(qrResult.stdout).toContain("summary ok");
        expect(outputs.some((text) => text.includes("█"))).toBe(true);
        expect(
          outputs.some((text) => /open the BoursoBank app and validate/i.test(text)),
        ).toBe(false);

        await bridge.stop();
        const logs = bridge.logs();
        expect(logs).not.toContain(API_KEY);
        expect(logs).not.toContain(BOURSO_PASSWORD);
        expect(logs).not.toContain(BOURSO_CUSTOMER);
      },
      20000,
    );

    it(
      "propage une erreur CLI BNP et rédige les secrets via le pont",
      async () => {
        const directory = makeTempDir();
        const bridge = await startBridge(
          "bnp",
          writeCli(directory, "bnp-direct", fakeBnpCli),
        );
        setEnv({
          BNP_SIDECAR_URL: bridge.baseUrl,
          BNP_SIDECAR_API_KEY: API_KEY,
          BNP_CLI_PATH: "/chemin/inexistant/bnp-direct",
        });
        const repository = createRepository();
        const userId = "E2eBnpErrorHttp";
        const started = startBnpSidecarSync({
          repository,
          userId,
          customerId: BNP_CUSTOMER,
          password: BNP_PASSWORD,
          saveCustomerId: false,
        });

        await waitFor(
          () => getBnpJob(userId, started.jobId)?.status === "mfa_required",
          8000,
          "challenge BNP avant erreur CLI",
        );
        const submitted = await submitBnpMfa(userId, started.jobId, {
          code: "000000",
        });
        expect(submitted).toMatchObject({
          accepted: true,
          jobId: started.jobId,
        });

        await waitFor(
          () => {
            const status = getBnpJob(userId, started.jobId)?.status;
            return status === "success" || status === "error";
          },
          8000,
          "erreur CLI BNP via le pont",
        );
        const failed = getBnpJob(userId, started.jobId);
        expect(failed?.status).toBe("error");
        expect(failed?.code).toBe("AUTH_FAILED");
        expect(failed?.error).toContain("***");
        expect(failed?.error?.match(/\*\*\*/g)?.length).toBeGreaterThanOrEqual(3);
        expect(failed?.error).not.toContain(BNP_PASSWORD);
        expect(failed?.error).not.toContain(BNP_CUSTOMER);
        expect(failed?.error).not.toContain("000000");
        expect(repository.listAccounts(userId)).toHaveLength(0);

        await bridge.stop();
        const logs = bridge.logs();
        expect(logs).not.toContain(API_KEY);
        expect(logs).not.toContain(BNP_PASSWORD);
        expect(logs).not.toContain(BNP_CUSTOMER);
      },
      15000,
    );

    it(
      "annule une synchronisation BoursoBank en attente et arrête le CLI via le pont",
      async () => {
        const directory = makeTempDir();
        const releaseMarker = path.join(directory, "jamais-libere");
        const pidFile = path.join(directory, "bourso-cancel.pid");
        const bridge = await startBridge(
          "bourso",
          writeCli(
            directory,
            "bourso-cli",
            fakeBoursoCli(releaseMarker, pidFile),
          ),
        );
        setEnv({
          BOURSO_SIDECAR_URL: bridge.baseUrl,
          BOURSO_SIDECAR_API_KEY: API_KEY,
          BOURSO_CLI_PATH: "/chemin/inexistant/bourso-cli",
        });
        const repository = createRepository();
        const userId = "E2eBoursoCancelHttp";
        const started = startBoursoSidecarSync({
          repository,
          userId,
          customerId: BOURSO_CUSTOMER,
          password: BOURSO_PASSWORD,
          saveCustomerId: false,
          pages: 1,
        });
        activeBoursoJobId = started.jobId;

        await waitFor(
          () =>
            getBoursoJob(userId, started.jobId)?.status === "mfa_required",
          8000,
          "attente BoursoBank avant annulation",
        );
        await waitFor(
          () => fs.existsSync(pidFile),
          3000,
          "démarrage du CLI BoursoBank",
        );
        const cliPid = Number(fs.readFileSync(pidFile, "utf8").trim());
        expect(Number.isInteger(cliPid) && cliPid > 0).toBe(true);

        expect(cancelBoursoJob(userId, started.jobId)).toEqual({
          accepted: true,
          cancelled: true,
        });
        await waitFor(
          () => {
            const status = getBoursoJob(userId, started.jobId)?.status;
            return status === "cancelled" || status === "error";
          },
          5000,
          "job BoursoBank annulé",
        );
        const finished = getBoursoJob(userId, started.jobId);
        activeBoursoJobId = null;
        expect(finished?.status).toBe("cancelled");
        expect(finished?.code).toBe("CANCELLED");
        expect(finished?.error).toContain("annulée");

        await waitFor(
          () => {
            try {
              process.kill(cliPid, 0);
              return false;
            } catch (error) {
              return (error as { code?: string }).code === "ESRCH";
            }
          },
          5000,
          "arrêt du CLI BoursoBank après annulation",
        );
        expect(repository.listAccounts(userId)).toHaveLength(0);

        await bridge.stop();
        const logs = bridge.logs();
        expect(logs).not.toContain(API_KEY);
        expect(logs).not.toContain(BOURSO_PASSWORD);
        expect(logs).not.toContain(BOURSO_CUSTOMER);
      },
      15000,
    );
  },
);
