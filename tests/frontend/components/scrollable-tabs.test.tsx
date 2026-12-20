import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ScrollableTabs from "../../../src/components/ScrollableTabs";

const setScrollMetrics = (
  element: HTMLElement,
  scrollWidth: number,
  clientWidth: number,
) => {
  Object.defineProperty(element, "scrollWidth", {
    configurable: true,
    value: scrollWidth,
  });
  Object.defineProperty(element, "clientWidth", {
    configurable: true,
    value: clientWidth,
  });
};

describe("ScrollableTabs", () => {
  it("n'affiche aucune flèche quand les onglets tiennent dans la largeur", () => {
    render(
      <ScrollableTabs>
        <button type="button">Janvier</button>
      </ScrollableTabs>,
    );
    const group = screen.getByRole("group", { name: "Onglets" });
    setScrollMetrics(group, 200, 300);
    fireEvent(window, new Event("resize"));

    expect(
      screen.queryByRole("button", { name: "Faire défiler vers la droite" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Faire défiler vers la gauche" }),
    ).not.toBeInTheDocument();
  });

  it("affiche les flèches hors du contenu et fait défiler au clic", () => {
    const scrollBy = vi.fn();
    render(
      <ScrollableTabs ariaLabel="Onglets des mois">
        <button type="button">Janvier</button>
        <button type="button">Février</button>
      </ScrollableTabs>,
    );
    const group = screen.getByRole("group", { name: "Onglets des mois" });
    setScrollMetrics(group, 500, 300);
    Object.defineProperty(group, "scrollBy", {
      configurable: true,
      value: scrollBy,
    });
    fireEvent(window, new Event("resize"));

    const leftArrow = screen.getByRole("button", {
      name: "Faire défiler vers la gauche",
    });
    const rightArrow = screen.getByRole("button", {
      name: "Faire défiler vers la droite",
    });
    expect(leftArrow).toHaveAttribute("aria-disabled", "true");
    expect(rightArrow).toHaveAttribute("aria-disabled", "false");

    fireEvent.click(leftArrow);
    expect(scrollBy).not.toHaveBeenCalled();

    fireEvent.click(rightArrow);
    expect(scrollBy).toHaveBeenCalledWith({ left: 180, behavior: "smooth" });

    group.scrollLeft = 200;
    fireEvent.scroll(group);
    expect(leftArrow).toHaveAttribute("aria-disabled", "false");
    expect(rightArrow).toHaveAttribute("aria-disabled", "true");

    scrollBy.mockClear();
    fireEvent.click(leftArrow);
    expect(scrollBy).toHaveBeenCalledWith({ left: -180, behavior: "smooth" });
  });
});
