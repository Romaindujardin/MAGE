import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CashflowSpaghetti from "../../../src/components/CashflowSpaghetti";

class ResizeObserverMock {
  static instances: ResizeObserverMock[] = [];
  callback: ResizeObserverCallback;
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ResizeObserverMock.instances.push(this);
  }

  observe() {
    this.callback(
      [{ contentRect: { width: 640, height: 256 } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true;
  }
}

describe("CashflowSpaghetti", () => {
  beforeEach(() => {
    ResizeObserverMock.instances = [];
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("affiche un message quand les données sont insuffisantes", () => {
    render(
      <CashflowSpaghetti incomeByCategory={[]} expenseByCategory={[]} />,
    );
    expect(
      screen.getByText("Pas assez de données pour afficher le spaghetti."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("ignore les valeurs nulles, négatives ou non finies", () => {
    render(
      <CashflowSpaghetti
        incomeByCategory={[
          { name: "Salaire", value: 0 },
          { name: "Prime", value: Number.NaN },
        ]}
        expenseByCategory={[{ name: "Loyer", value: -100 }]}
      />,
    );
    expect(
      screen.getByText("Pas assez de données pour afficher le spaghetti."),
    ).toBeInTheDocument();
  });

  it("affiche les entrées, le checkpoint, les sorties et l'épargne", () => {
    const { container } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 3000 }]}
        expenseByCategory={[
          { name: "Loyer", value: 1000 },
          { name: "Courses", value: 500 },
        ]}
      />,
    );
    const svg = screen.getByRole("img");
    expect(svg).toBeInTheDocument();
    const labels = Array.from(container.querySelectorAll("svg text")).map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(
      expect.arrayContaining([
        "Entrées",
        "Loyer",
        "Courses",
        "Épargne / reste",
      ]),
    );
    expect(labels).not.toContain("Checkpoint");
    expect(container.querySelectorAll("path").length).toBeGreaterThanOrEqual(4);
  });

  it("ajoute un solde complémentaire quand les sorties dépassent les entrées", () => {
    const { container } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 1000 }]}
        expenseByCategory={[{ name: "Loyer", value: 1500 }]}
      />,
    );
    const labels = Array.from(container.querySelectorAll("svg text")).map(
      (node) => node.textContent,
    );
    expect(labels).toContain("Solde (complément)");
    expect(labels).not.toContain("Épargne / reste");
  });

  it("regroupe les catégories de dépenses au-delà du maximum", () => {
    const expenses = [
      { name: "Loyer", value: 1200 },
      { name: "Courses", value: 600 },
      { name: "Transport", value: 300 },
      { name: "Loisirs", value: 200 },
      { name: "Santé", value: 100 },
    ];
    const { container } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 3000 }]}
        expenseByCategory={expenses}
        maxExpenseCategories={3}
      />,
    );
    const labels = Array.from(container.querySelectorAll("svg text")).map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(
      expect.arrayContaining(["Loyer", "Courses", "Transport", "Autres sorties"]),
    );
    expect(labels).not.toContain("Santé");
  });

  it("affiche une infobulle au survol d'un flux et la masque à la sortie", () => {
    const { container } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 2500 }]}
        expenseByCategory={[{ name: "Loyer", value: 800 }]}
      />,
    );
    const path = container.querySelector("path");
    expect(path).not.toBeNull();
    fireEvent.mouseMove(path!, { clientX: 50, clientY: 40 });
    expect(screen.getByText(/2\s?500\s?€/)).toBeInTheDocument();
    fireEvent.mouseLeave(path!);
    expect(screen.queryByText(/2\s?500\s?€/)).toBeNull();
  });

  it("masque les montants dans l'infobulle en mode anonyme", () => {
    const { container } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 2500 }]}
        expenseByCategory={[{ name: "Loyer", value: 800 }]}
        isAnonymous
      />,
    );
    fireEvent.mouseMove(container.querySelector("path")!, {
      clientX: 10,
      clientY: 10,
    });
    expect(screen.getByText(/\*\s+\*+\s+€/)).toBeInTheDocument();
    expect(screen.queryByText(/2\s?500/)).toBeNull();
  });

  it("déconnecte le ResizeObserver au démontage", () => {
    const { unmount } = render(
      <CashflowSpaghetti
        incomeByCategory={[{ name: "Salaire", value: 1000 }]}
        expenseByCategory={[{ name: "Loyer", value: 500 }]}
      />,
    );
    expect(ResizeObserverMock.instances).toHaveLength(1);
    unmount();
    expect(ResizeObserverMock.instances[0].disconnected).toBe(true);
  });
});
