import "./shims";
import Database from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { initializePortfolioSchema } from "../server/db/portfolioSchema.js";
import { PortfolioRepository } from "../server/services/portfolioRepository.js";
import {
  mapBoursoAccountType,
  resolveBoursoCliPath,
  parseAccountsFromOutput,
  parseCsvText,
  extractCsvFromOutput,
  saveBoursoCustomerId,
  getBoursoSavedCustomerId,
  deleteBoursoCredentials,
  getBoursoStatus,
  purgeBoursoPasswordSecrets,
  migrateLegacyBoursoCredentials,
  sanitizeBoursoConnectorMetadata,
  extractJsonFromOutput,
  extractBoursoQrCode,
  syncBoursoSidecar,
  BOURSO_PROVIDER,
} from "../server/services/boursoSidecarService.js";
import { encryptJson } from "../server/lib/secrets.js";
import {
  getUserSecret,
  migrateUserSettingsSecrets,
  setUserSecret,
} from "../server/services/userSecretsService.js";

const hasStoredBoursoPassword = (database: any, userId: string) => {
  const table = database
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_secrets'",
    )
    .get();
  if (!table) return false;
  return Boolean(
    database
      .prepare(
        "SELECT 1 FROM user_secrets WHERE user_id = ? AND key_name = 'boursoPassword'",
      )
      .get(userId),
  );
};
import {
  convertBoursoSymbolToYahoo,
  MarketDataService,
} from "../server/services/marketData.js";

describe("BoursoBank Sidecar Service", () => {
  let db: any;
  let repo: any;

  beforeEach(() => {
    db = new Database(":memory:");
    initializePortfolioSchema(db);
    repo = new PortfolioRepository(db);
  });

  it("extrait le QR code Unicode de la sortie bourso-cli", () => {
    const qr = Array.from({ length: 12 }, (_, i) =>
      i % 2 === 0 ? "█▀▄█▀▄█▀▄█▀▄█▀▄█" : "█▄▀█▄▀█▄▀█▄▀█▄▀█",
    ).join("\n");
    const output = ` INFO login\n\n${qr}\n\n INFO Please scan the latest QR code.`;
    expect(extractBoursoQrCode(output)).toBe(qr);
    expect(extractBoursoQrCode("aucun QR code ici")).toBeNull();
  });

  it("classe l'épargne salariale en EMPLOYEE_SAVINGS", () => {
    expect(mapBoursoAccountType({ kind: "trading", name: "PEE Natixis" })).toBe(
      "EMPLOYEE_SAVINGS",
    );
    expect(
      mapBoursoAccountType({ kind: "savings", name: "PERCO Entreprise" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapBoursoAccountType({ kind: "banking", name: "Épargne salariale" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapBoursoAccountType({ kind: "trading", name: "PEA BoursoBank" }),
    ).toBe("PEA");
    expect(
      mapBoursoAccountType({ kind: "loan", name: "Prêt participation" }),
    ).toBe("LOAN");
  });

  it("résout bourso-cli via l'environnement, le workspace, ~/.local/bin puis le PATH", () => {
    const savedPath = process.env.PATH;
    const savedCli = process.env.BOURSO_CLI_PATH;
    const savedHome = process.env.HOME;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bourso-resolve-"));
    const workspace = path.join(tempDir, "workspace");
    const home = path.join(tempDir, "home");
    const pathBin = path.join(tempDir, "path-bin");
    for (const directory of [workspace, home, pathBin]) {
      fs.mkdirSync(directory, { recursive: true });
    }
    // Le code cherche ../bourso-api par rapport au dossier du projet.
    const workspaceCli = path.join(
      tempDir,
      "bourso-api/target/release/bourso-cli",
    );
    const homeCli = path.join(home, ".local/bin/bourso-cli");
    const pathCli = path.join(pathBin, "bourso-cli");
    for (const cliPath of [workspaceCli, homeCli, pathCli]) {
      fs.mkdirSync(path.dirname(cliPath), { recursive: true });
      fs.writeFileSync(cliPath, "#!/bin/sh\n", { mode: 0o700 });
    }
    const cwdSpy = vi.spyOn(process, "cwd").mockReturnValue(workspace);
    process.env.HOME = home;
    process.env.PATH = pathBin;
    try {
      process.env.BOURSO_CLI_PATH = pathCli;
      expect(resolveBoursoCliPath()).toBe(pathCli);

      delete process.env.BOURSO_CLI_PATH;
      expect(resolveBoursoCliPath()).toBe(workspaceCli);

      fs.rmSync(workspaceCli);
      expect(resolveBoursoCliPath()).toBe(homeCli);

      fs.rmSync(homeCli);
      expect(resolveBoursoCliPath()).toBe(pathCli);
    } finally {
      cwdSpy.mockRestore();
      if (savedCli === undefined) delete process.env.BOURSO_CLI_PATH;
      else process.env.BOURSO_CLI_PATH = savedCli;
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      process.env.PATH = savedPath;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("parseAccountsFromOutput extrait correctement les comptes Banking, Saving et Trading (PEA, CTO)", () => {
    const sampleOutput = `
Account {
    id: "acc_courant_123",
    name: "Compte de Chèques",
    balance: 1420.50,
    bank_name: "BoursoBank",
    kind: Banking,
}
Account {
    id: "acc_livreta_456",
    name: "Livret A",
    balance: 12000.00,
    bank_name: "BoursoBank",
    kind: Saving,
}
Account {
    id: "acc_pea_789",
    name: "PEA Titres",
    balance: 34500.80,
    bank_name: "BoursoBank",
    kind: Trading,
}
`;
    const accounts = parseAccountsFromOutput(sampleOutput);
    expect(accounts).toHaveLength(3);

    expect(accounts[0]).toEqual({
      id: "acc_courant_123",
      name: "Compte de Chèques",
      balance: 1420.50,
      bankName: "BoursoBank",
      kind: "Banking",
    });

    expect(accounts[1]).toEqual({
      id: "acc_livreta_456",
      name: "Livret A",
      balance: 12000.00,
      bankName: "BoursoBank",
      kind: "Saving",
    });

    expect(accounts[2]).toEqual({
      id: "acc_pea_789",
      name: "PEA Titres",
      balance: 34500.80,
      bankName: "BoursoBank",
      kind: "Trading",
    });
  });

  it("parseAccountsFromOutput convertit les soldes réels en centimes de bourso-cli (isize) en euros et décode les entités HTML", () => {
    const rawCliOutput = `
Account {
    id: "acc_1",
    name: "BoursoBank",
    balance: 494628,
    bank_name: "BoursoBank",
    kind: Banking,
}
Account {
    id: "acc_2",
    name: "PEA DUJARDIN",
    balance: 71706,
    bank_name: "BoursoBank",
    kind: Trading,
}
Account {
    id: "acc_3",
    name: "Plan d&#039;Épargne Entreprise",
    balance: 1133082,
    bank_name: "BoursoBank",
    kind: Trading,
}
`;
    const accounts = parseAccountsFromOutput(rawCliOutput);
    expect(accounts).toHaveLength(3);

    expect(accounts[0].name).toBe("BoursoBank");
    expect(accounts[0].balance).toBe(4946.28);

    expect(accounts[1].name).toBe("PEA DUJARDIN");
    expect(accounts[1].balance).toBe(717.06);

    expect(accounts[2].name).toBe("Plan d'Épargne Entreprise");
    expect(accounts[2].balance).toBe(11330.82);
  });

  it("parseCsvText découpe proprement les en-têtes et les lignes", () => {
    const csv = `date;label;amount;currency;category
2026-10-15;Supermarché Carrefour;-45.20;EUR;Alimentation
2026-10-16;Salaire Entreprise;2500.00;EUR;Revenu`;

    const parsed = parseCsvText(csv);
    expect(parsed.headers).toEqual(["date", "label", "amount", "currency", "category"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].label).toBe("Supermarché Carrefour");
    expect(parsed.rows[0].amount).toBe("-45.20");
    expect(parsed.rows[1].amount).toBe("2500.00");
  });

  it("extractCsvFromOutput isole le bloc CSV d'une sortie brute CLI", () => {
    const rawCliOutput = `
[INFO] Welcome to BoursoBank CLI
[INFO] Fetching transactions...
date,date_op,label,amount,currency
2026-10-01,2026-10-01,Restaurant,-32.50,EUR
2026-10-02,2026-10-02,Transport,-4.20,EUR
`;
    const extracted = extractCsvFromOutput(rawCliOutput, "date,");
    expect(extracted.startsWith("date,date_op,label,amount,currency")).toBe(true);
    const parsed = parseCsvText(extracted);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].label).toBe("Restaurant");
  });

  it("sauvegarde, relit et supprime l'identifiant BoursoBank sans mot de passe", () => {
    saveBoursoCustomerId(repo, "Romain", "user_bourso_123");

    const status = getBoursoStatus(repo, "Romain");
    expect(status.configured).toBe(true);
    expect(status.customerIdSaved).toBe(true);
    expect(status.passwordRequired).toBe(true);
    expect(status).not.toHaveProperty("customerId");
    expect(status).not.toHaveProperty("password");

    expect(getBoursoSavedCustomerId(repo, "Romain")).toBe("user_bourso_123");
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);

    // L'identifiant d'un profil n'est jamais visible par l'autre.
    expect(getBoursoSavedCustomerId(repo, "Sophie")).toBe(null);
    expect(getBoursoStatus(repo, "Sophie").configured).toBe(false);

    deleteBoursoCredentials(repo, "Romain");
    const postStatus = getBoursoStatus(repo, "Romain");
    expect(postStatus.configured).toBe(false);
    expect(postStatus.customerIdSaved).toBe(false);
    expect(getBoursoSavedCustomerId(repo, "Romain")).toBe(null);
  });

  it("exige le mot de passe à chaque synchronisation sans le stocker", async () => {
    saveBoursoCustomerId(repo, "Romain", "user_bourso_123");

    await expect(
      syncBoursoSidecar({ repository: repo, userId: "Romain" }),
    ).rejects.toThrow(/mot de passe/i);

    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
  });

  it("purge un mot de passe BoursoBank hérité du coffre", () => {
    setUserSecret(db, "Romain", "boursoCustomerId", "user_bourso_123");
    db.prepare(
      "INSERT INTO user_secrets (user_id, key_name, encrypted_json, updated_at) VALUES (?, ?, ?, ?)",
    ).run(
      "Romain",
      "boursoPassword",
      encryptJson({ value: "AncienMotDePasse!" }),
      new Date().toISOString(),
    );
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(true);

    expect(purgeBoursoPasswordSecrets(db)).toBe(1);
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
    expect(getUserSecret(db, "Romain", "boursoCustomerId")).toBe(
      "user_bourso_123",
    );
  });

  it("ne migre jamais un mot de passe BoursoBank depuis les paramètres", () => {
    const sanitized = migrateUserSettingsSecrets(db, "Romain", {
      theme: "dark",
      boursoPassword: "legacy",
    });

    expect(sanitized).toEqual({ theme: "dark" });
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
  });

  it("migre l'identifiant BoursoBank global vers le propriétaire unique", () => {
    repo.createConnector("Romain", {
      provider: BOURSO_PROVIDER,
      label: "BoursoBank (Sidecar)",
      status: "active",
      aspspName: "BoursoBank",
      aspspCountry: "FR",
    });
    repo.saveEncryptedIntegration(
      BOURSO_PROVIDER,
      encryptJson({
        customerId: "legacy_customer",
        password: "legacy_password",
      }),
    );

    expect(migrateLegacyBoursoCredentials(db)).toBe(1);
    expect(getBoursoSavedCustomerId(repo, "Romain")).toBe("legacy_customer");
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
    expect(getBoursoSavedCustomerId(repo, "Sophie")).toBe(null);
    expect(repo.getEncryptedIntegration(BOURSO_PROVIDER)).toBeUndefined();
  });

  it("supprime la ligne globale si le propriétaire est ambigu", () => {
    for (const user of ["Romain", "Sophie"]) {
      repo.createConnector(user, {
        provider: BOURSO_PROVIDER,
        label: "BoursoBank (Sidecar)",
        status: "active",
        aspspName: "BoursoBank",
        aspspCountry: "FR",
      });
    }
    repo.saveEncryptedIntegration(
      BOURSO_PROVIDER,
      encryptJson({
        customerId: "legacy_customer",
        password: "legacy_password",
      }),
    );

    expect(migrateLegacyBoursoCredentials(db)).toBe(0);
    expect(repo.getEncryptedIntegration(BOURSO_PROVIDER)).toBeUndefined();
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
    expect(hasStoredBoursoPassword(db, "Sophie")).toBe(false);
  });

  it("retire les identifiants en clair des métadonnées de connexion", () => {
    const connection = repo.createConnector("Romain", {
      provider: BOURSO_PROVIDER,
      label: "BoursoBank (Sidecar)",
      status: "active",
      aspspName: "BoursoBank",
      aspspCountry: "FR",
      metadata: {
        type: "sidecar",
        customerId: "metadata_customer",
        password: "metadata_password",
      },
    });

    expect(sanitizeBoursoConnectorMetadata(db)).toBe(1);
    const updated = repo.getConnector(connection.id, "Romain");
    expect(updated.metadata).not.toHaveProperty("customerId");
    expect(updated.metadata).not.toHaveProperty("password");
    expect(updated.metadata.type).toBe("sidecar");
    expect(getBoursoSavedCustomerId(repo, "Romain")).toBe("metadata_customer");
    expect(hasStoredBoursoPassword(db, "Romain")).toBe(false);
    expect(sanitizeBoursoConnectorMetadata(db)).toBe(0);
  });

  it("gère l'insertion d'un compte Bourso sidecar dans le portfolio repository", () => {
    const conn = repo.createConnector("Romain", {
      provider: BOURSO_PROVIDER,
      label: "BoursoBank (Sidecar)",
      status: "active",
      aspspName: "BoursoBank",
      aspspCountry: "FR",
    });

    const account = repo.upsertSyncedAccount("Romain", {
      provider: BOURSO_PROVIDER,
      externalId: "bourso-pea-1",
      connectionId: conn.id,
      name: "PEA Boursorama",
      type: "PEA",
      currency: "EUR",
      balance: 15420.75,
      cashBalance: 120.75,
    });

    expect(account.id).toBeDefined();
    expect(account.provider).toBe("bourso-sidecar");
    expect(account.type).toBe("PEA");
    expect(account.balance).toBe(15420.75);

    // Ajout d'une holding sur ce PEA
    repo.upsertHolding("Romain", account.id, {
      isin: "FR0011869353",
      ticker: "CW8",
      name: "Amundi MSCI World",
      quantity: 30,
      costBasis: 12000,
      price: 510,
      value: 15300,
      assetClass: "EQUITY",
    });

    const holdings = repo.listHoldings(account.id, "Romain");
    expect(holdings).toHaveLength(1);
    expect(holdings[0].ticker).toBe("CW8");
    expect(holdings[0].price).toBe(510);
    expect(holdings[0].quantity).toBe(30);
    expect((holdings[0].price ?? 0) * holdings[0].quantity).toBe(15300);

    // Ajout de transactions
    const insertedCount = repo.insertTransactions("Romain", account.id, BOURSO_PROVIDER, [
      {
        externalId: "tx_12345",
        dedupKey: "bourso:tx_12345",
        date: "2026-10-20",
        amount: -510,
        currency: "EUR",
        label: "Achat 1 CW8",
      },
    ]);

    expect(insertedCount).toBe(1);
    const txs = repo.listTransactions(account.id, "Romain");
    expect(txs).toHaveLength(1);
    expect(txs[0].externalId).toBe("tx_12345");
  });

  it("valorise un compte d'investissement avec son cash réel, même sans position", () => {
    const account = repo.upsertSyncedAccount("Romain", {
      provider: BOURSO_PROVIDER,
      externalId: "bourso-pea-sans-position",
      name: "PEA sans position",
      type: "PEA",
      currency: "EUR",
      balance: 200,
      cashBalance: 100,
    });

    expect(repo.getOverview("Romain").byType.PEA).toBe(100);

    repo.upsertHolding("Romain", account.id, {
      ticker: "CW8.PA",
      name: "Amundi MSCI World",
      quantity: 1,
      price: 50,
    });

    expect(repo.getOverview("Romain").byType.PEA).toBe(150);
  });

  it("convertBoursoSymbolToYahoo convertit fidèlement les codes Boursorama en tickers Yahoo Finance", () => {
    expect(convertBoursoSymbolToYahoo("1rPMC")).toBe("MC.PA");
    expect(convertBoursoSymbolToYahoo("1rTPE500")).toBe("PE500.PA");
    expect(convertBoursoSymbolToYahoo("1rTCW8")).toBe("CW8.PA");
    expect(convertBoursoSymbolToYahoo("1rPAIR")).toBe("AIR.PA");
    expect(convertBoursoSymbolToYahoo("1rPTTE")).toBe("TTE.PA");
    expect(convertBoursoSymbolToYahoo("1rSAN")).toBe("SAN.PA");
    expect(convertBoursoSymbolToYahoo("2rINGA")).toBe("INGA.AS");
    expect(convertBoursoSymbolToYahoo("AAPL")).toBe("AAPL");
    expect(convertBoursoSymbolToYahoo(null)).toBe(null);
  });

  it("MarketDataService.refreshHoldings ignore les comptes CRYPTO et supporte le filtrage accountId", async () => {
    // 1 compte PEA
    const pea = repo.upsertSyncedAccount("Romain", {
      provider: "bourso-sidecar",
      externalId: "pea-test",
      name: "PEA Test",
      type: "PEA",
      currency: "EUR",
      balance: 1000,
    });
    // 1 compte CRYPTO
    const crypto = repo.upsertSyncedAccount("Romain", {
      provider: "manual",
      externalId: "crypto-test",
      name: "Metamask",
      type: "CRYPTO",
      currency: "EUR",
      balance: 500,
    });

    // Positions sur PEA et CRYPTO
    repo.upsertHolding("Romain", pea.id, {
      ticker: "1rPMC", // symbole Bourso résiduel
      name: "LVMH",
      quantity: 1,
      price: 350,
    });
    repo.upsertHolding("Romain", crypto.id, {
      ticker: "ETH",
      name: "Ethereum",
      quantity: 1,
      price: 2500,
    });

    const market = new MarketDataService({ repository: repo });
    // Mock getQuotes pour simuler les réponses Yahoo
    market.getQuotes = async (tickers: string[]) => {
      return tickers.map((t) => ({
        ticker: t,
        price: t === "MC.PA" ? 385 : 100,
        currency: "EUR",
        fetchedAt: new Date().toISOString(),
        nativePrice: 385,
        fxRate: 1,
        source: "mock",
      }));
    };

    const res = await market.refreshHoldings("Romain");
    expect(res.updated).toBe(1); // Seul MC.PA a été mis à jour, PAS ETH !
    expect(res.failed).toHaveLength(0);

    // Vérifier que la holding du PEA a été convertie en MC.PA
    const peaHoldings = repo.listHoldings(pea.id, "Romain");
    expect(peaHoldings[0].ticker).toBe("MC.PA");
    expect(peaHoldings[0].price).toBe(385);

    // Vérifier que la holding crypto n'a pas été écrasée par Yahoo
    const cryptoHoldings = repo.listHoldings(crypto.id, "Romain");
    expect(cryptoHoldings[0].price).toBe(2500);
  });

  describe("synchronisation avec le cash réel de Bourso", () => {
    const USER = "TestBoursoCash";
    let tempDir: string;
    let cliPath: string;

    const fakeCli = `#!/usr/bin/env node
const args = process.argv.slice(2);
const command = args[0];

if (command === "accounts") {
  console.log(\`
Account {
    id: "acc_banking",
    name: "Compte courant",
    balance: 2500.00,
    bank_name: "BoursoBank",
    kind: Banking,
}
Account {
    id: "acc_pea",
    name: "PEA",
    balance: 15000.00,
    bank_name: "BoursoBank",
    kind: Trading,
}
\`);
  if (process.env.BOURSO_FAKE_PEE === "1") {
    console.log(['Account {', '    id: "acc_pee"', '    name: "PEE"', '    balance: 9913.66', '    bank_name: "Natixis Interépargne"', '    kind: Trading', '}'].join(String.fromCharCode(10)));
  }
  process.exit(0);
}

if (command === "summary") {
  const mode = process.env.BOURSO_FAKE_SUMMARY_MODE || "initial";
  if (mode === "error") {
    console.error("résumé indisponible");
    process.exit(1);
  }
  const sold = mode === "sold";
  if (mode === "missing-positions") {
    console.log(JSON.stringify({
      schema: "bourso-sidecar/trading-summary/v1",
      accountId: "acc_pea",
      name: "PEA",
      currency: "EUR",
      balance: 15420.75,
      cash: 120.75,
      valuation: 15300,
      total: 15420.75
    }));
    process.exit(0);
  }
  const positions = sold
    ? []
    : [{
        symbol: "1rTCW8",
        label: "AMUNDI ETF",
        permalink: "",
        quantity: { value: 30, decimals: 0, currency: "EUR" },
        buyingPrice: { value: 400, decimals: 2, currency: "EUR" },
        amount: { value: 15300, decimals: 2, currency: "EUR" },
        last: { value: 510, decimals: 2, currency: "EUR" },
        var: { value: 0, decimals: 2, currency: "EUR" },
        gainLoss: { value: 3300, decimals: 2, currency: "EUR" },
        gainLossPercent: { value: 27.5, decimals: 2, currency: "EUR" },
        lastMovementDate: "2026-01-01"
      }];
  console.log(JSON.stringify({
    schema: "bourso-sidecar/trading-summary/v1",
    accountId: "acc_pea",
    name: "PEA",
    currency: "EUR",
    balance: 15420.75,
    cash: sold ? 15420.75 : 120.75,
    valuation: sold ? 0 : 15300,
    total: 15420.75,
    positions
  }));
  process.exit(0);
}

if (command === "transactions") {
  console.log("date,date_op,label,amount,currency,category,reference,balance");
  console.log("2026-10-01,2026-10-01,Test,-10.00,EUR,Test,ref1,2490.00");
  process.exit(0);
}

console.error("commande inconnue: " + command);
process.exit(2);
`;

    const sync = () =>
      syncBoursoSidecar({
        repository: repo,
        userId: USER,
        customerId: "customer",
        password: "password",
        pages: 1,
      });

    const writeCli = (source: string, name: string) => {
      const cliPath = path.join(tempDir, name);
      fs.writeFileSync(cliPath, source, { mode: 0o755 });
      fs.chmodSync(cliPath, 0o755);
      return cliPath;
    };

    beforeEach(() => {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "bourso-fake-"));
      cliPath = path.join(tempDir, "bourso-cli");
      fs.writeFileSync(cliPath, fakeCli, { mode: 0o755 });
      fs.chmodSync(cliPath, 0o755);
      process.env.BOURSO_CLI_PATH = cliPath;
      process.env.BOURSO_FAKE_SUMMARY_MODE = "initial";
    });

    afterEach(() => {
      delete process.env.BOURSO_CLI_PATH;
      delete process.env.BOURSO_FAKE_SUMMARY_MODE;
      delete process.env.BOURSO_FAKE_PEE;
      fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it("extrait le JSON utile d'une sortie de logs", () => {
      const output = `INFO bourso_cli > login\n{"cash":120.75,"positions":[]}\n`;
      expect(extractJsonFromOutput(output)).toEqual({
        cash: 120.75,
        positions: [],
      });
    });

    it("réutilise l'identifiant mémorisé avec un mot de passe fourni", async () => {
      saveBoursoCustomerId(repo, USER, "customer");

      const result = await syncBoursoSidecar({
        repository: repo,
        userId: USER,
        password: "password",
        pages: 1,
      });

      expect(result.errors).toEqual([]);
      expect(hasStoredBoursoPassword(db, USER)).toBe(false);
    });

    it("importe le cash réel et supprime les positions vendues", async () => {
      const first = await sync();
      expect(first.errors).toEqual([]);
      expect(first.holdingsSynced).toBe(1);

      const pea = repo
        .listAccounts(USER)
        .find((account: any) => account.type === "PEA");
      expect(pea.balance).toBe(15420.75);
      expect(pea.cashBalance).toBe(120.75);
      expect(repo.listHoldings(pea.id, USER)).toHaveLength(1);

      process.env.BOURSO_FAKE_SUMMARY_MODE = "sold";
      const second = await sync();
      expect(second.errors).toEqual([]);

      const updated = repo.getAccount(pea.id, USER);
      expect(updated.balance).toBe(15420.75);
      expect(updated.cashBalance).toBe(15420.75);
      expect(repo.listHoldings(pea.id, USER)).toHaveLength(0);
    });

    it("ne supprime aucune position si la section positions est absente", async () => {
      await sync();

      process.env.BOURSO_FAKE_SUMMARY_MODE = "missing-positions";
      const result = await sync();

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({
        accountId: "acc_pea",
        step: "positions",
      });

      const pea = repo
        .listAccounts(USER)
        .find((account: any) => account.type === "PEA");
      expect(pea.balance).toBe(15420.75);
      expect(pea.cashBalance).toBe(120.75);
      expect(repo.listHoldings(pea.id, USER)).toHaveLength(1);

      const run = db
        .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
        .get();
      expect(run.status).toBe("partial");
    });

    it("utilise le solde seul pour un compte de trading non Bourso", async () => {
      process.env.BOURSO_FAKE_PEE = "1";

      const result = await sync();

      expect(result.errors).toEqual([]);
      const pee = repo
        .listAccounts(USER)
        .find((account: any) => account.name === "PEE");
      expect(pee.balance).toBe(9913.66);
      expect(pee.cashBalance).toBeNull();
      expect(pee.type).toBe("EMPLOYEE_SAVINGS");
      expect(repo.listHoldings(pee.id, USER)).toHaveLength(0);

      const run = db
        .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
        .get();
      expect(run.status).toBe("success");
    });

    it("efface un cash obsolète et signale une erreur si le résumé échoue", async () => {
      await sync();

      process.env.BOURSO_FAKE_SUMMARY_MODE = "error";
      const result = await sync();

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({
        accountId: "acc_pea",
        step: "summary",
      });

      const pea = repo
        .listAccounts(USER)
        .find((account: any) => account.type === "PEA");
      expect(pea.balance).toBe(15000);
      expect(pea.cashBalance).toBeNull();
      expect(repo.listHoldings(pea.id, USER)).toHaveLength(1);

      const overview = repo.getOverview(USER);
      expect(overview.byType.PEA).toBe(15000);

      const run = db
        .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
        .get();
      expect(run.status).toBe("partial");
    });

    it("enregistre un snapshot par compte et par jour, sans doublon", async () => {
      await sync();
      const accounts = repo.listAccounts(USER);
      const countSnapshots = () =>
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM balance_snapshots WHERE user_id = ?",
          )
          .get(USER).count;

      expect(accounts).toHaveLength(2);
      expect(countSnapshots()).toBe(2);
      const rows = db
        .prepare(
          "SELECT account_id, date, balance, source FROM balance_snapshots WHERE user_id = ?",
        )
        .all(USER);
      expect(rows.every((row: any) => row.source === BOURSO_PROVIDER)).toBe(
        true,
      );
      expect(
        rows.every((row: any) => /^\d{4}-\d{2}-\d{2}$/.test(row.date)),
      ).toBe(true);

      await sync();
      expect(countSnapshots()).toBe(2);
    });

    it("archive un compte absent d'un second export complet", async () => {
      await sync();
      const pea = repo
        .listAccounts(USER)
        .find((account: any) => account.type === "PEA");
      expect(pea).toBeTruthy();

      const bankingOnlyCli = fakeCli.replace(
        /\nAccount \{\n {4}id: "acc_pea",[\s\S]*?\n\}\n/,
        "\n",
      );
      expect(bankingOnlyCli).not.toContain('id: "acc_pea"');
      process.env.BOURSO_CLI_PATH = writeCli(
        bankingOnlyCli,
        "bourso-cli-banking",
      );

      const result = await sync();
      expect(result.errors).toEqual([]);
      expect(result.archivedAccounts).toBe(1);

      const archived = repo
        .listAccounts(USER, { includeArchived: true })
        .find((account: any) => account.id === pea.id);
      expect(archived.isArchived).toBe(true);
    });

    it("n'archive pas un compte absent après un run partiel", async () => {
      await sync();
      const pea = repo
        .listAccounts(USER)
        .find((account: any) => account.type === "PEA");
      expect(pea).toBeTruthy();

      const bankingOnlyCli = fakeCli.replace(
        /\nAccount \{\n {4}id: "acc_pea",[\s\S]*?\n\}\n/,
        "\n",
      );
      const failingTxCli = bankingOnlyCli.replace(
        'if (command === "transactions") {',
        'if (command === "transactions") { console.error("transactions indisponibles"); process.exit(1);',
      );
      expect(failingTxCli).toContain("transactions indisponibles");
      process.env.BOURSO_CLI_PATH = writeCli(
        failingTxCli,
        "bourso-cli-failing",
      );

      const result = await sync();
      expect(result.errors).toEqual([
        expect.objectContaining({ step: "transactions" }),
      ]);

      const stillActive = repo.getAccount(pea.id, USER);
      expect(stillActive.isArchived).toBe(false);
      const run = db
        .prepare("SELECT status FROM sync_runs ORDER BY rowid DESC LIMIT 1")
        .get();
      expect(run.status).toBe("partial");
    });
  });

  it("refuse une connexion d'un autre provider", async () => {
    const connection = repo.createConnector("Romain", {
      provider: "enable-banking",
      label: "Enable Banking",
      status: "active",
    });

    await expect(
      syncBoursoSidecar({
        repository: repo,
        userId: "Romain",
        connectionId: connection.id,
        customerId: "customer",
        password: "password",
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "INVALID_CONNECTION",
    });
    expect(
      repo
        .listAccounts("Romain")
        .filter((account: any) => account.provider === BOURSO_PROVIDER),
    ).toHaveLength(0);
  });

  it("refuse un connectionId inconnu sans créer de connexion", async () => {
    await expect(
      syncBoursoSidecar({
        repository: repo,
        userId: "Romain",
        connectionId: "connexion-inconnue",
        customerId: "customer",
        password: "password",
      }),
    ).rejects.toMatchObject({
      status: 404,
      code: "CONNECTION_NOT_FOUND",
    });
    expect(repo.listConnectors("Romain")).toHaveLength(0);
  });
});
