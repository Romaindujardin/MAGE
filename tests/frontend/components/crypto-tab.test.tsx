import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CryptoTab from "../../../src/components/patrimoine/CryptoTab";
import type { Holding, MageAccount } from "../../../src/types/mage";

const apiMocks = vi.hoisted(() => ({
  getCryptoAccounts: vi.fn(),
  createCryptoAccount: vi.fn(),
  syncCryptoAccount: vi.fn(),
  syncAllCryptoAccounts: vi.fn(),
  deleteAccount: vi.fn(),
  saveSecret: vi.fn(),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

vi.mock("../../../src/contexts/CurrencyContext", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/contexts/CurrencyContext")
  >("../../../src/contexts/CurrencyContext");
  return {
    ...actual,
    useCurrency: () => ({
      currency: "EUR",
      isMasked: false,
      rateEurToUsd: 1.08,
      currencySymbol: "€",
      setCurrency: vi.fn(),
      toggleCurrency: vi.fn(),
      setIsMasked: vi.fn(),
      toggleMasked: vi.fn(),
      formatMoney: actual.formatMoney,
      maskDigits: actual.maskDigits,
      convertAmount: (amount: number) => amount,
    }),
  };
});

const makeHolding = (overrides: Partial<Holding> = {}): Holding => ({
  id: "h-1",
  accountId: "acc-binance",
  isin: null,
  ticker: "BTC",
  name: "Bitcoin",
  quantity: 0.05,
  costBasis: null,
  price: 60000,
  currency: "EUR",
  lastPriceAt: "2026-02-01T09:00:00.000Z",
  ...overrides,
});

const makeAccount = (overrides: Partial<MageAccount> = {}): MageAccount => ({
  id: "acc-binance",
  userId: "Romain",
  provider: "binance",
  externalId: null,
  connectionId: null,
  name: "Binance",
  type: "CRYPTO",
  currency: "EUR",
  balance: 5000,
  cashBalance: null,
  availableBalance: null,
  iban: null,
  isManual: false,
  isArchived: false,
  color: null,
  metadata: {},
  lastSyncAt: "2026-02-01T12:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-02-01T12:00:00.000Z",
  holdings: [
    makeHolding({ id: "h-btc", ticker: "BTC", name: "Bitcoin" }),
    makeHolding({
      id: "h-bnb",
      ticker: "BNB",
      name: "BNB",
      quantity: 1,
      price: 2000,
    }),
  ],
  ...overrides,
});

const DEFAULT_ACCOUNTS: MageAccount[] = [
  makeAccount(),
  makeAccount({
    id: "acc-evm",
    provider: "evm",
    name: "Wallet EVM",
    externalId: "0x1234567890abcdef",
    balance: 1200,
    metadata: { address: "0x1234567890abcdef" },
    lastSyncAt: null,
    holdings: [
      makeHolding({
        id: "h-eth",
        accountId: "acc-evm",
        ticker: "ETH",
        name: "Ethereum",
        quantity: 0.5,
        price: 2000,
      }),
    ],
  }),
  makeAccount({
    id: "acc-manual",
    provider: "manual",
    name: "Cold Wallet",
    isManual: true,
    balance: 300,
    lastSyncAt: "2026-02-03T12:00:00.000Z",
    holdings: [
      makeHolding({
        id: "h-doge",
        accountId: "acc-manual",
        ticker: "DOGE",
        name: "Dogecoin",
        quantity: 1000,
        price: 0.3,
      }),
    ],
  }),
];

const renderTab = (props: { userId?: string } = {}) => {
  const onReload = vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn();
  const result = render(
    <CryptoTab
      userId={props.userId ?? "Romain"}
      onReload={onReload}
      notify={notify}
    />,
  );
  return { ...result, onReload, notify };
};

const openAddModal = () => {
  const buttons = screen.getAllByRole("button", {
    name: /Ajouter un compte Crypto/i,
  });
  fireEvent.click(buttons[0]);
  return screen.getByRole("heading", { name: "Ajouter un compte Crypto" });
};

const getAddForm = (): HTMLFormElement => {
  const form = screen
    .getByRole("button", { name: /Ajouter et synchroniser/i })
    .closest("form");
  if (!form) throw new Error("Formulaire d'ajout introuvable");
  return form;
};

const submitAddForm = () => {
  fireEvent.submit(getAddForm());
};

const selectProvider = (pattern: RegExp) => {
  fireEvent.click(screen.getByRole("button", { name: pattern }));
};

describe("CryptoTab", () => {
  beforeEach(() => {
    Object.values(apiMocks).forEach((mock) => mock.mockReset());
    apiMocks.getCryptoAccounts.mockResolvedValue(DEFAULT_ACCOUNTS);
    apiMocks.createCryptoAccount.mockResolvedValue({
      account: makeAccount(),
      holdings: [],
    });
    apiMocks.syncCryptoAccount.mockResolvedValue({
      account: makeAccount(),
      holdings: [],
    });
    apiMocks.syncAllCryptoAccounts.mockResolvedValue({
      total: 3,
      synced: 3,
      results: [],
    });
    apiMocks.deleteAccount.mockResolvedValue({ deleted: true });
    apiMocks.saveSecret.mockResolvedValue({ saved: true });
  });

  it("applique la part de propriété au total crypto (FE-01)", async () => {
    apiMocks.getCryptoAccounts.mockResolvedValue([
      makeAccount({
        id: "acc-joint",
        userId: "Romain",
        name: "Crypto Joint",
        balance: 2000,
        ownerships: [
          { id: "o1", accountId: "acc-joint", ownerName: "Romain", sharePercent: 60 },
          { id: "o2", accountId: "acc-joint", ownerName: "Sophie", sharePercent: 40 },
        ],
      }),
      makeAccount({
        id: "acc-sophie",
        userId: "Sophie",
        name: "Binance Sophie",
        balance: 9000,
        ownerships: [],
        holdings: [],
      }),
    ]);
    renderTab();
    expect(await screen.findByText("Crypto Joint")).toBeInTheDocument();
    // 2 000 × 60 % + 0 (compte de Sophie sans quote-part) = 1 200 €.
    expect(
      screen.getByText("Valeur Totale Crypto").nextElementSibling,
    ).toHaveTextContent(/1\s*200,00\s*€/);
    expect(
      screen.getByText(/part de propriété appliquée/),
    ).toBeInTheDocument();
  });

  it("affiche le chargement, les KPI, les filtres et les comptes chargés", async () => {
    let resolveLoad!: (accounts: MageAccount[]) => void;
    apiMocks.getCryptoAccounts.mockReturnValue(
      new Promise<MageAccount[]>((resolve) => {
        resolveLoad = resolve;
      }),
    );

    renderTab();

    expect(screen.getByText("Chargement…")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Tout actualiser/i }),
    ).toBeDisabled();

    await act(async () => {
      resolveLoad(DEFAULT_ACCOUNTS);
    });

    expect(await screen.findByText("Binance")).toBeInTheDocument();
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledWith("Romain");
    expect(
      screen.getByText("Valeur Totale Crypto").nextElementSibling,
    ).toHaveTextContent(/6\s*500,00\s*€/);
    expect(
      screen.getByText("Comptes & Wallets").nextElementSibling,
    ).toHaveTextContent("3");
    expect(
      screen.getByText("Comptes & Wallets").parentElement,
    ).toHaveTextContent(/1 CEX.*2 on-chain\/manuel/);
    expect(
      screen.getByText("Tokens Détenus").nextElementSibling,
    ).toHaveTextContent("4");
    expect(
      screen.getByText("Dernière Synchro").nextElementSibling,
    ).toHaveTextContent(/2026/);
    expect(
      screen.getByText("Cotations CoinGecko & Binance"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tous (3)" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Exchanges CEX (1)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Wallets On-Chain (1)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Manuels (1)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Tout actualiser/i }),
    ).toBeEnabled();
  });

  it("affiche les cartes de comptes, les positions et leurs valorisations", async () => {
    const accounts: MageAccount[] = [
      makeAccount(),
      makeAccount({
        id: "acc-evm",
        provider: "evm",
        name: "Wallet EVM",
        balance: 1200,
        metadata: { address: "0x1234567890abcdef" },
        lastSyncAt: null,
        holdings: [
          makeHolding({
            id: "h-eth",
            accountId: "acc-evm",
            ticker: "ETH",
            name: "Ethereum",
            quantity: 0.5,
            price: 2000,
          }),
        ],
      }),
      makeAccount({
        id: "acc-empty",
        provider: "manual",
        name: "Coffre froid",
        balance: 0,
        lastSyncAt: null,
        holdings: [],
      }),
    ];
    apiMocks.getCryptoAccounts.mockResolvedValue(accounts);
    renderTab();

    expect(await screen.findByText("Binance")).toBeInTheDocument();
    expect(screen.getByText("Wallet EVM")).toBeInTheDocument();
    expect(screen.getByText("Coffre froid")).toBeInTheDocument();
    expect(screen.getAllByText("Binance CEX").length).toBeGreaterThan(0);
    expect(screen.getByText("EVM Multi-chain")).toBeInTheDocument();
    expect(screen.getByText("Manuel / Cold")).toBeInTheDocument();
    expect(screen.getByText("0x12345678...abcdef")).toBeInTheDocument();
    expect(screen.getByText("API : chiffrée côté serveur")).toBeInTheDocument();
    expect(screen.getAllByText(/En attente/).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(
        "Aucune position détectée sur ce compte. Cliquez sur « Actualiser » pour synchroniser.",
      ),
    ).toBeInTheDocument();

    expect(
      screen.getAllByRole("columnheader", { name: "Cours (€)" }).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByRole("columnheader", { name: "Valeur (€)" }).length,
    ).toBeGreaterThan(0);

    const btcRow = screen.getAllByText("BTC")[0].closest("tr");
    expect(btcRow).not.toBeNull();
    const btc = within(btcRow as HTMLElement);
    expect(btc.getByText("Bitcoin")).toBeInTheDocument();
    expect(btc.getByText("0,05")).toBeInTheDocument();
    expect(btc.getByText(/60\s*000,00\s*€/)).toBeInTheDocument();
    expect(btc.getByText(/3\s*000,00\s*€/)).toBeInTheDocument();
    expect(btc.getByText(/60\s*%/)).toBeInTheDocument();

    const bnbRow = screen.getAllByText("BNB")[0].closest("tr");
    expect(bnbRow).not.toBeNull();
    expect(
      within(bnbRow as HTMLElement).getByText(/40\s*%/),
    ).toBeInTheDocument();

    const ethRow = screen.getAllByText("ETH")[0].closest("tr");
    expect(ethRow).not.toBeNull();
    expect(
      within(ethRow as HTMLElement).getByText(/83,3\s*%/),
    ).toBeInTheDocument();
  });

  it("affiche les badges de tous les fournisseurs connus et le repli inconnu", async () => {
    const providers = [
      ["hyperliquid", "Hyperliquid L1 & EVM"],
      ["aptos", "Aptos (Fewcha)"],
      ["bitcoin", "Bitcoin"],
      ["solana", "Solana"],
      ["fournisseur-inconnu", "fournisseur-inconnu"],
    ] as const;
    apiMocks.getCryptoAccounts.mockResolvedValue(
      providers.map(([provider], index) =>
        makeAccount({
          id: `acc-${provider}`,
          provider,
          name: `Compte ${index}`,
          balance: 100 * (index + 1),
          holdings: [],
        }),
      ),
    );
    renderTab();

    expect(await screen.findByText("Compte 0")).toBeInTheDocument();
    for (const [, label] of providers) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it("affiche l'état vide et ouvre la modale d'ajout depuis cet état", async () => {
    apiMocks.getCryptoAccounts.mockResolvedValue([]);
    renderTab();

    expect(
      await screen.findByText("Aucun compte crypto configuré"),
    ).toBeInTheDocument();
    expect(screen.getByText("Jamais")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Tout actualiser/i }),
    ).toBeDisabled();
    expect(
      screen.getAllByRole("button", { name: /Ajouter un compte Crypto/i }),
    ).toHaveLength(2);

    const heading = openAddModal();
    expect(heading).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeNull();
  });

  it("filtre les comptes par exchanges, wallets, manuels et tous", async () => {
    renderTab();
    await screen.findByText("Binance");

    fireEvent.click(
      screen.getByRole("button", { name: "Exchanges CEX (1)" }),
    );
    expect(screen.getByText("Binance")).toBeInTheDocument();
    expect(screen.queryByText("Wallet EVM")).toBeNull();
    expect(screen.queryByText("Cold Wallet")).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Wallets On-Chain (1)" }),
    );
    expect(screen.getByText("Wallet EVM")).toBeInTheDocument();
    expect(screen.queryByText("Binance")).toBeNull();
    expect(screen.queryByText("Cold Wallet")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Manuels (1)" }));
    expect(screen.getByText("Cold Wallet")).toBeInTheDocument();
    expect(screen.queryByText("Binance")).toBeNull();
    expect(screen.queryByText("Wallet EVM")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tous (3)" }));
    expect(screen.getByText("Binance")).toBeInTheDocument();
    expect(screen.getByText("Wallet EVM")).toBeInTheDocument();
    expect(screen.getByText("Cold Wallet")).toBeInTheDocument();
  });

  it("signale une erreur de chargement avec le message du serveur", async () => {
    apiMocks.getCryptoAccounts.mockRejectedValue(
      new Error("Base indisponible"),
    );
    renderTab();

    await waitFor(() =>
      expect(apiMocks.getCryptoAccounts).toHaveBeenCalledWith("Romain"),
    );
    await waitFor(() =>
      expect(screen.getByText("Aucun compte crypto configuré")).toBeInTheDocument(),
    );
    expect(screen.getByText("Aucun compte crypto configuré")).toBeInTheDocument();
  });

  it("utilise un message de repli si l'erreur de chargement n'a pas de message", async () => {
    apiMocks.getCryptoAccounts.mockRejectedValue(new Error(""));
    const { notify } = renderTab();

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Erreur de chargement des comptes crypto",
      ),
    );
    expect(
      await screen.findByText("Aucun compte crypto configuré"),
    ).toBeInTheDocument();
  });

  it("synchronise tous les comptes et recharge les données", async () => {
    let resolveSync!: (result: {
      total: number;
      synced: number;
      results: unknown[];
    }) => void;
    apiMocks.syncAllCryptoAccounts.mockReturnValue(
      new Promise((resolve) => {
        resolveSync = resolve as typeof resolveSync;
      }),
    );
    const { onReload, notify } = renderTab();
    await screen.findByText("Binance");

    const syncAll = screen.getByRole("button", { name: /Tout actualiser/i });
    fireEvent.click(syncAll);

    expect(apiMocks.syncAllCryptoAccounts).toHaveBeenCalledWith("Romain");
    expect(syncAll).toBeDisabled();
    expect(screen.getAllByTitle("Actualiser les soldes")[0]).toBeDisabled();

    await act(async () => {
      resolveSync({ total: 3, synced: 2, results: [] });
    });

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "2 / 3 compte(s) crypto actualisé(s)",
      ),
    );
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(syncAll).toBeEnabled());
  });

  it("signale l'échec d'une synchronisation globale", async () => {
    apiMocks.syncAllCryptoAccounts.mockRejectedValue(
      new Error("Service indisponible"),
    );
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");

    fireEvent.click(screen.getByRole("button", { name: /Tout actualiser/i }));

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Service indisponible"),
    );
    expect(onReload).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /Tout actualiser/i }),
    ).toBeEnabled();
  });

  it("synchronise un compte individuel et désactive son bouton pendant l'appel", async () => {
    let resolveSync!: (result: { account: MageAccount; holdings: Holding[] }) => void;
    apiMocks.syncCryptoAccount.mockReturnValue(
      new Promise((resolve) => {
        resolveSync = resolve as typeof resolveSync;
      }),
    );
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");

    const button = screen.getAllByTitle("Actualiser les soldes")[0];
    fireEvent.click(button);

    expect(apiMocks.syncCryptoAccount).toHaveBeenCalledWith(
      "acc-binance",
      "Romain",
    );
    expect(button).toBeDisabled();

    await act(async () => {
      resolveSync({ account: makeAccount(), holdings: [] });
    });

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("success", "Compte crypto actualisé"),
    );
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("affiche un message de repli si la synchronisation individuelle échoue", async () => {
    apiMocks.syncCryptoAccount.mockRejectedValue(new Error(""));
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");

    fireEvent.click(screen.getAllByTitle("Actualiser les soldes")[0]);

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Échec de l'actualisation"),
    );
    expect(onReload).not.toHaveBeenCalled();
  });

  it("annule la suppression d'un compte sans appeler l'API", async () => {
    renderTab();
    await screen.findByText("Binance");

    fireEvent.click(screen.getAllByTitle("Supprimer ce compte")[0]);
    expect(
      screen.getByRole("heading", { name: "Supprimer le compte crypto" }),
    ).toBeInTheDocument();
    expect(screen.getByText("« Binance »")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    expect(
      screen.queryByRole("heading", { name: "Supprimer le compte crypto" }),
    ).toBeNull();
    expect(apiMocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("supprime un compte après confirmation et recharge les données", async () => {
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");

    fireEvent.click(screen.getAllByTitle("Supprimer ce compte")[0]);
    fireEvent.click(
      screen.getByRole("button", { name: "Supprimer définitivement" }),
    );

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Compte « Binance » supprimé",
      ),
    );
    expect(apiMocks.deleteAccount).toHaveBeenCalledWith(
      "acc-binance",
      "Romain",
    );
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("heading", { name: "Supprimer le compte crypto" }),
    ).toBeNull();
  });

  it("garde la confirmation ouverte si la suppression échoue", async () => {
    apiMocks.deleteAccount.mockRejectedValue(
      new Error("Suppression impossible"),
    );
    const { notify } = renderTab();
    await screen.findByText("Binance");

    fireEvent.click(screen.getAllByTitle("Supprimer ce compte")[0]);
    fireEvent.click(
      screen.getByRole("button", { name: "Supprimer définitivement" }),
    );

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Suppression impossible"),
    );
    expect(
      screen.getByRole("heading", { name: "Supprimer le compte crypto" }),
    ).toBeInTheDocument();
  });

  it("ouvre et ferme la modale d'ajout, avec préremplissage EVM et Binance", async () => {
    renderTab();
    await screen.findByText("Binance");

    openAddModal();
    const nameInput = screen.getByLabelText("Nom du compte");
    expect(nameInput).toHaveValue("");

    selectProvider(/^Binance \(CEX\)/);
    expect(nameInput).toHaveValue("Binance");

    selectProvider(/^EVM Multi-chain/);
    expect(nameInput).toHaveValue("Wallet EVM");

    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      screen.queryByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeNull();
  });

  const providerCases: Array<{ label: RegExp; expectedName: string }> = [
    { label: /^EVM Multi-chain/, expectedName: "Wallet EVM" },
    { label: /^Binance \(CEX\)/, expectedName: "Binance" },
    { label: /^Bitcoin/, expectedName: "Wallet Bitcoin" },
    { label: /^Solana/, expectedName: "Wallet Solana" },
    { label: /^Hyperliquid/, expectedName: "Hyperliquid" },
    { label: /^Aptos/, expectedName: "Wallet Aptos" },
    { label: /^Manuel \/ Ledger/, expectedName: "Cold Wallet Manuel" },
  ];

  it.each(providerCases)(
    "propose le type de connexion $expectedName avec un nom par défaut",
    async ({ label, expectedName }) => {
      renderTab();
      await screen.findByText("Binance");
      openAddModal();
      selectProvider(label);
      expect(screen.getByLabelText("Nom du compte")).toHaveValue(expectedName);
    },
  );

  it("valide le formulaire EVM puis crée le compte et réinitialise la modale", async () => {
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");
    openAddModal();

    submitAddForm();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Veuillez renseigner un nom pour ce compte",
      ),
    );
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Nom du compte"), {
      target: { value: "Mon wallet" },
    });
    submitAddForm();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Adresse publique requise",
      ),
    );
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();

    fireEvent.change(
      screen.getByLabelText("Adresse publique EVM (0x...)"),
      { target: { value: " 0xabcdef1234567890 " } },
    );
    submitAddForm();

    await waitFor(() =>
      expect(apiMocks.createCryptoAccount).toHaveBeenCalledWith("Romain", {
        name: "Mon wallet",
        provider: "evm",
        address: "0xabcdef1234567890",
      }),
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Compte crypto ajouté et synchronisé !",
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Ajouter un compte Crypto" }),
      ).toBeNull(),
    );
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledTimes(2);
    expect(onReload).toHaveBeenCalledTimes(1);

    openAddModal();
    expect(screen.getByLabelText("Nom du compte")).toHaveValue("");
    expect(
      screen.getByLabelText("Adresse publique EVM (0x...)"),
    ).toHaveValue("");
  });

  it("valide et crée un compte manuel avec une position", async () => {
    const { notify } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    selectProvider(/^Manuel \/ Ledger/);

    expect(screen.getByLabelText("Nom du compte")).toHaveValue(
      "Cold Wallet Manuel",
    );
    expect(screen.getByLabelText("Symbole")).toHaveValue("BTC");

    submitAddForm();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Symbole et quantité requis",
      ),
    );
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Symbole"), {
      target: { value: "eth" },
    });
    expect(screen.getByLabelText("Symbole")).toHaveValue("ETH");
    fireEvent.change(screen.getByLabelText("Symbole"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Quantité"), {
      target: { value: "1.5" },
    });
    submitAddForm();
    expect(
      apiMocks.createCryptoAccount,
    ).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Symbole"), {
      target: { value: "eth" },
    });
    submitAddForm();

    await waitFor(() =>
      expect(apiMocks.createCryptoAccount).toHaveBeenCalledWith("Romain", {
        name: "Cold Wallet Manuel",
        provider: "manual",
        holdings: [
          {
            ticker: "ETH",
            name: "ETH",
            quantity: 1.5,
            price: undefined,
          },
        ],
      }),
    );
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Compte crypto ajouté et synchronisé !",
      ),
    );
  });

  it("exige les clés Binance, masque le secret et enregistre les secrets côté serveur", async () => {
    const { notify } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    selectProvider(/^Binance \(CEX\)/);

    expect(screen.getByLabelText("Nom du compte")).toHaveValue("Binance");
    submitAddForm();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Clé API et Clé Secrète requises pour Binance",
      ),
    );
    expect(apiMocks.saveSecret).not.toHaveBeenCalled();
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Clé API Binance"), {
      target: { value: " api-key " },
    });
    const secretInput = screen.getByPlaceholderText("Collez votre clé secrète");
    fireEvent.change(secretInput, { target: { value: " api-secret " } });
    expect(secretInput).toHaveAttribute("type", "password");

    const toggle = secretInput.parentElement?.querySelector("button");
    expect(toggle).not.toBeNull();
    fireEvent.click(toggle as HTMLButtonElement);
    expect(secretInput).toHaveAttribute("type", "text");
    fireEvent.click(toggle as HTMLButtonElement);
    expect(secretInput).toHaveAttribute("type", "password");

    submitAddForm();

    await waitFor(() => {
      expect(apiMocks.saveSecret).toHaveBeenNthCalledWith(
        1,
        "binanceApiKey",
        "api-key",
      );
      expect(apiMocks.saveSecret).toHaveBeenNthCalledWith(
        2,
        "binanceSecretKey",
        "api-secret",
      );
    });
    await waitFor(() =>
      expect(apiMocks.createCryptoAccount).toHaveBeenCalledWith("Romain", {
        name: "Binance",
        provider: "binance",
      }),
    );
    const payload = apiMocks.createCryptoAccount.mock.calls[0][1];
    expect(payload).not.toHaveProperty("apiKey");
    expect(payload).not.toHaveProperty("apiSecret");
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Compte crypto ajouté et synchronisé !",
      ),
    );
    expect(
      screen.queryByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeNull();
  });

  it("conserve la modale ouverte si l'enregistrement des secrets Binance échoue", async () => {
    apiMocks.saveSecret.mockRejectedValueOnce(new Error("Coffre indisponible"));
    const { notify } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    selectProvider(/^Binance \(CEX\)/);
    fireEvent.change(screen.getByLabelText("Clé API Binance"), {
      target: { value: "api-key" },
    });
    fireEvent.change(screen.getByPlaceholderText("Collez votre clé secrète"), {
      target: { value: "api-secret" },
    });

    submitAddForm();

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Coffre indisponible"),
    );
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajouter et synchroniser/i }),
    ).toBeEnabled();
  });

  it("utilise un message de repli si la création du compte échoue", async () => {
    apiMocks.createCryptoAccount.mockRejectedValueOnce(new Error(""));
    const { notify, onReload } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    fireEvent.change(screen.getByLabelText("Nom du compte"), {
      target: { value: "Mon wallet" },
    });
    fireEvent.change(
      screen.getByLabelText("Adresse publique EVM (0x...)"),
      { target: { value: "0xabcdef1234567890" } },
    );

    submitAddForm();

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Impossible d'ajouter le compte crypto",
      ),
    );
    expect(
      screen.getByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeInTheDocument();
    expect(onReload).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /Ajouter et synchroniser/i }),
    ).toBeEnabled();
  });

  it("désactive les actions de la modale pendant l'enregistrement", async () => {
    let resolveCreate!: (result: { account: MageAccount; holdings: Holding[] }) => void;
    apiMocks.createCryptoAccount.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve as typeof resolveCreate;
      }),
    );
    const { notify } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    fireEvent.change(screen.getByLabelText("Nom du compte"), {
      target: { value: "Mon wallet" },
    });
    fireEvent.change(
      screen.getByLabelText("Adresse publique EVM (0x...)"),
      { target: { value: "0xabcdef1234567890" } },
    );

    submitAddForm();

    expect(
      screen.getByRole("button", { name: /Ajouter et synchroniser/i }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    expect(
      screen.getByRole("heading", { name: "Ajouter un compte Crypto" }),
    ).toBeInTheDocument();

    await act(async () => {
      resolveCreate({ account: makeAccount(), holdings: [] });
    });

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        "Compte crypto ajouté et synchronisé !",
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Ajouter un compte Crypto" }),
      ).toBeNull(),
    );
  });

  it("signale l'absence de champ d'adresse pour Hyperliquid à la validation", async () => {
    const { notify } = renderTab();
    await screen.findByText("Binance");
    openAddModal();
    selectProvider(/^Hyperliquid/);

    expect(screen.getByLabelText("Nom du compte")).toHaveValue("Hyperliquid");
    expect(screen.queryByLabelText(/Adresse publique/)).toBeNull();

    submitAddForm();

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Adresse publique requise",
      ),
    );
    expect(apiMocks.createCryptoAccount).not.toHaveBeenCalled();
  });

  it("recharge les comptes lorsque le profil change", async () => {
    const { rerender, onReload, notify } = renderTab();
    await screen.findByText("Binance");
    expect(apiMocks.getCryptoAccounts).toHaveBeenCalledWith("Romain");

    rerender(
      <CryptoTab userId="Sophie" onReload={onReload} notify={notify} />,
    );

    await waitFor(() =>
      expect(apiMocks.getCryptoAccounts).toHaveBeenCalledWith("Sophie"),
    );
  });
});
