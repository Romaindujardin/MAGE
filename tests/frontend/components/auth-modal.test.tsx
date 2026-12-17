import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthModal from "../../../src/components/AuthModal";

const { useUserMock, apiMocks } = vi.hoisted(() => ({
  useUserMock: vi.fn(),
  apiMocks: {
    getOidcStatus: vi.fn(),
    verifyPassword: vi.fn(),
    setupPassword: vi.fn(),
    verifyMfa: vi.fn(),
  },
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/apiBase", () => ({ API_BASE: "/api/mage" }));

const makeUser = (overrides: Record<string, unknown> = {}) => ({
  currentUser: "Romain",
  availableUsers: ["Romain", "Sophie"],
  isLocked: true,
  authTargetUser: null,
  authMode: null,
  authSetup: { enabled: true, tokenRequired: false },
  unlockUser: vi.fn(),
  cancelAuthModal: vi.fn(),
  requestUserSwitch: vi.fn(),
  ...overrides,
});

const renderModal = (overrides: Record<string, unknown> = {}) => {
  const user = makeUser(overrides);
  useUserMock.mockReturnValue(user);
  const result = render(<AuthModal />);
  return { ...result, user };
};

describe("AuthModal", () => {
  beforeEach(() => {
    useUserMock.mockReset();
    useUserMock.mockReturnValue(makeUser({ isLocked: false, authMode: null }));
    Object.values(apiMocks).forEach((mock) => mock.mockReset());
    // Par défaut, la requête OIDC reste en attente : les tests qui ne portent
    // pas sur OIDC ne subissent pas de mise à jour asynchrone hors act().
    apiMocks.getOidcStatus.mockReturnValue(new Promise(() => {}));
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState({}, "", "/");
  });

  it("ne rend rien quand la modale est fermée", () => {
    const { container } = renderModal({ isLocked: false, authMode: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("affiche le verrouillage, le champ mot de passe et charge le statut OIDC", async () => {
    renderModal();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Profil Verrouillé" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Saisissez votre mot de passe pour accéder à Romain"),
    ).toBeInTheDocument();
    expect(screen.getByText("Mot de passe", { selector: "label" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("••••••••")).toHaveAttribute(
      "type",
      "password",
    );
    expect(screen.getByRole("button", { name: "Déverrouiller" })).toBeDisabled();
    await waitFor(() => expect(apiMocks.getOidcStatus).toHaveBeenCalled());
  });

  it("affiche ou masque le mot de passe et active la soumission", () => {
    renderModal();
    const input = screen.getByPlaceholderText("••••••••");
    fireEvent.change(input, { target: { value: "secret" } });
    const submit = screen.getByRole("button", { name: "Déverrouiller" });
    expect(submit).toBeEnabled();

    const toggle = input.parentElement!.querySelector(
      "button",
    ) as HTMLButtonElement;
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(toggle);
    expect(input).toHaveAttribute("type", "password");
  });

  it("vérifie le mot de passe, transmet Remember Me et déverrouille", async () => {
    apiMocks.verifyPassword.mockResolvedValue({ ok: true });
    const { user } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "motdepasse" },
    });
    fireEvent.click(screen.getByLabelText(/Se souvenir de moi/));
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));

    await waitFor(() => expect(user.unlockUser).toHaveBeenCalledWith("Romain"));
    expect(apiMocks.verifyPassword).toHaveBeenCalledWith(
      "Romain",
      "motdepasse",
      true,
    );
  });

  it("affiche un message clair pour un mot de passe incorrect", async () => {
    apiMocks.verifyPassword.mockRejectedValue({ status: 401, message: "bad" });
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "mauvais" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    expect(
      await screen.findByText("Mot de passe incorrect. Veuillez réessayer."),
    ).toBeInTheDocument();
  });

  it("affiche l'erreur générique renvoyée par le serveur", async () => {
    apiMocks.verifyPassword.mockRejectedValue(new Error("Serveur indisponible"));
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "motdepasse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    expect(
      await screen.findByText("Serveur indisponible"),
    ).toBeInTheDocument();
  });

  it("enchaîne sur la saisie du code TOTP quand le second facteur est requis", async () => {
    apiMocks.verifyPassword.mockResolvedValue({
      mfaRequired: true,
      challenge: "challenge-1",
    });
    apiMocks.verifyMfa.mockResolvedValue({ ok: true });
    const { user } = renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "motdepasse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));

    expect(
      await screen.findByText("Code de vérification"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Saisissez le code à 6 chiffres/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Se souvenir de moi/),
    ).toBeNull();
    const codeInput = screen.getByPlaceholderText("123456 ou code de secours");
    const submit = screen.getByRole("button", { name: "Valider le code" });
    expect(submit).toBeDisabled();

    fireEvent.change(codeInput, { target: { value: "12345" } });
    expect(submit).toBeDisabled();
    fireEvent.change(codeInput, { target: { value: " 123456 " } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(user.unlockUser).toHaveBeenCalledWith("Romain"));
    expect(apiMocks.verifyMfa).toHaveBeenCalledWith(
      "challenge-1",
      "123456",
      false,
    );
  });

  it("signale un code TOTP invalide et permet de revenir au mot de passe", async () => {
    apiMocks.verifyPassword.mockResolvedValue({
      mfaRequired: true,
      challenge: "challenge-1",
    });
    apiMocks.verifyMfa.mockRejectedValue({ status: 401 });
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "motdepasse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    const codeInput = await screen.findByPlaceholderText(
      "123456 ou code de secours",
    );
    fireEvent.change(codeInput, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Valider le code" }));

    expect(
      await screen.findByText("Code de vérification invalide. Veuillez réessayer."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Revenir au mot de passe" }));
    expect(screen.getByPlaceholderText("••••••••")).toBeInTheDocument();
    expect(screen.queryByText("Code de vérification")).toBeNull();
  });

  it("affiche l'état de chargement pendant la vérification", async () => {
    let resolveVerify: (value: unknown) => void = () => {};
    apiMocks.verifyPassword.mockReturnValue(
      new Promise((resolve) => {
        resolveVerify = resolve;
      }),
    );
    renderModal();
    fireEvent.change(screen.getByPlaceholderText("••••••••"), {
      target: { value: "motdepasse" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));

    const busy = screen.getByRole("button", { name: "Vérification..." });
    expect(busy).toBeDisabled();
    resolveVerify({ ok: true });
    await waitFor(() =>
      expect(screen.queryByText("Vérification...")).toBeNull(),
    );
  });

  it("crée un mot de passe en mode setup avec confirmation et code d'initialisation", async () => {
    apiMocks.setupPassword.mockResolvedValue({ ok: true });
    const { user } = renderModal({
      isLocked: false,
      authMode: "setup",
      authSetup: { enabled: true, tokenRequired: true },
    });
    expect(
      screen.getByRole("heading", { name: "Sécuriser votre profil" }),
    ).toBeInTheDocument();
    const submit = screen.getByRole("button", {
      name: "Définir mon mot de passe",
    });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("Fourni par l'administrateur"), {
      target: { value: "  token-setup  " },
    });
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[0], {
      target: { value: "Sup3r-Solide!" },
    });
    expect(screen.getByText("Force du mot de passe :")).toBeInTheDocument();
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[1], {
      target: { value: "Autre-chose" },
    });
    expect(
      screen.getByText("Les mots de passe ne correspondent pas."),
    ).toBeInTheDocument();
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[1], {
      target: { value: "Sup3r-Solide!" },
    });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    await waitFor(() => expect(user.unlockUser).toHaveBeenCalledWith("Romain"));
    expect(apiMocks.setupPassword).toHaveBeenCalledWith(
      "Romain",
      "Sup3r-Solide!",
      "token-setup",
      false,
    );
  });

  it("refuse un mot de passe trop court en mode setup", () => {
    renderModal({
      isLocked: false,
      authMode: "setup",
      authSetup: { enabled: true, tokenRequired: false },
    });
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[0], {
      target: { value: "court" },
    });
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[1], {
      target: { value: "court" },
    });
    const submit = screen.getByRole("button", {
      name: "Définir mon mot de passe",
    });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(apiMocks.setupPassword).not.toHaveBeenCalled();
    expect(submit).toBeDisabled();
  });

  it("désactive la création de profil si la fonctionnalité est coupée", () => {
    renderModal({
      isLocked: false,
      authMode: "setup",
      authSetup: { enabled: false, tokenRequired: false },
    });
    expect(
      screen.getByText(/la création de profil nécessite un code d'initialisation/),
    ).toBeInTheDocument();
    expect(screen.getAllByPlaceholderText("••••••••")[0]).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Définir mon mot de passe" }),
    ).toBeDisabled();
  });

  it("affiche l'erreur de création de mot de passe", async () => {
    apiMocks.setupPassword.mockRejectedValue(new Error("Code invalide"));
    renderModal({
      isLocked: false,
      authMode: "setup",
      authSetup: { enabled: true, tokenRequired: false },
    });
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[0], {
      target: { value: "Sup3r-Solide!" },
    });
    fireEvent.change(screen.getAllByPlaceholderText("••••••••")[1], {
      target: { value: "Sup3r-Solide!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Définir mon mot de passe" }),
    );
    expect(await screen.findByText("Code invalide")).toBeInTheDocument();
  });

  it("permet d'annuler un changement de profil et de basculer vers un autre", () => {
    const { user } = renderModal({
      isLocked: false,
      authMode: "login",
      authTargetUser: "Sophie",
    });
    expect(
      screen.getByRole("heading", { name: "Accès au profil de Sophie" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Déverrouiller et accéder à Sophie",
      }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Annuler et rester sur Romain" }),
    );
    expect(user.cancelAuthModal).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Accéder à Romain" }));
    expect(user.requestUserSwitch).toHaveBeenCalledWith("Romain");
  });

  it("propose les autres profils depuis le verrouillage courant", () => {
    const { user } = renderModal();
    expect(screen.getByText("Ce n'est pas vous ?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Accéder à Sophie" }));
    expect(user.requestUserSwitch).toHaveBeenCalledWith("Sophie");
    expect(
      screen.queryByRole("button", { name: "Annuler et rester sur Romain" }),
    ).toBeNull();
  });

  it("affiche le bouton SSO quand OIDC est activé", async () => {
    apiMocks.getOidcStatus.mockResolvedValue({ enabled: true });
    renderModal();
    const link = await screen.findByRole("link", {
      name: "Se connecter avec le SSO de l'organisation",
    });
    expect(link).toHaveAttribute("href", "/api/mage/oidc/login");
  });

  it("masque le bouton SSO quand OIDC est désactivé ou en erreur", async () => {
    apiMocks.getOidcStatus.mockRejectedValue(new Error("off"));
    renderModal();
    await waitFor(() => expect(apiMocks.getOidcStatus).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(
      screen.queryByRole("link", {
        name: "Se connecter avec le SSO de l'organisation",
      }),
    ).toBeNull();
  });

  it("affiche et nettoie l'erreur OIDC présente dans l'URL", () => {
    window.history.replaceState({}, "", "/?oidc_error=mfa_required");
    renderModal();
    expect(
      screen.getByText(
        "Ce profil a activé le second facteur. Connectez-vous avec votre mot de passe puis votre code TOTP.",
      ),
    ).toBeInTheDocument();
    expect(window.location.search).toBe("");
  });

  it("affiche un message générique pour une erreur OIDC inconnue", () => {
    window.history.replaceState({}, "", "/?oidc_error=inconnu");
    renderModal();
    expect(
      screen.getByText(
        "La connexion SSO a échoué. Veuillez réessayer.",
      ),
    ).toBeInTheDocument();
  });
});
