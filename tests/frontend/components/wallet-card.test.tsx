import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WalletCard from "../../../src/components/WalletCard";
import type { Wallet, WalletAsset } from "../../../src/types";

const { getExplorerUrlMock } = vi.hoisted(() => ({
  getExplorerUrlMock: vi.fn(
    (address: string, blockchain: string) =>
      `https://explorer.test/${blockchain}/${address}`,
  ),
}));

vi.mock("../../../src/utils/blockchainService", () => ({
  getExplorerUrl: getExplorerUrlMock,
}));

const makeAsset = (overrides: Partial<WalletAsset> = {}): WalletAsset => ({
  symbol: "ETH",
  name: "Ethereum",
  balance: 2.5,
  decimals: 18,
  blockchain: "ethereum",
  value: 2500,
  ...overrides,
});

const makeWallet = (overrides: Partial<Wallet> = {}): Wallet => ({
  id: "wallet-1",
  name: "Mon portefeuille",
  address: "0x742d35Cc6493C0532a588d0e51D7AC44e0E2b48F",
  walletType: "metamask",
  blockchains: ["ethereum", "polygon"],
  assets: [
    makeAsset(),
    makeAsset({
      symbol: "BTC",
      name: "Bitcoin",
      balance: 0.1,
      blockchain: "bsc",
      value: 1000,
    }),
    makeAsset({
      symbol: "USDC",
      name: "USD Coin",
      balance: 500,
      blockchain: "polygon",
      value: 500,
      isHidden: true,
    }),
  ],
  nfts: [
    {
      symbol: "MAGE",
      name: "Mage #7",
      balance: 1,
      decimals: 0,
      blockchain: "ethereum",
      value: 500,
      nftData: {
        collection: "Mages",
        permalink: "https://opensea.io/assets/mage/7",
        traits: [],
      },
    },
  ],
  totalValue: 4000,
  lastUpdated: "2026-01-10T12:00:00.000Z",
  addedAt: "2026-01-01T12:00:00.000Z",
  ...overrides,
});

const renderCard = (wallet = makeWallet(), props: Record<string, unknown> = {}) => {
  const handlers = {
    onUpdate: vi.fn(),
    onDelete: vi.fn(),
    onRefresh: vi.fn(),
    onToggleAssetVisibility: vi.fn(),
    onToggleNftVisibility: vi.fn(),
  };
  const result = render(<WalletCard wallet={wallet} {...handlers} {...props} />);
  return { ...result, ...handlers };
};

describe("WalletCard", () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("affiche le nom, les blockchains, l'adresse abrégée et la valeur totale", () => {
    renderCard();
    expect(
      screen.getByRole("heading", { name: "Mon portefeuille" }),
    ).toBeInTheDocument();
    expect(screen.getByText("ETHEREUM")).toBeInTheDocument();
    expect(screen.getByText("POLYGON")).toBeInTheDocument();
    expect(screen.getByText("0x742d...b48F")).toBeInTheDocument();
    // 2500 + 1000 + NFT 500 ; l'asset masqué (500) est exclu.
    expect(screen.getByText("4.00K €")).toBeInTheDocument();
    expect(screen.getByText("Assets (2)")).toBeInTheDocument();
  });

  it("formate les montants en millions et sans séparateur de milliers", () => {
    const { rerender } = render(
      <WalletCard
        wallet={makeWallet({
          assets: [makeAsset({ value: 1_250_000 })],
          nfts: [],
        })}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
        onToggleAssetVisibility={vi.fn()}
      />,
    );
    expect(screen.getByText("1.25M €")).toBeInTheDocument();

    rerender(
      <WalletCard
        wallet={makeWallet({ assets: [makeAsset({ value: 250 })], nfts: [] })}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        onRefresh={vi.fn()}
        onToggleAssetVisibility={vi.fn()}
      />,
    );
    expect(screen.getByText("250.00 €")).toBeInTheDocument();
  });

  it("appelle les actions actualiser, modifier et supprimer", () => {
    const { onRefresh, onUpdate, onDelete } = renderCard();
    const wallet = makeWallet();

    fireEvent.click(screen.getByTitle("Actualiser"));
    expect(onRefresh).toHaveBeenCalledWith(wallet);

    fireEvent.click(screen.getByTitle("Modifier"));
    expect(onUpdate).toHaveBeenCalledWith(wallet);

    fireEvent.click(screen.getByTitle("Supprimer"));
    expect(onDelete).toHaveBeenCalledWith("wallet-1");
  });

  it("désactive le bouton d'actualisation pendant le chargement", () => {
    const { onRefresh } = renderCard(makeWallet(), { isLoading: true });
    const button = screen.getByTitle("Actualiser");
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("copie l'adresse et affiche une confirmation temporaire", async () => {
    vi.useFakeTimers();
    renderCard();
    await act(async () => {
      fireEvent.click(screen.getByTitle("Copier l'adresse"));
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      "0x742d35Cc6493C0532a588d0e51D7AC44e0E2b48F",
    );
    expect(screen.getByText("Adresse copiée!")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByText("Adresse copiée!")).toBeNull();
  });

  it("ouvre l'explorateur de la première blockchain", () => {
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    renderCard();
    fireEvent.click(screen.getByTitle("Voir sur l'explorateur"));
    expect(getExplorerUrlMock).toHaveBeenCalledWith(
      "0x742d35Cc6493C0532a588d0e51D7AC44e0E2b48F",
      "ethereum",
    );
    expect(openSpy).toHaveBeenCalledWith(
      "https://explorer.test/ethereum/0x742d35Cc6493C0532a588d0e51D7AC44e0E2b48F",
      "_blank",
    );
  });

  it("déplie les assets visibles et appelle le masquage avec l'index d'origine", () => {
    const { onToggleAssetVisibility } = renderCard();
    fireEvent.click(screen.getByText("Assets (2)"));
    expect(screen.getByText("Ethereum")).toBeInTheDocument();
    expect(screen.getByText("Bitcoin")).toBeInTheDocument();
    expect(screen.queryByText("USD Coin")).toBeNull();

    const hideButtons = screen.getAllByTitle("Masquer l'asset");
    expect(hideButtons).toHaveLength(2);
    fireEvent.click(hideButtons[1]);
    expect(onToggleAssetVisibility).toHaveBeenCalledWith("wallet-1", 1);
  });

  it("affiche les assets masqués et permet de les rendre visibles", () => {
    const { onToggleAssetVisibility } = renderCard();
    fireEvent.click(screen.getByText("Assets (2)"));
    expect(screen.queryByText("USD Coin")).toBeNull();

    fireEvent.click(screen.getByText("Afficher les assets masqués (1)"));
    expect(screen.getByText("USD Coin")).toBeInTheDocument();
    expect(screen.getByText("MASQUÉ")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Rendre l'asset visible"));
    expect(onToggleAssetVisibility).toHaveBeenCalledWith("wallet-1", 2);

    fireEvent.click(screen.getByText("Masquer les assets masqués"));
    expect(screen.queryByText("USD Coin")).toBeNull();
  });

  it("affiche un état vide sans aucun asset", () => {
    renderCard(makeWallet({ assets: [], nfts: [] }));
    fireEvent.click(screen.getByText("Assets (0)"));
    expect(screen.getByText("Aucun asset trouvé")).toBeInTheDocument();
    expect(screen.queryByText(/NFTs \(/)).toBeNull();
  });

  it("déplie les NFTs et transmet la visibilité avec l'index", () => {
    const { onToggleNftVisibility } = renderCard();
    fireEvent.click(screen.getByText("NFTs (1)"));
    expect(screen.getByRole("heading", { name: "Mage #7" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Masquer" }));
    expect(onToggleNftVisibility).toHaveBeenCalledWith("wallet-1", 0);
  });

  it("n'affiche pas le bouton de visibilité NFT sans callback", () => {
    renderCard(makeWallet(), { onToggleNftVisibility: undefined });
    fireEvent.click(screen.getByText("NFTs (1)"));
    expect(screen.getByRole("heading", { name: "Mage #7" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Masquer" })).toBeNull();
  });

  it("masque l'adresse et affiche un message pour un wallet Binance", () => {
    renderCard(makeWallet({ walletType: "binance", address: "" }));
    expect(screen.getByText("Compte connecté via API Binance")).toBeInTheDocument();
    expect(screen.queryByTitle("Copier l'adresse")).toBeNull();
  });

  it("signale une migration requise quand les blockchains sont vides", () => {
    renderCard(makeWallet({ blockchains: [] }));
    expect(screen.getByText("MIGRATION REQUISE")).toBeInTheDocument();
  });
});
