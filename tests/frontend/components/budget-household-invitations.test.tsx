import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const apiMocks = vi.hoisted(() => ({
  getBudgetHousehold: vi.fn(),
  acceptBudgetHouseholdInvitation: vi.fn(),
  declineBudgetHouseholdInvitation: vi.fn(),
}));
const syncMocks = vi.hoisted(() => ({
  syncSavingsWithDatabase: vi.fn().mockResolvedValue(undefined),
  syncTricountWithDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Sophie", availableUsers: ["Romain", "Sophie"] }),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/savingsStorage", () => ({
  syncSavingsWithDatabase: syncMocks.syncSavingsWithDatabase,
}));
vi.mock("../../../src/utils/tricountStorage", () => ({
  syncTricountWithDatabase: syncMocks.syncTricountWithDatabase,
}));

import BudgetHouseholdInvitations from "../../../src/components/BudgetHouseholdInvitations";

const invitations = [
  {
    id: "inv-1",
    householdId: "hh-1",
    householdName: "Foyer Martin",
    username: "sophie",
    invitedBy: "Romain",
    inviterName: "Romain",
    mode: "couple",
    status: "pending",
    createdAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "inv-2",
    householdId: "hh-2",
    householdName: "Famille Durand",
    username: "sophie",
    invitedBy: "Camille",
    inviterName: "Camille",
    mode: "family",
    status: "pending",
    createdAt: "2026-12-02T00:00:00.000Z",
  },
];

const stateWithInvitations = {
  household: null,
  invitations,
  accounts: [],
};

describe("BudgetHouseholdInvitations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    apiMocks.getBudgetHousehold.mockResolvedValue(stateWithInvitations);
    apiMocks.declineBudgetHouseholdInvitation.mockResolvedValue({
      household: null,
      invitations: [],
      accounts: [],
    });
    apiMocks.acceptBudgetHouseholdInvitation.mockResolvedValue({
      household: null,
      invitations: [],
      accounts: [],
    });
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("affiche la bulle et permet de slider entre plusieurs invitations", async () => {
    render(<BudgetHouseholdInvitations />);

    await waitFor(() =>
      expect(screen.getByText(/Romain/)).toBeInTheDocument(),
    );
    expect(screen.getByTestId("budget-household-invitations")).toBeInTheDocument();
    expect(screen.getByText("1/2")).toBeInTheDocument();
    expect(screen.getByText(/Mode Couple|\(Couple\)/)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Invitation suivante" }),
    );
    expect(screen.getByText(/Camille/)).toBeInTheDocument();
    expect(screen.getByText("2/2")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Invitation précédente" }),
    );
    expect(screen.getByText(/Romain/)).toBeInTheDocument();

    // Refuser la première invitation retire la bulle quand il n'en reste plus.
    fireEvent.click(screen.getByRole("button", { name: /Refuser/ }));
    await waitFor(() =>
      expect(apiMocks.declineBudgetHouseholdInvitation).toHaveBeenCalledWith(
        "inv-1",
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByTestId("budget-household-invitations"),
      ).not.toBeInTheDocument(),
    );
  });

  it("masque les flèches quand il n'y a qu'une invitation", async () => {
    apiMocks.getBudgetHousehold.mockResolvedValue({
      household: null,
      invitations: [invitations[0]],
      accounts: [],
    });
    render(<BudgetHouseholdInvitations />);

    await waitFor(() =>
      expect(screen.getByText(/Romain/)).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Invitation précédente" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Invitation suivante" }),
    ).not.toBeInTheDocument();
  });
});
