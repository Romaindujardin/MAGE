import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Sidebar from "../../../src/components/Sidebar";

const { useUserMock } = vi.hoisted(() => ({ useUserMock: vi.fn() }));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));

const defaultUser = () => ({
  currentUser: "Romain",
  availableUsers: ["Romain", "Sophie"],
  addUser: vi.fn(),
  deleteUser: vi.fn(),
  lockUser: vi.fn(),
  requestUserSwitch: vi.fn(),
});

const renderSidebar = (path = "/", user = defaultUser()) => {
  useUserMock.mockReturnValue(user);
  const result = render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar />
    </MemoryRouter>,
  );
  return { ...result, user };
};

describe("Sidebar", () => {
  beforeEach(() => {
    useUserMock.mockReset();
    vi.restoreAllMocks();
  });

  it("affiche tous les liens de navigation et la marque", () => {
    renderSidebar("/");
    for (const name of [
      "Synthèse",
      "Patrimoine",
      "Marché",
      "Budget",
      "Épargne",
      "Mage",
    ]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
    expect(screen.getByLabelText("MAGE")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Synthèse" })).toHaveClass("active");
    expect(screen.getByRole("link", { name: "Patrimoine" })).not.toHaveClass(
      "active",
    );
  });

  it("marque le lien actif selon la route courante", () => {
    renderSidebar("/savings");
    expect(screen.getByRole("link", { name: "Épargne" })).toHaveClass("active");
    expect(screen.getByRole("link", { name: "Synthèse" })).not.toHaveClass(
      "active",
    );
  });

  it("déplie et replie le sous-menu Budget", () => {
    renderSidebar("/");
    const toggle = screen.getByRole("button", {
      name: "Afficher la sous-page Stratégie",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Stratégie" })).toBeNull();

    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    ).toHaveAttribute("aria-expanded", "true");
    const strategyLink = screen.getByRole("link", { name: "Stratégie" });
    expect(strategyLink).toHaveAttribute("href", "/strategy");

    fireEvent.click(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    );
    expect(screen.queryByRole("link", { name: "Stratégie" })).toBeNull();
  });

  it("ouvre automatiquement le sous-menu sur la route Stratégie", () => {
    renderSidebar("/strategy");
    const strategyLink = screen.getByRole("link", { name: "Stratégie" });
    expect(strategyLink).toHaveClass("text-[#c8a55e]");
    expect(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("ouvre et ferme le menu mobile avec l'overlay", () => {
    const { container } = renderSidebar("/");
    const aside = container.querySelector("aside")!;
    expect(aside).not.toHaveClass("open");

    const hamburger = container.querySelector("button.md\\:hidden")!;
    fireEvent.click(hamburger);
    expect(aside).toHaveClass("open");
    const overlay = container.querySelector("div.fixed.inset-0")!;
    expect(overlay).toBeInTheDocument();

    fireEvent.click(overlay);
    expect(aside).not.toHaveClass("open");
  });

  it("ouvre le menu utilisateur et affiche les profils disponibles", () => {
    const { user } = renderSidebar("/");
    fireEvent.click(screen.getByText("Romain"));
    expect(screen.getByText("Sophie")).toBeInTheDocument();
    expect(screen.getByText("Actif")).toBeInTheDocument();
    expect(
      screen.getByTitle("Paramètres de mon profil (Romain)"),
    ).toHaveAttribute("href", "/settings/Romain");
    expect(screen.getByText("Verrouiller la session")).toBeInTheDocument();
    // Deux profils existent déjà : l'ajout est masqué (limite de 2 profils).
    expect(screen.queryByText("Ajouter un utilisateur")).toBeNull();
    expect(user.requestUserSwitch).not.toHaveBeenCalled();
  });

  it("change d'utilisateur, verrouille la session et ferme le menu", () => {
    const { user } = renderSidebar("/");
    fireEvent.click(screen.getByText("Romain"));

    fireEvent.click(screen.getByRole("button", { name: /Sophie/ }));
    expect(user.requestUserSwitch).toHaveBeenCalledWith("Sophie");

    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByText("Verrouiller la session"));
    expect(user.lockUser).toHaveBeenCalledWith("Romain");
    expect(screen.queryByText("Verrouiller la session")).toBeNull();
  });

  it("ferme le menu utilisateur avec Échap et un clic extérieur", () => {
    renderSidebar("/");
    fireEvent.click(screen.getByText("Romain"));
    expect(screen.getByText("Verrouiller la session")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Verrouiller la session")).toBeNull();

    fireEvent.click(screen.getByText("Romain"));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText("Verrouiller la session")).toBeNull();
  });

  it("affiche les initiales pour un nom composé", () => {
    renderSidebar(
      "/",
      defaultUser() && {
        ...defaultUser(),
        currentUser: "Jean Pierre",
        availableUsers: ["Jean Pierre", "Sophie"],
      },
    );
    expect(screen.getByText("JP")).toBeInTheDocument();
  });

  it("supprime le profil courant après confirmation", () => {
    const user = defaultUser();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining('supprimer l\'utilisateur "Romain"'),
    );
    expect(user.deleteUser).toHaveBeenCalledWith("Romain");
    expect(user.requestUserSwitch).not.toHaveBeenCalled();
  });

  it("ne supprime pas le profil si la confirmation est annulée", () => {
    const user = defaultUser();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    expect(user.deleteUser).not.toHaveBeenCalled();
  });

  it("ajoute un second utilisateur via la modale", () => {
    const user = { ...defaultUser(), availableUsers: ["Romain"] };
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    expect(
      screen.queryByTitle("Supprimer mon profil (Romain)"),
    ).toBeNull();
    fireEvent.click(screen.getByText("Ajouter un utilisateur"));

    expect(
      screen.getByRole("heading", { name: "Ajouter un nouvel utilisateur" }),
    ).toBeInTheDocument();
    const addButton = screen.getByRole("button", { name: "Ajouter" });
    expect(addButton).toBeDisabled();

    const input = screen.getByPlaceholderText("Nom de l'utilisateur");
    fireEvent.change(input, { target: { value: "  Léa  " } });
    expect(addButton).toBeEnabled();
    fireEvent.click(addButton);
    expect(user.addUser).toHaveBeenCalledWith("Léa");
    expect(
      screen.queryByRole("heading", { name: "Ajouter un nouvel utilisateur" }),
    ).toBeNull();
  });

  it("valide l'ajout d'utilisateur avec Entrée et annule la modale", () => {
    const user = { ...defaultUser(), availableUsers: ["Romain"] };
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByText("Ajouter un utilisateur"));
    const input = screen.getByPlaceholderText("Nom de l'utilisateur");

    fireEvent.change(input, { target: { value: "Léa" } });
    fireEvent.keyPress(input, { key: "Enter", code: "Enter", charCode: 13 });
    expect(user.addUser).toHaveBeenCalledWith("Léa");

    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByText("Ajouter un utilisateur"));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      screen.queryByRole("heading", { name: "Ajouter un nouvel utilisateur" }),
    ).toBeNull();
  });
});
