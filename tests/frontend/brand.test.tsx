// Test de fumée du harnais frontend : rendu React + matchers jest-dom.
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MageLogo, MageWordmark } from "../../src/components/MageBrand";

describe("composants de marque", () => {
  it("rend le logo MAGE décoratif avec la bonne source", () => {
    const { container } = render(<MageLogo variant="hero" height={64} />);
    const image = container.querySelector("img");
    expect(image).toBeInTheDocument();
    expect(image).toHaveAttribute("src", "/mage-entier.svg");
    expect(image).toHaveAttribute("aria-hidden", "true");
    expect(image).toHaveAttribute("height", "64");
  });

  it("adapte le logo à chaque variante", () => {
    const { container, rerender } = render(
      <MageLogo variant="medium" height={40} />,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/mage-tete.svg",
    );
    rerender(<MageLogo variant="small" height={20} />);
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "/mage-chapeau.svg",
    );
  });

  it("rend le wordmark MAGE avec son titre complet", () => {
    render(<MageWordmark />);
    const wordmark = screen.getByLabelText("MAGE");
    expect(wordmark).toBeInTheDocument();
    expect(wordmark).toHaveAttribute("title", "Make Assets Grow Efficiently");
    expect(wordmark).toHaveTextContent("MAGE");
  });
});
