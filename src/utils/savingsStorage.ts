import {
  IncomeSource,
  SavingsPocket,
  SavingsStrategy,
  HouseholdConfig,
  PocketOwnership,
  SplitMode,
} from "../types";
import { API_BASE } from "./apiBase";
import { createWriteQueue, requireProfile } from "./profileStorage";
import {
  getBudgetHouseholdScopeHeaders,
  getBudgetStorageScope,
  getCachedBudgetHouseholdState,
} from "./budgetHousehold";
import {
  buildHouseholdConfigFromState,
  buildSoloHouseholdConfig,
  getHouseholdMembersList,
  getPocketMemberAmounts,
  getSplitTarget,
  isFixedSplitMethod,
  sumRecord,
} from "./household";
import { allocateCents, fromCents, toCents } from "./decimal";

const enqueueSavingsWrite = createWriteQueue();

export const flushSavingsWrites = () => enqueueSavingsWrite.flush();

export const getToolUsers = (): string[] => {
  if (typeof window === "undefined") return [];
  try {
    // Liste des comptes actifs fournie par le serveur via UserContext.
    // La clé héritée `mage_users` reste lue pour compatibilité tant qu'elle
    // existe, mais aucun nom n'est inventé par défaut.
    const raw =
      localStorage.getItem("mage_account_usernames") ||
      localStorage.getItem("mage_users");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((name): name is string => typeof name === "string" && name.length > 0)
          .slice(0, 2);
      }
    }
    // Repli neutre : uniquement le compte courant, jamais de noms implicites.
    const current = localStorage.getItem("mage_current_user");
    return current ? [current] : [];
  } catch (e) {
    console.error("Erreur lors de la lecture des utilisateurs pour la stratégie:", e);
    return [];
  }
};

export const DEFAULT_HOUSEHOLD_CONFIG: HouseholdConfig = {
  enabled: true,
  person1: { id: "person1", name: "Romain", color: "#3b82f6" },
  person2: { id: "person2", name: "Sophie", color: "#10b981" },
  splitMode: "proportional", // "proportional" (au prorata) ou "50_50"
};

export const DEFAULT_SAVINGS_STRATEGY: SavingsStrategy = {
  household: DEFAULT_HOUSEHOLD_CONFIG,
  incomes: [
    {
      id: "inc-1789326874108",
      name: "Chomage",
      amount: 773,
      frequency: "monthly",
      personId: "person1",
    },
    {
      id: "inc-1791217452050",
      name: "Salaire",
      amount: 1950,
      frequency: "monthly",
      personId: "person2",
    },
  ],
  pockets: [
    {
      id: "poc-1",
      name: "Loyer & charges fixes",
      category: "fixed_expense",
      allocationType: "fixed",
      allocationValue: 860,
      currentAmount: 0,
      color: "#6366f1",
      notes: "Loyer, électricité, box internet, assurances",
      expectedReturnRate: 0,
      ownership: "shared",
      splitMethod: "50_50",
      subItems: [
        {
          id: "sub-1791282788202",
          name: "Loyer",
          amount: 670,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791282833260",
          name: "Electrcité",
          amount: 70,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791282845715",
          name: "Eau",
          amount: 30,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791283696068",
          name: "Essence",
          amount: 90,
          expectedReturnRate: 0,
        },
      ],
    },
    {
      id: "poc-2",
      name: "Alimentation & quotidien",
      category: "fixed_expense",
      allocationType: "fixed",
      allocationValue: 500,
      currentAmount: 0,
      color: "#06b6d4",
      notes: "Courses, transports, santé",
      expectedReturnRate: 0,
      ownership: "shared",
      splitMethod: "50_50",
      subItems: [
        {
          id: "sub-1791282904431",
          name: "Course",
          amount: 300,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791282915821",
          name: "Repas plaisir",
          amount: 100,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791571436174",
          name: "Autre",
          amount: 100,
          expectedReturnRate: 0,
        },
      ],
    },
    {
      id: "poc-3",
      name: "Investissements (PEA / ETF)",
      category: "investment",
      allocationType: "percent",
      allocationValue: 15,
      currentAmount: 58091.2,
      targetAmount: 800000,
      expectedReturnRate: 7,
      color: "#10b981",
      notes: "ETF MSCI World & S&P 500 à long terme",
      ownership: "dossier",
      splitMethod: "proportional",
      subItems: [
        {
          id: "sub-1791283084532",
          name: "PEA Romain",
          amount: 115.95,
          personId: "person1",
          currentAmount: 791.2,
          targetAmount: 150000,
          expectedReturnRate: 7,
        },
        {
          id: "sub-1791283097844",
          name: "PEA Sophie",
          amount: 292.5,
          personId: "person2",
          currentAmount: 1000,
          targetAmount: 150000,
          expectedReturnRate: 7,
        },
        {
          id: "sub-1791561118844",
          name: "Assurance vie",
          amount: 0,
          personId: "person1",
          currentAmount: 56300,
          targetAmount: 500000,
          expectedReturnRate: 2,
        },
      ],
      person1Amount: 115.95,
      person2Amount: 292.5,
      person1Current: 791.2,
      person2Current: 1000,
      person1Target: 150000,
      person2Target: 150000,
    },
    {
      id: "poc-5",
      name: "Épargne de précaution",
      category: "emergency",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 0,
      targetAmount: 20000,
      expectedReturnRate: 1.7,
      color: "#f59e0b",
      notes: "Fonds de secours en cas d'imprévu (3 à 6 mois de dépenses)",
      ownership: "dossier",
      splitMethod: "proportional",
      subItems: [
        {
          id: "sub-1791284041751",
          name: "Livret A Romain",
          amount: 77.3,
          personId: "person1",
          currentAmount: 0,
          targetAmount: 10000,
          expectedReturnRate: 1.7,
        },
        {
          id: "sub-1791284057982",
          name: "Livret A Sophie",
          amount: 195,
          personId: "person2",
          currentAmount: 0,
          targetAmount: 10000,
          expectedReturnRate: 1.7,
        },
      ],
      person1Amount: 77.3,
      person2Amount: 195,
      person1Current: 0,
      person2Current: 0,
      person1Target: 10000,
      person2Target: 10000,
    },
    {
      id: "poc-1789327263082",
      name: "Plaisir perso",
      category: "leisure",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 0,
      expectedReturnRate: 0,
      color: "#8b5cf6",
      notes: "",
      ownership: "shared",
      splitMethod: "proportional",
      subItems: [],
    },
    {
      id: "poc-1791282725473",
      name: "Abonnement & Assurance",
      category: "fixed_expense",
      ownership: "dossier",
      splitMethod: "custom",
      allocationType: "fixed",
      allocationValue: 7.97,
      currentAmount: 0,
      expectedReturnRate: 0,
      color: "#8b5cf6",
      notes: "",
      subItems: [
        {
          id: "sub-1791282694396",
          name: "Icloud",
          amount: 0.99,
          personId: "person1",
          currentAmount: 0,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791282717721",
          name: "Apple music",
          amount: 5.99,
          personId: "person1",
          currentAmount: 0,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791308800915",
          name: "abonnement iCloud",
          amount: 0.99,
          personId: "person2",
          currentAmount: 0,
          expectedReturnRate: 0,
        },
      ],
      person1Amount: 6.98,
      person2Amount: 0.99,
      person1Current: 0,
      person2Current: 0,
    },
    {
      id: "poc-1791284416249",
      name: "Projet Voyage",
      category: "leisure",
      ownership: "shared",
      splitMethod: "50_50",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 0,
      targetAmount: 5000,
      expectedReturnRate: 0,
      color: "#f43f5e",
      notes: "",
      subItems: [],
    },
    {
      id: "poc-1791655715244",
      name: "Dépense Perso",
      category: "fixed_expense",
      ownership: "dossier",
      splitMethod: "custom",
      allocationType: "fixed",
      allocationValue: 200,
      currentAmount: 0,
      expectedReturnRate: 0,
      color: "#14b8a6",
      notes: "",
      subItems: [
        {
          id: "sub-1791655705641",
          name: "Romain",
          amount: 100,
          personId: "person1",
          currentAmount: 0,
          expectedReturnRate: 0,
        },
        {
          id: "sub-1791655712558",
          name: "Sophie",
          amount: 100,
          personId: "person1",
          currentAmount: 0,
          expectedReturnRate: 0,
        },
      ],
      person1Amount: 200,
      person2Amount: 0,
      person1Current: 0,
      person2Current: 0,
    },
  ],
  horizonYears: 20,
};

export const getSavingsStrategy = (userId: string): SavingsStrategy => {
  // Isolation stricte : aucune lecture de la stratégie d'un autre profil.
  const profile = requireProfile(userId, "à la stratégie d'épargne");
  try {
    const scope = getBudgetStorageScope(profile);
    const raw = localStorage.getItem(`savings_strategy_${scope}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      return normalizeSavingsStrategy(parsed, profile);
    }
  } catch (error) {
    console.error("Erreur lors de la lecture de savings_strategy:", error);
  }
  const cachedHouseholdState = getCachedBudgetHouseholdState(profile);
  const splitMode =
    DEFAULT_SAVINGS_STRATEGY.household?.splitMode || "proportional";
  return {
    ...DEFAULT_SAVINGS_STRATEGY,
    household: cachedHouseholdState?.household
      ? buildHouseholdConfigFromState(cachedHouseholdState, profile, splitMode)
      : buildSoloHouseholdConfig(profile, splitMode),
  };
};

const buildNeutralSavingsStrategy = (
  userId: string = "",
  parsed?: any,
): SavingsStrategy => {
  const splitMode =
    parsed?.household?.splitMode ||
    DEFAULT_SAVINGS_STRATEGY.household?.splitMode ||
    "proportional";
  const cachedHouseholdState = userId
    ? getCachedBudgetHouseholdState(userId)
    : null;
  return {
    ...DEFAULT_SAVINGS_STRATEGY,
    household: cachedHouseholdState?.household
      ? buildHouseholdConfigFromState(cachedHouseholdState, userId, splitMode)
      : buildSoloHouseholdConfig(
          userId || parsed?.household?.person1?.name || "Romain",
          splitMode,
        ),
  };
};

export const normalizeSavingsStrategy = (
  parsed: any,
  userId: string = ""
): SavingsStrategy => {
  if (!parsed || !Array.isArray(parsed.incomes) || !Array.isArray(parsed.pockets)) {
    return buildNeutralSavingsStrategy(userId, parsed);
  }
  try {
    // Conserver précieusement les poches et revenus personnalisés de l'utilisateur
    if (!parsed.pockets || parsed.pockets.length === 0) {
      parsed.pockets = DEFAULT_SAVINGS_STRATEGY.pockets;
    }
    if (!parsed.incomes || parsed.incomes.length === 0) {
      parsed.incomes = DEFAULT_SAVINGS_STRATEGY.incomes;
    }

    // Foyer explicite (serveur) : la composition vient du foyer Budget actif.
    // Hors foyer explicite, le compte est toujours en mode Solo : aucun couple
    // implicite n'est déduit de la liste des profils de l'outil.
    const cachedHouseholdState = userId
      ? getCachedBudgetHouseholdState(userId)
      : null;
    const household: HouseholdConfig = cachedHouseholdState?.household
      ? buildHouseholdConfigFromState(
          cachedHouseholdState,
          userId,
          parsed.household?.splitMode || "proportional",
        )
      : buildSoloHouseholdConfig(
          userId || parsed.household?.person1?.name || "Romain",
          parsed.household?.splitMode || "proportional",
        );
    const activeMembers = getHouseholdMembersList(household);

    const migratedIncomes: IncomeSource[] = parsed.incomes.map(
      (inc: any, idx: number) => ({
        ...inc,
        personId: inc.personId || (idx === 0 ? "person1" : "person2"),
      })
    );

    const migratedPockets: SavingsPocket[] = parsed.pockets.map(
      (poc: any) => {
        const ownership = poc.ownership || "shared";
        const isDossier = ownership === "dossier";

        const memberAmounts: Record<string, number> = {};
        if (poc.memberAmounts && typeof poc.memberAmounts === "object") {
          for (const [key, value] of Object.entries(poc.memberAmounts)) {
            const num = Number(value);
            if (Number.isFinite(num)) memberAmounts[key] = num;
          }
        }
        if (isDossier && Array.isArray(poc.subItems)) {
          for (const sub of poc.subItems) {
            const pid = sub?.personId;
            if (!pid || pid === "shared") continue;
            if (memberAmounts[pid] == null) {
              const sum = poc.subItems
                .filter((s: any) => s.personId === pid)
                .reduce((acc: number, s: any) => acc + (Number(s.amount) || 0), 0);
              if (sum > 0) memberAmounts[pid] = sum;
            }
          }
        }
        if (poc.person1Amount != null && memberAmounts.person1 == null) {
          memberAmounts.person1 = Number(poc.person1Amount) || 0;
        }
        if (poc.person2Amount != null && memberAmounts.person2 == null) {
          memberAmounts.person2 = Number(poc.person2Amount) || 0;
        }
        for (const member of activeMembers) {
          if (memberAmounts[member.id] == null) memberAmounts[member.id] = 0;
        }

        let p1Amt = poc.person1Amount != null ? Number(poc.person1Amount) : undefined;
        let p2Amt = poc.person2Amount != null ? Number(poc.person2Amount) : undefined;
        if (isDossier && Array.isArray(poc.subItems)) {
          const p1Sub = poc.subItems
            .filter((s: any) => s.personId === "person1")
            .reduce((sum: number, s: any) => sum + (Number(s.amount) || 0), 0);
          const p2Sub = poc.subItems
            .filter((s: any) => s.personId === "person2")
            .reduce((sum: number, s: any) => sum + (Number(s.amount) || 0), 0);
          if (p1Amt == null && p1Sub > 0) p1Amt = p1Sub;
          if (p2Amt == null && p2Sub > 0) p2Amt = p2Sub;
        }
        if (p1Amt == null && poc.memberAmounts?.person1 != null) {
          p1Amt = Number(poc.memberAmounts.person1) || 0;
        }
        if (p2Amt == null && poc.memberAmounts?.person2 != null) {
          p2Amt = Number(poc.memberAmounts.person2) || 0;
        }

        const totalAmt = activeMembers.length > 0
          ? sumRecord(memberAmounts)
          : (p1Amt || 0) + (p2Amt || 0);
        const r1 = totalAmt > 0 ? (p1Amt || 0) / totalAmt : 0.5;

        const memberTarget: Record<string, number> = {};
        if (poc.memberTarget && typeof poc.memberTarget === "object") {
          for (const [key, value] of Object.entries(poc.memberTarget)) {
            const num = Number(value);
            if (Number.isFinite(num)) memberTarget[key] = num;
          }
        }
        if (poc.person1Target != null && memberTarget.person1 == null) {
          memberTarget.person1 = Number(poc.person1Target) || 0;
        }
        if (poc.person2Target != null && memberTarget.person2 == null) {
          memberTarget.person2 = Number(poc.person2Target) || 0;
        }
        let p1Tgt = poc.person1Target != null ? Number(poc.person1Target) : undefined;
        let p2Tgt = poc.person2Target != null ? Number(poc.person2Target) : undefined;
        if (p1Tgt == null && memberTarget.person1 != null) p1Tgt = memberTarget.person1;
        if (p2Tgt == null && memberTarget.person2 != null) p2Tgt = memberTarget.person2;
        if (
          isDossier &&
          p1Tgt == null &&
          p2Tgt == null &&
          Object.keys(memberTarget).length === 0 &&
          poc.targetAmount != null &&
          Number(poc.targetAmount) > 0
        ) {
          const globalTgt = Number(poc.targetAmount);
          if (activeMembers.length <= 2) {
            p1Tgt = Math.round(globalTgt * r1);
            p2Tgt = globalTgt - p1Tgt;
            memberTarget.person1 = p1Tgt;
            memberTarget.person2 = p2Tgt;
          } else {
            const weights = activeMembers.map((m) => memberAmounts[m.id] || 0);
            const shares = allocateCents(
              toCents(globalTgt),
              weights.some((w) => w > 0) ? weights.map((w) => toCents(w)) : activeMembers.map(() => 1n),
            );
            activeMembers.forEach((m, i) => {
              memberTarget[m.id] = fromCents(shares[i]);
            });
          }
        }

        const memberCurrent: Record<string, number> = {};
        if (poc.memberCurrent && typeof poc.memberCurrent === "object") {
          for (const [key, value] of Object.entries(poc.memberCurrent)) {
            const num = Number(value);
            if (Number.isFinite(num)) memberCurrent[key] = num;
          }
        }
        if (poc.person1Current != null && memberCurrent.person1 == null) {
          memberCurrent.person1 = Number(poc.person1Current) || 0;
        }
        if (poc.person2Current != null && memberCurrent.person2 == null) {
          memberCurrent.person2 = Number(poc.person2Current) || 0;
        }
        let p1Cur = poc.person1Current != null ? Number(poc.person1Current) : undefined;
        let p2Cur = poc.person2Current != null ? Number(poc.person2Current) : undefined;
        if (p1Cur == null && memberCurrent.person1 != null) p1Cur = memberCurrent.person1;
        if (p2Cur == null && memberCurrent.person2 != null) p2Cur = memberCurrent.person2;
        if (
          isDossier &&
          p1Cur == null &&
          p2Cur == null &&
          Object.keys(memberCurrent).length === 0 &&
          poc.currentAmount != null &&
          Number(poc.currentAmount) > 0
        ) {
          const globalCur = Number(poc.currentAmount);
          if (activeMembers.length <= 2) {
            p1Cur = Math.round(globalCur * r1);
            p2Cur = globalCur - p1Cur;
            memberCurrent.person1 = p1Cur;
            memberCurrent.person2 = p2Cur;
          } else {
            const weights = activeMembers.map((m) => memberAmounts[m.id] || 0);
            const shares = allocateCents(
              toCents(globalCur),
              weights.some((w) => w > 0) ? weights.map((w) => toCents(w)) : activeMembers.map(() => 1n),
            );
            activeMembers.forEach((m, i) => {
              memberCurrent[m.id] = fromCents(shares[i]);
            });
          }
        }

        const subItems = Array.isArray(poc.subItems)
          ? poc.subItems.map((sub: any) => {
              const pid = sub.personId || "person1";
              const isPerson1 = pid === "person1";
              const isPerson2 = pid === "person2";
              return {
                ...sub,
                ...(sub.personId != null || activeMembers.length > 2
                  ? { personId: pid }
                  : {}),
                amount: Number(sub.amount) || 0,
                currentAmount:
                  sub.currentAmount != null
                    ? Number(sub.currentAmount) || 0
                    : memberCurrent[pid] != null
                      ? memberCurrent[pid]
                      : isPerson1
                        ? p1Cur
                        : isPerson2
                          ? p2Cur
                          : undefined,
                targetAmount:
                  sub.targetAmount != null
                    ? Number(sub.targetAmount) || 0
                    : memberTarget[pid] != null
                      ? memberTarget[pid]
                      : isPerson1
                        ? p1Tgt
                        : isPerson2
                          ? p2Tgt
                          : undefined,
                expectedReturnRate:
                  sub.expectedReturnRate != null
                    ? Number(sub.expectedReturnRate) || 0
                    : poc.expectedReturnRate != null
                      ? Number(poc.expectedReturnRate) || 0
                      : undefined,
              };
            })
          : [];

        const includeMemberMaps =
          activeMembers.length > 2 ||
          poc.memberAmounts != null ||
          poc.memberCurrent != null ||
          poc.memberTarget != null;
        return {
          ...poc,
          ownership,
          splitMethod:
            poc.splitMethod ||
            (poc.category === "fixed_expense" ? "50_50" : "proportional"),
          subItems,
          ...(includeMemberMaps
            ? { memberAmounts, memberCurrent, memberTarget }
            : {}),
          person1Amount: p1Amt,
          person2Amount: p2Amt,
          person1Current: p1Cur,
          person2Current: p2Cur,
          person1Target: p1Tgt,
          person2Target: p2Tgt,
        };
      }
    );

    return {
      household,
      incomes: migratedIncomes,
      pockets: migratedPockets,
      horizonYears: parsed.horizonYears || 5,
    };
  } catch (e) {
    console.error("Erreur normalisation de stratégie:", e);
    return buildNeutralSavingsStrategy(userId, parsed);
  }
};

// Métadonnées locales de synchronisation : une modification locale non poussée
// ne doit jamais être écrasée par une version serveur plus ancienne (SEC-02).
const SAVINGS_STRATEGY_DIRTY_KEY = "mage_savings_strategy_dirty";
const SAVINGS_MONTHLY_DIRTY_KEY = "mage_savings_monthly_dirty";
const strategyDirtyKey = (profile: string) =>
  `${SAVINGS_STRATEGY_DIRTY_KEY}_${profile}`;
const monthlyDirtyKey = (profile: string) =>
  `${SAVINGS_MONTHLY_DIRTY_KEY}_${profile}`;

const createRevisionToken = (): string =>
  `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const markDirty = (key: string): void => {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, createRevisionToken());
  } catch {
    // Best-effort : un quota plein ne doit pas bloquer la sauvegarde locale.
  }
};

const isDirty = (key: string): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(localStorage.getItem(key));
  } catch {
    return false;
  }
};

const clearDirtyIfUnchanged = (key: string, token: string | null): void => {
  if (!token || typeof window === "undefined") return;
  try {
    if (localStorage.getItem(key) === token) {
      localStorage.removeItem(key);
    }
  } catch {
    // Best-effort.
  }
};

const pushCurrentSavingsStrategy = async (profile: string): Promise<boolean> => {
  const scope = getBudgetStorageScope(profile);
  const key = strategyDirtyKey(scope);
  const token =
    typeof window !== "undefined" ? localStorage.getItem(key) : null;
  const ok = await pushSavingsStrategyToDatabase(profile);
  if (ok) clearDirtyIfUnchanged(key, token);
  return ok;
};

const pushCurrentMonthlyStrategies = async (profile: string): Promise<boolean> => {
  const scope = getBudgetStorageScope(profile);
  const key = monthlyDirtyKey(scope);
  const token =
    typeof window !== "undefined" ? localStorage.getItem(key) : null;
  const ok = await pushMonthlyStrategiesToDatabase(profile);
  if (ok) clearDirtyIfUnchanged(key, token);
  return ok;
};

export const saveSavingsStrategy = (
  userId: string,
  strategy: SavingsStrategy
): void => {
  const profile = requireProfile(userId, "à la stratégie d'épargne");
  try {
    // Isolation stricte : on n'écrit jamais la stratégie dans le stockage
    // d'un autre profil. En foyer explicite, l'espace est partagé (household_<id>).
    const scope = getBudgetStorageScope(profile);
    localStorage.setItem(
      `savings_strategy_${scope}`,
      JSON.stringify(strategy)
    );
    markDirty(strategyDirtyKey(scope));
    // Sauvegarde serveur sérialisée par profil. On pousse la version locale
    // courante au moment de l'exécution (pas un instantané obsolète).
    void enqueueSavingsWrite(profile, () =>
      pushCurrentSavingsStrategy(profile)
    );
  } catch (error) {
    console.error("Erreur lors de la sauvegarde de savings_strategy:", error);
  }
};

export const getCurrentMonthKey = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
};

export const STORAGE_KEY_MONTHLY_STRATEGIES = "mage_monthly_savings_strategies";

export const getMonthlyStrategiesStorageKey = (userId: string): string => {
  const profile = requireProfile(userId, "aux stratégies mensuelles");
  return `${STORAGE_KEY_MONTHLY_STRATEGIES}_${getBudgetStorageScope(profile)}`;
};

export const getStoredMonthlyStrategies = (
  userId: string
): Record<string, SavingsStrategy> => {
  if (typeof window === "undefined") {
    return {};
  }
  const profile = requireProfile(userId, "aux stratégies mensuelles");
  const scope = getBudgetStorageScope(profile);
  const key = getMonthlyStrategiesStorageKey(profile);
  try {
    let raw = localStorage.getItem(key);
    // Migration unique de l'ancienne clé globale vers le profil courant (solo).
    if (raw == null && scope === profile) {
      const legacy = localStorage.getItem(STORAGE_KEY_MONTHLY_STRATEGIES);
      if (legacy != null) {
        raw = legacy;
        try {
          localStorage.setItem(key, legacy);
          localStorage.removeItem(STORAGE_KEY_MONTHLY_STRATEGIES);
        } catch {
          // Migration best-effort : la lecture continue avec la valeur lue.
        }
      }
    }
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    }
  } catch (e) {
    console.error("Erreur lors de la lecture des stratégies mensuelles:", e);
  }
  return {};
};

export const saveStoredMonthlyStrategies = (
  strategies: Record<string, SavingsStrategy>,
  userId: string
): void => {
  if (typeof window === "undefined") return;
  const profile = requireProfile(userId, "aux stratégies mensuelles");
  try {
    const scope = getBudgetStorageScope(profile);
    localStorage.setItem(
      getMonthlyStrategiesStorageKey(profile),
      JSON.stringify(strategies)
    );
    markDirty(monthlyDirtyKey(scope));
    void enqueueSavingsWrite(profile, () =>
      pushCurrentMonthlyStrategies(profile)
    );
  } catch (e) {
    console.error("Erreur lors de la sauvegarde des stratégies mensuelles:", e);
  }
};

// ===== SYNCHRONISATION SERVEUR & BASE DE DONNÉES (PERSISTANCE ROBUSTE) =====
const SAVINGS_API_BASE = `${API_BASE}/database/savings`;

const fetchSavingsStrategySnapshotFromDatabase = async (
  userId: string
): Promise<{ strategy: SavingsStrategy | null; revision: string | null } | null> => {
  const profile = requireProfile(userId, "aux données d'épargne");
  try {
    const res = await fetch(
      `${SAVINGS_API_BASE}/strategy?user_id=${encodeURIComponent(profile)}`,
      { credentials: "include" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      strategy: data.strategy || null,
      revision:
        typeof data.revision === "string" && data.revision ? data.revision : null,
    };
  } catch (e) {
    console.warn("Impossible de récupérer la stratégie depuis le serveur:", e);
    return null;
  }
};

export const fetchSavingsStrategyFromDatabase = async (
  userId: string
): Promise<SavingsStrategy | null> => {
  const snapshot = await fetchSavingsStrategySnapshotFromDatabase(userId);
  return snapshot?.strategy || null;
};

let savingsResyncScheduled = false;
const scheduleSavingsResync = (profile: string) => {
  if (savingsResyncScheduled) return;
  savingsResyncScheduled = true;
  void syncSavingsWithDatabase(profile).finally(() => {
    savingsResyncScheduled = false;
  });
};

const savingsScopeHeaders = (profile: string): Record<string, string> => {
  const scope = getBudgetStorageScope(profile);
  const revision =
    typeof window !== "undefined"
      ? localStorage.getItem(`mage_savings_revision_${scope}`)
      : null;
  return {
    ...getBudgetHouseholdScopeHeaders(profile),
    ...(revision ? { "X-Mage-Budget-Revision": revision } : {}),
  };
};

export const pushSavingsStrategyToDatabase = async (
  userId: string,
  strategy?: SavingsStrategy
): Promise<boolean> => {
  const profile = requireProfile(userId, "aux données d'épargne");
  try {
    const strat = strategy || getSavingsStrategy(profile);
    const res = await fetch(`${SAVINGS_API_BASE}/strategy`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...savingsScopeHeaders(profile),
      },
      body: JSON.stringify({ strategy: strat, userId: profile }),
    });
    if (res.status === 409) {
      scheduleSavingsResync(profile);
      return false;
    }
    return res.ok;
  } catch (e) {
    console.warn("Impossible de pousser la stratégie vers le serveur:", e);
    return false;
  }
};

const fetchMonthlyStrategiesSnapshotFromDatabase = async (
  userId: string
): Promise<{
  strategies: Record<string, SavingsStrategy> | null;
  revision: string | null;
} | null> => {
  const profile = requireProfile(userId, "aux données d'épargne");
  try {
    const res = await fetch(
      `${SAVINGS_API_BASE}/monthly?user_id=${encodeURIComponent(profile)}`,
      { credentials: "include" }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      strategies: data.strategies || null,
      revision:
        typeof data.revision === "string" && data.revision ? data.revision : null,
    };
  } catch (e) {
    console.warn("Impossible de récupérer les stratégies mensuelles depuis le serveur:", e);
    return null;
  }
};

export const fetchMonthlyStrategiesFromDatabase = async (
  userId: string
): Promise<Record<string, SavingsStrategy> | null> => {
  const snapshot = await fetchMonthlyStrategiesSnapshotFromDatabase(userId);
  return snapshot?.strategies || null;
};

export const pushMonthlyStrategiesToDatabase = async (
  userId: string,
  strategies?: Record<string, SavingsStrategy>
): Promise<boolean> => {
  const profile = requireProfile(userId, "aux données d'épargne");
  try {
    const strats = strategies || getStoredMonthlyStrategies(profile);
    const res = await fetch(`${SAVINGS_API_BASE}/monthly/batch`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...savingsScopeHeaders(profile),
      },
      body: JSON.stringify({ strategies: strats, userId: profile }),
    });
    if (res.status === 409) {
      scheduleSavingsResync(profile);
      return false;
    }
    return res.ok;
  } catch (e) {
    console.warn("Impossible de pousser les stratégies mensuelles vers le serveur:", e);
    return false;
  }
};

export const syncSavingsWithDatabase = async (
  userId: string
): Promise<void> => {
  const profile = requireProfile(userId, "aux données d'épargne");
  try {
    // 1. Synchroniser la stratégie générale. Une modification locale encore
    // marquée dirty est poussée en priorité et n'est jamais écrasée, sauf si
    // une restauration serveur a changé la révision de l'espace Budget.
    const strategySnapshot = await fetchSavingsStrategySnapshotFromDatabase(
      profile
    );
    const serverStrat = strategySnapshot?.strategy || null;
    const scope = getBudgetStorageScope(profile);
    const strategyKey = `savings_strategy_${scope}`;
    const monthlyKey = getMonthlyStrategiesStorageKey(profile);
    const revisionKey = `mage_savings_revision_${scope}`;
    const applyServerRevision = (revision: string | null) => {
      if (!revision || typeof window === "undefined") return;
      if (localStorage.getItem(revisionKey) === revision) return;
      localStorage.removeItem(strategyKey);
      localStorage.removeItem(monthlyKey);
      localStorage.removeItem(strategyDirtyKey(scope));
      localStorage.removeItem(monthlyDirtyKey(scope));
      localStorage.setItem(revisionKey, revision);
    };
    applyServerRevision(strategySnapshot?.revision || null);

    const localStratRaw =
      typeof window !== "undefined" ? localStorage.getItem(strategyKey) : null;
    const strategyIsDirty = isDirty(strategyDirtyKey(scope));

    if (strategyIsDirty && localStratRaw) {
      await enqueueSavingsWrite(profile, () =>
        pushCurrentSavingsStrategy(profile)
      );
    } else if (serverStrat) {
      localStorage.setItem(strategyKey, JSON.stringify(serverStrat));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("savings_strategy_updated"));
      }
    } else if (localStratRaw) {
      await enqueueSavingsWrite(profile, () =>
        pushCurrentSavingsStrategy(profile)
      );
    }

    // 2. Synchroniser les stratégies mensuelles (même règle de conflit).
    const monthlySnapshot = await fetchMonthlyStrategiesSnapshotFromDatabase(
      profile
    );
    applyServerRevision(monthlySnapshot?.revision || null);
    const serverMonthly = monthlySnapshot?.strategies || null;
    const localMonthlyRaw =
      typeof window !== "undefined" ? localStorage.getItem(monthlyKey) : null;
    const monthlyIsDirty = isDirty(monthlyDirtyKey(scope));

    if (monthlyIsDirty && localMonthlyRaw) {
      await enqueueSavingsWrite(profile, () =>
        pushCurrentMonthlyStrategies(profile)
      );
    } else if (serverMonthly && Object.keys(serverMonthly).length > 0) {
      localStorage.setItem(monthlyKey, JSON.stringify(serverMonthly));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("savings_strategy_updated"));
      }
    } else if (localMonthlyRaw) {
      await enqueueSavingsWrite(profile, () =>
        pushCurrentMonthlyStrategies(profile)
      );
    }
  } catch (e) {
    console.error("Erreur lors de la synchronisation de l'épargne avec le serveur:", e);
  }
};

/**
 * Récupère la stratégie d'épargne d'un mois spécifique.
 * Règle de cascade :
 * 1. Si une stratégie explicite existe pour ce mois, on la retourne.
 * 2. Sinon, on recherche le mois antérieur le plus récent configuré (la stratégie du dernier mois s'applique au mois suivant).
 * 3. Sinon, on se rabat sur la stratégie par défaut de l'utilisateur.
 */
export const getSavingsStrategyForMonth = (
  monthKey: string,
  userId: string
): SavingsStrategy => {
  const profile = requireProfile(userId, "à la stratégie d'épargne");
  try {
    const monthlyMap = getStoredMonthlyStrategies(profile);
    // 1. Stratégie explicite pour ce mois
    if (monthlyMap[monthKey]) {
      return normalizeSavingsStrategy(monthlyMap[monthKey], profile);
    }

    // 2. Cascade : mois antérieur le plus proche
    const earlierMonths = Object.keys(monthlyMap)
      .filter((m) => m < monthKey)
      .sort();

    if (earlierMonths.length > 0) {
      const mostRecentEarlierMonth = earlierMonths[earlierMonths.length - 1];
      const inherited = monthlyMap[mostRecentEarlierMonth];
      if (inherited) {
        return normalizeSavingsStrategy(inherited, profile);
      }
    }

    // 3. Fallback : stratégie générale active du même profil
    return getSavingsStrategy(profile);
  } catch (error) {
    console.error("Erreur lors de la récupération de la stratégie pour le mois:", monthKey, error);
    return getSavingsStrategy(profile);
  }
};

/**
 * Enregistre une stratégie d'épargne dédiée pour un mois donné.
 */
export const saveSavingsStrategyForMonth = (
  monthKey: string,
  strategy: SavingsStrategy,
  userId: string
): void => {
  const profile = requireProfile(userId, "à la stratégie d'épargne");
  try {
    const monthlyMap = getStoredMonthlyStrategies(profile);
    monthlyMap[monthKey] = strategy;
    saveStoredMonthlyStrategies(monthlyMap, profile);

    // Mettre également à jour la stratégie globale de référence
    saveSavingsStrategy(profile, strategy);

    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("savings_strategy_updated", {
          detail: { month: monthKey, strategy },
        })
      );
    }
  } catch (error) {
    console.error("Erreur lors de l'enregistrement de la stratégie pour le mois:", monthKey, error);
  }
};

/**
 * Indique si le mois possède une stratégie expressément personnalisée.
 */
export const hasCustomStrategyForMonth = (
  monthKey: string,
  userId: string
): boolean => {
  const map = getStoredMonthlyStrategies(userId);
  return Boolean(map[monthKey]);
};

/**
 * Retourne la provenance de la stratégie pour un mois donné :
 * - Le mois lui-même s'il est personnalisé
 * - Le mois antérieur dont elle hérite
 * - null si elle vient de la configuration générale par défaut
 */
export const getSourceStrategyMonthFor = (
  monthKey: string,
  userId: string
): string | null => {
  const map = getStoredMonthlyStrategies(userId);
  if (map[monthKey]) return monthKey;
  const earlier = Object.keys(map)
    .filter((m) => m < monthKey)
    .sort();
  if (earlier.length > 0) return earlier[earlier.length - 1];
  return null;
};

/**
 * Duplique la stratégie d'un mois source vers un mois cible.
 */
export const copySavingsStrategyFromMonth = (
  sourceMonthKey: string,
  targetMonthKey: string,
  userId: string
): SavingsStrategy => {
  const profile = requireProfile(userId, "à la stratégie d'épargne");
  const sourceStrategy = getSavingsStrategyForMonth(sourceMonthKey, profile);
  const cloned: SavingsStrategy = JSON.parse(JSON.stringify(sourceStrategy));
  saveSavingsStrategyForMonth(targetMonthKey, cloned, profile);
  return cloned;
};

/**
 * Liste tous les mois pour lesquels une stratégie a été explicitement enregistrée.
 */
export const getAllConfiguredStrategyMonths = (userId: string): string[] => {
  const map = getStoredMonthlyStrategies(userId);
  return Object.keys(map).sort();
};

export const roundCents = (v: number): number => {
  return Math.round((v + Number.EPSILON) * 100) / 100;
};

export const snapZero = (v: number): number => {
  return Math.abs(v) < 0.005 ? 0 : v;
};

export const getTotalMonthlyIncome = (incomes: IncomeSource[]): number => {
  return roundCents(
    incomes.reduce((sum, inc) => {
      const val = Number(inc.amount) || 0;
      return sum + (inc.frequency === "yearly" ? val / 12 : val);
    }, 0)
  );
};

export const getIncomeByPerson = (
  incomes: IncomeSource[],
  personId: "person1" | "person2" | "shared"
): number => {
  return roundCents(
    incomes
      .filter((inc) => (inc.personId || "person1") === personId)
      .reduce((sum, inc) => {
        const val = Number(inc.amount) || 0;
        return sum + (inc.frequency === "yearly" ? val / 12 : val);
      }, 0)
  );
};

export const getSubItemsTotal = (pocket: SavingsPocket): number => {
  if (!pocket.subItems || pocket.subItems.length === 0) return 0;
  return roundCents(pocket.subItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0));
};

/** Poches qui ont vocation à générer une projection de capital. */
export const isProjectedSavingsPocket = (pocket: SavingsPocket): boolean => {
  if (pocket.category === "investment") return true;
  if (pocket.pocketType === "placement") return true;

  // Les projets, la précaution et les poches plaisir/loisir n'apparaissent que s'ils constituent bien
  // un capital à suivre (objectif, capital existant ou rendement). Cela évite
  // de projeter des abonnements ou dépenses récurrentes sans capital ni objectif.
  return (
    (pocket.category === "savings_goal" ||
      pocket.category === "emergency" ||
      pocket.category === "leisure") &&
    ((Number(pocket.currentAmount) || 0) > 0 ||
      (Number(pocket.targetAmount) || 0) > 0 ||
      (Number(pocket.expectedReturnRate) || 0) > 0 ||
      (pocket.subItems || []).some(
        (subItem) =>
          (Number(subItem.currentAmount) || 0) > 0 ||
          (Number(subItem.targetAmount) || 0) > 0 ||
          (Number(subItem.expectedReturnRate) || 0) > 0,
      ))
  );
};

export const getPocketMonthlyAmount = (
  pocket: SavingsPocket,
  totalMonthlyIncome: number
): number => {
  if (pocket.ownership === "dossier") {
    const method = pocket.splitMethod || "custom";
    if (method === "50_50" || method === "proportional") {
      const val = Number(pocket.allocationValue) || 0;
      if (pocket.allocationType === "percent") {
        return roundCents((totalMonthlyIncome * val) / 100);
      }
      if (val > 0) return roundCents(val);
    }
    const memberSum = sumRecord(pocket.memberAmounts);
    if (memberSum > 0) return roundCents(memberSum);
    return roundCents((Number(pocket.person1Amount) || 0) + (Number(pocket.person2Amount) || 0));
  }
  const val = Number(pocket.allocationValue) || 0;
  if (pocket.allocationType === "percent") {
    return roundCents((totalMonthlyIncome * val) / 100);
  }
  return roundCents(val);
};

export const getPocketPercent = (
  pocket: SavingsPocket,
  totalMonthlyIncome: number
): number => {
  if (pocket.ownership === "dossier") {
    const method = pocket.splitMethod || "custom";
    if (method === "custom") {
      const memberSum = sumRecord(pocket.memberAmounts);
      const totalDossier = memberSum > 0
        ? memberSum
        : (Number(pocket.person1Amount) || 0) + (Number(pocket.person2Amount) || 0);
      return totalMonthlyIncome > 0 ? (totalDossier / totalMonthlyIncome) * 100 : 0;
    }
  }
  const val = Number(pocket.allocationValue) || 0;
  if (pocket.allocationType === "percent") {
    return val;
  }
  if (totalMonthlyIncome <= 0) return 0;
  return (val / totalMonthlyIncome) * 100;
};

export interface PersonSummary {
  personId: string;
  name: string;
  color?: string;
  monthlyIncome: number;
  incomeRatio: number; // Part des revenus totaux (ex: 0.582)
  sharedContributionEur: number; // Part payée pour les charges/poches communes
  personalContributionEur: number; // Montant total des poches personnelles
  totalAllocatedEur: number; // sharedContributionEur + personalContributionEur
  remainingEur: number; // Reste à vivre personnel
  remainingPercent: number; // % du salaire personnel restant
  savingsAmountEur: number; // Épargne personnelle + quote-part d'épargne commune
  savingsRate: number; // Taux d'épargne personnel (%)
  fixedExpensesEur: number; // Total des dépenses fixes (communes + perso)
  sharedFixedEur: number; // Dont charges fixes communes
  personalFixedEur: number; // Dont charges fixes perso
  investmentsEur: number; // Total investissements & épargne (Section 3)
}

export interface PocketBreakdown {
  monthlyAmount: number;
  paidByP1: number;
  paidByP2: number;
  paidByMember: Record<string, number>;
  ownership: PocketOwnership;
  splitMethod?: SplitMode;
  subItemsTotal: number;
}

export interface HouseholdSummary {
  enabled: boolean;
  splitMode: SplitMode;
  totalMonthlyIncome: number;
  totalAllocatedEur: number;
  totalRemainingEur: number;
  remainingPercent: number;
  totalSavingsEur: number;
  savingsRate: number;
  splitRatioP1: number; // Ratio appliqué aux charges communes (0.5 ou au prorata)
  splitRatioP2: number;
  p1: PersonSummary;
  p2: PersonSummary;
  members: PersonSummary[];
  byId: Record<string, PersonSummary>;
  pocketBreakdowns: Record<string, PocketBreakdown>;
}

export const calculateHouseholdSummary = (
  strategy: SavingsStrategy
): HouseholdSummary => {
  const household = strategy.household || DEFAULT_HOUSEHOLD_CONFIG;
  const isEnabled = household.enabled !== false;
  const splitMode = household.splitMode || "proportional";
  const rawMembers = getHouseholdMembersList(household);
  const members = rawMembers.length > 0
    ? rawMembers
    : [household.person1 || { id: "person1", name: "Personne 1" }];
  const memberIds = members.map((member) => member.id);
  const firstId = memberIds[0] || "person1";
  const p1Id = memberIds.includes("person1") ? "person1" : firstId;
  const p2Id =
    memberIds.includes("person2") && memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
      ? "person2"
      : memberIds.find((id) => id !== p1Id) || "person2";

  const emptyMap = (): Record<string, number> => {
    const map: Record<string, number> = {};
    for (const id of memberIds) map[id] = 0;
    return map;
  };
  const addTo = (map: Record<string, number>, id: string, value: number): void => {
    if (!id) return;
    map[id] = roundCents((map[id] || 0) + value);
  };
  const allocateByWeights = (amount: number, weights: number[]): number[] => {
    const cents = toCents(roundCents(amount));
    // Les poids sont des ratios (0..1) : on les convertit en unités entières
    // de haute précision pour ne pas arrondir 0,6111 en 0,61.
    const weightUnits = weights.map((weight) =>
      Math.round(
        Math.max(0, Number.isFinite(weight) ? weight : 0) * 1_000_000,
      ),
    );
    return allocateCents(cents, weightUnits).map((share) => fromCents(share));
  };

  // Revenus par membre (les revenus communs sont répartis à parts égales).
  const incomeMap = emptyMap();
  let sharedIncome = 0;
  strategy.incomes.forEach((inc) => {
    const monthlyVal =
      inc.frequency === "yearly"
        ? (Number(inc.amount) || 0) / 12
        : Number(inc.amount) || 0;
    const pid = inc.personId || "person1";
    if (!isEnabled) {
      // En solo, tous les revenus de la stratégie sont perçus par le membre principal.
      addTo(incomeMap, firstId, monthlyVal);
      return;
    }
    if (pid === "shared") {
      sharedIncome += monthlyVal;
    } else if (memberIds.includes(pid)) {
      addTo(incomeMap, pid, monthlyVal);
    } else {
      // Revenu d'un membre parti : traité comme commun pour ne rien perdre.
      sharedIncome += monthlyVal;
    }
  });
  if (sharedIncome > 0) {
    if (!isEnabled) {
      addTo(incomeMap, firstId, sharedIncome);
    } else {
      const shares = allocateByWeights(sharedIncome, memberIds.map(() => 1));
      memberIds.forEach((id, index) => addTo(incomeMap, id, shares[index]));
    }
  }
  memberIds.forEach((id) => {
    incomeMap[id] = roundCents(incomeMap[id] || 0);
  });
  const totalMonthlyIncome = roundCents(
    memberIds.reduce((sum, id) => sum + (incomeMap[id] || 0), 0),
  );

  const ratioMap = emptyMap();
  memberIds.forEach((id) => {
    ratioMap[id] =
      totalMonthlyIncome > 0
        ? (incomeMap[id] || 0) / totalMonthlyIncome
        : 1 / Math.max(1, memberIds.length);
  });
  const splitWeights = emptyMap();
  memberIds.forEach((id) => {
    splitWeights[id] =
      splitMode === "50_50" ? 1 / Math.max(1, memberIds.length) : ratioMap[id];
  });

  const sharedContrib = emptyMap();
  const personalContrib = emptyMap();
  const savingsMap = emptyMap();
  const fixedCharges = emptyMap();
  const sharedFixed = emptyMap();
  const personalFixed = emptyMap();
  const pocketBreakdowns: Record<string, PocketBreakdown> = {};
  let totalSavingsEur = 0;
  let totalAllocatedEur = 0;

  const allocatePocketAmount = (
    monthlyAmt: number,
    pocket: SavingsPocket,
    ownership: string,
    ratioKind: "income" | "net",
    fallbackMethod: string,
  ): Record<string, number> => {
    const paid = emptyMap();
    const method = pocket.splitMethod || fallbackMethod;
    if (!isEnabled) {
      paid[firstId] = roundCents(monthlyAmt);
      return paid;
    }
    if (
      ownership !== "shared" &&
      ownership !== "dossier" &&
      memberIds.includes(ownership)
    ) {
      paid[ownership] = roundCents(monthlyAmt);
      return paid;
    }
    const target = getSplitTarget(method, members);
    if (target) {
      paid[target] = roundCents(monthlyAmt);
      return paid;
    }
    if (isFixedSplitMethod(method)) {
      const amounts = getPocketMemberAmounts(pocket, members);
      let sum = 0;
      for (const id of memberIds) {
        const value = roundCents(Number(amounts[id]) || 0);
        paid[id] = value;
        sum += value;
      }
      if (roundCents(sum) === 0 && monthlyAmt > 0) {
        const shares = allocateByWeights(monthlyAmt, memberIds.map(() => 1));
        memberIds.forEach((id, index) => {
          paid[id] = shares[index];
        });
      }
      return paid;
    }
    const weights = memberIds.map((id) =>
      method === "50_50"
        ? 1
        : ratioKind === "net"
          ? netRatioMap[id] ?? ratioMap[id] ?? 0
          : ratioMap[id] ?? 0,
    );
    const shares = allocateByWeights(monthlyAmt, weights);
    memberIds.forEach((id, index) => {
      paid[id] = shares[index];
    });
    return paid;
  };

  const netRatioMap = emptyMap();

  // ÉTAPE 1 : charges fixes prioritaires.
  strategy.pockets.forEach((pocket) => {
    if (pocket.category !== "fixed_expense") return;
    const ownership: PocketOwnership = pocket.ownership || "shared";
    const pocketSplitMethod: SplitMode = pocket.splitMethod || "50_50";
    let monthlyAmt = roundCents(getPocketMonthlyAmount(pocket, totalMonthlyIncome));
    if (isFixedSplitMethod(pocketSplitMethod)) {
      const amounts = getPocketMemberAmounts(pocket, members);
      const sum = roundCents(sumRecord(amounts));
      if (sum > 0) monthlyAmt = sum;
    }
    totalAllocatedEur = roundCents(totalAllocatedEur + monthlyAmt);
    const subItemsTotal = roundCents(getSubItemsTotal(pocket));
    const paid = emptyMap();

    if (!isEnabled) {
      paid[firstId] = monthlyAmt;
      addTo(personalContrib, firstId, monthlyAmt);
      addTo(personalFixed, firstId, monthlyAmt);
    } else if (
      ownership !== "shared" &&
      ownership !== "dossier" &&
      memberIds.includes(ownership)
    ) {
      paid[ownership] = monthlyAmt;
      addTo(personalContrib, ownership, monthlyAmt);
      addTo(personalFixed, ownership, monthlyAmt);
    } else if (ownership === "dossier") {
      const allocated = allocatePocketAmount(
        monthlyAmt,
        pocket,
        "dossier",
        "income",
        "50_50",
      );
      for (const id of memberIds) {
        paid[id] = allocated[id] || 0;
        addTo(personalContrib, id, paid[id]);
        addTo(personalFixed, id, paid[id]);
      }
    } else {
      const allocated = allocatePocketAmount(
        monthlyAmt,
        pocket,
        "shared",
        "income",
        "50_50",
      );
      for (const id of memberIds) {
        paid[id] = allocated[id] || 0;
        addTo(sharedContrib, id, paid[id]);
        addTo(sharedFixed, id, paid[id]);
      }
    }
    for (const id of memberIds) addTo(fixedCharges, id, paid[id] || 0);
    pocketBreakdowns[pocket.id] = {
      monthlyAmount: monthlyAmt,
      paidByP1: paid[p1Id] || 0,
      paidByP2: paid[p2Id] || 0,
      paidByMember: paid,
      ownership,
      splitMethod: pocketSplitMethod,
      subItemsTotal,
    };
  });

  // ÉTAPE 2 : capacité nette disponible avant épargne / placements.
  const netAvailable = emptyMap();
  for (const id of memberIds) {
    netAvailable[id] = Math.max(
      0,
      roundCents((incomeMap[id] || 0) - (fixedCharges[id] || 0)),
    );
  }
  const totalNetAvailable = roundCents(
    memberIds.reduce((sum, id) => sum + netAvailable[id], 0),
  );
  for (const id of memberIds) {
    netRatioMap[id] =
      totalNetAvailable > 0
        ? netAvailable[id] / totalNetAvailable
        : ratioMap[id] ?? 0;
  }

  // ÉTAPE 3 : poches d'épargne, investissements & loisirs.
  strategy.pockets.forEach((pocket) => {
    if (pocket.category === "fixed_expense") return;
    const ownership: PocketOwnership = pocket.ownership || "shared";
    const pocketSplitMethod: SplitMode = pocket.splitMethod || "50_50";
    const subItemsTotal = roundCents(getSubItemsTotal(pocket));
    const paid = emptyMap();
    let monthlyAmt = 0;

    if (pocket.allocationType === "percent") {
      const pct = Number(pocket.allocationValue) || 0;
      if (!isEnabled) {
        paid[firstId] = roundCents((netAvailable[firstId] * pct) / 100);
        addTo(personalContrib, firstId, paid[firstId]);
      } else if (
        ownership !== "shared" &&
        ownership !== "dossier" &&
        memberIds.includes(ownership)
      ) {
        paid[ownership] = roundCents((netAvailable[ownership] * pct) / 100);
        addTo(personalContrib, ownership, paid[ownership]);
        monthlyAmt = paid[ownership];
      } else {
        // Poche partagée ou dossier en pourcentage : le total est calculé sur
        // la capacité nette du foyer puis réparti selon la méthode choisie
        // (part égale, prorata, 100 % à un membre ou montants fixes).
        monthlyAmt = roundCents((totalNetAvailable * pct) / 100);
        if (isFixedSplitMethod(pocketSplitMethod)) {
          const sum = roundCents(
            sumRecord(getPocketMemberAmounts(pocket, members)),
          );
          if (sum > 0) monthlyAmt = sum;
        }
        const allocated = allocatePocketAmount(
          monthlyAmt,
          pocket,
          ownership === "dossier" ? "dossier" : "shared",
          "net",
          "proportional",
        );
        for (const id of memberIds) {
          paid[id] = allocated[id] || 0;
          if (ownership === "dossier") addTo(personalContrib, id, paid[id]);
          else addTo(sharedContrib, id, paid[id]);
        }
      }
    } else {
      monthlyAmt = roundCents(getPocketMonthlyAmount(pocket, totalMonthlyIncome));
      if (isFixedSplitMethod(pocketSplitMethod)) {
        const amounts = getPocketMemberAmounts(pocket, members);
        const sum = roundCents(sumRecord(amounts));
        if (sum > 0) monthlyAmt = sum;
      }
      if (!isEnabled) {
        paid[firstId] = monthlyAmt;
        addTo(personalContrib, firstId, monthlyAmt);
      } else if (
        ownership !== "shared" &&
        ownership !== "dossier" &&
        memberIds.includes(ownership)
      ) {
        paid[ownership] = monthlyAmt;
        addTo(personalContrib, ownership, monthlyAmt);
      } else if (ownership === "dossier") {
        const allocated = allocatePocketAmount(
          monthlyAmt,
          pocket,
          "dossier",
          "net",
          "50_50",
        );
        for (const id of memberIds) {
          paid[id] = allocated[id] || 0;
          addTo(personalContrib, id, paid[id]);
        }
      } else {
        const allocated = allocatePocketAmount(
          monthlyAmt,
          pocket,
          "shared",
          "net",
          "50_50",
        );
        for (const id of memberIds) {
          paid[id] = allocated[id] || 0;
          addTo(sharedContrib, id, paid[id]);
        }
      }
    }

    totalAllocatedEur = roundCents(totalAllocatedEur + monthlyAmt);
    let pocketSavings = 0;
    for (const id of memberIds) {
      const value = paid[id] || 0;
      addTo(savingsMap, id, value);
      pocketSavings += value;
    }
    totalSavingsEur = roundCents(totalSavingsEur + pocketSavings);
    pocketBreakdowns[pocket.id] = {
      monthlyAmount: monthlyAmt,
      paidByP1: paid[p1Id] || 0,
      paidByP2: paid[p2Id] || 0,
      paidByMember: paid,
      ownership,
      splitMethod: pocketSplitMethod,
      subItemsTotal,
    };
  });

  const totalAllocatedMap = emptyMap();
  const remainingMap = emptyMap();
  for (const id of memberIds) {
    totalAllocatedMap[id] = roundCents(
      (sharedContrib[id] || 0) + (personalContrib[id] || 0),
    );
    remainingMap[id] = snapZero(
      roundCents((incomeMap[id] || 0) - totalAllocatedMap[id]),
    );
  }

  const buildPersonSummary = (
    id: string,
    fallback?: { name?: string; color?: string },
  ): PersonSummary => {
    const member = members.find((item) => item.id === id);
    const income = incomeMap[id] ?? 0;
    const remaining = remainingMap[id] ?? 0;
    const savings = savingsMap[id] ?? 0;
    return {
      personId: id,
      name: member?.name || fallback?.name || "Personne 1",
      color: member?.color || fallback?.color || "#3b82f6",
      monthlyIncome: income,
      incomeRatio:
        incomeMap[id] != null
          ? ratioMap[id] ?? 0
          : totalMonthlyIncome > 0
            ? 0
            : 0.5,
      sharedContributionEur: sharedContrib[id] ?? 0,
      personalContributionEur: personalContrib[id] ?? 0,
      totalAllocatedEur: totalAllocatedMap[id] ?? 0,
      remainingEur: remaining,
      remainingPercent: income > 0 ? (remaining / income) * 100 : 0,
      savingsAmountEur: savings,
      savingsRate: income > 0 ? (savings / income) * 100 : 0,
      fixedExpensesEur: fixedCharges[id] ?? 0,
      sharedFixedEur: sharedFixed[id] ?? 0,
      personalFixedEur: personalFixed[id] ?? 0,
      investmentsEur: savings,
    };
  };

  const memberSummaries = memberIds.map((id) => buildPersonSummary(id));
  const byId: Record<string, PersonSummary> = {};
  for (const summary of memberSummaries) byId[summary.personId] = summary;
  const p1Summary = byId[p1Id] || buildPersonSummary(p1Id, household.person1);
  const p2Summary =
    byId[p2Id] ||
    buildPersonSummary(p2Id, {
      name: household.person2?.name || "Personne 2",
      color: household.person2?.color || "#ec4899",
    });

  const totalRemainingEur = snapZero(
    roundCents(totalMonthlyIncome - totalAllocatedEur),
  );
  const remainingPercent =
    totalMonthlyIncome > 0 ? (totalRemainingEur / totalMonthlyIncome) * 100 : 0;
  const globalSavingsRate =
    totalMonthlyIncome > 0 ? (totalSavingsEur / totalMonthlyIncome) * 100 : 0;

  return {
    enabled: isEnabled,
    splitMode,
    totalMonthlyIncome,
    totalAllocatedEur,
    totalRemainingEur,
    remainingPercent,
    totalSavingsEur,
    savingsRate: globalSavingsRate,
    splitRatioP1: splitWeights[p1Id] ?? 0,
    splitRatioP2: splitWeights[p2Id] ?? 0,
    p1: p1Summary,
    p2: p2Summary,
    members: memberSummaries,
    byId,
    pocketBreakdowns,
  };
};

export interface ProjectionDataPoint {
  year: number;
  month: number;
  label: string;
  total: number;
  [pocketId: string]: number | string;
}

export interface ProjectionSeries {
  id: string;
  name: string;
  color: string;
  parentPocketId?: string;
}

export interface DossierPersonEstimation {
  personId: string;
  personName: string;
  subItemName?: string;
  targetAmount: number;
  currentAmount: number;
  monthlySavings: number;
  monthsNeeded: number | null;
  isReached: boolean;
  projectedDate: string | null;
}

export interface GoalEstimation {
  pocketId: string;
  pocketName: string;
  targetAmount: number;
  currentAmount: number;
  monthlySavings: number;
  expectedReturnRate: number;
  monthsNeeded: number | null; // null if never reached
  isReached: boolean;
  projectedDate: string | null;
  ownership?: PocketOwnership;
  personId?: string;
  personName?: string;
  dossierId?: string;
  dossierName?: string;
  isDossier?: boolean;
  dossierDetails?: {
    person1: DossierPersonEstimation;
    person2: DossierPersonEstimation;
  };
}

export const calculateSavingsProjection = (
  strategy: SavingsStrategy,
  years: number = 5
): {
  dataPoints: ProjectionDataPoint[];
  series: ProjectionSeries[];
  goalEstimations: GoalEstimation[];
  totalProjectedAtHorizon: number;
  totalSavingsPocketsAtHorizon: number;
} => {
  const household = calculateHouseholdSummary(strategy);
  const totalIncome = household.totalMonthlyIncome;
  const totalMonths = Math.max(1, Math.round(years * 12));

  const projectionHousehold = strategy.household || DEFAULT_HOUSEHOLD_CONFIG;
  const projectionMembers = getHouseholdMembersList(projectionHousehold);
  const p1Name = projectionMembers[0]?.name || projectionHousehold.person1?.name || "Personne 1";
  const isHouseholdEnabled = projectionHousehold.enabled ?? true;
  const resolveProjectionMember = (personId?: string) => {
    const found = projectionMembers.find((member) => member.id === personId);
    if (found) return found;
    return projectionMembers[0] || { id: "person1", name: p1Name };
  };

  type ProjectionEntry = {
    id: string;
    name: string;
    color: string;
    parentPocketId?: string;
    currentAmount: number;
    monthlyAmount: number;
    expectedReturnRate: number;
  };

  const projectionEntries: ProjectionEntry[] = strategy.pockets
    .filter(isProjectedSavingsPocket)
    .flatMap((pocket): ProjectionEntry[] => {
      const isDossier = isHouseholdEnabled && pocket.ownership === "dossier";
      if (isDossier && (pocket.subItems || []).length > 0) {
        return (pocket.subItems || []).map((subItem) => ({
          id: `${pocket.id}:${subItem.id}`,
          name: subItem.name || pocket.name,
          color: pocket.color,
          parentPocketId: pocket.id,
          currentAmount: Number(subItem.currentAmount) || 0,
          monthlyAmount: Number(subItem.amount) || 0,
          expectedReturnRate:
            subItem.expectedReturnRate != null
              ? Number(subItem.expectedReturnRate) || 0
              : Number(pocket.expectedReturnRate) || 0,
        }));
      }

      return [{
        id: pocket.id,
        name: pocket.name,
        color: pocket.color,
        parentPocketId: undefined,
        currentAmount: Number(pocket.currentAmount) || 0,
        monthlyAmount: getPocketMonthlyAmount(pocket, totalIncome),
        expectedReturnRate: Number(pocket.expectedReturnRate) || 0,
      }];
    });

  const series: ProjectionSeries[] = projectionEntries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    color: entry.color,
    parentPocketId: entry.parentPocketId,
  }));
  const pocketBalances: Record<string, number> = Object.fromEntries(
    projectionEntries.map((entry) => [entry.id, entry.currentAmount]),
  );

  const simulateTarget = (
    target: number,
    current: number,
    monthly: number,
    expectedReturnRate: number
  ): { monthsNeeded: number | null; isReached: boolean; projectedDate: string | null } => {
    const rate = (expectedReturnRate || 0) / 100 / 12;

    if (current >= target) {
      return {
        monthsNeeded: 0,
        isReached: true,
        projectedDate: "Déjà atteint",
      };
    }

    if (monthly <= 0 && rate <= 0) {
      return {
        monthsNeeded: null,
        isReached: false,
        projectedDate: "Non atteignable sans apport",
      };
    }

    let bal = current;
    let m = 0;
    const maxSimulationMonths = 600; // 50 years cap
    while (bal < target && m < maxSimulationMonths) {
      bal = bal * (1 + rate) + monthly;
      m++;
    }

    if (bal >= target) {
      const targetDate = new Date();
      targetDate.setMonth(targetDate.getMonth() + m);
      const formattedDate = targetDate.toLocaleDateString("fr-FR", {
        month: "short",
        year: "numeric",
      });
      return {
        monthsNeeded: m,
        isReached: false,
        projectedDate: formattedDate,
      };
    }

    return {
      monthsNeeded: null,
      isReached: false,
      projectedDate: "> 50 ans",
    };
  };

  const goalEstimations: GoalEstimation[] = [];

  strategy.pockets.filter(isProjectedSavingsPocket).forEach((p) => {
    const isDossier = isHouseholdEnabled && p.ownership === "dossier";
    const rate = Number(p.expectedReturnRate) || 0;

    if (isDossier) {
      // Un dossier n'a pas d'objectif global : chaque compte garde son échéancier.
      (p.subItems || []).forEach((sub) => {
        const target = Number(sub.targetAmount) || 0;
        const current = Number(sub.currentAmount) || 0;
        const monthly = Number(sub.amount) || 0;
        const expectedReturnRate =
          sub.expectedReturnRate != null
            ? Number(sub.expectedReturnRate) || 0
            : rate;
        const sim =
          target > 0
            ? simulateTarget(target, current, monthly, expectedReturnRate)
            : { monthsNeeded: null, isReached: false, projectedDate: null };
        const resolvedMember = resolveProjectionMember(sub.personId);
        const personId = resolvedMember.id;
        goalEstimations.push({
          pocketId: `${p.id}:${sub.id}`,
          pocketName: sub.name || p.name,
          targetAmount: target,
          currentAmount: current,
          monthlySavings: monthly,
          expectedReturnRate,
          monthsNeeded: sim.monthsNeeded,
          isReached: sim.isReached,
          projectedDate: sim.projectedDate,
          ownership: "dossier",
          personId,
          personName: resolvedMember.name,
          dossierId: p.id,
          dossierName: p.name,
        });
      });
    } else if (p.targetAmount && p.targetAmount > 0) {
      // Poche standard (partagée ou individuelle)
      const target = p.targetAmount;
      const current = Number(p.currentAmount) || 0;
      const monthly = getPocketMonthlyAmount(p, totalIncome);
      const sim = simulateTarget(target, current, monthly, rate);

      const ownership = p.ownership || "shared";
      let personId = "shared";
      let personName = "Commun";
      const ownerMember = projectionMembers.find((member) => member.id === ownership);
      if (ownerMember) {
        personId = ownerMember.id;
        personName = ownerMember.name;
      }

      goalEstimations.push({
        pocketId: p.id,
        pocketName: p.name,
        targetAmount: target,
        currentAmount: current,
        monthlySavings: monthly,
        expectedReturnRate: rate,
        monthsNeeded: sim.monthsNeeded,
        isReached: sim.isReached,
        projectedDate: sim.projectedDate,
        ownership: ownership,
        personId: personId,
        personName: personName,
      });
    }
  });

  const dataPoints: ProjectionDataPoint[] = [];

  // Month 0 (initial state)
  const initialPoint: ProjectionDataPoint = {
    year: 0,
    month: 0,
    label: "Aujourd'hui",
    total: 0,
  };
  let initialTotal = 0;
  projectionEntries.forEach((entry) => {
    initialPoint[entry.id] = entry.currentAmount;
    initialTotal += entry.currentAmount;
  });
  initialPoint.total = roundCents(initialTotal);
  dataPoints.push(initialPoint);

  // Month 1 to totalMonths
  for (let m = 1; m <= totalMonths; m++) {
    let monthTotal = 0;

    projectionEntries.forEach((entry) => {
      const monthlyRate = entry.expectedReturnRate / 100 / 12;

      // Compound interest on ongoing balance
      const current = pocketBalances[entry.id] || 0;
      const nextVal = current * (1 + monthlyRate) + entry.monthlyAmount;
      pocketBalances[entry.id] = nextVal;
      monthTotal += nextVal;
    });

    const shouldRecord =
      years <= 2
        ? m % 1 === 0 // every month
        : years <= 5
        ? m % 3 === 0 || m === totalMonths
        : m % 6 === 0 || m === totalMonths;

    if (shouldRecord) {
      const yearFraction = (m / 12).toFixed(1);
      const pointLabel =
        m % 12 === 0
          ? `${m / 12} an${m / 12 > 1 ? "s" : ""}`
          : m < 12
          ? `${m} mois`
          : `${yearFraction} ans`;

      const pt: ProjectionDataPoint = {
        year: Math.floor(m / 12),
        month: m,
        label: pointLabel,
        total: roundCents(monthTotal),
      };

      projectionEntries.forEach((entry) => {
        pt[entry.id] = roundCents(pocketBalances[entry.id] || 0);
      });

      dataPoints.push(pt);
    }
  }

  const finalBalances = pocketBalances;
  let totalProjectedAtHorizon = 0;
  let totalSavingsPocketsAtHorizon = 0;

  projectionEntries.forEach((entry) => {
    const finalVal = finalBalances[entry.id] || 0;
    totalProjectedAtHorizon += finalVal;
    totalSavingsPocketsAtHorizon += finalVal;
  });

  return {
    dataPoints,
    series,
    goalEstimations,
    totalProjectedAtHorizon: roundCents(totalProjectedAtHorizon),
    totalSavingsPocketsAtHorizon: roundCents(totalSavingsPocketsAtHorizon),
  };
};
