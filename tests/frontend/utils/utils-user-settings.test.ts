import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  ({
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

describe("userSettings", () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn();

  beforeAll(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  let mod: typeof import("../../../src/utils/userSettings");

  beforeAll(async () => {
    fetchMock.mockResolvedValue(jsonResponse({ settings: {} }));
    mod = await import("../../../src/utils/userSettings");
  });

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse({ settings: {} }));
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.restoreAllMocks();
  });

  it("retourne les paramètres par défaut avec une couleur adaptée au profil", () => {
    const romain = mod.getUserSettings("Romain");
    expect(romain).toMatchObject({
      customApiEndpoint: "",
      theme: "auto",
      currency: "EUR",
      language: "fr",
      accentColor: "blue",
      dashboardSections: expect.objectContaining({ marketClock: true }),
    });
    expect(romain.accountSections.map((s) => s.id)).toEqual([
      "bank",
      "pea",
      "pee",
      "assurance-vie",
    ]);
    expect(mod.getUserSettings("Sophie").accentColor).toBe("emerald");
  });

  it("normalise les blocs personnalisables de la page d'accueil", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        dashboardSections: { marketClock: false, netWorth: "invalide" },
      }),
    );
    const settings = mod.getUserSettings("Romain");
    expect(settings.dashboardSections.marketClock).toBe(false);
    expect(settings.dashboardSections.netWorth).toBe(true);
    expect(settings.dashboardSections.allocation).toBe(true);
    expect(settings.dashboardSections.envelopeDetails).toBe(true);
  });

  it("fusionne les paramètres stockés avec les valeurs par défaut", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        theme: "dark",
        currency: "USD",
        accountSections: [{ id: "pea", label: "PEA", kind: "investment" }],
        csvColumnMappings: { pea: { name: "Nom" } },
      }),
    );
    const settings = mod.getUserSettings("Romain");
    expect(settings.theme).toBe("dark");
    expect(settings.currency).toBe("USD");
    expect(settings.accountSections).toHaveLength(1);
    expect(settings.csvColumnMappings).toEqual({ pea: { name: "Nom" } });
    expect(settings.language).toBe("fr");
  });

  it("purge les secrets hérités du localStorage et des objets retournés", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        theme: "dark",
        geminiApiKey: "secret-gemini",
        binanceSecretKey: "secret-binance",
        boursoPassword: "motdepasse",
        currency: "GBP",
      }),
    );

    const settings = mod.getUserSettings("Romain");
    expect(settings.theme).toBe("dark");
    expect(settings.currency).toBe("GBP");
    for (const key of mod.SECRET_SETTING_KEYS) {
      expect(settings).not.toHaveProperty(key);
    }
    const persisted = JSON.parse(
      localStorage.getItem("user_settings_Romain") || "{}",
    );
    expect(persisted).not.toHaveProperty("geminiApiKey");
    expect(persisted).not.toHaveProperty("binanceSecretKey");
    expect(persisted).not.toHaveProperty("boursoPassword");
    expect(persisted.theme).toBe("dark");
  });

  it("restaure les sections par défaut si elles sont absentes ou vides", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ accountSections: [] }),
    );
    expect(mod.getUserSettings("Romain").accountSections).toHaveLength(4);

    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ accountSections: "invalide" }),
    );
    expect(mod.getUserSettings("Romain").accountSections).toHaveLength(4);
  });

  it("retire la section PER héritée et persiste le nettoyage", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({
        accountSections: [
          { id: "bank", label: "Compte bancaire", kind: "bank" },
          { id: "per", label: "PER", kind: "investment" },
        ],
      }),
    );
    const settings = mod.getUserSettings("Romain");
    expect(settings.accountSections.map((s) => s.id)).toEqual(["bank"]);
    const persisted = JSON.parse(
      localStorage.getItem("user_settings_Romain") || "{}",
    );
    expect(persisted.accountSections.map((s: any) => s.id)).toEqual(["bank"]);
  });

  it("retombe sur les défauts si le JSON stocké est corrompu", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem("user_settings_Romain", "{invalide");
    const settings = mod.getUserSettings("Romain");
    expect(settings.currency).toBe("EUR");
    expect(settings.accentColor).toBe("blue");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("définit une couleur d'accent par défaut si elle est absente ou vide", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ accentColor: "" }),
    );
    expect(mod.getUserSettings("Romain").accentColor).toBe("blue");
    localStorage.setItem(
      "user_settings_Sophie",
      JSON.stringify({ accentColor: "" }),
    );
    expect(mod.getUserSettings("Sophie").accentColor).toBe("emerald");
  });

  it("sauvegarde les paramètres sans secret et notifie les abonnés", () => {
    const listener = vi.fn();
    window.addEventListener("userSettingsUpdated", listener);
    const settings = {
      ...mod.getUserSettings("Romain"),
      theme: "dark" as const,
      geminiApiKey: "secret",
    } as any;

    mod.saveUserSettings("Romain", settings);

    const persisted = JSON.parse(
      localStorage.getItem("user_settings_Romain") || "{}",
    );
    expect(persisted.theme).toBe("dark");
    expect(persisted.geminiApiKey).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(1);
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toEqual({
      username: "Romain",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/database/user-settings"),
      expect.objectContaining({ method: "POST", credentials: "include" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.userId).toBe("Romain");
    expect(body.settings.geminiApiKey).toBeUndefined();
    window.removeEventListener("userSettingsUpdated", listener);
  });

  it("gère les erreurs de stockage lors de la sauvegarde", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(() =>
      mod.saveUserSettings("Romain", mod.getUserSettings("Romain")),
    ).not.toThrow();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("lit et écrit les paramètres via getSetting et setSetting", () => {
    expect(mod.getCustomApiEndpoint("Romain")).toBe("");
    expect(mod.getUserTheme("Romain")).toBe("auto");
    expect(mod.getUserCurrency("Romain")).toBe("EUR");
    expect(mod.getUserLanguage("Romain")).toBe("fr");

    mod.setSetting("Romain", "theme", "dark");
    mod.setSetting("Romain", "currency", "CHF");
    mod.setSetting("Romain", "customApiEndpoint", "https://api.example.test");

    expect(mod.getUserTheme("Romain")).toBe("dark");
    expect(mod.getUserCurrency("Romain")).toBe("CHF");
    expect(mod.getCustomApiEndpoint("Romain")).toBe("https://api.example.test");
  });

  it("normalise un thème invalide en mode auto", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ theme: "violet" }),
    );
    expect(mod.getUserTheme("Romain")).toBe("auto");
  });

  it("récupère les paramètres depuis le serveur et retire les secrets", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        settings: {
          theme: "dark",
          geminiApiKey: "secret",
          currency: "USD",
        },
      }),
    );
    const settings = await mod.fetchUserSettingsFromDatabase("Romain");
    expect(settings).toMatchObject({ theme: "dark", currency: "USD" });
    expect(settings).not.toHaveProperty("geminiApiKey");
    expect(fetchMock.mock.calls[0][0]).toContain(
      "/database/user-settings?user_id=Romain",
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await mod.fetchUserSettingsFromDatabase("Romain")).toBeNull();

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await mod.fetchUserSettingsFromDatabase("Romain")).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it("pousse les paramètres vers le serveur et renvoie false en cas d'échec", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
    expect(await mod.pushUserSettingsToDatabase("Romain")).toBe(true);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.userId).toBe("Romain");
    expect(body.settings).toBeDefined();

    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 500));
    expect(await mod.pushUserSettingsToDatabase("Romain")).toBe(false);

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await mod.pushUserSettingsToDatabase("Romain")).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("ne lance aucune synchronisation automatique au chargement et exige un profil", async () => {
    vi.resetModules();
    fetchMock.mockReset();
    localStorage.setItem("mage_current_user", "Sophie");
    const fresh = await import("../../../src/utils/userSettings");
    vi.advanceTimersByTime(500);
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fresh.syncUserSettingsWithDatabase("")).rejects.toThrow(
      /Profil requis/,
    );
    await expect(fresh.fetchUserSettingsFromDatabase("")).rejects.toThrow(
      /Profil requis/,
    );
    await expect(
      fresh.pushUserSettingsToDatabase("", fresh.getUserSettings("Romain")),
    ).rejects.toThrow(/Profil requis/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("synchronise dans le bon sens selon la présence de données locales", async () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ theme: "dark" }),
    );
    fetchMock.mockResolvedValue(jsonResponse({ settings: { theme: "light" } }));
    await mod.syncUserSettingsWithDatabase("Romain");
    expect(fetchMock.mock.calls.some((c) => c[1]?.method === "POST")).toBe(true);
    expect(
      JSON.parse(localStorage.getItem("user_settings_Romain") || "{}").theme,
    ).toBe("dark");

    localStorage.clear();
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ settings: { theme: "light", language: "en" } }),
      );
    fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
    await mod.syncUserSettingsWithDatabase("Romain");
    const stored = JSON.parse(
      localStorage.getItem("user_settings_Romain") || "{}",
    );
    expect(stored.theme).toBe("light");
    expect(stored.language).toBe("en");
  });

  it("ne fait rien si aucune donnée n'existe localement ou côté serveur", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ settings: null }));
    await mod.syncUserSettingsWithDatabase("Romain");
    expect(localStorage.getItem("user_settings_Romain")).toBeNull();
  });
});
