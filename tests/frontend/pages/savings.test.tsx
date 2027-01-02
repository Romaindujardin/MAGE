import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const userState = vi.hoisted(() => ({
  availableUsers: ["Romain", "Sophie"] as string[],
}));

const savingsMocks = vi.hoisted(() => ({
  getSavingsStrategyForMonth: vi.fn(),
  getAllConfiguredStrategyMonths: vi.fn(),
  getStoredMonthlyStrategies: vi.fn(),
}));

const tricountMocks = vi.hoisted(() => ({
  getStoredExpenses: vi.fn(),
  getStoredIncomes: vi.fn(),
  getCurrentMonthKey: () => "2026-12",
  formatMonthLabel: (month: string) =>
    month === "2026-12" ? "Décembre 2026" : month,
  isPlacementPocket: (pocket: any) => pocket?.pocketType === "placement",
  isPlacementExpense: (_expense: any, pocket: any) =>
    Boolean(pocket && pocket.pocketType === "placement"),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({
    currentUser: "Romain",
    availableUsers: userState.availableUsers,
  }),
}));

vi.mock("../../../src/contexts/CurrencyContext", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/contexts/CurrencyContext")
  >("../../../src/contexts/CurrencyContext");
  return {
    ...actual,
    useCurrency: () => ({
      currency: "EUR",
      formatMoney: actual.formatMoney,
    }),
  };
});

vi.mock("../../../src/utils/savingsStorage", () => savingsMocks);
vi.mock("../../../src/utils/tricountStorage", () => tricountMocks);
vi.mock("../../../src/utils/theme", () => ({
  getUserAccentColor: (name: string) =>
    name === "Sophie" ? "#10b981" : "#3b82f6",
}));
vi.mock("../../../src/components/SavingsProjectionPanel", () => ({
  default: ({ strategy }: { strategy: any }) => (
    <div data-testid="projection-panel">
      {strategy.pockets
        .map((p: any) => `${p.name}:${p.currentAmount}`)
        .join("|")}
    </div>
  ),
}));
vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  BarChart: () => null,
  Bar: () => null,
  AreaChart: () => null,
  Area: () => null,
  PieChart: () => null,
  Pie: () => null,
  Cell: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  Legend: () => null,
}));

import { Savings } from "../../../src/pages/Savings";

const baseStrategy = {
  household: {
    enabled: true,
    person1: { id: "person1", name: "Romain" },
    person2: { id: "person2", name: "Sophie" },
    splitMode: "proportional",
  },
  incomes: [
    { id: "inc1", name: "Salaire", amount: 3000, frequency: "monthly" },
  ],
  horizonYears: 5,
  pockets: [
    {
      id: "p1",
      name: "PEA Romain",
      category: "investment",
      pocketType: "placement",
      allocationType: "fixed",
      allocationValue: 300,
      currentAmount: 5000,
      targetAmount: 20000,
      expectedReturnRate: 5,
      color: "#10b981",
      ownership: "person1",
      subItems: [
        {
          id: "sub1",
          name: "ETF World",
          amount: 100,
          personId: "person1",
          currentAmount: 5000,
          targetAmount: 20000,
        },
      ],
    },
    {
      id: "p2",
      name: "Épargne de précaution",
      category: "emergency",
      pocketType: "placement",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 2000,
      targetAmount: 10000,
      expectedReturnRate: 2,
      color: "#f59e0b",
      ownership: "shared",
    },
    {
      id: "p3",
      name: "Loyer",
      category: "fixed_expense",
      pocketType: "expense",
      allocationType: "fixed",
      allocationValue: 900,
      currentAmount: 0,
      color: "#06b6d4",
      ownership: "shared",
    },
  ],
};

const oldStrategy = {
  ...baseStrategy,
  pockets: [
    {
      id: "pOld",
      name: "Ancien PEL",
      category: "investment",
      pocketType: "placement",
      allocationType: "fixed",
      allocationValue: 100,
      currentAmount: 0,
      targetAmount: 5000,
      expectedReturnRate: 2,
      color: "#8b5cf6",
      ownership: "person2",
    },
  ],
};

const expenses = [
  {
    id: "e1",
    date: "2026-12-05",
    month: "2026-12",
    label: "Virement PEA",
    amount: 300,
    payerPersonId: "person1",
    pocketId: "p1",
    subPocketId: "sub1",
    notes: "Investissement mensuel",
  },
  {
    id: "e2",
    date: "2026-11-10",
    month: "2026-11",
    label: "Ancien PEL",
    amount: 500,
    payerPersonId: "person2",
    pocketId: "pOld",
    notes: "Ancien placement",
  },
];

const renderSavings = () =>
  render(
    <MemoryRouter>
      <Savings />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  userState.availableUsers = ["Romain", "Sophie"];
  savingsMocks.getSavingsStrategyForMonth.mockImplementation(
    (month: string) => (month === "2026-11" ? oldStrategy : baseStrategy),
  );
  savingsMocks.getAllConfiguredStrategyMonths.mockReturnValue([
    "2026-11",
    "2026-12",
  ]);
  savingsMocks.getStoredMonthlyStrategies.mockReturnValue({
    "2026-11": oldStrategy,
  });
  tricountMocks.getStoredExpenses.mockReturnValue(expenses);
  tricountMocks.getStoredIncomes.mockReturnValue([]);
});

describe("page Savings", () => {
  it("affiche les KPI, les poches actives et historiques et le journal", () => {
    renderSavings();
    expect(
      screen.getByRole("heading", { name: "Épargne & Placements Réels" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Espace Foyer")).not.toBeInTheDocument();
    expect(screen.getAllByText("Capital suivi").length).toBeGreaterThan(0);
    expect(screen.getByText(/7\s?800,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText("Moyenne Mensuelle")).toBeInTheDocument();
    expect(screen.getByText("Taux d'Épargne Moyen")).toBeInTheDocument();
    expect(screen.getByText("Répartition du Couple")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "Détail des Poches d'Épargne (3)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: "Journal des Versements d'Épargne (2)",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("PEA Romain").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText("Épargne de précaution").length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("Ancien PEL").length).toBeGreaterThan(0);
    expect(screen.getByText("Historique")).toBeInTheDocument();
  });

  it("transmet à la projection les capitaux réels mis à jour", () => {
    renderSavings();
    const projection = screen.getByTestId("projection-panel");
    expect(projection).toHaveTextContent("PEA Romain:5300");
    expect(projection).toHaveTextContent("Épargne de précaution:2000");
    expect(projection).toHaveTextContent("Loyer:0");
  });

  it("bascule entre les onglets de graphiques et le mode de répartition", () => {
    renderSavings();
    expect(
      screen.getByText("Analyse Graphique des Placements"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Capital cumulé" }));
    expect(
      screen.getByRole("button", { name: "Capital cumulé" }),
    ).toHaveClass("shadow-xs");

    fireEvent.click(
      screen.getByRole("button", { name: "Répartition globale" }),
    );
    expect(screen.getByText("Répartir par :")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Bénéficiaires" }));
    expect(
      screen.getByRole("button", { name: "Bénéficiaires" }),
    ).toHaveClass("shadow-xs");
    expect(screen.getAllByText("Romain").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Sophie").length).toBeGreaterThan(0);
  });

  it("filtre les poches par recherche et par statut", () => {
    renderSavings();
    const search = screen.getByPlaceholderText("Rechercher une poche...");
    fireEvent.change(search, { target: { value: "PEA" } });
    expect(
      screen.getByRole("heading", { name: /Détail des Poches d'Épargne \(1\)/ }),
    ).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "introuvable" } });
    expect(
      screen.getByText("Aucune poche trouvée pour ce filtre."),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(screen.getByRole("button", { name: /Historiques \(1\)/ }));
    expect(
      screen.getByRole("heading", { name: /Détail des Poches d'Épargne \(1\)/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: "Ancien PEL" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 3, name: "PEA Romain" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Actives \(2\)/ }));
    expect(
      screen.getByRole("heading", { level: 3, name: "PEA Romain" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { level: 3, name: "Ancien PEL" }),
    ).not.toBeInTheDocument();
  });

  it("déplie l'historique des versements d'une poche", () => {
    renderSavings();
    const toggles = screen.getAllByRole("button", {
      name: /Voir les versements/,
    });
    fireEvent.click(toggles[0]);
    expect(screen.getByText("Versements récents :")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Masquer/ }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Virement PEA").length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: /Masquer/ }));
    expect(screen.queryByText("Versements récents :")).not.toBeInTheDocument();
  });

  it("filtre le journal par libellé, poche et bénéficiaire", () => {
    renderSavings();
    const search = screen.getByPlaceholderText("Filtrer par libellé...");
    fireEvent.change(search, { target: { value: "PEA" } });
    expect(
      screen.getByRole("heading", {
        name: "Journal des Versements d'Épargne (1)",
      }),
    ).toBeInTheDocument();
    const journalTable = screen.getByRole("table");
    expect(within(journalTable).queryByText("Ancien PEL")).not.toBeInTheDocument();
    expect(within(journalTable).getByText("Virement PEA")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "inconnu" } });
    expect(
      screen.getByText("Aucun versement ne correspond aux critères de recherche."),
    ).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });

    const selectors = screen.getAllByRole("combobox");
    fireEvent.change(selectors[0], { target: { value: "p2" } });
    expect(
      screen.getByRole("heading", {
        name: "Journal des Versements d'Épargne (0)",
      }),
    ).toBeInTheDocument();
    fireEvent.change(selectors[0], { target: { value: "all" } });

    fireEvent.change(selectors[1], { target: { value: "person2" } });
    expect(
      screen.getByRole("heading", {
        name: "Journal des Versements d'Épargne (1)",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Ancien PEL").length).toBeGreaterThan(0);
  });

  it("passe en mode solo quand un seul profil est disponible", () => {
    userState.availableUsers = ["Romain"];
    renderSavings();
    expect(screen.getByText("Poches Suivies")).toBeInTheDocument();
    expect(screen.queryByText("Répartition du Couple")).not.toBeInTheDocument();
    expect(screen.queryByText("Tous bénéficiaires")).not.toBeInTheDocument();
  });

  it("se met à jour quand un événement de données est émis", async () => {
    renderSavings();
    const before = savingsMocks.getSavingsStrategyForMonth.mock.calls.length;
    act(() => {
      window.dispatchEvent(new Event("tricount_data_updated"));
    });
    await waitFor(() =>
      expect(
        savingsMocks.getSavingsStrategyForMonth.mock.calls.length,
      ).toBeGreaterThan(before),
    );
  });
});
