import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConnectionsTab from "../../../src/components/patrimoine/ConnectionsTab";
import type {
  Connection,
  Institution,
  IntegrationStatus,
} from "../../../src/types/mage";

const { apiMocks } = vi.hoisted(() => ({
  apiMocks: {
    cancelBnpSidecarJob: vi.fn(),
    cancelBoursoSidecarJob: vi.fn(),
    cancelFortuneoSidecarJob: vi.fn(),
    completeConnection: vi.fn(),
    connectBoursoSidecar: vi.fn(),
    deleteBnpSidecarCredentials: vi.fn(),
    deleteBoursoSidecarCredentials: vi.fn(),
    deleteFortuneoSidecarCredentials: vi.fn(),
    deleteIntegrationSettings: vi.fn(),
    disconnect: vi.fn(),
    getBnpSidecarJob: vi.fn(),
    getBnpSidecarStatus: vi.fn(),
    getBoursoSidecarJob: vi.fn(),
    getBoursoSidecarStatus: vi.fn(),
    getCountries: vi.fn(),
    getFortuneoSidecarJob: vi.fn(),
    getFortuneoSidecarStatus: vi.fn(),
    saveIntegrationSettings: vi.fn(),
    searchInstitutions: vi.fn(),
    startBnpSidecarSync: vi.fn(),
    startConnection: vi.fn(),
    startFortuneoSidecarSync: vi.fn(),
    submitBnpSidecarMfa: vi.fn(),
    submitFortuneoSidecarOtp: vi.fn(),
    syncAllConnections: vi.fn(),
    syncConnection: vi.fn(),
  },
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

const baseStatus: IntegrationStatus = {
  configured: true,
  missing: [],
  applicationId: "app-mage-123",
  redirectUri: "https://mage.example.test/api/mage/connections/enable-banking/callback",
  baseUrl: "https://api.enablebanking.com",
  canManage: true,
};

const makeConnection = (overrides: Partial<Connection> = {}): Connection => ({
  id: "conn-1",
  provider: "enablebanking",
  label: "Compte courant Crédit Agricole",
  status: "active",
  sessionId: "session-1",
  validUntil: "2026-12-31T00:00:00.000Z",
  aspspName: "Crédit Agricole",
  aspspCountry: "FR",
  psuType: "personal",
  lastSyncAt: "2026-02-01T10:00:00.000Z",
  lastError: null,
  metadata: {},
  accountCount: 3,
  logo: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const makeInstitution = (overrides: Partial<Institution> = {}): Institution => ({
  id: "inst-1",
  name: "Crédit Agricole",
  bic: "AGRIFRPP",
  logo: null,
  country: "FR",
  psuType: "personal",
  beta: false,
  ...overrides,
});

const renderTab = (
  props: Partial<React.ComponentProps<typeof ConnectionsTab>> = {},
) => {
  const onReload = vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn();
  const result = render(
    <ConnectionsTab
      userId="Romain"
      connections={[]}
      status={baseStatus}
      onReload={onReload}
      notify={notify}
      {...props}
    />,
  );
  return { ...result, onReload, notify };
};

const modalFor = (title: string): HTMLElement => {
  const heading = screen.getByRole("heading", { name: title });
  return heading.closest("div.fixed") as HTMLElement;
};

describe("ConnectionsTab", () => {
  beforeEach(() => {
    Object.values(apiMocks).forEach((mock) => mock.mockReset());

    apiMocks.getCountries.mockResolvedValue(["FR", "DE", "ES"]);
    apiMocks.getBnpSidecarStatus.mockResolvedValue({
      available: true,
      configured: false,
      customerIdSaved: false,
      passwordRequired: true,
      mfa: "none",
      positionsSupported: true,
    });
    apiMocks.getBoursoSidecarStatus.mockResolvedValue({
      available: true,
      configured: false,
      customerIdSaved: false,
      passwordRequired: true,
    });
    apiMocks.getFortuneoSidecarStatus.mockResolvedValue({
      available: true,
      configured: false,
      loginSaved: false,
      passwordRequired: true,
      otpSupported: true,
    });
    apiMocks.searchInstitutions.mockResolvedValue([]);
    apiMocks.saveIntegrationSettings.mockResolvedValue({});
    apiMocks.deleteIntegrationSettings.mockResolvedValue({});
    apiMocks.completeConnection.mockResolvedValue({});
    apiMocks.startConnection.mockResolvedValue({
      url: "https://bank.example.test/authorize",
    });
    apiMocks.syncConnection.mockResolvedValue({
      status: "OK",
      accountsSynced: 2,
      transactionsImported: 4,
    });
    apiMocks.syncAllConnections.mockResolvedValue([]);
    apiMocks.disconnect.mockResolvedValue({});
    apiMocks.cancelBnpSidecarJob.mockResolvedValue({ cancelled: true });
    apiMocks.cancelBoursoSidecarJob.mockResolvedValue({ cancelled: true });
    apiMocks.cancelFortuneoSidecarJob.mockResolvedValue({ cancelled: true });
    apiMocks.deleteBnpSidecarCredentials.mockResolvedValue({ deleted: true });
    apiMocks.deleteBoursoSidecarCredentials.mockResolvedValue({ deleted: true });
    apiMocks.deleteFortuneoSidecarCredentials.mockResolvedValue({ deleted: true });
    apiMocks.connectBoursoSidecar.mockResolvedValue({
      jobId: "bourso-default",
      status: "running",
    });
    apiMocks.startBnpSidecarSync.mockResolvedValue({
      jobId: "bnp-default",
      status: "running",
    });
    apiMocks.startFortuneoSidecarSync.mockResolvedValue({
      jobId: "fort-default",
      status: "running",
    });
    apiMocks.getBoursoSidecarJob.mockResolvedValue({
      jobId: "bourso-default",
      status: "error",
      error: "Arrêt temporaire",
    });
    apiMocks.getBnpSidecarJob.mockResolvedValue({
      id: "bnp-default",
      status: "error",
      createdAt: "2026-02-01T10:00:00.000Z",
      updatedAt: "2026-02-01T10:00:00.000Z",
      challenge: null,
      result: null,
      error: "Arrêt temporaire",
      code: null,
    });
    apiMocks.getFortuneoSidecarJob.mockResolvedValue({
      id: "fort-default",
      status: "error",
      createdAt: "2026-02-01T10:00:00.000Z",
      updatedAt: "2026-02-01T10:00:00.000Z",
      challenge: null,
      result: null,
      error: "Arrêt temporaire",
      code: null,
    });
    apiMocks.submitBnpSidecarMfa.mockResolvedValue({
      accepted: true,
      jobId: "bnp-job-1",
    });
    apiMocks.submitFortuneoSidecarOtp.mockResolvedValue({
      accepted: true,
      jobId: "fort-j1",
    });

    vi.spyOn(window, "confirm").mockReturnValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("affiche la configuration Enable Banking et l'état vide des connexions", async () => {
    renderTab();

    expect(
      screen.getByRole("heading", { name: "Connexion bancaire — Enable Banking" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Configuré")).toBeInTheDocument();
    expect(screen.getByText("app-mage-123")).toBeInTheDocument();
    expect(
      screen.getByText(
        "https://mage.example.test/api/mage/connections/enable-banking/callback",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Modifier" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Connexions actives" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Aucune banque connectée")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Tout synchroniser/ }),
    ).toBeDisabled();
    await waitFor(() => expect(apiMocks.getCountries).toHaveBeenCalledTimes(1));
  });

  it("ouvre automatiquement le formulaire de configuration et enregistre les identifiants", async () => {
    apiMocks.saveIntegrationSettings.mockResolvedValue(true);
    const { onReload, notify } = renderTab({
      status: { ...baseStatus, configured: false, applicationId: null },
    });

    const appInput = await screen.findByLabelText(/Application ID/);
    const keyInput = screen.getByPlaceholderText(/BEGIN PRIVATE KEY/);
    const redirectInput = screen.getByLabelText(/URL de retour/);
    expect(redirectInput).toHaveValue(baseStatus.redirectUri);

    fireEvent.change(appInput, { target: { value: "  app-nouvelle  " } });
    fireEvent.change(keyInput, { target: { value: "  -----BEGIN PRIVATE KEY-----  " } });
    fireEvent.change(redirectInput, {
      target: { value: " https://mage.example.test/callback " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.saveIntegrationSettings).toHaveBeenCalledWith({
        applicationId: "app-nouvelle",
        privateKey: "-----BEGIN PRIVATE KEY-----",
        redirectUri: "https://mage.example.test/callback",
      }),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      "success",
      "Configuration Enable Banking enregistrée (clé chiffrée localement).",
    );
  });

  it("affiche l'erreur de configuration et permet de fermer le formulaire", async () => {
    apiMocks.saveIntegrationSettings.mockRejectedValue(
      new Error("Clé privée invalide"),
    );
    renderTab({
      status: { ...baseStatus, configured: false, applicationId: null },
    });

    await screen.findByLabelText(/Application ID/);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(await screen.findByText("Clé privée invalide")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByLabelText(/Application ID/)).not.toBeInTheDocument();
  });

  it("masque la gestion aux non-administrateurs et explique le refus de recherche", async () => {
    apiMocks.getCountries.mockResolvedValue(["FR"]);
    renderTab({
      status: { ...baseStatus, configured: false, canManage: false },
    });

    expect(
      await screen.findByText(/réservée à\s+l'administrateur de l'application/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Configurer|Modifier|Identifiants/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Application ID/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
    expect(
      await screen.findByText(
        "Aucune configuration Enable Banking n'est disponible. Contactez l'administrateur.",
      ),
    ).toBeInTheDocument();
    expect(apiMocks.searchInstitutions).not.toHaveBeenCalled();
  });

  it("supprime les identifiants Enable Banking après confirmation", async () => {
    const { onReload, notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Identifiants/ }));

    await waitFor(() =>
      expect(apiMocks.deleteIntegrationSettings).toHaveBeenCalledTimes(1),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("success", "Identifiants supprimés.");

    apiMocks.deleteIntegrationSettings.mockClear();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: /Identifiants/ }));
    expect(apiMocks.deleteIntegrationSettings).not.toHaveBeenCalled();
  });

  it("recherche une banque, change de pays et affiche les résultats avec badges sidecar", async () => {
    apiMocks.searchInstitutions.mockResolvedValue([
      makeInstitution({ id: "bnp-1", name: "BNP Paribas" }),
      makeInstitution({ id: "ca-1", name: "Crédit Agricole" }),
    ]);
    renderTab();
    await screen.findByRole("option", { name: "DE" });

    const countrySelect = screen.getByRole("combobox");
    fireEvent.change(countrySelect, { target: { value: "DE" } });
    fireEvent.change(screen.getByPlaceholderText(/BNP, BoursoBank/), {
      target: { value: "BNP" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));

    await waitFor(() =>
      expect(apiMocks.searchInstitutions).toHaveBeenCalledWith("BNP", "DE"),
    );
    expect(await screen.findByText("BNP Paribas")).toBeInTheDocument();
    expect(screen.getByText("Crédit Agricole")).toBeInTheDocument();
    expect(screen.getAllByText("Sidecar").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText("Tous les comptes & historique complet"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Lier$/ })).toBeInTheDocument();
  });

  it("affiche une erreur de recherche et un message quand aucun résultat ne correspond", async () => {
    apiMocks.searchInstitutions.mockRejectedValueOnce(
      new Error("Catalogue indisponible"),
    );
    renderTab();
    await waitFor(() => expect(apiMocks.getCountries).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText(/BNP, BoursoBank/), {
      target: { value: "Inconnue" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
    expect(await screen.findByText("Catalogue indisponible")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
    expect(
      await screen.findByText(
        "Aucune banque trouvée. Essayez un autre nom ou changez de pays.",
      ),
    ).toBeInTheDocument();
  });

  it("lance une connexion Enable Banking et redirige vers la banque", async () => {
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign },
    });
    try {
      apiMocks.searchInstitutions.mockResolvedValue([makeInstitution()]);
      const { notify } = renderTab();
      await waitFor(() => expect(apiMocks.getCountries).toHaveBeenCalled());

      fireEvent.change(screen.getByPlaceholderText(/BNP, BoursoBank/), {
        target: { value: "Crédit" },
      });
      fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
      fireEvent.click(await screen.findByRole("button", { name: /^Lier$/ }));

      await waitFor(() =>
        expect(apiMocks.startConnection).toHaveBeenCalledWith(
          "Romain",
          "inst-1",
          "Crédit Agricole",
        ),
      );
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Redirection vers la banque…",
      );
      expect(assign).toHaveBeenCalledWith(
        "https://bank.example.test/authorize",
      );
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("affiche l'erreur de connexion si le démarrage échoue", async () => {
    apiMocks.searchInstitutions.mockResolvedValue([makeInstitution()]);
    apiMocks.startConnection.mockRejectedValue(new Error("Banque indisponible"));
    renderTab();
    await waitFor(() => expect(apiMocks.getCountries).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Lier$/ }));
    expect(await screen.findByText("Banque indisponible")).toBeInTheDocument();
  });

  it("ouvre directement le sidecar adapté depuis les résultats de recherche", async () => {
    apiMocks.searchInstitutions.mockResolvedValue([
      makeInstitution({ id: "b", name: "Boursorama Banque" }),
      makeInstitution({ id: "f", name: "Fortuneo" }),
    ]);
    renderTab();
    await waitFor(() => expect(apiMocks.getCountries).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /Chercher/ }));
    const sidecarButtons = await screen.findAllByRole("button", {
      name: /^Sidecar$/,
    });
    fireEvent.click(sidecarButtons[0]);
    expect(
      await screen.findByRole("heading", { name: "Connexion Sidecar BoursoBank" }),
    ).toBeInTheDocument();
    fireEvent.click(within(modalFor("Connexion Sidecar BoursoBank")).getByRole("button", { name: "Annuler" }));

    fireEvent.click(sidecarButtons[1]);
    expect(
      await screen.findByRole("heading", { name: "Connexion Sidecar Fortuneo" }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getFortuneoSidecarStatus).toHaveBeenCalledTimes(2),
    );
    await waitFor(() =>
      expect(apiMocks.getBoursoSidecarStatus).toHaveBeenCalledTimes(2),
    );
  });

  it("affiche les connexions actives, expirées, en erreur et liées à un sidecar", async () => {
    const connections: Connection[] = [
      makeConnection({
        id: "c-active",
        label: "Compte courant",
        metadata: { sidecarLinked: true },
        aspspName: "BoursoBank",
        accountCount: 4,
      }),
      makeConnection({
        id: "c-expired",
        label: "Livret expiré",
        provider: "bnp-sidecar",
        aspspName: "BNP Paribas",
        status: "expired",
        lastError: "Consentement révoqué",
        validUntil: null,
        lastSyncAt: null,
        metadata: {},
      }),
    ];
    renderTab({ connections });
    await waitFor(() => {
      expect(apiMocks.getCountries).toHaveBeenCalledTimes(1);
      expect(apiMocks.getBnpSidecarStatus).toHaveBeenCalledTimes(1);
      expect(apiMocks.getBoursoSidecarStatus).toHaveBeenCalledTimes(1);
      expect(apiMocks.getFortuneoSidecarStatus).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByText("Compte courant")).toBeInTheDocument();
    expect(screen.getByText("Sidecar lié")).toBeInTheDocument();
    expect(screen.getAllByText("Active").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("4 compte(s)")).toBeInTheDocument();
    expect(screen.getByText("2 connexion(s), 1 active(s). Synchronisation manuelle à la demande.")).toBeInTheDocument();
    expect(screen.getByText("Livret expiré")).toBeInTheDocument();
    expect(screen.getByText("Consentement révoqué")).toBeInTheDocument();
    expect(
      screen.getByText(/Le consentement a expiré\. Retirez la connexion/),
    ).toBeInTheDocument();
    expect(screen.getByText(/dernière synchro jamais/)).toBeInTheDocument();
    expect(screen.getAllByText("Sidecar natif").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Sidecar local BNP Paribas/)).toBeInTheDocument();
  });

  it("synchronise une connexion standard et gère les statuts OK, SKIPPED et erreur", async () => {
    const connection = makeConnection();
    apiMocks.syncConnection
      .mockResolvedValueOnce({
        status: "OK",
        accountsSynced: 2,
        transactionsImported: 5,
      })
      .mockResolvedValueOnce({
        status: "SKIPPED",
        message: "Synchronisation récente, rien à faire.",
      })
      .mockResolvedValueOnce({
        status: "OK",
        accountsSynced: 1,
        transactionsImported: 0,
        errors: [{ error: "compte bloqué" }],
      });
    const { onReload, notify } = renderTab({ connections: [connection] });
    const syncButton = screen.getByRole("button", { name: /Synchroniser$/ });

    fireEvent.click(syncButton);
    await waitFor(() =>
      expect(apiMocks.syncConnection).toHaveBeenCalledWith("conn-1", "Romain", true),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith(
      "success",
      "2 compte(s) synchronisé(s), 5 nouvelle(s) transaction(s).",
    );

    fireEvent.click(syncButton);
    await waitFor(() =>
      expect(notify).toHaveBeenLastCalledWith(
        "success",
        "Synchronisation récente, rien à faire.",
      ),
    );

    fireEvent.click(syncButton);
    await waitFor(() =>
      expect(notify).toHaveBeenLastCalledWith(
        "error",
        "1 compte(s) synchronisé(s), 0 nouvelle(s) transaction(s) · 1 compte(s) en erreur",
      ),
    );
  });

  it("ouvre le sidecar BoursoBank avec le formulaire de mot de passe pour une connexion BoursoBank", async () => {
    const connection = makeConnection({
      provider: "bourso-sidecar",
      aspspName: "BoursoBank",
      label: "PEA Bourso",
      accountCount: 1,
    });
    apiMocks.getBoursoSidecarStatus.mockResolvedValue({
      available: true,
      configured: true,
      customerIdSaved: true,
      passwordRequired: true,
    });
    renderTab({ connections: [connection] });

    expect(screen.getByText(/Sidecar local BoursoBank/)).toBeInTheDocument();
    expect(screen.queryByText("Consentement jusqu'au")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Synchroniser$/ }));

    const modal = await screen.findByRole("heading", {
      name: "Connexion Sidecar BoursoBank",
    });
    const modalRoot = modal.closest("div.fixed") as HTMLElement;
    await within(modalRoot).findByText("Identifiant déjà mémorisé. Laissez vide pour le réutiliser.");
    expect(
      within(modalRoot).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    ).toBeDisabled();
    expect(apiMocks.syncConnection).not.toHaveBeenCalled();
  });

  it("synchronise toutes les connexions et résume les sidecars en attente", async () => {
    apiMocks.syncAllConnections.mockResolvedValue([
      { status: "OK", errors: [] },
      { status: "CREDENTIALS_REQUIRED" },
      { status: "ERROR" },
    ]);
    const { onReload, notify } = renderTab({
      connections: [makeConnection()],
    });

    fireEvent.click(screen.getByRole("button", { name: /Tout synchroniser/ }));
    await waitFor(() =>
      expect(apiMocks.syncAllConnections).toHaveBeenCalledWith("Romain", true),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      "error",
      "1 connexion(s) synchronisée(s), 1 sidecar(s) en attente de votre code secret (BNP/Fortuneo/Bourso), 1 à vérifier.",
    );
  });

  it("retire une connexion via la modale de confirmation et transmet le choix d'archivage", async () => {
    const connection = makeConnection();
    const { onReload, notify } = renderTab({ connections: [connection] });

    fireEvent.click(screen.getByRole("button", { name: /Retirer$/ }));
    const modal = modalFor("Retirer la connexion bancaire");
    expect(within(modal).getByText("Compte courant Crédit Agricole")).toBeInTheDocument();

    fireEvent.click(within(modal).getByRole("button", { name: /Retirer$/ }));
    await waitFor(() =>
      expect(apiMocks.disconnect).toHaveBeenCalledWith("conn-1", "Romain", true),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("success", "Connexion supprimée.");

    apiMocks.disconnect.mockClear();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: /Retirer$/ }));
    fireEvent.click(
      within(modalFor("Retirer la connexion bancaire")).getByRole("button", {
        name: /Retirer$/,
      }),
    );
    await waitFor(() =>
      expect(apiMocks.disconnect).toHaveBeenCalledWith("conn-1", "Romain", false),
    );
  });

  it("finalise manuellement une connexion avec l'URL de retour", async () => {
    const { onReload, notify } = renderTab();

    fireEvent.click(
      screen.getByRole("button", { name: /J'ai déjà l'URL de retour/ }),
    );
    const modal = modalFor("Finaliser une connexion bancaire");
    const finalizeButton = within(modal).getByRole("button", { name: /Finaliser/ });
    expect(finalizeButton).toBeDisabled();

    fireEvent.change(within(modal).getByLabelText(/URL de retour/), {
      target: { value: "  https://mage.example.test/callback?code=abc&state=xyz  " },
    });
    expect(finalizeButton).toBeEnabled();
    fireEvent.click(finalizeButton);

    await waitFor(() =>
      expect(apiMocks.completeConnection).toHaveBeenCalledWith(
        "Romain",
        "https://mage.example.test/callback?code=abc&state=xyz",
      ),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith("success", "Connexion bancaire finalisée.");
    expect(
      screen.queryByRole("heading", { name: "Finaliser une connexion bancaire" }),
    ).not.toBeInTheDocument();
  });

  it("affiche l'erreur de finalisation manuelle", async () => {
    apiMocks.completeConnection.mockRejectedValue(new Error("State invalide"));
    renderTab();
    fireEvent.click(
      screen.getByRole("button", { name: /J'ai déjà l'URL de retour/ }),
    );
    const modal = modalFor("Finaliser une connexion bancaire");
    fireEvent.change(within(modal).getByLabelText(/URL de retour/), {
      target: { value: "https://mage.example.test/callback?code=abc&state=bad" },
    });
    fireEvent.click(within(modal).getByRole("button", { name: /Finaliser/ }));
    expect(await screen.findByText("State invalide")).toBeInTheDocument();
  });

  it("connecte BoursoBank via le sidecar, suit le job jusqu'au succès et recharge les données", async () => {
    apiMocks.connectBoursoSidecar.mockResolvedValue({
      jobId: "bourso-job-1",
      status: "running",
    });
    apiMocks.getBoursoSidecarJob.mockResolvedValue({
      jobId: "bourso-job-1",
      status: "success",
      result: {
        status: "OK",
        accountsSynced: 3,
        transactionsImported: 12,
        holdingsSynced: 4,
        connection: makeConnection(),
      },
    });
    const { onReload, notify } = renderTab();

    fireEvent.click(
      screen.getByRole("button", { name: /Sidecar BoursoBank/ }),
    );
    const modal = modalFor("Connexion Sidecar BoursoBank");
    expect(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    ).toBeDisabled();

    fireEvent.change(within(modal).getByLabelText(/Identifiant client BoursoBank/), {
      target: { value: " 12345678 " },
    });
    fireEvent.change(within(modal).getByLabelText(/^Mot de passe/), {
      target: { value: "secret-bourso" },
    });
    fireEvent.change(within(modal).getByLabelText(/Historique à extraire/), {
      target: { value: "25" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );

    await waitFor(() =>
      expect(apiMocks.connectBoursoSidecar).toHaveBeenCalledWith("Romain", {
        customerId: "12345678",
        password: "secret-bourso",
        saveCustomerId: true,
        pages: 25,
        connectionId: undefined,
      }),
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "BoursoBank synchronisée via le sidecar ! 3 compte(s) (courant, livrets, PEA), 12 transaction(s), 4 position(s).",
      ),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Connexion Sidecar BoursoBank" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("affiche le QR code BoursoBank en validation mobile et permet d'annuler le job", async () => {
    apiMocks.connectBoursoSidecar.mockResolvedValue({
      jobId: "bourso-qr",
      status: "running",
    });
    apiMocks.getBoursoSidecarJob.mockResolvedValue({
      jobId: "bourso-qr",
      status: "mfa_required",
      qrCode: "█▀▀█\n█▄▄█",
    });
    apiMocks.cancelBoursoSidecarJob.mockResolvedValue({ cancelled: true });
    renderTab();

    fireEvent.click(screen.getByRole("button", { name: /Sidecar BoursoBank/ }));
    const modal = modalFor("Connexion Sidecar BoursoBank");
    fireEvent.change(within(modal).getByLabelText(/Identifiant client BoursoBank/), {
      target: { value: "12345678" },
    });
    fireEvent.change(within(modal).getByLabelText(/^Mot de passe/), {
      target: { value: "secret" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );

    expect(
      await screen.findByRole("img", { name: "QR code de validation BoursoBank" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Validez la connexion dans l'application BoursoBank/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Scannez avec l'application BoursoBank/)).toBeInTheDocument();

    fireEvent.click(
      within(modal).getByRole("button", { name: /Annuler la synchronisation/ }),
    );
    await waitFor(() =>
      expect(apiMocks.cancelBoursoSidecarJob).toHaveBeenCalledWith("bourso-qr"),
    );
    expect(
      await screen.findByText("Synchronisation BoursoBank annulée."),
    ).toBeInTheDocument();
  });

  it("signale une synchronisation BoursoBank partielle avec les erreurs de positions", async () => {
    apiMocks.connectBoursoSidecar.mockResolvedValue({
      jobId: "bourso-partial",
      status: "running",
    });
    apiMocks.getBoursoSidecarJob.mockResolvedValue({
      jobId: "bourso-partial",
      status: "success",
      result: {
        status: "PARTIAL",
        accountsSynced: 2,
        transactionsImported: 5,
        holdingsSynced: 0,
        connection: makeConnection(),
        errors: [{ error: "positions indisponibles" }],
      },
    });
    const { notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar BoursoBank/ }));
    const modal = modalFor("Connexion Sidecar BoursoBank");
    fireEvent.change(within(modal).getByLabelText(/Identifiant client BoursoBank/), {
      target: { value: "12345678" },
    });
    fireEvent.change(within(modal).getByLabelText(/^Mot de passe/), {
      target: { value: "secret" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "BoursoBank synchronisée partiellement : positions indisponibles. Les positions ou le cash peuvent être incomplets.",
      ),
    );
  });

  it("oublie l'identifiant BoursoBank enregistré après confirmation", async () => {
    apiMocks.getBoursoSidecarStatus.mockResolvedValue({
      available: true,
      configured: true,
      customerIdSaved: true,
      passwordRequired: true,
    });
    const { notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar BoursoBank/ }));
    const modal = modalFor("Connexion Sidecar BoursoBank");
    await screen.findByText("Oublier l'identifiant enregistré");

    fireEvent.click(
      within(modal).getByRole("button", { name: /Oublier l'identifiant enregistré/ }),
    );
    await waitFor(() =>
      expect(apiMocks.deleteBoursoSidecarCredentials).toHaveBeenCalledTimes(1),
    );
    expect(notify).toHaveBeenCalledWith(
      "success",
      "Identifiant BoursoBank supprimé.",
    );
    expect(window.confirm).toHaveBeenCalledWith(
      "Supprimer l'identifiant client BoursoBank enregistré pour ce profil ?",
    );
  });

  it("valide les champs BNP, transmet le code MFA et affiche le défi de validation", async () => {
    apiMocks.startBnpSidecarSync.mockResolvedValue({
      jobId: "bnp-job-1",
      status: "running",
    });
    apiMocks.getBnpSidecarJob.mockResolvedValue({
      id: "bnp-job-1",
      status: "mfa_required",
      createdAt: "2026-02-01T10:00:00.000Z",
      updatedAt: "2026-02-01T10:00:01.000Z",
      challenge: {
        kind: "sms",
        page: { host: "secure.bnp.fr", path: "/validation", queryKeys: [] },
        codeRequired: true,
        actions: [],
      },
      result: null,
      error: null,
      code: null,
    });
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar BNP$/ }));
    const modal = modalFor("Connexion Sidecar BNP Paribas");

    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );
    expect(
      await screen.findByText("Numéro client BNP requis (7 à 10 chiffres)."),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Numéro client BNP/), {
      target: { value: "12345" },
    });
    fireEvent.change(within(modal).getByLabelText(/Code secret BNP/), {
      target: { value: "123456" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );
    expect(
      await screen.findByText("Le numéro client BNP doit contenir 7 à 10 chiffres."),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Numéro client BNP/), {
      target: { value: "12345678" },
    });
    fireEvent.change(within(modal).getByLabelText(/Code secret BNP/), {
      target: { value: "12345" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );
    expect(
      await screen.findByText(
        "Le code secret BNP doit contenir exactement 6 chiffres.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Code secret BNP/), {
      target: { value: "123456" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );

    await waitFor(() =>
      expect(apiMocks.startBnpSidecarSync).toHaveBeenCalledWith("Romain", {
        customerId: "12345678",
        password: "123456",
        saveCustomerId: true,
        since: undefined,
        connectionId: undefined,
      }),
    );
    expect(
      await screen.findByText("Validation forte demandée par BNP"),
    ).toBeInTheDocument();
    expect(screen.getByText("secure.bnp.fr/validation")).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Code reçu par SMS/), {
      target: { value: "12" },
    });
    fireEvent.click(within(modal).getByRole("button", { name: "Valider" }));
    expect(
      await screen.findByText(
        "Le code de validation BNP doit contenir 4 à 10 chiffres.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Code reçu par SMS/), {
      target: { value: " 987654 " },
    });
    fireEvent.click(within(modal).getByRole("button", { name: "Valider" }));
    await waitFor(() =>
      expect(apiMocks.submitBnpSidecarMfa).toHaveBeenCalledWith("bnp-job-1", {
        code: "987654",
      }),
    );

    fireEvent.click(
      within(modal).getByRole("button", { name: /Annuler cette synchronisation/ }),
    );
    await waitFor(() =>
      expect(apiMocks.cancelBnpSidecarJob).toHaveBeenCalledWith("bnp-job-1"),
    );
  });

  it("signale un CLI BNP absent et permet d'oublier le numéro client enregistré", async () => {
    apiMocks.getBnpSidecarStatus.mockResolvedValue({
      available: false,
      configured: true,
      customerIdSaved: true,
      passwordRequired: true,
      mfa: "none",
      positionsSupported: false,
    });
    const { notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar BNP$/ }));
    const modal = modalFor("Connexion Sidecar BNP Paribas");

    expect(
      await within(modal).findByText(
        "CLI bnp-cli introuvable sur le serveur. Installez-le ou définissez BNP_CLI_PATH.",
      ),
    ).toBeInTheDocument();
    expect(
      within(modal).getByText(/Le CLI BNP ne fournit pas les positions détaillées/),
    ).toBeInTheDocument();

    fireEvent.click(
      within(modal).getByRole("button", {
        name: /Oublier le numéro client enregistré/,
      }),
    );
    await waitFor(() =>
      expect(apiMocks.deleteBnpSidecarCredentials).toHaveBeenCalledTimes(1),
    );
    expect(notify).toHaveBeenCalledWith(
      "success",
      "Numéro client BNP supprimé.",
    );
  });

  it("connecte Fortuneo via le sidecar, valide le code OTP et gère l'oubli de l'identifiant", async () => {
    apiMocks.startFortuneoSidecarSync.mockResolvedValue({
      jobId: "fort-j1",
      status: "running",
    });
    apiMocks.getFortuneoSidecarJob.mockResolvedValue({
      id: "fort-j1",
      status: "otp_required",
      createdAt: "2026-02-01T10:00:00.000Z",
      updatedAt: "2026-02-01T10:00:01.000Z",
      challenge: {
        kind: "sms",
        label: "Code SMS Fortuneo",
        codeRequired: true,
      },
      result: null,
      error: null,
      code: null,
    });
    const { notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar Fortuneo$/ }));
    const modal = modalFor("Connexion Sidecar Fortuneo");

    fireEvent.change(within(modal).getByLabelText(/Identifiant Fortuneo/), {
      target: { value: "  mon-login " },
    });
    fireEvent.change(within(modal).getByLabelText(/Mot de passe Fortuneo/), {
      target: { value: "mot-de-passe" },
    });
    fireEvent.change(within(modal).getByLabelText(/Historique depuis/), {
      target: { value: "2025-01-01" },
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Synchroniser via Sidecar/ }),
    );

    await waitFor(() =>
      expect(apiMocks.startFortuneoSidecarSync).toHaveBeenCalledWith("Romain", {
        login: "mon-login",
        password: "mot-de-passe",
        saveLogin: true,
        since: "2025-01-01",
        connectionId: undefined,
      }),
    );
    expect(
      await screen.findByText(/Code reçu par SMS/),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Code reçu par SMS/), {
      target: { value: "12" },
    });
    fireEvent.click(within(modal).getByRole("button", { name: "Valider" }));
    expect(
      await screen.findByText(
        "Le code de validation Fortuneo doit contenir 4 à 8 chiffres.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(within(modal).getByLabelText(/Code reçu par SMS/), {
      target: { value: " 654321 " },
    });
    fireEvent.click(within(modal).getByRole("button", { name: "Valider" }));
    await waitFor(() =>
      expect(apiMocks.submitFortuneoSidecarOtp).toHaveBeenCalledWith("fort-j1", {
        code: "654321",
      }),
    );

    apiMocks.getFortuneoSidecarStatus.mockResolvedValue({
      available: true,
      configured: true,
      loginSaved: true,
      passwordRequired: true,
      otpSupported: true,
    });
    fireEvent.click(
      within(modal).getByRole("button", { name: /Annuler cette synchronisation/ }),
    );
    await waitFor(() =>
      expect(apiMocks.cancelFortuneoSidecarJob).toHaveBeenCalledWith("fort-j1"),
    );
    fireEvent.click(screen.getByRole("button", { name: /Sidecar Fortuneo$/ }));
    const refreshedModal = modalFor("Connexion Sidecar Fortuneo");
    await within(refreshedModal).findByRole("button", {
      name: /Oublier l'identifiant enregistré/,
    });
    fireEvent.click(
      within(refreshedModal).getByRole("button", {
        name: /Oublier l'identifiant enregistré/,
      }),
    );
    await waitFor(() =>
      expect(apiMocks.deleteFortuneoSidecarCredentials).toHaveBeenCalledTimes(1),
    );
    expect(notify).toHaveBeenCalledWith(
      "success",
      "Identifiant Fortuneo supprimé.",
    );
  });

  it("valide le formulaire Fortuneo avant de contacter le sidecar", async () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Sidecar Fortuneo$/ }));
    const modal = modalFor("Connexion Sidecar Fortuneo");
    const submit = within(modal).getByRole("button", {
      name: /Synchroniser via Sidecar/,
    });

    expect(submit).toBeDisabled();
    fireEvent.change(within(modal).getByLabelText(/Identifiant Fortuneo/), {
      target: { value: "login" },
    });
    fireEvent.change(within(modal).getByLabelText(/Mot de passe Fortuneo/), {
      target: { value: " " },
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(apiMocks.startFortuneoSidecarSync).toHaveBeenCalledWith("Romain", {
        login: "login",
        password: " ",
        saveLogin: true,
        since: undefined,
        connectionId: undefined,
      }),
    );
    await screen.findByText("Arrêt temporaire");

    fireEvent.change(within(modal).getByLabelText(/Mot de passe Fortuneo/), {
      target: { value: "" },
    });
    expect(submit).toBeDisabled();
  });
});
