import { describe, expect, it } from "vitest";
import {
  WALLET_TYPES,
  getWalletColor,
  getWalletIcon,
  getWalletTypeConfig,
} from "../../../src/utils/walletTypes";

describe("walletTypes", () => {
  it("expose une configuration pour chaque type de wallet connu", () => {
    const expected = [
      "neutral",
      "binance",
      "metamask",
      "phantom",
      "coinbase",
      "trust",
      "exodus",
      "ledger",
      "trezor",
    ];
    for (const id of expected) {
      const config = WALLET_TYPES[id];
      expect(config).toBeDefined();
      expect(config.id).toBe(id);
      expect(config.name.length).toBeGreaterThan(0);
      expect(config.description.length).toBeGreaterThan(0);
      expect(config.icon.length).toBeGreaterThan(0);
      expect(config.color.length).toBeGreaterThan(0);
    }
  });

  it("retombe sur le wallet générique pour un type inconnu", () => {
    expect(getWalletTypeConfig("inconnu")).toBe(WALLET_TYPES.neutral);
    expect(getWalletTypeConfig("")).toBe(WALLET_TYPES.neutral);
  });

  it("retourne l'icône et la couleur du type demandé", () => {
    expect(getWalletIcon("ledger")).toBe("🔒");
    expect(getWalletColor("metamask")).toBe("bg-orange-100 text-orange-600");
    expect(getWalletIcon("inconnu")).toBe(WALLET_TYPES.neutral.icon);
    expect(getWalletColor("inconnu")).toBe(WALLET_TYPES.neutral.color);
  });

  it("est insensible à la casse ? Non : un id en majuscules retombe sur neutral", () => {
    // Comportement documenté : la recherche est sensible à la casse.
    expect(getWalletTypeConfig("BINANCE")).toBe(WALLET_TYPES.neutral);
  });
});
