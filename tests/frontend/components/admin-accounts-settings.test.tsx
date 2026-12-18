import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  getAdminAccounts: vi.fn(),
  createAdminAccount: vi.fn(),
  updateAdminAccountRole: vi.fn(),
  updateAdminAccountStatus: vi.fn(),
  resetAdminAccount: vi.fn(),
  deleteAdminAccount: vi.fn(),
}));
const userMocks = vi.hoisted(() => ({
  currentUser: "Romain",
  isAdmin: true,
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => userMocks,
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);

import AdminAccountsSettings from "../../../src/components/AdminAccountsSettings";

const accounts = [
  {
    username: "Romain",
    displayName: "Romain Dupont",
    role: "admin",
    status: "active",
    createdAt: null,
    updatedAt: null,
    createdBy: null,
    twoFactorEnabled: true,
  },
  {
    username: "Sophie",
    displayName: "Sophie Martin",
    role: "member",
    status: "active",
    createdAt: null,
    updatedAt: null,
    createdBy: "Romain",
    twoFactorEnabled: false,
  },
];

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { writeText },
});

beforeEach(() => {
  vi.clearAllMocks();
  userMocks.isAdmin = true;
  apiMocks.getAdminAccounts.mockResolvedValue(accounts);
  apiMocks.createAdminAccount.mockResolvedValue({
    account: {
      ...accounts[1],
      username: "invite1",
      displayName: "Invité E2E",
      status: "invited",
    },
    activationPath: "/activate/token-123",
    expiresAt: "2026-12-19T00:00:00.000Z",
  });
  apiMocks.updateAdminAccountRole.mockResolvedValue({
    ...accounts[1],
    role: "admin",
  });
  apiMocks.updateAdminAccountStatus.mockResolvedValue({
    ...accounts[1],
    status: "disabled",
  });
  apiMocks.resetAdminAccount.mockResolvedValue({
    success: true,
    activationPath: "/activate/reset-123",
    expiresAt: "2026-12-19T00:00:00.000Z",
    purpose: "password_reset",
  });
  apiMocks.deleteAdminAccount.mockResolvedValue({
    success: true,
    username: "Sophie",
    diskFiles: 0,
  });
});

const openManage = async () => {
  render(<AdminAccountsSettings />);
  fireEvent.click(screen.getByRole("button", { name: "Gérer les comptes" }));
  const dialog = screen.getByRole("dialog", { name: "Comptes & accès" });
  await waitFor(() =>
    expect(apiMocks.getAdminAccounts).toHaveBeenCalledTimes(1),
  );
  await within(dialog).findByText("Sophie Martin");
  return dialog;
};

describe("AdminAccountsSettings", () => {
  it("ne rend rien pour un membre", () => {
    userMocks.isAdmin = false;
    const { container } = render(<AdminAccountsSettings />);
    expect(container).toBeEmptyDOMElement();
  });

  it("ouvre la modale de gestion et liste les comptes", async () => {
    const dialog = await openManage();
    expect(within(dialog).getByText("Romain Dupont")).toBeInTheDocument();
    expect(within(dialog).getByText("Sophie Martin")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Rôle de Sophie")).toHaveValue(
      "member",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("gère le focus, le piège de tabulation et la fermeture avec Échap", async () => {
    render(<AdminAccountsSettings />);
    const trigger = screen.getByRole("button", { name: "Gérer les comptes" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Comptes & accès" });
    await waitFor(() =>
      expect(apiMocks.getAdminAccounts).toHaveBeenCalledTimes(1),
    );
    expect(dialog.contains(document.activeElement)).toBe(true);

    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled])',
      ),
    );
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);
    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("revient à la modale de gestion après une création lancée depuis celle-ci", async () => {
    const dialog = await openManage();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Créer un compte" }),
    );
    const createDialog = screen.getByRole("dialog", {
      name: "Créer un compte",
    });
    fireEvent.click(
      within(createDialog).getByRole("button", { name: "Retour aux comptes" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Comptes & accès" }),
    ).toBeInTheDocument();
    expect(apiMocks.getAdminAccounts).toHaveBeenCalledTimes(2);
  });

  it("crée un compte invité et affiche le lien d'activation", async () => {
    render(<AdminAccountsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Créer un compte" }));
    const dialog = screen.getByRole("dialog", { name: "Créer un compte" });
    expect(document.activeElement).toBe(
      within(dialog).getByLabelText("Identifiant"),
    );

    fireEvent.change(within(dialog).getByLabelText("Identifiant"), {
      target: { value: "invite1" },
    });
    fireEvent.change(within(dialog).getByLabelText("Nom affiché"), {
      target: { value: "Invité E2E" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Créer le compte" }),
    );

    await waitFor(() =>
      expect(apiMocks.createAdminAccount).toHaveBeenCalledWith({
        username: "invite1",
        displayName: "Invité E2E",
        mode: "invite",
        password: undefined,
      }),
    );
    expect(
      await within(dialog).findByText(/Compte invite1 créé/),
    ).toBeInTheDocument();
    const link = within(dialog).getByText(/\/activate\/token-123/);
    expect(link).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: /Copier/ }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining("/activate/token-123"),
      ),
    );
    expect(
      await within(dialog).findByText("Lien copié dans le presse-papiers."),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("modifie le rôle, désactive et réinitialise un compte", async () => {
    const dialog = await openManage();

    fireEvent.change(within(dialog).getByLabelText("Rôle de Sophie"), {
      target: { value: "admin" },
    });
    await waitFor(() =>
      expect(apiMocks.updateAdminAccountRole).toHaveBeenCalledWith(
        "Sophie",
        "admin",
      ),
    );

    await waitFor(() =>
      expect(within(dialog).getByText("Sophie Martin")).toBeInTheDocument(),
    );
    const sophieCard = within(dialog)
      .getByLabelText("Rôle de Sophie")
      .closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(
      within(sophieCard).getByRole("button", { name: "Désactiver" }),
    );
    await waitFor(() =>
      expect(apiMocks.updateAdminAccountStatus).toHaveBeenCalledWith(
        "Sophie",
        "disabled",
      ),
    );

    await waitFor(() =>
      expect(within(dialog).getByText("Sophie Martin")).toBeInTheDocument(),
    );
    const refreshedCard = within(dialog)
      .getByLabelText("Rôle de Sophie")
      .closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(
      within(refreshedCard).getByRole("button", { name: "Réinitialiser" }),
    );
    const resetDialog = screen.getByRole("dialog", {
      name: "Réinitialiser la sécurité",
    });
    fireEvent.click(
      within(resetDialog).getByRole("button", { name: "Réinitialiser" }),
    );

    await waitFor(() =>
      expect(apiMocks.resetAdminAccount).toHaveBeenCalledWith("Sophie"),
    );
    const resultDialog = await screen.findByRole("dialog", {
      name: "Lien de réinitialisation",
    });
    expect(
      within(resultDialog).getByText(/\/activate\/reset-123/),
    ).toBeInTheDocument();
    fireEvent.click(
      within(resultDialog).getByRole("button", { name: "Retour aux comptes" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Comptes & accès" }),
    ).toBeInTheDocument();
  });

  it("supprime un compte après saisie exacte de l'identifiant", async () => {
    const dialog = await openManage();
    const sophieCard = within(dialog)
      .getByLabelText("Rôle de Sophie")
      .closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(
      within(sophieCard).getByRole("button", { name: "Supprimer" }),
    );

    const deleteDialog = screen.getByRole("dialog", {
      name: "Supprimer le compte",
    });
    expect(document.activeElement).toBe(
      within(deleteDialog).getByLabelText(/Saisissez « Sophie »/),
    );
    const confirmButton = within(deleteDialog).getByRole("button", {
      name: "Confirmer la suppression",
    });
    expect(confirmButton).toBeDisabled();

    fireEvent.change(
      within(deleteDialog).getByLabelText(/Saisissez « Sophie »/),
      { target: { value: "Sophie2" } },
    );
    expect(confirmButton).toBeDisabled();

    fireEvent.change(
      within(deleteDialog).getByLabelText(/Saisissez « Sophie »/),
      { target: { value: "Sophie" } },
    );
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(apiMocks.deleteAdminAccount).toHaveBeenCalledWith("Sophie"),
    );
    const manageDialog = await screen.findByRole("dialog", {
      name: "Comptes & accès",
    });
    expect(
      await within(manageDialog).findByText(/Compte Sophie supprimé/),
    ).toBeInTheDocument();
    expect(apiMocks.getAdminAccounts).toHaveBeenCalledTimes(2);
  });
});
