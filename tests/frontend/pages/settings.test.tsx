import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DEFAULT_DASHBOARD_VISIBILITY } from "../../../src/utils/dashboardSections";

const apiMocks = vi.hoisted(() => ({
  changePassword: vi.fn(),
  deleteSecret: vi.fn(),
  getSecretsStatus: vi.fn(),
  saveSecret: vi.fn(),
  getBudgetBackups: vi.fn().mockResolvedValue([]),
  createBudgetBackup: vi.fn(),
  restoreBudgetBackup: vi.fn(),
  deleteBudgetBackup: vi.fn(),
}));
const userMocks = vi.hoisted(() => ({
  lockUser: vi.fn(),
  isUnlocked: true,
  isAdmin: false,
}));
const settingsMocks = vi.hoisted(() => ({
  getUserSettings: vi.fn(),
  saveUserSettings: vi.fn(),
}));
const binanceMocks = vi.hoisted(() => ({
  getBinanceAccountInfo: vi.fn(),
}));
const storageMocks = vi.hoisted(() => ({
  addWallet: vi.fn(),
  getStoredWallets: vi.fn(),
}));
const pwaMocks = vi.hoisted(() => ({
  snapshot: {
    installed: false,
    canPrompt: false,
    iosManual: false,
    insecureContext: false,
    dismissed: false,
    guide: "other" as string,
  },
  listeners: new Set<() => void>(),
  initPwaInstallCapture: vi.fn(),
  promptPwaInstall: vi.fn(),
  subscribePwaInstall: vi.fn(),
  getPwaInstallSnapshot: vi.fn(),
}));
const themeMocks = vi.hoisted(() => ({
  ACCENT_COLORS: [
    { id: "blue", name: "Bleu", hex: "#3b82f6" },
    { id: "green", name: "Vert", hex: "#10b981" },
  ],
  applyUserTheme: vi.fn(),
  getAccentColorDef: vi.fn((id: string) =>
    id === "green"
      ? { id: "green", name: "Vert", hex: "#10b981" }
      : { id: "blue", name: "Bleu", hex: "#3b82f6" },
  ),
}));

vi.mock("../../../src/components/SecuritySettings", () => ({
  default: () => <div data-testid="security-settings" />,
}));
vi.mock("../../../src/components/AdminAccountsSettings", () => ({
  default: () => <div data-testid="admin-accounts-settings" />,
}));
vi.mock("../../../src/components/HouseholdSettings", () => ({
  default: () => <div data-testid="household-settings" />,
}));
vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({
    currentUser: "Romain",
    isUnlocked: userMocks.isUnlocked,
    lockUser: userMocks.lockUser,
    isAdmin: userMocks.isAdmin,
  }),
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/userSettings", () => settingsMocks);
vi.mock("../../../src/utils/binanceService", () => binanceMocks);
vi.mock("../../../src/utils/storage", () => storageMocks);
vi.mock("../../../src/utils/theme", () => themeMocks);
vi.mock("../../../src/utils/pwaInstall", () => ({
  initPwaInstallCapture: pwaMocks.initPwaInstallCapture,
  promptPwaInstall: pwaMocks.promptPwaInstall,
  subscribePwaInstall: pwaMocks.subscribePwaInstall,
  getPwaInstallSnapshot: pwaMocks.getPwaInstallSnapshot,
}));

import Settings from "../../../src/pages/Settings";

const baseSettings = {
  customApiEndpoint: "https://api.exemple.fr",
  accountSections: [{ id: "bank", label: "Compte bancaire", kind: "bank" }],
  csvColumnMappings: {},
  boursoAccountMappings: [],
  theme: "auto",
  currency: "EUR",
  language: "fr",
  accentColor: "blue",
  dashboardSections: { ...DEFAULT_DASHBOARD_VISIBILITY },
};

const renderSettings = (entry = "/settings/Romain") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/settings/:username" element={<Settings />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/patrimoine" element={<div>Page patrimoine</div>} />
      </Routes>
    </MemoryRouter>,
  );

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { writeText },
});

beforeEach(() => {
  vi.clearAllMocks();
  userMocks.isUnlocked = true;
  userMocks.isAdmin = false;
  settingsMocks.getUserSettings.mockReturnValue({ ...baseSettings });
  settingsMocks.saveUserSettings.mockReturnValue(undefined);
  apiMocks.getSecretsStatus.mockResolvedValue({
    secrets: {
      binanceApiKey: { configured: false },
      binanceSecretKey: { configured: false },
      geminiApiKey: { configured: true, label: "Gemini" },
    },
    keys: {},
  });
  apiMocks.saveSecret.mockResolvedValue({
    success: true,
    key: "geminiApiKey",
    configured: true,
  });
  apiMocks.deleteSecret.mockResolvedValue({
    success: true,
    key: "geminiApiKey",
    deleted: true,
  });
  apiMocks.changePassword.mockResolvedValue({
    success: true,
    message: "ok",
  });
  binanceMocks.getBinanceAccountInfo.mockResolvedValue([
    { symbol: "BTC", value: 1000 },
    { symbol: "ETH", value: 500 },
  ]);
  storageMocks.getStoredWallets.mockResolvedValue([]);
  storageMocks.addWallet.mockResolvedValue(undefined);
  pwaMocks.snapshot = {
    installed: false,
    canPrompt: false,
    iosManual: false,
    insecureContext: false,
    dismissed: false,
    guide: "other",
  };
  pwaMocks.listeners.clear();
  pwaMocks.initPwaInstallCapture.mockReturnValue(() => {});
  pwaMocks.getPwaInstallSnapshot.mockImplementation(() => ({
    ...pwaMocks.snapshot,
  }));
  pwaMocks.subscribePwaInstall.mockImplementation((listener: () => void) => {
    pwaMocks.listeners.add(listener);
    return () => {
      pwaMocks.listeners.delete(listener);
    };
  });
  pwaMocks.promptPwaInstall.mockResolvedValue("accepted");
});

describe("page Settings", () => {
  it("affiche un message si aucun utilisateur n'est fourni", () => {
    renderSettings("/settings");
    expect(screen.getByText("Utilisateur non trouvé")).toBeInTheDocument();
    expect(settingsMocks.getUserSettings).not.toHaveBeenCalled();
  });

  it("charge les paramètres, le thème et les états de secrets du profil", async () => {
    renderSettings();
    expect(
      screen.getByRole("heading", { name: "Paramètres de Romain" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(settingsMocks.getUserSettings).toHaveBeenCalledWith("Romain"),
    );
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    expect(
      screen.getByDisplayValue("https://api.exemple.fr"),
    ).toBeInTheDocument();
    expect(screen.getByTitle("Bleu")).toBeInTheDocument();
    expect(screen.getByTitle("Vert")).toBeInTheDocument();
    expect(screen.getByText("Configurée")).toBeInTheDocument();
    expect(screen.getAllByText("Non configurée").length).toBeGreaterThan(0);
    expect(screen.getByTestId("security-settings")).toBeInTheDocument();
  });

  it("affiche l'administration des comptes uniquement pour un administrateur", async () => {
    userMocks.isAdmin = true;
    renderSettings();
    expect(screen.getByTestId("admin-accounts-settings")).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("masque l'administration des comptes pour un membre", async () => {
    renderSettings();
    expect(screen.queryByTestId("admin-accounts-settings")).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("affiche la section Foyer sur les paramètres du profil courant", async () => {
    renderSettings();
    expect(screen.getByTestId("household-settings")).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("masque la section Foyer sur les paramètres d'un autre profil", async () => {
    renderSettings("/settings/Sophie");
    expect(screen.queryByTestId("household-settings")).toBeNull();
    expect(
      screen.queryByRole("heading", {
        name: "Personnalisation de la page d'accueil",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(settingsMocks.getUserSettings).toHaveBeenCalledWith("Sophie"),
    );
  });

  it("affiche l'état PWA courant et déclenche l'invitation", async () => {
    pwaMocks.snapshot = {
      installed: false,
      canPrompt: true,
      iosManual: false,
      insecureContext: false,
      dismissed: false,
      guide: "other",
    };
    renderSettings();
    expect(
      screen.getByRole("heading", { name: "Installer l'application" }),
    ).toBeInTheDocument();
    expect(pwaMocks.subscribePwaInstall).toHaveBeenCalled();
    expect(pwaMocks.initPwaInstallCapture).not.toHaveBeenCalled();

    pwaMocks.promptPwaInstall.mockImplementationOnce(async () => {
      pwaMocks.snapshot = {
        installed: true,
        canPrompt: false,
        iosManual: false,
        insecureContext: false,
        dismissed: false,
        guide: "other",
      };
      for (const listener of pwaMocks.listeners) listener();
      return "accepted";
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Installer l'application" }),
    );
    await waitFor(() =>
      expect(pwaMocks.promptPwaInstall).toHaveBeenCalledTimes(1),
    );
    expect(
      await screen.findByText("Application installée"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("affiche l'état Application installée en mode standalone", async () => {
    pwaMocks.snapshot = {
      installed: true,
      canPrompt: false,
      iosManual: false,
      insecureContext: false,
      dismissed: false,
      guide: "other",
    };
    renderSettings();
    expect(screen.getByText("Application installée")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("affiche l'instruction iOS quand l'invitation PWA est absente", async () => {
    pwaMocks.snapshot = {
      installed: false,
      canPrompt: false,
      iosManual: true,
      insecureContext: false,
      dismissed: false,
      guide: "ios",
    };
    renderSettings();
    expect(
      screen.getByText(/Partager → Sur l'écran d'accueil/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("affiche une instruction courte sans invitation PWA", async () => {
    renderSettings();
    expect(
      screen.getByRole("heading", { name: "Installer l'application" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/ne propose pas l'installation directe/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Ouvrez le menu du navigateur/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("signale l'absence de contexte sécurisé et renvoie à la CA interne", async () => {
    pwaMocks.snapshot = {
      installed: false,
      canPrompt: false,
      iosManual: false,
      insecureContext: true,
      dismissed: false,
      guide: "other",
    };
    renderSettings();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/HTTPS/);
    expect(alert).toHaveTextContent(/mage-root-ca\.crt/);
    expect(alert).toHaveTextContent(/docs\/deployment\.md/);
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("affiche le guide manuel du navigateur après un refus", async () => {
    pwaMocks.snapshot = {
      installed: false,
      canPrompt: false,
      iosManual: false,
      insecureContext: false,
      dismissed: true,
      guide: "android",
    };
    renderSettings();
    expect(screen.getByText(/Installation annulée/)).toBeInTheDocument();
    expect(
      screen.getByText(/Sur Android \(Chrome\)/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Installer l'application" }),
    ).toBeNull();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
  });

  it("personnalise les blocs de la page d'accueil et enregistre les choix", async () => {
    renderSettings();
    await waitFor(() =>
      expect(settingsMocks.getUserSettings).toHaveBeenCalledWith("Romain"),
    );
    expect(
      screen.getByRole("heading", {
        name: "Personnalisation de la page d'accueil",
      }),
    ).toBeInTheDocument();

    const clockToggle = screen.getByRole("checkbox", {
      name: /Horloge des bourses/,
    });
    expect(clockToggle).toBeChecked();
    fireEvent.click(clockToggle);
    expect(clockToggle).not.toBeChecked();
    expect(
      screen.getByText("16 bloc(s) affiché(s) sur 17"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sauvegarder/ }));
    await waitFor(() =>
      expect(settingsMocks.saveUserSettings).toHaveBeenCalledWith(
        "Romain",
        expect.objectContaining({
          dashboardSections: expect.objectContaining({
            marketClock: false,
            netWorth: true,
          }),
        }),
      ),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Tout afficher" }),
    );
    expect(
      screen.getByRole("checkbox", { name: /Horloge des bourses/ }),
    ).toBeChecked();
    expect(
      screen.getByText("17 bloc(s) affiché(s) sur 17"),
    ).toBeInTheDocument();
  });

  it("ne charge pas les secrets quand la session est verrouillée", async () => {
    userMocks.isUnlocked = false;
    renderSettings();
    await waitFor(() =>
      expect(settingsMocks.getUserSettings).toHaveBeenCalled(),
    );
    expect(apiMocks.getSecretsStatus).not.toHaveBeenCalled();
  });

  it("enregistre les paramètres et les nouvelles clés secrètes", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );

    fireEvent.change(screen.getByPlaceholderText("https://api.example.com"), {
      target: { value: "https://nouveau.exemple.fr" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("Clé configurée — laisser vide pour conserver"),
      { target: { value: "  gemini-secret  " } },
    );

    fireEvent.click(screen.getByRole("button", { name: /Sauvegarder/ }));

    await waitFor(() =>
      expect(apiMocks.saveSecret).toHaveBeenCalledWith(
        "geminiApiKey",
        "gemini-secret",
      ),
    );
    expect(settingsMocks.saveUserSettings).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({ customApiEndpoint: "https://nouveau.exemple.fr" }),
    );
    expect(
      await screen.findByText("Paramètres sauvegardés avec succès !"),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/1 clé\(s\) enregistrée\(s\) dans le coffre chiffré\./),
    ).toBeInTheDocument();
    expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(2);
  });

  it("affiche un message si la sauvegarde des paramètres échoue", async () => {
    settingsMocks.saveUserSettings.mockImplementationOnce(() => {
      throw new Error("stockage saturé");
    });
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: /Sauvegarder/ }));
    expect(await screen.findByText("stockage saturé")).toBeInTheDocument();
  });

  it("bascule la visibilité de la clé et supprime une clé configurée", async () => {
    renderSettings();
    await screen.findByText("Configurée");

    const geminiStatus = screen
      .getAllByText("Configurée")[0]
      .closest("div")?.parentElement;
    const toggleButton = geminiStatus?.querySelector(
      'button[title="Afficher"]',
    ) as HTMLButtonElement;
    expect(toggleButton).toBeTruthy();
    fireEvent.click(toggleButton);
    expect(
      screen.getByTitle("Masquer"),
    ).toBeInTheDocument();

    const deleteButton = screen.getByTitle("Supprimer la clé");
    fireEvent.click(deleteButton);
    await waitFor(() =>
      expect(apiMocks.deleteSecret).toHaveBeenCalledWith("geminiApiKey"),
    );
    expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(2);
  });

  it("applique et persiste la couleur d'accent choisie", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );

    fireEvent.click(screen.getByTitle("Vert"));
    expect(themeMocks.applyUserTheme).toHaveBeenCalledWith("green");
    expect(settingsMocks.saveUserSettings).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({ accentColor: "green" }),
    );
    expect(screen.getByTitle("Vert")).toHaveClass("ring-2");
  });

  it("valide la correspondance des mots de passe avant l'envoi", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );

    const passwordInputs = screen.getAllByPlaceholderText("••••••••");
    fireEvent.change(passwordInputs[0], { target: { value: "ancien-mdp" } });
    fireEvent.change(passwordInputs[1], { target: { value: "Nouveau-Mdp-123!" } });
    fireEvent.change(passwordInputs[2], {
      target: { value: "Autre-Mdp-123!" },
    });

    expect(
      screen.getByText("Les mots de passe ne correspondent pas."),
    ).toBeInTheDocument();
    const submit = screen.getByRole("button", {
      name: "Changer le mot de passe",
    });
    expect(submit).toBeDisabled();

    fireEvent.change(passwordInputs[2], {
      target: { value: "Nouveau-Mdp-123!" },
    });
    expect(submit).toBeEnabled();
    expect(screen.getByText("Très sécurisé")).toBeInTheDocument();
  });

  it("change le mot de passe avec succès et vide les champs", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );

    const passwordInputs = screen.getAllByPlaceholderText("••••••••");
    fireEvent.change(passwordInputs[0], { target: { value: "ancien-mdp" } });
    fireEvent.change(passwordInputs[1], { target: { value: "Nouveau-Mdp-123!" } });
    fireEvent.change(passwordInputs[2], {
      target: { value: "Nouveau-Mdp-123!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Changer le mot de passe" }),
    );

    await waitFor(() =>
      expect(apiMocks.changePassword).toHaveBeenCalledWith(
        "Romain",
        "ancien-mdp",
        "Nouveau-Mdp-123!",
      ),
    );
    expect(
      await screen.findByText("Mot de passe modifié avec succès !"),
    ).toBeInTheDocument();
    expect(passwordInputs[0]).toHaveValue("");
    expect(passwordInputs[1]).toHaveValue("");
    expect(passwordInputs[2]).toHaveValue("");
  });

  it("affiche une erreur explicite si le mot de passe actuel est incorrect", async () => {
    apiMocks.changePassword.mockRejectedValueOnce({
      status: 401,
      message: "unauthorized",
    });
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );

    const passwordInputs = screen.getAllByPlaceholderText("••••••••");
    fireEvent.change(passwordInputs[0], { target: { value: "mauvais" } });
    fireEvent.change(passwordInputs[1], { target: { value: "Nouveau-Mdp-123!" } });
    fireEvent.change(passwordInputs[2], {
      target: { value: "Nouveau-Mdp-123!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Changer le mot de passe" }),
    );

    expect(
      await screen.findByText("Le mot de passe actuel est incorrect."),
    ).toBeInTheDocument();
    expect(passwordInputs[0]).toHaveValue("mauvais");
  });

  it("affiche le message d'erreur serveur lors d'un échec non lié au mot de passe", async () => {
    apiMocks.changePassword.mockRejectedValueOnce(
      new Error("Service indisponible"),
    );
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    const passwordInputs = screen.getAllByPlaceholderText("••••••••");
    fireEvent.change(passwordInputs[0], { target: { value: "ancien" } });
    fireEvent.change(passwordInputs[1], { target: { value: "Nouveau-Mdp-123!" } });
    fireEvent.change(passwordInputs[2], {
      target: { value: "Nouveau-Mdp-123!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Changer le mot de passe" }),
    );
    expect(
      await screen.findByText("Service indisponible"),
    ).toBeInTheDocument();
  });

  it("affiche la force du mot de passe et permet de basculer sa visibilité", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    const passwordInputs = screen.getAllByPlaceholderText("••••••••");
    fireEvent.change(passwordInputs[0], { target: { value: "abc" } });
    fireEvent.change(passwordInputs[1], { target: { value: "court" } });
    expect(screen.getByText("Trop court (min. 8 car.)")).toBeInTheDocument();

    const form = passwordInputs[0].closest("form")!;
    const eyeButtons = form.querySelectorAll(
      'button[type="button"]',
    ) as NodeListOf<HTMLButtonElement>;
    fireEvent.click(eyeButtons[0]);
    expect(passwordInputs[0]).toHaveAttribute("type", "text");
    fireEvent.click(eyeButtons[0]);
    expect(passwordInputs[0]).toHaveAttribute("type", "password");
  });

  it("verrouille la session depuis le bouton Verrouiller", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: /Verrouiller/ }));
    expect(userMocks.lockUser).toHaveBeenCalledWith("Romain");
  });

  it("copie l'endpoint personnalisé dans le presse-papiers", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByTitle("Copier"));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://api.exemple.fr"),
    );
  });

  it("gère la connexion Binance sans clés fournies", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Connecter le compte Binance/ }),
    );
    expect(
      await screen.findByText(
        /Saisissez la clé API et le secret Binance, ou enregistrez-les d'abord\./,
      ),
    ).toBeInTheDocument();
    expect(binanceMocks.getBinanceAccountInfo).not.toHaveBeenCalled();
  });

  it("exige la clé API et le secret Binance ensemble", async () => {
    apiMocks.getSecretsStatus.mockResolvedValue({
      secrets: {
        binanceApiKey: { configured: true },
        binanceSecretKey: { configured: true },
        geminiApiKey: { configured: true },
      },
      keys: {},
    });
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.change(
      screen.getAllByPlaceholderText(
        "Clé configurée — laisser vide pour conserver",
      )[0],
      { target: { value: "api-key" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Connecter le compte Binance/ }),
    );
    expect(
      await screen.findByText(
        "La clé API et le secret Binance doivent être fournis ensemble.",
      ),
    ).toBeInTheDocument();
  });

  it("connecte Binance, enregistre les clés et ajoute le wallet", async () => {
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.change(screen.getByPlaceholderText("Votre clé API Binance"), {
      target: { value: "api-key" },
    });
    fireEvent.change(screen.getByPlaceholderText("Votre clé secrète Binance"), {
      target: { value: "api-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Connecter le compte Binance/ }),
    );

    expect(
      await screen.findByText(/Compte Binance connecté avec succès ! 2 assets trouvés/),
    ).toBeInTheDocument();
    expect(apiMocks.saveSecret).toHaveBeenCalledWith("binanceApiKey", "api-key");
    expect(apiMocks.saveSecret).toHaveBeenCalledWith(
      "binanceSecretKey",
      "api-secret",
    );
    expect(storageMocks.addWallet).toHaveBeenCalledWith(
      expect.objectContaining({
        walletType: "binance",
        totalValue: 1500,
        assets: [{ symbol: "BTC", value: 1000 }, { symbol: "ETH", value: 500 }],
      }),
      "Romain",
    );
  });

  it("refuse une deuxième connexion Binance si un wallet existe déjà", async () => {
    storageMocks.getStoredWallets.mockResolvedValueOnce([
      { id: "w1", walletType: "binance" },
    ]);
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.change(screen.getByPlaceholderText("Votre clé API Binance"), {
      target: { value: "api-key" },
    });
    fireEvent.change(screen.getByPlaceholderText("Votre clé secrète Binance"), {
      target: { value: "api-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Connecter le compte Binance/ }),
    );
    expect(
      await screen.findByText(/Un compte Binance est déjà connecté/),
    ).toBeInTheDocument();
    expect(binanceMocks.getBinanceAccountInfo).not.toHaveBeenCalled();
  });

  it("affiche l'erreur renvoyée par le test de connexion Binance", async () => {
    binanceMocks.getBinanceAccountInfo.mockRejectedValueOnce(
      new Error("Clés Binance invalides"),
    );
    renderSettings();
    await waitFor(() =>
      expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(1),
    );
    fireEvent.change(screen.getByPlaceholderText("Votre clé API Binance"), {
      target: { value: "api-key" },
    });
    fireEvent.change(screen.getByPlaceholderText("Votre clé secrète Binance"), {
      target: { value: "api-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Connecter le compte Binance/ }),
    );
    expect(
      await screen.findByText("Clés Binance invalides"),
    ).toBeInTheDocument();
    expect(storageMocks.addWallet).not.toHaveBeenCalled();
  });
});
