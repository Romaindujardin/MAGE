import "./shims";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { MageRepository } from "../server/services/mageRepository.js";
import { PROVIDERS } from "../server/connectors/types.js";
import {
  FORTUNEO_PROVIDER,
  applyFortuneoExport,
  deleteFortuneoCredentials,
  getFortuneoSavedCredentials,
  getFortuneoStatus,
  mapFortuneoAccountType,
  mapFortuneoPosition,
  mapFortuneoTransaction,
  saveFortuneoLogin,
} from "../server/services/fortuneoSidecarService.js";
import { getUserSecret } from "../server/services/userSecretsService.js";

const USER = "TestFortuneoSidecar";

const fortuneoExport = () => ({
  schema: "fortuneo-sidecar/export/v1",
  status: "ok",
  accounts: [
    {
      id: "fortuneo-checking-1",
      label: "Compte de chèques Fortuneo",
      kind: "banking",
      type: "checking",
      typeLabel: "Compte courant",
      balance: 950.25,
      currency: "EUR",
      iban: "FR7612345678901234567890123",
      transactions: [
        {
          id: "ftx-1",
          dedupKey: "fortuneo:fortuneo-checking-1:ftx-1",
          date: "2026-02-03",
          amount: -25.4,
          currency: "EUR",
          label: "Paiement carte",
        },
      ],
      positions: [],
    },
    {
      id: "fortuneo-pea-1",
      label: "PEA Fortuneo",
      kind: "trading",
      type: "pea",
      typeLabel: "PEA",
      balance: 1600,
      currency: "EUR",
      transactions: [],
      positions: [
        {
          label: "Air Liquide",
          code: "FR0000120073",
          codeType: "ISIN",
          stockSymbol: "AI",
          quantity: 10,
          unitPrice: 150,
          unitValue: 160,
          valuation: 1600,
          currency: "EUR",
          assetCategory: "action",
        },
      ],
    },
  ],
  errors: [],
});

describe("Fortuneo Sidecar Service", () => {
  let db: any;
  let repository: any;

  beforeEach(() => {
    db = new Database(":memory:");
    initializeMageSchema(db);
    repository = new MageRepository(db);
  });

  it("classe les comptes Fortuneo", () => {
    expect(mapFortuneoAccountType({ kind: "banking" })).toBe("CHECKING");
    expect(mapFortuneoAccountType({ kind: "savings" })).toBe("SAVINGS");
    expect(mapFortuneoAccountType({ kind: "trading", typeLabel: "PEA" })).toBe(
      "PEA",
    );
    expect(
      mapFortuneoAccountType({ kind: "trading", typeLabel: "Compte-titres" }),
    ).toBe("SECURITIES");
    expect(mapFortuneoAccountType({ kind: "loan" })).toBe("LOAN");
    expect(
      mapFortuneoAccountType({ kind: "trading", typeLabel: "PEE" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapFortuneoAccountType({ kind: "savings", label: "PERCO" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapFortuneoAccountType({ kind: "loan", label: "Prêt participation" }),
    ).toBe("LOAN");
  });

  it("mappe transactions et positions Fortuneo", () => {
    expect(
      mapFortuneoTransaction(
        {
          id: "ftx-1",
          dedupKey: "fortuneo:fortuneo-checking-1:ftx-1",
          date: "2026-02-03",
          amount: -25.4,
          label: "Paiement carte",
        },
        "fortuneo-checking-1",
      ),
    ).toMatchObject({
      externalId: "ftx-1",
      date: "2026-02-03",
      amount: -25.4,
      label: "Paiement carte",
    });

    expect(
      mapFortuneoPosition(
        {
          label: "Air Liquide",
          code: "FR0000120073",
          codeType: "ISIN",
          stockSymbol: "AI",
          quantity: 10,
          unitPrice: 150,
          unitValue: 160,
          valuation: 1600,
          currency: "EUR",
          assetCategory: "action",
        },
        { currency: "EUR" },
      ),
    ).toMatchObject({
      isin: "FR0000120073",
      ticker: "AI",
      name: "Air Liquide",
      quantity: 10,
      costBasis: 1500,
      price: 160,
      value: 1600,
      assetClass: "EQUITY",
    });

    const tickerFromName = mapFortuneoPosition(
      {
        label: "Amundi MSCI World Swap - UCITS ETF - EUR ACC (CW8)",
        quantity: 3,
        unitPrice: 687.83,
        currency: "EUR",
      },
      { currency: "EUR" },
    );
    expect(tickerFromName).toMatchObject({ isin: null, ticker: "CW8" });

    const unidentified = mapFortuneoPosition(
      {
        label: "Fonds sans code",
        quantity: 2,
        unitPrice: 50,
        unitValue: 55,
        currency: "EUR",
      },
      { currency: "EUR" },
    );
    expect(unidentified).toMatchObject({ isin: null, ticker: null, price: 55 });
  });

  it("importe comptes, transactions et positions puis archive Enable Banking", () => {
    const ebConnection = repository.createConnector(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      label: "Fortuneo",
      status: "active",
      aspspName: "Fortuneo",
      sessionId: "eb-session",
    });
    const ebAccount = repository.upsertSyncedAccount(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      externalId: "eb-fortuneo-1",
      connectionId: ebConnection.id,
      name: "Compte Fortuneo (DSP2)",
      type: "CHECKING",
      currency: "EUR",
      balance: 100,
    });
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    const result = applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    expect(result.accountsSynced).toBe(2);
    expect(result.transactionsImported).toBe(1);
    expect(result.holdingsSynced).toBe(1);
    expect(result.errors).toEqual([]);
    expect(result.archivedAccounts).toBe(1);

    const accounts = repository.listAccounts(USER);
    expect(accounts).toHaveLength(2);
    const pea = accounts.find((entry: any) => entry.name === "PEA Fortuneo");
    expect(pea?.type).toBe("PEA");
    const holdings = repository.listHoldings(pea.id, USER);
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      isin: "FR0000120073",
      ticker: "AI",
      quantity: 10,
      price: 160,
      costBasis: 1500,
    });

    const archived = repository.getAccount(ebAccount.id, USER);
    expect(archived.isArchived).toBe(true);
    expect(
      repository.getConnector(ebConnection.id, USER).metadata.sidecarLinked,
    ).toBe(true);
  });

  it("traite les liquidités Fortuneo comme du cash sans créer de position", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });
    const account = repository.upsertSyncedAccount(USER, {
      provider: FORTUNEO_PROVIDER,
      externalId: "fortuneo-fortuneo-pea-cash",
      connectionId: connection.id,
      name: "PEA Fortuneo",
      type: "PEA",
      currency: "EUR",
      balance: 0,
    });
    // Simule la ligne héritée des versions précédentes.
    repository.upsertHolding(USER, account.id, {
      ticker: "XX-liquidity",
      name: "Liquidités",
      quantity: 0,
      price: null,
      currency: "EUR",
    });

    const result = applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: {
        schema: "fortuneo-sidecar/export/v1",
        status: "ok",
        accounts: [
          {
            id: "fortuneo-pea-cash",
            label: "PEA Fortuneo",
            kind: "trading",
            type: "pea",
            typeLabel: "PEA",
            balance: 2500,
            currency: "EUR",
            transactions: [],
            positions: [
              {
                label: "Fonds Exemple Monde",
                code: "EXM",
                codeType: "TICKER",
                stockSymbol: "EXM",
                quantity: 10,
                unitPrice: 100,
                unitValue: 100,
                valuation: 1000,
                currency: "EUR",
                assetCategory: "action",
              },
              {
                label: "Fonds Exemple Émergent",
                code: "EXE",
                codeType: "TICKER",
                stockSymbol: "EXE",
                quantity: 20,
                unitPrice: 50,
                unitValue: 50,
                valuation: 1000,
                currency: "EUR",
                assetCategory: "action",
              },
              {
                label: "Fonds Exemple Europe",
                code: "EXU",
                codeType: "TICKER",
                stockSymbol: "EXU",
                quantity: 5,
                unitPrice: 40,
                unitValue: 40,
                valuation: 200,
                currency: "EUR",
                assetCategory: "action",
              },
              {
                label: "Liquidités",
                code: "XX-liquidity",
                valuation: 300,
                currency: "EUR",
              },
            ],
          },
        ],
        errors: [],
      },
    });

    expect(result.holdingsSynced).toBe(3);

    const pea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(pea.balance).toBe(2500);
    expect(pea.cashBalance).toBe(300);

    const holdings = repository.listHoldings(pea.id, USER);
    expect(holdings).toHaveLength(3);
    expect(
      holdings.some(
        (holding: any) =>
          String(holding.ticker || "").toLowerCase() === "xx-liquidity",
      ),
    ).toBe(false);

    const overview = repository.getOverview(USER);
    expect(overview.totals.assets).toBe(2500);
    expect(overview.accounts[0].cashBalance).toBe(300);
  });

  it("mémorise l'identifiant mais jamais le mot de passe", () => {
    saveFortuneoLogin(repository, USER, "mon-identifiant");
    expect(getFortuneoSavedCredentials(repository, USER)).toEqual({
      login: "mon-identifiant",
    });
    expect(getFortuneoStatus(repository, USER)).toMatchObject({
      configured: true,
      loginSaved: true,
      passwordRequired: true,
      otpSupported: true,
    });
    expect(getUserSecret(db, USER, "fortuneoPassword")).toBeNull();

    expect(deleteFortuneoCredentials(repository, USER)).toBe(true);
    expect(getFortuneoSavedCredentials(repository, USER)).toBeNull();
  });

  it("enregistre un snapshot idempotent par compte et par jour", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    const accounts = repository.listAccounts(USER);
    const today = new Date().toISOString().slice(0, 10);
    expect(accounts).toHaveLength(2);
    for (const account of accounts) {
      const snapshots = repository.listSnapshots(account.id, USER);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]).toMatchObject({
        date: today,
        balance: account.balance,
        source: FORTUNEO_PROVIDER,
      });
    }

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    for (const account of accounts) {
      expect(repository.listSnapshots(account.id, USER)).toHaveLength(1);
    }
  });

  it("conserve solde et liquidités quand le solde est absent (DATA-16)", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });
    const initial = fortuneoExport();
    const initialPea = initial.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!initialPea) throw new Error("PEA Fortuneo absent du fixture");
    initialPea.balance = 1700;
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: initial,
    });
    const peaBefore = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(peaBefore.balance).toBe(1700);
    expect(peaBefore.cashBalance).toBe(100);
    const snapshotsBefore = repository.listSnapshots(peaBefore.id, USER).length;

    const missing = fortuneoExport();
    const missingPea = missing.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!missingPea) throw new Error("PEA Fortuneo absent du fixture");
    delete (missingPea as any).balance;
    const result = applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: missing,
    });

    const peaAfter = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(peaAfter.balance).toBe(1700);
    expect(peaAfter.cashBalance).toBe(100);
    expect(peaAfter.metadata.balanceStale).toBe(true);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: "BALANCE_MISSING" }),
    );
    expect(result.connection.metadata.lastSyncStatus).toBe("partial");
    expect(repository.listSnapshots(peaAfter.id, USER)).toHaveLength(
      snapshotsBefore,
    );
  });

  it("ne calcule pas de liquidités pour un compte courant sans positions", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });
    const checking = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "Compte de chèques Fortuneo");
    expect(checking.balance).toBe(950.25);
    expect(checking.cashBalance).toBeNull();
  });

  it("recalcule les liquidités quand la liste des positions devient vide", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });
    const sold = fortuneoExport();
    const soldPea = sold.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!soldPea) throw new Error("PEA Fortuneo absent du fixture");
    soldPea.positions = [];
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: sold,
    });
    const pea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(pea.balance).toBe(1600);
    expect(pea.cashBalance).toBe(1600);
  });

  it("signale CASH_INCONSISTENT sans liquidités négatives (DATA-16)", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });
    const payload = fortuneoExport();
    const pea = payload.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!pea) throw new Error("PEA Fortuneo absent du fixture");
    // Positions valorisées 1600 € pour un solde annoncé de 1000 €.
    pea.balance = 1000;
    const result = applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload,
    });

    const updatedPea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(updatedPea.balance).toBe(1000);
    expect(updatedPea.cashBalance).toBe(0);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: "CASH_INCONSISTENT" }),
    );
    expect(result.connection.metadata.lastSyncStatus).toBe("partial");
  });

  it("archive les comptes absents d'un export complet", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    const partial = fortuneoExport();
    partial.accounts = partial.accounts.slice(0, 1);
    const result = applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: partial,
    });

    expect(result.archivedAccounts).toBe(1);
    expect(repository.listAccounts(USER)).toHaveLength(1);
    const all = repository.listAccounts(USER, { includeArchived: true });
    const pea = all.find((entry: any) => entry.name === "PEA Fortuneo");
    expect(pea.isArchived).toBe(true);
  });

  it("n'archive pas les comptes sur un export partiel ou en erreur", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    const partial = fortuneoExport();
    partial.accounts = partial.accounts.slice(0, 1);
    partial.status = "partial";
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: partial,
    });
    expect(repository.listAccounts(USER)).toHaveLength(2);

    const withError = fortuneoExport();
    withError.accounts = withError.accounts.slice(0, 1);
    withError.errors = [
      { account: "fortuneo-pea-1", error: "Erreur export partiel" },
    ];
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: withError,
    });

    const activeNames = repository
      .listAccounts(USER)
      .map((entry: any) => entry.name);
    expect(activeNames).toContain("Compte de chèques Fortuneo");
    expect(activeNames).toContain("PEA Fortuneo");
  });

  it("supprime les positions absentes d'un export complet", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    const pea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(repository.listHoldings(pea.id, USER)).toHaveLength(1);

    const next = fortuneoExport();
    const nextPea = next.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!nextPea) throw new Error("PEA Fortuneo absent du fixture");
    nextPea.positions = [];
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: next,
    });

    const updatedPea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(repository.listHoldings(updatedPea.id, USER)).toEqual([]);
    expect(repository.listAccounts(USER)).toHaveLength(2);
  });

  it("conserve les positions quand la liste est absente", () => {
    const connection = repository.createConnector(USER, {
      provider: FORTUNEO_PROVIDER,
      label: "Fortuneo (Sidecar)",
      status: "active",
      aspspName: "Fortuneo",
    });

    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: fortuneoExport(),
    });

    const pea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(repository.listHoldings(pea.id, USER)).toHaveLength(1);

    const next = fortuneoExport();
    const nextPea = next.accounts.find(
      (entry: any) => entry.id === "fortuneo-pea-1",
    );
    if (!nextPea) throw new Error("PEA Fortuneo absent du fixture");
    delete (nextPea as any).positions;
    applyFortuneoExport({
      repository,
      userId: USER,
      connection,
      payload: next,
    });

    const updatedPea = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "PEA Fortuneo");
    expect(repository.listHoldings(updatedPea.id, USER)).toHaveLength(1);
  });
});
