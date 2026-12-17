import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ErrorBoundary from "../../../src/components/ErrorBoundary";

const Boom = ({ message = "Boom interne" }: { message?: string }) => {
  throw new Error(message);
};

describe("ErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rend ses enfants quand tout va bien", () => {
    render(
      <ErrorBoundary>
        <p>Contenu protégé</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Contenu protégé")).toBeInTheDocument();
  });

  it("affiche le fallback et le message d'erreur quand un enfant plante", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(
      screen.getByRole("heading", {
        name: "Une erreur est survenue lors de l'affichage",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Boom interne")).toBeInTheDocument();
    expect(screen.getByText(/Vos données locales sont intactes/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Recharger la page/ })).toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("utilise le titre personnalisé fourni", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary fallbackTitle="Erreur du tableau de bord">
        <Boom message="Erreur de rendu" />
      </ErrorBoundary>,
    );
    expect(
      screen.getByRole("heading", { name: "Erreur du tableau de bord" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Erreur de rendu")).toBeInTheDocument();
  });

  it("recharge la page lorsqu'on clique sur le bouton de récupération", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload },
    });

    try {
      render(
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>,
      );
      fireEvent.click(screen.getByRole("button", { name: /Recharger la page/ }));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
