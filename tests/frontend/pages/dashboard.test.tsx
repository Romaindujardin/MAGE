import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getOverview: vi.fn(),
  getAllHoldings: vi.fn(),
  getAllTransactions: vi.fn(),
}));

const wealthMocks = vi.hoisted(() => ({
  getWealthHistory: vi.fn(),
  recordWealthSnapshot: vi.fn(),
  buildWealthChartSeries: vi.fn(),
}));

const csvMocks = vi.hoisted(() => ({
  buildCashflowSeries: vi.fn(),
  getTimeBucketKey: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Romain" }),
}));

vi.mock("../../../src/contexts/CurrencyContext", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/contexts/CurrencyContext")
  >("../../../src/contexts/CurrencyContext");
  return {
    ...actual,
    useCurrency: () => ({
      isMasked: false,
      formatMoney: actual.formatMoney,
      maskDigits: actual.maskDigits,
      convertAmount: (value: number) => value,
    }),
  };
});

vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/wealthHistory", () => wealthMocks);
vi.mock("../../../src/utils/csvAnalytics", () => csvMocks);
vi.mock("../../../src/components/MarketClock", () => ({
  default: () => <div data-testid="market-clock" />,
}));
vi.mock("../../../src/components/CashflowSpaghetti", () => ({
  default: () => <div data-testid="cashflow-spaghetti" />,
}));
vi.mock("../../../src/components/patrimoine/shared", () => ({
  FxWarning: () => null,
}));
vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  PieChart: () => null,
  Pie: () => null,
  Cell: () => null,
  AreaChart: () => null,
  Area: () => null,
  BarChart: () => null,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
}));

import Dashboard from "../../../src/pages/Dashboard";
import { DASHBOARD_SECTIONS } from "../../../src/utils/dashboardSections";

const overview = {
  userId: "Romain",
  totals: { assets: 21000, debts: 0, netWorth: 21000 },
  byType: { CHECKING: 5000, PEA: 15000, CRYPTO: 1000 },
  perOwner: { Romain: 21000 },
  fx: { base: "EUR", rates: {}, missing: [] },
  accounts: [
    {
      id: "a-checking",
      userId: "Romain",
      name: "Compte courant",
      type: "CHECKING",
      balance: 5000,
      currency: "EUR",
      ownerships: [],
    },
    {
      id: "a-pea",
      userId: "Romain",
      name: "PEA",
      type: "PEA",
      balance: 15000,
      currency: "EUR",
      ownerships: [{ ownerName: "Romain", sharePercent: 100 }],
    },
    {
      id: "a-crypto",
      userId: "Romain",
      name: "Bitcoin",
      type: "CRYPTO",
      balance: 1000,
      currency: "EUR",
      ownerships: [],
    },
  ],
  properties: [],
  loans: [],
  counts: { accounts: 3, properties: 0, loans: 0, holdings: 1 },
};

const holdings = [
  {
    id: "h1",
    accountId: "a-pea",
    ticker: "CW8",
    isin: "FR001",
    name: "Amundi MSCI World ETF",
    quantity: 10,
    price: 1500,
    costBasis: 1200,
    currency: "EUR",
  },
];

const transactions = [
  {
    id: "t1",
    accountId: "a-checking",
    date: "2026-12-01",
    amount: 3000,
    label: "Salaire",
    category: "Salaire",
    currency: "EUR",
  },
  {
    id: "t2",
    accountId: "a-checking",
    date: "2026-12-05",
    amount: -800,
    label: "Courses",
    category: "Alimentation",
    currency: "EUR",
  },
];

const history = [
  { t: "2026-12-01T10:00:00.000Z", v: 20000 },
  { t: "2026-12-17T10:00:00.000Z", v: 21000 },
];

const renderPage = () =>
  render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  apiMocks.getOverview.mockResolvedValue(overview);
  apiMocks.getAllHoldings.mockResolvedValue(holdings);
  apiMocks.getAllTransactions.mockResolvedValue(transactions);
  wealthMocks.getWealthHistory.mockReturnValue(history);
  wealthMocks.recordWealthSnapshot.mockReturnValue(history);
  wealthMocks.buildWealthChartSeries.mockReturnValue([
    { dateLabel: "01/12", balance: 20000 },
    { dateLabel: "17/12", balance: 21000 },
  ]);
  csvMocks.buildCashflowSeries.mockReturnValue([
    {
      key: "2026-12",
      date: "2026-12-01",
      income: 3000,
      expenses: 800,
      net: 2200,
      endingBalance: 5000,
    },
  ]);
  csvMocks.getTimeBucketKey.mockReturnValue("2026-12");
});

describe("page Dashboard", () => {
  it("affiche un chargement puis les données consolidées du profil", async () => {
    let resolveOverview!: (value: any) => void;
    apiMocks.getOverview.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOverview = resolve;
      }),
    );
    renderPage();
    expect(screen.getByText("Chargement des données...")).toBeInTheDocument();

    resolveOverview(overview);
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.getByText("Temps réel")).toBeInTheDocument();
    expect(screen.getByText("Allocation")).toBeInTheDocument();
    expect(screen.getByText("Répartition")).toBeInTheDocument();
    expect(
      screen.getByText("Toutes les Positions Détenues (Patrimoine Consolidé)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Vue transverse de vos 1 actifs")).toBeInTheDocument();
    expect(
      screen.getAllByText("Amundi MSCI World ETF").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("CW8").length).toBeGreaterThan(0);
    expect(apiMocks.getOverview).toHaveBeenCalledWith("Romain");
    expect(apiMocks.getAllHoldings).toHaveBeenCalledWith("Romain");
    expect(apiMocks.getAllTransactions).toHaveBeenCalledWith("Romain", {
      limit: 2000,
    });
    expect(wealthMocks.getWealthHistory).toHaveBeenCalledWith("Romain");
    await waitFor(() =>
      expect(wealthMocks.recordWealthSnapshot).toHaveBeenCalledWith(
        "Romain",
        21000,
      ),
    );
    expect(csvMocks.buildCashflowSeries).toHaveBeenCalled();
  });

  it("affiche l'état vide quand aucun actif ni liquidité n'existe", async () => {
    apiMocks.getOverview.mockRejectedValue(new Error("API HS"));
    apiMocks.getAllHoldings.mockRejectedValue(new Error("API HS"));
    apiMocks.getAllTransactions.mockRejectedValue(new Error("API HS"));
    renderPage();
    await waitFor(
      () => {
        expect(screen.getByText("Aucun actif trouvé")).toBeInTheDocument();
        expect(
          screen.getByText("Gérer les comptes et patrimoines"),
        ).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    expect(wealthMocks.recordWealthSnapshot).not.toHaveBeenCalled();
  });

  it("garde les comptes bancaires visibles même sans position", async () => {
    apiMocks.getAllHoldings.mockResolvedValue([]);
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Aucun actif trouvé")).not.toBeInTheDocument();
    expect(screen.getByText("Vue transverse de vos 0 actifs")).toBeInTheDocument();
    expect(screen.getAllByText("Compte courant").length).toBeGreaterThan(0);
  });

  it("change la période de l'historique du patrimoine net", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    const button = screen.getByRole("button", { name: "1A" });
    fireEvent.click(button);
    expect(button).toHaveClass("active");
    expect(wealthMocks.buildWealthChartSeries).toHaveBeenLastCalledWith(
      history,
      "1A",
    );
    fireEvent.click(screen.getByRole("button", { name: "ALL" }));
    expect(wealthMocks.buildWealthChartSeries).toHaveBeenLastCalledWith(
      history,
      "ALL",
    );
  });

  it("recherche et filtre les positions par type d'actif", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    const positionsCard = screen
      .getByText("Toutes les Positions Détenues (Patrimoine Consolidé)")
      .closest<HTMLElement>(".card")!;
    const positions = within(positionsCard);
    expect(
      positions.getByText("Amundi MSCI World ETF"),
    ).toBeInTheDocument();
    const search = screen.getByPlaceholderText("Rechercher un actif...");

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(
      positions.queryByText("Amundi MSCI World ETF"),
    ).not.toBeInTheDocument();
    fireEvent.change(search, { target: { value: "CW8" } });
    expect(
      positions.getByText("Amundi MSCI World ETF"),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: "Actions" }));
    expect(
      positions.queryByText("Amundi MSCI World ETF"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ETF" }));
    expect(
      positions.getByText("Amundi MSCI World ETF"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Crypto" }));
    expect(
      positions.queryByText("Amundi MSCI World ETF"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tous" }));
    expect(
      positions.getByText("Amundi MSCI World ETF"),
    ).toBeInTheDocument();
  });

  it("recharge les données quand l'application émet un événement de mise à jour", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(apiMocks.getOverview).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event("mageUpdated"));
    });
    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalledTimes(2));
    expect(apiMocks.getAllHoldings).toHaveBeenCalledTimes(2);
    expect(apiMocks.getAllTransactions).toHaveBeenCalledTimes(2);
  });

  it("affiche les raccourcis vers le patrimoine et la gestion des comptes", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    const links = screen.getAllByRole("link");
    expect(
      links.some((link) => link.getAttribute("href") === "/patrimoine"),
    ).toBe(true);
    expect(screen.getByTestId("market-clock")).toBeInTheDocument();
  });

  it("affiche les métriques de performance et la répartition par compte", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.getByText("Total des Actifs")).toBeInTheDocument();
    expect(screen.getByText("Plus Forte Ligne")).toBeInTheDocument();
    expect(
      screen.getByText("Répartition par Classe d'Actifs"),
    ).toBeInTheDocument();
    expect(screen.getByText("3 comptes")).toBeInTheDocument();
    expect(screen.getAllByText("PEA").length).toBeGreaterThan(0);
  });

  it("masque les blocs désactivés dans les paramètres du profil", async () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        dashboardSections: {
          marketClock: false,
          allocation: false,
          accountBreakdown: false,
          metricReturn: false,
          allPositions: false,
          envelopeDetails: false,
        },
      }),
    );
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("market-clock")).not.toBeInTheDocument();
    expect(screen.queryByText("Allocation")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Poids et valorisation de chaque compte"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Rendement")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Toutes les Positions Détenues (Patrimoine Consolidé)"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Afficher les détails par enveloppe"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Total des Actifs")).toBeInTheDocument();
    expect(screen.getByText("Gain / Perte")).toBeInTheDocument();
  });

  it("affiche un message quand tous les blocs de la page d'accueil sont masqués", async () => {
    const dashboardSections = Object.fromEntries(
      DASHBOARD_SECTIONS.map((section) => [section.id, false]),
    );
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ dashboardSections }),
    );
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Tous les blocs sont masqués")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("market-clock")).not.toBeInTheDocument();
    expect(screen.queryByText("Patrimoine net")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Ouvrir les paramètres" }),
    ).toHaveAttribute("href", "/settings/Romain");
  });

  it("élargit les blocs restants quand leurs voisins sont masqués", async () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        dashboardSections: {
          allocation: false,
          metricGainLoss: false,
          metricReturn: false,
          metricActivePortfolios: false,
          metricInvestmentRate: false,
        },
      }),
    );
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.getByText("Patrimoine net").closest(".card")).toHaveClass(
      "lg:col-span-3",
    );
    expect(
      screen
        .getByText("Poids et valorisation de chaque compte")
        .closest(".card"),
    ).toHaveClass("lg:col-span-12");
    expect(screen.queryByText("Gain / Perte")).not.toBeInTheDocument();
  });

  it("met à jour les blocs affichés quand les paramètres changent", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("market-clock")).toBeInTheDocument();

    act(() => {
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({ dashboardSections: { marketClock: false } }),
      );
      window.dispatchEvent(
        new CustomEvent("userSettingsUpdated", {
          detail: { username: "Romain" },
        }),
      );
    });

    await waitFor(() =>
      expect(screen.queryByTestId("market-clock")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Patrimoine net")).toBeInTheDocument();
  });

  it("applique la part de propriété aux agrégats, enveloppes et positions (FE-01)", async () => {
    apiMocks.getOverview.mockResolvedValue({
      ...overview,
      perOwner: { Romain: 14000, Sophie: 6000 },
      accounts: [
        overview.accounts[0],
        {
          ...overview.accounts[1],
          ownerships: [
            { ownerName: "Romain", sharePercent: 60 },
            { ownerName: "Sophie", sharePercent: 40 },
          ],
        },
        // Compte crypto de Sophie partagé en lecture, sans quote-part.
        { ...overview.accounts[2], userId: "Sophie", ownerships: [] },
      ],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Patrimoine net")).toBeInTheDocument(),
    );
    expect(screen.getByText("Part nette (Romain)")).toBeInTheDocument();
    // PEA détenu à 60 % : 15 000 € × 60 % = 9 000 €, soit 64,3 % de 14 000 €.
    expect(screen.getAllByText(/9\s?000,00\s?€/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/64,3\s?%/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/15\s?000,00\s?€/)).toBeNull();
    // Le compte crypto de Sophie, sans quote-part, ne compte pas pour Romain.
    expect(screen.queryByText(/1\s?000,00\s?€/)).toBeNull();
    expect(screen.getAllByText(/ma part ·/i).length).toBeGreaterThan(0);
  });

  it("affiche l'état vide quand le profil n'a aucune part (DATA-06)", async () => {
    apiMocks.getOverview.mockResolvedValue({
      ...overview,
      perOwner: { Romain: 0, Sophie: 21000 },
      accounts: overview.accounts.map((a) => ({
        ...a,
        userId: "Sophie",
        ownerships: [{ ownerName: "Sophie", sharePercent: 100 }],
      })),
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getByText("Aucun actif trouvé")).toBeInTheDocument(),
    );
  });
});
