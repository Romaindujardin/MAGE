import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getEtfBreakdown: vi.fn(),
  getEtfCatalog: vi.fn(),
  getEtfProfile: vi.fn(),
  getMarketIndices: vi.fn(),
  getQuote: vi.fn(),
  refreshPrices: vi.fn(),
  searchSymbols: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Romain" }),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

import Market from "../../../src/pages/Market";

const breakdown = {
  totalValue: 12000,
  assetCount: 2,
  summary: {
    techWeight: 24.5,
    usWeight: 61,
    top10Concentration: 17.5,
    uniqueCompaniesCount: 42,
  },
  sectors: [
    { sector: "Technologie", weight: 45, value: 5400, color: "#3b82f6" },
    { sector: "Santé", weight: 30, value: 3600, color: "#10b981" },
    { sector: "Finance", weight: 25, value: 3000, color: "#f59e0b" },
  ],
  countries: [
    { country: "États-Unis", weight: 61, value: 7320, flag: "🇺🇸" },
    { country: "France", weight: 39, value: 4680, flag: "🇫🇷" },
  ],
  topHoldings: [
    {
      name: "Apple Inc.",
      ticker: "AAPL",
      sector: "Technologie",
      value: 1200,
      weight: 10,
    },
    {
      name: "Microsoft",
      ticker: "MSFT",
      sector: "Technologie",
      value: 900,
      weight: 7.5,
    },
  ],
  assets: [],
};

const catalog = [
  {
    id: "cw8",
    name: "Amundi MSCI World",
    symbols: ["CW8.PA"],
    description: "ETF actions internationales",
    benchmark: "MSCI World",
    sectors: { Technologie: 25 },
    countries: { "États-Unis": 70 },
    topHoldings: [],
  },
  {
    id: "sp500",
    name: "BNP Easy S&P 500",
    symbols: ["ESE.PA"],
    description: "ETF actions américaines",
    benchmark: "S&P 500",
    sectors: { Technologie: 30 },
    countries: { "États-Unis": 100 },
    topHoldings: [],
  },
];

const indices = [
  {
    ticker: "^FCHI",
    name: "CAC 40",
    price: 8000,
    change: 40,
    changePercent: 0.5,
    currency: "EUR",
    exchange: "Euronext Paris",
    previousClose: 7960,
    dayHigh: 8020,
    dayLow: 7940,
    fiftyTwoWeekHigh: 8500,
    fetchedAt: "2026-12-17T10:00:00Z",
  },
  {
    ticker: "BTC-EUR",
    name: "Bitcoin EUR",
    price: 60000,
    change: -900,
    changePercent: -1.48,
    currency: "EUR",
    exchange: "Crypto",
  },
  {
    ticker: "GC=F",
    name: "Or",
    price: 2400,
    change: 12,
    changePercent: 0.5,
    currency: "USD",
    exchange: "COMEX",
  },
];

const quote = {
  ticker: "^FCHI",
  name: "CAC 40",
  price: 8000,
  change: 40,
  changePercent: 0.5,
  currency: "EUR",
  exchange: "Euronext Paris",
  previousClose: 7960,
  dayHigh: 8020,
  dayLow: 7940,
  fiftyTwoWeekHigh: 8500,
  fetchedAt: "2026-12-17T10:00:00Z",
};

const renderMarket = () =>
  render(
    <MemoryRouter>
      <Market />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.getEtfBreakdown.mockResolvedValue(breakdown);
  apiMocks.getEtfCatalog.mockResolvedValue(catalog);
  apiMocks.getMarketIndices.mockResolvedValue(indices);
  apiMocks.getQuote.mockImplementation(async (ticker: string) => ({
    ...quote,
    ticker,
    name: ticker === "CW8.PA" ? "Amundi MSCI World" : "CAC 40",
  }));
  apiMocks.getEtfProfile.mockResolvedValue({
    ...catalog[0],
    id: "cw8",
    name: "Amundi MSCI World",
  });
  apiMocks.searchSymbols.mockResolvedValue([
    { ticker: "CW8.PA", name: "Amundi MSCI World", exchange: "Euronext" },
  ]);
  apiMocks.refreshPrices.mockResolvedValue({
    updated: 12,
    failed: [],
    accounts: 1,
  });
});

describe("page Market", () => {
  it("charge les données du profil et affiche l'onglet ETF par défaut", async () => {
    renderMarket();
    expect(screen.getByRole("heading", { name: "Marché" })).toBeInTheDocument();
    expect(screen.getByText(/Profil de Romain/)).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getEtfBreakdown).toHaveBeenCalledWith("Romain"),
    );
    expect(apiMocks.getEtfCatalog).toHaveBeenCalled();
    expect(apiMocks.getMarketIndices).toHaveBeenCalledWith(undefined, false);
    expect(apiMocks.getQuote).toHaveBeenCalledWith("^FCHI", false);
    expect(
      screen.getByText("Répartition & Look-Through ETF"),
    ).toBeInTheDocument();
  });

  it("affiche les KPI, la répartition sectorielle et les principales lignes", async () => {
    renderMarket();
    await waitFor(
      () => {
        expect(screen.getByText("24,5 %")).toBeInTheDocument();
        expect(screen.getByText("61 %")).toBeInTheDocument();
        expect(screen.getByText("17,5 %")).toBeInTheDocument();
        expect(screen.getByText("42 sociétés sous-jacentes")).toBeInTheDocument();
        expect(
          screen.getByText("2 actif(s) sous surveillance"),
        ).toBeInTheDocument();
        expect(screen.getByText("Apple Inc.")).toBeInTheDocument();
        expect(screen.getByText("Microsoft")).toBeInTheDocument();
        expect(
          screen.getByText("Répartition Sectorielle Consolidée"),
        ).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  });

  it("affiche l'état vide quand aucune ligne d'investissement n'existe", async () => {
    apiMocks.getEtfBreakdown.mockResolvedValue({
      ...breakdown,
      sectors: [],
      countries: [],
      topHoldings: [],
      totalValue: 0,
      assetCount: 0,
    });
    renderMarket();
    const emptyMessages = await screen.findAllByText(
      "Aucune ligne d'investissement trouvée.",
      {},
      { timeout: 2000 },
    );
    expect(emptyMessages.length).toBeGreaterThanOrEqual(2);
    await waitFor(
      () =>
        expect(
          screen.getByText("Aucune entreprise sous-jacente identifiée."),
        ).toBeInTheDocument(),
      { timeout: 3000 },
    );
  });

  it("sélectionne un ETF du catalogue et charge sa fiche", async () => {
    renderMarket();
    const sp500Button = await screen.findByText("BNP Easy S&P 500");
    fireEvent.click(sp500Button.closest("button")!);
    await waitFor(() =>
      expect(apiMocks.getEtfProfile).toHaveBeenCalledWith("sp500"),
    );
  });

  it("affiche les indices, filtre par catégorie et ouvre la fiche d'une cotation", async () => {
    renderMarket();
    await waitFor(() => expect(apiMocks.getEtfBreakdown).toHaveBeenCalled());

    fireEvent.click(
      screen.getByRole("button", { name: /Baromètres & Grands Indices/ }),
    );
    expect(
      screen.getByText("Baromètres & Grands Indices Mondiaux"),
    ).toBeInTheDocument();
    expect(screen.getByText("CAC 40")).toBeInTheDocument();
    expect(screen.getByText("Bitcoin EUR")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Crypto" }));
    expect(screen.queryByText("CAC 40")).not.toBeInTheDocument();
    expect(screen.getByText("Bitcoin EUR")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Matières 1ères" }));
    expect(screen.getByText("Or")).toBeInTheDocument();
    expect(screen.queryByText("Bitcoin EUR")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Tous" }));
    fireEvent.click(screen.getByText("Bitcoin EUR"));
    await waitFor(() =>
      expect(apiMocks.getQuote).toHaveBeenCalledWith("BTC-EUR", false),
    );
    expect(
      screen.getByRole("button", { name: /Recherche & Fiche Titre/ }),
    ).toBeInTheDocument();
  });

  it("recherche un symbole et inspecte un raccourci populaire", async () => {
    apiMocks.getQuote.mockImplementation(async (ticker: string) => ({
      ...quote,
      ticker,
      name: ticker === "CW8.PA" ? "Amundi MSCI World" : "CAC 40",
    }));
    renderMarket();
    await waitFor(() => expect(apiMocks.getEtfBreakdown).toHaveBeenCalled());

    fireEvent.click(
      screen.getByRole("button", { name: /Recherche & Fiche Titre/ }),
    );
    const input = screen.getByPlaceholderText(
      "Ex : CW8, PE500, LVMH, AAPL, BTC...",
    );
    fireEvent.change(input, { target: { value: "CW8" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(apiMocks.searchSymbols).toHaveBeenCalledWith("CW8"),
    );
    expect(await screen.findByText("CW8.PA")).toBeInTheDocument();

    fireEvent.click(screen.getByText("CW8.PA"));
    await waitFor(() =>
      expect(apiMocks.getQuote).toHaveBeenCalledWith("CW8.PA", false),
    );
    expect(screen.getAllByText("Amundi MSCI World").length).toBeGreaterThan(0);
  });

  it("affiche une erreur de cotation dans la fiche titre", async () => {
    apiMocks.getQuote.mockRejectedValue(new Error("Cours indisponible"));
    renderMarket();
    await waitFor(() => expect(apiMocks.getQuote).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { name: /Recherche & Fiche Titre/ }),
    );
    expect(
      await screen.findByText("Cours indisponible", {}, { timeout: 2000 }),
    ).toBeInTheDocument();
  });

  it("actualise tous les cours et affiche un succès", async () => {
    renderMarket();
    await waitFor(() => expect(apiMocks.getEtfBreakdown).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { name: /Actualiser les cours/ }),
    );
    await waitFor(() =>
      expect(apiMocks.refreshPrices).toHaveBeenCalledWith("Romain", true),
    );
    expect(
      await screen.findByText("12 cours actualisés avec succès."),
    ).toBeInTheDocument();
    expect(apiMocks.getMarketIndices).toHaveBeenLastCalledWith(undefined, true);
  });

  it("signale les échecs partiels du rafraîchissement des cours", async () => {
    apiMocks.refreshPrices.mockResolvedValueOnce({
      updated: 10,
      failed: [{ ticker: "ABC", error: "timeout" }],
      accounts: 1,
    });
    renderMarket();
    await waitFor(() => expect(apiMocks.getEtfBreakdown).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { name: /Actualiser les cours/ }),
    );
    expect(
      await screen.findByText(
        "10 cours actualisés avec succès, 1 échec(s).",
      ),
    ).toBeInTheDocument();
  });

  it("affiche l'erreur si le rafraîchissement global échoue", async () => {
    apiMocks.refreshPrices.mockRejectedValueOnce(new Error("Yahoo HS"));
    renderMarket();
    await waitFor(() => expect(apiMocks.getEtfBreakdown).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { name: /Actualiser les cours/ }),
    );
    expect(await screen.findByText("Yahoo HS")).toBeInTheDocument();
  });
});
