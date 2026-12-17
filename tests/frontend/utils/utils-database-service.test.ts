import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import databaseService, {
  parseBlockchains,
} from "../../../src/utils/databaseService";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  ({
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

const fetchMock = vi.fn();

describe("databaseService", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("normalise les blockchains multi-encodées", () => {
    expect(parseBlockchains(["ethereum", "bsc"])).toEqual(["ethereum", "bsc"]);
    expect(parseBlockchains('["ethereum","polygon"]')).toEqual([
      "ethereum",
      "polygon",
    ]);
    expect(parseBlockchains('"[\\"ethereum\\"]"')).toEqual(["ethereum"]);
    expect(parseBlockchains("pas du json")).toEqual([]);
    expect(parseBlockchains('{"a":1}')).toEqual([]);
    expect(parseBlockchains(null)).toEqual([]);
    expect(parseBlockchains(undefined)).toEqual([]);
  });

  it("charge et transforme les wallets depuis l'API", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([
        {
          id: "w1",
          name: "MetaMask",
          address: "0xabc",
          wallet_type: "metamask",
          blockchains: JSON.stringify(["ethereum", "polygon"]),
          total_value: 1234.5,
          last_updated: "2025-01-01T00:00:00.000Z",
          added_at: "2024-12-01T00:00:00.000Z",
          assets: [
            {
              symbol: "ETH",
              name: "Ethereum",
              balance: 1,
              decimals: 18,
              blockchain: "ethereum",
              contract_address: null,
              price: 2000,
              value: 2000,
              logo: "eth.png",
              is_hidden: false,
            },
          ],
          nfts: [
            {
              symbol: "NFT",
              name: "Mon NFT",
              balance: 1,
              decimals: 0,
              blockchain: "ethereum",
              contract_address: "0xcontract",
              token_id: "42",
              is_hidden: true,
              collection: "Ma collection",
              permalink: "https://opensea.test/1",
              traits: JSON.stringify([{ trait_type: "Couleur", value: "Bleu" }]),
            },
          ],
        },
      ]),
    );

    const wallets = await databaseService.getStoredWallets("Jean Pierre");
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/api/database/wallets?user_id=Jean%20Pierre",
    );
    expect(fetchMock.mock.calls[0][1]).toEqual({ credentials: "include" });
    expect(wallets).toHaveLength(1);
    expect(wallets[0]).toMatchObject({
      id: "w1",
      blockchains: ["ethereum", "polygon"],
      totalValue: 1234.5,
      walletType: "metamask",
    });
    expect(wallets[0].assets[0]).toMatchObject({
      symbol: "ETH",
      contractAddress: undefined,
      isHidden: false,
    });
    expect(wallets[0].nfts[0]).toMatchObject({
      symbol: "NFT",
      tokenId: "42",
      isNFT: true,
      isHidden: true,
      nftData: {
        collection: "Ma collection",
        permalink: "https://opensea.test/1",
        traits: [{ trait_type: "Couleur", value: "Bleu" }],
      },
    });
  });

  it("retourne un tableau vide et journalise si le chargement des wallets échoue", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await databaseService.getStoredWallets()).toEqual([]);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await databaseService.getStoredWallets()).toEqual([]);
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("ajoute un wallet avec le bon corps et les bons en-têtes", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, true));
    const wallet = {
      id: "w1",
      name: "Test",
      address: "0xabc",
      walletType: "metamask",
      blockchains: ["ethereum"],
      assets: [],
      nfts: [],
      totalValue: 10,
      lastUpdated: "2025-01-01T00:00:00.000Z",
      addedAt: "2025-01-01T00:00:00.000Z",
    } as any;
    await databaseService.addWallet(wallet, "Sophie");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/database/wallets");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(init.body)).toMatchObject({
      user_id: "Sophie",
      name: "Test",
      wallet_type: "metamask",
      blockchains: JSON.stringify(["ethereum"]),
      total_value: 10,
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 400));
    await expect(databaseService.addWallet(wallet)).rejects.toThrow(
      "Failed to add wallet",
    );
  });

  it("met à jour et supprime un wallet", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, true));
    const wallet = {
      id: "w1",
      name: "Test",
      address: "0xabc",
      walletType: "metamask",
      blockchains: ["ethereum"],
      assets: [],
      nfts: [],
      totalValue: 10,
      lastUpdated: "2025-01-01T00:00:00.000Z",
      addedAt: "2025-01-01T00:00:00.000Z",
    } as any;
    await databaseService.updateWallet(wallet, "Sophie");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/database/wallets/w1");
    expect(fetchMock.mock.calls[0][1].method).toBe("PUT");

    await databaseService.deleteWallet("w1", "Jean Pierre");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/database/wallets/w1?user_id=Jean%20Pierre",
    );
    expect(fetchMock.mock.calls[1][1].method).toBe("DELETE");

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(databaseService.updateWallet(wallet)).rejects.toThrow(
      "Failed to update wallet",
    );
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(databaseService.deleteWallet("w1")).rejects.toThrow(
      "Failed to delete wallet",
    );
  });

  it("met à jour la visibilité des assets et des NFTs", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, true));
    await databaseService.updateWalletAssetVisibility("w1", 3, true, "Sophie");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/database/wallets/w1/assets/3/visibility",
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      isHidden: true,
      user_id: "Sophie",
    });

    await databaseService.updateWalletNFTVisibility("w1", 2, false, "Sophie");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/database/wallets/w1/nfts/2/visibility",
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      isHidden: false,
      user_id: "Sophie",
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(
      databaseService.updateWalletAssetVisibility("w1", 0, true),
    ).rejects.toThrow("Failed to update asset visibility");
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    await expect(
      databaseService.updateWalletNFTVisibility("w1", 0, true),
    ).rejects.toThrow("Failed to update NFT visibility");
  });

  it("supprime un profil et renvoie le statut de la réponse", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
    expect(
      await databaseService.deleteUserProfile("Jean Pierre", "Secret-123!"),
    ).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/mage/users/Jean%20Pierre");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      password: "Secret-123!",
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 403));
    expect(
      await databaseService.deleteUserProfile("Sophie", "Mauvais-123!"),
    ).toBe(false);
  });

  it("récupère les statistiques et retourne un objet vide en cas d'erreur", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ wallets: 2 }));
    expect(await databaseService.getDatabaseStats()).toEqual({ wallets: 2 });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/database/stats");

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await databaseService.getDatabaseStats()).toEqual({});
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await databaseService.getDatabaseStats()).toEqual({});
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("liste les CSV bancaires sans leur contenu", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse([
        {
          id: "c1",
          user_id: "Romain",
          source_label: null,
          filename: "releve.csv",
          content: "secret",
          size_bytes: 100,
          uploaded_at: "2025-01-01T00:00:00.000Z",
        },
      ]),
    );
    const uploads = await databaseService.getBankCsvUploads("Romain", "pea");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/database/bank-csv?user_id=Romain&section=pea",
    );
    expect(uploads).toEqual([
      {
        id: "c1",
        userId: "Romain",
        sourceLabel: undefined,
        filename: "releve.csv",
        sizeBytes: 100,
        uploadedAt: "2025-01-01T00:00:00.000Z",
      },
    ]);
    expect(uploads[0]).not.toHaveProperty("content");
  });

  it("récupère un CSV bancaire avec son contenu et gère les erreurs", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: "c1",
        user_id: "Romain",
        source_label: "Banque",
        filename: "releve.csv",
        content: "a;b\n1;2",
        size_bytes: 7,
        uploaded_at: "2025-01-01T00:00:00.000Z",
      }),
    );
    const upload = await databaseService.getBankCsvUploadById("c1", "Romain");
    expect(upload).toEqual({
      id: "c1",
      userId: "Romain",
      sourceLabel: "Banque",
      filename: "releve.csv",
      content: "a;b\n1;2",
      sizeBytes: 7,
      uploadedAt: "2025-01-01T00:00:00.000Z",
    });

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 404));
    expect(await databaseService.getBankCsvUploadById("c1")).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await databaseService.getBankCsvUploadById("c1")).toBeNull();
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("crée, supprime et met à jour des CSV bancaires", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "new-id" }));
    const id = await databaseService.createBankCsvUpload({
      user_id: "Romain",
      section: "bank",
      filename: "r.csv",
      content: "a;b",
      size_bytes: 3,
    });
    expect(id).toBe("new-id");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      user_id: "Romain",
      section: "bank",
      filename: "r.csv",
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
    expect(await databaseService.deleteBankCsvUpload("c1", "Romain")).toBe(true);
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/database/bank-csv/c1?user_id=Romain",
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
    expect(
      await databaseService.updateBankCsvUpload("c1", "Romain", {
        filename: "nouveau.csv",
        size_bytes: 10,
      }),
    ).toBe(true);
    expect(fetchMock.mock.calls[2][1].method).toBe("PUT");
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({
      user_id: "Romain",
      filename: "nouveau.csv",
      size_bytes: 10,
    });
  });

  it("retourne null ou false quand les opérations CSV échouent", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(
      await databaseService.createBankCsvUpload({
        user_id: "Romain",
        filename: "x",
        content: "y",
      }),
    ).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await databaseService.deleteBankCsvUpload("c1")).toBe(false);

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(
      await databaseService.updateBankCsvUpload("c1", "Romain", { filename: "x" }),
    ).toBe(false);

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await databaseService.getBankCsvUploads()).toEqual([]);
    expect(errorSpy).toHaveBeenCalledTimes(3);
  });
});
