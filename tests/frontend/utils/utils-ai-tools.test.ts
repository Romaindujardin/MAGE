import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/services/mageApi", () => ({
  searchSymbols: vi.fn(),
  getQuote: vi.fn(),
  getEtfProfile: vi.fn(),
  getMarketIndices: vi.fn(),
}));

import {
  ADVISOR_TOOL_DECLARATIONS,
  calculateRebalancing,
  executeAdvisorTool,
  simulateCompoundInterest,
} from "../../../src/utils/aiTools";
import {
  getEtfProfile,
  getMarketIndices,
  getQuote,
  searchSymbols,
} from "../../../src/services/mageApi";

const mocks = {
  searchSymbols: vi.mocked(searchSymbols),
  getQuote: vi.mocked(getQuote),
  getEtfProfile: vi.mocked(getEtfProfile),
  getMarketIndices: vi.mocked(getMarketIndices),
};

describe("aiTools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("déclare tous les outils attendus avec leurs paramètres requis", () => {
    const names = ADVISOR_TOOL_DECLARATIONS.map((d) => d.name);
    expect(names).toEqual([
      "search_market_asset",
      "get_asset_price_quote",
      "get_etf_lookthrough",
      "get_market_indices",
      "simulate_compound_interest",
      "calculate_rebalancing",
    ]);
    const byName = Object.fromEntries(
      ADVISOR_TOOL_DECLARATIONS.map((d) => [d.name, d]),
    );
    expect(byName.search_market_asset.parameters.required).toEqual(["query"]);
    expect(byName.get_asset_price_quote.parameters.required).toEqual(["ticker"]);
    expect(byName.get_etf_lookthrough.parameters.required).toEqual(["ticker"]);
    expect(byName.get_market_indices.parameters.properties).toEqual({});
    expect(byName.simulate_compound_interest.parameters.required).toEqual([
      "initialCapital",
      "monthlyContribution",
      "annualReturnPercent",
      "years",
    ]);
    expect(byName.calculate_rebalancing.parameters.required).toEqual([
      "holdings",
      "targetPercentages",
    ]);
    expect(
      byName.calculate_rebalancing.parameters.properties.holdings.items?.properties,
    ).toHaveProperty("currentAmount");
  });

  it("simule des intérêts composés à taux nul", () => {
    const result = simulateCompoundInterest(1000, 100, 0, 1);
    expect(result).toMatchObject({
      initialCapital: 1000,
      monthlyContribution: 100,
      annualReturnPercent: 0,
      years: 1,
      totalInvested: 2200,
      totalInterest: 0,
      finalCapital: 2200,
    });
    expect(result.milestones).toEqual([
      {
        year: 1,
        totalInvested: 2200,
        totalInterest: 0,
        totalCapital: 2200,
      },
    ]);
  });

  it("calcule les intérêts composés avec rendement et jalons", () => {
    const result = simulateCompoundInterest(10000, 200, 7, 12);
    expect(result.years).toBe(12);
    expect(result.totalInvested).toBe(10000 + 200 * 12 * 12);
    expect(result.finalCapital).toBeGreaterThan(result.totalInvested);
    expect(result.totalInterest).toBe(result.finalCapital - result.totalInvested);
    expect(result.milestones.map((m) => m.year)).toEqual([1, 5, 10, 12]);
    const last = result.milestones[result.milestones.length - 1];
    expect(last.totalCapital).toBe(result.finalCapital);
    expect(result.finalCapital).toBeGreaterThan(0);
  });

  it("borne les paramètres de simulation et gère les valeurs invalides", () => {
    expect(simulateCompoundInterest(-100, -50, -5, 0)).toMatchObject({
      initialCapital: 0,
      monthlyContribution: 0,
      annualReturnPercent: 0,
      years: 1,
      totalInvested: 0,
      totalInterest: 0,
      finalCapital: 0,
    });
    const long = simulateCompoundInterest(100, 0, 5, 80);
    expect(long.years).toBe(50);
    expect(long.milestones[long.milestones.length - 1].year).toBe(50);
    const rounded = simulateCompoundInterest(100, 0, 0, 2.6);
    expect(rounded.years).toBe(3);
  });

  it("calcule les arbitrages d'un rééquilibrage sans apport", () => {
    const result = calculateRebalancing(
      [
        { name: "Actions", currentAmount: 700 },
        { name: "Obligations", currentAmount: 300 },
      ],
      [
        { name: "Actions", targetPercent: 60 },
        { name: "Obligations", targetPercent: 40 },
      ],
    );
    expect(result).toMatchObject({
      totalCurrentValue: 1000,
      freshCashAdded: 0,
      totalTargetValue: 1000,
    });
    expect(result.actions).toEqual([
      {
        name: "Actions",
        currentAmount: 700,
        currentPercent: 70,
        targetPercent: 60,
        targetAmount: 600,
        differenceEur: -100,
        action: "VENTE",
      },
      {
        name: "Obligations",
        currentAmount: 300,
        currentPercent: 30,
        targetPercent: 40,
        targetAmount: 400,
        differenceEur: 100,
        action: "ACHAT",
      },
    ]);
  });

  it("tient compte de l'apport de cash frais et du seuil de 10 €", () => {
    const result = calculateRebalancing(
      [
        { name: "A", currentAmount: 800 },
        { name: "B", currentAmount: 200 },
        { name: "C", currentAmount: 0 },
      ],
      [
        { name: "A", targetPercent: 50 },
        { name: "B", targetPercent: 50 },
      ],
      500,
    );
    expect(result.totalCurrentValue).toBe(1000);
    expect(result.totalTargetValue).toBe(1500);
    expect(result.freshCashAdded).toBe(500);
    expect(result.actions[0].action).toBe("VENTE");
    expect(result.actions[0].targetAmount).toBe(750);
    expect(result.actions[1].action).toBe("ACHAT");
    expect(result.actions[2]).toMatchObject({
      name: "C",
      currentAmount: 0,
      targetPercent: 0,
      targetAmount: 0,
      action: "CONSERVER",
    });
  });

  it("gère les seuils, les entrées vides et les valeurs négatives", () => {
    expect(calculateRebalancing([], [])).toEqual({
      totalCurrentValue: 0,
      freshCashAdded: 0,
      totalTargetValue: 0,
      actions: [],
    });
    const result = calculateRebalancing(
      [
        { name: "A", currentAmount: -100 },
        { name: "B", currentAmount: 1003 },
      ],
      [{ name: "A", targetPercent: 50 }],
      -200,
    );
    expect(result.totalCurrentValue).toBe(1003);
    expect(result.freshCashAdded).toBe(0);
    expect(result.actions[0].currentAmount).toBe(0);
    expect(result.actions[1].targetPercent).toBe(0);
    expect(result.actions[1].action).toBe("VENTE");
    const small = calculateRebalancing(
      [{ name: "A", currentAmount: 500 }],
      [{ name: "A", targetPercent: 100 }],
    );
    expect(small.actions[0].action).toBe("CONSERVER");
  });

  it("exécute la recherche d'actifs en limitant à 6 résultats", async () => {
    mocks.searchSymbols.mockResolvedValue(
      Array.from({ length: 8 }, (_, i) => ({
        ticker: `T${i}`,
        name: `Nom ${i}`,
        exchange: "PAR",
        extra: "ignoré",
      })) as any,
    );
    const result = await executeAdvisorTool(
      "search_market_asset",
      { query: "  ETF  " },
      "Romain",
    );
    expect(mocks.searchSymbols).toHaveBeenCalledWith("ETF");
    expect(result.query).toBe("ETF");
    expect(result.count).toBe(8);
    expect(result.results).toHaveLength(6);
    expect(result.results[0]).toEqual({
      ticker: "T0",
      name: "Nom 0",
      exchange: "PAR",
    });

    expect(
      await executeAdvisorTool("search_market_asset", { query: "   " }, "Romain"),
    ).toEqual({ error: "Veuillez fournir un mot-clé de recherche." });
  });

  it("exécute la cotation d'un actif et mappe les champs", async () => {
    mocks.getQuote.mockResolvedValue({
      ticker: "CW8.PA",
      name: "Amundi MSCI World",
      price: 500,
      currency: "EUR",
      changePercent: 1.2,
      previousClose: 494,
      dayHigh: 505,
      dayLow: 492,
      fiftyTwoWeekHigh: 520,
      fiftyTwoWeekLow: 400,
      marketState: "REGULAR",
      extra: "ignoré",
    } as any);
    const result = await executeAdvisorTool(
      "get_asset_price_quote",
      { ticker: " CW8.PA " },
      "Romain",
    );
    expect(mocks.getQuote).toHaveBeenCalledWith("CW8.PA", true);
    expect(result).toEqual({
      ticker: "CW8.PA",
      name: "Amundi MSCI World",
      price: 500,
      currency: "EUR",
      changePercent: 1.2,
      previousClose: 494,
      dayHigh: 505,
      dayLow: 492,
      fiftyTwoWeekHigh: 520,
      fiftyTwoWeekLow: 400,
      marketState: "REGULAR",
    });
    expect(
      await executeAdvisorTool("get_asset_price_quote", { ticker: "" }, "Romain"),
    ).toEqual({ error: "Veuillez fournir un ticker valide." });
  });

  it("exécute l'analyse look-through d'un ETF en limitant les listes", async () => {
    mocks.getEtfProfile.mockResolvedValue({
      id: "cw8",
      name: "MSCI World",
      type: "ETF",
      benchmark: "MSCI World",
      topHoldings: Array.from({ length: 12 }, (_, i) => ({
        name: `Société ${i}`,
        weight: i,
        ticker: `S${i}`,
        extra: true,
      })),
      sectors: Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [`Secteur ${i}`, i]),
      ),
      countries: Object.fromEntries(
        Array.from({ length: 10 }, (_, i) => [`Pays ${i}`, i]),
      ),
    } as any);
    const result = await executeAdvisorTool(
      "get_etf_lookthrough",
      { ticker: "CW8.PA" },
      "Romain",
    );
    expect(mocks.getEtfProfile).toHaveBeenCalledWith("CW8.PA");
    expect(result.topHoldings).toHaveLength(10);
    expect(result.topHoldings[0]).toEqual({
      name: "Société 0",
      weight: 0,
      ticker: "S0",
    });
    expect(result.sectors).toHaveLength(8);
    expect(result.countries).toHaveLength(8);
    expect(result.sectors[0]).toEqual({ sector: "Secteur 0", weight: 0 });
    expect(result.countries[7]).toEqual({ country: "Pays 7", weight: 7 });
    expect(
      await executeAdvisorTool("get_etf_lookthrough", {}, "Romain"),
    ).toEqual({ error: "Veuillez fournir un ticker ou ISIN d'ETF." });
  });

  it("exécute la récupération des indices de marché", async () => {
    mocks.getMarketIndices.mockResolvedValue([
      {
        ticker: "^FCHI",
        name: "CAC 40",
        price: 7500,
        currency: "EUR",
        changePercent: 0.5,
        extra: "ignoré",
      },
    ] as any);
    const result = await executeAdvisorTool("get_market_indices", {}, "Romain");
    expect(mocks.getMarketIndices).toHaveBeenCalledWith(undefined, true);
    expect(result).toEqual({
      count: 1,
      indices: [
        {
          ticker: "^FCHI",
          name: "CAC 40",
          price: 7500,
          currency: "EUR",
          changePercent: 0.5,
        },
      ],
    });
  });

  it("délègue les outils de calcul et gère les outils inconnus", async () => {
    const sim = await executeAdvisorTool(
      "simulate_compound_interest",
      {
        initialCapital: 100,
        monthlyContribution: 0,
        annualReturnPercent: 0,
        years: 1,
      },
      "Romain",
    );
    expect(sim.finalCapital).toBe(100);
    const reb = await executeAdvisorTool(
      "calculate_rebalancing",
      {
        holdings: [{ name: "A", currentAmount: 100 }],
        targetPercentages: [{ name: "A", targetPercent: 100 }],
      },
      "Romain",
    );
    expect(reb.totalCurrentValue).toBe(100);
    expect(await executeAdvisorTool("outil_inconnu", {}, "Romain")).toEqual({
      error: "Outil inconnu : outil_inconnu",
    });
  });

  it("retourne une erreur structurée si un outil échoue", async () => {
    mocks.searchSymbols.mockRejectedValueOnce(new Error("API indisponible"));
    expect(
      await executeAdvisorTool("search_market_asset", { query: "CW8" }, "Romain"),
    ).toEqual({ error: "API indisponible" });
    mocks.searchSymbols.mockRejectedValueOnce("boom");
    expect(
      await executeAdvisorTool("search_market_asset", { query: "CW8" }, "Romain"),
    ).toEqual({ error: "Erreur lors de l'exécution de l'outil." });
  });
});
