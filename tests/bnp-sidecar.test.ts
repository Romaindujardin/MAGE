import "./shims";
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { MageRepository } from "../server/services/mageRepository.js";
import { PROVIDERS } from "../server/connectors/types.js";
import {
  BNP_PROVIDER,
  applyBnpExport,
  deleteBnpCredentials,
  getBnpSavedCredentials,
  getBnpStatus,
  mapBnpAccountType,
  mapBnpTransaction,
  saveBnpCustomerId,
} from "../server/services/bnpSidecarService.js";
import { getUserSecret } from "../server/services/userSecretsService.js";

const USER = "TestBnpSidecar";

const bnpExport = () => ({
  schema: "bnp-sidecar/export/v1",
  source: "direct",
  status: "ok",
  accounts: [
    {
      uid: "checking-1",
      externalId: "bnp_checking-1",
      name: "Compte de chèques",
      product: "Compte courant",
      kind: "banking",
      currency: "EUR",
      balance: 1520.5,
      availableBalance: 1500,
      iban: "FR7630006000011234567890189",
      transactions: [
        {
          id: "tx-1",
          dedupKey: "bnp:checking-1:tx-1",
          bookingDate: "2026-02-01",
          valueDate: "2026-02-01",
          amount: -12.5,
          currency: "EUR",
          description: "CARTE &amp; CO",
        },
      ],
    },
    {
      uid: "savings-1",
      externalId: "bnp_savings-1",
      name: "Livret A",
      product: "Livret A",
      kind: "savings",
      currency: "EUR",
      balance: 4200,
      transactions: [
        {
          id: "tx-2",
          dedupKey: "bnp:savings-1:tx-2",
          bookingDate: "2026-01-15",
          amount: 200,
          currency: "EUR",
          description: "Virement épargne",
        },
      ],
    },
    {
      uid: "pea-1",
      externalId: "bnp_pea-1",
      name: "PEA BNP",
      product: "PEA",
      kind: "trading",
      currency: "EUR",
      balance: 12500,
      transactions: [],
    },
  ],
  errors: [],
});

describe("BNP Sidecar Service", () => {
  let db: any;
  let repository: any;

  beforeEach(() => {
    db = new Database(":memory:");
    initializeMageSchema(db);
    repository = new MageRepository(db);
  });

  it("classe les comptes BNP courants, épargne et PEA", () => {
    expect(mapBnpAccountType({ kind: "banking" })).toBe("CHECKING");
    expect(mapBnpAccountType({ kind: "savings" })).toBe("SAVINGS");
    expect(mapBnpAccountType({ kind: "trading", name: "PEA" })).toBe("PEA");
    expect(mapBnpAccountType({ kind: "trading", name: "Compte-titres" })).toBe(
      "SECURITIES",
    );
    expect(mapBnpAccountType({ kind: "insurance" })).toBe("SECURITIES");
    expect(mapBnpAccountType({ kind: "loan" })).toBe("LOAN");
    expect(mapBnpAccountType({ kind: "trading", name: "PEE Natixis" })).toBe(
      "EMPLOYEE_SAVINGS",
    );
    expect(mapBnpAccountType({ kind: "savings", name: "PERCOL" })).toBe(
      "EMPLOYEE_SAVINGS",
    );
    expect(
      mapBnpAccountType({ kind: "loan", name: "Prêt participation" }),
    ).toBe("LOAN");
  });

  it("mappe une transaction BNP avec dédoublonnage et décodage HTML", () => {
    const transaction = mapBnpTransaction(
      {
        id: "tx-1",
        dedupKey: "bnp:checking-1:tx-1",
        bookingDate: "2026-02-01",
        amount: -12.5,
        description: "CARTE &amp; CO",
      },
      "checking-1",
    );
    expect(transaction).toMatchObject({
      externalId: "tx-1",
      dedupKey: "bnp:checking-1:tx-1",
      date: "2026-02-01",
      amount: -12.5,
      label: "CARTE & CO",
    });
  });

  it("importe tous les comptes et transactions puis archive Enable Banking", () => {
    const ebConnection = repository.createConnector(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      label: "BNP Paribas",
      status: "active",
      aspspName: "BNP Paribas",
      sessionId: "eb-session",
    });
    const ebAccount = repository.upsertSyncedAccount(USER, {
      provider: PROVIDERS.ENABLE_BANKING,
      externalId: "eb-checking-1",
      connectionId: ebConnection.id,
      name: "Compte BNP (DSP2)",
      type: "CHECKING",
      currency: "EUR",
      balance: 100,
    });
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });

    const result = applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });

    expect(result.accountsSynced).toBe(3);
    expect(result.transactionsImported).toBe(2);
    expect(result.errors).toEqual([]);
    expect(result.archivedAccounts).toBe(1);

    const accounts = repository.listAccounts(USER);
    expect(accounts).toHaveLength(3);
    const checking = accounts.find((entry: any) => entry.name === "Compte de chèques");
    const savings = accounts.find((entry: any) => entry.name === "Livret A");
    const pea = accounts.find((entry: any) => entry.name === "PEA BNP");
    expect(checking?.type).toBe("CHECKING");
    expect(savings?.type).toBe("SAVINGS");
    expect(pea?.type).toBe("PEA");
    expect(repository.listTransactions(checking.id, USER)).toHaveLength(1);
    expect(repository.listTransactions(savings.id, USER)).toHaveLength(1);

    const archived = repository.getAccount(ebAccount.id, USER);
    expect(archived.isArchived).toBe(true);
    const linked = repository.getConnector(ebConnection.id, USER);
    expect(linked.metadata.sidecarLinked).toBe(true);
    expect(linked.metadata.sidecarProvider).toBe(BNP_PROVIDER);
  });

  it("mémorise le numéro client mais jamais le code secret", () => {
    saveBnpCustomerId(repository, USER, "12345678");
    expect(getBnpSavedCredentials(repository, USER)).toEqual({
      customerId: "12345678",
    });
    expect(getBnpStatus(repository, USER)).toMatchObject({
      configured: true,
      customerIdSaved: true,
      passwordRequired: true,
      mfa: "file-broker",
      positionsSupported: false,
    });
    expect(getUserSecret(db, USER, "bnpPassword")).toBeNull();

    expect(deleteBnpCredentials(repository, USER)).toBe(true);
    expect(getBnpSavedCredentials(repository, USER)).toBeNull();
  });

  it("refuse un numéro client BNP invalide", () => {
    expect(() => saveBnpCustomerId(repository, USER, "123")).toThrow(
      /7 à 10 chiffres/,
    );
    expect(getBnpSavedCredentials(repository, USER)).toBeNull();
  });

  it("enregistre un snapshot idempotent par compte et par jour", () => {
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });

    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });

    const accounts = repository.listAccounts(USER);
    const today = new Date().toISOString().slice(0, 10);
    expect(accounts).toHaveLength(3);
    for (const account of accounts) {
      const snapshots = repository.listSnapshots(account.id, USER);
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]).toMatchObject({
        date: today,
        balance: account.balance,
        source: BNP_PROVIDER,
      });
    }

    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });

    for (const account of accounts) {
      expect(repository.listSnapshots(account.id, USER)).toHaveLength(1);
    }
  });

  it("n'enregistre pas de snapshot sans solde fiable", () => {
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });

    const result = applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: {
        schema: "bnp-sidecar/export/v1",
        status: "ok",
        accounts: [
          {
            uid: "no-balance",
            externalId: "bnp_no-balance",
            name: "Compte sans solde",
            kind: "banking",
            currency: "EUR",
            balance: null,
            transactions: [],
          },
        ],
        errors: [],
      },
    });

    expect(result.accountsSynced).toBe(1);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: "BALANCE_MISSING" }),
    );
    expect(result.connection.metadata.lastSyncStatus).toBe("partial");
    const account = repository.listAccounts(USER)[0];
    expect(repository.listSnapshots(account.id, USER)).toEqual([]);
  });

  it("conserve le solde précédent quand un export ultérieur omet le solde", () => {
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });
    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });
    const before = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "Compte de chèques");
    const snapshotsBefore = repository.listSnapshots(before.id, USER).length;

    const stale = bnpExport();
    stale.accounts = stale.accounts.slice(0, 1);
    delete (stale.accounts[0] as any).balance;
    delete (stale.accounts[0] as any).availableBalance;
    const result = applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: stale,
    });

    const after = repository
      .listAccounts(USER)
      .find((entry: any) => entry.name === "Compte de chèques");
    expect(after.balance).toBe(1520.5);
    expect(after.metadata.balanceStale).toBe(true);
    expect(result.errors).toContainEqual(
      expect.objectContaining({ code: "BALANCE_MISSING" }),
    );
    expect(result.connection.metadata.lastSyncStatus).toBe("partial");
    expect(repository.listSnapshots(after.id, USER)).toHaveLength(
      snapshotsBefore,
    );
  });

  it("archive les comptes absents d'un export complet", () => {
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });

    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });

    const partial = bnpExport();
    partial.accounts = partial.accounts.slice(0, 1);
    const result = applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: partial,
    });

    expect(result.archivedAccounts).toBe(2);
    expect(repository.listAccounts(USER)).toHaveLength(1);
    const all = repository.listAccounts(USER, { includeArchived: true });
    const savings = all.find((entry: any) => entry.name === "Livret A");
    const pea = all.find((entry: any) => entry.name === "PEA BNP");
    const checking = all.find(
      (entry: any) => entry.name === "Compte de chèques",
    );
    expect(savings.isArchived).toBe(true);
    expect(pea.isArchived).toBe(true);
    expect(checking.isArchived).toBe(false);
  });

  it("n'archive pas les comptes sur un export partiel ou en erreur", () => {
    const connection = repository.createConnector(USER, {
      provider: BNP_PROVIDER,
      label: "BNP Paribas (Sidecar)",
      status: "active",
      aspspName: "BNP Paribas",
    });

    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: bnpExport(),
    });

    const partial = bnpExport();
    partial.accounts = partial.accounts.slice(0, 1);
    partial.status = "partial";
    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: partial,
    });
    expect(repository.listAccounts(USER)).toHaveLength(3);

    const withError = bnpExport();
    withError.accounts = withError.accounts.slice(0, 1);
    withError.errors = [
      { account: "checking-1", error: "Erreur export partiel" },
    ];
    applyBnpExport({
      repository,
      userId: USER,
      connection,
      payload: withError,
    });

    const activeNames = repository
      .listAccounts(USER)
      .map((entry: any) => entry.name);
    expect(activeNames).toContain("Livret A");
    expect(activeNames).toContain("PEA BNP");
  });
});
