import "./shims";
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRIDGE_PATH = path.join(REPO_ROOT, "deploy/sidecars/bridge/server.py");
const PYTHON_AVAILABLE =
  spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;
const API_KEY = "sidecar-bridge-test-key-0123456789abcdef";
const UNAUTHORIZED_KEY = "mauvaise-cle-sidecar-0123456789abcdef";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Bridge = {
  baseUrl: string;
  process: ChildProcessWithoutNullStreams;
  stop: () => Promise<void>;
};

const startBridge = async (
  bank: "bnp" | "fortuneo" | "bourso",
  cliPath: string,
  apiKey = API_KEY,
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
      SIDECAR_API_KEY: apiKey,
      SIDECAR_HOST: "127.0.0.1",
      SIDECAR_PORT: "0",
      [envKey]: cliPath,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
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
  const baseUrl = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode !== null) return;
    child.kill("SIGTERM");
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (child.exitCode !== null) return;
      await sleep(50);
    }
    child.kill("SIGKILL");
  };
  return { baseUrl, process: child, stop };
};

const requestJson = async (
  bridge: Bridge,
  method: string,
  route: string,
  body?: unknown,
  key: string | null = API_KEY,
) => {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${bridge.baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: any = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return { status: response.status, body: parsed };
};

const waitFor = async (
  predicate: () => Promise<boolean> | boolean,
  timeoutMs = 6000,
  label = "condition",
) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(40);
  }
  throw new Error(`Délai dépassé: ${label}`);
};

const writeCli = (directory: string, name: string, source: string) => {
  const cliPath = path.join(directory, name);
  fs.writeFileSync(cliPath, source, { mode: 0o755 });
  return cliPath;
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
  if (password === "000000") {
    return fail("AUTH_FAILED", "Code 000000 invalide pour 12345678");
  }
  const dirIndex = args.indexOf("--mfa-dir");
  const dir = args[dirIndex + 1];
  if (!dir) return fail("MFA_DIR_MISSING", "répertoire MFA absent");
  if ((fs.statSync(dir).mode & 0o777) !== 0o700) {
    return fail("UNSAFE_DIR", "répertoire MFA non privé");
  }
  const requestPath = path.join(dir, "mfa-request.json");
  fs.writeFileSync(requestPath, JSON.stringify({
    schema: "bnp-sidecar/mfa-request/v1",
    id: "req-1",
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
    if (Date.now() > deadline) return fail("MFA_TIMEOUT", "délai MFA");
    if (!fs.existsSync(responsePath)) return setTimeout(wait, 30);
    const response = JSON.parse(fs.readFileSync(responsePath, "utf8"));
    if (response.id !== "req-1") return setTimeout(wait, 30);
    if (response.cancel) return fail("OTP_CANCELLED", "validation annulée");
    if (response.code !== "123456") return fail("AUTH_FAILED", "code incorrect");
    process.stdout.write(JSON.stringify({
      schema: "bnp-sidecar/export/v1",
      source: "direct",
      status: "ok",
      accounts: [{
        uid: "checking-1",
        externalId: "bnp_checking-1",
        name: "Compte BNP pont",
        product: "Compte courant",
        kind: "banking",
        currency: "EUR",
        balance: 100,
        availableBalance: 100,
        iban: null,
        transactions: []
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
  if (process.env.SIDECAR_API_KEY) return fail("ENV_LEAK", "clé API transmise");
  if (process.env.FORTUNEO_LOGIN !== "client-fortuneo") {
    return fail("LOGIN_MISSING", "identifiant absent");
  }
  const dirIndex = args.indexOf("--otp-broker-dir");
  const dir = args[dirIndex + 1];
  if (!dir) return fail("OTP_DIR_MISSING", "répertoire OTP absent");
  fs.writeFileSync(path.join(dir, "otp-request.json"), JSON.stringify({
    schema: "fortuneo-sidecar/otp-request/v1",
    id: "otp-1",
    kind: "sms",
    label: "Code reçu par SMS",
    codeRequired: true
  }), { mode: 0o600, flag: "wx" });
  const responsePath = path.join(dir, "otp-response.json");
  const deadline = Date.now() + 8000;
  const wait = () => {
    if (Date.now() > deadline) return fail("OTP_TIMEOUT", "délai OTP");
    if (!fs.existsSync(responsePath)) return setTimeout(wait, 30);
    const response = JSON.parse(fs.readFileSync(responsePath, "utf8"));
    if (response.id !== "otp-1") return setTimeout(wait, 30);
    if (response.code !== "654321") return fail("AUTH_FAILED", "code SMS incorrect");
    process.stdout.write(JSON.stringify({
      schema: "fortuneo-sidecar/export/v1",
      status: "ok",
      accounts: [],
      errors: []
    }));
  };
  wait();
});
`;

const fakeBoursoCli = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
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
if (settings.clientId !== "client-bourso" || settings.password !== "secret-bourso") {
  fail("SETTINGS_INVALID", "identifiants absents");
}
if (command === "accounts") {
  const qr = Array.from({ length: 10 }, (_, i) =>
    i % 2 === 0 ? "█▀▄█▀▄█▀▄█▀▄█▀▄█" : "█▄▀█▄▀█▄▀█▄▀█▄▀█"
  ).join("\\n");
  process.stdout.write(qr + "\\n");
  process.stderr.write("Please scan the latest QR code in your BoursoBank app.\\n");
  setTimeout(() => {
    console.log([
      "Account {",
      '    id: "acc_bridge",',
      '    name: "Compte Bourso pont",',
      "    balance: 42.5,",
      '    bank_name: "BoursoBank",',
      "    kind: Banking,",
      "}"
    ].join("\\n"));
    process.exit(0);
  }, 400);
} else if (command === "summary") {
  process.stderr.write(
    "To validate your identity, please open the BoursoBank app and validate the login request.\\n"
  );
  setTimeout(() => {
    console.log("summary ok");
    process.exit(0);
  }, 500);
} else {
  fail("UNEXPECTED_COMMAND", "commande inattendue");
}
`;

let activeBridges: Bridge[] = [];
let tempDirs: string[] = [];

afterEach(async () => {
  for (const bridge of activeBridges) await bridge.stop();
  activeBridges = [];
  for (const directory of tempDirs) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
  tempDirs = [];
});

const makeTempDir = () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "mage-bridge-test-"));
  tempDirs.push(directory);
  return directory;
};

describe.runIf(PYTHON_AVAILABLE)("pont HTTP des sidecars", () => {
  it("refuse les clés courtes au démarrage", async () => {
    const directory = makeTempDir();
    const cli = writeCli(directory, "bnp-direct", "#!/bin/sh\nexit 0\n");
    const result = spawnSync(
      "python3",
      [BRIDGE_PATH],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          SIDECAR_BANK: "bnp",
          SIDECAR_API_KEY: "trop-courte",
          SIDECAR_PORT: "0",
          BNP_CLI_PATH: cli,
        },
        encoding: "utf8",
        timeout: 5000,
      },
    );
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("SIDECAR_API_KEY");
  });

  it("expose /health sans auth et protège /v1/jobs par la clé", async () => {
    const directory = makeTempDir();
    const cli = writeCli(directory, "bnp-direct", fakeBnpCli);
    const bridge = await startBridge("bnp", cli);
    activeBridges.push(bridge);

    const health = await requestJson(bridge, "GET", "/health", undefined, null);
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ ok: true, bank: "bnp", cliAvailable: true });

    const missing = await requestJson(
      bridge,
      "POST",
      "/v1/jobs",
      {},
      null,
    );
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe("UNAUTHORIZED");

    const wrong = await requestJson(
      bridge,
      "POST",
      "/v1/jobs",
      {},
      UNAUTHORIZED_KEY,
    );
    expect(wrong.status).toBe(401);

    const unknown = await requestJson(bridge, "GET", "/v1/jobs/inconnu");
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe("JOB_NOT_FOUND");
  });

  it("gère le job BNP, la MFA, l'annulation et la rédaction des secrets", async () => {
    const directory = makeTempDir();
    const cli = writeCli(directory, "bnp-direct", fakeBnpCli);
    const bridge = await startBridge("bnp", cli);
    activeBridges.push(bridge);

    const created = await requestJson(bridge, "POST", "/v1/jobs", {
      customerId: "12345678",
      password: "654321",
      mfaTimeoutSeconds: 30,
      timeoutMs: 12000,
    });
    expect(created.status).toBe(202);
    const jobId = created.body.jobId as string;
    expect(jobId).toBeTruthy();

    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return job.body.status === "mfa_required";
    });
    const waiting = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(waiting.body.challenge).toMatchObject({
      kind: "sms",
      codeRequired: true,
      page: { host: "mabanque.bnpparibas", path: "/validation" },
    });
    expect(waiting.body.challenge).not.toHaveProperty("id");

    const invalidCode = await requestJson(
      bridge,
      "POST",
      `/v1/jobs/${jobId}/input`,
      { code: "12" },
    );
    expect(invalidCode.status).toBe(400);
    expect(invalidCode.body.error.code).toBe("INVALID_MFA_CODE");

    const input = await requestJson(bridge, "POST", `/v1/jobs/${jobId}/input`, {
      code: "123456",
    });
    expect(input.status).toBe(200);
    expect(input.body).toMatchObject({ accepted: true });

    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return job.body.status === "success";
    });
    const finished = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(finished.body.result.payload.accounts[0].name).toBe(
      "Compte BNP pont",
    );

    const badCreated = await requestJson(bridge, "POST", "/v1/jobs", {
      customerId: "12345678",
      password: "000000",
      mfaTimeoutSeconds: 30,
      timeoutMs: 12000,
    });
    const badJobId = badCreated.body.jobId as string;
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${badJobId}`);
      return job.body.status === "error";
    });
    const failed = await requestJson(bridge, "GET", `/v1/jobs/${badJobId}`);
    expect(failed.body.code).toBe("AUTH_FAILED");
    expect(failed.body.error).toContain("***");
    expect(failed.body.error).not.toContain("000000");
    expect(failed.body.error).not.toContain("12345678");

    const cancelCreated = await requestJson(bridge, "POST", "/v1/jobs", {
      customerId: "12345678",
      password: "654321",
      mfaTimeoutSeconds: 30,
      timeoutMs: 12000,
    });
    const cancelJobId = cancelCreated.body.jobId as string;
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${cancelJobId}`);
      return job.body.status === "mfa_required";
    });
    const cancelResponse = await requestJson(
      bridge,
      "DELETE",
      `/v1/jobs/${cancelJobId}`,
    );
    expect(cancelResponse.status).toBe(200);
    expect(cancelResponse.body).toEqual({ cancelled: true, status: "running" });
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${cancelJobId}`);
      return job.body.status === "cancelled";
    });
    const cancelled = await requestJson(bridge, "GET", `/v1/jobs/${cancelJobId}`);
    expect(cancelled.body.code).toBe("CANCELLED");
  });

  it("gère le job Fortuneo et l'OTP via le pont", async () => {
    const directory = makeTempDir();
    const cli = writeCli(directory, "fortuneo-sidecar", fakeFortuneoCli);
    const bridge = await startBridge("fortuneo", cli);
    activeBridges.push(bridge);

    const created = await requestJson(bridge, "POST", "/v1/jobs", {
      login: "client-fortuneo",
      password: "mot-de-passe",
      otpTimeoutSeconds: 30,
      timeoutMs: 12000,
    });
    expect(created.status).toBe(202);
    const jobId = created.body.jobId as string;

    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return job.body.status === "otp_required";
    });
    const waiting = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(waiting.body.challenge).toMatchObject({
      kind: "sms",
      label: "Code reçu par SMS",
      codeRequired: true,
    });

    const input = await requestJson(bridge, "POST", `/v1/jobs/${jobId}/input`, {
      code: "654321",
    });
    expect(input.status).toBe(200);
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return job.body.status === "success";
    });
    const finished = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(finished.body.result.payload.schema).toBe(
      "fortuneo-sidecar/export/v1",
    );
  });

  it("gère le job BoursoBank, le QR code et le répertoire privé", async () => {
    const directory = makeTempDir();
    const cli = writeCli(directory, "bourso-cli", fakeBoursoCli);
    const bridge = await startBridge("bourso", cli);
    activeBridges.push(bridge);

    const created = await requestJson(bridge, "POST", "/v1/jobs", {
      action: "accounts",
      customerId: "client-bourso",
      password: "secret-bourso",
      timeoutMs: 12000,
    });
    expect(created.status).toBe(202);
    const jobId = created.body.jobId as string;

    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return Boolean(job.body.qrCode);
    });
    const waiting = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(waiting.body.qrCode).toContain("█");
    expect(waiting.body.mfaRequired).toBe(false);
    expect(waiting.body.message).toContain("QR code");

    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
      return job.body.status === "success";
    });
    const finished = await requestJson(bridge, "GET", `/v1/jobs/${jobId}`);
    expect(finished.body.result.stdout).toContain("Compte Bourso pont");

    const input = await requestJson(bridge, "POST", `/v1/jobs/${jobId}/input`, {
      code: "1234",
    });
    expect(input.status).toBe(405);

    const notifyCreated = await requestJson(bridge, "POST", "/v1/jobs", {
      action: "summary",
      accountId: "acc_bridge",
      customerId: "client-bourso",
      password: "secret-bourso",
      timeoutMs: 12000,
    });
    expect(notifyCreated.status).toBe(202);
    const notifyJobId = notifyCreated.body.jobId as string;
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${notifyJobId}`);
      return job.body.mfaRequired === true;
    });
    const notifyWaiting = await requestJson(
      bridge,
      "GET",
      `/v1/jobs/${notifyJobId}`,
    );
    expect(notifyWaiting.body.qrCode).toBeNull();
    expect(notifyWaiting.body.message).toContain("Validez la connexion");
    await waitFor(async () => {
      const job = await requestJson(bridge, "GET", `/v1/jobs/${notifyJobId}`);
      return job.body.status === "success";
    });
    const notifyFinished = await requestJson(
      bridge,
      "GET",
      `/v1/jobs/${notifyJobId}`,
    );
    expect(notifyFinished.body.result.stdout).toContain("summary ok");
  });
});
