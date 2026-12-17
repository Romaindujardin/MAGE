import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWallet,
  getExplorerUrl,
  getSupportedBlockchains,
  getTransactionUrl,
  isValidAddress,
} from "../../../src/utils/blockchainService";

describe("blockchainService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("valide les adresses EVM", () => {
    expect(isValidAddress("0x" + "a".repeat(40))).toBe(true);
    expect(isValidAddress("0x" + "0123456789abcdef".repeat(2) + "01234567")).toBe(
      true,
    );
    expect(isValidAddress("0x1234")).toBe(false);
    expect(isValidAddress("a".repeat(42))).toBe(false);
    expect(isValidAddress("0x" + "g".repeat(40))).toBe(false);
    expect(isValidAddress("")).toBe(false);
    expect(isValidAddress(undefined as unknown as string)).toBe(false);
  });

  it("expose les six blockchains supportées avec leur configuration", () => {
    const chains = getSupportedBlockchains("Romain");
    expect(chains).toHaveLength(6);
    expect(chains.map((c) => c.chainId)).toEqual([
      1, 56, 137, 42161, 10, 43114,
    ]);
    expect(chains.map((c) => c.name)).toEqual([
      "Ethereum",
      "BSC",
      "Polygon",
      "Arbitrum",
      "Optimism",
      "Avalanche",
    ]);
    expect(chains[0]).toMatchObject({
      explorerUrl: "https://etherscan.io",
      rpcUrl: "https://mainnet.infura.io/v3/",
      nativeToken: { symbol: "ETH", name: "Ethereum", decimals: 18 },
    });
    for (const chain of chains) {
      expect(chain.apiUrl).toBe("/api/mage/crypto/etherscan");
      expect(chain).not.toHaveProperty("apiKey");
      expect(chain.explorerUrl).toMatch(/^https:\/\//);
    }
  });

  it("construit les URL d'explorateur pour une adresse et une transaction", () => {
    expect(getExplorerUrl("0xabc", "ethereum")).toBe(
      "https://etherscan.io/address/0xabc",
    );
    expect(getExplorerUrl("0xabc", "polygon")).toBe(
      "https://polygonscan.com/address/0xabc",
    );
    expect(getTransactionUrl("0xhash", "arbitrum")).toBe(
      "https://arbiscan.io/tx/0xhash",
    );
    expect(getTransactionUrl("0xhash", "avalanche")).toBe(
      "https://snowtrace.io/tx/0xhash",
    );
  });

  it("rejette une blockchain non supportée", () => {
    expect(() => getExplorerUrl("0xabc", "solana")).toThrow(
      "Blockchain non supportée: solana",
    );
    expect(() => getTransactionUrl("0xhash", "inconnue")).toThrow(
      "Blockchain non supportée: inconnue",
    );
  });

  it("refuse la création d'un wallet avec une adresse invalide", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(createWallet("Test", "adresse-invalide")).rejects.toThrow(
      "Adresse invalide",
    );
    expect(logSpy).not.toHaveBeenCalled();
  });
});
