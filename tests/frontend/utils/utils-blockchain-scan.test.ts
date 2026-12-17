import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cryptoMocks = vi.hoisted(() => ({
  getCryptoBySymbol: vi.fn(),
}));
const openSeaMocks = vi.hoisted(() => ({
  getNFTsForAddress: vi.fn(),
  getCollectionFloorPrice: vi.fn(),
  getNFTValue: vi.fn(),
}));

vi.mock("../../../src/utils/cryptoDatabase", () => cryptoMocks);
vi.mock("../../../src/utils/openSeaService", () => openSeaMocks);

import {
  createWallet,
  scanWalletAssets,
  updateWallet,
} from "../../../src/utils/blockchainService";

const ADDRESS = "0x" + "a".repeat(40);
const PRICES: Record<string, number> = {
  ETH: 2000,
  BNB: 600,
  MATIC: 1,
  AVAX: 30,
};

const jsonResponse = (body: unknown) =>
  ({
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

describe("blockchainService — scan et wallets", () => {
  const fetchMock = vi.fn();

  const installScanFetch = () => {
    fetchMock.mockImplementation(async (input: any) => {
      const url = String(input);
      if (url.includes("/api/mage/market/coingecko")) {
        return jsonResponse({
          "0xtoken": { eur: 2 },
          "0xToken": { eur: 2 },
        });
      }
      const parsed = new URL(url, "http://localhost");
      const action = parsed.searchParams.get("action");
      const chainId = parsed.searchParams.get("chainid");
      if (action === "balance") {
        return jsonResponse({ status: "1", result: "1000000000000000000" });
      }
      if (action === "tokentx") {
        if (chainId === "1") {
          return jsonResponse({
            status: "1",
            result: [
              {
                contractAddress: "0xToken",
                tokenSymbol: "USDC",
                tokenName: "USD Coin",
                tokenDecimal: "6",
              },
            ],
          });
        }
        return jsonResponse({ status: "1", result: [] });
      }
      if (action === "tokenbalance") {
        return jsonResponse({ status: "1", result: "2000000" });
      }
      return jsonResponse({ status: "0", result: "NOTOK" });
    });
  };

  const runScan = async <T>(promise: Promise<T>): Promise<T> => {
    await vi.runAllTimersAsync();
    return promise;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    installScanFetch();
    cryptoMocks.getCryptoBySymbol.mockImplementation((symbol: string) => {
      const price = PRICES[symbol];
      return price != null
        ? { id: symbol.toLowerCase(), symbol: symbol.toLowerCase(), current_price: price }
        : undefined;
    });
    openSeaMocks.getNFTsForAddress.mockResolvedValue([
      {
        name: "Mage NFT #1",
        collection: "mage",
        token_id: "1",
        contract: "0xNFT",
        image_url: "https://img.test/1.png",
        opensea_url: "https://opensea.test/1",
        traits: [{ trait_type: "Rare", value: "Oui" }],
      },
    ]);
    openSeaMocks.getCollectionFloorPrice.mockResolvedValue(2);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("scanne les six blockchains, les tokens ERC-20 et les NFTs", async () => {
    const result = await runScan(scanWalletAssets(ADDRESS, "Romain"));

    expect(result.blockchains).toEqual([
      "ethereum",
      "bsc",
      "polygon",
      "arbitrum",
      "optimism",
      "avalanche",
    ]);
    expect(result.assets).toHaveLength(7);
    const ethereum = result.assets.find(
      (a) => a.symbol === "ETH" && a.blockchain === "ethereum",
    );
    expect(ethereum).toMatchObject({
      name: "Ethereum",
      balance: 1,
      decimals: 18,
      price: 2000,
      value: 2000,
    });
    expect(
      result.assets.find((a) => a.symbol === "BNB")?.value,
    ).toBe(600);
    expect(
      result.assets.find((a) => a.symbol === "MATIC")?.value,
    ).toBe(1);
    expect(
      result.assets.find((a) => a.symbol === "AVAX")?.value,
    ).toBe(30);
    const usdc = result.assets.find((a) => a.symbol === "USDC");
    expect(usdc).toMatchObject({
      name: "USD Coin",
      balance: 2,
      decimals: 6,
      contractAddress: "0xToken",
      blockchain: "ethereum",
      price: 2,
      value: 4,
    });

    expect(result.nfts).toHaveLength(1);
    expect(result.nfts[0]).toMatchObject({
      symbol: "NFT",
      name: "Mage NFT #1",
      balance: 1,
      decimals: 0,
      blockchain: "ethereum",
      contractAddress: "0xNFT",
      tokenId: "1",
      isNFT: true,
      price: 4000,
      value: 4000,
      logo: "https://img.test/1.png",
      nftData: {
        collection: "mage",
        permalink: "https://opensea.test/1",
        traits: [{ trait_type: "Rare", value: "Oui" }],
      },
    });
    expect(openSeaMocks.getNFTsForAddress).toHaveBeenCalledWith(
      ADDRESS,
      "Romain",
    );
    expect(openSeaMocks.getCollectionFloorPrice).toHaveBeenCalledWith(
      "mage",
      "Romain",
    );
    expect(
      fetchMock.mock.calls.some((call) =>
        String(call[0]).includes("action=tokenbalance"),
      ),
    ).toBe(true);
  });

  it("crée un wallet complet à partir du scan", async () => {
    const wallet = await runScan(
      createWallet("Mon wallet", ADDRESS, "metamask", "Romain"),
    );
    expect(wallet).toMatchObject({
      name: "Mon wallet",
      address: ADDRESS,
      walletType: "metamask",
      blockchains: [
        "ethereum",
        "bsc",
        "polygon",
        "arbitrum",
        "optimism",
        "avalanche",
      ],
    });
    expect(wallet.id).toBeTruthy();
    expect(wallet.lastUpdated).toBeTruthy();
    expect(wallet.addedAt).toBeTruthy();
    expect(wallet.assets).toHaveLength(7);
    expect(wallet.nfts).toHaveLength(1);
    // 6 actifs natifs + 1 token = 6635 €, plus 4000 € de NFT.
    expect(wallet.totalValue).toBe(10635);
  });

  it("met à jour un wallet en préservant les actifs cachés et en excluant leur valeur", async () => {
    const existing = {
      id: "w1",
      name: "Mon wallet",
      address: ADDRESS,
      walletType: "metamask",
      blockchains: ["ethereum"],
      assets: [
        {
          symbol: "ETH",
          name: "Ethereum",
          balance: 5,
          decimals: 18,
          blockchain: "ethereum",
          value: 100,
          price: 999,
          isHidden: true,
        },
        {
          symbol: "OLD",
          name: "Ancien actif",
          balance: 10,
          decimals: 18,
          blockchain: "ethereum",
          contractAddress: "0xold",
          value: 50,
          price: 5,
          isHidden: true,
        },
      ],
      nfts: [],
      totalValue: 150,
      lastUpdated: "2024-01-01T00:00:00.000Z",
      addedAt: "2024-01-01T00:00:00.000Z",
    } as any;

    const updated = await runScan(updateWallet(existing, "Romain"));

    const hiddenEth = updated.assets.find(
      (a) => a.symbol === "ETH" && a.blockchain === "ethereum",
    );
    expect(hiddenEth).toMatchObject({
      isHidden: true,
      balance: 5,
      value: 100,
      price: 999,
    });
    const old = updated.assets.find((a) => a.symbol === "OLD");
    expect(old).toMatchObject({
      isHidden: true,
      balance: 0,
      value: 0,
      price: 0,
    });
    expect(updated.assets).toHaveLength(8);
    expect(
      updated.assets.filter((a) => a.isHidden).map((a) => a.symbol).sort(),
    ).toEqual(["ETH", "OLD"]);
    // Les actifs cachés sont exclus : 600 + 1 + 2000 + 2000 + 30 + 4 = 4635 €
    // auxquels s'ajoute la valeur du NFT (4000 €).
    expect(updated.totalValue).toBe(8635);
    expect(updated.nfts).toHaveLength(1);
    expect(updated.walletType).toBe("metamask");
    expect(updated.name).toBe("Mon wallet");
    expect(updated.address).toBe(ADDRESS);
    expect(updated.addedAt).toBe("2024-01-01T00:00:00.000Z");
    expect(updated.lastUpdated).not.toBe("2024-01-01T00:00:00.000Z");
  });

  it("retourne un wallet sans actif ni NFT si les API échouent", async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ status: "0", result: "NOTOK" }),
    );
    openSeaMocks.getNFTsForAddress.mockResolvedValue([]);
    const result = await runScan(scanWalletAssets(ADDRESS, "Romain"));
    expect(result.blockchains).toHaveLength(6);
    expect(result.assets).toEqual([]);
    expect(result.nfts).toEqual([]);
  });
});
