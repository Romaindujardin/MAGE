import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  isAdmin: false,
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
    const { container } = renderSidebar("/");
    const aside = container.querySelector("aside")!;
    for (const name of [
      "Synthèse",
      "Patrimoine",
      "Marché",
      "Budget",
      "Épargne",
      "Mage",
    ]) {
      expect(within(aside).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(aside).getByLabelText("MAGE")).toBeInTheDocument();
    expect(within(aside).getByRole("link", { name: "Synthèse" })).toHaveClass(
      "active",
    );
    expect(
      within(aside).getByRole("link", { name: "Patrimoine" }),
    ).not.toHaveClass("active");
  });

  it("marque le lien actif selon la route courante", () => {
    const { container } = renderSidebar("/savings");
    const aside = container.querySelector("aside")!;
    expect(within(aside).getByRole("link", { name: "Épargne" })).toHaveClass(
      "active",
    );
    expect(
      within(aside).getByRole("link", { name: "Synthèse" }),
    ).not.toHaveClass("active");
  });

  it("déplie et replie le sous-menu Budget", () => {
    const { container } = renderSidebar("/");
    const aside = container.querySelector("aside")!;
    const toggle = screen.getByRole("button", {
      name: "Afficher la sous-page Stratégie",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(aside).queryByRole("link", { name: "Stratégie" })).toBeNull();

    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    ).toHaveAttribute("aria-expanded", "true");
    const strategyLink = within(aside).getByRole("link", {
      name: "Stratégie",
    });
    expect(strategyLink).toHaveAttribute("href", "/strategy");

    fireEvent.click(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    );
    expect(within(aside).queryByRole("link", { name: "Stratégie" })).toBeNull();
  });

  it("ouvre automatiquement le sous-menu sur la route Stratégie", () => {
    const { container } = renderSidebar("/strategy");
    const aside = container.querySelector("aside")!;
    const strategyLink = within(aside).getByRole("link", {
      name: "Stratégie",
    });
    expect(strategyLink).toHaveClass("text-[#c8a55e]");
    expect(
      screen.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("affiche le dock mobile en icônes seules avec l'entrée Stratégie active", () => {
    const { container } = renderSidebar("/strategy");
    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    for (const name of [
      "Synthèse",
      "Patrimoine",
      "Marché",
      "Budget",
      "Stratégie",
      "Épargne",
      "Mage",
    ]) {
      const link = within(dock).getByRole("link", { name });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute("aria-label", name);
      expect(link).not.toHaveClass("truncate");
      expect(within(dock).queryByText(name)).toBeNull();
    }
    expect(within(dock).getAllByRole("link")).toHaveLength(7);
    const strategyLink = within(dock).getByRole("link", {
      name: "Stratégie",
    });
    expect(strategyLink).toHaveAttribute("href", "/strategy");
    expect(strategyLink).toHaveAttribute("title", "Stratégie");
    expect(strategyLink).toHaveAttribute("aria-current", "page");
    expect(strategyLink).toHaveClass("text-[#c8a55e]");
    expect(strategyLink.querySelectorAll("svg")).toHaveLength(1);
    expect(
      strategyLink.querySelector(".mobile-dock-indicator"),
    ).toHaveClass("bg-[#c8a55e]");
    const budgetLink = within(dock).getByRole("link", { name: "Budget" });
    expect(budgetLink).not.toHaveAttribute("aria-current");
    expect(budgetLink).not.toHaveClass("text-[#c8a55e]");
    expect(
      budgetLink.querySelector(".mobile-dock-indicator"),
    ).toHaveClass("bg-transparent");
    expect(
      within(dock).getByRole("link", { name: "Synthèse" }),
    ).not.toHaveAttribute("aria-current");
    expect(dock.querySelectorAll("svg").length).toBeGreaterThanOrEqual(5);
    // L'ancien bouton hamburger et l'overlay ne sont plus rendus.
    expect(container.querySelector("button.md\\:hidden")).toBeNull();
    expect(container.querySelector("div.fixed.inset-0")).toBeNull();
  });

  it("n'affiche l'icône Stratégie que dans le dock mobile", () => {
    const { container } = renderSidebar("/strategy");
    const aside = container.querySelector("aside")!;
    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    // Le sous-menu desktop reste un lien texte, sans l'icône Target du dock.
    const desktopStrategyLink = within(aside).getByRole("link", {
      name: "Stratégie",
    });
    expect(desktopStrategyLink.querySelector("svg")).toBeNull();
    expect(aside.querySelector(".lucide-target")).toBeNull();
    const strategyLink = within(dock).getByRole("link", {
      name: "Stratégie",
    });
    expect(strategyLink).toHaveAttribute("href", "/strategy");
    expect(strategyLink.querySelectorAll("svg")).toHaveLength(1);
    expect(strategyLink.querySelector(".lucide-target")).not.toBeNull();
    expect(strategyLink).toHaveAttribute("aria-current", "page");
    expect(
      strategyLink.querySelector(".mobile-dock-indicator"),
    ).toHaveClass("bg-[#c8a55e]");
  });

  const invitationState = {
    household: null,
    invitations: [
      {
        id: "inv-1",
        householdId: "hh-1",
        householdName: "Foyer Martin",
        username: "Romain",
        invitedBy: "Sophie",
        inviterName: "Sophie",
        mode: "couple",
        status: "pending",
        createdAt: "2026-12-01T00:00:00.000Z",
      },
    ],
    accounts: [],
  };

  const twoInvitationState = {
    ...invitationState,
    invitations: [
      ...invitationState.invitations,
      {
        ...invitationState.invitations[0],
        id: "inv-2",
        householdId: "hh-2",
        householdName: "Famille Durand",
        invitedBy: "Camille",
        inviterName: "Camille",
        mode: "family",
      },
    ],
  };

  const mockInvitationFetch = (
    state: typeof invitationState = invitationState,
  ) => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => state,
      text: async () => JSON.stringify(state),
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  const stubMobileViewport = (isMobile: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: isMobile && query.includes("max-width: 767px"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    stubMobileViewport(false);
  });

  it("en mode dock, affiche un badge rouge et les invitations dans le menu Profil", async () => {
    localStorage.setItem(
      "mage_budget_household_state_Romain",
      JSON.stringify(twoInvitationState),
    );
    mockInvitationFetch(twoInvitationState);
    stubMobileViewport(true);
    renderSidebar("/");

    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    const profileButton = within(dock).getByRole("button", {
      name: /Profil de Romain/,
    });
    await waitFor(() =>
      expect(within(dock).getByTestId("mobile-profile-badge")).toHaveTextContent(
        "2",
      ),
    );
    const badge = within(dock).getByTestId("mobile-profile-badge");
    expect(badge).toHaveClass(
      "rounded-full",
      "bg-red-500",
      "text-white",
      "h-[11px]",
      "min-w-[11px]",
    );
    expect(profileButton).toHaveAccessibleName(
      "Profil de Romain (2 notifications)",
    );
    // Aucune bulle persistante dans le dock ou sur la page avant ouverture.
    expect(
      screen.queryByTestId("budget-household-invitations"),
    ).not.toBeInTheDocument();

    fireEvent.click(profileButton);
    const profileMenu = screen.getByTestId("mobile-profile-menu");
    const invitation = within(profileMenu).getByTestId(
      "budget-household-invitations",
    );
    expect(invitation).toHaveTextContent(/Sophie/);
    expect(invitation).toHaveTextContent(/Foyer Martin/);
    expect(invitation).toHaveTextContent("1/2");
    expect(
      within(invitation).getByRole("button", { name: "Accepter" }),
    ).toBeInTheDocument();
    expect(
      within(invitation).getByRole("button", { name: "Refuser" }),
    ).toBeInTheDocument();
    fireEvent.click(
      within(invitation).getByRole("button", { name: "Invitation suivante" }),
    );
    expect(invitation).toHaveTextContent(/Camille/);
    expect(invitation).toHaveTextContent("2/2");
    expect(profileMenu).toHaveClass(
      "w-[min(21rem,calc(100vw-1.5rem))]",
      "max-h-[calc(100dvh-5.5rem)]",
      "overflow-y-auto",
    );
  });

  it("en mode sidebar, la notification d'invitation reste persistante dans la sidebar", async () => {
    localStorage.setItem(
      "mage_budget_household_state_Romain",
      JSON.stringify(invitationState),
    );
    mockInvitationFetch();
    stubMobileViewport(false);
    renderSidebar("/");

    const aside = document.querySelector("aside")!;
    await waitFor(() =>
      expect(
        within(aside).getByTestId("budget-household-invitations"),
      ).toHaveTextContent(/Sophie/),
    );
    expect(screen.queryByTestId("mobile-profile-badge")).toBeNull();
  });

  it("ouvre le menu du profil depuis le dock et le ferme avec Échap", () => {
    renderSidebar("/");
    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    const profileButton = within(dock).getByRole("button", {
      name: "Profil de Romain",
    });
    expect(profileButton).toHaveAttribute("aria-expanded", "false");
    expect(profileButton).not.toHaveTextContent("Profil");
    expect(
      profileButton.querySelector(".mobile-dock-indicator"),
    ).toHaveClass("bg-transparent");

    fireEvent.click(profileButton);
    expect(profileButton).toHaveAttribute("aria-expanded", "true");
    expect(profileButton).toHaveClass("text-[#c8a55e]");
    expect(
      profileButton.querySelector(".mobile-dock-indicator"),
    ).toHaveClass("bg-[#c8a55e]");
    expect(screen.getByText("Sophie")).toBeInTheDocument();
    expect(screen.getByText("Verrouiller la session")).toBeInTheDocument();
    const mobileProfileMenu = screen.getByTestId("mobile-profile-menu");
    expect(mobileProfileMenu.parentElement).toHaveClass("justify-end");
    expect(mobileProfileMenu).toHaveClass("w-fit", "max-w-full");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText("Verrouiller la session")).toBeNull();
    expect(profileButton).toHaveAttribute("aria-expanded", "false");
  });

  it("ouvre le menu utilisateur et affiche les profils disponibles", () => {
    const { user } = renderSidebar("/");
    fireEvent.click(screen.getByText("Romain"));
    expect(screen.getByText("Sophie")).toBeInTheDocument();
    expect(screen.queryByText("Actif")).toBeNull();
    const settingsLink = screen.getByTitle("Paramètres de mon profil (Romain)");
    const deleteButton = screen.getByTitle("Supprimer mon profil (Romain)");
    expect(settingsLink).toHaveAttribute("href", "/settings/Romain");
    expect(settingsLink).toHaveClass("h-6", "w-6", "items-center", "justify-center");
    expect(deleteButton).toHaveClass("h-6", "w-6", "items-center", "justify-center");
    expect(screen.getByTestId("desktop-profile-menu")).toHaveClass(
      "max-h-[calc(100dvh-6rem)]",
      "overflow-x-hidden",
      "overflow-y-auto",
    );
    expect(screen.getByText("Verrouiller la session")).toBeInTheDocument();
    // Deux profils existent déjà : l'ajout est masqué (limite de 2 profils).
    expect(screen.queryByText("Ajouter un utilisateur")).toBeNull();
    expect(user.requestUserSwitch).not.toHaveBeenCalled();
  });

  it("n'affiche plus les liens Administration ni Foyer dans la sidebar, même pour un admin", () => {
    renderSidebar("/", { ...defaultUser(), isAdmin: true });
    expect(screen.queryByRole("link", { name: "Administration" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Foyer" })).toBeNull();
  });

  it("n'affiche plus le lien Tricount", () => {
    renderSidebar("/");
    expect(screen.queryByRole("link", { name: "Tricount" })).toBeNull();
  });

  it("aligne le cadenas des profils verrouillés avec la croix du profil actif", () => {
    renderSidebar("/");
    fireEvent.click(screen.getByText("Romain"));
    const lockBox = screen.getByTitle(
      "Mot de passe requis pour accéder à ce compte",
    );
    const deleteButton = screen.getByTitle("Supprimer mon profil (Romain)");
    expect(lockBox).toHaveClass(
      "inline-flex",
      "h-6",
      "w-6",
      "items-center",
      "justify-center",
    );
    expect(lockBox.querySelector("svg")).toHaveClass("h-3.5", "w-3.5");
    expect(deleteButton.querySelector("svg")).toHaveClass("h-3.5", "w-3.5");
  });

  it("ferme le menu du profil du dock quand on ouvre les paramètres", () => {
    renderSidebar("/");
    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    fireEvent.click(
      within(dock).getByRole("button", { name: "Profil de Romain" }),
    );
    expect(screen.getByText("Verrouiller la session")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Paramètres de mon profil (Romain)"));
    expect(screen.queryByText("Verrouiller la session")).toBeNull();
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
    const { container } = renderSidebar("/", {
      ...defaultUser(),
      currentUser: "Jean Pierre",
      availableUsers: ["Jean Pierre", "Sophie"],
    });
    expect(
      within(container.querySelector("aside")!).getByText("JP"),
    ).toBeInTheDocument();
    const dock = screen.getByRole("navigation", { name: "Navigation mobile" });
    expect(within(dock).getByText("JP")).toBeInTheDocument();
  });

  it("supprime le profil courant après confirmation et saisie du mot de passe", async () => {
    const user = defaultUser();
    user.deleteUser.mockResolvedValue(true);
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const promptSpy = vi
      .spyOn(window, "prompt")
      .mockReturnValue("MotDePasse-123!");
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining('supprimer l\'utilisateur "Romain"'),
    );
    expect(promptSpy).toHaveBeenCalledWith(
      expect.stringContaining("mot de passe"),
    );
    await waitFor(() =>
      expect(user.deleteUser).toHaveBeenCalledWith(
        "Romain",
        "MotDePasse-123!",
      ),
    );
    expect(user.requestUserSwitch).not.toHaveBeenCalled();
  });

  it("ne supprime pas le profil si le mot de passe est annulé", () => {
    const user = defaultUser();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(window, "prompt").mockReturnValue(null);
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    expect(user.deleteUser).not.toHaveBeenCalled();
  });

  it("signale un échec de suppression (mot de passe refusé)", async () => {
    const user = defaultUser();
    user.deleteUser.mockResolvedValue(false);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(window, "prompt").mockReturnValue("Mauvais-MotDePasse");
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        expect.stringContaining("Suppression impossible"),
      ),
    );
  });

  it("ne supprime pas le profil si la confirmation est annulée", () => {
    const user = defaultUser();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    fireEvent.click(screen.getByTitle("Supprimer mon profil (Romain)"));
    expect(user.deleteUser).not.toHaveBeenCalled();
  });

  it("n'affiche plus d'ajout libre d'utilisateur dans le menu", () => {
    const user = { ...defaultUser(), availableUsers: ["Romain"] };
    renderSidebar("/", user);
    fireEvent.click(screen.getByText("Romain"));
    expect(screen.queryByText("Ajouter un utilisateur")).toBeNull();
    expect(
      screen.queryByTitle("Supprimer mon profil (Romain)"),
    ).toBeNull();
  });

  it("affiche le nom affiché du compte actif quand il diffère de l'identifiant", () => {
    const user = {
      ...defaultUser(),
      currentUser: "camille",
      currentDisplayName: "Camille Martin",
      availableUsers: ["camille", "Romain"],
    };
    renderSidebar("/", user);
    expect(screen.getByText("Camille Martin")).toBeInTheDocument();
    expect(screen.getByText("camille")).toBeInTheDocument();
  });
});
