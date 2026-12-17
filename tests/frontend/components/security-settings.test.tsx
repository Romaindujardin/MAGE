import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SecuritySettings from "../../../src/components/SecuritySettings";

const { useUserMock, apiMocks } = vi.hoisted(() => ({
  useUserMock: vi.fn(),
  apiMocks: {
    getTotpStatus: vi.fn(),
    setupTotp: vi.fn(),
    enableTotp: vi.fn(),
    disableTotp: vi.fn(),
    getSessions: vi.fn(),
    revokeSession: vi.fn(),
    revokeOtherSessions: vi.fn(),
    revokeAllSessions: vi.fn(),
    getApiTokens: vi.fn(),
    createApiToken: vi.fn(),
    revokeApiToken: vi.fn(),
    getAuditLog: vi.fn(),
    getOidcStatus: vi.fn(),
  },
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);

const currentSession = {
  id: "sess-current",
  current: true,
  remember: true,
  userAgent: "Chrome macOS",
  ip: "127.0.0.1",
  lastSeenAt: "2026-01-10T10:00:00.000Z",
  expiresAt: "2026-02-10T10:00:00.000Z",
};
const remoteSession = {
  id: "sess-remote",
  current: false,
  remember: false,
  userAgent: "Firefox Linux",
  ip: "10.0.0.5",
  lastSeenAt: "2026-01-09T09:00:00.000Z",
  expiresAt: "2026-01-20T09:00:00.000Z",
};
const tokenItem = {
  id: "tok-1",
  name: "Assistant MCP",
  tokenPrefix: "mage_abc",
  scopes: ["read:profile", "read:accounts"],
  lastUsedAt: null,
  expiresAt: "2026-12-31T00:00:00.000Z",
};
const auditEvent = {
  id: "evt-1",
  action: "auth.login",
  status: "success",
  createdAt: "2026-01-10T10:00:00.000Z",
};

const makeApiDefaults = () => {
  apiMocks.getTotpStatus.mockResolvedValue({
    enabled: false,
    recoveryCodesRemaining: 0,
  });
  apiMocks.setupTotp.mockResolvedValue({
    secret: "JBSWY3DPEHPK3PXP",
    otpauthUrl: "otpauth://totp/MAGE:romain?secret=JBSWY3DPEHPK3PXP",
  });
  apiMocks.enableTotp.mockResolvedValue({
    recoveryCodes: ["RECOV-1111", "RECOV-2222"],
  });
  apiMocks.disableTotp.mockResolvedValue({ ok: true });
  apiMocks.getSessions.mockResolvedValue({
    sessions: [currentSession, remoteSession],
  });
  apiMocks.revokeSession.mockResolvedValue({ ok: true });
  apiMocks.revokeOtherSessions.mockResolvedValue({ revoked: 2 });
  apiMocks.revokeAllSessions.mockResolvedValue({ ok: true });
  apiMocks.getApiTokens.mockResolvedValue({
    tokens: [tokenItem],
    scopes: ["read:profile", "read:accounts", "write:accounts"],
  });
  apiMocks.createApiToken.mockResolvedValue({ token: "mage_secret_value" });
  apiMocks.revokeApiToken.mockResolvedValue({ ok: true });
  apiMocks.getAuditLog.mockResolvedValue({ events: [auditEvent] });
  apiMocks.getOidcStatus.mockResolvedValue({ enabled: false });
};

const renderSettings = () => {
  const user = { lockUser: vi.fn() };
  useUserMock.mockReturnValue(user);
  const result = render(<SecuritySettings />);
  return { ...result, user };
};

describe("SecuritySettings", () => {
  beforeEach(() => {
    useUserMock.mockReset();
    Object.values(apiMocks).forEach((mock) => mock.mockReset());
    makeApiDefaults();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  it("charge et affiche les quatre sections de sécurité", async () => {
    renderSettings();
    expect(
      screen.getByRole("heading", { name: "Second facteur (2FA TOTP)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Sessions connectées" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Jetons d'API et accès MCP" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Journal d'audit" }),
    ).toBeInTheDocument();

    expect(await screen.findByText(/Session actuelle · Remember Me/)).toBeInTheDocument();
    expect(screen.getByText("Session distante")).toBeInTheDocument();
    expect(screen.getByText(/Chrome macOS — 127.0.0.1/)).toBeInTheDocument();
    expect(screen.getByText(/Firefox Linux — 10.0.0.5/)).toBeInTheDocument();
    expect(await screen.findByText(/Assistant MCP/)).toBeInTheDocument();
    expect(screen.getByText("read:profile, read:accounts")).toBeInTheDocument();
    expect(screen.getByText("auth.login")).toBeInTheDocument();
    expect(screen.getByText("success")).toBeInTheDocument();
    expect(screen.getByText(/\/api\/mcp/)).toBeInTheDocument();
    expect(apiMocks.getAuditLog).toHaveBeenCalledWith(50);
  });

  it("propose la liaison explicite du compte SSO quand OIDC est activé", async () => {
    apiMocks.getOidcStatus.mockResolvedValue({ enabled: true });
    renderSettings();
    expect(
      await screen.findByRole("heading", { name: "Compte SSO (OIDC)" }),
    ).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Lier mon compte SSO/ });
    expect(link.getAttribute("href")).toContain("/oidc/link");
  });

  it("démarre la configuration TOTP, copie la clé et active le second facteur", async () => {
    renderSettings();
    const startButton = await screen.findByRole("button", {
      name: "Configurer le second facteur",
    });
    fireEvent.click(startButton);

    expect(await screen.findByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
    const otpauthLink = screen.getByRole("link", {
      name: /otpauth:\/\/totp\/MAGE:romain/,
    });
    expect(otpauthLink).toHaveAttribute(
      "href",
      "otpauth://totp/MAGE:romain?secret=JBSWY3DPEHPK3PXP",
    );

    fireEvent.click(screen.getByTitle("Copier la clé"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "JBSWY3DPEHPK3PXP",
      ),
    );

    apiMocks.getTotpStatus.mockResolvedValue({
      enabled: true,
      recoveryCodesRemaining: 2,
    });
    fireEvent.change(screen.getByPlaceholderText("Code à 6 chiffres"), {
      target: { value: " 123456 " },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmer et activer" }),
    );

    expect(
      await screen.findByText(
        "Second facteur activé. Conservez les codes de secours ci-dessous.",
      ),
    ).toBeInTheDocument();
    expect(apiMocks.enableTotp).toHaveBeenCalledWith("123456");
    expect(screen.getByText("RECOV-1111")).toBeInTheDocument();
    expect(screen.getByText("RECOV-2222")).toBeInTheDocument();
    expect(
      await screen.findByText(/Le second facteur est activé. Codes de secours restants : 2./),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("Copier les codes"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "RECOV-1111\nRECOV-2222",
      ),
    );
  });

  it("désactive le second facteur avec mot de passe et code", async () => {
    apiMocks.getTotpStatus.mockResolvedValue({
      enabled: true,
      recoveryCodesRemaining: 5,
    });
    renderSettings();
    expect(
      await screen.findByText(/Le second facteur est activé. Codes de secours restants : 5./),
    ).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Mot de passe actuel"), {
      target: { value: "mon-mot-de-passe" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("Code TOTP ou code de secours"),
      { target: { value: "654321" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Désactiver le second facteur" }),
    );
    expect(
      await screen.findByText("Second facteur désactivé."),
    ).toBeInTheDocument();
    expect(apiMocks.disableTotp).toHaveBeenCalledWith(
      "mon-mot-de-passe",
      "654321",
    );
  });

  it("affiche les erreurs des opérations 2FA", async () => {
    apiMocks.setupTotp.mockRejectedValue(new Error("2FA indisponible"));
    renderSettings();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Configurer le second facteur",
      }),
    );
    expect(await screen.findByText("2FA indisponible")).toBeInTheDocument();
  });

  it("affiche les erreurs d'activation et de désactivation 2FA", async () => {
    apiMocks.enableTotp.mockRejectedValue(new Error("Code refusé"));
    const { unmount } = renderSettings();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Configurer le second facteur",
      }),
    );
    await screen.findByText("JBSWY3DPEHPK3PXP");
    fireEvent.change(screen.getByPlaceholderText("Code à 6 chiffres"), {
      target: { value: "000000" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmer et activer" }),
    );
    expect(await screen.findByText("Code refusé")).toBeInTheDocument();
    unmount();

    apiMocks.getTotpStatus.mockResolvedValue({
      enabled: true,
      recoveryCodesRemaining: 1,
    });
    apiMocks.disableTotp.mockRejectedValue(new Error("Mot de passe invalide"));
    renderSettings();
    await screen.findByText(/Le second facteur est activé/);
    fireEvent.change(screen.getByPlaceholderText("Mot de passe actuel"), {
      target: { value: "x" },
    });
    fireEvent.change(
      screen.getByPlaceholderText("Code TOTP ou code de secours"),
      { target: { value: "111111" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Désactiver le second facteur" }),
    );
    expect(await screen.findByText("Mot de passe invalide")).toBeInTheDocument();
  });

  it("affiche les erreurs de chargement des sections", async () => {
    apiMocks.getTotpStatus.mockRejectedValue(new Error("Erreur 2FA"));
    apiMocks.getSessions.mockRejectedValue(new Error("Erreur sessions"));
    apiMocks.getApiTokens.mockRejectedValue(new Error("Erreur jetons"));
    apiMocks.getAuditLog.mockRejectedValue(new Error("Erreur audit"));
    renderSettings();
    expect(await screen.findByText("Erreur 2FA")).toBeInTheDocument();
    expect(await screen.findByText("Erreur sessions")).toBeInTheDocument();
    expect(await screen.findByText("Erreur jetons")).toBeInTheDocument();
    expect(await screen.findByText("Erreur audit")).toBeInTheDocument();
  });

  it("affiche les états vides des sessions, jetons et événements", async () => {
    apiMocks.getSessions.mockResolvedValue({ sessions: [] });
    apiMocks.getApiTokens.mockResolvedValue({
      tokens: [],
      scopes: ["read:profile"],
    });
    apiMocks.getAuditLog.mockResolvedValue({ events: [] });
    renderSettings();
    expect(await screen.findByText("Aucune session active.")).toBeInTheDocument();
    expect(await screen.findByText("Aucun jeton actif.")).toBeInTheDocument();
    expect(
      await screen.findByText("Aucun événement enregistré."),
    ).toBeInTheDocument();
  });

  it("révoque une session distante puis recharge la liste", async () => {
    renderSettings();
    await screen.findByText("Session distante");
    const remoteCard = screen.getByText("Session distante").closest("div.flex.flex-col")!;
    fireEvent.click(within(remoteCard as HTMLElement).getByRole("button", { name: /Révoquer/ }));
    await waitFor(() =>
      expect(apiMocks.revokeSession).toHaveBeenCalledWith("sess-remote"),
    );
    expect(apiMocks.getSessions).toHaveBeenCalledTimes(2);
  });

  it("verrouille le profil quand la session courante est révoquée", async () => {
    const { user } = renderSettings();
    await screen.findByText(/Session actuelle/);
    const currentCard = screen
      .getByText(/Session actuelle/)
      .closest("div.flex.flex-col")!;
    fireEvent.click(within(currentCard as HTMLElement).getByRole("button", { name: /Révoquer/ }));
    await waitFor(() => expect(user.lockUser).toHaveBeenCalled());
    expect(apiMocks.revokeSession).toHaveBeenCalledWith("sess-current");
  });

  it("révoque les autres sessions et toutes les sessions", async () => {
    const { user } = renderSettings();
    await screen.findByText("Session distante");
    fireEvent.click(
      screen.getByRole("button", { name: "Révoquer les autres sessions" }),
    );
    expect(
      await screen.findByText("2 session(s) révoquée(s)."),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Révoquer toutes les sessions" }),
    );
    await waitFor(() => expect(user.lockUser).toHaveBeenCalled());
    expect(apiMocks.revokeAllSessions).toHaveBeenCalled();
  });

  it("affiche les erreurs de révocation de session", async () => {
    apiMocks.revokeOtherSessions.mockRejectedValue(new Error("Révocation refusée"));
    apiMocks.revokeSession.mockRejectedValue(new Error("Session introuvable"));
    renderSettings();
    await screen.findByText("Session distante");
    fireEvent.click(
      screen.getByRole("button", { name: "Révoquer les autres sessions" }),
    );
    expect(await screen.findByText("Révocation refusée")).toBeInTheDocument();

    const remoteCard = screen.getByText("Session distante").closest("div.flex.flex-col")!;
    fireEvent.click(within(remoteCard as HTMLElement).getByRole("button", { name: /Révoquer/ }));
    expect(await screen.findByText("Session introuvable")).toBeInTheDocument();
  });

  it("crée un jeton avec les portées sélectionnées et l'affiche une seule fois", async () => {
    renderSettings();
    await screen.findByText(/Assistant MCP/);
    const createButton = screen.getByRole("button", { name: "Créer un jeton" });
    expect(createButton).toBeDisabled();

    const nameInput = screen.getByPlaceholderText("Nom du jeton (ex. Assistant MCP)");
    fireEvent.change(nameInput, { target: { value: "  Nouveau jeton  " } });
    fireEvent.click(screen.getByRole("button", { name: "read:accounts" }));
    fireEvent.click(screen.getByRole("button", { name: "write:accounts" }));
    fireEvent.click(screen.getByRole("button", { name: "read:accounts" }));
    expect(createButton).toBeEnabled();
    fireEvent.click(createButton);

    expect(await screen.findByText("mage_secret_value")).toBeInTheDocument();
    expect(apiMocks.createApiToken).toHaveBeenCalledWith("Nouveau jeton", [
      "read:profile",
      "write:accounts",
    ]);
    expect(
      screen.getByText(
        "Jeton créé. Copiez-le maintenant : il ne sera plus réaffiché.",
      ),
    ).toBeInTheDocument();
    expect(nameInput).toHaveValue("");
    expect(apiMocks.getAuditLog).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTitle("Copier le jeton"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        "mage_secret_value",
      ),
    );
  });

  it("désactive la création si aucune portée n'est sélectionnée", async () => {
    renderSettings();
    await screen.findByText(/Assistant MCP/);
    fireEvent.change(
      screen.getByPlaceholderText("Nom du jeton (ex. Assistant MCP)"),
      { target: { value: "Sans portée" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "read:profile" }));
    expect(
      screen.getByRole("button", { name: "Créer un jeton" }),
    ).toBeDisabled();
  });

  it("révoque un jeton et recharge jetons et audit", async () => {
    renderSettings();
    await screen.findByText(/Assistant MCP/);
    const tokenCard = screen.getByText(/Assistant MCP/).closest("div.flex.flex-col")!;
    fireEvent.click(within(tokenCard as HTMLElement).getByRole("button", { name: /Révoquer/ }));
    await waitFor(() =>
      expect(apiMocks.revokeApiToken).toHaveBeenCalledWith("tok-1"),
    );
    expect(apiMocks.getApiTokens).toHaveBeenCalledTimes(2);
    expect(apiMocks.getAuditLog).toHaveBeenCalledTimes(2);
  });

  it("affiche les erreurs de création et de révocation de jeton", async () => {
    apiMocks.createApiToken.mockRejectedValue(new Error("Quota atteint"));
    apiMocks.revokeApiToken.mockRejectedValue(new Error("Jeton déjà révoqué"));
    renderSettings();
    await screen.findByText(/Assistant MCP/);
    fireEvent.change(
      screen.getByPlaceholderText("Nom du jeton (ex. Assistant MCP)"),
      { target: { value: "Test" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Créer un jeton" }));
    expect(await screen.findByText("Quota atteint")).toBeInTheDocument();

    const tokenCard = screen.getByText(/Assistant MCP/).closest("div.flex.flex-col")!;
    fireEvent.click(within(tokenCard as HTMLElement).getByRole("button", { name: /Révoquer/ }));
    expect(
      await screen.findByText("Jeton déjà révoqué"),
    ).toBeInTheDocument();
  });

  it("tolère un presse-papiers indisponible", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("refusé")) },
    });
    renderSettings();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Configurer le second facteur",
      }),
    );
    await screen.findByText("JBSWY3DPEHPK3PXP");
    fireEvent.click(screen.getByTitle("Copier la clé"));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalled(),
    );
    expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
  });
});
