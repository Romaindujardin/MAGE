import "./shims";
import Database from "better-sqlite3";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { MageRepository } from "../server/services/mageRepository.js";
import {
  getBnpJob,
  isBnpCliAvailable,
  resetBnpJobsForTests,
  startBnpSidecarSync,
  submitBnpMfa,
} from "../server/services/bnpSidecarService.js";
import {
  getFortuneoJob,
  isFortuneoCliAvailable,
  resetFortuneoJobsForTests,
  startFortuneoSidecarSync,
  submitFortuneoOtp,
} from "../server/services/fortuneoSidecarService.js";
import {
  getBoursoJob,
  isBoursoCliAvailable,
  runBoursoCli,
  startBoursoSidecarSync,
} from "../server/services/boursoSidecarService.js";
import {
  getSidecarHttpConfig,
  isSidecarHttpConfigured,
  sidecarRequest,
} from "../server/services/sidecarHttp.js";

const BNP_USER = "TestBnpHttp";
const BNP_CUSTOMER = "12345678";
const BNP_PASSWORD = "654321";
const FORTUNEO_USER = "TestFortuneoHttp";
const FORTUNEO_LOGIN = "login-fortuneo-http";
const FORTUNEO_PASSWORD = "mot-de-passe-http-fortuneo";
const FORTUNEO_OTP = "123456";
const BOURSO_USER = "TestBoursoHttp";
const BOURSO_CUSTOMER = "12345678";
const BOURSO_PASSWORD = "mot-de-passe-http-bourso";
const API_KEY = "sidecar-test-key-0123456789abcdef0123456789";

const ENV_KEYS = [
  "BNP_SIDECAR_URL",
  "BNP_SIDECAR_API_KEY",
  "FORTUNEO_SIDECAR_URL",
  "FORTUNEO_SIDECAR_API_KEY",
  "BOURSO_SIDECAR_URL",
  "BOURSO_SIDECAR_API_KEY",
  "BNP_CLI_PATH",
  "FORTUNEO_CLI_PATH",
  "BOURSO_CLI_PATH",
];

const savedEnv: Record<string, string | undefined> = {};

const setEnv = (values: Record<string, string | undefined>) => {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};

const restoreEnv = () => {
  for (const key of ENV_KEYS) {
    if (key in savedEnv) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    } else if (process.env[key] !== undefined) {
      delete process.env[key];
    }
  }
};

type RecordedRequest = {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: any;
};

type FakeReply = {
  status?: number;
  body: unknown;
};

const startFakeSidecar = async (
  handler: (request: RecordedRequest) => FakeReply | Promise<FakeReply>,
) => {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", async () => {
      let body: unknown = null;
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
      }
      const entry: RecordedRequest = {
        method: req.method || "",
        url: req.url || "",
        headers: req.headers,
        body,
      };
      requests.push(entry);
      try {
        const reply = await handler(entry);
        const payload = JSON.stringify(reply.body ?? {});
        res.writeHead(reply.status ?? 200, {
          "Content-Type": "application/json",
        });
        res.end(payload);
      } catch (error) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: { code: "FAKE_ERROR", message: String(error) },
          }),
        );
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 6000,
  label = "condition",
) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`Délai dépassé: ${label}`);
};

const bnpPayload = () => ({
  schema: "bnp-sidecar/export/v1",
  source: "direct",
  status: "ok",
  accounts: [
    {
      uid: "checking-1",
      externalId: "bnp_checking-1",
      name: "Compte BNP distant",
      product: "Compte courant",
      kind: "banking",
      currency: "EUR",
      balance: 1234.56,
      availableBalance: 1200,
      iban: null,
      transactions: [
        {
          id: "tx-1",
          dedupKey: "bnp:checking-1:tx-1",
          bookingDate: "2026-03-01",
          valueDate: "2026-03-01",
          amount: -10,
          currency: "EUR",
          description: "Test BNP distant",
        },
      ],
    },
  ],
  errors: [],
});

const fortuneoPayload = () => ({
  schema: "fortuneo-sidecar/export/v1",
  status: "ok",
  accounts: [
    {
      id: "fortuneo-checking-1",
      label: "Compte Fortuneo distant",
      kind: "banking",
      type: "checking",
      typeLabel: "Compte courant",
      balance: 500,
      currency: "EUR",
      transactions: [
        {
          id: "ftx-1",
          dedupKey: "fortuneo:fortuneo-checking-1:ftx-1",
          date: "2026-03-02",
          amount: -20,
          currency: "EUR",
          label: "Achat distant",
        },
      ],
      positions: [],
    },
  ],
  errors: [],
});

afterEach(() => {
  resetBnpJobsForTests();
  resetFortuneoJobsForTests();
  restoreEnv();
});

describe("configuration HTTP des sidecars", () => {
  it("reste en mode CLI local sans URL et exige la clé dès qu'une URL est définie", () => {
    setEnv({
      BNP_SIDECAR_URL: undefined,
      BNP_SIDECAR_API_KEY: undefined,
    });
    expect(isSidecarHttpConfigured("bnp")).toBe(false);
    expect(getSidecarHttpConfig("bnp")).toBeNull();

    setEnv({
      BNP_SIDECAR_URL: "http://sidecar-bnp:8080/",
      BNP_SIDECAR_API_KEY: undefined,
    });
    expect(isSidecarHttpConfigured("bnp")).toBe(true);
    expect(() => getSidecarHttpConfig("bnp")).toThrow(/API_KEY/);

    setEnv({ BNP_SIDECAR_URL: "ftp://sidecar-bnp", BNP_SIDECAR_API_KEY: API_KEY });
    expect(() => getSidecarHttpConfig("bnp")).toThrow(/invalide/);

    setEnv({
      BNP_SIDECAR_URL: "http://sidecar-bnp:8080/",
      BNP_SIDECAR_API_KEY: API_KEY,
    });
    expect(getSidecarHttpConfig("bnp")).toMatchObject({
      url: "http://sidecar-bnp:8080",
      apiKey: API_KEY,
    });
    expect(isBnpCliAvailable()).toBe(true);
  });

  it("envoie la clé Bearer et distingue clé refusée et sidecar injoignable", async () => {
    const sidecar = await startFakeSidecar((request) => {
      if (request.headers.authorization !== `Bearer ${API_KEY}`) {
        return {
          status: 401,
          body: { error: { code: "UNAUTHORIZED", message: "refusé" } },
        };
      }
      return { body: { ok: true, url: request.url } };
    });
    try {
      setEnv({
        BNP_SIDECAR_URL: sidecar.url,
        BNP_SIDECAR_API_KEY: "mauvaise-cle-0123456789abcdef0123456789",
      });
      await expect(sidecarRequest("bnp", "GET", "/v1/jobs/x")).rejects.toMatchObject({
        status: 502,
        code: "BNP_SIDECAR_UNAUTHORIZED",
      });

      setEnv({ BNP_SIDECAR_API_KEY: API_KEY });
      await expect(sidecarRequest("bnp", "GET", "/v1/jobs/x")).resolves.toEqual({
        ok: true,
        url: "/v1/jobs/x",
      });
    } finally {
      await sidecar.close();
    }

    setEnv({
      BNP_SIDECAR_URL: "http://127.0.0.1:1",
      BNP_SIDECAR_API_KEY: API_KEY,
    });
    await expect(sidecarRequest("bnp", "GET", "/v1/jobs/x")).rejects.toMatchObject({
      status: 502,
      code: "BNP_SIDECAR_UNAVAILABLE",
    });
  });
});

describe("sidecars distants via HTTP", () => {
  it("pilote la synchronisation BNP, la MFA et l'import via le sidecar", async () => {
    let inputReceived = false;
    const sidecar = await startFakeSidecar((request) => {
      if (request.method === "POST" && request.url === "/v1/jobs") {
        return { status: 202, body: { jobId: "remote-bnp-1" } };
      }
      if (request.method === "GET" && request.url === "/v1/jobs/remote-bnp-1") {
        if (!inputReceived) {
          return {
            body: {
              jobId: "remote-bnp-1",
              status: "mfa_required",
              challenge: {
                kind: "sms",
                page: {
                  host: "mabanque.bnpparibas",
                  path: "/validation",
                  queryKeys: [],
                },
                codeRequired: true,
                actions: [],
              },
            },
          };
        }
        return {
          body: {
            jobId: "remote-bnp-1",
            status: "success",
            result: { payload: bnpPayload() },
          },
        };
      }
      if (
        request.method === "POST" &&
        request.url === "/v1/jobs/remote-bnp-1/input"
      ) {
        inputReceived = true;
        return { body: { accepted: true, jobId: "remote-bnp-1" } };
      }
      return { status: 404, body: { error: { code: "NOT_FOUND" } } };
    });
    try {
      setEnv({
        BNP_SIDECAR_URL: sidecar.url,
        BNP_SIDECAR_API_KEY: API_KEY,
        BNP_CLI_PATH: "/chemin/inexistant/bnp-direct",
      });
      const db = new Database(":memory:");
      initializeMageSchema(db);
      const repository: any = new MageRepository(db);
      const started = startBnpSidecarSync({
        repository,
        userId: BNP_USER,
        customerId: BNP_CUSTOMER,
        password: BNP_PASSWORD,
        saveCustomerId: true,
      });
      expect(getBnpJob(BNP_USER, started.jobId)?.status).toBe("running");

      await waitFor(
        () => getBnpJob(BNP_USER, started.jobId)?.status === "mfa_required",
        5000,
        "challenge BNP distant",
      );
      const waiting = getBnpJob(BNP_USER, started.jobId);
      expect(waiting?.challenge).toMatchObject({
        kind: "sms",
        codeRequired: true,
        page: { host: "mabanque.bnpparibas", path: "/validation" },
      });

      const submitted = await submitBnpMfa(BNP_USER, started.jobId, {
        code: "123456",
      });
      expect(submitted).toMatchObject({
        accepted: true,
        jobId: started.jobId,
      });
      expect(submitted.jobId).not.toBe("remote-bnp-1");

      await waitFor(
        () => getBnpJob(BNP_USER, started.jobId)?.status === "success",
        5000,
        "succès BNP distant",
      );
      const finished = getBnpJob(BNP_USER, started.jobId);
      expect(finished?.result).toMatchObject({
        accountsSynced: 1,
        transactionsImported: 1,
      });
      expect(repository.listAccounts(BNP_USER)).toHaveLength(1);
      expect(repository.listAccounts(BNP_USER)[0].name).toBe(
        "Compte BNP distant",
      );

      const createRequest = sidecar.requests.find(
        (request) => request.method === "POST" && request.url === "/v1/jobs",
      );
      expect(createRequest?.headers.authorization).toBe(`Bearer ${API_KEY}`);
      expect(createRequest?.body).toMatchObject({
        customerId: BNP_CUSTOMER,
        password: BNP_PASSWORD,
      });
      const inputRequest = sidecar.requests.find(
        (request) => request.url === "/v1/jobs/remote-bnp-1/input",
      );
      expect(inputRequest?.body).toEqual({ code: "123456" });
    } finally {
      await sidecar.close();
    }
  });

  it("rédige le secret et propage le code d'erreur d'un sidecar BNP", async () => {
    const sidecar = await startFakeSidecar((request) => {
      if (request.method === "POST" && request.url === "/v1/jobs") {
        return { status: 202, body: { jobId: "remote-bnp-err" } };
      }
      return {
        body: {
          jobId: "remote-bnp-err",
          status: "error",
          code: "AUTH_FAILED",
          error: `Code ${BNP_PASSWORD} refusé pour ${BNP_CUSTOMER}`,
        },
      };
    });
    try {
      setEnv({
        BNP_SIDECAR_URL: sidecar.url,
        BNP_SIDECAR_API_KEY: API_KEY,
      });
      const db = new Database(":memory:");
      initializeMageSchema(db);
      const repository: any = new MageRepository(db);
      const started = startBnpSidecarSync({
        repository,
        userId: "TestBnpHttpError",
        customerId: BNP_CUSTOMER,
        password: BNP_PASSWORD,
        saveCustomerId: false,
      });
      await waitFor(
        () =>
          getBnpJob("TestBnpHttpError", started.jobId)?.status === "error",
        5000,
        "erreur BNP distante",
      );
      const failed = getBnpJob("TestBnpHttpError", started.jobId);
      expect(failed?.code).toBe("AUTH_FAILED");
      expect(failed?.error).toContain("***");
      expect(failed?.error).not.toContain(BNP_PASSWORD);
      expect(failed?.error).not.toContain(BNP_CUSTOMER);
    } finally {
      await sidecar.close();
    }
  });

  it("pilote la synchronisation Fortuneo et l'OTP via le sidecar", async () => {
    let inputReceived = false;
    const sidecar = await startFakeSidecar((request) => {
      if (request.method === "POST" && request.url === "/v1/jobs") {
        return { status: 202, body: { jobId: "remote-fortuneo-1" } };
      }
      if (
        request.method === "GET" &&
        request.url === "/v1/jobs/remote-fortuneo-1"
      ) {
        if (!inputReceived) {
          return {
            body: {
              jobId: "remote-fortuneo-1",
              status: "otp_required",
              challenge: {
                kind: "sms",
                label: "Code reçu par SMS",
                codeRequired: true,
              },
            },
          };
        }
        return {
          body: {
            jobId: "remote-fortuneo-1",
            status: "success",
            result: { payload: fortuneoPayload() },
          },
        };
      }
      if (
        request.method === "POST" &&
        request.url === "/v1/jobs/remote-fortuneo-1/input"
      ) {
        inputReceived = true;
        return { body: { accepted: true, jobId: "remote-fortuneo-1" } };
      }
      return { status: 404, body: { error: { code: "NOT_FOUND" } } };
    });
    try {
      setEnv({
        FORTUNEO_SIDECAR_URL: sidecar.url,
        FORTUNEO_SIDECAR_API_KEY: API_KEY,
        FORTUNEO_CLI_PATH: "/chemin/inexistant/fortuneo-sidecar",
      });
      expect(isFortuneoCliAvailable()).toBe(true);
      const db = new Database(":memory:");
      initializeMageSchema(db);
      const repository: any = new MageRepository(db);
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
        5000,
        "challenge Fortuneo distant",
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
      expect(submitted.jobId).not.toBe("remote-fortuneo-1");

      await waitFor(
        () =>
          getFortuneoJob(FORTUNEO_USER, started.jobId)?.status === "success",
        5000,
        "succès Fortuneo distant",
      );
      const finished = getFortuneoJob(FORTUNEO_USER, started.jobId);
      expect(finished?.result).toMatchObject({
        accountsSynced: 1,
        transactionsImported: 1,
      });
      const accounts = repository.listAccounts(FORTUNEO_USER);
      expect(accounts).toHaveLength(1);
      expect(accounts[0].name).toBe("Compte Fortuneo distant");

      const createRequest = sidecar.requests.find(
        (request) => request.method === "POST" && request.url === "/v1/jobs",
      );
      expect(createRequest?.headers.authorization).toBe(`Bearer ${API_KEY}`);
      expect(createRequest?.body).toMatchObject({
        login: FORTUNEO_LOGIN,
        password: FORTUNEO_PASSWORD,
      });
      const inputRequest = sidecar.requests.find(
        (request) => request.url === "/v1/jobs/remote-fortuneo-1/input",
      );
      expect(inputRequest?.body).toEqual({ code: FORTUNEO_OTP });
    } finally {
      await sidecar.close();
    }
  });

  it("exécute les commandes BoursoBank via le sidecar et applique l'export", async () => {
    const accountsOutput = [
      "Account {",
      '    id: "acc_remote",',
      '    name: "Compte Bourso distant",',
      "    balance: 1234.56,",
      '    bank_name: "BoursoBank",',
      "    kind: Banking,",
      "}",
    ].join("\n");
    const txCsv = [
      "date,date_op,label,amount,currency,category,reference,balance",
      "2026-10-01,2026-10-01,Test distant,-10.00,EUR,Test,ref-remote,1224.56",
    ].join("\n");
    const sidecar = await startFakeSidecar((request) => {
      if (request.method === "POST" && request.url === "/v1/jobs") {
        const jobId = `remote-bourso-${request.body.action}`;
        return { status: 202, body: { jobId } };
      }
      if (request.method === "GET") {
        if (request.url.endsWith("/remote-bourso-accounts")) {
          return {
            body: {
              jobId: "remote-bourso-accounts",
              status: "success",
              result: { stdout: accountsOutput, stderr: "" },
            },
          };
        }
        if (request.url.endsWith("/remote-bourso-transactions")) {
          return {
            body: {
              jobId: "remote-bourso-transactions",
              status: "success",
              result: { stdout: txCsv, stderr: "" },
            },
          };
        }
      }
      if (request.method === "DELETE") {
        return { body: { accepted: true, cancelled: true } };
      }
      return { status: 404, body: { error: { code: "NOT_FOUND" } } };
    });
    try {
      setEnv({
        BOURSO_SIDECAR_URL: sidecar.url,
        BOURSO_SIDECAR_API_KEY: API_KEY,
        BOURSO_CLI_PATH: "/chemin/inexistant/bourso-cli",
      });
      expect(isBoursoCliAvailable()).toBe(true);
      const db = new Database(":memory:");
      initializeMageSchema(db);
      const repository: any = new MageRepository(db);
      const started = startBoursoSidecarSync({
        repository,
        userId: BOURSO_USER,
        customerId: BOURSO_CUSTOMER,
        password: BOURSO_PASSWORD,
        saveCustomerId: true,
        pages: 2,
      });

      await waitFor(
        () => {
          const job = getBoursoJob(BOURSO_USER, started.jobId);
          return job?.status === "success" || job?.status === "error";
        },
        6000,
        "fin du job Bourso distant",
      );
      const finished = getBoursoJob(BOURSO_USER, started.jobId);
      expect(finished?.status).toBe("success");
      expect(finished?.result).toMatchObject({
        accountsSynced: 1,
        transactionsImported: 1,
      });
      expect(repository.listAccounts(BOURSO_USER)).toHaveLength(1);
      expect(repository.listAccounts(BOURSO_USER)[0].name).toBe(
        "Compte Bourso distant",
      );

      const createRequests = sidecar.requests.filter(
        (request) => request.method === "POST" && request.url === "/v1/jobs",
      );
      expect(createRequests).toHaveLength(2);
      expect(createRequests[0].headers.authorization).toBe(`Bearer ${API_KEY}`);
      expect(createRequests[0].body).toMatchObject({
        action: "accounts",
        customerId: BOURSO_CUSTOMER,
        password: BOURSO_PASSWORD,
      });
      expect(createRequests[1].body).toMatchObject({
        action: "transactions",
        accountId: "acc_remote",
        pages: 2,
        customerId: BOURSO_CUSTOMER,
        password: BOURSO_PASSWORD,
      });
    } finally {
      await sidecar.close();
    }
  });

  it("expose le QR code BoursoBank et annule la tâche distante", async () => {
    const qrCode = Array.from({ length: 10 }, (_, index) =>
      index % 2 === 0 ? "█▀▄█▀▄█▀▄█▀▄█▀▄█" : "█▄▀█▄▀█▄▀█▄▀█▄▀█",
    ).join("\n");
    let deleteReceived = false;
    const sidecar = await startFakeSidecar((request) => {
      if (request.method === "POST" && request.url === "/v1/jobs") {
        return { status: 202, body: { jobId: "remote-bourso-qr" } };
      }
      if (request.method === "GET") {
        return {
          body: {
            jobId: "remote-bourso-qr",
            status: "running",
            qrCode,
            mfaRequired: true,
            message: "Validez la connexion",
          },
        };
      }
      if (request.method === "DELETE") {
        deleteReceived = true;
        return { body: { accepted: true, cancelled: true } };
      }
      return { status: 404, body: { error: { code: "NOT_FOUND" } } };
    });
    try {
      setEnv({
        BOURSO_SIDECAR_URL: sidecar.url,
        BOURSO_SIDECAR_API_KEY: API_KEY,
      });
      const outputs: string[] = [];
      const controller = new AbortController();
      const promise = runBoursoCli({
        args: ["accounts"],
        customerId: BOURSO_CUSTOMER,
        password: BOURSO_PASSWORD,
        signal: controller.signal,
        onOutput: (text: string) => {
          outputs.push(text);
          if (text.includes("█")) controller.abort();
        },
      });
      await expect(promise).rejects.toThrow(/annulée/i);
      expect(outputs.some((text) => text.includes("█"))).toBe(true);
      await waitFor(() => deleteReceived, 3000, "DELETE du job Bourso");
    } finally {
      await sidecar.close();
    }
  });
});
