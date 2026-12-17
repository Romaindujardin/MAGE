import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  completeConnection,
  createLoan,
  createProperty,
  deleteIntegrationSettings,
  deleteLoan,
  deleteProperty,
  disconnect,
  geocodeProperty,
  getCountries,
  getConnections,
  getEtfBreakdown,
  getEtfCatalog,
  getEtfProfile,
  getIntegrationStatus,
  getLoanSchedule,
  getLoans,
  getProperties,
  getProperty,
  getSyncRuns,
  getValuations,
  importAccountCsv,
  saveIntegrationSettings,
  searchInstitutions,
  startConnection,
  syncAllConnections,
  syncConnection,
  updateLoan,
  updateProperty,
  valuateProperty,
} from "../../../src/services/mageApi";
import {
  bodyAsJson,
  callInit,
  callUrl,
  jsonResponse,
  setupFetch,
  type FetchMock,
} from "./apiTestUtils";

let fetchMock: FetchMock;

beforeEach(() => {
  fetchMock = setupFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mageApi — connexions bancaires", () => {
  it("charge les connexions, le statut, les pays et les institutions", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          connections: [{ id: "c1" }],
          status: { configured: true, available: true },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: { configured: false, available: true } }),
      )
      .mockResolvedValueOnce(jsonResponse({ countries: ["FR", "DE"] }))
      .mockResolvedValueOnce(
        jsonResponse({
          institutions: [{ id: "inst1", name: "BoursoBank" }],
        }),
      );

    const connections = await getConnections("Romain");
    expect(connections.connections).toHaveLength(1);
    expect(connections.status.configured).toBe(true);
    expect(callUrl(fetchMock, 0).pathname).toBe("/api/mage/connections");
    expect(callUrl(fetchMock, 0).searchParams.get("user_id")).toBe("Romain");

    expect((await getIntegrationStatus()).configured).toBe(false);
    expect(callUrl(fetchMock, 1).pathname).toBe(
      "/api/mage/connections/status",
    );

    expect(await getCountries()).toEqual(["FR", "DE"]);
    const institutions = await searchInstitutions("bourso", "FR");
    expect(institutions).toHaveLength(1);
    expect(callUrl(fetchMock, 3).searchParams.get("query")).toBe("bourso");
    expect(callUrl(fetchMock, 3).searchParams.get("country")).toBe("FR");
  });

  it("enregistre et supprime les réglages d'intégration", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ status: { configured: true } }))
      .mockResolvedValueOnce(jsonResponse({ status: { configured: false } }));

    const saved = await saveIntegrationSettings({
      applicationId: "app-id",
      privateKey: "-----BEGIN KEY-----",
      redirectUri: "https://mage.example/callback",
    });
    expect(saved.configured).toBe(true);
    expect(callInit(fetchMock, 0).method).toBe("PUT");
    expect(bodyAsJson(fetchMock, 0)).toMatchObject({
      applicationId: "app-id",
      redirectUri: "https://mage.example/callback",
    });

    const removed = await deleteIntegrationSettings();
    expect(removed.configured).toBe(false);
    expect(callInit(fetchMock, 1).method).toBe("DELETE");
  });

  it("démarre, termine et synchronise une connexion Enable Banking", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          connection: { id: "c1" },
          url: "https://bank.example/auth",
          state: "state1",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: "success", accountsSynced: 2 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: "success", accountsSynced: 1 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ results: [{ status: "success" }] }),
      )
      .mockResolvedValueOnce(jsonResponse({ deleted: true }))
      .mockResolvedValueOnce(jsonResponse({ runs: [{ id: "r1" }] }));

    const started = await startConnection("Romain", "inst1", "Compte joint");
    expect(started.url).toBe("https://bank.example/auth");
    expect(bodyAsJson(fetchMock, 0)).toMatchObject({
      user_id: "Romain",
      institution_id: "inst1",
      label: "Compte joint",
    });

    const completed = await completeConnection(
      "Romain",
      "https://mage.example/cb?code=1",
    );
    expect(completed.accountsSynced).toBe(2);
    expect(callUrl(fetchMock, 1).pathname).toBe(
      "/api/mage/connections/enable-banking/complete",
    );

    const synced = await syncConnection("c1", "Romain", true);
    expect(synced.status).toBe("success");
    expect(bodyAsJson(fetchMock, 2)).toEqual({
      user_id: "Romain",
      force: true,
    });

    const all = await syncAllConnections("Romain", true);
    expect(all).toEqual([{ status: "success" }]);
    expect(callUrl(fetchMock, 3).pathname).toBe(
      "/api/mage/connections/sync-all",
    );

    await disconnect("c1", "Romain", true);
    expect(callInit(fetchMock, 4).method).toBe("DELETE");
    expect(callUrl(fetchMock, 4).searchParams.get("archive_accounts")).toBe("1");

    const runs = await getSyncRuns("c1", "Romain");
    expect(runs).toEqual([{ id: "r1" }]);
  });

  it("n'ajoute pas archive_accounts quand la valeur est false", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ deleted: true }));
    await disconnect("c1", "Romain");
    expect(callUrl(fetchMock).searchParams.has("archive_accounts")).toBe(false);
  });
});

describe("mageApi — immobilier", () => {
  it("liste, lit, crée, modifie et supprime un bien", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ properties: [{ id: "p1" }] }))
      .mockResolvedValueOnce(
        jsonResponse({ property: { id: "p1" }, valuations: [{ id: "v1" }] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ property: { id: "p1" }, account: { id: "a1" } }),
      )
      .mockResolvedValueOnce(jsonResponse({ property: { id: "p1", name: "B" } }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }));

    expect(await getProperties("Romain")).toEqual([{ id: "p1" }]);
    const detail = await getProperty("p1", "Romain");
    expect(detail.valuations).toHaveLength(1);
    expect(callUrl(fetchMock, 1).pathname).toBe("/api/mage/properties/p1");

    const created = await createProperty("Romain", {
      name: "Appartement",
      purchasePrice: 200000,
    });
    expect(created.account.id).toBe("a1");
    expect(bodyAsJson(fetchMock, 2)).toMatchObject({
      user_id: "Romain",
      name: "Appartement",
      purchasePrice: 200000,
    });

    const updated = await updateProperty("p1", "Romain", { name: "B" });
    expect(updated.name).toBe("B");
    expect(callInit(fetchMock, 3).method).toBe("PATCH");

    await deleteProperty("p1", "Romain");
    expect(callInit(fetchMock, 4).method).toBe("DELETE");
  });

  it("géocode, estime et lit les valorisations d'un bien", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          property: { id: "p1", latitude: 48.8, longitude: 2.3 },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          status: "manual_updated",
          property: { id: "p1" },
          valuation: { id: "v2" },
          reindexed: true,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ valuations: [{ id: "v1" }] }));

    const geocoded = await geocodeProperty("p1", "Romain");
    expect(geocoded.latitude).toBe(48.8);
    expect(geocoded.longitude).toBe(2.3);
    expect(callInit(fetchMock, 0).method).toBe("POST");

    const valued = await valuateProperty("p1", "Romain", "manual", 250000);
    expect(valued.reindexed).toBe(true);
    expect(bodyAsJson(fetchMock, 1)).toEqual({
      user_id: "Romain",
      mode: "manual",
      value: 250000,
    });

    const valuations = await getValuations("p1", "Romain");
    expect(valuations).toEqual([{ id: "v1" }]);
    expect(callUrl(fetchMock, 2).pathname).toBe(
      "/api/mage/properties/p1/valuations",
    );
  });
});

describe("mageApi — prêts, ETF et import CSV", () => {
  it("gère le cycle de vie des prêts et l'échéancier", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ loans: [{ id: "l1" }] }))
      .mockResolvedValueOnce(
        jsonResponse({ loan: { id: "l1" }, account: {}, summary: {} }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ loan: { id: "l1", annualRate: 1.5 } }),
      )
      .mockResolvedValueOnce(jsonResponse({ deleted: true }))
      .mockResolvedValueOnce(
        jsonResponse({ installments: [{ number: 1 }], summary: {} }),
      );

    expect(await getLoans("Romain")).toEqual([{ id: "l1" }]);
    const created = await createLoan("Romain", {
      name: "Crédit",
      principal: 100000,
      annual_rate: 1.5,
      term_months: 240,
      start_date: "2026-01-01",
    });
    expect(created.loan.id).toBe("l1");
    expect(bodyAsJson(fetchMock, 1)).toMatchObject({
      user_id: "Romain",
      principal: 100000,
    });

    const updated = await updateLoan("l1", "Romain", { annual_rate: 1.5 });
    expect(updated.annualRate).toBe(1.5);
    expect(callInit(fetchMock, 2).method).toBe("PATCH");

    await deleteLoan("l1", "Romain");
    expect(callInit(fetchMock, 3).method).toBe("DELETE");

    const schedule = await getLoanSchedule("l1", "Romain", "2026-06-01");
    expect(schedule.installments).toHaveLength(1);
    expect(callUrl(fetchMock, 4).pathname).toBe("/api/mage/loans/l1/schedule");
    expect(callUrl(fetchMock, 4).searchParams.get("as_of")).toBe("2026-06-01");
  });

  it("lit la décomposition et le catalogue des ETF", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ totalValue: 1000, etfs: [], holdings: [] }),
      )
      .mockResolvedValueOnce(jsonResponse({ catalog: [{ isin: "FR001" }] }))
      .mockResolvedValueOnce(
        jsonResponse({ profile: { isin: "FR001", name: "World" } }),
      );

    const breakdown = await getEtfBreakdown("Romain");
    expect(breakdown.totalValue).toBe(1000);
    expect(callUrl(fetchMock, 0).pathname).toBe(
      "/api/mage/market/etf-breakdown",
    );

    const catalog = await getEtfCatalog();
    expect(catalog).toHaveLength(1);
    expect(callUrl(fetchMock, 1).pathname).toBe(
      "/api/mage/market/etf-catalog",
    );

    const profile = await getEtfProfile("CW8");
    expect(profile.name).toBe("World");
    expect(callUrl(fetchMock, 2).searchParams.get("query")).toBe("CW8");
  });

  it("importe un compte depuis un CSV", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        success: true,
        mode: "TRANSACTIONS",
        accountId: "a1",
        account: { id: "a1" },
        importedCount: 2,
        totalValue: 0,
      }),
    );
    const result = await importAccountCsv("Romain", {
      accountId: "a1",
      mode: "TRANSACTIONS",
      items: [{ date: "2026-01-01", amount: -10, label: "Test" }],
    });
    expect(result.importedCount).toBe(2);
    expect(callUrl(fetchMock).pathname).toBe("/api/mage/accounts/import-csv");
    expect(bodyAsJson(fetchMock)).toMatchObject({
      user_id: "Romain",
      accountId: "a1",
      mode: "TRANSACTIONS",
    });
  });
});
