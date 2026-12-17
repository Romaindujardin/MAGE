import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getSetupStatus: vi.fn(),
  getAuthAccounts: vi.fn(),
  getSession: vi.fn(),
  logoutSession: vi.fn(),
  setupAdmin: vi.fn(),
}));

const storageMocks = vi.hoisted(() => ({
  deleteUserData: vi.fn(),
}));

const syncMocks = vi.hoisted(() => ({
  syncTricountWithDatabase: vi.fn(),
  syncSavingsWithDatabase: vi.fn(),
}));

const themeMocks = vi.hoisted(() => ({
  applyUserTheme: vi.fn(),
  getUserAccentColor: vi.fn(() => "#3b82f6"),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/storage", () => storageMocks);
vi.mock("../../../src/utils/theme", () => themeMocks);
vi.mock("../../../src/utils/tricountStorage", () => ({
  syncTricountWithDatabase: syncMocks.syncTricountWithDatabase,
}));
vi.mock("../../../src/utils/savingsStorage", () => ({
  syncSavingsWithDatabase: syncMocks.syncSavingsWithDatabase,
}));

import { UserProvider, useUser } from "../../../src/contexts/UserContext";

const SERVER_ACCOUNTS = [
  { username: "Romain", displayName: "Romain", role: "admin" as const },
  { username: "Sophie", displayName: "Sophie", role: "member" as const },
];

const AuthDefaults = () => {
  apiMocks.getSetupStatus.mockResolvedValue({
    needsSetup: false,
    setupCodeRequired: true,
  });
  apiMocks.getAuthAccounts.mockResolvedValue(SERVER_ACCOUNTS);
  apiMocks.getSession.mockResolvedValue({
    authenticated: false,
    username: null,
  });
  apiMocks.logoutSession.mockResolvedValue({ success: true });
  apiMocks.setupAdmin.mockResolvedValue({
    success: true,
    username: "Camille",
    displayName: "Camille Martin",
    role: "admin",
  });
  storageMocks.deleteUserData.mockResolvedValue(undefined);
  syncMocks.syncTricountWithDatabase.mockResolvedValue(undefined);
  syncMocks.syncSavingsWithDatabase.mockResolvedValue(undefined);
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
      <span data-testid="accounts">
        {u.availableAccounts
          .map((a) => `${a.username}:${a.displayName}:${a.role}`)
          .join("|")}
      </span>
      <span data-testid="display-name">{u.currentDisplayName}</span>
      <span data-testid="role">{u.currentRole || "none"}</span>
      <span data-testid="admin">{String(u.isAdmin)}</span>
      <span data-testid="locked">{String(u.isLocked)}</span>
      <span data-testid="unlocked">{String(u.isUnlocked)}</span>
      <span data-testid="target">{u.authTargetUser}</span>
      <span data-testid="mode">{u.authMode ?? "null"}</span>
      <span data-testid="setup">{String(u.setupRequired)}</span>
      <span data-testid="checking">{String(u.isCheckingAuth)}</span>
      <button
        onClick={() =>
          void u.completeSetup({
            displayName: "Camille Martin",
            username: "Camille",
            password: "Sup3r-Solide!",
            setupCode: "code-installation",
          })
        }
      >
        complete-setup
      </button>
      <button onClick={() => void u.deleteUser("Sophie", "MotDePasse-123!")}>
        delete-sophie
      </button>
      <button onClick={() => void u.deleteUser("Romain", "MotDePasse-123!")}>
        delete-romain
      </button>
      <button onClick={() => void u.deleteUser("Romain", "")}>
        delete-romain-sans-mdp
      </button>
      <button onClick={() => u.unlockUser("Romain")}>unlock-romain</button>
      <button onClick={() => u.lockUser()}>lock-user</button>
      <button onClick={() => u.lockAll()}>lock-all</button>
      <button onClick={() => void u.requestUserSwitch("Romain")}>
        switch-romain
      </button>
      <button onClick={() => void u.requestUserSwitch("Sophie")}>
        switch-sophie
      </button>
      <button onClick={() => u.openAuthModal("Sophie")}>open-sophie</button>
      <button onClick={() => u.openAuthModal("Romain")}>open-romain</button>
      <button onClick={() => u.cancelAuthModal()}>cancel-modal</button>
      <button onClick={() => u.setCurrentUser("Sophie")}>set-sophie</button>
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

  it("affiche l'initialisation et n'appelle pas la connexion tant qu'aucun compte n'existe", async () => {
    apiMocks.getSetupStatus.mockResolvedValue({
      needsSetup: true,
      setupCodeRequired: true,
    });
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("setup")).toHaveTextContent("true");
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(screen.getByTestId("unlocked")).toHaveTextContent("false");
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
    expect(screen.getByTestId("users")).toHaveTextContent("");
    expect(apiMocks.getAuthAccounts).not.toHaveBeenCalled();
    expect(apiMocks.getSession).not.toHaveBeenCalled();
  });

  it("crée le compte administrateur puis ouvre la session", async () => {
    apiMocks.getSetupStatus.mockResolvedValue({
      needsSetup: true,
      setupCodeRequired: true,
    });
    apiMocks.getAuthAccounts.mockResolvedValue([
      {
        username: "Camille",
        displayName: "Camille Martin",
        role: "admin",
      },
    ]);
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("complete-setup"));
    await waitFor(() =>
      expect(screen.getByTestId("setup")).toHaveTextContent("false"),
    );
    expect(apiMocks.setupAdmin).toHaveBeenCalledWith({
      displayName: "Camille Martin",
      username: "Camille",
      password: "Sup3r-Solide!",
      setupCode: "code-installation",
    });
    expect(screen.getByTestId("current")).toHaveTextContent("Camille");
    expect(screen.getByTestId("display-name")).toHaveTextContent(
      "Camille Martin",
    );
    expect(screen.getByTestId("role")).toHaveTextContent("admin");
    expect(screen.getByTestId("admin")).toHaveTextContent("true");
    expect(screen.getByTestId("locked")).toHaveTextContent("false");
    expect(screen.getByTestId("users")).toHaveTextContent("Camille");
    expect(localStorage.getItem("mage_users")).toBeNull();
    expect(localStorage.getItem("mage_current_user")).toBe("Camille");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBe("Camille");
  });

  it("charge la liste des comptes depuis le serveur et ignore l'ancienne liste locale", async () => {
    localStorage.setItem(
      "mage_users",
      JSON.stringify(["Alice", "Bob", "Charlie"]),
    );
    localStorage.setItem("mage_current_user", "Bob");
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
    expect(screen.getByTestId("accounts")).toHaveTextContent(
      "Romain:Romain:admin|Sophie:Sophie:member",
    );
    expect(screen.getByTestId("current")).toHaveTextContent("Romain");
    expect(screen.getByTestId("target")).toHaveTextContent("Romain");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(localStorage.getItem("mage_users")).toBeNull();
    expect(localStorage.getItem("mage_current_user")).toBe("Romain");
    expect(apiMocks.getSession).toHaveBeenCalled();
    expect(apiMocks.getAuthAccounts).toHaveBeenCalled();
  });

  it("conserve le profil courant stocké s'il existe côté serveur", async () => {
    localStorage.setItem("mage_current_user", "Sophie");
    renderProvider();
    await waitReady();
    expect(screen.getByTestId("current")).toHaveTextContent("Sophie");
    expect(screen.getByTestId("target")).toHaveTextContent("Sophie");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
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
    expect(screen.getByTestId("current")).toHaveTextContent("Romain");
    expect(screen.getByTestId("display-name")).toHaveTextContent("Romain");
    expect(screen.getByTestId("role")).toHaveTextContent("admin");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBe("Romain");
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
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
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

  it("refuse la suppression d'un profil qui n'est pas le profil actif", async () => {
    renderProvider();
    await waitReady();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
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
    apiMocks.getAuthAccounts
      .mockResolvedValueOnce(SERVER_ACCOUNTS)
      .mockResolvedValueOnce([
        { username: "Sophie", displayName: "Sophie", role: "member" },
      ]);
    renderProvider();
    await waitReady();

    fireEvent.click(screen.getByText("delete-romain"));
    await waitFor(() =>
      expect(screen.getByTestId("current")).toHaveTextContent("Sophie"),
    );
    expect(storageMocks.deleteUserData).toHaveBeenCalledWith(
      "Romain",
      "MotDePasse-123!",
    );
    expect(screen.getByTestId("users")).toHaveTextContent("Sophie");
    expect(screen.getByTestId("locked")).toHaveTextContent("true");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBeNull();
  });

  it("conserve le profil si la suppression côté serveur échoue", async () => {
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
    apiMocks.getAuthAccounts.mockResolvedValue([
      { username: "Romain", displayName: "Romain", role: "admin" },
    ]);
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("delete-romain"));
    await waitFor(() => expect(storageMocks.deleteUserData).not.toHaveBeenCalled());
    expect(screen.getByTestId("users")).toHaveTextContent("Romain");
  });

  it("refuse la suppression sans mot de passe", async () => {
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("delete-romain-sans-mdp"));
    await waitFor(() => expect(storageMocks.deleteUserData).not.toHaveBeenCalled());
    expect(screen.getByTestId("users")).toHaveTextContent("Romain,Sophie");
  });

  it("synchronise Tricount et l'épargne une fois la session déverrouillée", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();
    await waitFor(() => {
      expect(syncMocks.syncTricountWithDatabase).toHaveBeenCalledWith("Romain");
      expect(syncMocks.syncSavingsWithDatabase).toHaveBeenCalledWith("Romain");
    });
  });

  it("déverrouille un profil et met à jour la session", async () => {
    renderProvider();
    await waitReady();
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Romain"),
    );
    fireEvent.click(screen.getByText("unlock-romain"));
    expect(screen.getByTestId("locked")).toHaveTextContent("false");
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
    expect(sessionStorage.getItem("mage_auth_unlocked_user")).toBe("Romain");
    await waitFor(() => expect(apiMocks.getAuthAccounts).toHaveBeenCalledTimes(2));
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

  it("bascule vers un autre profil en demandant son mot de passe", async () => {
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("switch-sophie"));
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Sophie"),
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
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
    fireEvent.click(screen.getByText("open-romain"));
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
    fireEvent.click(screen.getByText("cancel-modal"));
    expect(screen.getByTestId("target")).toHaveTextContent("Romain");
    expect(screen.getByTestId("mode")).toHaveTextContent("unlock");
  });

  it("annule la bascule si on reclique sur le profil actif pendant la modale", async () => {
    apiMocks.getSession.mockResolvedValue({
      authenticated: true,
      username: "Romain",
    });
    renderProvider();
    await waitReady();
    fireEvent.click(screen.getByText("open-sophie"));
    fireEvent.click(screen.getByText("switch-romain"));
    await waitFor(() =>
      expect(screen.getByTestId("target")).toHaveTextContent("Romain"),
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("null");
  });

  it("applique le thème du profil et réagit aux mises à jour le concernant", async () => {
    renderProvider();
    await waitReady();
    await waitFor(() =>
      expect(themeMocks.getUserAccentColor).toHaveBeenCalledWith("Romain"),
    );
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
