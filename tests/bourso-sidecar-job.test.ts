import "./shims";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initializePortfolioSchema } from "../server/db/portfolioSchema.js";
import { PortfolioRepository } from "../server/services/portfolioRepository.js";
import { PROVIDERS } from "../server/connectors/types.js";
import {
  cancelBoursoJob,
  getBoursoJob,
  startBoursoSidecarSync,
} from "../server/services/boursoSidecarService.js";

const USER = "TestBoursoJob";
const CUSTOMER_ID = "12345678";
const PASSWORD = "mot-de-passe-bourso";

// Le CLI simule la validation mobile : il écrit le message d'attente puis
// reste vivant. En mode "qr", il imprime aussi un QR code Unicode comme
// bourso-cli le fait quand BoursoBank demande un scan.
const fakeCli = `#!/usr/bin/env node
const command = process.argv[2];
const success = process.env.BOURSO_FAKE_JOB_MODE === "success";
const qrMode = process.env.BOURSO_FAKE_JOB_MODE === "qr";
if (command === "accounts") {
  if (success) {
    console.log(['Account {', '    id: "acc_job",', '    name: "Compte Job",', '    balance: 1234.56,', '    bank_name: "BoursoBank",', '    kind: Banking,', '}'].join(String.fromCharCode(10)));
    process.exit(0);
  }
  if (qrMode) {
    const qr = Array.from({ length: 12 }, (_, i) => i % 2 === 0 ? "█▀▄█▀▄█▀▄█▀▄█▀▄█" : "█▄▀█▄▀█▄▀█▄▀█▄▀█").join(String.fromCharCode(10));
    console.log(qr);
    console.error("Please scan the latest QR code in your BoursoBank app to validate the login request.");
  } else {
    console.error("To validate your identity, please open the BoursoBank app and validate the login request.");
  }
  setTimeout(() => process.exit(0), 5000);
} else if (command === "transactions" && success) {
  console.log("date,date_op,label,amount,currency,category,reference,balance");
  console.log("2026-10-01,2026-10-01,Test,-10.00,EUR,Test,ref-job,1224.56");
  process.exit(0);
} else {
  console.error("commande inattendue: " + command);
  process.exit(2);
}
`;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForJob = async (
  jobId: string,
  predicate: (job: any) => boolean,
  timeoutMs = 5000,
) => {
  const deadline = Date.now() + timeoutMs;
  let last: any = null;
  while (Date.now() < deadline) {
    const job = getBoursoJob(USER, jobId);
    last = job;
    if (job && predicate(job)) return job;
    await sleep(40);
  }
  throw new Error(
    `La tâche Bourso n'a pas atteint l'état attendu (dernier état: ${JSON.stringify(last)}).`,
  );
};

describe("BoursoBank Sidecar job", () => {
  let db: any;
  let repository: any;
  let tempDir: string;
  let currentJobId = "";

  beforeEach(() => {
    db = new Database(":memory:");
    initializePortfolioSchema(db);
    repository = new PortfolioRepository(db);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-bourso-job-"));
    const cliPath = path.join(tempDir, "bourso-cli");
    fs.writeFileSync(cliPath, fakeCli, { mode: 0o700 });
    process.env.BOURSO_CLI_PATH = cliPath;
    delete process.env.BOURSO_FAKE_JOB_MODE;
  });

  afterEach(() => {
    if (currentJobId) {
      try {
        cancelBoursoJob(USER, currentJobId);
      } catch {
        // La tâche peut déjà être terminée ou purgée.
      }
    }
    delete process.env.BOURSO_CLI_PATH;
    delete process.env.BOURSO_FAKE_JOB_MODE;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("termine le job en succès et expose le résultat", async () => {
    const ebConnection = repository.createConnector(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      label: "BoursoBank",
      status: "active",
      aspspName: "BoursoBank",
      sessionId: "eb-session",
    });
    const ebAccount = repository.upsertSyncedAccount(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      externalId: "eb-bourso-1",
      connectionId: ebConnection.id,
      name: "Compte BoursoBank (DSP2)",
      type: "CHECKING",
      currency: "EUR",
      balance: 100,
    });
    process.env.BOURSO_FAKE_JOB_MODE = "success";
    const started = startBoursoSidecarSync({
      repository,
      userId: USER,
      customerId: CUSTOMER_ID,
      password: PASSWORD,
      saveCustomerId: true,
      pages: 1,
    });
    currentJobId = started.jobId;

    const finished = await waitForJob(
      started.jobId,
      (job) => job.status === "success" || job.status === "error",
    );
    expect(finished.status).toBe("success");
    expect(finished.result).toMatchObject({
      accountsSynced: 1,
      transactionsImported: 1,
    });
    expect(finished.message).toMatch(/terminée/i);

    // Le sidecar Bourso remplace Enable Banking pour cette banque.
    expect(
      repository.getConnector(ebConnection.id, USER).metadata.sidecarLinked,
    ).toBe(true);
    expect(repository.getAccount(ebAccount.id, USER).isArchived).toBe(true);

    const accounts = repository.listAccounts(USER);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].name).toBe("Compte Job");
    const run = db
      .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(run.status).toBe("success");
  });

  it("capture le QR code de validation mobile", async () => {
    process.env.BOURSO_FAKE_JOB_MODE = "qr";
    const started = startBoursoSidecarSync({
      repository,
      userId: USER,
      customerId: CUSTOMER_ID,
      password: PASSWORD,
      saveCustomerId: true,
      pages: 1,
    });
    currentJobId = started.jobId;

    const waiting = await waitForJob(
      started.jobId,
      (job) => job.status === "mfa_required" && Boolean(job.qrCode),
    );
    expect(waiting.qrCode).toContain("█");
    expect(waiting.qrCode.split("\n").length).toBeGreaterThanOrEqual(8);

    expect(cancelBoursoJob(USER, started.jobId)).toEqual({
      accepted: true,
      cancelled: true,
    });
    const cancelled = await waitForJob(
      started.jobId,
      (job) => job.status === "cancelled",
    );
    expect(cancelled.qrCode).toBeNull();
  });

  it("expose la validation mobile puis annule le CLI", async () => {
    const started = startBoursoSidecarSync({
      repository,
      userId: USER,
      customerId: CUSTOMER_ID,
      password: PASSWORD,
      saveCustomerId: true,
      pages: 1,
    });
    currentJobId = started.jobId;
    expect(started.status).toBe("PENDING");

    const waiting = await waitForJob(
      started.jobId,
      (job) => job.status === "mfa_required",
    );
    expect(waiting.message).toContain("application BoursoBank");
    expect(waiting.message).not.toMatch(/qr/i);
    expect(repository.listAccounts(USER)).toHaveLength(0);

    // Un seul job actif par profil, même pendant l'attente MFA.
    let conflict: any = null;
    try {
      startBoursoSidecarSync({
        repository,
        userId: USER,
        customerId: CUSTOMER_ID,
        password: PASSWORD,
        saveCustomerId: false,
      });
    } catch (error) {
      conflict = error;
    }
    expect(conflict).toMatchObject({
      status: 409,
      code: "JOB_ALREADY_RUNNING",
    });

    expect(cancelBoursoJob(USER, started.jobId)).toEqual({
      accepted: true,
      cancelled: true,
    });

    const cancelled = await waitForJob(
      started.jobId,
      (job) => job.status === "cancelled",
    );
    expect(cancelled.error).toMatch(/annulée/i);
    expect(cancelled.code).toBe("CANCELLED");

    const run = db
      .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
      .get();
    expect(run.status).toBe("error");
  });
});
