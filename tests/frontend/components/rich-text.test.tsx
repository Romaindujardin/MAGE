import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import RichText from "../../../src/components/RichText";

describe("RichText", () => {
  it("affiche un paragraphe simple", () => {
    render(<RichText text="Bonjour, ceci est un conseil." />);
    expect(
      screen.getByText("Bonjour, ceci est un conseil."),
    ).toBeInTheDocument();
  });

  it("convertit les titres de niveau 2 et 3 en h4 stylés", () => {
    const { container } = render(<RichText text={"# Titre\n### Sous-titre"} />);
    const headings = container.querySelectorAll("h4");
    expect(headings).toHaveLength(2);
    expect(headings[0]).toHaveTextContent("Titre");
    expect(headings[0]).toHaveClass("text-base");
    expect(headings[1]).toHaveTextContent("Sous-titre");
    expect(headings[1]).toHaveClass("text-sm");
  });

  it("rend les listes à puces", () => {
    render(<RichText text={"- Premier point\n- Deuxième point"} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Premier point");
    expect(screen.getByRole("list")).toBeInTheDocument();
  });

  it("rend les listes numérotées", () => {
    const { container } = render(
      <RichText text={"1. Épargner\n2) Investir"} />,
    );
    expect(container.querySelector("ol")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("met en gras les segments délimités par **", () => {
    render(<RichText text={"Un conseil **très important** à retenir."} />);
    const strong = screen.getByText("très important");
    expect(strong.tagName).toBe("STRONG");
    expect(strong).toHaveClass("font-semibold");
  });

  it("sépare les blocs paragraphe, liste et titre", () => {
    const { container } = render(
      <RichText
        text={"## Plan\n\nIntroduction sur deux lignes\nsuite du texte\n\n- A\n- B\n\nConclusion"}
      />,
    );
    expect(container.querySelector("h4")).toHaveTextContent("Plan");
    expect(
      screen.getByText("Introduction sur deux lignes suite du texte"),
    ).toBeInTheDocument();
    expect(screen.getByRole("list")).toBeInTheDocument();
    expect(screen.getByText("Conclusion")).toBeInTheDocument();
  });

  it("rend un texte vide sans erreur", () => {
    const { container } = render(<RichText text="" />);
    expect(container.firstChild).toBeInTheDocument();
    expect(container.querySelector("p")).toBeNull();
  });

  it("reconnaît les puces alternatives • et *", () => {
    render(<RichText text={"• Alpha\n* Beta"} />);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
    expect(screen.getByText("Beta")).toBeInTheDocument();
  });
});
