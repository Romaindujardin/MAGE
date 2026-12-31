import { afterEach, beforeEach, describe, expect, it, vi, type SpyInstance } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const savingsMocks = vi.hoisted(() => ({
  getSavingsStrategyForMonth: vi.fn(),
  saveSavingsStrategyForMonth: vi.fn(),
  hasCustomStrategyForMonth: vi.fn(),
  getSourceStrategyMonthFor: vi.fn(),
  copySavingsStrategyFromMonth: vi.fn(),
  getAllConfiguredStrategyMonths: vi.fn(),
  getPocketMonthlyAmount: vi.fn(),
  getPocketPercent: vi.fn(),
  calculateHouseholdSummary: vi.fn(),
  calculateSavingsProjection: vi.fn(),
  DEFAULT_SAVINGS_STRATEGY: {} as any,
  DEFAULT_HOUSEHOLD_CONFIG: {} as any,
}));

const tricountMocks = vi.hoisted(() => ({
  formatMonthLabel: vi.fn(),
  getCurrentMonthKey: vi.fn(),
  getAvailableMonths: vi.fn(),
  applyStrategyToMonth: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({
    currentUser: "Romain",
    availableUsers: ["Romain", "Sophie"],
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
  getAccentColorDef: (value: string) => ({
    id: value === "#10b981" ? "green" : "blue",
    name: value === "#10b981" ? "Vert" : "Bleu",
    hex: value === "#10b981" ? "#10b981" : "#3b82f6",
  }),
  getPersonTheme: (color: string, name: string) => ({
    hex: color,
    name,
    textStyle: { color },
    badgeStyle: { color },
    cardStyle: { borderColor: color },
    dotStyle: { backgroundColor: color },
    tabActiveStyle: { color },
  }),
}));
vi.mock("recharts", () => ({
  ResponsiveContainer: () => null,
  PieChart: () => null,
  Pie: () => null,
  Cell: () => null,
  Tooltip: () => null,
  AreaChart: () => null,
  Area: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
}));

import SavingsStrategyPage from "../../../src/pages/SavingsStrategy";

const household = {
  enabled: true,
  person1: { id: "person1", name: "Romain", color: "#3b82f6" },
  person2: { id: "person2", name: "Sophie", color: "#10b981" },
  splitMode: "proportional",
};

const baseStrategy = {
  household,
  incomes: [
    {
      id: "inc1",
      name: "Salaire Romain",
      amount: 3000,
      frequency: "monthly",
      personId: "person1",
    },
    {
      id: "inc2",
      name: "Salaire Sophie",
      amount: 1000,
      frequency: "monthly",
      personId: "person2",
    },
  ],
  horizonYears: 5,
  pockets: [
    {
      id: "pLoyer",
      name: "Loyer",
      category: "fixed_expense",
      allocationType: "fixed",
      allocationValue: 900,
      currentAmount: 0,
      color: "#f43f5e",
      ownership: "shared",
      splitMethod: "50_50",
    },
    {
      id: "pPEA",
      name: "PEA",
      category: "investment",
      allocationType: "fixed",
      allocationValue: 500,
      currentAmount: 5000,
      targetAmount: 20000,
      expectedReturnRate: 5,
      color: "#10b981",
      ownership: "person1",
    },
    {
      id: "pPrecaution",
      name: "Précaution",
      category: "emergency",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 2000,
      targetAmount: 10000,
      expectedReturnRate: 2,
      color: "#f59e0b",
      ownership: "shared",
    },
  ],
};

const householdSummary = {
  totalMonthlyIncome: 4000,
  totalAllocatedEur: 3000,
  totalSavingsEur: 1500,
  totalRemainingEur: 1000,
  remainingPercent: 25,
  savingsRate: 37.5,
  splitRatioP1: 75,
  splitRatioP2: 25,
  p1: {
    name: "Romain",
    monthlyIncome: 3000,
    incomeRatio: 0.75,
    fixedExpensesEur: 600,
    personalFixedEur: 200,
    sharedFixedEur: 400,
    investmentsEur: 1000,
    savingsAmountEur: 1200,
    totalAllocatedEur: 2000,
    remainingEur: 1000,
    remainingPercent: 33.3,
    savingsRate: 40,
  },
  p2: {
    name: "Sophie",
    monthlyIncome: 1000,
    incomeRatio: 0.25,
    fixedExpensesEur: 300,
    personalFixedEur: 100,
    sharedFixedEur: 200,
    investmentsEur: 500,
    savingsAmountEur: 300,
    totalAllocatedEur: 1000,
    remainingEur: 0,
    remainingPercent: 0,
    savingsRate: 30,
  },
  pocketBreakdowns: {
    pLoyer: {
      monthlyAmount: 900,
      paidByP1: 450,
      paidByP2: 450,
      ownership: "shared",
      subItemsTotal: 0,
    },
    pPEA: {
      monthlyAmount: 500,
      paidByP1: 500,
      paidByP2: 0,
      ownership: "person1",
      subItemsTotal: 0,
    },
    pPrecaution: {
      monthlyAmount: 400,
      paidByP1: 300,
      paidByP2: 100,
      ownership: "shared",
      subItemsTotal: 0,
    },
  },
};

const projection = {
  totalProjectedAtHorizon: 50000,
  totalSavingsPocketsAtHorizon: 30000,
  dataPoints: [{ label: "2031", pPEA: 30000 }],
  series: [{ id: "pPEA", name: "PEA", color: "#10b981" }],
  goalEstimations: [],
};

let customForMonth = true;
let sourceMonth: string | null = null;
let confirmSpy: SpyInstance<[message?: string], boolean>;

const renderPage = (props: Record<string, any> = {}) =>
  render(
    <SavingsStrategyPage
      monthKey="2026-12"
      onMonthChange={props.onMonthChange ?? vi.fn()}
      onStrategySaved={props.onStrategySaved ?? vi.fn()}
      showProjections={props.showProjections ?? true}
    />,
  );

beforeEach(() => {
  vi.clearAllMocks();
  customForMonth = true;
  sourceMonth = null;
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

  savingsMocks.DEFAULT_SAVINGS_STRATEGY = baseStrategy;
  savingsMocks.DEFAULT_HOUSEHOLD_CONFIG = household;
  savingsMocks.getSavingsStrategyForMonth.mockReturnValue(baseStrategy);
  savingsMocks.hasCustomStrategyForMonth.mockImplementation(
    () => customForMonth,
  );
  savingsMocks.getSourceStrategyMonthFor.mockImplementation(() => sourceMonth);
  savingsMocks.getAllConfiguredStrategyMonths.mockReturnValue([
    "2026-11",
    "2026-12",
  ]);
  savingsMocks.getPocketMonthlyAmount.mockImplementation(
    (pocket: any, totalIncome: number) =>
      pocket.allocationType === "fixed"
        ? pocket.allocationValue
        : (totalIncome * pocket.allocationValue) / 100,
  );
  savingsMocks.getPocketPercent.mockImplementation(
    (pocket: any, totalIncome: number) =>
      pocket.allocationType === "fixed"
        ? totalIncome > 0
          ? (pocket.allocationValue / totalIncome) * 100
          : 0
        : pocket.allocationValue,
  );
  savingsMocks.calculateHouseholdSummary.mockReturnValue(householdSummary);
  savingsMocks.calculateSavingsProjection.mockReturnValue(projection);
  savingsMocks.copySavingsStrategyFromMonth.mockReturnValue({
    ...baseStrategy,
    horizonYears: 7,
  });

  tricountMocks.formatMonthLabel.mockImplementation((month: string) =>
    month === "2026-12" ? "Décembre 2026" : "Novembre 2026",
  );
  tricountMocks.getCurrentMonthKey.mockReturnValue("2026-12");
  tricountMocks.getAvailableMonths.mockReturnValue(["2026-11", "2026-12"]);
});

afterEach(() => {
  confirmSpy.mockRestore();
});

describe("page SavingsStrategy", () => {
  it("affiche le plan personnalisé, les KPI, les revenus, les poches et la projection", () => {
    renderPage();
    expect(
      screen.getByRole("heading", { name: "Stratégie d'Épargne" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Personnalisée pour\s+Décembre 2026/),
    ).toBeInTheDocument();
    for (const label of [
      "Revenus Mensuels (Foyer)",
      "Total Alloué (Foyer)",
      "Reste à vivre (Foyer)",
      "Taux d'Épargne Global",
    ]) {
      const card = screen.getByText(label).closest(".card");
      expect(card).toHaveClass(
        "items-start",
        "justify-center",
        "text-left",
        "sm:items-center",
        "sm:text-center",
      );
    }
    expect(screen.getByText("Sources de Revenus")).toBeInTheDocument();
    expect(screen.getByText("Salaire Romain")).toBeInTheDocument();
    expect(screen.getByText("Salaire Sophie")).toBeInTheDocument();
    expect(screen.getByText("Poches d'Épargne & Dépenses")).toBeInTheDocument();
    expect(screen.getAllByText("Loyer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("PEA").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Précaution").length).toBeGreaterThan(0);
    expect(
      screen.getByRole("heading", {
        name: "Simulateur & Prévisions d'Évolution de l'Épargne",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Total projeté à 5 ans")).toBeInTheDocument();
    expect(savingsMocks.calculateSavingsProjection).toHaveBeenCalledWith(
      baseStrategy,
      5,
    );
  });

  it("indique la reconduction depuis le mois précédent quand le plan n'est pas personnalisé", () => {
    customForMonth = false;
    sourceMonth = "2026-11";
    renderPage();
    expect(
      screen.getByText(/Reconduite depuis\s+Novembre 2026/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Personnalisée pour/),
    ).not.toBeInTheDocument();
  });

  it("filtre les KPI par membre du foyer", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Vue Romain" }));
    expect(screen.getByText("Revenu Mensuel (Romain)")).toBeInTheDocument();
    expect(screen.getByText("Total Payé (Romain)")).toBeInTheDocument();
    expect(screen.getByText("Taux d'Épargne (Romain)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Vue Sophie" }));
    expect(screen.getByText("Revenu Mensuel (Sophie)")).toBeInTheDocument();
    expect(screen.getByText("Taux d'Épargne (Sophie)")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Vue d'ensemble (Couple)" }),
    );
    expect(screen.getByText("Revenus Mensuels (Foyer)")).toBeInTheDocument();
  });

  it("affiche les onglets et KPI pour un foyer Famille de 3 membres", () => {
    const familyStrategy = {
      ...baseStrategy,
      household: {
        ...household,
        mode: "family",
        person3: { id: "person3", name: "Camille", color: "#f59e0b" },
      },
    };
    const familyMember = (personId: string, name: string, income: number) => ({
      personId,
      name,
      monthlyIncome: income,
      incomeRatio: income / 6000,
      fixedExpensesEur: 400,
      personalFixedEur: 100,
      sharedFixedEur: 300,
      investmentsEur: 300,
      savingsAmountEur: 500,
      totalAllocatedEur: 1500,
      remainingEur: 500,
      remainingPercent: 25,
      savingsRate: 45,
    });
    savingsMocks.getSavingsStrategyForMonth.mockReturnValue(familyStrategy);
    savingsMocks.calculateHouseholdSummary.mockReturnValue({
      ...householdSummary,
      members: [
        familyMember("person1", "Romain", 3000),
        familyMember("person2", "Sophie", 2000),
        familyMember("person3", "Camille", 1000),
      ],
    });
    renderPage();
    expect(screen.getByRole("button", { name: "Vue Camille" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Vue d'ensemble (Famille)" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Vue Camille" }));
    expect(screen.getByText("Revenu Mensuel (Camille)")).toBeInTheDocument();
    expect(screen.getByText("Taux d'Épargne (Camille)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Vue Sophie" }));
    expect(screen.getByText("Revenu Mensuel (Sophie)")).toBeInTheDocument();
  });

  it("bascule en mode solo et persiste la stratégie", () => {
    const onStrategySaved = vi.fn();
    renderPage({ onStrategySaved });
    fireEvent.click(screen.getByRole("button", { name: /Mode Couple/ }));
    fireEvent.click(screen.getByRole("button", { name: "Mode Solo" }));

    expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({
        household: expect.objectContaining({ enabled: false }),
      }),
      "Romain",
    );
    expect(tricountMocks.applyStrategyToMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({
        household: expect.objectContaining({ enabled: false }),
      }),
      "Romain",
    );
    expect(onStrategySaved).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Mode Solo/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Onglets de vue" }),
    ).not.toBeInTheDocument();
  });

  it("change l'horizon de projection et enregistre le nouveau plan", () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "10 ans" }));
    expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({ horizonYears: 10 }),
      "Romain",
    );
    expect(tricountMocks.applyStrategyToMonth).toHaveBeenCalled();
    expect(savingsMocks.calculateSavingsProjection).toHaveBeenLastCalledWith(
      expect.objectContaining({ horizonYears: 10 }),
      10,
    );
    expect(screen.getByText("Total projeté à 10 ans")).toBeInTheDocument();
  });

  it("sauvegarde manuellement le plan et affiche la confirmation", async () => {
    const onStrategySaved = vi.fn();
    renderPage({ onStrategySaved });
    fireEvent.click(screen.getByTitle("Sauvegarder le plan"));
    expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
      "2026-12",
      baseStrategy,
      "Romain",
    );
    expect(tricountMocks.applyStrategyToMonth).toHaveBeenCalledWith(
      "2026-12",
      baseStrategy,
      "Romain",
    );
    expect(onStrategySaved).toHaveBeenCalledWith(baseStrategy);
    const savedToast = await screen.findByText("Plan sauvegardé !");
    expect(savedToast).toBeInTheDocument();
    expect(savedToast.closest("[role=status]")).toHaveClass("app-toast");
  });

  it("réinitialise avec le modèle par défaut après confirmation", () => {
    renderPage();
    fireEvent.click(screen.getByTitle("Réinitialiser avec le modèle par défaut"));
    expect(confirmSpy).toHaveBeenCalledWith(
      "Voulez-vous réinitialiser votre stratégie avec les valeurs modèles par défaut ?",
    );
    expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({ horizonYears: 5 }),
      "Romain",
    );
    expect(tricountMocks.applyStrategyToMonth).toHaveBeenCalled();
  });

  it("n'annule pas la réinitialisation si l'utilisateur refuse", () => {
    confirmSpy.mockReturnValueOnce(false);
    renderPage();
    fireEvent.click(screen.getByTitle("Réinitialiser avec le modèle par défaut"));
    expect(savingsMocks.saveSavingsStrategyForMonth).not.toHaveBeenCalled();
    expect(tricountMocks.applyStrategyToMonth).not.toHaveBeenCalled();
  });

  it("ajoute une source de revenus", async () => {
    renderPage();
    fireEvent.click(screen.getByTitle("Ajouter une source de revenus"));
    fireEvent.change(
      screen.getByPlaceholderText(
        "Ex: Salaire Romain, Salaire Copine, Freelance...",
      ),
      { target: { value: "Freelance" } },
    );
    fireEvent.change(screen.getByPlaceholderText("3000"), {
      target: { value: "450" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() =>
      expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
        "2026-12",
        expect.objectContaining({
          incomes: expect.arrayContaining([
            expect.objectContaining({
              name: "Freelance",
              amount: 450,
              frequency: "monthly",
            }),
          ]),
        }),
        "Romain",
      ),
    );
    expect(await screen.findByText("Plan sauvegardé !")).toBeInTheDocument();
  });

  it("crée une nouvelle poche d'épargne", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Nouvelle Poche/ }));
    expect(
      screen.getByRole("heading", {
        name: "Créer une nouvelle poche d'épargne",
      }),
    ).toBeInTheDocument();
    fireEvent.change(
      screen.getByPlaceholderText("Ex: Loyer & charges, Mariage, PEA..."),
      { target: { value: "Voyage Japon" } },
    );
    fireEvent.change(screen.getByPlaceholderText("10"), {
      target: { value: "15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Créer la poche" }));

    await waitFor(() =>
      expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
        "2026-12",
        expect.objectContaining({
          pockets: expect.arrayContaining([
            expect.objectContaining({
              name: "Voyage Japon",
              allocationType: "percent",
              allocationValue: 15,
            }),
          ]),
        }),
        "Romain",
      ),
    );
    expect(await screen.findByText("Plan sauvegardé !")).toBeInTheDocument();
  });

  it("supprime une poche existante", () => {
    renderPage();
    const deleteButtons = screen.getAllByTitle("Supprimer");
    fireEvent.click(deleteButtons[deleteButtons.length - 1]);
    expect(savingsMocks.saveSavingsStrategyForMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({
        pockets: expect.not.arrayContaining([
          expect.objectContaining({ id: "pPrecaution" }),
        ]),
      }),
      "Romain",
    );
  });

  it("copie la stratégie d'un autre mois sur le mois actif", () => {
    const onStrategySaved = vi.fn();
    renderPage({ onStrategySaved });
    const sourceSelect = screen.getByRole("combobox");
    fireEvent.change(sourceSelect, { target: { value: "2026-11" } });
    fireEvent.click(screen.getByRole("button", { name: /Appliquer à Décembre/ }));

    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining("copier et appliquer la stratégie de Novembre 2026"),
    );
    expect(savingsMocks.copySavingsStrategyFromMonth).toHaveBeenCalledWith(
      "2026-11",
      "2026-12",
      "Romain",
    );
    expect(tricountMocks.applyStrategyToMonth).toHaveBeenCalledWith(
      "2026-12",
      expect.objectContaining({ horizonYears: 7 }),
      "Romain",
    );
    expect(onStrategySaved).toHaveBeenCalledWith(
      expect.objectContaining({ horizonYears: 7 }),
    );
  });

  it("change de mois via les onglets et notifie le parent", async () => {
    const onMonthChange = vi.fn();
    renderPage({ onMonthChange });
    fireEvent.click(screen.getByRole("button", { name: "Novembre 2026" }));
    expect(onMonthChange).toHaveBeenCalledWith("2026-11");
    await waitFor(() =>
      expect(savingsMocks.getSavingsStrategyForMonth).toHaveBeenCalledWith(
        "2026-11",
        "Romain",
      ),
    );
  });
});
