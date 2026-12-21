import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AccountsTab from "../../../src/components/patrimoine/AccountsTab";
import type { Holding, MageAccount } from "../../../src/types/mage";

const { useUserMock, apiMocks, tricountMocks } = vi.hoisted(() => ({
  useUserMock: vi.fn(),
  apiMocks: {
    createAccount: vi.fn(),
    createHolding: vi.fn(),
    deleteAccount: vi.fn(),
    deleteHolding: vi.fn(),
    getHoldings: vi.fn(),
    getTransactions: vi.fn(),
    refreshPrices: vi.fn(),
    setOwnership: vi.fn(),
    syncAccount: vi.fn(),
    updateAccount: vi.fn(),
  },
  tricountMocks: {
    addOrUpdateExpense: vi.fn(),
    addOrUpdateIncome: vi.fn(),
    deleteExpense: vi.fn(),
    deleteIncome: vi.fn(),
    getStoredExpenses: vi.fn(() => []),
    getStoredIncomes: vi.fn(() => []),
    isPlacementPocket: vi.fn(() => false),
    syncTricountWithDatabase: vi.fn(() => Promise.resolve()),
  },
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/tricountStorage", () => tricountMocks);
vi.mock("../../../src/utils/savingsStorage", () => ({
  getSavingsStrategy: vi.fn(() => ({
    household: {
      person1: { id: "person1", name: "Romain" },
      person2: { id: "person2", name: "Sophie" },
    },
    pockets: [],
  })),
}));

const makeAccount = (overrides: Partial<MageAccount> = {}): MageAccount => ({
  id: "acc-1",
  userId: "Romain",
  provider: "manual",
  externalId: null,
  connectionId: null,
  name: "Livret A",
  type: "CHECKING",
  currency: "EUR",
  balance: 5000,
  cashBalance: null,
  availableBalance: null,
  iban: "FR7612345678901234567890123",
  isManual: true,
  isArchived: false,
  color: "#c8a55e",
  metadata: {},
  lastSyncAt: "2026-02-01T10:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
  ...overrides,
});

const accounts: MageAccount[] = [
  makeAccount(),
  makeAccount({
    id: "acc-pea",
    name: "PEA Bourso",
    type: "PEA",
    provider: "bourso-sidecar",
    connectionId: "conn-1",
    isManual: false,
    balance: 12000,
    cashBalance: 300,
    iban: null,
    ownerships: [
      { id: "own-1", accountId: "acc-pea", ownerName: "Romain", sharePercent: 60 },
      { id: "own-2", accountId: "acc-pea", ownerName: "Sophie", sharePercent: 40 },
    ],
  }),
  makeAccount({
    id: "acc-loan",
    name: "Prêt immobilier",
    type: "LOAN",
    balance: 200000,
    connectionId: "conn-2",
    isManual: false,
    iban: null,
  }),
  makeAccount({
    id: "acc-archived",
    name: "Ancien compte USD",
    currency: "USD",
    balance: 100,
    isArchived: true,
    iban: null,
  }),
];

const holding: Holding = {
  id: "hold-1",
  accountId: "acc-pea",
  isin: "FR0000121014",
  ticker: "MC.PA",
  name: "LVMH",
  quantity: 2,
  price: 600,
  value: 1200,
  currency: "EUR",
  lastPriceAt: "2026-02-01T10:00:00.000Z",
} as Holding;

const renderTab = (props: Partial<React.ComponentProps<typeof AccountsTab>> = {}) => {
  const onReload = vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn();
  useUserMock.mockReturnValue({
    currentUser: "Romain",
    availableUsers: ["Romain", "Sophie"],
  });
  const result = render(
    <AccountsTab
      userId="Romain"
      accounts={accounts}
      holdings={[holding]}
      fxRates={{ USD: 0.9 }}
      onReload={onReload}
      notify={notify}
      {...props}
    />,
  );
  return { ...result, onReload, notify };
};

describe("AccountsTab", () => {
  beforeEach(() => {
    useUserMock.mockReset();
    useUserMock.mockReturnValue({
      currentUser: "Romain",
      availableUsers: ["Romain", "Sophie"],
    });
    Object.values(apiMocks).forEach((mock) => mock.mockReset());
    Object.values(tricountMocks).forEach((mock) => mock.mockReset());
    tricountMocks.getStoredExpenses.mockReturnValue([]);
    tricountMocks.getStoredIncomes.mockReturnValue([]);
    // Garde la synchronisation Tricount en attente : évite une mise à jour
    // d'état asynchrone hors act() après la fin d'un test.
    tricountMocks.syncTricountWithDatabase.mockReturnValue(new Promise(() => {}));
    tricountMocks.isPlacementPocket.mockReturnValue(false);
    apiMocks.createAccount.mockResolvedValue({});
    apiMocks.updateAccount.mockResolvedValue({});
    apiMocks.deleteAccount.mockResolvedValue({});
    apiMocks.getHoldings.mockResolvedValue([holding]);
    apiMocks.syncAccount.mockResolvedValue({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("affiche l'en-tête, le total converti et les badges des comptes", () => {
    renderTab();
    expect(
      screen.getByRole("heading", { name: "Comptes normalisés" }),
    ).toBeInTheDocument();
    expect(screen.getByText("4 comptes affichés")).toBeInTheDocument();
    // 5 000 + 12 000 × 60 % (PEA partagé) − 200 000 + 100 × 0,9 = −187 710 €.
    expect(screen.getByText(/187\s?710,00\s?€/)).toBeInTheDocument();
    expect(screen.getAllByText("Manuel").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Connecté").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Sidecar BoursoBank")).toBeInTheDocument();
    expect(screen.getByText("Dette")).toBeInTheDocument();
    expect(screen.getByText("Archivé")).toBeInTheDocument();
    expect(screen.getByText(/FR76…0123/)).toBeInTheDocument();
  });

  it("calcule le total sur la part de propriété du profil (FE-01)", () => {
    renderTab({
      accounts: [
        makeAccount({ id: "acc-own", userId: "Romain", balance: 1000 }),
        makeAccount({
          id: "acc-joint",
          userId: "Romain",
          balance: 2000,
          ownerships: [
            { id: "o1", accountId: "acc-joint", ownerName: "Romain", sharePercent: 40 },
            { id: "o2", accountId: "acc-joint", ownerName: "Sophie", sharePercent: 60 },
          ],
        }),
        makeAccount({
          id: "acc-sophie",
          userId: "Sophie",
          name: "Compte de Sophie",
          balance: 5000,
        }),
      ],
    });
    // 1 000 + 2 000 × 40 % + 0 (compte de Sophie sans quote-part) = 1 800 €.
    expect(screen.getByText(/1\s?800,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText("3 comptes affichés")).toBeInTheDocument();
    expect(
      screen.getByText("Total de ma part (comptes affichés)"),
    ).toBeInTheDocument();
  });

  it("filtre les comptes manuels, connectés et tous", () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: "Manuels" }));
    expect(screen.getByText("2 comptes affichés")).toBeInTheDocument();
    expect(screen.queryByText("PEA Bourso")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Connectés" }));
    expect(screen.getByText("2 comptes affichés")).toBeInTheDocument();
    expect(screen.getByText("PEA Bourso")).toBeInTheDocument();
    expect(screen.getByText("Prêt immobilier")).toBeInTheDocument();
    expect(screen.queryByText("Livret A")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tous" }));
    expect(screen.getByText("4 comptes affichés")).toBeInTheDocument();
  });

  it("affiche l'état vide et ouvre la création depuis cet état", () => {
    renderTab({ accounts: [] });
    expect(screen.getByText("Aucun compte")).toBeInTheDocument();
    expect(
      screen.getByText(/Ajoutez un compte manuel/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Ajouter un compte/ }));
    expect(
      screen.getByRole("heading", { name: "Ajouter un compte manuel" }),
    ).toBeInTheDocument();
  });

  it("déplie un compte et affiche les détails, parts et actions disponibles", () => {
    renderTab();
    fireEvent.click(screen.getByText("Livret A"));
    expect(screen.getByText("Fournisseur")).toBeInTheDocument();
    expect(screen.getByText("manual")).toBeInTheDocument();
    expect(screen.getAllByText(/synchronisé le/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /Modifier/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Supprimer/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Parts/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Positions/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Actualiser/ })).toBeNull();
  });

  it("masque les actions d'écriture pour un compte partagé non possédé (SEC-01)", () => {
    const shared = makeAccount({
      id: "acc-shared",
      userId: "Sophie",
      name: "PEA partagé",
      type: "PEA",
      provider: "bourso-sidecar",
      connectionId: "conn-shared",
      isManual: false,
      iban: null,
      ownerships: [
        { id: "own-s", accountId: "acc-shared", ownerName: "Sophie", sharePercent: 100 },
      ],
    });
    renderTab({ accounts: [shared], holdings: [holding] });
    fireEvent.click(screen.getByText("PEA partagé"));
    expect(
      screen.getByText(
        "Compte partagé en lecture seule : seul le propriétaire peut le modifier.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Modifier/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Supprimer/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Parts/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Positions/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Actualiser/ })).toBeNull();
  });

  it("propose uniquement des profils connus dans la modale des parts", () => {
    renderTab();
    fireEvent.click(screen.getByText("PEA Bourso"));
    fireEvent.click(screen.getByRole("button", { name: /Parts/ }));
    expect(screen.queryByPlaceholderText("Romain, Sophie…")).toBeNull();
    const ownerSelect = screen.getByDisplayValue("Romain");
    expect(ownerSelect.tagName).toBe("SELECT");
    const optionValues = Array.from(
      ownerSelect.querySelectorAll("option"),
    ).map((option) => option.value);
    expect(optionValues).toEqual(["", "Romain", "Sophie"]);
  });

  it("affiche les actions investissement et les parts du PEA", () => {
    renderTab();
    fireEvent.click(screen.getByText("PEA Bourso"));
    expect(
      screen.getByRole("button", { name: /Positions \(1\)/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Actualiser/ })).toBeInTheDocument();
    expect(screen.getByText("Romain 60 %")).toBeInTheDocument();
    expect(screen.getByText("Sophie 40 %")).toBeInTheDocument();
    expect(screen.getByText(/liquidités/)).toBeInTheDocument();
  });

  it("n'affiche pas les actions manuelles pour un prêt ou un bien immobilier", () => {
    renderTab();
    fireEvent.click(screen.getByText("Prêt immobilier"));
    expect(
      screen.getByText(
        "Dette, modification et suppression gérées depuis l'onglet Prêts.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Modifier/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Supprimer/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Actualiser/ })).toBeNull();
  });

  it("crée un compte manuel avec type investissement et liquidités", async () => {
    const { onReload, notify } = renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^Compte$/ }));

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByText("Le nom du compte est requis.")).toBeInTheDocument();
    expect(apiMocks.createAccount).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByPlaceholderText("Livret A, PEA, compte courant…"),
      { target: { value: "  PEA test  " } },
    );
    const selects = screen.getAllByRole("combobox");
    fireEvent.change(selects[0], { target: { value: "PEA" } });
    expect(screen.getByText("Dont liquidités")).toBeInTheDocument();
    const numericInputs = screen.getAllByPlaceholderText("0,00");
    fireEvent.change(numericInputs[0], { target: { value: "1000,50" } });
    fireEvent.change(numericInputs[1], { target: { value: "50,25" } });

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    await waitFor(() =>
      expect(apiMocks.createAccount).toHaveBeenCalledWith("Romain", {
        name: "PEA test",
        type: "PEA",
        balance: 1000.5,
        cash_balance: 50.25,
        currency: "EUR",
      }),
    );
    expect(onReload).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("success", "Compte ajouté.");
    expect(
      screen.queryByRole("heading", { name: "Ajouter un compte manuel" }),
    ).toBeNull();
  });

  it("affiche l'erreur de création et garde la modale ouverte", async () => {
    apiMocks.createAccount.mockRejectedValue(new Error("Doublon interdit"));
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /^Compte$/ }));
    fireEvent.change(
      screen.getByPlaceholderText("Livret A, PEA, compte courant…"),
      { target: { value: "Doublon" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(await screen.findByText("Doublon interdit")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Ajouter un compte manuel" }),
    ).toBeInTheDocument();
  });

  it("modifie un compte existant", async () => {
    const { onReload, notify } = renderTab();
    fireEvent.click(screen.getByText("Livret A"));
    fireEvent.click(screen.getByRole("button", { name: /Modifier/ }));
    expect(
      screen.getByRole("heading", { name: "Modifier le compte" }),
    ).toBeInTheDocument();

    const nameInput = screen.getByDisplayValue("Livret A");
    fireEvent.change(nameInput, { target: { value: "Livret A boosté" } });
    const balanceInput = screen.getByDisplayValue("5000");
    fireEvent.change(balanceInput, { target: { value: "5123,45" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.updateAccount).toHaveBeenCalledWith("acc-1", "Romain", {
        name: "Livret A boosté",
        type: "CHECKING",
        balance: 5123.45,
        cash_balance: null,
      }),
    );
    expect(onReload).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("success", "Compte mis à jour.");
  });

  it("supprime un compte après confirmation", async () => {
    const { onReload, notify } = renderTab();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByText("Livret A"));
    fireEvent.click(screen.getByRole("button", { name: /Supprimer/ }));
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.stringContaining("Supprimer le compte « Livret A »"),
    );
    await waitFor(() =>
      expect(apiMocks.deleteAccount).toHaveBeenCalledWith("acc-1", "Romain"),
    );
    expect(onReload).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("success", "Compte supprimé.");
  });

  it("ne supprime pas si la confirmation est annulée", () => {
    renderTab();
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByText("Livret A"));
    fireEvent.click(screen.getByRole("button", { name: /Supprimer/ }));
    expect(apiMocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("signale l'échec de suppression", async () => {
    apiMocks.deleteAccount.mockRejectedValue(new Error("Suppression bloquée"));
    const { notify } = renderTab();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByText("Livret A"));
    fireEvent.click(screen.getByRole("button", { name: /Supprimer/ }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Suppression bloquée"),
    );
  });

  it("synchronise un compte connecté", async () => {
    const { onReload, notify } = renderTab();
    fireEvent.click(screen.getByText("PEA Bourso"));
    fireEvent.click(screen.getByRole("button", { name: /Actualiser/ }));
    await waitFor(() =>
      expect(apiMocks.syncAccount).toHaveBeenCalledWith("acc-pea", "Romain"),
    );
    expect(onReload).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      "success",
      expect.stringContaining("synchronisé"),
    );
  });

  it("ouvre le modal Positions et charge les positions du compte", async () => {
    renderTab();
    fireEvent.click(screen.getByText("PEA Bourso"));
    fireEvent.click(screen.getByRole("button", { name: /Positions \(1\)/ }));
    await waitFor(() =>
      expect(apiMocks.getHoldings).toHaveBeenCalledWith("acc-pea", "Romain"),
    );
    expect(await screen.findByText("LVMH")).toBeInTheDocument();
    expect(screen.getByText(/FR0000121014/)).toBeInTheDocument();
  });

  it("ouvre l'import CSV depuis l'en-tête", () => {
    renderTab();
    fireEvent.click(screen.getByRole("button", { name: /Importer CSV/ }));
    expect(
      screen.getByText("Importation CSV — Compte & Portefeuille"),
    ).toBeInTheDocument();
  });

  it("ouvre le modal de transactions d'un compte courant", async () => {
    apiMocks.getTransactions.mockResolvedValue([
      {
        id: "tx-1",
        accountId: "acc-1",
        provider: "manual",
        externalId: null,
        date: "2026-02-01",
        valueDate: null,
        amount: -42.5,
        currency: "EUR",
        label: "Courses",
        counterparty: null,
        category: "Alimentation",
        pending: false,
        isTransfer: false,
      },
    ]);
    renderTab();
    fireEvent.click(screen.getByText("Livret A"));
    fireEvent.click(screen.getByRole("button", { name: /Transactions/ }));
    await waitFor(() =>
      expect(apiMocks.getTransactions).toHaveBeenCalledWith("acc-1", "Romain", {
        limit: 500,
      }),
    );
    expect(await screen.findByText("Courses")).toBeInTheDocument();
    expect(screen.getByText(/42,50/)).toBeInTheDocument();
  });
});
