import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/utils/databaseService", () => ({
  default: {
    getStoredWallets: vi.fn(),
    addWallet: vi.fn(),
    updateWallet: vi.fn(),
    updateWalletAssetVisibility: vi.fn(),
    updateWalletNFTVisibility: vi.fn(),
    deleteWallet: vi.fn(),
    deleteUserProfile: vi.fn(),
    getBankCsvUploads: vi.fn(),
    getBankCsvUploadById: vi.fn(),
    createBankCsvUpload: vi.fn(),
    deleteBankCsvUpload: vi.fn(),
    updateBankCsvUpload: vi.fn(),
  },
}));

import databaseService from "../../../src/utils/databaseService";
import {
  addWallet,
  createBankCsvUpload,
  deleteBankCsvUpload,
  deleteUserData,
  deleteWallet,
  getBankCsvUploadById,
  getStoredBankCsvUploads,
  getStoredWallets,
  updateBankCsvUpload,
  updateWallet,
  updateWalletAssetVisibility,
  updateWalletNFTVisibility,
} from "../../../src/utils/storage";

const db = vi.mocked(databaseService);

const makeWallet = (overrides: Record<string, any> = {}) =>
  ({
    id: "w1",
    name: "Mon wallet",
    address: "0x123",
    walletType: "metamask",
    blockchains: ["ethereum"],
    assets: [],
    nfts: [],
    totalValue: 100,
    lastUpdated: "2025-01-01T00:00:00.000Z",
    addedAt: "2025-01-01T00:00:00.000Z",
    ...overrides,
  }) as any;

describe("storage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (db.getStoredWallets as any).mockResolvedValue([]);
    (db.addWallet as any).mockResolvedValue(undefined);
    (db.updateWallet as any).mockResolvedValue(undefined);
    (db.updateWalletAssetVisibility as any).mockResolvedValue(undefined);
    (db.updateWalletNFTVisibility as any).mockResolvedValue(undefined);
    (db.deleteWallet as any).mockResolvedValue(undefined);
    (db.deleteUserProfile as any).mockResolvedValue(true);
    (db.getBankCsvUploads as any).mockResolvedValue([]);
    (db.getBankCsvUploadById as any).mockResolvedValue(null);
    (db.createBankCsvUpload as any).mockResolvedValue("csv-1");
    (db.deleteBankCsvUpload as any).mockResolvedValue(true);
    (db.updateBankCsvUpload as any).mockResolvedValue(true);
  });

  it("charge les wallets et migre les champs manquants selon le type", async () => {
    db.getStoredWallets.mockResolvedValue([
      makeWallet({ id: "binance", walletType: "binance", blockchains: undefined, nfts: undefined, assets: undefined }),
      makeWallet({ id: "metamask", walletType: "metamask", blockchains: null }),
      makeWallet({ id: "neutral", walletType: "inconnu", blockchains: "pas un tableau" }),
      makeWallet({ id: "complete", blockchains: ["polygon"], nfts: undefined }),
    ]);
    const wallets = await getStoredWallets("Sophie");
    expect(db.getStoredWallets).toHaveBeenCalledWith("Sophie");
    expect(wallets.find((w) => w.id === "binance")?.blockchains).toEqual(["binance"]);
    expect(wallets.find((w) => w.id === "binance")?.assets).toEqual([]);
    expect(wallets.find((w) => w.id === "binance")?.nfts).toEqual([]);
    expect(wallets.find((w) => w.id === "binance")?.totalValue).toBe(100);
    expect(wallets.find((w) => w.id === "metamask")?.blockchains).toEqual([
      "ethereum",
      "polygon",
      "bsc",
    ]);
    expect(wallets.find((w) => w.id === "neutral")?.blockchains).toEqual(["ethereum"]);
    expect(wallets.find((w) => w.id === "complete")).toMatchObject({
      blockchains: ["polygon"],
      nfts: [],
    });
  });

  it("retourne un tableau vide si le chargement des wallets échoue", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    db.getStoredWallets.mockRejectedValue(new Error("db down"));
    expect(await getStoredWallets("Romain")).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("délègue les mutations de wallet et émet walletsUpdated", async () => {
    const listener = vi.fn();
    window.addEventListener("walletsUpdated", listener);
    const wallet = makeWallet();

    await addWallet(wallet, "Sophie");
    expect(db.addWallet).toHaveBeenCalledWith(wallet, "Sophie");

    await updateWallet(wallet, "Sophie");
    expect(db.updateWallet).toHaveBeenCalledWith(wallet, "Sophie");

    await updateWalletAssetVisibility("w1", 2, true, "Sophie");
    expect(db.updateWalletAssetVisibility).toHaveBeenCalledWith(
      "w1",
      2,
      true,
      "Sophie",
    );

    await updateWalletNFTVisibility("w1", 1, false, "Sophie");
    expect(db.updateWalletNFTVisibility).toHaveBeenCalledWith(
      "w1",
      1,
      false,
      "Sophie",
    );

    await deleteWallet("w1", "Sophie");
    expect(db.deleteWallet).toHaveBeenCalledWith("w1", "Sophie");
    expect(listener).toHaveBeenCalledTimes(5);
    window.removeEventListener("walletsUpdated", listener);
  });

  it("absorbe les erreurs des mutations de wallet sans notifier", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const listener = vi.fn();
    window.addEventListener("walletsUpdated", listener);
    db.addWallet.mockRejectedValue(new Error("fail"));
    db.updateWallet.mockRejectedValue(new Error("fail"));
    db.updateWalletAssetVisibility.mockRejectedValue(new Error("fail"));
    db.updateWalletNFTVisibility.mockRejectedValue(new Error("fail"));
    db.deleteWallet.mockRejectedValue(new Error("fail"));

    await expect(addWallet(makeWallet())).resolves.toBeUndefined();
    await expect(updateWallet(makeWallet())).resolves.toBeUndefined();
    await expect(updateWalletAssetVisibility("w1", 0, true)).resolves.toBeUndefined();
    await expect(updateWalletNFTVisibility("w1", 0, true)).resolves.toBeUndefined();
    await expect(deleteWallet("w1")).resolves.toBeUndefined();
    expect(listener).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(5);
    window.removeEventListener("walletsUpdated", listener);
  });

  it("refuse la suppression de profil si l'API répond non ou sans mot de passe", async () => {
    db.deleteUserProfile.mockResolvedValue(false);
    await expect(
      deleteUserData("Romain", "Mauvais-MotDePasse-123!"),
    ).rejects.toThrow("Suppression refusée : mot de passe incorrect");
    expect(db.deleteUserProfile).toHaveBeenCalledWith(
      "Romain",
      "Mauvais-MotDePasse-123!",
    );
    await expect(deleteUserData("Romain", "")).rejects.toThrow(
      "Mot de passe requis",
    );
    expect(localStorage.getItem("user_settings_Romain")).toBeNull();
  });

  it("purge les miroirs locaux et notifie après suppression du profil", async () => {
    const keys = [
      "user_settings_Romain",
      "wealth_history_Romain",
      "ai_context_selection_Romain",
      "ai_advisor_conversation_Romain",
      "savings_strategy_Romain",
      "tricount_Romain",
      "savings_monthly_Romain",
      "savings_goals_Romain",
      "mage_tricount_expenses_Romain",
      "mage_tricount_incomes_Romain",
      "mage_tricount_monthly_configs_Romain",
      "mage_monthly_savings_strategies_Romain",
    ];
    for (const key of keys) localStorage.setItem(key, "x");
    localStorage.setItem("autre_cle", "garder");
    const walletsListener = vi.fn();
    const settingsListener = vi.fn();
    window.addEventListener("walletsUpdated", walletsListener);
    window.addEventListener("userSettingsUpdated", settingsListener);

    await deleteUserData("Romain", "MotDePasse-123!");

    expect(db.deleteUserProfile).toHaveBeenCalledWith(
      "Romain",
      "MotDePasse-123!",
    );
    for (const key of keys) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem("autre_cle")).toBe("garder");
    expect(walletsListener).toHaveBeenCalledTimes(1);
    expect(settingsListener).toHaveBeenCalledTimes(1);
    expect((settingsListener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      username: "Romain",
    });
    window.removeEventListener("walletsUpdated", walletsListener);
    window.removeEventListener("userSettingsUpdated", settingsListener);
  });

  it("délègue les opérations CSV bancaires et convertit les paramètres", async () => {
    expect(await getStoredBankCsvUploads("Romain", "bank")).toEqual([]);
    expect(db.getBankCsvUploads).toHaveBeenCalledWith("Romain", "bank");

    expect(await getBankCsvUploadById("id-1", "Sophie")).toBeNull();
    expect(db.getBankCsvUploadById).toHaveBeenCalledWith("id-1", "Sophie");

    const created = await createBankCsvUpload(
      {
        filename: "releve.csv",
        content: "a;b",
        sizeBytes: 3,
        section: "bank",
      },
      "Romain",
    );
    expect(created).toBe("csv-1");
    expect(db.createBankCsvUpload).toHaveBeenCalledWith({
      user_id: "Romain",
      section: "bank",
      source_label: "releve.csv",
      filename: "releve.csv",
      content: "a;b",
      size_bytes: 3,
    });

    expect(await deleteBankCsvUpload("id-1", "Romain")).toBe(true);
    expect(await updateBankCsvUpload("id-1", { filename: "x.csv", sizeBytes: 9 }, "Romain")).toBe(
      true,
    );
    expect(db.updateBankCsvUpload).toHaveBeenCalledWith("id-1", "Romain", {
      filename: "x.csv",
      content: undefined,
      size_bytes: 9,
    });
  });

  it("utilise le nom de fichier comme sourceLabel par défaut", async () => {
    await createBankCsvUpload({ filename: "test.csv", content: "x" });
    expect(db.createBankCsvUpload).toHaveBeenCalledWith(
      expect.objectContaining({ source_label: "test.csv" }),
    );
  });

  it("retourne les valeurs de repli quand les opérations CSV échouent", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    db.getBankCsvUploads.mockRejectedValue(new Error("boom"));
    db.getBankCsvUploadById.mockRejectedValue(new Error("boom"));
    db.createBankCsvUpload.mockRejectedValue(new Error("boom"));
    db.deleteBankCsvUpload.mockRejectedValue(new Error("boom"));
    db.updateBankCsvUpload.mockRejectedValue(new Error("boom"));

    expect(await getStoredBankCsvUploads()).toEqual([]);
    expect(await getBankCsvUploadById("x")).toBeNull();
    expect(await createBankCsvUpload({ filename: "f", content: "c" })).toBeNull();
    expect(await deleteBankCsvUpload("x")).toBe(false);
    expect(await updateBankCsvUpload("x", { filename: "f" })).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(5);
  });
});
