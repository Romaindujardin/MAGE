import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  ({
    ok,
    status,
    statusText: ok ? "OK" : "Erreur",
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

const fetchMock = vi.fn();

const makeCrypto = (overrides: Record<string, any> = {}) => ({
  id: "bitcoin",
  symbol: "btc",
  name: "Bitcoin",
  current_price: 90000,
  market_cap: 1800000000000,
  market_cap_rank: 1,
  total_volume: 1,
  high_24h: 1,
  low_24h: 1,
  price_change_24h: 1,
  price_change_percentage_24h: 1,
  market_cap_change_24h: 1,
  market_cap_change_percentage_24h: 1,
  circulating_supply: 1,
  ath: 1,
  ath_change_percentage: 1,
  ath_date: "2024-01-01T00:00:00.000Z",
  atl: 1,
  atl_change_percentage: 1,
  atl_date: "2020-01-01T00:00:00.000Z",
  last_updated: "2025-01-01T00:00:00.000Z",
  ...overrides,
});

describe("cryptoDatabase", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("filtre les cryptos invalides et met à jour le cache", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(
      jsonResponse([
        makeCrypto(),
        makeCrypto({ id: "ethereum", symbol: "eth", name: "Ethereum", market_cap_rank: 2 }),
        makeCrypto({ id: "sans-prix", current_price: null }),
        { symbole: "x" },
      ]),
    );
    await mod.updateCryptoDatabase();
    const stats = mod.getDatabaseStats();
    expect(stats.totalCryptos).toBe(2);
    expect(stats.isUpdated).toBe(true);
    expect(mod.getAllCryptos()).toHaveLength(2);
    expect(mod.getCryptoById("ethereum")?.symbol).toBe("eth");
    expect(mod.getCryptoById("absent")).toBeUndefined();
  });

  it("recherche par symbole ou nom et trie par rang", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(
      jsonResponse([
        makeCrypto({ id: "bitcoin", symbol: "btc", name: "Bitcoin", market_cap_rank: 1 }),
        makeCrypto({ id: "bitcoin-cash", symbol: "bch", name: "Bitcoin Cash", market_cap_rank: 20 }),
        makeCrypto({ id: "ethereum", symbol: "eth", name: "Ethereum", market_cap_rank: 2 }),
      ]),
    );
    await mod.updateCryptoDatabase();
    expect(mod.searchCryptos("bitcoin").map((c) => c.symbol)).toEqual(["btc", "bch"]);
    expect(mod.searchCryptos("")).toEqual([]);
    expect(mod.getCryptoBySymbol("ETH")?.id).toBe("ethereum");
    expect(mod.getCryptoBySymbol("ethereum")?.id).toBe("ethereum");
    expect(mod.getCryptoBySymbol("bit")?.symbol).toBe("btc");
    expect(mod.getCryptoBySymbol("inconnu")).toBeUndefined();
    expect(mod.getTopCryptos(2).map((c) => c.id)).toEqual(["bitcoin", "ethereum"]);
    expect(mod.getTopCryptos().length).toBe(3);
  });

  it("retourne les données de base si CoinGecko est indisponible", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    const fallback = await mod.fetchCryptoDatabase();
    expect(fallback.map((c) => c.symbol)).toContain("btc");
    expect(fallback.map((c) => c.symbol)).toContain("eth");
    expect(fallback.length).toBeGreaterThanOrEqual(5);

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const fallback2 = await mod.fetchCryptoDatabase();
    expect(fallback2.length).toBeGreaterThan(0);
  });

  it("rafraîchit le prix d'une crypto connue et met à jour le cache", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(
      jsonResponse([makeCrypto({ current_price: 90000, price_change_percentage_24h: 1 })]),
    );
    await mod.updateCryptoDatabase();

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ bitcoin: { eur: 95000, eur_24h_change: 3.5 } }),
    );
    const price = await mod.refreshCryptoPrice("BTC");
    expect(price).toBe(95000);
    expect(mod.getAllCryptos()[0].current_price).toBe(95000);
    expect(mod.getAllCryptos()[0].price_change_percentage_24h).toBe(3.5);
    expect(fetchMock.mock.calls[1][0]).toContain(
      "simple/price?ids=bitcoin&vs_currencies=eur",
    );

    expect(await mod.refreshCryptoPrice("INCONNUE")).toBeNull();
  });

  it("retourne null si le rafraîchissement échoue", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(jsonResponse([makeCrypto()]));
    await mod.updateCryptoDatabase();

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 429));
    expect(await mod.refreshCryptoPrice("btc")).toBeNull();

    fetchMock.mockResolvedValueOnce(jsonResponse({ bitcoin: {} }));
    expect(await mod.refreshCryptoPrice("btc")).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await mod.refreshCryptoPrice("btc")).toBeNull();
  });

  it("force la mise à jour de la base", async () => {
    const mod = await import("../../../src/utils/cryptoDatabase");
    fetchMock.mockResolvedValueOnce(jsonResponse([makeCrypto()]));
    await mod.forceUpdateDatabase();
    expect(mod.getDatabaseStats().totalCryptos).toBe(1);
    expect(mod.getDatabaseStats().lastUpdateTime).toBeGreaterThan(0);
  });
});

describe("binanceService", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("récupère les soldes, convertit les prix en euros et ignore les soldes nuls", async () => {
    const mod = await import("../../../src/utils/binanceService");
    fetchMock.mockImplementation(async (input: any) => {
      const url = String(input);
      if (url.endsWith("/api/binance/account")) {
        return jsonResponse({
          balances: [
            { asset: "BTC", free: "1", locked: "0.5" },
            { asset: "ETH", free: "0", locked: "0" },
            { asset: "USDT", free: "100", locked: "0" },
          ],
        });
      }
      if (url.includes("EURUSDT")) return jsonResponse({ price: "1.1" });
      if (url.includes("BTCUSDT")) return jsonResponse({ price: "55000" });
      if (url.includes("USDTUSDT")) return jsonResponse({ price: "1" });
      return jsonResponse({});
    });

    const assets = await mod.getBinanceAccountInfo();
    expect(fetchMock.mock.calls[0][0]).toContain("/api/binance/account");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(assets).toHaveLength(2);
    expect(assets[0]).toMatchObject({
      symbol: "BTC",
      balance: 1.5,
      blockchain: "binance",
      decimals: 8,
    });
    expect(assets[0].price).toBeCloseTo(50000, 6);
    expect(assets[0].value).toBeCloseTo(75000, 6);
    expect(assets[1].symbol).toBe("USDT");
    expect(assets[1].price).toBeCloseTo(1 / 1.1, 6);
  });

  it("utilise un taux de 1 et un prix nul si les cotations manquent", async () => {
    const mod = await import("../../../src/utils/binanceService");
    fetchMock.mockImplementation(async (input: any) => {
      const url = String(input);
      if (url.endsWith("/api/binance/account")) {
        return jsonResponse({ balances: [{ asset: "AAA", free: "2", locked: "0" }] });
      }
      if (url.includes("EURUSDT")) throw new Error("rate down");
      if (url.includes("AAAUSDT")) return jsonResponse({});
      return jsonResponse({});
    });
    const assets = await mod.getBinanceAccountInfo();
    expect(assets[0]).toMatchObject({ symbol: "AAA", price: 0, value: 0 });
  });

  it("propage le message d'erreur détaillé de l'API Binance", async () => {
    const mod = await import("../../../src/utils/binanceService");
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Clé invalide" }, false, 401));
    await expect(mod.getBinanceAccountInfo()).rejects.toThrow("Clé invalide");

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error("pas du json");
      },
    } as any);
    await expect(mod.getBinanceAccountInfo()).rejects.toThrow(
      "Erreur API Binance: 500",
    );
  });
});

describe("openSeaService", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("récupère les NFTs d'une adresse", async () => {
    const mod = await import("../../../src/utils/openSeaService");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ nfts: [{ name: "NFT 1" }, { name: "NFT 2" }], next: "" }),
    );
    const nfts = await mod.getNFTsForAddress("0xabc", "Romain");
    expect(nfts).toHaveLength(2);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/opensea/nfts/0xabc");
    expect(fetchMock.mock.calls[0][1]).toEqual({ credentials: "include" });
  });

  it("retourne un tableau vide si OpenSea échoue", async () => {
    const mod = await import("../../../src/utils/openSeaService");
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await mod.getNFTsForAddress("0xabc")).toEqual([]);
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await mod.getNFTsForAddress("0xabc")).toEqual([]);
  });

  it("calcule la valeur d'un NFT depuis la dernière vente ou l'offre", async () => {
    const mod = await import("../../../src/utils/openSeaService");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ last_sale: { total_price: "1500000000000000000" } }),
    );
    expect(await mod.getNFTValue("0xcontract", "1")).toBe(1.5);

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ top_bid: { current_bid: "2500000000000000000" } }),
    );
    expect(await mod.getNFTValue("0xcontract", "1")).toBe(2.5);

    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    expect(await mod.getNFTValue("0xcontract", "1")).toBeNull();
  });

  it("retourne null pour une valeur NFT si l'API échoue", async () => {
    const mod = await import("../../../src/utils/openSeaService");
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 404));
    expect(await mod.getNFTValue("0xcontract", "1")).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await mod.getNFTValue("0xcontract", "1")).toBeNull();
  });

  it("récupère le floor price d'une collection", async () => {
    const mod = await import("../../../src/utils/openSeaService");
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ total: { floor_price: "0.85" } }),
    );
    expect(await mod.getCollectionFloorPrice("ma-collection")).toBe(0.85);
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/api/opensea/collection/ma-collection/floor",
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({ total: {} }));
    expect(await mod.getCollectionFloorPrice("ma-collection")).toBeNull();
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await mod.getCollectionFloorPrice("ma-collection")).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await mod.getCollectionFloorPrice("ma-collection")).toBeNull();
  });
});
