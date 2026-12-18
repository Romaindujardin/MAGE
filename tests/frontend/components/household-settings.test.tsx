import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  getHouseholdOverview: vi.fn(),
  getAccountShares: vi.fn(),
  setAccountShares: vi.fn(),
  MageApiError: class MageApiError extends Error {},
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

import HouseholdSettings from "../../../src/components/HouseholdSettings";

const overview = {
  scope: "user",
  accounts: [
    {
      id: "acc-1",
      name: "Livret Partagé",
      type: "CHECKING",
      balance: 1200,
      currency: "EUR",
      ownerId: "Romain",
      ownerName: "Romain",
      access: "owner" as const,
      shareCount: 0,
    },
    {
      id: "acc-2",
      name: "PEA Sophie",
      type: "INVESTMENT",
      balance: 5000,
      currency: "EUR",
      ownerId: "Sophie",
      ownerName: "Sophie",
      access: "shared" as const,
      shareCount: 1,
    },
  ],
  totals: {
    count: 2,
    sharedCount: 1,
    byCurrency: [{ currency: "EUR", balance: 6200 }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.getHouseholdOverview.mockResolvedValue(overview);
  apiMocks.getAccountShares.mockResolvedValue({
    shares: [],
    members: [{ username: "sophie", displayName: "Sophie Martin", role: "member" }],
  });
  apiMocks.setAccountShares.mockResolvedValue([]);
});

const openFoyer = async () => {
  render(<HouseholdSettings />);
  fireEvent.click(screen.getByRole("button", { name: "Ouvrir le foyer" }));
  const dialog = screen.getByRole("dialog", {
    name: "Tableau de bord du foyer",
  });
  await waitFor(() =>
    expect(apiMocks.getHouseholdOverview).toHaveBeenCalledTimes(1),
  );
  await within(dialog).findByText("Livret Partagé");
  return dialog;
};

describe("HouseholdSettings", () => {
  it("affiche la carte Foyer dans les paramètres", () => {
    render(<HouseholdSettings />);
    expect(
      screen.getByRole("heading", { name: "Foyer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Ouvrir le foyer" }),
    ).toBeInTheDocument();
    expect(apiMocks.getHouseholdOverview).not.toHaveBeenCalled();
  });

  it("ouvre la modale et affiche le tableau de bord partagé", async () => {
    const dialog = await openFoyer();
    expect(within(dialog).getByText("Livret Partagé")).toBeInTheDocument();
    expect(within(dialog).getByText("PEA Sophie")).toBeInTheDocument();
    expect(within(dialog).getByText("Mon compte · privé")).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Partagé par Sophie · lecture seule/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/dont 1 partagé\(s\) par un autre membre/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Gérer le partage" }),
    ).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Rafraîchir" }),
    );
    await waitFor(() =>
      expect(apiMocks.getHouseholdOverview).toHaveBeenCalledTimes(2),
    );
  });

  it("enregistre le partage en lecture d'un compte possédé", async () => {
    const dialog = await openFoyer();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Gérer le partage" }),
    );
    await waitFor(() =>
      expect(apiMocks.getAccountShares).toHaveBeenCalledWith("acc-1"),
    );

    const checkbox = await within(dialog).findByRole("checkbox", {
      name: /Sophie Martin/,
    });
    fireEvent.click(checkbox);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enregistrer le partage" }),
    );

    await waitFor(() =>
      expect(apiMocks.setAccountShares).toHaveBeenCalledWith("acc-1", [
        "sophie",
      ]),
    );
    expect(
      await within(dialog).findByText(/Partage en lecture enregistré/),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getHouseholdOverview).toHaveBeenCalledTimes(2),
    );
  });

  it("affiche une erreur explicite quand le chargement échoue", async () => {
    apiMocks.getHouseholdOverview.mockRejectedValueOnce(
      new apiMocks.MageApiError("Foyer indisponible."),
    );
    render(<HouseholdSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir le foyer" }));
    const dialog = screen.getByRole("dialog", {
      name: "Tableau de bord du foyer",
    });
    expect(
      await within(dialog).findByRole("alert"),
    ).toHaveTextContent("Foyer indisponible.");
  });

  it("affiche une erreur si l'enregistrement du partage échoue", async () => {
    apiMocks.setAccountShares.mockRejectedValueOnce(
      new apiMocks.MageApiError("Partage refusé."),
    );
    const dialog = await openFoyer();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Gérer le partage" }),
    );
    const checkbox = await within(dialog).findByRole("checkbox", {
      name: /Sophie Martin/,
    });
    fireEvent.click(checkbox);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Enregistrer le partage" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Partage refusé.",
    );
    expect(apiMocks.getHouseholdOverview).toHaveBeenCalledTimes(1);
  });

  it("gère le focus, le piège de tabulation et la fermeture avec Échap", async () => {
    render(<HouseholdSettings />);
    const trigger = screen.getByRole("button", { name: "Ouvrir le foyer" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", {
      name: "Tableau de bord du foyer",
    });
    await within(dialog).findByText("Livret Partagé");
    expect(dialog.contains(document.activeElement)).toBe(true);

    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled])',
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
});
