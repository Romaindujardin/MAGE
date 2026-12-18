import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TricountExpense, TricountIncome } from "../../../src/types";

const jsonResponse = (body: unknown, ok = true) =>
  ({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  }) as unknown as Response;

const makeStrategy = (overrides: Record<string, any> = {}) =>
  ({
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
      {
        id: "p1",
        name: "Charges",
        category: "fixed_expense",
        allocationType: "fixed",
        allocationValue: 500,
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
        currentAmount: 0,
        color: "#0f0",
        ownership: "shared",
        splitMethod: "50_50",
        pocketType: "placement",
      },
    ],
    horizonYears: 10,
    ...overrides,
  }) as any;

const USER = "Romain";

describe("tricountStorage", () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn();

  beforeAll(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  let mod: typeof import("../../../src/utils/tricountStorage");

  beforeAll(async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    mod = await import("../../../src/utils/tricountStorage");
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    vi.clearAllTimers();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(jsonResponse({}));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllTimers();
  });

  describe("libellés et prédicats de poches", () => {
    it("formate les mois en français", () => {
      expect(mod.formatMonthLabel("2025-01")).toBe("Janvier 2025");
      expect(mod.formatMonthLabel("2025-12")).toBe("Décembre 2025");
      expect(mod.formatMonthLabel("invalide")).toBe("invalide");
      expect(mod.formatMonthLabel("")).toBe("");
    });

    it("classe les poches de placement et de dépense", () => {
      expect(mod.isPlacementPocket(null)).toBe(false);
      expect(mod.isPlacementPocket(undefined)).toBe(false);
      expect(mod.isPlacementPocket({ category: "fixed_expense" })).toBe(false);
      expect(mod.isPlacementPocket({ category: "leisure" })).toBe(true);
      expect(mod.isPlacementPocket({ category: "investment" })).toBe(true);
      expect(mod.isPlacementPocket({ category: "fixed_expense", pocketType: "placement" })).toBe(true);
      expect(mod.isPlacementPocket({ category: "investment", pocketType: "expense" })).toBe(false);
    });

    it("identifie les règlements d'équilibre et les versements de placement", () => {
      expect(mod.isSettlementExpense(null)).toBe(false);
      expect(mod.isSettlementExpense({ source: "manual" })).toBe(false);
      expect(mod.isSettlementExpense({ source: "settlement" })).toBe(true);

      expect(mod.isPlacementExpense(null, null)).toBe(false);
      expect(
        mod.isPlacementExpense(
          { nature: "placement", source: "settlement" },
          { category: "investment" },
        ),
      ).toBe(false);
      expect(mod.isPlacementExpense({ nature: "expense" }, { pocketType: "placement" })).toBe(true);
      expect(mod.isPlacementExpense({ nature: "placement" }, { category: "fixed_expense" })).toBe(true);
      expect(mod.isPlacementExpense({ nature: "expense" }, { category: "fixed_expense" })).toBe(false);
    });

    it("autorise les règlements uniquement dans les poches de dépense de vie", () => {
      expect(mod.isSettlementPocket(null)).toBe(false);
      expect(mod.isSettlementPocket({ category: "fixed_expense" })).toBe(true);
      expect(mod.isSettlementPocket({ category: "leisure" })).toBe(true);
      expect(mod.isSettlementPocket({ category: "investment" })).toBe(false);
      expect(mod.isSettlementPocket({ category: "investment", pocketType: "expense" })).toBe(true);
      expect(mod.isSettlementPocket({ category: "fixed_expense", pocketType: "placement" })).toBe(false);
    });
  });

  describe("dépenses et revenus locaux", () => {
    const expense = (
      overrides: Partial<TricountExpense> = {},
    ): TricountExpense => ({
      id: "e1",
      month: "2025-01",
      date: "2025-01-05",
      label: "Courses",
      amount: 100,
      payerPersonId: "person1",
      pocketId: "p1",
      pocketName: "Charges",
      splitMethod: "50_50",
      nature: "expense",
      source: "manual",
      createdAt: 1,
      ...overrides,
    });
    const income = (
      overrides: Partial<TricountIncome> = {},
    ): TricountIncome => ({
      id: "i1",
      month: "2025-01",
      date: "2025-01-01",
      label: "Salaire",
      amount: 3000,
      beneficiaryPersonId: "person1",
      createdAt: 1,
      ...overrides,
    });

    it("lit, sauvegarde et trie les dépenses par mois", async () => {
      expect(mod.getStoredExpenses(USER)).toEqual([]);
      const listener = vi.fn();
      window.addEventListener("tricount_data_updated", listener);
      mod.saveStoredExpenses(
        [
          expense({ id: "e1", date: "2025-01-02" }),
          expense({ id: "e2", date: "2025-01-10", month: "2025-01" }),
          expense({ id: "e3", month: "2025-02", date: "2025-02-01" }),
        ],
        USER,
      );
      expect(
        mod.getExpensesForMonth("2025-01", USER).map((e) => e.id),
      ).toEqual([
        "e2",
        "e1",
      ]);
      expect(listener).toHaveBeenCalledTimes(1);
      await mod.flushTricountWrites();
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/tricount/sync"),
        expect.objectContaining({ method: "POST" }),
      );
      window.removeEventListener("tricount_data_updated", listener);
    });

    it("ajoute puis met à jour une dépense par identifiant", () => {
      mod.addOrUpdateExpense(expense({ id: "e1", label: "Ancien" }), USER);
      mod.addOrUpdateExpense(expense({ id: "e2", label: "Autre" }), USER);
      mod.addOrUpdateExpense(
        expense({ id: "e1", label: "Nouveau", amount: 50 }),
        USER,
      );
      const stored = mod.getStoredExpenses(USER);
      expect(stored).toHaveLength(2);
      expect(stored.find((e) => e.id === "e1")).toMatchObject({
        label: "Nouveau",
        amount: 50,
      });
    });

    it("supprime une dépense localement et côté serveur dans l'ordre", async () => {
      const order: string[] = [];
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        order.push(`${init?.method || "GET"} ${url}`);
        return Promise.resolve(jsonResponse({}));
      });
      mod.saveStoredExpenses([expense(), expense({ id: "e2" })], "Sophie");
      await mod.flushTricountWrites();
      order.length = 0;
      await mod.deleteExpense("e1", "Sophie");
      await mod.flushTricountWrites();
      expect(mod.getStoredExpenses("Sophie").map((e) => e.id)).toEqual(["e2"]);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/tricount/expenses/e1?user_id=Sophie"),
        expect.objectContaining({ method: "DELETE" }),
      );
      const deleteIndex = order.findIndex((entry) => entry.startsWith("DELETE "));
      const syncIndex = order.findIndex(
        (entry) =>
          entry.startsWith("POST ") &&
          entry.endsWith("/database/tricount/sync"),
      );
      expect(deleteIndex).toBeGreaterThanOrEqual(0);
      expect(syncIndex).toBeGreaterThan(deleteIndex);
    });

    it("tolère un stockage de dépenses corrompu ou non tableau", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem("mage_tricount_expenses_Romain", "{invalide");
      expect(mod.getStoredExpenses(USER)).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
      localStorage.setItem("mage_tricount_expenses_Romain", JSON.stringify({ a: 1 }));
      expect(mod.getStoredExpenses(USER)).toEqual([]);
    });

    it("isole les dépenses et revenus entre deux profils", () => {
      mod.addOrUpdateExpense(expense({ id: "alice-1" }), "Alice");
      mod.addOrUpdateExpense(expense({ id: "bob-1" }), "Bob");
      mod.addOrUpdateIncome(income({ id: "alice-i" }), "Alice");
      expect(mod.getStoredExpenses("Alice").map((e) => e.id)).toEqual(["alice-1"]);
      expect(mod.getStoredExpenses("Bob").map((e) => e.id)).toEqual(["bob-1"]);
      expect(mod.getStoredIncomes("Alice").map((i) => i.id)).toEqual(["alice-i"]);
      expect(mod.getStoredIncomes("Bob")).toEqual([]);
      expect(localStorage.getItem("mage_tricount_expenses_Alice")).toBeTruthy();
      expect(localStorage.getItem("mage_tricount_expenses_Bob")).toBeTruthy();
      expect(() => mod.getStoredExpenses("")).toThrow(/Profil requis/);
      expect(() => mod.getStoredExpenses(undefined as any)).toThrow(/Profil requis/);
    });

    it("migre une seule fois l'ancienne clé globale vers le profil courant", () => {
      localStorage.setItem(
        "mage_tricount_expenses",
        JSON.stringify([expense({ id: "legacy-1" })]),
      );
      expect(mod.getStoredExpenses("Alice").map((e) => e.id)).toEqual([
        "legacy-1",
      ]);
      expect(localStorage.getItem("mage_tricount_expenses")).toBeNull();
      expect(localStorage.getItem("mage_tricount_expenses_Alice")).toBeTruthy();
      // Un autre profil ne récupère pas les données migrées.
      expect(mod.getStoredExpenses("Bob")).toEqual([]);
    });

    it("lit, sauvegarde, trie et supprime les revenus", async () => {
      expect(mod.getStoredIncomes(USER)).toEqual([]);
      mod.saveStoredIncomes(
        [
          income({ id: "i1", date: "2025-01-01" }),
          income({ id: "i2", date: "2025-01-10", month: "2025-01" }),
          income({ id: "i3", month: "2025-02", date: "2025-02-01" }),
        ],
        USER,
      );
      expect(
        mod.getIncomesForMonth("2025-01", USER).map((i) => i.id),
      ).toEqual(["i2", "i1"]);
      mod.addOrUpdateIncome(income({ id: "i1", amount: 3200 }), USER);
      mod.addOrUpdateIncome(income({ id: "i4", amount: 100 }), USER);
      expect(mod.getStoredIncomes(USER)).toHaveLength(4);
      expect(
        mod.getStoredIncomes(USER).find((i) => i.id === "i1")?.amount,
      ).toBe(3200);
      await mod.deleteIncome("i4", USER);
      expect(mod.getStoredIncomes(USER).some((i) => i.id === "i4")).toBe(false);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/tricount/incomes/i4?user_id=Romain"),
        expect.objectContaining({ method: "DELETE" }),
      );
    });

    it("tolère un stockage de revenus corrompu", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem("mage_tricount_incomes_Romain", "[]");
      expect(mod.getStoredIncomes(USER)).toEqual([]);
      localStorage.setItem("mage_tricount_incomes_Romain", "pas du json");
      expect(mod.getStoredIncomes(USER)).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe("règlement d'équilibre", () => {
    it("construit un règlement valide avec les valeurs par défaut", () => {
      const settlement = mod.buildSettlementExpense({
        amount: 185.505,
        debtor: "person1",
        creditor: "person2",
        month: "2025-01",
        createdAt: 123,
      });
      expect(settlement).toMatchObject({
        month: "2025-01",
        date: "2025-01-01",
        label: "Règlement de l'équilibre Tricount",
        amount: 185.51,
        payerPersonId: "person1",
        pocketId: "unallocated",
        pocketName: "Autre / Non classé",
        nature: "expense",
        splitMethod: "100_person2",
        source: "settlement",
        createdAt: 123,
      });
      expect(settlement?.id).toMatch(/^exp-settle-/);
    });

    it("respecte les champs personnalisés", () => {
      const settlement = mod.buildSettlementExpense({
        amount: 50,
        debtor: "person2",
        creditor: "person1",
        month: "2025-02",
        date: "2025-02-10",
        pocketId: "p1",
        pocketName: "Charges",
        subPocketId: "s1",
        subPocketName: "Loyer",
        label: "Solde",
        notes: "Virement",
        id: "custom-id",
        createdAt: 5,
      });
      expect(settlement).toMatchObject({
        id: "custom-id",
        date: "2025-02-10",
        amount: 50,
        pocketId: "p1",
        pocketName: "Charges",
        subPocketId: "s1",
        subPocketName: "Loyer",
        label: "Solde",
        notes: "Virement",
        splitMethod: "100_person1",
      });
    });

    it("refuse les règlements invalides", () => {
      const base = {
        amount: 50,
        debtor: "person1",
        creditor: "person2",
        month: "2025-01",
      } as const;
      expect(mod.buildSettlementExpense({ ...base, amount: 0 })).toBeNull();
      expect(mod.buildSettlementExpense({ ...base, amount: -10 })).toBeNull();
      expect(mod.buildSettlementExpense({ ...base, amount: Number.NaN })).toBeNull();
      expect(mod.buildSettlementExpense({ ...base, amount: "abc" as any })).toBeNull();
      expect(
        mod.buildSettlementExpense({ ...base, creditor: "person1" }),
      ).toBeNull();
      expect(mod.buildSettlementExpense({ ...base, month: "  " })).toBeNull();
      expect(mod.buildSettlementExpense({ ...base, month: "" })).toBeNull();
    });
  });

  describe("rattachement des lignes bancaires", () => {
    it("décale ou supprime les bankRowId après suppression d'une ligne CSV", () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e0", bankRowId: "upload:0" },
          { id: "e1", bankRowId: "upload:1" },
          { id: "e2", bankRowId: "upload:2" },
          { id: "e3", bankRowId: "upload:ref:REF", bankReference: "REF" },
          { id: "e4", bankRowId: "autre:2" },
          { id: "e5", bankRowId: "upload:abc" },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "i0", bankRowId: "upload:0" },
          { id: "i2", bankRowId: "upload:2" },
        ]),
      );

      mod.rebindBankRowIdsAfterCsvRowDelete("upload", 1, "REF", USER);

      const expenses = mod.getStoredExpenses(USER);
      expect(expenses.find((e) => e.id === "e0")?.bankRowId).toBe("upload:0");
      expect(expenses.find((e) => e.id === "e1")?.bankRowId).toBeUndefined();
      expect(expenses.find((e) => e.id === "e2")?.bankRowId).toBe("upload:1");
      expect(expenses.find((e) => e.id === "e3")?.bankRowId).toBeUndefined();
      expect(expenses.find((e) => e.id === "e4")?.bankRowId).toBe("autre:2");
      expect(expenses.find((e) => e.id === "e5")?.bankRowId).toBe("upload:abc");
      const incomes = mod.getStoredIncomes(USER);
      expect(incomes.find((i) => i.id === "i0")?.bankRowId).toBe("upload:0");
      expect(incomes.find((i) => i.id === "i2")?.bankRowId).toBe("upload:1");
    });

    it("ignore les paramètres invalides", () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([{ id: "e0", bankRowId: "upload:0" }]),
      );
      mod.rebindBankRowIdsAfterCsvRowDelete("", 0, undefined, USER);
      mod.rebindBankRowIdsAfterCsvRowDelete("upload", Number.NaN, undefined, USER);
      expect(mod.getStoredExpenses(USER)[0].bankRowId).toBe("upload:0");
    });
  });

  describe("configuration mensuelle et stratégie", () => {
    it("lit et sauvegarde les configurations mensuelles", () => {
      expect(mod.getStoredConfigs(USER)).toEqual({});
      mod.saveMonthlyConfig(
        { month: "2025-01", p1Income: 3000, p2Income: 2000 },
        USER,
      );
      expect(mod.getStoredConfigs(USER)["2025-01"]).toMatchObject({
        p1Income: 3000,
        p2Income: 2000,
      });
    });

    it("tolère des configurations corrompues", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem("mage_tricount_monthly_configs_Romain", "{invalide");
      expect(mod.getStoredConfigs(USER)).toEqual({});
      expect(errorSpy).toHaveBeenCalled();
    });

    it("retourne une configuration vide sans stratégie ni configuration", () => {
      expect(mod.getMonthlyConfig("2025-01", USER)).toEqual({
        month: "2025-01",
        p1Income: 0,
        p2Income: 0,
        isStrategyApplied: false,
      });
    });

    it("applique la stratégie au mois, calcule le taux cible et évite les écritures inutiles", () => {
      const strategy = makeStrategy();
      const config = mod.applyStrategyToMonth("2025-01", strategy, USER);
      expect(config).toMatchObject({
        month: "2025-01",
        p1Income: 3000,
        p2Income: 2000,
        isStrategyApplied: true,
        targetSavingsRate: 10,
      });
      expect(mod.getStoredConfigs(USER)["2025-01"]).toMatchObject({
        p1Income: 3000,
        p2Income: 2000,
      });
      const callsAfterFirst = fetchMock.mock.calls.length;
      const second = mod.applyStrategyToMonth("2025-01", strategy, USER);
      expect(second.p1Income).toBe(3000);
      expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
    });

    it("applique le mode célibataire et les revenus annuels ou partagés", () => {
      const strategy = makeStrategy({
        household: {
          enabled: false,
          person1: { id: "person1", name: "Romain" },
          person2: { id: "person2", name: "Sophie" },
          splitMode: "proportional",
        },
        incomes: [
          { id: "i1", name: "Salaire", amount: 36000, frequency: "yearly", personId: "person1" },
          { id: "i2", name: "Prime", amount: 1200, frequency: "yearly", personId: "person2" },
        ],
        pockets: [
          {
            id: "p2",
            name: "PEA",
            category: "investment",
            allocationType: "percent",
            allocationValue: 10,
            currentAmount: 0,
            color: "#0f0",
            ownership: "shared",
            splitMethod: "50_50",
            pocketType: "placement",
          },
        ],
      });
      const solo = mod.applyStrategyToMonth("2025-02", strategy, USER);
      expect(solo.p1Income).toBe(3100);
      expect(solo.p2Income).toBe(0);
      expect(solo.targetSavingsRate).toBe(10);

      const couple = makeStrategy({
        incomes: [
          { id: "i1", name: "Salaire", amount: 3000, frequency: "monthly", personId: "person1" },
          { id: "i2", name: "Salaire", amount: 2000, frequency: "monthly", personId: "person2" },
          { id: "i3", name: "Prime", amount: 600, frequency: "yearly", personId: "shared" },
        ],
      });
      const shared = mod.applyStrategyToMonth("2025-03", couple, USER);
      expect(shared.p1Income).toBe(3025);
      expect(shared.p2Income).toBe(2025);
      expect(shared.targetSavingsRate).toBe(10);
    });

    it("recalcule une configuration héritée avec les anciens montants factices", () => {
      mod.saveMonthlyConfig(
        { month: "2025-01", p1Income: 3200, p2Income: 2300 },
        USER,
      );
      const config = mod.getMonthlyConfig("2025-01", USER, makeStrategy());
      expect(config).toMatchObject({
        p1Income: 3000,
        p2Income: 2000,
        isStrategyApplied: true,
      });
    });

    it("retourne une configuration existante sans la recalculer", () => {
      mod.saveMonthlyConfig(
        {
          month: "2025-01",
          p1Income: 2800,
          p2Income: 1900,
          notes: "manuelle",
        },
        USER,
      );
      expect(mod.getMonthlyConfig("2025-01", USER, makeStrategy())).toMatchObject({
        p1Income: 2800,
        p2Income: 1900,
        notes: "manuelle",
      });
    });
  });

  describe("calcul de l'équilibre Tricount", () => {
    const exp = (overrides: Record<string, any> = {}) =>
      ({
        id: "e",
        month: "2025-01",
        date: "2025-01-01",
        label: "Dépense",
        amount: 100,
        payerPersonId: "person1",
        pocketId: "p1",
        splitMethod: "50_50",
        createdAt: 1,
        ...overrides,
      }) as any;

    it("gère le mode célibataire", () => {
      const result = mod.calculateTricountBalance(
        [exp({ amount: 100 }), exp({ amount: 50, splitMethod: "100_person2" })],
        3000,
        2000,
        { enabled: false } as any,
      );
      expect(result).toEqual({
        totalSpent: 150,
        totalP1Paid: 150,
        totalP2Paid: 0,
        p1ShouldPay: 150,
        p2ShouldPay: 0,
        debtor: "none",
        creditor: "none",
        transferAmount: 0,
        sharedExpensesCount: 0,
        p1PersonalSpent: 150,
        p2PersonalSpent: 0,
      });
    });

    it("calcule une répartition 50/50 et arrondit au centime", () => {
      const result = mod.calculateTricountBalance(
        [exp({ amount: 101 })],
        3000,
        1000,
      );
      expect(result).toMatchObject({
        totalSpent: 101,
        totalP1Paid: 101,
        totalP2Paid: 0,
        p1ShouldPay: 50.5,
        p2ShouldPay: 50.5,
        debtor: "person2",
        creditor: "person1",
        transferAmount: 50.5,
        sharedExpensesCount: 1,
      });
      const cent = mod.calculateTricountBalance([exp({ amount: 0.01 })], 10, 10);
      expect(cent).toMatchObject({
        p1ShouldPay: 0.01,
        p2ShouldPay: 0,
        transferAmount: 0,
        debtor: "none",
      });
    });

    it("calcule une répartition proportionnelle aux revenus", () => {
      const result = mod.calculateTricountBalance(
        [exp({ amount: 1000, payerPersonId: "person2", splitMethod: "proportional" })],
        3000,
        1000,
      );
      expect(result).toMatchObject({
        p1ShouldPay: 750,
        p2ShouldPay: 250,
        totalP1Paid: 0,
        totalP2Paid: 1000,
        debtor: "person1",
        creditor: "person2",
        transferAmount: 750,
        sharedExpensesCount: 1,
      });
    });

    it("gère les dépenses 100 % personnelles", () => {
      const result = mod.calculateTricountBalance(
        [
          exp({ id: "e1", amount: 40, payerPersonId: "person1", splitMethod: "100_person2" }),
          exp({ id: "e2", amount: 60, payerPersonId: "person2", splitMethod: "100_person1" }),
        ],
        3000,
        1000,
      );
      expect(result).toMatchObject({
        totalSpent: 100,
        totalP1Paid: 40,
        totalP2Paid: 60,
        p1ShouldPay: 60,
        p2ShouldPay: 40,
        p1PersonalSpent: 60,
        p2PersonalSpent: 40,
        debtor: "person1",
        creditor: "person2",
        transferAmount: 20,
        sharedExpensesCount: 0,
      });
    });

    it("retourne un équilibre nul sans dépense", () => {
      const result = mod.calculateTricountBalance([], 3000, 2000);
      expect(result).toMatchObject({
        totalSpent: 0,
        debtor: "none",
        creditor: "none",
        transferAmount: 0,
        sharedExpensesCount: 0,
      });
    });
  });

  describe("bilan budgétaire mensuel", () => {
    const buildData = () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-03", date: "2025-03-02", label: "Courses", amount: 100, payerPersonId: "person1", pocketId: "p1", pocketName: "Charges", splitMethod: "50_50", nature: "expense", source: "manual", createdAt: 1 },
          { id: "e2", month: "2025-03", date: "2025-03-03", label: "Restaurant", amount: 200, payerPersonId: "person2", pocketId: "p1", pocketName: "Charges", splitMethod: "50_50", nature: "expense", source: "manual", createdAt: 2 },
          { id: "e3", month: "2025-03", date: "2025-03-04", label: "Virement PEA", amount: 200, payerPersonId: "person2", pocketId: "p2", pocketName: "PEA", splitMethod: "50_50", nature: "placement", source: "manual", createdAt: 3 },
          { id: "e4", month: "2025-03", date: "2025-03-05", label: "Divers", amount: 30, payerPersonId: "person1", pocketId: "inconnu", splitMethod: "50_50", nature: "expense", source: "manual", createdAt: 4 },
          { id: "e5", month: "2025-03", date: "2025-03-06", label: "Règlement", amount: 50, payerPersonId: "person2", pocketId: "p1", pocketName: "Charges", splitMethod: "100_person1", nature: "expense", source: "settlement", createdAt: 5 },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "i1", month: "2025-03", date: "2025-03-01", label: "Salaire", amount: 3000, beneficiaryPersonId: "person1", createdAt: 1 },
          { id: "i2", month: "2025-03", date: "2025-03-01", label: "Salaire", amount: 2000, beneficiaryPersonId: "person2", createdAt: 2 },
        ]),
      );
    };

    it("calcule les dépenses de vie, placements, capacité d'épargne et comparaisons", () => {
      buildData();
      const summary = mod.calculateMonthlyBudgetSummary(
        "2025-03",
        makeStrategy(),
        USER,
      );
      expect(summary).toMatchObject({
        month: "2025-03",
        totalIncome: 5000,
        p1Income: 3000,
        p2Income: 2000,
        totalExpenses: 330,
        realSavingsAmount: 4670,
        realSavingsRate: 93.4,
        totalPlacements: 200,
        unplacedSavings: 4470,
        targetSavingsRate: 10,
        incomesCount: 2,
        p1BudgetPaid: 130,
        p2BudgetPaid: 400,
      });
      expect(summary.balance).toMatchObject({
        debtor: "person1",
        creditor: "person2",
        transferAmount: 185,
      });
      expect(summary.expenseComparisons).toHaveLength(2);
      expect(summary.expenseComparisons[0]).toMatchObject({
        pocketId: "p1",
        plannedAmount: 500,
        realSpent: 300,
        difference: 200,
        status: "under_budget",
      });
      expect(summary.expenseComparisons[1]).toMatchObject({
        pocketId: "unallocated",
        plannedAmount: 0,
        realSpent: 30,
        difference: -30,
        status: "over_budget",
      });
      expect(summary.placementComparisons).toHaveLength(1);
      expect(summary.placementComparisons[0]).toMatchObject({
        pocketId: "p2",
        plannedAmount: 450,
        realSpent: 200,
        difference: 267,
        status: "under_budget",
      });
      expect(summary.pocketComparisons).toHaveLength(3);
    });

    it("classe un écart inférieur à 0,50 € comme conforme au plan", () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-04", date: "2025-04-02", label: "Petit", amount: 499.6, payerPersonId: "person1", pocketId: "p1", splitMethod: "50_50", nature: "expense", source: "manual", createdAt: 1 },
        ]),
      );
      localStorage.setItem("mage_tricount_incomes_Romain", JSON.stringify([]));
      localStorage.setItem(
        "mage_tricount_monthly_configs_Romain",
        JSON.stringify({
          "2025-04": { month: "2025-04", p1Income: 3000, p2Income: 2000, isStrategyApplied: true, targetSavingsRate: 10 },
        }),
      );
      const summary = mod.calculateMonthlyBudgetSummary(
        "2025-04",
        makeStrategy(),
        USER,
      );
      expect(summary.expenseComparisons[0].status).toBe("exact");
    });

    it("répartit un revenu commun en centimes sans perte", () => {
      localStorage.setItem("mage_tricount_expenses_Romain", JSON.stringify([]));
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "i1", month: "2025-05", date: "2025-05-01", label: "Commun", amount: 0.01, beneficiaryPersonId: "shared", createdAt: 1 },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_monthly_configs_Romain",
        JSON.stringify({
          "2025-05": { month: "2025-05", p1Income: 0, p2Income: 0, isStrategyApplied: true },
        }),
      );
      const summary = mod.calculateMonthlyBudgetSummary(
        "2025-05",
        makeStrategy(),
        USER,
      );
      expect(summary.p1Income).toBe(0.01);
      expect(summary.p2Income).toBe(0);
      expect(summary.totalIncome).toBe(0.01);
    });

    it("gère le mode célibataire dans le bilan mensuel", () => {
      buildData();
      const solo = makeStrategy({
        household: {
          enabled: false,
          person1: { id: "person1", name: "Romain" },
          person2: { id: "person2", name: "Sophie" },
          splitMode: "proportional",
        },
      });
      const summary = mod.calculateMonthlyBudgetSummary("2025-03", solo, USER);
      expect(summary.p1Income).toBe(5000);
      expect(summary.p2Income).toBe(0);
      expect(summary.totalIncome).toBe(5000);
      expect(summary.balance).toMatchObject({
        debtor: "none",
        creditor: "none",
        transferAmount: 0,
      });
      expect(summary.p2BudgetPaid).toBe(0);
    });

    it("retourne un bilan vide pour un mois sans données", () => {
      const summary = mod.calculateMonthlyBudgetSummary(
        "2024-01",
        makeStrategy(),
        USER,
      );
      expect(summary).toMatchObject({
        totalIncome: 0,
        totalExpenses: 0,
        realSavingsAmount: 0,
        totalPlacements: 0,
        unplacedSavings: 0,
        incomesCount: 0,
      });
    });
  });

  describe("mois disponibles et synchronisation serveur", () => {
    it("liste les mois actifs, triés du plus récent au plus ancien", () => {
      vi.setSystemTime(new Date(2025, 2, 15, 12));
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          { id: "e1", month: "2025-01" },
          { id: "e2", month: "2025-02" },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "i1", month: "2025-02" },
          { id: "i2", month: "2024-12" },
        ]),
      );
      expect(mod.getAvailableMonths(USER)).toEqual([
        "2025-03",
        "2025-02",
        "2025-01",
        "2024-12",
      ]);
    });

    it("inclut toujours le mois courant même sans transaction", () => {
      vi.setSystemTime(new Date(2025, 6, 1, 12));
      expect(mod.getAvailableMonths(USER)).toEqual(["2025-07"]);
    });

    it("récupère et pousse les données Tricount vers le serveur", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ expenses: [{ id: "e1" }], incomes: [], configs: {} }),
      );
      const data = await mod.fetchTricountFromDatabase("Jean-Pierre");
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/tricount/data?user_id=Jean-Pierre"),
        expect.objectContaining({ credentials: "include" }),
      );
      expect(data?.expenses).toHaveLength(1);

      fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
      expect(await mod.fetchTricountFromDatabase("Romain")).toBeNull();

      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await mod.fetchTricountFromDatabase("Romain")).toBeNull();

      fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
      expect(await mod.pushTricountToDatabase("Romain")).toBe(true);

      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await mod.pushTricountToDatabase("Romain")).toBe(false);
    });

    it("synchronise les données serveur quand le stockage local est vide", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          expenses: [{ id: "e1", month: "2025-01", label: "Serveur", amount: 10 }],
          incomes: [{ id: "i1", month: "2025-01", label: "Salaire", amount: 100 }],
          configs: { "2025-01": { month: "2025-01", p1Income: 100, p2Income: 0 } },
        }),
      );
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      const listener = vi.fn();
      window.addEventListener("tricount_data_updated", listener);
      await mod.syncTricountWithDatabase("Romain");
      expect(mod.getStoredExpenses(USER).map((e) => e.id)).toEqual(["e1"]);
      expect(mod.getStoredIncomes(USER).map((i) => i.id)).toEqual(["i1"]);
      expect(mod.getStoredConfigs(USER)["2025-01"].p1Income).toBe(100);
      expect(listener).toHaveBeenCalled();
      window.removeEventListener("tricount_data_updated", listener);
    });

    it("remplace le cache local quand la révision serveur change après une restauration", async () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([
          {
            id: "ancien-local",
            month: "2025-01",
            date: "2025-01-01",
            label: "Ancien",
            amount: 99,
            payerPersonId: "person1",
            pocketId: "p1",
            splitMethod: "50_50",
            createdAt: 1,
          },
        ]),
      );
      localStorage.setItem(
        "mage_tricount_tombstones_Romain",
        JSON.stringify({ expenses: { "ancien-local": 1 }, incomes: {} }),
      );
      localStorage.setItem("mage_tricount_revision_Romain", "rev-1");
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          revision: "rev-2",
          expenses: [
            {
              id: "restaure",
              month: "2025-01",
              date: "2025-01-02",
              label: "Restauré",
              amount: 10,
              payerPersonId: "person1",
              pocketId: "p1",
              splitMethod: "50_50",
              createdAt: 2,
            },
          ],
          incomes: [],
          configs: {},
        }),
      );
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      await mod.syncTricountWithDatabase(USER);
      expect(mod.getStoredExpenses(USER).map((e) => e.id)).toEqual(["restaure"]);
      expect(localStorage.getItem("mage_tricount_revision_Romain")).toBe("rev-2");
      const syncCall = fetchMock.mock.calls.find(([url, init]) =>
        String(url).includes("/tricount/sync") && init?.method === "POST",
      );
      const pushed = JSON.parse(String(syncCall?.[1]?.body));
      expect(pushed.expenses.map((e: any) => e.id)).toEqual(["restaure"]);
      expect(pushed.deletedExpenseIds).toEqual([]);
    });

    it("fusionne les rattachements bancaires serveur et ajoute les nouveautés", async () => {
      const baseExpense = {
        id: "e1",
        month: "2025-01",
        date: "2025-01-01",
        label: "Local",
        amount: 10,
        payerPersonId: "person1",
        pocketId: "p1",
        splitMethod: "50_50",
        createdAt: 1,
      };
      localStorage.setItem("mage_tricount_expenses_Romain", JSON.stringify([baseExpense]));
      localStorage.setItem(
        "mage_tricount_incomes_Romain",
        JSON.stringify([
          { id: "i1", month: "2025-01", date: "2025-01-01", label: "Local", amount: 100, beneficiaryPersonId: "person1", createdAt: 1 },
        ]),
      );
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          expenses: [
            { ...baseExpense, bankRowId: "upload:3", bankReference: "REF" },
            { ...baseExpense, id: "e2", label: "Nouveau serveur" },
          ],
          incomes: [
            { id: "i1", month: "2025-01", date: "2025-01-01", label: "Local", amount: 100, beneficiaryPersonId: "person1", createdAt: 1, bankRowId: "upload:4" },
          ],
          configs: {},
        }),
      );
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      await mod.syncTricountWithDatabase("Romain");
      const expenses = mod.getStoredExpenses(USER);
      expect(expenses).toHaveLength(2);
      expect(expenses.find((e) => e.id === "e1")).toMatchObject({
        bankRowId: "upload:3",
        bankReference: "REF",
      });
      expect(mod.getStoredIncomes(USER)[0].bankRowId).toBe("upload:4");
    });

    it("conserve une tombstone hors ligne et la rejoue au sync (SEC-02)", async () => {
      const baseExpense = {
        month: "2025-01",
        date: "2025-01-01",
        label: "Local",
        amount: 10,
        payerPersonId: "person1",
        pocketId: "p1",
        splitMethod: "50_50",
        createdAt: 1,
      };
      mod.saveStoredExpenses(
        [
          { id: "e1", ...baseExpense },
          { id: "e2", ...baseExpense },
        ] as any,
        USER,
      );
      await mod.flushTricountWrites();
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(jsonResponse({}, false));
      await mod.deleteExpense("e1", USER);
      expect(
        localStorage.getItem("mage_tricount_tombstones_Romain"),
      ).toContain("e1");

      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          expenses: [
            { id: "e1", ...baseExpense },
            { id: "e2", ...baseExpense },
          ],
          incomes: [],
          configs: {},
        }),
      );
      let pushedBody: any = null;
      fetchMock.mockImplementation((url: string, init?: RequestInit) => {
        if (init?.method === "POST" && url.includes("/tricount/sync")) {
          pushedBody = JSON.parse(String(init.body));
        }
        return Promise.resolve(jsonResponse({}, true));
      });
      await mod.syncTricountWithDatabase(USER);
      expect(mod.getStoredExpenses(USER).map((e) => e.id)).toEqual(["e2"]);
      expect(pushedBody?.deletedExpenseIds).toContain("e1");
      expect(
        JSON.parse(
          localStorage.getItem("mage_tricount_tombstones_Romain") || "{}",
        ).expenses?.e1,
      ).toBeUndefined();
    });

    it("applique une tombstone serveur sans ressusciter la dépense locale", async () => {
      const baseExpense = {
        month: "2025-01",
        date: "2025-01-01",
        label: "Local",
        amount: 10,
        payerPersonId: "person1",
        pocketId: "p1",
        splitMethod: "50_50",
        createdAt: 1,
      };
      mod.saveStoredExpenses(
        [
          { id: "e1", ...baseExpense },
          { id: "e2", ...baseExpense },
        ] as any,
        USER,
      );
      await mod.flushTricountWrites();
      fetchMock.mockReset();
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          expenses: [
            { id: "e1", ...baseExpense },
            { id: "e2", ...baseExpense },
          ],
          incomes: [],
          configs: {},
          deletedExpenseIds: ["e1"],
        }),
      );
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      await mod.syncTricountWithDatabase(USER);
      expect(mod.getStoredExpenses(USER).map((e) => e.id)).toEqual(["e2"]);
    });

    it("pousse les données locales quand le serveur n'a rien", async () => {
      localStorage.setItem(
        "mage_tricount_expenses_Romain",
        JSON.stringify([{ id: "e1", month: "2025-01", amount: 10 }]),
      );
      fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      await mod.syncTricountWithDatabase("Romain");
      expect(fetchMock.mock.calls.some((c) => c[1]?.method === "POST")).toBe(
        true,
      );
    });
  });
});
