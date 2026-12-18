import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  getBudgetHousehold: vi.fn(),
  createBudgetHousehold: vi.fn(),
  updateBudgetHousehold: vi.fn(),
  inviteToBudgetHousehold: vi.fn(),
  acceptBudgetHouseholdInvitation: vi.fn(),
  declineBudgetHouseholdInvitation: vi.fn(),
  cancelBudgetHouseholdInvitation: vi.fn(),
  removeBudgetHouseholdMember: vi.fn(),
  leaveBudgetHousehold: vi.fn(),
}));
const syncMocks = vi.hoisted(() => ({
  syncSavingsWithDatabase: vi.fn().mockResolvedValue(undefined),
  syncTricountWithDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({
    currentUser: "Romain",
    availableUsers: ["Romain", "Sophie", "Camille", "Lucas"],
  }),
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/savingsStorage", () => ({
  syncSavingsWithDatabase: syncMocks.syncSavingsWithDatabase,
}));
vi.mock("../../../src/utils/tricountStorage", () => ({
  syncTricountWithDatabase: syncMocks.syncTricountWithDatabase,
}));

import HouseholdManagerModal from "../../../src/components/HouseholdManagerModal";

const emptyState = {
  household: null,
  invitations: [],
  accounts: [
    { username: "Romain", displayName: "Romain" },
    { username: "Sophie", displayName: "Sophie" },
    { username: "Camille", displayName: "Camille" },
    { username: "Lucas", displayName: "Lucas" },
  ],
};

const createdFamilyState = {
  household: {
    id: "hh-family",
    name: "Foyer Martin",
    mode: "family",
    owner: "Romain",
    myRole: "owner",
    members: [
      { username: "Romain", displayName: "Romain", role: "owner", slotId: "person1" },
    ],
    invitations: [
      { id: "i1", username: "Sophie", mode: "family", status: "pending" },
      { id: "i2", username: "Camille", mode: "family", status: "pending" },
    ],
  },
  invitations: [],
  accounts: emptyState.accounts,
};

describe("HouseholdManagerModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    apiMocks.getBudgetHousehold.mockResolvedValue(emptyState);
    apiMocks.createBudgetHousehold.mockResolvedValue(createdFamilyState);
  });

  it("crée un foyer Famille avec 2 invités minimum", async () => {
    const onChanged = vi.fn();
    const onClose = vi.fn();
    render(
      <HouseholdManagerModal
        open
        initialMode="family"
        onClose={onClose}
        onChanged={onChanged}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Créer un foyer" })).toBeInTheDocument(),
    );
    expect(screen.getByText(/2 minimum/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sophie/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Créer le foyer et inviter" }),
    );
    expect(
      await screen.findByRole("alert"),
    ).toHaveTextContent(/au moins deux comptes/);
    expect(apiMocks.createBudgetHousehold).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Camille/ }));
    fireEvent.change(screen.getByPlaceholderText("Ex : Foyer Martin"), {
      target: { value: "Foyer Martin" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Créer le foyer et inviter" }),
    );

    await waitFor(() =>
      expect(apiMocks.createBudgetHousehold).toHaveBeenCalledWith({
        mode: "family",
        invite: ["Sophie", "Camille"],
        name: "Foyer Martin",
      }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await screen.findByText(/Mode Famille/)).toBeInTheDocument();
    expect(screen.getByText(/Invitations en attente/)).toBeInTheDocument();
  });

  it("limite le mode Couple à un seul invité et propose le passage en Famille", async () => {
    render(
      <HouseholdManagerModal
        open
        initialMode="couple"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    await waitFor(() =>
      expect(screen.getByText(/Inviter un compte \(1\)/)).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Sophie/ }));
    fireEvent.click(screen.getByRole("button", { name: /Camille/ }));
    // Un seul compte reste sélectionné en mode Couple.
    fireEvent.click(
      screen.getByRole("button", { name: "Créer le foyer et inviter" }),
    );
    await waitFor(() =>
      expect(apiMocks.createBudgetHousehold).toHaveBeenCalledWith({
        mode: "couple",
        invite: ["Camille"],
        name: undefined,
      }),
    );
  });

  it("affiche l'option Passer en mode Famille pour un foyer Couple", async () => {
    apiMocks.getBudgetHousehold.mockResolvedValue({
      household: {
        id: "hh-couple",
        name: "Foyer",
        mode: "couple",
        owner: "Romain",
        myRole: "owner",
        members: [
          { username: "Romain", displayName: "Romain", role: "owner", slotId: "person1" },
          { username: "Sophie", displayName: "Sophie", role: "member", slotId: "person2" },
        ],
        invitations: [],
      },
      invitations: [],
      accounts: emptyState.accounts,
    });
    apiMocks.updateBudgetHousehold.mockResolvedValue(createdFamilyState);
    render(
      <HouseholdManagerModal
        open
        initialMode="couple"
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    const switchButton = await screen.findByRole("button", {
      name: /Passer en mode Famille/,
    });
    fireEvent.click(switchButton);
    await waitFor(() =>
      expect(apiMocks.updateBudgetHousehold).toHaveBeenCalledWith("family"),
    );
  });
});
