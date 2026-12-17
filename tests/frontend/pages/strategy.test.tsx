import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

vi.mock("../../../src/utils/tricountStorage", () => ({
  getCurrentMonthKey: () => "2026-12",
}));

vi.mock("../../../src/pages/SavingsStrategy", () => ({
  default: ({
    monthKey,
    onMonthChange,
  }: {
    monthKey: string;
    onMonthChange: (month: string) => void;
  }) => (
    <div>
      <span data-testid="month">{monthKey}</span>
      <button onClick={() => onMonthChange("2026-05")}>change-month</button>
    </div>
  ),
}));

import Strategy from "../../../src/pages/Strategy";

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="search">{location.search}</span>;
};

const renderStrategy = (entry: string) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Strategy />
      <LocationDisplay />
    </MemoryRouter>,
  );

describe("page Strategy", () => {
  it("utilise le mois courant quand l'URL ne contient pas de mois", () => {
    renderStrategy("/strategy");
    expect(screen.getByTestId("month")).toHaveTextContent("2026-12");
  });

  it("lit le mois valide depuis le paramètre ?mois=AAAA-MM", () => {
    renderStrategy("/strategy?mois=2026-03");
    expect(screen.getByTestId("month")).toHaveTextContent("2026-03");
  });

  it("revient au mois courant si le paramètre est invalide", () => {
    renderStrategy("/strategy?mois=2026-3");
    expect(screen.getByTestId("month")).toHaveTextContent("2026-12");
  });

  it("met à jour l'URL quand le mois change", () => {
    renderStrategy("/strategy?mois=2026-03");
    fireEvent.click(screen.getByText("change-month"));
    expect(screen.getByTestId("search")).toHaveTextContent("?mois=2026-05");
    expect(screen.getByTestId("month")).toHaveTextContent("2026-05");
  });
});
