import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SavingsProjectionPanel from "../../../src/components/SavingsProjectionPanel";
import type { SavingsStrategy } from "../../../src/types";

const { calculateProjectionMock, getPocketMonthlyAmountMock } = vi.hoisted(
  () => ({
    calculateProjectionMock: vi.fn(),
    getPocketMonthlyAmountMock: vi.fn(() => 100),
  }),
);

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="chart-container">{children}</div>
  ),
  AreaChart: ({ children }: { children: React.ReactNode }) => (
    <svg data-testid="area-chart">{children}</svg>
  ),
  Area: ({ dataKey }: { dataKey: string }) => (
    <div data-testid={`area-${dataKey}`} />
  ),
  CartesianGrid: () => null,
  Tooltip: () => null,
  XAxis: () => null,
  YAxis: () => null,
}));

vi.mock("../../../src/utils/savingsStorage", () => ({
  calculateSavingsProjection: calculateProjectionMock,
  calculateHouseholdSummary: vi.fn(() => ({
    totalMonthlyIncome: 3000,
    totalMonthlyExpenses: 900,
    remaining: 2100,
  })),
  getPocketMonthlyAmount: getPocketMonthlyAmountMock,
  isProjectedSavingsPocket: (pocket: { category: string }) =>
    pocket.category !== "fixed_expense",
}));

const makeStrategy = (): SavingsStrategy => ({
  horizonYears: 5,
  incomes: [],
  household: {
    enabled: true,
    person1: { id: "person1", name: "Romain" },
    person2: { id: "person2", name: "Sophie" },
    splitMode: "proportional",
  },
  pockets: [
    {
      id: "p1",
      name: "PEA",
      category: "investment",
      allocationType: "fixed",
      allocationValue: 200,
      currentAmount: 5000,
      color: "#10b981",
    },
    {
      id: "p2",
      name: "Loyer",
      category: "fixed_expense",
      allocationType: "fixed",
      allocationValue: 800,
      currentAmount: 0,
      color: "#6366f1",
    },
    {
      id: "p3",
      name: "Voiture",
      category: "savings_goal",
      allocationType: "fixed",
      allocationValue: 50,
      currentAmount: 0,
      color: "#f59e0b",
    },
  ],
});

const projectionFor = (years: number) => ({
  dataPoints: [
    { label: "Aujourd'hui", total: 10000, p1: 10000 },
    { label: `Dans ${years} ans`, total: 10000 * (1 + years / 10), p1: 10000 * (1 + years / 10) },
  ],
  series: [{ id: "p1", name: "PEA", color: "#10b981" }],
  totalProjectedAtHorizon: 10000 * (1 + years / 10),
  goalEstimations: [
    {
      pocketId: "p1",
      pocketName: "PEA",
      dossierId: "dossier-1",
      dossierName: "Projets long terme",
      targetAmount: 20000,
      currentAmount: 5000,
      monthlySavings: 200,
      isReached: false,
      projectedDate: "2031-06",
    },
    {
      pocketId: "p2",
      pocketName: "Voiture",
      dossierId: "dossier-1",
      dossierName: "Projets long terme",
      targetAmount: 0,
      currentAmount: 0,
      monthlySavings: 50,
      isReached: false,
      projectedDate: null,
    },
    {
      pocketId: "p3",
      pocketName: "Vacances",
      targetAmount: 1000,
      currentAmount: 1000,
      monthlySavings: 0,
      isReached: true,
      projectedDate: null,
    },
  ],
});

describe("SavingsProjectionPanel", () => {
  beforeEach(() => {
    calculateProjectionMock.mockReset();
    calculateProjectionMock.mockImplementation(
      (_strategy: SavingsStrategy, years: number) => projectionFor(years),
    );
    getPocketMonthlyAmountMock.mockClear();
  });

  it("affiche les indicateurs principaux et le graphique", () => {
    render(<SavingsProjectionPanel strategy={makeStrategy()} />);
    expect(
      screen.getByRole("heading", { name: "Projection à partir du réel" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Capital réel aujourd'hui").nextElementSibling,
    ).toHaveTextContent(/10\s?000,00\s?€/);
    expect(
      screen.getByText("Capital projeté").nextElementSibling,
    ).toHaveTextContent(/15\s?000,00\s?€/);
    // 2 poches de placement × 100 € / mois
    expect(
      screen.getByText("Épargne mensuelle prévue").nextElementSibling,
    ).toHaveTextContent(/200,00\s?€/);
    expect(screen.getByTestId("chart-container")).toBeInTheDocument();
    expect(screen.getByTestId("area-p1")).toBeInTheDocument();
    expect(calculateProjectionMock).toHaveBeenCalledWith(
      expect.any(Object),
      5,
    );
  });

  it("propose les six horizons et recalcule au clic", () => {
    render(<SavingsProjectionPanel strategy={makeStrategy()} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual([
      "1 an",
      "2 ans",
      "3 ans",
      "5 ans",
      "10 ans",
      "20 ans",
    ]);
    expect(buttons[3]).toHaveClass("shadow-xs");

    fireEvent.click(screen.getByRole("button", { name: "10 ans" }));
    expect(calculateProjectionMock).toHaveBeenLastCalledWith(
      expect.any(Object),
      10,
    );
    expect(
      screen.getByText("Capital projeté").nextElementSibling,
    ).toHaveTextContent(/20\s?000,00\s?€/);
    expect(screen.getByRole("button", { name: "10 ans" })).toHaveClass(
      "shadow-xs",
    );
    expect(screen.getByRole("button", { name: "5 ans" })).not.toHaveClass(
      "shadow-xs",
    );
  });

  it("regroupe les objectifs par dossier et affiche leurs statuts", () => {
    const { container } = render(
      <SavingsProjectionPanel strategy={makeStrategy()} />,
    );
    expect(
      screen.getByRole("heading", { name: "Échéancier des objectifs" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Projets long terme" }),
    ).toBeInTheDocument();
    expect(screen.getByText("PEA")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Vacances" })).toBeInTheDocument();
    expect(screen.getByText("2031-06")).toBeInTheDocument();
    expect(screen.getByText("Sans objectif")).toBeInTheDocument();
    expect(screen.getByText("Atteint")).toBeInTheDocument();
    expect(screen.getByText(/5\s?000,00\s?€ \/ 20\s?000,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText(/^0,00\s?€ \/ mois$/)).toBeInTheDocument();
    expect(screen.getByText(/^50,00\s?€ \/ mois$/)).toBeInTheDocument();

    const progressBars = Array.from(
      container.querySelectorAll<HTMLDivElement>(".bg-emerald-500"),
    );
    expect(progressBars[0]).toHaveStyle({ width: "25%" });
    expect(progressBars[2]).toHaveStyle({ width: "100%" });
  });

  it("masque l'échéancier sans objectif estimé", () => {
    calculateProjectionMock.mockImplementation((_s: SavingsStrategy, years: number) => ({
      ...projectionFor(years),
      goalEstimations: [],
    }));
    render(<SavingsProjectionPanel strategy={makeStrategy()} />);
    expect(
      screen.queryByRole("heading", { name: "Échéancier des objectifs" }),
    ).toBeNull();
  });

  it("utilise un horizon par défaut de 5 ans quand la stratégie n'en définit pas", () => {
    calculateProjectionMock.mockClear();
    render(
      <SavingsProjectionPanel
        strategy={{ ...makeStrategy(), horizonYears: 0 }}
      />,
    );
    expect(calculateProjectionMock).toHaveBeenCalledWith(expect.any(Object), 5);
  });
});
