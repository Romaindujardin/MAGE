import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  getBudgetBackups: vi.fn(),
  createBudgetBackup: vi.fn(),
  restoreBudgetBackup: vi.fn(),
  deleteBudgetBackup: vi.fn(),
}));
const flushMocks = vi.hoisted(() => ({
  flushSavingsWrites: vi.fn().mockResolvedValue(undefined),
  flushTricountWrites: vi.fn().mockResolvedValue(undefined),
  syncSavingsWithDatabase: vi.fn().mockResolvedValue(undefined),
  syncTricountWithDatabase: vi.fn().mockResolvedValue(undefined),
}));
const cacheMocks = vi.hoisted(() => ({
  clearBudgetScopeLocalCache: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Romain" }),
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/budgetHousehold", () => cacheMocks);
vi.mock("../../../src/utils/savingsStorage", () => ({
  flushSavingsWrites: flushMocks.flushSavingsWrites,
  syncSavingsWithDatabase: flushMocks.syncSavingsWithDatabase,
}));
vi.mock("../../../src/utils/tricountStorage", () => ({
  flushTricountWrites: flushMocks.flushTricountWrites,
  syncTricountWithDatabase: flushMocks.syncTricountWithDatabase,
}));

import BudgetBackupsPanel from "../../../src/components/BudgetBackupsPanel";

const manualBackup = {
  id: "backup-1",
  label: "Avant migration",
  reason: "manual",
  createdBy: "Romain",
  createdAt: "2026-12-18T10:00:00.000Z",
  summary: {
    expenses: 128,
    incomes: 26,
    configs: 4,
    monthlyStrategies: 3,
    hasStrategy: true,
  },
};

const safetyBackup = {
  ...manualBackup,
  id: "backup-2",
  label: "Avant restauration",
  reason: "pre_restore",
};

describe("BudgetBackupsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.getBudgetBackups.mockResolvedValue([manualBackup]);
    apiMocks.createBudgetBackup.mockResolvedValue({
      ...manualBackup,
      id: "backup-new",
      label: "Nouvelle sauvegarde",
    });
    apiMocks.restoreBudgetBackup.mockResolvedValue({
      restored: manualBackup,
      safetyBackup,
      summary: manualBackup.summary,
    });
    apiMocks.deleteBudgetBackup.mockResolvedValue({ success: true });
  });

  it("affiche les sauvegardes et en enregistre une nouvelle", async () => {
    render(<BudgetBackupsPanel />);
    expect(await screen.findByText("Avant migration")).toBeInTheDocument();
    expect(
      screen.getByText(/128 dépenses · 26 revenus · 4 mois configurés/),
    ).toBeInTheDocument();

    fireEvent.change(
      screen.getByPlaceholderText("Ex : Avant modification du foyer"),
      { target: { value: "Nouvelle sauvegarde" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Enregistrer une sauvegarde/ }),
    );

    await waitFor(() =>
      expect(apiMocks.createBudgetBackup).toHaveBeenCalledWith(
        "Nouvelle sauvegarde",
      ),
    );
    expect(await screen.findByText("Sauvegarde enregistrée.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Enregistrer une sauvegarde/ })).not.toBeDisabled();
  });

  it("restaure une sauvegarde après confirmation et recharge les données", async () => {
    apiMocks.getBudgetBackups
      .mockResolvedValueOnce([manualBackup])
      .mockResolvedValue([safetyBackup, manualBackup]);
    const onRestored = vi.fn();
    render(<BudgetBackupsPanel onRestored={onRestored} />);
    expect(await screen.findByText("Avant migration")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restaurer" }));
    expect(screen.getByTestId("budget-backup-confirm")).toHaveTextContent(
      /sauvegarde de sécurité/,
    );
    expect(apiMocks.restoreBudgetBackup).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Confirmer la restauration" }),
    );

    await waitFor(() =>
      expect(apiMocks.restoreBudgetBackup).toHaveBeenCalledWith("backup-1"),
    );
    expect(flushMocks.flushSavingsWrites).toHaveBeenCalled();
    expect(flushMocks.flushTricountWrites).toHaveBeenCalled();
    expect(cacheMocks.clearBudgetScopeLocalCache).toHaveBeenCalledWith("Romain");
    expect(flushMocks.syncTricountWithDatabase).toHaveBeenCalledWith("Romain");
    expect(flushMocks.syncSavingsWithDatabase).toHaveBeenCalledWith("Romain");
    expect(
      await screen.findByText(/Budget restauré\. Une sauvegarde de sécurité/),
    ).toBeInTheDocument();
    expect(await screen.findByText("Avant restauration")).toBeInTheDocument();
    expect(onRestored).toHaveBeenCalled();
  });

  it("supprime une sauvegarde après confirmation", async () => {
    apiMocks.getBudgetBackups
      .mockResolvedValueOnce([manualBackup])
      .mockResolvedValue([]);
    render(<BudgetBackupsPanel />);
    expect(await screen.findByText("Avant migration")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Supprimer la sauvegarde Avant migration",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirmer la suppression" }),
    );

    await waitFor(() =>
      expect(apiMocks.deleteBudgetBackup).toHaveBeenCalledWith("backup-1"),
    );
    expect(await screen.findByText("Sauvegarde supprimée.")).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Aucune sauvegarde enregistrée pour cet espace Budget.",
      ),
    ).toBeInTheDocument();
  });

  it("affiche les sauvegardes automatiques avec leur motif", async () => {
    apiMocks.getBudgetBackups.mockResolvedValue([
      {
        ...manualBackup,
        id: "backup-auto",
        label: "Avant migration v10 → v11",
        reason: "pre_migration",
      },
      {
        ...manualBackup,
        id: "backup-household",
        label: "Avant création du foyer",
        reason: "pre_household_create",
      },
    ]);
    render(<BudgetBackupsPanel />);
    expect(await screen.findByText("Avant migration v10 → v11")).toBeInTheDocument();
    expect(screen.getByText("Migration")).toBeInTheDocument();
    expect(screen.getByText("Avant création du foyer")).toBeInTheDocument();
    expect(screen.getByText("Création de foyer")).toBeInTheDocument();
  });

  it("affiche une erreur si l'enregistrement échoue", async () => {
    apiMocks.createBudgetBackup.mockRejectedValue(
      new Error("Aucune donnée Budget à sauvegarder pour cet espace."),
    );
    render(<BudgetBackupsPanel />);
    await screen.findByText("Avant migration");
    fireEvent.click(
      screen.getByRole("button", { name: /Enregistrer une sauvegarde/ }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Aucune donnée Budget/,
    );
  });
});
