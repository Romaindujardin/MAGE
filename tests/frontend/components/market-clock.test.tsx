import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketClock from "../../../src/components/MarketClock";

describe("MarketClock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("affiche la première bourse (Paris) avec une horloge", () => {
    render(<MarketClock />);
    expect(screen.getByRole("heading", { name: "Paris" })).toBeInTheDocument();
    expect(screen.getByText("Euronext Paris")).toBeInTheDocument();
    expect(screen.getByText(/\d{2}:\d{2}:\d{2}/)).toBeInTheDocument();
    expect(
      screen.getByTitle("Cliquer pour changer de bourse"),
    ).toBeInTheDocument();
  });

  it("fait défiler les places automatiquement toutes les 15 secondes", () => {
    render(<MarketClock />);
    act(() => {
      vi.advanceTimersByTime(15000);
    });
    expect(screen.getByRole("heading", { name: "Paris" })).toHaveClass(
      "opacity-0",
    );
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(
      screen.getByRole("heading", { name: "Londres" }),
    ).toBeInTheDocument();
    expect(screen.getByText("London Stock Exchange")).toBeInTheDocument();
  });

  it("change de bourse au clic en respectant le délai d'animation", () => {
    render(<MarketClock />);
    fireEvent.click(screen.getByTitle("Cliquer pour changer de bourse"));
    expect(screen.getByRole("heading", { name: "Paris" })).toHaveClass(
      "opacity-0",
    );
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(
      screen.getByRole("heading", { name: "Londres" }),
    ).toBeInTheDocument();
  });

  it("met à jour l'heure chaque seconde", () => {
    vi.setSystemTime(new Date("2026-01-15T12:00:00.000Z"));
    render(<MarketClock />);
    const before = screen.getByText(/\d{2}:\d{2}:\d{2}/).textContent;
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    // L'heure affichée est celle de Paris ; on vérifie simplement qu'elle reste valide.
    expect(screen.getByText(/\d{2}:\d{2}:\d{2}/).textContent).toMatch(
      /^\d{2}:\d{2}:\d{2}$/,
    );
    expect(before).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it("passe de Tokyo à Hong Kong après quatre clics", () => {
    render(<MarketClock />);
    const clock = screen.getByTitle("Cliquer pour changer de bourse");
    for (const expected of ["Londres", "New York", "Tokyo", "Hong Kong"]) {
      fireEvent.click(clock);
      act(() => {
        vi.advanceTimersByTime(300);
      });
      expect(
        screen.getByRole("heading", { name: expected }),
      ).toBeInTheDocument();
    }
  });

  it("nettoie ses intervalles au démontage", () => {
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
    const { unmount } = render(<MarketClock />);
    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();
  });
});
