import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type SpyInstance } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const tricountMocks = vi.hoisted(() => ({
  getAvailableMonths: vi.fn(),
  getCurrentMonthKey: vi.fn(),
  formatMonthLabel: vi.fn(),
  getExpensesForMonth: vi.fn(),
  addOrUpdateExpense: vi.fn(),
  deleteExpense: vi.fn(),
  getIncomesForMonth: vi.fn(),
  addOrUpdateIncome: vi.fn(),
  deleteIncome: vi.fn(),
  getMonthlyConfig: vi.fn(),
  saveMonthlyConfig: vi.fn(),
  calculateMonthlyBudgetSummary: vi.fn(),
  isPlacementPocket: vi.fn(),
  isSettlementPocket: vi.fn(),
  syncTricountWithDatabase: vi.fn(),
  flushTricountWrites: vi.fn().mockResolvedValue(undefined),
  buildSettlementExpense: vi.fn(),
}));

const savingsMocks = vi.hoisted(() => ({
  getSavingsStrategyForMonth: vi.fn(),
  DEFAULT_SAVINGS_STRATEGY: { pockets: [], incomes: [], horizonYears: 5 },
  getTotalMonthlyIncome: vi.fn(),
  syncSavingsWithDatabase: vi.fn().mockResolvedValue(undefined),
  flushSavingsWrites: vi.fn().mockResolvedValue(undefined),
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

vi.mock("../../../src/utils/tricountStorage", () => tricountMocks);
vi.mock("../../../src/utils/savingsStorage", () => savingsMocks);
vi.mock("../../../src/utils/theme", () => ({
  getUserAccentColor: (name: string) =>
    name === "Sophie" ? "#10b981" : "#3b82f6",
  getPersonTheme: (name: string) => {
    const hex = name === "Sophie" ? "#10b981" : "#3b82f6";
    return {
      hex,
      textStyle: { color: hex },
      badgeStyle: { color: hex },
      cardStyle: { borderColor: hex },
      dotStyle: { backgroundColor: hex },
    };
  },
}));

import BudgetTricount, {
  getBankBadgeInfo,
} from "../../../src/pages/BudgetTricount";

const strategy = {
  household: {
    enabled: true,
    person1: { id: "person1", name: "Romain" },
    person2: { id: "person2", name: "Sophie" },
    splitMode: "proportional",
  },
  incomes: [
    { id: "inc1", name: "Salaire Romain", amount: 3000, frequency: "monthly" },
    { id: "inc2", name: "Salaire Sophie", amount: 1000, frequency: "monthly" },
  ],
  horizonYears: 5,
  pockets: [
    {
      id: "pLoyer",
      name: "Loyer",
      category: "fixed_expense",
      pocketType: "expense",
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
      pocketType: "placement",
      allocationType: "fixed",
      allocationValue: 500,
      currentAmount: 1000,
      color: "#10b981",
      ownership: "person1",
      splitMethod: "100_person1",
    },
  ],
};

const summary = {
  totalIncome: 4000,
  p1Income: 3000,
  p2Income: 1000,
  totalExpenses: 1000,
  p1BudgetPaid: 700,
  p2BudgetPaid: 300,
  totalPlacements: 500,
  unplacedSavings: 2500,
  realSavingsAmount: 3000,
  realSavingsRate: 75,
  p1SavingsAmount: 2200,
  p2SavingsAmount: 800,
  balance: {
    debtor: "person2",
    creditor: "person1",
    transferAmount: 250,
    sharedExpensesCount: 1,
    totalP1Paid: 700,
    totalP2Paid: 300,
  },
  expenseComparisons: [
    {
      pocketId: "pLoyer",
      pocketName: "Loyer",
      category: "fixed_expense",
      color: "#f43f5e",
      ownership: "shared",
      plannedAmount: 900,
      realSpent: 1000,
      difference: -100,
      allocatedFromReal: 1000,
      splitRuleLabel: "50/50",
      p1Planned: 450,
      p2Planned: 450,
      p1Remaining: 0,
      p2Remaining: 0,
    },
  ],
  placementComparisons: [
    {
      pocketId: "pPEA",
      pocketName: "PEA",
      category: "investment",
      color: "#10b981",
      ownership: "person1",
      plannedAmount: 500,
      realSpent: 500,
      difference: 0,
      allocatedFromReal: 500,
      splitRuleLabel: "100% Romain",
      p1Planned: 500,
      p2Planned: 0,
      p1Placed: 500,
      p2Placed: 0,
      p1Allocated: 500,
      p2Allocated: 0,
      p1Remaining: 0,
      p2Remaining: 0,
      remainingToPlace: 0,
    },
  ],
};

const expenses = [
  {
    id: "e1",
    month: "2026-12",
    date: "2026-12-03",
    label: "Loyer décembre",
    amount: 1000,
    payerPersonId: "person2",
    pocketId: "pLoyer",
    pocketName: "Loyer",
    nature: "expense",
    splitMethod: "50_50",
    notes: "Loyer appartement",
    source: "manual",
    createdAt: 1,
  },
];

const incomes = [
  {
    id: "i1",
    month: "2026-12",
    date: "2026-12-01",
    label: "Salaire Romain",
    amount: 3000,
    beneficiaryPersonId: "person1",
    source: "manual",
    createdAt: 1,
  },
  {
    id: "i2",
    month: "2026-12",
    date: "2026-12-01",
    label: "Salaire Sophie",
    amount: 1000,
    beneficiaryPersonId: "person2",
    source: "manual",
    createdAt: 2,
  },
];

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
};

const renderPage = async () => {
  const result = render(
    <MemoryRouter initialEntries={["/budget"]}>
      <Routes>
        <Route path="/budget" element={<BudgetTricount />} />
        <Route path="/strategy" element={<div>Page stratégie</div>} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );
  // L'effet de montage synchronise les données puis rappelle loadData() dans un
  // microtask : on vide la file de promesses dans act() avant les assertions.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return result;
};

let alertSpy: SpyInstance<[message?: string], void>;
let confirmSpy: SpyInstance<[message?: string], boolean>;

beforeEach(() => {
  vi.clearAllMocks();
  alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
  confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);

  tricountMocks.getAvailableMonths.mockReturnValue(["2026-11", "2026-12"]);
  tricountMocks.getCurrentMonthKey.mockReturnValue("2026-12");
  tricountMocks.formatMonthLabel.mockImplementation((month: string) =>
    month === "2026-12" ? "Décembre 2026" : "Novembre 2026",
  );
  tricountMocks.getExpensesForMonth.mockImplementation((month: string) =>
    month === "2026-12" ? expenses : [],
  );
  tricountMocks.getIncomesForMonth.mockImplementation((month: string) =>
    month === "2026-12" ? incomes : [],
  );
  tricountMocks.getMonthlyConfig.mockReturnValue({
    month: "2026-12",
    p1Income: 3000,
    p2Income: 1000,
    isStrategyApplied: false,
  });
  tricountMocks.calculateMonthlyBudgetSummary.mockReturnValue(summary);
  tricountMocks.isPlacementPocket.mockImplementation(
    (pocket: any) => pocket?.pocketType === "placement",
  );
  tricountMocks.isSettlementPocket.mockReturnValue(false);
  tricountMocks.syncTricountWithDatabase.mockResolvedValue(undefined);
  tricountMocks.buildSettlementExpense.mockImplementation((payload: any) => ({
    id: "settle-1",
    ...payload,
    pocketId: payload.pocketId || "unallocated",
    source: "settlement",
    nature: "expense",
    splitMethod: "100_person1",
    createdAt: 99,
  }));

  savingsMocks.getSavingsStrategyForMonth.mockReturnValue(strategy);
  savingsMocks.getTotalMonthlyIncome.mockImplementation((list: any[]) =>
    (list || []).reduce((sum, item) => sum + Number(item.amount || 0), 0),
  );
});

afterEach(() => {
  alertSpy.mockRestore();
  confirmSpy.mockRestore();
});

describe("page BudgetTricount", () => {
  it("calcule le badge bancaire selon le compte et le payeur", () => {
    expect(getBankBadgeInfo("Compte BNP", "person1").label).toBe("BNP Paribas");
    expect(getBankBadgeInfo("Compte Delporte", "person1").label).toBe(
      "BNP Paribas",
    );
    expect(getBankBadgeInfo("", "person2").label).toBe("BNP Paribas");
    expect(getBankBadgeInfo("BoursoBank", "person2").label).toBe("BoursoBank");
    expect(getBankBadgeInfo("Compte courant", "person1").label).toBe(
      "BoursoBank",
    );
    expect(getBankBadgeInfo(undefined, undefined).label).toBe("BoursoBank");
  });

  it("affiche les métriques du mois, les sections et synchronise les données", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { name: "Budget" })).toBeInTheDocument();
    expect(screen.queryByText("Espace Foyer")).not.toBeInTheDocument();
    expect(screen.getByText("Revenus Réels (Décembre)")).toBeInTheDocument();
    expect(screen.getByText("Dépenses Fixes")).toBeInTheDocument();
    expect(screen.getByText("Capacité d'Épargne")).toBeInTheDocument();
    const balanceCard = screen
      .getByText("Équilibre Tricount")
      .closest(".card");
    expect(balanceCard?.textContent).toMatch(/Sophie\s+doit/);
    expect(
      screen.getByRole("heading", {
        name: "Budget Réel du mois (Décembre 2026)",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2. Dépenses fixes (1 poches)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/3\. Épargne, Plaisir perso & Projets \(1 poches\)/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Loyer").length).toBeGreaterThan(0);
    expect(screen.getAllByText("PEA").length).toBeGreaterThan(0);
    expect(tricountMocks.syncTricountWithDatabase).toHaveBeenCalledWith(
      "Romain",
    );
    expect(    tricountMocks.getExpensesForMonth).toHaveBeenCalledWith(
      "2026-12",
      "Romain",
    );
  });

  it("change de mois et recharge les opérations correspondantes", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Novembre 2026" }));
    await waitFor(() =>
      expect(tricountMocks.getExpensesForMonth).toHaveBeenCalledWith(
        "2026-11",
        "Romain",
      ),
    );
    expect(
      screen.getByRole("heading", {
        name: "Budget Réel du mois (Novembre 2026)",
      }),
    ).toBeInTheDocument();
  });

  it("navigue vers la stratégie du mois sélectionné", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Voir la stratégie/ }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/strategy?mois=2026-12",
    );
    expect(screen.getByText("Page stratégie")).toBeInTheDocument();
  });

  it("ajoute une dépense fixe depuis le menu Ajouter", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    fireEvent.click(screen.getByText("Nouvelle dépense fixe"));
    expect(
      screen.getByRole("heading", { name: "Nouvelle dépense" }),
    ).toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText("Ex: Courses Carrefour, Loyer, Restaurant..."),
      { target: { value: "Courses Carrefour" } },
    );
    fireEvent.change(screen.getByPlaceholderText("Ex: 45.50"), {
      target: { value: "42.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter la dépense" }));

    await waitFor(() =>
      expect(tricountMocks.addOrUpdateExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          label: "Courses Carrefour",
          amount: 42.5,
          month: "2026-12",
          nature: "expense",
          source: "manual",
        }),
        "Romain",
      ),
    );
    const toastMessage = await screen.findByText(
      "Dépense ajoutée avec succès (Décembre 2026) !",
    );
    expect(toastMessage).toBeInTheDocument();
    expect(toastMessage.closest("[role=status]")).toHaveClass("app-toast");
    expect(
      screen.queryByRole("heading", { name: "Nouvelle dépense" }),
    ).not.toBeInTheDocument();
  });

  it("refuse une dépense sans libellé ou montant valide", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    fireEvent.click(screen.getByText("Nouvelle dépense fixe"));
    fireEvent.change(
      screen.getByPlaceholderText("Ex: Courses Carrefour, Loyer, Restaurant..."),
      { target: { value: "   " } },
    );
    fireEvent.change(screen.getByPlaceholderText("Ex: 45.50"), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter la dépense" }));
    expect(alertSpy).toHaveBeenCalledWith(
      "Veuillez saisir un libellé et un montant valide.",
    );
    expect(tricountMocks.addOrUpdateExpense).not.toHaveBeenCalled();
  });

  it("ouvre la modale de nouveau placement avec la bonne nature", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    fireEvent.click(screen.getByText("Nouveau placement"));
    expect(
      screen.getByRole("heading", { name: "Nouveau placement / virement" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Confirmer le placement" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      screen.queryByRole("heading", { name: "Nouveau placement / virement" }),
    ).not.toBeInTheDocument();
  });

  it("filtre les opérations par recherche et par payeur", async () => {
    await renderPage();
    const search = screen.getByPlaceholderText("Rechercher une opération...");
    fireEvent.change(search, { target: { value: "Loyer" } });
    expect(screen.getByText("Loyer décembre")).toBeInTheDocument();

    const payerSelect = screen.getByRole("combobox");
    fireEvent.change(payerSelect, { target: { value: "person1" } });
    expect(screen.queryByText("Loyer décembre")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Loyer/ }).textContent).toContain(
      "(0)",
    );

    fireEvent.change(payerSelect, { target: { value: "all" } });
    fireEvent.change(search, { target: { value: "introuvable" } });
    expect(screen.queryByText("Loyer décembre")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Loyer/ }).textContent).toContain(
      "(0)",
    );
  });

  it("déplie et replie toutes les poches", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tout déplier" }));
    expect(
      screen.getByRole("button", { name: "Tout replier" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /Ajouter une dépense/ }).length,
    ).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Tout replier" }));
    expect(
      screen.getByRole("button", { name: "Tout déplier" }),
    ).toBeInTheDocument();
  });

  it("enregistre un règlement d'équilibre en une dépense", async () => {
    await renderPage();
    fireEvent.click(
      screen.getByRole("button", {
        name: /Ajouter une dépense de .* pour équilibrer les comptes/,
      }),
    );
    expect(
      screen.getByRole("heading", { name: "Régler l'équilibre du mois" }),
    ).toBeInTheDocument();
    expect(
      screen.getByDisplayValue("Règlement du solde — Sophie → Romain"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Équilibrer les comptes" }),
    );
    await waitFor(() =>
      expect(tricountMocks.buildSettlementExpense).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 250,
          debtor: "person2",
          creditor: "person1",
          month: "2026-12",
          pocketId: "unallocated",
        }),
      ),
    );
    expect(tricountMocks.addOrUpdateExpense).toHaveBeenCalledWith(
      expect.objectContaining({ id: "settle-1", source: "settlement" }),
      "Romain",
    );
    expect(
      await screen.findByText(/Règlement de .* enregistré — Sophie → Romain/),
    ).toBeInTheDocument();
  });

  it("ajuste les revenus réels du mois et met à jour les opérations", async () => {
    await renderPage();
    fireEvent.click(screen.getByTitle("Ajuster les revenus réels"));
    expect(
      screen.getByRole("heading", { name: "Revenus Réels de Décembre 2026" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue("3000"), {
      target: { value: "3200" },
    });
    fireEvent.change(screen.getByDisplayValue("1000"), {
      target: { value: "1200" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(tricountMocks.saveMonthlyConfig).toHaveBeenCalledWith(
        {
          month: "2026-12",
          p1Income: 3200,
          p2Income: 1200,
          isStrategyApplied: false,
          targetSavingsRate: undefined,
        },
        "Romain",
      ),
    );
    expect(tricountMocks.addOrUpdateIncome).toHaveBeenCalledWith(
      expect.objectContaining({ id: "i1", amount: 3200 }),
      "Romain",
    );
    expect(tricountMocks.addOrUpdateIncome).toHaveBeenCalledWith(
      expect.objectContaining({ id: "i2", amount: 1200 }),
      "Romain",
    );
    expect(
      await screen.findByText("Revenus du mois enregistrés !"),
    ).toBeInTheDocument();
  });
});
