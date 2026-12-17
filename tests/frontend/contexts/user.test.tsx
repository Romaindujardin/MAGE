import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getAuthStatus: vi.fn(),
  logoutSession: vi.fn(),
}));

const storageMocks = vi.hoisted(() => ({
  deleteUserData: vi.fn(),
}));

const themeMocks = vi.hoisted(() => ({
  applyUserTheme: vi.fn(),
  getUserAccentColor: vi.fn(() => "#3b82f6"),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/storage", () => storageMocks);
vi.mock("../../../src/utils/theme", () => themeMocks);

import { UserProvider, useUser } from "../../../src/contexts/UserContext";

const defaultSetup = { enabled: true, tokenRequired: false };

const AuthDefaults = () => {
  apiMocks.getSession.mockResolvedValue({
    authenticated: false,
    username: null,
  });
  apiMocks.getAuthStatus.mockResolvedValue({
    hasPassword: true,
    setup: defaultSetup,
  });
  apiMocks.logoutSession.mockResolvedValue({ success: true });
  storageMocks.deleteUserData.mockResolvedValue(undefined);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  themeMocks.getUserAccentColor.mockReturnValue("#3b82f6");
  AuthDefaults();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
};

const Probe: React.FC = () => {
  const u = useUser();
  return (
    <div>
      <span data-testid="current">{u.currentUser}</span>
      <span data-testid="users">{u.availableUsers.join(",")}</span>
      <span data-testid="locked">{String(u.isLocked)}</span>
      <span data-testid="unlocked">{String(u.isUnlocked)}</span>
      <span data-testid="target">{u.authTargetUser}</span>
      <span data-testid="mode">{u.authMode ?? "null"}</span>
      <span data-testid="setup">
        {u.authSetup.enabled ? "on" : "off"}:
        {u.authSetup.tokenRequired ? "token" : "sans-token"}
      </span>
      <span data-testid="checking">{String(u.isCheckingAuth)}</span>
      <button onClick={() => u.addUser("Alice")}>add-alice</button>
      <button onClick={() => u.addUser("  Bob  ")}>add-bob</button>
      <button onClick={() => u.addUser("")}>add-empty</button>
      <button onClick={() => u.addUser("Romain")}>add-dup</button>
      <button onClick={() => void u.deleteUser("Sophie")}>delete-sophie</button>
      <button onClick={() => void u.deleteUser("Romain")}>delete-romain</button>
      <button onClick={() => u.unlockUser("Romain")}>unlock-romain</button>
      <button onClick={() => u.lockUser()}>lock-user</button>
      <button onClick={() => u.lockAll()}>lock-all</button>
      <button onClick={() => void u.requestUserSwitch("Romain")}>
        switch-romain
      </button>
      <button onClick={() => void u.requestUserSwitch("Sophie")}>
        switch-sophie
      </button>
      <button onClick={() => u.openAuthModal("Sophie", "unlock")}>
        open-sophie
      </button>
      <button onClick={() => u.cancelAuthModal()}>cancel-modal</button>
      <button onClick={() => u.setCurrentUser("Sophie")}>set-sophie</button>
      <button onClick={() => u.openAuthModal("Romain", "setup")}>
        open-romain-setup
      </button>
    </div>
  );
};

const renderProvider = (initialPath = "/") =>
  render(
    <MemoryRouter initialEntries={[initialPath]}>
      <UserProvider>
        <Probe />
        <LocationDisplay />
      </UserProvider>
    </MemoryRouter>,
  );

const waitReady = async () => {
  await waitFor(() =>
    expect(screen.getByTestId("checking")).toHaveTextContent("false"),
  );
};

describe("UserContext", () => {
  it("lève une erreur si useUser est utilisé hors du provider", () => {
    const Outside: React.FC = () => {
      useUser();
      return null;
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Outside />)).toThrow(
      "useUser must be used within a UserProvider",
    );
    spy.mockRestore();
  });

  it("initialise les profils par défaut et persiste le profil courant", async () => {
    renderProvider();
    expect(screen.getByTestId("current")).toHaveTextContent("Romain");
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
    await waitReady();
    expect(localStorage.getItem("mage_users")).toBe(
      JSON.stringify(["Romain", "Sophie"]),
    );
    expect(localStorage.getItem("mage_current_user")).toBe("Romain");
    expect(apiMocks.getSession).toHaveBeenCalled();
    expect(apiMocks.getAuthStatus).toHaveBeenCalledWith("Romain");
  });

  it("charge les profils et le profil courant depuis localStorage (max 2)", async () => {
    localStorage.setItem(
      "mage_users",
      JSON.stringify(["Alice", "Bob", "Charlie"]),
    );
    localStorage.setItem("mage_current_user", "Bob");
    renderProvider();
    expect(screen.getByTestId("current")).toHaveTextContent("Bob");
    expect(screen.getByTestId("users")).toHaveTextContent("Alice,Bob");
    await waitReady();
  });

  it("retombe sur les profils par défaut si le stockage est corrompu", async () => {
    localStorage.setItem("mage_users", "{pas du json");
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderProvider();
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
    await waitReady();
  });

  it("considère la session serveur comme seule source de vérité", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("locked")).toHaveTextContent("false");
    expect(screen.getByTestId("unlocked")).toHaveTextContent("true");
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBe("Romain");
    expect(apiMocks.getAuthStatus).not.toHaveBeenCalled();
  });

  it("verrouille et demande le mot de passe si le profil a déjà un mot de passe", async () => {
    apiMocks.getAuthStatus.mockResolvedValue({
      hasPassword: true,
      setup: { enabled: true, tokenRequired: true },
    });
    sessionStorage.setItem("mage_auth_unlocked_user", "Romain");
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(screen.getByTestId("unlocked")).toHaveTextContent("false");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(screen.getByTestId("target")).toHaveTextContent("Romain");
    expect(screen.getByTestId("setup")).toHaveTextContent("on:token");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBeNull();
    expect(apiMocks.getAuthStatus).toHaveBeenCalledWith("Romain");
  });

  it("ouvre le mode setup si le profil n'a pas encore de mot de passe", async () => {
    apiMocks.getAuthStatus.mockResolvedValue({
      hasPassword: false,
      setup: { enabled: false, tokenRequired: false },
    });
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("mode")).toHaveTextContent("setup");
    expect(screen.getByTestId("setup")).toHaveTextContent("off:sans-token");
  });

  it("verrouille par sécurité si la vérification d'authentification échoue", async () => {
    apiMocks.getSession.mockRejectedValue(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(warn).toHaveBeenCalled();
  });

  it("redirige une page Settings vers le profil actif", async () => {
    renderProvider("/settings/Sophie");
    await waitReady();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(
        "/settings/Romain",
      ),
    );
  });

  it("ne redirige pas une page Settings si elle appartient au profil actif", async () => {
    renderProvider("/settings/Sophie");
    await waitReady();
    fireEvent.click(screen.getByText("set-sophie"));
    await waitFor(() =>
      expect(screen.getByTestId("current")).toHaveTextContent("Sophie"),
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/settings/Sophie");
    expect(localStorage.getItem("mage_current_user")).toBe("Sophie");
  });

  it("ajoute des profils uniquement si la liste n'est pas pleine et sans doublon", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain"]));
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("add-empty"));
    fireEvent.click(screen.getByText("add-alice"));
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Alice");

    fireEvent.click(screen.getByText("add-bob"));
    fireEvent.click(screen.getByText("add-dup"));
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Alice");
    expect(localStorage.getItem("mage_users")).toBe(
      JSON.stringify(["Romain", "Alice"]),
    );
  });

  it("nettoie le nom saisi avant d'ajouter un profil", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain"]));
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("add-bob"));
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Bob");
  });

  it("refuse la suppression d'un profil qui n'est pas le profil actif", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain", "Sophie"]));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("delete-sophie"));
    await waitFor(() =>
      expect(storageMocks.deleteUserData).not.toHaveBeenCalled(),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("authentifiez-vous"),
    );
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
  });

  it("supprime le profil actif, ses données, puis bascule sur le profil restant", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain", "Sophie"]));
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("delete-romain"));
    await waitFor(() =>
      expect(screen.getByTestId("current")).toHaveTextContent("Sophie"),
    );
    expect(storageMocks.deleteUserData).toHaveBeenCalledWith("Romain");
    expect(screen.getByTestId("users")).toHaveTextContent("Sophie");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBeNull();
  });

  it("conserve le profil si la suppression côté serveur échoue", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain", "Sophie"]));
    storageMocks.deleteUserData.mockRejectedValueOnce(new Error("boom"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("delete-romain"));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
    expect(screen.getByTestId("current")).toHaveTextContent("Romain");
  });

  it("refuse de supprimer le dernier profil disponible", async () => {
    localStorage.setItem("mage_users", JSON.stringify(["Romain"]));
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("delete-romain"));
    await waitFor(() => expect(storageMocks.deleteUserData).not.toHaveBeenCalled());
    expect(screen.getByTestId("users")).toHaveTextContent("Romain");
  });

  it("déverrouille un profil et met à jour la session", async () => {
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("unlock-romain"));
    expect(screen.getByTestId("locked")).toHaveTextContent("false");
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBe("Romain");
    expect(apiMocks.getAuthStatus).toHaveBeenCalled();
  });

  it("verrouille le profil courant et révoque la session serveur", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("lock-user"));
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(apiMocks.logoutSession).toHaveBeenCalled();
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBeNull();
  });

  it("verrouille tous les profils et révoque la session", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("lock-all"));
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(apiMocks.logoutSession).toHaveBeenCalled();
  });

  it("gère la bascule vers un autre profil avec vérification de son état", async () => {
    renderProvider();
    await waitReady();
    apiMocks.getAuthStatus.mockResolvedValue({
      hasPassword: false,
      setup: { enabled: true, tokenRequired: true },
    });

    fireEvent.click(screen.getByText("switch-sophie"));
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Sophie"),
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("setup");
    expect(screen.getByTestId("setup")).toHaveTextContent("on:token");
    expect(apiMocks.getAuthStatus).toHaveBeenLastCalledWith("Sophie");
  });

  it("passe en mode unlock si la vérification de l'autre profil échoue", async () => {
    renderProvider();
    await waitReady();
    apiMocks.getAuthStatus.mockRejectedValueOnce(new Error("offline"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    fireEvent.click(screen.getByText("switch-sophie"));
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Sophie"),
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(warn).toHaveBeenCalled();
  });

  it("reclique sur le profil courant verrouillé : revérifie l'authentification", async () => {
    renderProvider();
    await waitReady();
    apiMocks.getSession.mockClear();
    fireEvent.click(screen.getByText("switch-romain"));
    await waitFor(() => expect(apiMocks.getSession).toHaveBeenCalled());
  });

  it("annule la bascule vers un autre profil et revient au profil actif", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("open-sophie"));
    expect(screen.getByTestId("target")).toHaveTextContent("Sophie");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");

    fireEvent.click(screen.getByText("cancel-modal"));
    expect(screen.getByTestId("target")).toHaveTextContent("Romain");
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
  });

  it("conserve la modale courante si cancelAuthModal cible le profil actif", async () => {
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("open-romain-setup"));
    expect(screen.getByTestId("mode")).toHaveTextContent("setup");
    fireEvent.click(screen.getByText("cancel-modal"));
    expect(screen.getByTestId("target")).toHaveTextContent("Romain");
    expect(screen.getByTestId("mode")).toHaveTextContent("setup");
  });

  it("annule la bascule si on reclique sur le profil actif pendant la modale", async () => {
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("open-sophie"));
    fireEvent.click(screen.getByText("switch-romain"));
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Romain"),
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
  });

  it("applique le thème du profil et réagit aux mises à jour le concernant", async () => {
    renderProvider();
    await waitReady();
    expect(themeMocks.getUserAccentColor).toHaveBeenCalledWith("Romain");
    expect(themeMocks.applyUserTheme).toHaveBeenCalledWith("#3b82f6");

    themeMocks.applyUserTheme.mockClear();
    fireEvent(
      window,
      new CustomEvent("userSettingsUpdated", {
        detail: { username: "Sophie" },
      }),
    );
    expect(themeMocks.applyUserTheme).not.toHaveBeenCalled();

    themeMocks.getUserAccentColor.mockReturnValue("#ec4899");
    fireEvent(
      window,
      new CustomEvent("userSettingsUpdated", {
        detail: { username: "Romain" },
      }),
    );
    expect(themeMocks.getUserAccentColor).toHaveBeenCalledWith("Romain");
    expect(themeMocks.applyUserTheme).toHaveBeenCalledWith("#ec4899");
  });

  it("met à jour le thème quand le profil courant change", async () => {
    renderProvider();
    await waitReady();
    themeMocks.applyUserTheme.mockClear();
    fireEvent.click(screen.getByText("set-sophie"));
    await waitFor(() =>
      expect(themeMocks.getUserAccentColor).toHaveBeenCalledWith("Sophie"),
    );
    expect(themeMocks.applyUserTheme).toHaveBeenCalledWith("#3b82f6");
  });
});
