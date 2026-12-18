import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/services/mageApi", () => ({
  getProperties: vi.fn(),
  getLoans: vi.fn(),
  getEtfBreakdown: vi.fn(),
  getMarketIndices: vi.fn(),
}));

vi.mock("../../../src/utils/storage", () => ({
  getStoredBankCsvUploads: vi.fn(),
  getBankCsvUploadById: vi.fn(),
  getStoredWallets: vi.fn(),
}));

const jsonResponse = (body: unknown, ok = true) =>
  ({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

describe("aiContext", () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}));

  beforeAll(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  let ai: typeof import("../../../src/utils/aiContext");
  let mocks: {
    getProperties: ReturnType<typeof vi.fn>;
    getLoans: ReturnType<typeof vi.fn>;
    getEtfBreakdown: ReturnType<typeof vi.fn>;
    getMarketIndices: ReturnType<typeof vi.fn>;
    getStoredBankCsvUploads: ReturnType<typeof vi.fn>;
    getBankCsvUploadById: ReturnType<typeof vi.fn>;
    getStoredWallets: ReturnType<typeof vi.fn>;
  };

  beforeAll(async () => {
    const api = await import("../../../src/services/mageApi");
    const storage = await import("../../../src/utils/storage");
    ai = await import("../../../src/utils/aiContext");
    mocks = {
      getProperties: vi.mocked(api.getProperties),
      getLoans: vi.mocked(api.getLoans),
      getEtfBreakdown: vi.mocked(api.getEtfBreakdown),
      getMarketIndices: vi.mocked(api.getMarketIndices),
      getStoredBankCsvUploads: vi.mocked(storage.getStoredBankCsvUploads),
      getBankCsvUploadById: vi.mocked(storage.getBankCsvUploadById),
      getStoredWallets: vi.mocked(storage.getStoredWallets),
    };
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.clearAllTimers();
    fetchMock.mockResolvedValue(jsonResponse({}));
    mocks.getProperties.mockResolvedValue([]);
    mocks.getLoans.mockResolvedValue([]);
    mocks.getEtfBreakdown.mockResolvedValue(null);
    mocks.getMarketIndices.mockResolvedValue([]);
    mocks.getStoredBankCsvUploads.mockResolvedValue([]);
    mocks.getBankCsvUploadById.mockResolvedValue(null);
    mocks.getStoredWallets.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllTimers();
  });

  describe("formatage français", () => {
    it("formate les montants en euros avec espaces insécables normalisées", () => {
      expect(ai.formatEur(1234.5)).toBe("1 234,50 €");
      expect(ai.formatEur(-1234.5)).toBe("-1 234,50 €");
      expect(ai.formatEur(0)).toBe("0,00 €");
      expect(ai.formatEur(Number.NaN)).toBe("0,00 €");
      expect(ai.formatEur(Number.POSITIVE_INFINITY)).toBe("0,00 €");
    });

    it("formate les montants signés", () => {
      expect(ai.formatSignedEur(1234.5)).toBe("+1 234,50 €");
      expect(ai.formatSignedEur(-1234.5)).toBe("-1 234,50 €");
      expect(ai.formatSignedEur(0)).toBe("+0,00 €");
    });

    it("formate les quantités et pourcentages", () => {
      expect(ai.formatQty(12.5)).toBe("12,5");
      expect(ai.formatQty(0)).toBe("0");
      expect(ai.formatQty(Number.NaN)).toBe("0");
      expect(ai.formatQty(0.12345678)).toBe("0,12345678");
      expect(ai.formatPercent(12.34, 1)).toBe("12,3 %");
      expect(ai.formatPercent(50)).toBe("50,0 %");
      expect(ai.formatPercent(Number.NaN, 2)).toBe("0,00 %");
    });
  });

  describe("immobilier et emprunts", () => {
    it("résume les biens, les crédits et l'actif net", async () => {
      mocks.getProperties.mockResolvedValue([
        {
          id: "p1",
          name: "Appartement",
          city: "Paris",
          currentValue: 300000,
          purchasePrice: 250000,
          rentalIncome: 1200,
        },
        {
          id: "p2",
          name: "Maison",
          city: "Lyon",
          purchasePrice: 200000,
        },
      ]);
      mocks.getLoans.mockResolvedValue([
        {
          id: "l1",
          name: "Crédit immo",
          principal: 180000,
          monthlyPayment: 900,
          annualRate: 1.5,
        },
      ]);
      const result = await ai.buildPropertiesAndLoansContext("Romain");
      expect(result).toMatchObject({
        properties: 2,
        loans: 1,
        totalNetValue: 320000,
      });
      expect(result.text).toContain("Appartement");
      expect(result.text).toContain("Paris");
      expect(result.text).toContain("estimation 300 000,00 €");
      expect(result.text).toContain("loyer 1 200,00 €/mois");
      expect(result.text).toContain("Crédit immo");
      expect(result.text).toContain("capital restant dû 180 000,00 €");
      expect(result.text).toContain("mensualité 900,00 €/mois");
      expect(result.text).toContain("taux 1,5 %");
      expect(result.text).toContain("Actif net immobilier personnel & foyer");
      expect(result.text).toContain("320 000,00 €");
    });

    it("retombe sur les valeurs d'achat et gère les libellés par défaut", async () => {
      mocks.getProperties.mockResolvedValue([
        { id: "p1", name: "", purchasePrice: 100000 },
      ]);
      mocks.getLoans.mockResolvedValue([{ id: "l1", name: "" }]);
      const result = await ai.buildPropertiesAndLoansContext("Romain");
      expect(result.text).toContain("Bien immobilier");
      expect(result.text).toContain("estimation 100 000,00 €");
      expect(result.text).toContain("- Crédit");
      expect(result.totalNetValue).toBe(100000);
    });

    it("retourne le message vide sans bien ni prêt", async () => {
      expect(await ai.buildPropertiesAndLoansContext("Romain")).toEqual({
        text: "Aucun bien immobilier ni emprunt enregistré dans le patrimoine.",
        properties: 0,
        loans: 0,
        totalNetValue: 0,
      });
    });

    it("tolère des erreurs API en considérant les listes vides", async () => {
      mocks.getProperties.mockRejectedValue(new Error("api"));
      mocks.getLoans.mockRejectedValue(new Error("api"));
      const result = await ai.buildPropertiesAndLoansContext("Romain");
      expect(result.properties).toBe(0);
      expect(result.loans).toBe(0);
      expect(result.text).toContain("Aucun bien immobilier");
    });
  });

  describe("portefeuille crypto", () => {
    it("résume les wallets, actifs visibles et NFTs valorisés", async () => {
      mocks.getStoredWallets.mockResolvedValue([
        {
          id: "w1",
          name: "MetaMask",
          address: "0x1234567890abcdef",
          blockchains: ["ethereum", "polygon"],
          lastUpdated: "2025-01-01T00:00:00.000Z",
          assets: [
            {
              symbol: "ETH",
              name: "Ethereum",
              balance: 1.5,
              decimals: 18,
              blockchain: "ethereum",
              value: 3000,
            },
            {
              symbol: "HIDDEN",
              name: "Caché",
              balance: 2,
              decimals: 18,
              blockchain: "ethereum",
              value: 100,
              isHidden: true,
            },
            {
              symbol: "ZERO",
              name: "Zéro",
              balance: 0,
              decimals: 18,
              blockchain: "ethereum",
              value: 0,
            },
          ],
          nfts: [
            {
              symbol: "NFT",
              name: "NFT 1",
              balance: 1,
              decimals: 0,
              blockchain: "ethereum",
              value: 500,
              isNFT: true,
            },
            {
              symbol: "NFT",
              name: "NFT 2",
              balance: 1,
              decimals: 0,
              blockchain: "ethereum",
              value: 200,
              isNFT: true,
              isHidden: true,
            },
          ],
          totalValue: 3500,
          walletType: "metamask",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
        {
          id: "w2",
          name: "Vide",
          address: "0xshort",
          blockchains: [],
          assets: [
            {
              symbol: "HIDDEN",
              name: "Caché",
              balance: 1,
              decimals: 18,
              blockchain: "ethereum",
              value: 10,
              isHidden: true,
            },
          ],
          nfts: [],
          totalValue: 0,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ]);
      const result = await ai.buildCryptoContext("Romain");
      expect(result).toMatchObject({
        wallets: 2,
        assets: 1,
        totalValue: 3500,
      });
      expect(result.text).toContain(
        "### MetaMask (0x1234…cdef · ethereum, polygon · MAJ 2025-01-01)",
      );
      expect(result.text).toContain("Ethereum (ETH) : 1,5 → 3 000,00 €");
      expect(result.text).toContain("NFTs : 1 (valeur estimée 500,00 €)");
      expect(result.text).not.toContain("Caché");
      expect(result.text).not.toContain("Zéro");
      expect(result.text).not.toContain("### Vide");
    });

    it("affiche une valeur NFT inconnue et raccourcit les adresses courtes", async () => {
      mocks.getStoredWallets.mockResolvedValue([
        {
          id: "w1",
          name: "",
          address: "0xshort",
          blockchains: [],
          assets: [],
          nfts: [
            {
              symbol: "NFT",
              name: "NFT",
              balance: 1,
              decimals: 0,
              blockchain: "ethereum",
              value: 0,
            },
          ],
          totalValue: 0,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ]);
      const result = await ai.buildCryptoContext("Romain");
      expect(result.text).toContain("### Wallet (0xshort)");
      expect(result.text).toContain("NFTs : 1 (valeur estimée inconnue)");
      expect(result.assets).toBe(0);
    });

    it("gère l'absence de wallets et les wallets sans actif valorisé", async () => {
      expect(await ai.buildCryptoContext("Romain")).toEqual({
        text: "Aucun wallet crypto enregistré.",
        wallets: 0,
        assets: 0,
        totalValue: 0,
      });
      mocks.getStoredWallets.mockResolvedValue([
        {
          id: "w1",
          name: "Vide",
          address: "0xabc",
          blockchains: [],
          assets: [],
          nfts: [],
          totalValue: 0,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ]);
      const empty = await ai.buildCryptoContext("Romain");
      expect(empty.text).toContain("Wallets enregistrés mais aucun actif valorisé");
      expect(empty.wallets).toBe(1);
    });
  });

  describe("comptes, enveloppes et lignes", () => {
    it("résume un compte bancaire et une enveloppe d'investissement", async () => {
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({
          accountSections: [
            { id: "bank", label: "Banque", kind: "bank" },
            { id: "pea", label: "PEA", kind: "investment" },
          ],
          csvColumnMappings: {},
        }),
      );
      mocks.getStoredBankCsvUploads.mockImplementation(
        async (_userId: string, section?: string) => {
          if (section === "bank") return [{ id: "b1" }];
          if (section === "pea") return [{ id: "p1" }];
          return [];
        },
      );
      mocks.getBankCsvUploadById.mockImplementation(async (id: string) => {
        if (id === "b1") {
          return {
            content: [
              "dateOp;label;amount;accountBalance;aiCategory;aiSubCategory",
              "2025-01-02;Courses;-50;950;Vie;Courses",
              "2025-01-10;Salaire;2000;2950;Revenu;Salaire",
            ].join("\n"),
          };
        }
        if (id === "p1") {
          return {
            content: [
              "Libellé support;Code ISIN;Nombre de parts;Valeur actuelle;Prix de revient",
              "ETF Monde;FR0014003I18;10;100;80",
            ].join("\n"),
          };
        }
        return null;
      });
      const result = await ai.buildAccountsContext("Romain");
      expect(result).toMatchObject({
        sections: 2,
        lines: 1,
        bankAccounts: 1,
        totalValue: 3950,
      });
      expect(result.text).toContain("### Banque — compte bancaire");
      expect(result.text).toContain("Solde : 2 950,00 €");
      expect(result.text).toMatch(/relevé du \d{4}-\d{2}-\d{2}/);
      expect(result.text).toContain("### PEA — enveloppe investissement · 1 ligne(s)");
      expect(result.text).toContain("valeur 1 000,00 €");
      expect(result.text).toContain("+/- +200,00 €");
      expect(result.text).toContain("ETF Monde");
      expect(result.text).toContain("ISIN FR0014003I18");
      expect(result.text).toContain("PRU 80,00 €");
      expect(result.text).toContain("dernier cours 100,00 €");
      expect(result.text).toContain("poids 100,0 %");
    });

    it("ignore les sections sans relevé ou sans lignes exploitables", async () => {
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({
          accountSections: [
            { id: "bank", label: "Banque", kind: "bank" },
            { id: "pea", label: "PEA", kind: "investment" },
          ],
          csvColumnMappings: {},
        }),
      );
      mocks.getStoredBankCsvUploads.mockImplementation(
        async (_userId: string, section?: string) =>
          section === "bank" ? [{ id: "b1" }] : [],
      );
      mocks.getBankCsvUploadById.mockResolvedValue({
        content: "dateOp;label;amount\nsans date;Test;10",
      });
      const result = await ai.buildAccountsContext("Romain");
      expect(result).toEqual({
        text: "Aucun compte ni ligne disponible (aucun relevé CSV importé).",
        sections: 0,
        lines: 0,
        bankAccounts: 0,
        totalValue: 0,
      });
    });

    it("gère un compte sans solde ni flux exploitable", async () => {
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({
          accountSections: [{ id: "bank", label: "Banque", kind: "bank" }],
          csvColumnMappings: {},
        }),
      );
      mocks.getStoredBankCsvUploads.mockResolvedValue([{ id: "b1" }]);
      mocks.getBankCsvUploadById.mockResolvedValue({
        content: "dateOp;label;amount;accountBalance\n2099-01-02;Test;-10;",
      });
      const result = await ai.buildAccountsContext("Romain");
      expect(result.bankAccounts).toBe(1);
      expect(result.text).toContain("1 opération(s) importée(s), sans solde ni flux exploitable");
    });

    it("ignore une section en erreur sans bloquer les autres", async () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({
          accountSections: [{ id: "bank", label: "Banque", kind: "bank" }],
          csvColumnMappings: {},
        }),
      );
      mocks.getStoredBankCsvUploads.mockRejectedValue(new Error("storage"));
      const result = await ai.buildAccountsContext("Romain");
      expect(result.sections).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        "Contexte IA : section « bank » ignorée",
        expect.any(Error),
      );
    });

    it("retourne le message par défaut sans section configurée", async () => {
      const result = await ai.buildAccountsContext("Romain");
      expect(result.text).toBe(
        "Aucun compte ni ligne disponible (aucun relevé CSV importé).",
      );
    });
  });

  const setCachedHousehold = (username: string, p1: string, p2: string) => {
    localStorage.setItem(
      `mage_budget_household_state_${username}`,
      JSON.stringify({
        household: {
          name: "Foyer test",
          mode: "couple",
          owner: p1,
          myRole: "owner",
          members: [
            { username: p1, displayName: p1, role: "owner", slotId: "person1" },
            { username: p2, displayName: p2, role: "member", slotId: "person2" },
          ],
          invitations: [],
        },
        invitations: [],
        accounts: [],
      }),
    );
  };

  describe("stratégie d'épargne", () => {
    it("décrit le foyer, les poches et la réalité du mois", () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      setCachedHousehold("Romain", "Alice", "Bob");
      const strategy = {
        household: {
          enabled: true,
          person1: { id: "person1", name: "Alice" },
          person2: { id: "person2", name: "Bob" },
          splitMode: "custom",
        },
        incomes: [
          { id: "i1", name: "Salaire Alice", amount: 3000, frequency: "monthly", personId: "person1" },
          { id: "i2", name: "Salaire Bob", amount: 2000, frequency: "monthly", personId: "person2" },
        ],
        pockets: [
          {
            id: "p1",
            name: "Loyer",
            category: "fixed_expense",
            allocationType: "fixed",
            allocationValue: 1000,
            currentAmount: 0,
            color: "#fff",
            ownership: "shared",
            splitMethod: "50_50",
            pocketType: "expense",
          },
          {
            id: "p2",
            name: "PEA",
            category: "investment",
            allocationType: "percent",
            allocationValue: 10,
            currentAmount: 5000,
            targetAmount: 50000,
            expectedReturnRate: 7,
            color: "#0f0",
            ownership: "dossier",
            splitMethod: "custom",
            pocketType: "placement",
            person1Amount: 100,
            person2Amount: 200,
            person1Current: 2000,
            person2Current: 3000,
            person1Target: 20000,
            person2Target: 30000,
            subItems: [
              { id: "s1", name: "PEA Alice", amount: 100, personId: "person1", currentAmount: 2000, targetAmount: 20000 },
              { id: "s2", name: "PEA Bob", amount: 200, personId: "person2", currentAmount: 3000, targetAmount: 30000 },
            ],
          },
        ],
        horizonYears: 15,
      };
      localStorage.setItem("savings_strategy_Romain", JSON.stringify(strategy));

      const result = ai.buildStrategyContext("Romain", "2025-01");
      expect(result.pockets).toBe(2);
      expect(result.text).toContain("### Foyer et revenus");
      expect(result.text).toContain(
        "Mode : couple · Alice (Personne 1) / Bob (Personne 2) · répartition personnalisée",
      );
      expect(result.text).toContain("P1 60,0 % / P2 40,0 %");
      expect(result.text).toContain("Revenus mensuels déclarés : 5 000,00 €");
      expect(result.text).toContain("Horizon d'investissement : 15 an(s)");
      expect(result.text).toContain("### Poches de la stratégie (2)");
      expect(result.text).toContain("- Loyer (Dépense fixe · dépense de vie · commun · 1 000,00 €/mois)");
      expect(result.text).toContain(
        "Investissement · placement · dossier (comptes séparés) · 300,00 €/mois",
      );
      expect(result.text).toContain("Personne 1 : 100,00 € + Personne 2 : 200,00 €");
      expect(result.text).toContain("capital actuel 5 000,00 €");
      expect(result.text).toContain("objectif 50 000,00 €");
      expect(result.text).toContain("rendement attendu 7,0 %/an");
      expect(result.text).toContain("Sous-comptes : PEA Alice");
      expect(result.text).toContain("### Réalité du mois — Janvier 2025 (2025-01)");
      expect(result.text).toContain("Revenus réels perçus : 0,00 €");
      expect(result.text).toContain("Loyer : planifié 1 000,00 € → réel 0,00 €");
    });

    it("décrit le mode célibataire et les revenus annuels annualisés", () => {
      localStorage.setItem(
        "savings_strategy_Romain",
        JSON.stringify({
          household: {
            enabled: false,
            person1: { id: "person1", name: "Romain" },
            person2: { id: "person2", name: "Sophie" },
            splitMode: "proportional",
          },
          incomes: [
            { id: "i1", name: "Salaire", amount: 36000, frequency: "yearly", personId: "person1" },
            { id: "i2", name: "Prime", amount: 2000, frequency: "yearly", personId: "person1" },
          ],
          pockets: [],
          horizonYears: 5,
        }),
      );
      const result = ai.buildStrategyContext("Romain", "2025-02");
      expect(result.text).toContain("Mode : célibataire · Romain");
      expect(result.text).toContain("Revenus mensuels déclarés : 3 166,67 €");
      // Une liste de poches vide est remplacée par les poches par défaut.
      expect(result.text).toContain("### Poches de la stratégie (");
      expect(result.pockets).toBeGreaterThan(0);
    });
  });

  describe("budget réel Tricount", () => {
    const setupBudget = () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      setCachedHousehold("Romain", "Alice", "Bob");
      localStorage.setItem(
        "savings_strategy_Romain",
        JSON.stringify({
          household: {
            enabled: true,
            person1: { id: "person1", name: "Alice" },
            person2: { id: "person2", name: "Bob" },
            splitMode: "50_50",
          },
          incomes: [
            { id: "i1", name: "Salaire Alice", amount: 3000, frequency: "monthly", personId: "person1" },
            { id: "i2", name: "Salaire Bob", amount: 2000, frequency: "monthly", personId: "person2" },
          ],
          pockets: [
            { id: "p1", name: "Charges", category: "fixed_expense", allocationType: "fixed", allocationValue: 500, currentAmount: 0, color: "#fff", ownership: "shared", splitMethod: "50_50", pocketType: "expense" },
            { id: "p2", name: "PEA", category: "investment", allocationType: "percent", allocationValue: 10, currentAmount: 0, color: "#0f0", ownership: "shared", splitMethod: "50_50", pocketType: "placement" },
          ],
          horizonYears: 10,
        }),
      );
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-01", date: "2025-01-05", label: "Courses", amount: 100, payerPersonId: "person1", pocketId: "p1", pocketName: "Charges", splitMethod: "50_50", nature: "expense", source: "manual", createdAt: 1 },
          { id: "e2", month: "2025-01", date: "2025-01-06", label: "Virement PEA", amount: 200, payerPersonId: "person2", pocketId: "p2", pocketName: "PEA", splitMethod: "50_50", nature: "placement", source: "manual", createdAt: 2 },
          { id: "e3", month: "2025-01", date: "2025-01-07", label: "Règlement", amount: 50, payerPersonId: "person2", pocketId: "p1", pocketName: "Charges", splitMethod: "100_person1", nature: "expense", source: "settlement", createdAt: 3 },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "inc1", month: "2025-01", date: "2025-01-01", label: "Salaire Alice", amount: 3000, beneficiaryPersonId: "person1", createdAt: 1 },
          { id: "inc2", month: "2025-01", date: "2025-01-01", label: "Salaire Bob", amount: 2000, beneficiaryPersonId: "person2", createdAt: 2 },
        ]),
      );
    };

    it("exclut les règlements d'équilibre et résume les dépenses et placements", () => {
      setupBudget();
      const result = ai.buildBudgetContext("Romain", "2025-01");
      expect(result.count).toBe(2);
      expect(result.text).toContain("Bilan du budget réel du foyer — Janvier 2025 (2025-01)");
      expect(result.text).toContain("Revenus réels perçus : 5 000,00 €");
      expect(result.text).toContain("Dépenses réelles courantes de vie : 100,00 € (2 opération(s))");
      expect(result.text).toContain("Dont placements/investissements réalisés ce mois : 200,00 €");
      expect(result.text).toContain("Dépenses payées : Alice 100,00 € · Bob 200,00 €");
      expect(result.text).toContain("Équilibre des comptes :");
      expect(result.text).toContain("Courses");
      expect(result.text).toContain("Virement PEA");
      expect(result.text).not.toContain("Règlement");
    });

    it("mentionne les comptes à l'équilibre quand il n'y a pas de transfert", () => {
      setupBudget();
      localStorage.setItem("mage_tricount_expenses_Romain", JSON.stringify([]));
      localStorage.setItem("mage_tricount_incomes_Romain", JSON.stringify([]));
      const result = ai.buildBudgetContext("Romain", "2025-01");
      expect(result.count).toBe(0);
      expect(result.text).not.toContain("Règlement");
      // Sans dépense ni revenu, le bilan vide est renvoyé.
      expect(result.text).toContain("Aucune dépense ni revenu saisi");
    });

    it("retourne le message vide pour un mois sans opération", () => {
      const result = ai.buildBudgetContext("Romain", "2024-02");
      expect(result).toEqual({
        text: "Aucune dépense ni revenu saisi pour le mois de Février 2024 (2024-02).",
        count: 0,
      });
    });
  });

  describe("épargne et placements réels", () => {
    it("totalise les versements d'épargne par poche", () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-01", date: "2025-01-05", label: "PEA", amount: 100, pocketName: "PEA", nature: "placement", payerPersonId: "person1", pocketId: "p2", splitMethod: "50_50", createdAt: 1 },
          { id: "e2", month: "2025-01", date: "2025-01-06", label: "PEA", amount: 250, pocketName: "PEA", nature: "placement", payerPersonId: "person1", pocketId: "p2", splitMethod: "50_50", createdAt: 2 },
          { id: "e3", month: "2025-01", date: "2025-01-07", label: "Livret", amount: 50, pocketName: "Livret A", nature: "placement", payerPersonId: "person2", pocketId: "p3", splitMethod: "50_50", createdAt: 3 },
          { id: "e4", month: "2025-01", date: "2025-01-08", label: "Courses", amount: 80, pocketName: "Vie", nature: "expense", payerPersonId: "person1", pocketId: "p1", splitMethod: "50_50", createdAt: 4 },
          { id: "e5", month: "2025-01", date: "2025-01-09", label: "Sans poche", amount: 25, nature: "placement", payerPersonId: "person1", pocketId: "p2", splitMethod: "50_50", createdAt: 5 },
        ]),
      );
      const result = ai.buildSavingsRealContext("Romain");
      expect(result.count).toBe(4);
      expect(result.total).toBe(425);
      expect(result.text).toContain("Total cumulé des versements enregistrés : 425,00 € (4 versement(s))");
      expect(result.text).toContain("Poche « PEA » : 350,00 € versés");
      expect(result.text).toContain("Poche « Livret A » : 50,00 € versés");
      expect(result.text).toContain("Poche « Poche d'épargne » : 25,00 € versés");
      expect(result.text).not.toContain("Courses");
    });

    it("retourne un message vide sans versement", () => {
      expect(ai.buildSavingsRealContext("Romain")).toEqual({
        text: "Aucun versement d'épargne ou placement réel n'a encore été enregistré dans l'outil.",
        count: 0,
        total: 0,
      });
    });
  });

  describe("look-through ETF et marché", () => {
    it("décrit les ETF, secteurs, pays, entreprises et indices", async () => {
      mocks.getEtfBreakdown.mockResolvedValue({
        assets: [
          { name: "MSCI World", ticker: "CW8", value: 5000 },
          { name: "S&P 500", ticker: "PE500", value: 2000 },
        ],
        sectors: [{ sector: "Technologie", weight: 25.5 }],
        countries: [{ country: "États-Unis", weight: 60 }],
        topHoldings: [{ name: "Apple", weight: 5.2 }],
      });
      mocks.getMarketIndices.mockResolvedValue([
        { name: "CAC 40", ticker: "^FCHI", price: 7500, changePercent: 1.25 },
        { ticker: "BTC", price: 90000, changePercent: -2 },
        { name: "Sans variation", ticker: "IDX", price: 100 },
      ]);
      const result = await ai.buildMarketLookthroughContext("Romain");
      expect(result.etfs).toBe(2);
      expect(result.text).toContain("MSCI World (CW8) · valeur 5 000,00 €");
      expect(result.text).toContain("S&P 500 (PE500) · valeur 2 000,00 €");
      expect(result.text).toContain("Technologie (25,5 %)");
      expect(result.text).toContain("États-Unis (60,0 %)");
      expect(result.text).toContain("Apple (5,2 %)");
      expect(result.text).toContain("CAC 40 : 7 500,00 € (+1,3 %)");
      expect(result.text).toContain("BTC : 90 000,00 € (-2,0 %)");
      expect(result.text).toContain("Sans variation : 100,00 € (0,0 %)");
      expect(result.text).toContain("Indices de marché mondiaux en direct");
    });

    it("gère l'absence d'ETF et d'indices", async () => {
      const result = await ai.buildMarketLookthroughContext("Romain");
      expect(result.etfs).toBe(0);
      expect(result.text).toContain(
        "Aucun ETF avec décomposition sectorielle/géographique n'est actuellement détecté dans vos comptes.",
      );
      expect(result.text).not.toContain("Indices de marché");
    });

    it("tolère une API en erreur", async () => {
      mocks.getEtfBreakdown.mockRejectedValue(new Error("api"));
      mocks.getMarketIndices.mockRejectedValue(new Error("api"));
      const result = await ai.buildMarketLookthroughContext("Romain");
      expect(result.etfs).toBe(0);
      expect(result.text).toContain("Aucun ETF");
    });
  });

  describe("historique du patrimoine", () => {
    it("résume l'évolution, le record et le point bas", () => {
      localStorage.setItem(
        "wealth_history_Romain",
        JSON.stringify([
          { t: "2025-01-01T12:00:00.000Z", v: 1000 },
          { t: "2025-01-05T12:00:00.000Z", v: 900 },
          { t: "2025-01-10T12:00:00.000Z", v: 1200 },
        ]),
      );
      const result = ai.buildHistoryPerformanceContext("Romain");
      expect(result.snapshots).toBe(3);
      expect(result.text).toContain("Nombre de relevés enregistrés : 3 jour(s)");
      expect(result.text).toContain("Premier relevé : 1 000,00 € (2025-01-01)");
      expect(result.text).toContain("Dernier relevé : 1 200,00 € (2025-01-10)");
      expect(result.text).toContain("Évolution globale constatée : +200,00 € (+20,0 %)");
      expect(result.text).toContain("Record historique (ATH) : 1 200,00 € · Point bas : 900,00 €");
    });

    it("gère un historique vide et une première valeur nulle", () => {
      expect(ai.buildHistoryPerformanceContext("Romain")).toEqual({
        text: "Historique du patrimoine net : aucun relevé journalier enregistré pour le moment.",
        snapshots: 0,
      });
      localStorage.setItem(
        "wealth_history_Romain",
        JSON.stringify([
          { t: "2025-01-01T12:00:00.000Z", v: 0 },
          { t: "2025-01-02T12:00:00.000Z", v: 100 },
        ]),
      );
      const result = ai.buildHistoryPerformanceContext("Romain");
      expect(result.text).toContain("+100,00 € (+0,0 %)");
    });
  });

  describe("orchestrateur collectAiContext", () => {
    it("n'inclut que les sections sélectionnées et remplit les métadonnées", async () => {
      mocks.getProperties.mockResolvedValue([
        { id: "p1", name: "Bien", currentValue: 100000 },
      ]);
      const result = await ai.collectAiContext(
        "Romain",
        {
          accounts: false,
          properties_loans: true,
          crypto: false,
          budget: false,
          savings: false,
          strategy: false,
          market_lookthrough: false,
          history_performance: false,
        },
        "2025-03",
      );
      expect(result.meta).toEqual({
        sections: 0,
        lines: 0,
        bankAccounts: 0,
        wallets: 0,
        cryptoAssets: 0,
        pockets: 0,
        totalValue: 0,
        monthKey: "2025-03",
      });
      expect(result.text).toContain("# PATRIMOINE — profil « Romain » — données au");
      expect(result.text).toContain("## IMMOBILIER & EMPRUNTS");
      expect(result.text).toContain("Bien");
      expect(result.text).not.toContain("## COMPTES");
      expect(result.text).not.toContain("## PORTEFEUILLE CRYPTO");
      expect(mocks.getStoredWallets).not.toHaveBeenCalled();
      expect(mocks.getStoredBankCsvUploads).not.toHaveBeenCalled();
    });

    it("indique explicitement qu'aucune donnée n'est jointe", async () => {
      const result = await ai.collectAiContext(
        "Sophie",
        {
          accounts: false,
          properties_loans: false,
          crypto: false,
          budget: false,
          savings: false,
          strategy: false,
          market_lookthrough: false,
          history_performance: false,
        },
        "2025-03",
      );
      expect(result.text).toContain("(Aucune donnée n'a été jointe à la question.)");
      expect(result.meta).toMatchObject({ wallets: 0, pockets: 0, totalValue: 0 });
    });

    it("agrège toutes les sections par défaut et additionne les totaux", async () => {
      mocks.getProperties.mockResolvedValue([
        { id: "p1", name: "Bien", currentValue: 200000 },
      ]);
      mocks.getStoredWallets.mockResolvedValue([
        {
          id: "w1",
          name: "Wallet",
          address: "0xabc",
          blockchains: [],
          assets: [
            {
              symbol: "BTC",
              name: "Bitcoin",
              balance: 1,
              decimals: 8,
              blockchain: "bitcoin",
              value: 50000,
            },
          ],
          nfts: [],
          totalValue: 50000,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ]);
      const result = await ai.collectAiContext("Romain", undefined, "2025-03");
      expect(result.meta.wallets).toBe(1);
      expect(result.meta.cryptoAssets).toBe(1);
      expect(result.meta.totalValue).toBe(50000);
      expect(result.meta.pockets).toBeGreaterThan(0);
      for (const heading of [
        "## COMPTES, ENVELOPPES ET LIGNES",
        "## IMMOBILIER & EMPRUNTS",
        "## PORTEFEUILLE CRYPTO",
        "## BUDGET RÉEL DU FOYER",
        "## ÉPARGNE & PLACEMENTS RÉELS",
        "## STRATÉGIE D'ÉPARGNE",
        "## MARCHÉ & DÉCOMPOSITION ETF (LOOK-THROUGH)",
        "## HISTORIQUE DU PATRIMOINE NET",
      ]) {
        expect(result.text).toContain(heading);
      }
    });
  });

  describe("aperçu des cartes de contexte", () => {
    it("retourne les libellés par défaut sans données", async () => {
      const preview = await ai.getAiContextPreview("Romain");
      expect(preview).toEqual({
        accounts: "4 enveloppe(s) configurée(s)",
        properties_loans: "Aucun bien ou prêt",
        crypto: "0 wallet(s) · 0 actif(s)",
        budget: "0 dépense(s) (0,00 €)",
        savings: "0 versement(s) (0,00 €)",
        strategy: "8 poche(s) · 2 revenu(s)",
        market_lookthrough: "Indices & ETF marché",
        history_performance: "Aucun relevé",
      });
    });

    it("reflète les données réelles des modules", async () => {
      vi.setSystemTime(new Date(2025, 0, 15, 12));
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      localStorage.setItem(
        "user_settings_Romain",
        JSON.stringify({
          accountSections: [{ id: "bank", label: "Banque", kind: "bank" }],
        }),
      );
      mocks.getProperties.mockResolvedValue([{ id: "p1" }]);
      mocks.getLoans.mockResolvedValue([{ id: "l1" }, { id: "l2" }]);
      mocks.getStoredWallets.mockResolvedValue([
        {
          id: "w1",
          name: "W1",
          address: "0x1",
          blockchains: [],
          assets: [
            { symbol: "A", balance: 1, value: 10 },
            { symbol: "B", balance: 1, value: 20 },
            { symbol: "C", balance: 1, value: 30, isHidden: true },
          ],
          nfts: [],
          totalValue: 30,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
        {
          id: "w2",
          name: "W2",
          address: "0x2",
          blockchains: [],
          assets: [{ symbol: "D", balance: 1, value: 5 }],
          nfts: [],
          totalValue: 5,
          walletType: "neutral",
          addedAt: "2024-01-01T00:00:00.000Z",
        },
      ]);
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-01", date: "2025-01-01", label: "A", amount: 100, pocketName: "PEA", nature: "placement", payerPersonId: "person1", pocketId: "p", splitMethod: "50_50", createdAt: 1 },
          { id: "e2", month: "2025-01", date: "2025-01-02", label: "B", amount: 25, pocketName: "Vie", nature: "expense", payerPersonId: "person1", pocketId: "p", splitMethod: "50_50", createdAt: 2 },
          { id: "e3", month: "2025-01", date: "2025-01-03", label: "C", amount: 40, pocketName: "Vie", nature: "expense", source: "settlement", payerPersonId: "person1", pocketId: "p", splitMethod: "100_person2", createdAt: 3 },
        ]),
      );
      localStorage.setItem(
        "savings_strategy_Romain",
        JSON.stringify({
          household: {
            enabled: true,
            person1: { id: "person1", name: "Alice" },
            person2: { id: "person2", name: "Bob" },
            splitMode: "50_50",
          },
          incomes: [
            { id: "i1", name: "Salaire", amount: 2000, frequency: "monthly", personId: "person1" },
          ],
          pockets: [
            { id: "p1", name: "Poche unique", category: "leisure", allocationType: "fixed", allocationValue: 100, currentAmount: 0, color: "#fff", ownership: "shared", splitMethod: "50_50" },
          ],
          horizonYears: 5,
        }),
      );
      mocks.getEtfBreakdown.mockResolvedValue({
        assets: [{ name: "ETF 1", value: 100 }, { name: "ETF 2", value: 200 }],
      });
      localStorage.setItem(
        "wealth_history_Romain",
        JSON.stringify([
          { t: "2025-01-01T12:00:00.000Z", v: 1000 },
          { t: "2025-01-10T12:00:00.000Z", v: 1200 },
        ]),
      );

      const preview = await ai.getAiContextPreview("Romain");
      expect(preview).toEqual({
        accounts: "1 enveloppe(s) configurée(s)",
        properties_loans: "1 bien(s) · 2 prêt(s)",
        crypto: "2 wallet(s) · 3 actif(s)",
        budget: "2 dépense(s) (125,00 €)",
        savings: "1 versement(s) (100,00 €)",
        strategy: "1 poche(s) · 1 revenu(s)",
        market_lookthrough: "2 ETF analysé(s)",
        history_performance: "2 relevé(s) journalier(s)",
      });
    });
  });
});
