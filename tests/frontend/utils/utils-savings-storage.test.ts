import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
      splitMode: "proportional",
    },
    incomes: [
      { id: "i1", name: "Salaire Alice", amount: 3000, frequency: "monthly", personId: "person1" },
      { id: "i2", name: "Salaire Bob", amount: 2000, frequency: "monthly", personId: "person2" },
    ],
    pockets: [],
    horizonYears: 10,
    ...overrides,
  }) as any;

describe("savingsStorage", () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn();

  beforeAll(() => {
    vi.stubGlobal("fetch", fetchMock);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  let mod: typeof import("../../../src/utils/savingsStorage");

  beforeAll(async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    mod = await import("../../../src/utils/savingsStorage");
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

  describe("utilisateurs et stratégie par défaut", () => {
    it("lit les profils de l'outil sans inventer de noms implicites", () => {
      expect(mod.getToolUsers()).toEqual([]);
      localStorage.setItem("mage_account_usernames", JSON.stringify(["Alice", "Bob", "Charlie"]));
      expect(mod.getToolUsers()).toEqual(["Alice", "Bob"]);
      // La clé serveur est prioritaire sur l'ancienne clé locale.
      localStorage.setItem("mage_users", JSON.stringify(["Zoe"]));
      expect(mod.getToolUsers()).toEqual(["Alice", "Bob"]);
      localStorage.removeItem("mage_account_usernames");
      expect(mod.getToolUsers()).toEqual(["Zoe"]);
      localStorage.setItem("mage_users", JSON.stringify([]));
      expect(mod.getToolUsers()).toEqual([]);
      localStorage.removeItem("mage_users");
      localStorage.setItem("mage_current_user", "Romain");
      expect(mod.getToolUsers()).toEqual(["Romain"]);
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem("mage_users", "{invalide");
      expect(mod.getToolUsers()).toEqual([]);
      expect(errorSpy).toHaveBeenCalled();
    });

    it("expose une stratégie par défaut solo cohérente sans foyer explicite", () => {
      expect(mod.DEFAULT_SAVINGS_STRATEGY.household?.enabled).toBe(true);
      expect(mod.DEFAULT_SAVINGS_STRATEGY.incomes.length).toBeGreaterThan(0);
      expect(mod.DEFAULT_SAVINGS_STRATEGY.pockets.length).toBeGreaterThan(0);
      expect(mod.DEFAULT_SAVINGS_STRATEGY.horizonYears).toBe(20);
      const solo = mod.getSavingsStrategy("Romain");
      expect(solo.horizonYears).toBe(20);
      expect(solo.incomes).toEqual(mod.DEFAULT_SAVINGS_STRATEGY.incomes);
      expect(solo.household).toMatchObject({
        enabled: false,
        mode: "solo",
        person1: { id: "person1", name: "Romain" },
      });
    });

    it("isole les stratégies par profil : aucun repli sur le partenaire", () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      const bobStrategy = makeStrategy({
        horizonYears: 25,
        household: {
          enabled: true,
          person1: { id: "person1", name: "Bob" },
          person2: { id: "person2", name: "Alice" },
          splitMode: "50_50",
        },
      });
      localStorage.setItem("savings_strategy_Bob", JSON.stringify(bobStrategy));
      // Alice n'a aucune stratégie : elle ne doit jamais recevoir celle de Bob.
      const alice = mod.getSavingsStrategy("Alice");
      expect(alice.horizonYears).toBe(mod.DEFAULT_SAVINGS_STRATEGY.horizonYears);
      expect(alice.household?.mode).toBe("solo");
      const bob = mod.getSavingsStrategy("Bob");
      expect(bob.horizonYears).toBe(25);
      expect(bob.household?.splitMode).toBe("50_50");
      expect(() => mod.getSavingsStrategy("")).toThrow(/Profil requis/);
    });

    it("retombe sur la stratégie par défaut si le stockage est corrompu", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem("savings_strategy_Romain", "{invalide");
      const fallback = mod.getSavingsStrategy("Romain");
      expect(fallback.horizonYears).toBe(mod.DEFAULT_SAVINGS_STRATEGY.horizonYears);
      expect(fallback.household?.mode).toBe("solo");
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe("normalisation et migration des stratégies", () => {
    it("retourne une stratégie par défaut en Solo pour une structure invalide", () => {
      const fromNull = mod.normalizeSavingsStrategy(null);
      expect(fromNull.household?.mode).toBe("solo");
      expect(fromNull.household?.enabled).toBe(false);
      expect(fromNull.incomes).toEqual(mod.DEFAULT_SAVINGS_STRATEGY.incomes);
      const fromInvalid = mod.normalizeSavingsStrategy({ incomes: [] });
      expect(fromInvalid.household?.mode).toBe("solo");
      expect(fromInvalid.pockets).toEqual(mod.DEFAULT_SAVINGS_STRATEGY.pockets);
    });

    it("restaure les poches et revenus par défaut s'ils sont vides", () => {
      const normalized = mod.normalizeSavingsStrategy(
        makeStrategy({ incomes: [], pockets: [] }),
        "Romain",
      );
      expect(normalized.incomes).toEqual(mod.DEFAULT_SAVINGS_STRATEGY.incomes);
      expect(normalized.pockets).toEqual(mod.DEFAULT_SAVINGS_STRATEGY.pockets);
    });

    it("suit le foyer explicite et reste solo hors foyer", () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      localStorage.setItem(
        "user_settings_Bob",
        JSON.stringify({ accentColor: "emerald" }),
      );
      localStorage.setItem(
        "mage_budget_household_state_Alice",
        JSON.stringify({
          household: {
            id: "hh-couple",
            name: "Foyer",
            mode: "couple",
            owner: "Alice",
            myRole: "owner",
            members: [
              { username: "Alice", displayName: "Alice", role: "owner", slotId: "person1" },
              { username: "Bob", displayName: "Bob", role: "member", slotId: "person2" },
            ],
            invitations: [],
          },
          invitations: [],
          accounts: [],
        }),
      );
      const mapped = mod.normalizeSavingsStrategy(
        {
          household: {
            enabled: true,
            person1: { id: "person1", name: "Inconnu" },
            person2: { id: "person2", name: "Ma copine" },
            splitMode: "50_50",
          },
          incomes: [{ id: "i1", name: "Salaire", amount: 3000, frequency: "monthly" }],
          pockets: [{ id: "p1", name: "Poche", category: "leisure", allocationType: "fixed", allocationValue: 100, currentAmount: 0, color: "#fff" }],
          horizonYears: 8,
        },
        "Alice",
      );
      expect(mapped.household).toMatchObject({
        enabled: true,
        splitMode: "50_50",
        person1: { name: "Alice", color: "#3b82f6" },
        person2: { name: "Bob", color: "#10b981" },
      });
      expect(mapped.incomes[0].personId).toBe("person1");
      expect(mapped.horizonYears).toBe(8);

      localStorage.removeItem("mage_budget_household_state_Alice");
      const solo = mod.normalizeSavingsStrategy(
        {
          household: { enabled: true },
          incomes: [],
          pockets: [],
        },
        "Alice",
      );
      expect(solo.household).toMatchObject({
        enabled: false,
        person1: { name: "Alice" },
        person2: { name: "Personne 2" },
        splitMode: "proportional",
      });
    });

    it("migre les identifiants de revenus et les sous-comptes d'un dossier", () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      const normalized = mod.normalizeSavingsStrategy(
        makeStrategy({
          incomes: [
            { id: "i1", name: "Salaire A", amount: 3000, frequency: "monthly" },
            { id: "i2", name: "Salaire B", amount: 2000, frequency: "monthly" },
          ],
          pockets: [
            {
              id: "p1",
              name: "PEA",
              category: "investment",
              allocationType: "fixed",
              allocationValue: 150,
              currentAmount: 1500,
              targetAmount: 3000,
              expectedReturnRate: 5,
              color: "#0f0",
              ownership: "dossier",
              splitMethod: "proportional",
              subItems: [
                { id: "s1", name: "PEA Alice", amount: 100, personId: "person1" },
                { id: "s2", name: "PEA Bob", amount: 50, personId: "person2" },
              ],
            },
            {
              id: "p2",
              name: "Loyer",
              category: "fixed_expense",
              allocationType: "fixed",
              allocationValue: 500,
              currentAmount: 0,
              color: "#fff",
            },
          ],
          horizonYears: 10,
        }),
        "Alice",
      );
      expect(normalized.incomes[0].personId).toBe("person1");
      expect(normalized.incomes[1].personId).toBe("person2");
      const pea = normalized.pockets[0];
      expect(pea).toMatchObject({
        person1Amount: 100,
        person2Amount: 50,
        person1Current: 1000,
        person2Current: 500,
        person1Target: 2000,
        person2Target: 1000,
        splitMethod: "proportional",
      });
      expect(pea.subItems?.[0]).toMatchObject({
        currentAmount: 1000,
        targetAmount: 2000,
        expectedReturnRate: 5,
        amount: 100,
      });
      expect(pea.subItems?.[1]).toMatchObject({
        currentAmount: 500,
        targetAmount: 1000,
        expectedReturnRate: 5,
      });
      expect(normalized.pockets[1].splitMethod).toBe("50_50");
    });

    it("retourne la stratégie par défaut si la normalisation lève une erreur", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      const badPockets: any[] = [{ id: "p1" }];
      badPockets.map = () => {
        throw new Error("boom");
      };
      const broken = {
        incomes: [{ id: "i1", name: "Salaire", amount: 1000, frequency: "monthly" }],
        pockets: badPockets,
        household: {},
      };
      const fallback = mod.normalizeSavingsStrategy(broken);
      expect(fallback.household?.mode).toBe("solo");
      expect(fallback.household?.enabled).toBe(false);
      expect(errorSpy).toHaveBeenCalled();
    });
  });

  describe("sauvegarde locale, synchronisation foyer et stratégies mensuelles", () => {
    it("sauvegarde la stratégie sans la propager au partenaire", async () => {
      localStorage.setItem("mage_users", JSON.stringify(["Alice", "Bob"]));
      const listener = vi.fn();
      window.addEventListener("savings_strategy_updated", listener);
      const strategy = makeStrategy({
        household: {
          enabled: true,
          person1: { id: "person1", name: "Alice" },
          person2: { id: "person2", name: "Bob" },
          splitMode: "proportional",
        },
      });
      mod.saveSavingsStrategy("Alice", strategy);
      expect(JSON.parse(localStorage.getItem("savings_strategy_Alice") || "{}")).toMatchObject({
        horizonYears: 10,
      });
      // Isolation stricte : la stratégie d'Alice n'écrase jamais celle de Bob.
      expect(localStorage.getItem("savings_strategy_Bob")).toBeNull();
      await mod.flushSavingsWrites();
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/savings/strategy"),
        expect.objectContaining({ method: "POST" }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      expect(body.userId).toBe("Alice");
      expect(listener).not.toHaveBeenCalled();
      window.removeEventListener("savings_strategy_updated", listener);
    });

    it("ne synchronise pas les autres profils si le mode couple est désactivé", () => {
      const strategy = makeStrategy({
        household: {
          enabled: false,
          person1: { id: "person1", name: "Alice" },
          person2: { id: "person2", name: "Bob" },
          splitMode: "proportional",
        },
      });
      mod.saveSavingsStrategy("Alice", strategy);
      expect(localStorage.getItem("savings_strategy_Alice")).toBeTruthy();
      expect(localStorage.getItem("savings_strategy_Bob")).toBeNull();
    });

    it("gère les erreurs de quota lors de la sauvegarde", () => {
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("quota");
      });
      expect(() =>
        mod.saveSavingsStrategy("Romain", makeStrategy()),
      ).not.toThrow();
      expect(errorSpy).toHaveBeenCalled();
    });

    it("lit et sauvegarde les stratégies mensuelles par profil", async () => {
      expect(mod.getStoredMonthlyStrategies("Romain")).toEqual({});
      const monthly = { "2025-01": makeStrategy() };
      mod.saveStoredMonthlyStrategies(monthly, "Romain");
      expect(mod.getStoredMonthlyStrategies("Romain")).toEqual(monthly);
      expect(mod.getStoredMonthlyStrategies("Sophie")).toEqual({});
      await mod.flushSavingsWrites();
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/database/savings/monthly/batch"),
        expect.objectContaining({ method: "POST" }),
      );
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      localStorage.setItem(
        mod.getMonthlyStrategiesStorageKey("Romain"),
        "{invalide",
      );
      expect(mod.getStoredMonthlyStrategies("Romain")).toEqual({});
      expect(errorSpy).toHaveBeenCalled();
    });

    it("migre l'ancienne clé mensuelle globale vers le premier profil lu seulement", () => {
      const monthly = { "2025-01": makeStrategy({ horizonYears: 42 }) };
      localStorage.setItem(
        mod.STORAGE_KEY_MONTHLY_STRATEGIES,
        JSON.stringify(monthly),
      );
      expect(mod.getStoredMonthlyStrategies("Alice")["2025-01"].horizonYears).toBe(
        42,
      );
      expect(localStorage.getItem(mod.STORAGE_KEY_MONTHLY_STRATEGIES)).toBeNull();
      expect(mod.getStoredMonthlyStrategies("Bob")).toEqual({});
    });

    it("résout la stratégie d'un mois par cascade", () => {
      const globalStrategy = makeStrategy({ horizonYears: 5 });
      localStorage.setItem("savings_strategy_Romain", JSON.stringify(globalStrategy));
      expect(mod.getSavingsStrategyForMonth("2025-01", "Romain").horizonYears).toBe(5);

      const january = makeStrategy({ horizonYears: 11 });
      const march = makeStrategy({ horizonYears: 13 });
      mod.saveStoredMonthlyStrategies(
        { "2025-01": january, "2025-03": march },
        "Romain",
      );
      expect(mod.getSavingsStrategyForMonth("2025-01", "Romain").horizonYears).toBe(11);
      expect(mod.getSavingsStrategyForMonth("2025-02", "Romain").horizonYears).toBe(11);
      expect(mod.getSavingsStrategyForMonth("2025-04", "Romain").horizonYears).toBe(13);
      expect(mod.hasCustomStrategyForMonth("2025-01", "Romain")).toBe(true);
      expect(mod.hasCustomStrategyForMonth("2025-02", "Romain")).toBe(false);
      expect(mod.hasCustomStrategyForMonth("2025-01", "Sophie")).toBe(false);
      expect(mod.getSourceStrategyMonthFor("2025-01", "Romain")).toBe("2025-01");
      expect(mod.getSourceStrategyMonthFor("2025-02", "Romain")).toBe("2025-01");
      expect(mod.getSourceStrategyMonthFor("2024-12", "Romain")).toBeNull();
      expect(mod.getAllConfiguredStrategyMonths("Romain")).toEqual(["2025-01", "2025-03"]);
      expect(mod.getAllConfiguredStrategyMonths("Sophie")).toEqual([]);
    });

    it("enregistre une stratégie dédiée à un mois, met à jour la globale et notifie", () => {
      const listener = vi.fn();
      window.addEventListener("savings_strategy_updated", listener);
      const strategy = makeStrategy({ horizonYears: 17 });
      mod.saveSavingsStrategyForMonth("2025-06", strategy, "Romain");
      expect(mod.getStoredMonthlyStrategies("Romain")["2025-06"].horizonYears).toBe(17);
      expect(JSON.parse(localStorage.getItem("savings_strategy_Romain") || "{}").horizonYears).toBe(17);
      expect(listener).toHaveBeenCalled();
      expect((listener.mock.calls[0][0] as CustomEvent).detail.month).toBe("2025-06");
      window.removeEventListener("savings_strategy_updated", listener);
    });

    it("copie une stratégie d'un mois vers un autre sans partager la référence", () => {
      localStorage.setItem(
        mod.getMonthlyStrategiesStorageKey("Romain"),
        JSON.stringify({ "2025-01": makeStrategy({ horizonYears: 21 }) }),
      );
      const cloned = mod.copySavingsStrategyFromMonth("2025-01", "2025-02", "Romain");
      expect(cloned.horizonYears).toBe(21);
      expect(mod.getSavingsStrategyForMonth("2025-02", "Romain").horizonYears).toBe(21);
      cloned.horizonYears = 99;
      expect(
        mod.getStoredMonthlyStrategies("Romain")["2025-01"].horizonYears,
      ).toBe(21);
      // La copie reste propre au profil : Sophie ne voit rien.
      expect(mod.getStoredMonthlyStrategies("Sophie")).toEqual({});
    });
  });

  describe("helpers de calcul", () => {
    it("arrondit et neutralise les petits écarts", () => {
      expect(mod.roundCents(1.005)).toBe(1.01);
      expect(mod.roundCents(10.004)).toBe(10);
      expect(mod.snapZero(0.004)).toBe(0);
      expect(mod.snapZero(-0.004)).toBe(0);
      expect(mod.snapZero(0.005)).toBe(0.005);
    });

    it("totalise les revenus mensuels et annuels par personne", () => {
      const incomes = [
        { id: "1", name: "Salaire", amount: 3000, frequency: "monthly", personId: "person1" },
        { id: "2", name: "Prime", amount: 12000, frequency: "yearly", personId: "person1" },
        { id: "3", name: "Salaire", amount: "2000.50", frequency: "monthly", personId: "person2" },
        { id: "4", name: "Commun", amount: 100, frequency: "monthly", personId: "shared" },
      ] as any;
      expect(mod.getTotalMonthlyIncome(incomes)).toBe(6100.5);
      expect(mod.getIncomeByPerson(incomes, "person1")).toBe(4000);
      expect(mod.getIncomeByPerson(incomes, "person2")).toBe(2000.5);
      expect(mod.getIncomeByPerson(incomes, "shared")).toBe(100);
      expect(
        mod.getTotalMonthlyIncome([
          { id: "x", name: "Invalid", amount: 100, frequency: "monthly", personId: "person1" } as any,
        ]),
      ).toBe(100);
    });

    it("additionne les sous-comptes et détermine les poches projetables", () => {
      expect(
        mod.getSubItemsTotal({ subItems: [{ amount: 10.1 }, { amount: 20.2 }] } as any),
      ).toBe(30.3);
      expect(mod.getSubItemsTotal({} as any)).toBe(0);
      expect(mod.isProjectedSavingsPocket({ category: "investment" } as any)).toBe(true);
      expect(
        mod.isProjectedSavingsPocket({ category: "fixed_expense", pocketType: "placement" } as any),
      ).toBe(true);
      expect(
        mod.isProjectedSavingsPocket({ category: "fixed_expense" } as any),
      ).toBe(false);
      expect(
        mod.isProjectedSavingsPocket({ category: "leisure", currentAmount: 0, targetAmount: 0, expectedReturnRate: 0 } as any),
      ).toBe(false);
      expect(
        mod.isProjectedSavingsPocket({ category: "savings_goal", targetAmount: 1000 } as any),
      ).toBe(true);
      expect(
        mod.isProjectedSavingsPocket({
          category: "emergency",
          subItems: [{ amount: 10, expectedReturnRate: 2 }],
        } as any),
      ).toBe(true);
    });

    it("calcule le montant mensuel et le pourcentage d'une poche", () => {
      expect(
        mod.getPocketMonthlyAmount(
          { allocationType: "percent", allocationValue: 10, ownership: "shared" } as any,
          3000,
        ),
      ).toBe(300);
      expect(
        mod.getPocketMonthlyAmount(
          { allocationType: "fixed", allocationValue: 250, ownership: "shared" } as any,
          3000,
        ),
      ).toBe(250);
      expect(
        mod.getPocketMonthlyAmount(
          {
            allocationType: "percent",
            allocationValue: 10,
            ownership: "dossier",
            splitMethod: "50_50",
          } as any,
          3000,
        ),
      ).toBe(300);
      expect(
        mod.getPocketMonthlyAmount(
          {
            allocationType: "fixed",
            allocationValue: 0,
            ownership: "dossier",
            splitMethod: "custom",
            person1Amount: 100,
            person2Amount: 50,
          } as any,
          3000,
        ),
      ).toBe(150);
      expect(
        mod.getPocketPercent(
          { allocationType: "percent", allocationValue: 10, ownership: "shared" } as any,
          3000,
        ),
      ).toBe(10);
      expect(
        mod.getPocketPercent(
          { allocationType: "fixed", allocationValue: 300, ownership: "shared" } as any,
          3000,
        ),
      ).toBe(10);
      expect(
        mod.getPocketPercent(
          { allocationType: "fixed", allocationValue: 300, ownership: "shared" } as any,
          0,
        ),
      ).toBe(0);
      expect(
        mod.getPocketPercent(
          {
            allocationType: "fixed",
            allocationValue: 0,
            ownership: "dossier",
            splitMethod: "custom",
            person1Amount: 100,
            person2Amount: 200,
          } as any,
          3000,
        ),
      ).toBe(10);
    });
  });

  describe("résumé du foyer", () => {
    const pocket = (overrides: Record<string, any>) => ({
      id: "p",
      name: "Poche",
      category: "leisure",
      allocationType: "fixed",
      allocationValue: 100,
      currentAmount: 0,
      color: "#fff",
      ...overrides,
    });

    it("répartit charges fixes, épargne et reste à vivre entre deux personnes", () => {
      const strategy = makeStrategy({
        pockets: [
          pocket({
            id: "loyer",
            name: "Loyer",
            category: "fixed_expense",
            allocationValue: 500,
            ownership: "shared",
            splitMethod: "50_50",
          }),
          pocket({
            id: "pea",
            name: "PEA",
            category: "investment",
            allocationType: "percent",
            allocationValue: 10,
            ownership: "shared",
            splitMethod: "proportional",
          }),
        ],
      });
      const summary = mod.calculateHouseholdSummary(strategy);
      expect(summary).toMatchObject({
        enabled: true,
        splitMode: "proportional",
        totalMonthlyIncome: 5000,
        totalAllocatedEur: 950,
        totalRemainingEur: 4050,
        remainingPercent: 81,
        totalSavingsEur: 450,
        savingsRate: 9,
        splitRatioP1: 0.6,
        splitRatioP2: 0.4,
      });
      expect(summary.p1).toMatchObject({
        personId: "person1",
        name: "Alice",
        monthlyIncome: 3000,
        incomeRatio: 0.6,
        sharedContributionEur: 525,
        personalContributionEur: 0,
        totalAllocatedEur: 525,
        remainingEur: 2475,
        savingsAmountEur: 275,
        fixedExpensesEur: 250,
        sharedFixedEur: 250,
        personalFixedEur: 0,
        investmentsEur: 275,
      });
      expect(summary.p2).toMatchObject({
        monthlyIncome: 2000,
        incomeRatio: 0.4,
        sharedContributionEur: 425,
        totalAllocatedEur: 425,
        remainingEur: 1575,
        savingsAmountEur: 175,
        fixedExpensesEur: 250,
        sharedFixedEur: 250,
        investmentsEur: 175,
      });
      expect(summary.pocketBreakdowns.loyer).toMatchObject({
        monthlyAmount: 500,
        paidByP1: 250,
        paidByP2: 250,
        ownership: "shared",
      });
      expect(summary.pocketBreakdowns.pea).toMatchObject({
        monthlyAmount: 450,
        paidByP1: 275,
        paidByP2: 175,
        ownership: "shared",
        splitMethod: "proportional",
      });
    });

    it("gère les poches personnelles et les dossiers en mode personnalisé", () => {
      const strategy = makeStrategy({
        incomes: [
          { id: "i1", name: "A", amount: 1000, frequency: "monthly", personId: "person1" },
          { id: "i2", name: "B", amount: 1000, frequency: "monthly", personId: "person2" },
        ],
        pockets: [
          pocket({
            id: "dossier",
            name: "Dossier",
            category: "fixed_expense",
            allocationValue: 300,
            ownership: "dossier",
            splitMethod: "custom",
            person1Amount: 200,
            person2Amount: 100,
          }),
          pocket({
            id: "perso",
            name: "Perso Bob",
            category: "leisure",
            allocationValue: 50,
            ownership: "person2",
          }),
        ],
      });
      const summary = mod.calculateHouseholdSummary(strategy);
      expect(summary.totalMonthlyIncome).toBe(2000);
      // Le dossier est une charge fixe : seule la poche loisir alimente l'épargne.
      expect(summary.totalSavingsEur).toBe(50);
      expect(summary.totalAllocatedEur).toBe(350);
      expect(summary.p1).toMatchObject({
        personalContributionEur: 200,
        sharedContributionEur: 0,
        totalAllocatedEur: 200,
        remainingEur: 800,
        savingsAmountEur: 0,
        fixedExpensesEur: 200,
      });
      expect(summary.p2).toMatchObject({
        personalContributionEur: 150,
        sharedContributionEur: 0,
        totalAllocatedEur: 150,
        remainingEur: 850,
        savingsAmountEur: 50,
        fixedExpensesEur: 100,
      });
      expect(summary.pocketBreakdowns.dossier).toMatchObject({
        monthlyAmount: 300,
        paidByP1: 200,
        paidByP2: 100,
        ownership: "dossier",
      });
      expect(summary.pocketBreakdowns.perso).toMatchObject({
        monthlyAmount: 50,
        paidByP1: 0,
        paidByP2: 50,
        ownership: "person2",
      });
    });

    it("répartit une poche en pourcentage pour 3 membres selon la méthode choisie", () => {
      const family = (pocketOverrides: Record<string, any>) =>
        makeStrategy({
          household: {
            enabled: true,
            mode: "family",
            person1: { id: "person1", name: "Alice" },
            person2: { id: "person2", name: "Bob" },
            person3: { id: "person3", name: "Chloé" },
            members: [
              { id: "person1", name: "Alice" },
              { id: "person2", name: "Bob" },
              { id: "person3", name: "Chloé" },
            ],
            splitMode: "proportional",
          } as any,
          incomes: [
            { id: "i1", name: "A", amount: 3000, frequency: "monthly", personId: "person1" },
            { id: "i2", name: "B", amount: 2000, frequency: "monthly", personId: "person2" },
            { id: "i3", name: "C", amount: 1000, frequency: "monthly", personId: "person3" },
          ],
          pockets: [
            pocket({
              id: "pct",
              name: "Épargne 10 %",
              allocationType: "percent",
              allocationValue: 10,
              ownership: "shared",
              ...pocketOverrides,
            }),
          ],
        });

      const equal = mod.calculateHouseholdSummary(
        family({ splitMethod: "50_50" }),
      );
      expect(equal.pocketBreakdowns.pct.monthlyAmount).toBe(600);
      expect(equal.pocketBreakdowns.pct.paidByMember).toEqual({
        person1: 200,
        person2: 200,
        person3: 200,
      });

      const targeted = mod.calculateHouseholdSummary(
        family({ splitMethod: "100_person3" }),
      );
      expect(targeted.pocketBreakdowns.pct.paidByMember).toEqual({
        person1: 0,
        person2: 0,
        person3: 600,
      });

      const custom = mod.calculateHouseholdSummary(
        family({
          splitMethod: "custom",
          memberAmounts: { person1: 100, person2: 50, person3: 50 },
        }),
      );
      expect(custom.pocketBreakdowns.pct.monthlyAmount).toBe(200);
      expect(custom.pocketBreakdowns.pct.paidByMember).toEqual({
        person1: 100,
        person2: 50,
        person3: 50,
      });
      expect(custom.members).toHaveLength(3);
      expect(custom.byId.person3.name).toBe("Chloé");
    });

    it("gère le mode célibataire et les revenus partagés", () => {
      const solo = mod.calculateHouseholdSummary(
        makeStrategy({
          household: {
            enabled: false,
            person1: { id: "person1", name: "Romain" },
            person2: { id: "person2", name: "Sophie" },
            splitMode: "proportional",
          },
          incomes: [
            { id: "i1", name: "Salaire", amount: 3000, frequency: "monthly", personId: "person1" },
            { id: "i2", name: "Salaire", amount: 2000, frequency: "monthly", personId: "person2" },
            { id: "i3", name: "Commun", amount: 100, frequency: "monthly", personId: "shared" },
          ],
          pockets: [
            pocket({
              id: "loyer",
              name: "Loyer",
              category: "fixed_expense",
              allocationValue: 500,
              ownership: "shared",
            }),
            pocket({
              id: "pea",
              name: "PEA",
              category: "investment",
              allocationType: "percent",
              allocationValue: 10,
              ownership: "shared",
            }),
          ],
        }),
      );
      expect(solo.enabled).toBe(false);
      expect(solo.totalMonthlyIncome).toBe(5100);
      expect(solo.p1.monthlyIncome).toBe(5100);
      expect(solo.p2.monthlyIncome).toBe(0);
      expect(solo.p1.fixedExpensesEur).toBe(500);
      expect(solo.p1.savingsAmountEur).toBe(460);
      expect(solo.p2.totalAllocatedEur).toBe(0);
      expect(solo.p2.savingsAmountEur).toBe(0);

      const shared = mod.calculateHouseholdSummary(
        makeStrategy({
          incomes: [
            { id: "i1", name: "Salaire", amount: 3000, frequency: "monthly", personId: "person1" },
            { id: "i2", name: "Salaire", amount: 2000, frequency: "monthly", personId: "person2" },
            { id: "i3", name: "Commun", amount: 1000, frequency: "monthly", personId: "shared" },
          ],
        }),
      );
      expect(shared.p1.monthlyIncome).toBe(3500);
      expect(shared.p2.monthlyIncome).toBe(2500);
      expect(shared.totalMonthlyIncome).toBe(6000);
    });

    it("calcule un mode 50/50 indépendamment des revenus", () => {
      const summary = mod.calculateHouseholdSummary(
        makeStrategy({
          household: {
            enabled: true,
            person1: { id: "person1", name: "Alice" },
            person2: { id: "person2", name: "Bob" },
            splitMode: "50_50",
          },
          pockets: [
            pocket({
              id: "loyer",
              category: "fixed_expense",
              allocationValue: 500,
              ownership: "shared",
              splitMethod: "50_50",
            }),
          ],
        }),
      );
      expect(summary.splitRatioP1).toBe(0.5);
      expect(summary.splitRatioP2).toBe(0.5);
      expect(summary.p1.incomeRatio).toBe(0.6);
      expect(summary.p1.sharedContributionEur).toBe(250);
      expect(summary.p2.sharedContributionEur).toBe(250);
    });

    it("utilise les valeurs par défaut pour un foyer sans configuration", () => {
      const summary = mod.calculateHouseholdSummary({
        incomes: [],
        pockets: [],
        horizonYears: 5,
      } as any);
      expect(summary.enabled).toBe(true);
      expect(summary.p1.name).toBe("Romain");
      expect(summary.p2.name).toBe("Sophie");
      expect(summary.totalMonthlyIncome).toBe(0);
      expect(summary.remainingPercent).toBe(0);
      expect(summary.savingsRate).toBe(0);
    });
  });

  describe("projection d'épargne et objectifs", () => {
    const pocket = (overrides: Record<string, any>) => ({
      id: "p",
      name: "Poche",
      category: "investment",
      allocationType: "fixed",
      allocationValue: 100,
      currentAmount: 0,
      color: "#0f0",
      expectedReturnRate: 0,
      ...overrides,
    });

    it("projette un objectif mensuel jusqu'à l'horizon", () => {
      const strategy = makeStrategy({
        pockets: [
          pocket({
            id: "pea",
            name: "PEA",
            allocationValue: 100,
            targetAmount: 1200,
            currentAmount: 0,
          }),
          pocket({
            id: "loyer",
            name: "Loyer",
            category: "fixed_expense",
            allocationValue: 500,
          }),
        ],
      });
      const projection = mod.calculateSavingsProjection(strategy, 1);
      expect(projection.series).toEqual([
        { id: "pea", name: "PEA", color: "#0f0", parentPocketId: undefined },
      ]);
      expect(projection.dataPoints).toHaveLength(13);
      expect(projection.dataPoints[0]).toMatchObject({
        year: 0,
        month: 0,
        label: "Aujourd'hui",
        total: 0,
        pea: 0,
      });
      expect(projection.dataPoints[1]).toMatchObject({
        month: 1,
        label: "1 mois",
        total: 100,
        pea: 100,
      });
      expect(projection.dataPoints[12]).toMatchObject({
        year: 1,
        month: 12,
        label: "1 an",
        total: 1200,
      });
      expect(projection.totalProjectedAtHorizon).toBe(1200);
      expect(projection.totalSavingsPocketsAtHorizon).toBe(1200);
      expect(projection.goalEstimations).toHaveLength(1);
      expect(projection.goalEstimations[0]).toMatchObject({
        pocketId: "pea",
        pocketName: "PEA",
        targetAmount: 1200,
        currentAmount: 0,
        monthlySavings: 100,
        monthsNeeded: 12,
        isReached: false,
        ownership: "shared",
        personId: "shared",
      });
      expect(projection.goalEstimations[0].projectedDate).toBeTruthy();
    });

    it("calcule les intérêts composés dans la projection", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({
          pockets: [
            pocket({
              id: "pea",
              allocationValue: 100,
              currentAmount: 1000,
              targetAmount: 100000,
              expectedReturnRate: 12,
            }),
          ],
        }),
        1,
      );
      expect(projection.totalProjectedAtHorizon).toBeGreaterThan(2200);
      expect(projection.dataPoints[12].total).toBe(
        projection.totalProjectedAtHorizon,
      );
    });

    it("gère les objectifs déjà atteints, inatteignables ou trop lointains", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({
          pockets: [
            pocket({
              id: "atteint",
              name: "Atteint",
              allocationValue: 0,
              currentAmount: 500,
              targetAmount: 500,
            }),
            pocket({
              id: "impossible",
              name: "Impossible",
              allocationValue: 0,
              currentAmount: 0,
              targetAmount: 1000,
            }),
            pocket({
              id: "long",
              name: "Long",
              allocationValue: 1,
              currentAmount: 0,
              targetAmount: 10000,
            }),
          ],
        }),
        1,
      );
      const byId = Object.fromEntries(
        projection.goalEstimations.map((g) => [g.pocketId, g]),
      );
      expect(byId.atteint).toMatchObject({
        monthsNeeded: 0,
        isReached: true,
        projectedDate: "Déjà atteint",
      });
      expect(byId.impossible).toMatchObject({
        monthsNeeded: null,
        isReached: false,
        projectedDate: "Non atteignable sans apport",
      });
      expect(byId.long).toMatchObject({
        monthsNeeded: null,
        isReached: false,
        projectedDate: "> 50 ans",
      });
    });

    it("éclate un dossier en sous-comptes avec leurs propres échéanciers", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({
          pockets: [
            pocket({
              id: "dossier",
              name: "Dossier investissement",
              ownership: "dossier",
              splitMethod: "custom",
              subItems: [
                {
                  id: "s1",
                  name: "PEA Alice",
                  amount: 50,
                  personId: "person1",
                  currentAmount: 100,
                  targetAmount: 200,
                  expectedReturnRate: 0,
                },
                {
                  id: "s2",
                  name: "PEA Bob",
                  amount: 100,
                  personId: "person2",
                  currentAmount: 300,
                  targetAmount: 300,
                  expectedReturnRate: 0,
                },
              ],
            }),
          ],
        }),
        1,
      );
      expect(projection.series).toEqual([
        {
          id: "dossier:s1",
          name: "PEA Alice",
          color: "#0f0",
          parentPocketId: "dossier",
        },
        {
          id: "dossier:s2",
          name: "PEA Bob",
          color: "#0f0",
          parentPocketId: "dossier",
        },
      ]);
      expect(projection.dataPoints[0]).toMatchObject({
        "dossier:s1": 100,
        "dossier:s2": 300,
        total: 400,
      });
      expect(projection.totalProjectedAtHorizon).toBe(2200);
      expect(projection.goalEstimations).toHaveLength(2);
      const byPocket = Object.fromEntries(
        projection.goalEstimations.map((g) => [g.pocketId, g]),
      );
      expect(byPocket["dossier:s1"]).toMatchObject({
        personId: "person1",
        personName: "Alice",
        monthsNeeded: 2,
        isReached: false,
        dossierId: "dossier",
        dossierName: "Dossier investissement",
      });
      expect(byPocket["dossier:s2"]).toMatchObject({
        personId: "person2",
        personName: "Bob",
        monthsNeeded: 0,
        isReached: true,
      });
    });

    it("gère les objectifs individuels et les libellés de durée", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({
          pockets: [
            pocket({
              id: "perso",
              name: "Projet Alice",
              category: "savings_goal",
              ownership: "person1",
              allocationValue: 100,
              targetAmount: 2500,
            }),
            pocket({
              id: "bob",
              name: "Projet Bob",
              category: "leisure",
              ownership: "person2",
              allocationValue: 100,
              targetAmount: 500,
            }),
          ],
        }),
        3,
      );
      expect(projection.goalEstimations).toHaveLength(2);
      expect(projection.goalEstimations[0]).toMatchObject({
        personId: "person1",
        personName: "Alice",
        ownership: "person1",
      });
      expect(projection.goalEstimations[1]).toMatchObject({
        personId: "person2",
        personName: "Bob",
        ownership: "person2",
      });
      // years=3 : un point tous les 3 mois + le point final.
      expect(projection.dataPoints).toHaveLength(13);
      expect(projection.dataPoints[1].label).toBe("3 mois");
      expect(projection.dataPoints[4].label).toBe("1 an");
      expect(projection.dataPoints[5].label).toBe("1.3 ans");
      expect(projection.dataPoints[projection.dataPoints.length - 1]).toMatchObject({
        month: 36,
        label: "3 ans",
      });
    });

    it("échantillonne tous les 6 mois au-delà de 5 ans", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({ pockets: [pocket({ id: "pea", targetAmount: 100000 })] }),
        6,
      );
      expect(projection.dataPoints).toHaveLength(13);
      expect(projection.dataPoints[1].label).toBe("6 mois");
      expect(projection.dataPoints[projection.dataPoints.length - 1]).toMatchObject({
        month: 72,
        label: "6 ans",
      });
    });

    it("retourne une projection vide sans poche projetable", () => {
      const projection = mod.calculateSavingsProjection(
        makeStrategy({
          pockets: [pocket({ category: "fixed_expense", allocationValue: 100 })],
        }),
        2,
      );
      expect(projection.series).toEqual([]);
      expect(projection.goalEstimations).toEqual([]);
      // La chronologie reste générée avec des totaux nuls.
      expect(projection.dataPoints).toHaveLength(25);
      expect(projection.dataPoints[0]).toEqual({
        year: 0,
        month: 0,
        label: "Aujourd'hui",
        total: 0,
      });
      expect(projection.dataPoints.every((p) => p.total === 0)).toBe(true);
      expect(projection.totalProjectedAtHorizon).toBe(0);
    });
  });

  describe("synchronisation serveur", () => {
    it("récupère et pousse la stratégie et les stratégies mensuelles", async () => {
      const strategy = makeStrategy({ horizonYears: 7 });
      fetchMock.mockResolvedValueOnce(jsonResponse({ strategy }));
      expect(await mod.fetchSavingsStrategyFromDatabase("Romain")).toEqual(strategy);
      expect(fetchMock.mock.calls[0][0]).toContain(
        "/database/savings/strategy?user_id=Romain",
      );

      fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
      expect(await mod.fetchSavingsStrategyFromDatabase("Romain")).toBeNull();

      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await mod.fetchSavingsStrategyFromDatabase("Romain")).toBeNull();

      fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
      expect(await mod.pushSavingsStrategyToDatabase("Romain", strategy)).toBe(true);
      const pushBody = JSON.parse(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][1].body);
      expect(pushBody).toEqual({ strategy, userId: "Romain" });

      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await mod.pushSavingsStrategyToDatabase("Romain", strategy)).toBe(false);

      fetchMock.mockResolvedValueOnce(
        jsonResponse({ strategies: { "2025-01": strategy } }),
      );
      expect(await mod.fetchMonthlyStrategiesFromDatabase("Romain")).toEqual({
        "2025-01": strategy,
      });
      fetchMock.mockResolvedValueOnce(jsonResponse({}, false));
      expect(await mod.fetchMonthlyStrategiesFromDatabase("Romain")).toBeNull();
      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(await mod.fetchMonthlyStrategiesFromDatabase("Romain")).toBeNull();

      fetchMock.mockResolvedValueOnce(jsonResponse({}, true));
      expect(
        await mod.pushMonthlyStrategiesToDatabase("Romain", {
          "2025-01": strategy,
        }),
      ).toBe(true);
      fetchMock.mockRejectedValueOnce(new Error("offline"));
      expect(
        await mod.pushMonthlyStrategiesToDatabase("Romain", {
          "2025-01": strategy,
        }),
      ).toBe(false);
    });

    it("synchronise les données serveur vers le stockage local et notifie", async () => {
      const strategy = makeStrategy({ horizonYears: 9 });
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ strategy }))
        .mockResolvedValueOnce(
          jsonResponse({ strategies: { "2025-01": strategy } }),
        );
      const listener = vi.fn();
      window.addEventListener("savings_strategy_updated", listener);
      await mod.syncSavingsWithDatabase("Romain");
      await Promise.resolve();
      expect(
        JSON.parse(localStorage.getItem("savings_strategy_Romain") || "{}")
          .horizonYears,
      ).toBe(9);
      expect(
        mod.getStoredMonthlyStrategies("Romain")["2025-01"].horizonYears,
      ).toBe(9);
      expect(listener).toHaveBeenCalledTimes(2);
      window.removeEventListener("savings_strategy_updated", listener);
    });

    it("pousse les données locales quand le serveur est vide", async () => {
      const strategy = makeStrategy({ horizonYears: 6 });
      localStorage.setItem("savings_strategy_Romain", JSON.stringify(strategy));
      mod.saveStoredMonthlyStrategies({ "2025-01": strategy }, "Romain");
      vi.clearAllMocks();
      fetchMock.mockResolvedValue(jsonResponse({}));
      await mod.syncSavingsWithDatabase("Romain");
      await Promise.resolve();
      const postCalls = fetchMock.mock.calls.filter(
        (call) => call[1]?.method === "POST",
      );
      expect(postCalls.length).toBeGreaterThanOrEqual(2);
    });

    it("ne laisse pas une version serveur ancienne écraser une modification locale en échec (SEC-02)", async () => {
      const local = makeStrategy({ horizonYears: 11 });
      const serverOld = makeStrategy({ horizonYears: 3 });
      fetchMock.mockRejectedValue(new Error("offline"));
      mod.saveSavingsStrategy("Romain", local);
      await mod.flushSavingsWrites();
      expect(localStorage.getItem("mage_savings_strategy_dirty_Romain")).toBeTruthy();

      let pushedStrategy: any = null;
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ strategy: serverOld }))
        .mockImplementationOnce((_url: string, init?: RequestInit) => {
          pushedStrategy = JSON.parse(String(init?.body)).strategy;
          return Promise.resolve(jsonResponse({}, true));
        })
        .mockResolvedValueOnce(jsonResponse({ strategies: {} }))
      await mod.syncSavingsWithDatabase("Romain");
      expect(
        JSON.parse(localStorage.getItem("savings_strategy_Romain") || "{}")
          .horizonYears,
      ).toBe(11);
      expect(pushedStrategy.horizonYears).toBe(11);
      expect(localStorage.getItem("mage_savings_strategy_dirty_Romain")).toBeNull();
    });

    it("après un push réussi, la version serveur plus récente gagne", async () => {
      const local = makeStrategy({ horizonYears: 8 });
      fetchMock.mockResolvedValue(jsonResponse({}, true));
      mod.saveSavingsStrategy("Romain", local);
      await mod.flushSavingsWrites();
      expect(localStorage.getItem("mage_savings_strategy_dirty_Romain")).toBeNull();

      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ strategy: makeStrategy({ horizonYears: 12 }) }),
        )
        .mockResolvedValueOnce(jsonResponse({ strategies: {} }));
      await mod.syncSavingsWithDatabase("Romain");
      expect(
        JSON.parse(localStorage.getItem("savings_strategy_Romain") || "{}")
          .horizonYears,
      ).toBe(12);
    });

    it("protège les stratégies mensuelles locales en conflit (SEC-02)", async () => {
      const localMonthly = { "2025-01": makeStrategy({ horizonYears: 15 }) };
      fetchMock.mockRejectedValue(new Error("offline"));
      mod.saveStoredMonthlyStrategies(localMonthly, "Romain");
      await mod.flushSavingsWrites();
      expect(localStorage.getItem("mage_savings_monthly_dirty_Romain")).toBeTruthy();

      let pushedMonthly: any = null;
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(jsonResponse({ strategy: null }))
        .mockResolvedValueOnce(
          jsonResponse({
            strategies: { "2025-01": makeStrategy({ horizonYears: 4 }) },
          }),
        )
        .mockImplementationOnce((_url: string, init?: RequestInit) => {
          pushedMonthly = JSON.parse(String(init?.body)).strategies;
          return Promise.resolve(jsonResponse({}, true));
        });
      await mod.syncSavingsWithDatabase("Romain");
      expect(mod.getStoredMonthlyStrategies("Romain")["2025-01"].horizonYears).toBe(15);
      expect(pushedMonthly["2025-01"].horizonYears).toBe(15);
      expect(localStorage.getItem("mage_savings_monthly_dirty_Romain")).toBeNull();
    });

    it("remplace les caches d'épargne locaux quand la révision serveur change", async () => {
      const local = makeStrategy({ horizonYears: 19 });
      localStorage.setItem("savings_strategy_Romain", JSON.stringify(local));
      localStorage.setItem(
        "mage_monthly_savings_strategies_Romain",
        JSON.stringify({ "2025-01": local }),
      );
      localStorage.setItem("mage_savings_strategy_dirty_Romain", "1");
      localStorage.setItem("mage_savings_monthly_dirty_Romain", "1");
      const fresh = makeStrategy({ horizonYears: 5 });
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({ strategy: fresh, revision: "rev-2" }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ strategies: { "2025-02": fresh }, revision: "rev-2" }),
        );
      await mod.syncSavingsWithDatabase("Romain");
      expect(
        JSON.parse(localStorage.getItem("savings_strategy_Romain") || "{}")
          .horizonYears,
      ).toBe(5);
      const monthly = mod.getStoredMonthlyStrategies("Romain");
      expect(monthly["2025-01"]).toBeUndefined();
      expect(monthly["2025-02"].horizonYears).toBe(5);
      expect(localStorage.getItem("mage_savings_revision_Romain")).toBe("rev-2");
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method === "POST"),
      ).toHaveLength(0);
    });

    it("absorbe une erreur réseau pendant la synchronisation", async () => {
      fetchMock.mockRejectedValue(new Error("offline"));
      await expect(mod.syncSavingsWithDatabase("Romain")).resolves.toBeUndefined();
      expect(console.warn).toHaveBeenCalled();
    });
  });
});
