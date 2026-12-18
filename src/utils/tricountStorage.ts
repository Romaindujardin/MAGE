import {
  TricountExpense,
  TricountIncome,
  TricountBeneficiary,
  TricountSplitMethod,
  TricountPayer,
  TricountOperationNature,
  MonthlyTricountConfig,
  TricountBalanceSummary,
  MonthlyPocketComparison,
  MonthlyBudgetSummary,
  SavingsStrategy,
  HouseholdConfig,
  PocketCategory,
} from "../types";
import {
  getPocketMonthlyAmount,
  getTotalMonthlyIncome,
  calculateHouseholdSummary,
} from "./savingsStorage";
import { API_BASE as ROOT_API_BASE } from "./apiBase";
import { createWriteQueue, requireProfile } from "./profileStorage";
import {
  getBudgetHouseholdScopeHeaders,
  getBudgetStorageScope,
} from "./budgetHousehold";
import {
  getHouseholdMembersList,
  getSplitTarget,
  isFixedSplitMethod,
  sumRecord,
} from "./household";
import {
  allocateCents,
  fromCents,
  mulRatioCents,
  percentOfCents,
  roundDivide,
  toCents,
} from "./decimal";

const safeToCents = (value: unknown): bigint => {
  const numeric = typeof value === "number" ? value : Number(value ?? 0);
  if (!Number.isFinite(numeric)) return 0n;
  try {
    return toCents(numeric);
  } catch {
    return 0n;
  }
};

const sumExpenseCents = (items: Array<{ amount?: number }>): bigint =>
  items.reduce((sum, item) => sum + safeToCents(item.amount), 0n);

const plannedPocketCents = (
  pocket: SavingsStrategy["pockets"][number],
  referenceIncomeCents: bigint,
): bigint => {
  if (pocket.ownership === "dossier") {
    const method = pocket.splitMethod || "custom";
    if (method === "50_50" || method === "proportional") {
      const val = Number(pocket.allocationValue) || 0;
      if (pocket.allocationType === "percent") {
        return percentOfCents(referenceIncomeCents, val);
      }
      if (val > 0) return toCents(val);
    }
    const memberSum = sumRecord(pocket.memberAmounts);
    if (memberSum > 0) return safeToCents(memberSum);
    return (
      safeToCents(Number(pocket.person1Amount) || 0) +
      safeToCents(Number(pocket.person2Amount) || 0)
    );
  }
  const val = Number(pocket.allocationValue) || 0;
  if (pocket.allocationType === "percent") {
    return percentOfCents(referenceIncomeCents, val);
  }
  return safeToCents(val);
};

const minCents = (left: bigint, right: bigint): bigint =>
  left < right ? left : right;

const splitByRatio = (
  amountCents: bigint,
  numerator: bigint,
  denominator: bigint,
): [bigint, bigint] => {
  if (numerator <= 0n) return [0n, amountCents];
  if (denominator <= 0n || numerator >= denominator) {
    return [amountCents, 0n];
  }
  const first = mulRatioCents(amountCents, numerator, denominator);
  return [first, amountCents - first];
};

export type {
  TricountExpense,
  TricountIncome,
  TricountBeneficiary,
  TricountSplitMethod,
  TricountPayer,
  TricountOperationNature,
  MonthlyTricountConfig,
  TricountBalanceSummary,
  MonthlyPocketComparison,
  MonthlyBudgetSummary,
};

export const isPlacementPocket = (
  pocket?: {
    category?: PocketCategory | "other";
    pocketType?: "expense" | "placement";
  } | null,
): boolean => {
  if (!pocket) return false;
  if (pocket.pocketType === "expense") return false;
  if (pocket.pocketType === "placement") return true;
  // Sont considérées comme Dépenses Fixes (Section 2) EXCLUSIVEMENT les poches catégorisées "fixed_expense".
  // Toutes les autres catégories (leisure / plaisir perso, voyage, projets, épargne, PEA...) relèvent de la Section 3.
  return pocket.category !== "fixed_expense";
};

/** Un règlement d'équilibre entre les deux personnes (et non une dépense de vie). */
export const isSettlementExpense = (
  expense?: Pick<TricountExpense, "source"> | null,
): boolean => expense?.source === "settlement";

/**
 * Vrai si l'opération est un versement d'épargne / placement. Un règlement
 * d'équilibre n'en est jamais un, même lorsqu'il est rangé dans une poche
 * classée « placement » (ex. une poche loisir) : il ne doit donc pas gonfler
 * le capital suivi ni le journal des versements de la page Épargne.
 */
export const isPlacementExpense = (
  expense?: {
    nature?: TricountOperationNature;
    source?: TricountExpense["source"];
  } | null,
  pocket?: {
    category?: PocketCategory | "other";
    pocketType?: "expense" | "placement";
  } | null,
): boolean => {
  if (!expense || isSettlementExpense(expense)) return false;
  return isPlacementPocket(pocket) || expense.nature === "placement";
};

/**
 * Poches dans lesquelles un règlement d'équilibre peut être enregistré : les
 * dépenses de vie (charges fixes et loisirs), jamais l'épargne ou les
 * placements. Le règlement reste une dépense visible dans la liste, mais il
 * est neutre pour le budget (voir calculateMonthlyBudgetSummary).
 */
export const isSettlementPocket = (
  pocket?: {
    category?: PocketCategory | "other";
    pocketType?: "expense" | "placement";
  } | null,
): boolean => {
  if (!pocket) return false;
  if (pocket.pocketType === "placement") return false;
  if (pocket.pocketType === "expense") return true;
  return pocket.category === "fixed_expense" || pocket.category === "leisure";
};

const STORAGE_KEY_EXPENSES = "mage_tricount_expenses";
const STORAGE_KEY_INCOMES = "mage_tricount_incomes";
const STORAGE_KEY_CONFIGS = "mage_tricount_monthly_configs";
const STORAGE_KEY_TOMBSTONES = "mage_tricount_tombstones";
const API_BASE = `${ROOT_API_BASE}/database/tricount`;

const scopedKey = (base: string, userId: string, label: string): string => {
  const profile = requireProfile(userId, label);
  return `${base}_${getBudgetStorageScope(profile)}`;
};
const expensesKey = (userId: string) =>
  scopedKey(STORAGE_KEY_EXPENSES, userId, "aux dépenses Tricount");
const incomesKey = (userId: string) =>
  scopedKey(STORAGE_KEY_INCOMES, userId, "aux revenus Tricount");
const configsKey = (userId: string) =>
  scopedKey(STORAGE_KEY_CONFIGS, userId, "aux configurations Tricount");
const tombstonesKey = (userId: string) =>
  scopedKey(STORAGE_KEY_TOMBSTONES, userId, "aux suppressions Tricount");

type TricountTombstones = {
  expenses: Record<string, number>;
  incomes: Record<string, number>;
};

const readTricountTombstones = (profile: string): TricountTombstones => {
  if (typeof window === "undefined") {
    return { expenses: {}, incomes: {} };
  }
  try {
    const raw = localStorage.getItem(tombstonesKey(profile));
    if (!raw) return { expenses: {}, incomes: {} };
    const parsed = JSON.parse(raw);
    return {
      expenses:
        parsed?.expenses && typeof parsed.expenses === "object"
          ? parsed.expenses
          : {},
      incomes:
        parsed?.incomes && typeof parsed.incomes === "object"
          ? parsed.incomes
          : {},
    };
  } catch {
    return { expenses: {}, incomes: {} };
  }
};

const writeTricountTombstones = (
  profile: string,
  tombstones: TricountTombstones,
): void => {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(tombstonesKey(profile), JSON.stringify(tombstones));
  } catch {
    // Best-effort : les tombstones ne doivent jamais bloquer une suppression.
  }
};

const addTricountTombstone = (
  profile: string,
  kind: "expenses" | "incomes",
  id: string,
): void => {
  if (!id) return;
  const tombstones = readTricountTombstones(profile);
  tombstones[kind][id] = Date.now();
  writeTricountTombstones(profile, tombstones);
};

const removeTombstonesForSavedItems = (
  profile: string,
  kind: "expenses" | "incomes",
  items: Array<{ id?: string }>,
): void => {
  const tombstones = readTricountTombstones(profile);
  let changed = false;
  for (const item of items) {
    if (item?.id && tombstones[kind][item.id] != null) {
      delete tombstones[kind][item.id];
      changed = true;
    }
  }
  if (changed) writeTricountTombstones(profile, tombstones);
};

const clearPushedTombstones = (
  profile: string,
  kind: "expenses" | "incomes",
  pushed: Record<string, number>,
): void => {
  const tombstones = readTricountTombstones(profile);
  let changed = false;
  for (const id of Object.keys(pushed)) {
    if (tombstones[kind][id] === pushed[id]) {
      delete tombstones[kind][id];
      changed = true;
    }
  }
  if (changed) writeTricountTombstones(profile, tombstones);
};

const enqueueTricountWrite = createWriteQueue();

export const flushTricountWrites = () => enqueueTricountWrite.flush();

/**
 * Lit la clé namespacée du profil. Si elle est absente, migre une seule fois
 * l'ancienne clé globale (données d'avant l'isolation) puis la supprime.
 */
const readScopedRaw = (baseKey: string, scopedKey: string): string | null => {
  if (typeof window === "undefined") return null;
  const scoped = localStorage.getItem(scopedKey);
  if (scoped != null) return scoped;
  // Un foyer explicite ne doit jamais hériter des données solo globales.
  if (scopedKey.includes("_household_")) return null;
  const legacy = localStorage.getItem(baseKey);
  if (legacy == null) return null;
  try {
    localStorage.setItem(scopedKey, legacy);
    localStorage.removeItem(baseKey);
  } catch {
    // La migration est best-effort : la lecture continue avec la valeur lue.
  }
  return legacy;
};

export const fetchTricountFromDatabase = async (userId: string) => {
  const profile = requireProfile(userId, "aux données Tricount");
  try {
    const res = await fetch(
      `${API_BASE}/data?user_id=${encodeURIComponent(profile)}`,
      { credentials: "include" },
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data as {
      expenses: TricountExpense[];
      incomes: TricountIncome[];
      configs: Record<string, MonthlyTricountConfig>;
      deletedExpenseIds?: string[];
      deletedIncomeIds?: string[];
      revision?: string | null;
    };
  } catch (e) {
    console.warn("Could not fetch tricount data from server:", e);
    return null;
  }
};

let tricountResyncScheduled = false;
const scheduleTricountResync = (profile: string) => {
  if (tricountResyncScheduled) return;
  tricountResyncScheduled = true;
  void syncTricountWithDatabase(profile).finally(() => {
    tricountResyncScheduled = false;
  });
};

export const pushTricountToDatabase = async (userId: string) => {
  const profile = requireProfile(userId, "aux données Tricount");
  try {
    const expenses = getStoredExpenses(profile);
    const incomes = getStoredIncomes(profile);
    const configs = getStoredConfigs(profile);
    const tombstones = readTricountTombstones(profile);
    const deletedExpenseIds = Object.keys(tombstones.expenses);
    const deletedIncomeIds = Object.keys(tombstones.incomes);
    const revisionKey = `mage_tricount_revision_${getBudgetStorageScope(profile)}`;
    const revision =
      typeof window !== "undefined" ? localStorage.getItem(revisionKey) : null;
    const res = await fetch(`${API_BASE}/sync`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...getBudgetHouseholdScopeHeaders(profile),
        ...(revision ? { "X-Mage-Budget-Revision": revision } : {}),
      },
      body: JSON.stringify({
        expenses,
        incomes,
        configs,
        userId: profile,
        deletedExpenseIds,
        deletedIncomeIds,
      }),
    });
    if (res.status === 409) {
      // Une restauration a changé la révision de l'espace Budget : recharger
      // l'état serveur au lieu d'écraser la version restaurée.
      scheduleTricountResync(profile);
      return false;
    }
    if (res.ok) {
      clearPushedTombstones(profile, "expenses", tombstones.expenses);
      clearPushedTombstones(profile, "incomes", tombstones.incomes);
    }
    return res.ok;
  } catch (e) {
    console.warn("Could not push tricount data to server:", e);
    return false;
  }
};

export const syncTricountWithDatabase = async (userId: string) => {
  const profile = requireProfile(userId, "aux données Tricount");
  try {
    const serverData = await fetchTricountFromDatabase(profile);
    if (!serverData) {
      const localExpenses = getStoredExpenses(profile);
      const localIncomes = getStoredIncomes(profile);
      if (localExpenses.length > 0 || localIncomes.length > 0) {
        await enqueueTricountWrite(profile, () =>
          pushTricountToDatabase(profile),
        );
      }
      return;
    }

    // Après une restauration de sauvegarde, la révision serveur change : le
    // cache local de cet espace est remplacé par l'état restauré au lieu de
    // fusionner d'anciennes données locales.
    const serverRevision =
      typeof serverData.revision === "string" && serverData.revision
        ? serverData.revision
        : null;
    if (serverRevision && typeof window !== "undefined") {
      const revisionKey = `mage_tricount_revision_${getBudgetStorageScope(profile)}`;
      if (localStorage.getItem(revisionKey) !== serverRevision) {
        localStorage.removeItem(expensesKey(profile));
        localStorage.removeItem(incomesKey(profile));
        localStorage.removeItem(configsKey(profile));
        localStorage.removeItem(tombstonesKey(profile));
      }
      localStorage.setItem(revisionKey, serverRevision);
    }

    const localExpenses = getStoredExpenses(profile);
    const localIncomes = getStoredIncomes(profile);
    const localConfigs = getStoredConfigs(profile);
    const localTombstones = readTricountTombstones(profile);
    const deletedExpenseIds = new Set<string>([
      ...Object.keys(localTombstones.expenses),
      ...(Array.isArray(serverData.deletedExpenseIds)
        ? serverData.deletedExpenseIds
        : []),
    ]);
    const deletedIncomeIds = new Set<string>([
      ...Object.keys(localTombstones.incomes),
      ...(Array.isArray(serverData.deletedIncomeIds)
        ? serverData.deletedIncomeIds
        : []),
    ]);

    const serverExpenses = (serverData.expenses || []).filter(
      (e) => !deletedExpenseIds.has(e.id),
    );
    const serverIncomes = (serverData.incomes || []).filter(
      (i) => !deletedIncomeIds.has(i.id),
    );
    const keptLocalExpenses = localExpenses.filter(
      (e) => !deletedExpenseIds.has(e.id),
    );
    const keptLocalIncomes = localIncomes.filter(
      (i) => !deletedIncomeIds.has(i.id),
    );
    const keyExpenses = expensesKey(profile);
    const keyIncomes = incomesKey(profile);
    const keyConfigs = configsKey(profile);

    let changed = false;

    // 1. Fusion des dépenses : mises à jour serveur (rattachement bancaire),
    // nouveautés serveur, et tombstones (une suppression ne ressuscite pas).
    if (keptLocalExpenses.length === 0 && serverExpenses.length > 0) {
      localStorage.setItem(keyExpenses, JSON.stringify(serverExpenses));
      changed = true;
    } else if (serverExpenses.length > 0) {
      const serverMap = new Map(serverExpenses.map((e) => [e.id, e]));
      let expensesUpdated = false;

      const updatedLocal = keptLocalExpenses.map((loc) => {
        const srv = serverMap.get(loc.id);
        if (srv) {
          if (
            (srv.bankRowId && srv.bankRowId !== loc.bankRowId) ||
            (srv.bankReference && srv.bankReference !== loc.bankReference)
          ) {
            expensesUpdated = true;
            return {
              ...loc,
              bankRowId: srv.bankRowId || loc.bankRowId,
              bankReference: srv.bankReference || loc.bankReference,
            };
          }
        }
        return loc;
      });

      const existingIds = new Set(updatedLocal.map((e) => e.id));
      const newFromServer = serverExpenses.filter((e) => !existingIds.has(e.id));
      const removedLocally = keptLocalExpenses.length !== localExpenses.length;

      if (newFromServer.length > 0 || expensesUpdated || removedLocally) {
        const merged = [...updatedLocal, ...newFromServer];
        localStorage.setItem(keyExpenses, JSON.stringify(merged));
        changed = true;
      }
    } else if (keptLocalExpenses.length !== localExpenses.length) {
      localStorage.setItem(keyExpenses, JSON.stringify(keptLocalExpenses));
      changed = true;
    }

    // 2. Fusion des revenus : même logique avec tombstones.
    if (keptLocalIncomes.length === 0 && serverIncomes.length > 0) {
      localStorage.setItem(keyIncomes, JSON.stringify(serverIncomes));
      changed = true;
    } else if (serverIncomes.length > 0) {
      const serverIncMap = new Map(serverIncomes.map((i) => [i.id, i]));
      let incomesUpdated = false;

      const updatedLocalInc = keptLocalIncomes.map((loc) => {
        const srv = serverIncMap.get(loc.id);
        if (srv) {
          if (
            (srv.bankRowId && srv.bankRowId !== loc.bankRowId) ||
            (srv.bankReference && srv.bankReference !== loc.bankReference)
          ) {
            incomesUpdated = true;
            return {
              ...loc,
              bankRowId: srv.bankRowId || loc.bankRowId,
              bankReference: srv.bankReference || loc.bankReference,
            };
          }
        }
        return loc;
      });

      const existingIncIds = new Set(updatedLocalInc.map((i) => i.id));
      const newIncFromServer = serverIncomes.filter((i) => !existingIncIds.has(i.id));
      const removedLocally = keptLocalIncomes.length !== localIncomes.length;

      if (newIncFromServer.length > 0 || incomesUpdated || removedLocally) {
        const merged = [...updatedLocalInc, ...newIncFromServer];
        localStorage.setItem(keyIncomes, JSON.stringify(merged));
        changed = true;
      }
    } else if (keptLocalIncomes.length !== localIncomes.length) {
      localStorage.setItem(keyIncomes, JSON.stringify(keptLocalIncomes));
      changed = true;
    }

    // 3. Fusion des configurations
    if (serverData.configs && Object.keys(serverData.configs).length > 0) {
      const mergedConfigs = { ...serverData.configs, ...localConfigs };
      localStorage.setItem(keyConfigs, JSON.stringify(mergedConfigs));
      changed = true;
    }

    if (changed && typeof window !== "undefined") {
      window.dispatchEvent(new Event("tricount_data_updated"));
    }

    // Sauvegarde miroir après fusion, sérialisée avec les autres écritures.
    await enqueueTricountWrite(profile, () => pushTricountToDatabase(profile));
  } catch (e) {
    console.error("Erreur lors de la synchronisation Tricount:", e);
  }
};

export const getCurrentMonthKey = (): string => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
};

export const formatMonthLabel = (monthKey: string): string => {
  if (!monthKey || !monthKey.includes("-")) return monthKey;
  const [yearStr, monthStr] = monthKey.split("-");
  const year = parseInt(yearStr, 10);
  const monthIndex = parseInt(monthStr, 10) - 1;
  const date = new Date(year, monthIndex, 1);
  const formatted = date.toLocaleDateString("fr-FR", {
    month: "long",
    year: "numeric",
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
};

export const getStoredExpenses = (userId: string): TricountExpense[] => {
  if (typeof window === "undefined") return [];
  const key = expensesKey(userId);
  try {
    const raw = readScopedRaw(STORAGE_KEY_EXPENSES, key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Aucun filtre métier codé en dur : les identifiants exp-1/exp-2 ou
      // exp-bank-* peuvent être de vraies données utilisateur.
      return parsed;
    }
  } catch (e) {
    console.error("Erreur lors de la lecture des dépenses Tricount:", e);
  }
  return [];
};

const writeStoredExpenses = (expenses: TricountExpense[], userId: string): void => {
  if (typeof window === "undefined") return;
  localStorage.setItem(expensesKey(userId), JSON.stringify(expenses));
  window.dispatchEvent(new Event("tricount_data_updated"));
};

export const saveStoredExpenses = (
  expenses: TricountExpense[],
  userId: string,
): void => {
  if (typeof window === "undefined") return;
  const profile = requireProfile(userId, "aux dépenses Tricount");
  try {
    writeStoredExpenses(expenses, profile);
    removeTombstonesForSavedItems(profile, "expenses", expenses);
    void enqueueTricountWrite(profile, () =>
      pushTricountToDatabase(profile),
    );
  } catch (e) {
    console.error("Erreur lors de la sauvegarde des dépenses Tricount:", e);
  }
};

export const getExpensesForMonth = (
  monthKey: string,
  userId: string,
): TricountExpense[] => {
  const all = getStoredExpenses(userId);
  return all
    .filter((e) => e.month === monthKey)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
};

export const addOrUpdateExpense = (
  expense: TricountExpense,
  userId: string,
): void => {
  const profile = requireProfile(userId, "aux dépenses Tricount");
  const all = getStoredExpenses(profile);
  const existingIdx = all.findIndex((e) => e.id === expense.id);
  if (existingIdx >= 0) {
    all[existingIdx] = expense;
  } else {
    all.push(expense);
  }
  saveStoredExpenses(all, profile);
};

export interface TricountSettlementInput {
  amount: number;
  debtor: TricountPayer;
  creditor: TricountPayer;
  month: string;
  date?: string;
  pocketId?: string;
  pocketName?: string;
  subPocketId?: string;
  subPocketName?: string;
  label?: string;
  notes?: string;
  id?: string;
  createdAt?: number;
}

/**
 * Construit la dépense qui solde l'équilibre Tricount du mois.
 *
 * Le débiteur paie une dépense imputée à 100 % au créancier : son net
 * (`payé − dû`) augmente exactement du montant, ce qui ramène la dette à zéro
 * sans toucher aux autres dépenses du mois. L'opération est enregistrée comme
 * une dépense de vie classique, dans la poche choisie par l'utilisateur.
 */
export const buildSettlementExpense = (
  input: TricountSettlementInput,
): TricountExpense | null => {
  const rawAmount = Number(input.amount);
  if (!Number.isFinite(rawAmount)) return null;
  let amountCents: bigint;
  try {
    amountCents = toCents(rawAmount);
  } catch {
    return null;
  }
  if (amountCents <= 0n) return null;
  const amount = fromCents(amountCents);
  if (input.debtor === input.creditor) return null;

  const month = (input.month || "").trim();
  if (!month) return null;

  const pocketId = input.pocketId || "unallocated";
  const pocketName =
    input.pocketName || (pocketId === "unallocated" ? "Autre / Non classé" : "");

  return {
    id:
      input.id ||
      `exp-settle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    month,
    date: input.date || `${month}-01`,
    label: (input.label || "").trim() || "Règlement de l'équilibre Tricount",
    amount,
    payerPersonId: input.debtor,
    pocketId,
    pocketName,
    subPocketId: input.subPocketId || undefined,
    subPocketName: input.subPocketName || undefined,
    nature: "expense",
    splitMethod: `100_${input.creditor}` as TricountSplitMethod,
    source: "settlement",
    notes: (input.notes || "").trim() || undefined,
    createdAt: input.createdAt ?? Date.now(),
  };
};

export const deleteExpense = (id: string, userId: string): Promise<void> => {
  const profile = requireProfile(userId, "aux dépenses Tricount");
  try {
    const all = getStoredExpenses(profile);
    writeStoredExpenses(
      all.filter((e) => e.id !== id),
      profile,
    );
  } catch (e) {
    console.error("Erreur lors de la suppression de la dépense Tricount:", e);
  }
  addTricountTombstone(profile, "expenses", id);
  // Sérialisé par profil : DELETE serveur puis POST /sync, jamais en parallèle.
  return enqueueTricountWrite(profile, async () => {
    try {
      await fetch(
        `${API_BASE}/expenses/${encodeURIComponent(id)}?user_id=${encodeURIComponent(profile)}`,
        { method: "DELETE", credentials: "include" },
      );
    } catch (e) {
      console.warn("Could not delete tricount expense on server:", e);
    }
    await pushTricountToDatabase(profile);
  });
};

export const getStoredIncomes = (userId: string): TricountIncome[] => {
  if (typeof window === "undefined") return [];
  const key = incomesKey(userId);
  try {
    const raw = readScopedRaw(STORAGE_KEY_INCOMES, key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch (e) {
    console.error("Erreur lors de la lecture des revenus:", e);
  }
  return [];
};

const writeStoredIncomes = (incomes: TricountIncome[], userId: string): void => {
  if (typeof window === "undefined") return;
  localStorage.setItem(incomesKey(userId), JSON.stringify(incomes));
  window.dispatchEvent(new Event("tricount_data_updated"));
};

export const saveStoredIncomes = (
  incomes: TricountIncome[],
  userId: string,
): void => {
  if (typeof window === "undefined") return;
  const profile = requireProfile(userId, "aux revenus Tricount");
  try {
    writeStoredIncomes(incomes, profile);
    removeTombstonesForSavedItems(profile, "incomes", incomes);
    void enqueueTricountWrite(profile, () =>
      pushTricountToDatabase(profile),
    );
  } catch (e) {
    console.error("Erreur lors de la sauvegarde des revenus:", e);
  }
};

export const getIncomesForMonth = (
  monthKey: string,
  userId: string,
): TricountIncome[] => {
  const all = getStoredIncomes(userId);
  return all
    .filter((i) => i.month === monthKey)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
};

export const addOrUpdateIncome = (
  income: TricountIncome,
  userId: string,
): void => {
  const profile = requireProfile(userId, "aux revenus Tricount");
  const all = getStoredIncomes(profile);
  const existingIdx = all.findIndex((i) => i.id === income.id);
  if (existingIdx >= 0) {
    all[existingIdx] = income;
  } else {
    all.push(income);
  }
  saveStoredIncomes(all, profile);
};

export const deleteIncome = (id: string, userId: string): Promise<void> => {
  const profile = requireProfile(userId, "aux revenus Tricount");
  try {
    const all = getStoredIncomes(profile);
    writeStoredIncomes(
      all.filter((i) => i.id !== id),
      profile,
    );
  } catch (e) {
    console.error("Erreur lors de la suppression du revenu Tricount:", e);
  }
  addTricountTombstone(profile, "incomes", id);
  return enqueueTricountWrite(profile, async () => {
    try {
      await fetch(
        `${API_BASE}/incomes/${encodeURIComponent(id)}?user_id=${encodeURIComponent(profile)}`,
        { method: "DELETE", credentials: "include" },
      );
    } catch (e) {
      console.warn("Could not delete tricount income on server:", e);
    }
    await pushTricountToDatabase(profile);
  });
};

const isNumericIndexSuffix = (suffix: string): boolean => /^\d+$/.test(suffix);

/**
 * After a CSV row is deleted, index-based bankRowId values would otherwise
 * point to the next transaction. Shift or drop those bindings.
 */
export const rebindBankRowIdsAfterCsvRowDelete = (
  uploadId: string,
  deletedIndex: number,
  deletedReference: string | undefined,
  userId: string,
): void => {
  if (!uploadId || !Number.isFinite(deletedIndex)) return;
  const profile = requireProfile(userId, "aux opérations Tricount");
  const prefix = `${uploadId}:`;
  const deletedRef = (deletedReference || "").trim();

  const patch = <T extends { bankRowId?: string; bankReference?: string }>(
    items: T[],
  ): T[] => {
    let changed = false;
    const next = items.map((item) => {
      let bankRowId = item.bankRowId;
      let nextItem = item;

      if (deletedRef && item.bankReference === deletedRef && bankRowId) {
        changed = true;
        nextItem = { ...nextItem, bankRowId: undefined };
        bankRowId = undefined;
      }

      if (bankRowId && bankRowId.startsWith(prefix)) {
        const suffix = bankRowId.slice(prefix.length);
        if (isNumericIndexSuffix(suffix)) {
          const idx = Number(suffix);
          if (idx === deletedIndex) {
            changed = true;
            return { ...nextItem, bankRowId: undefined };
          }
          if (idx > deletedIndex) {
            changed = true;
            return { ...nextItem, bankRowId: `${prefix}${idx - 1}` };
          }
        } else if (deletedRef && suffix === `ref:${deletedRef}`) {
          changed = true;
          return { ...nextItem, bankRowId: undefined };
        }
      }
      return nextItem;
    });
    return changed ? next : items;
  };

  const originalExpenses = getStoredExpenses(profile);
  const nextExpenses = patch(originalExpenses);
  if (nextExpenses !== originalExpenses) saveStoredExpenses(nextExpenses, profile);

  const originalIncomes = getStoredIncomes(profile);
  const nextIncomes = patch(originalIncomes);
  if (nextIncomes !== originalIncomes) saveStoredIncomes(nextIncomes, profile);
};

export const getStoredConfigs = (
  userId: string,
): Record<string, MonthlyTricountConfig> => {
  if (typeof window === "undefined") return {};
  const key = configsKey(userId);
  try {
    const raw = readScopedRaw(STORAGE_KEY_CONFIGS, key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      return parsed;
    }
  } catch (e) {
    console.error("Erreur lors de la lecture des configurations Tricount:", e);
  }
  return {};
};

export const saveMonthlyConfig = (
  config: MonthlyTricountConfig,
  userId: string,
): void => {
  if (typeof window === "undefined") return;
  const profile = requireProfile(userId, "aux configurations Tricount");
  try {
    const configs = getStoredConfigs(profile);
    configs[config.month] = config;
    localStorage.setItem(configsKey(profile), JSON.stringify(configs));
    window.dispatchEvent(new Event("tricount_data_updated"));
    void enqueueTricountWrite(profile, () =>
      pushTricountToDatabase(profile),
    );
  } catch (e) {
    console.error("Erreur lors de la sauvegarde de la config Tricount:", e);
  }
};

export const getMonthlyConfig = (
  monthKey: string,
  userId: string,
  strategy?: SavingsStrategy,
): MonthlyTricountConfig => {
  const configs = getStoredConfigs(userId);
  const cfg = configs[monthKey];
  // Si la config existante a encore les anciens montants factices (3200 / 2300) et qu'on a la vraie stratégie
  if (cfg && cfg.p1Income === 3200 && cfg.p2Income === 2300 && strategy) {
    return applyStrategyToMonth(monthKey, strategy, userId);
  }
  if (cfg) {
    return cfg;
  }

  if (strategy) {
    return applyStrategyToMonth(monthKey, strategy, userId);
  }

  return {
    month: monthKey,
    p1Income: 0,
    p2Income: 0,
    isStrategyApplied: false,
  };
};

export const applyStrategyToMonth = (
  monthKey: string,
  strategy: SavingsStrategy,
  userId: string,
): MonthlyTricountConfig => {
  const profile = requireProfile(userId, "aux configurations Tricount");
  const household = strategy.household;
  const isSolo = household?.enabled === false;
  const listedMembers = getHouseholdMembersList(household);
  const members = listedMembers.length > 0
    ? listedMembers
    : [
        household?.person1 || { id: "person1", name: "Personne 1" },
        ...(isSolo ? [] : [household?.person2 || { id: "person2", name: "Personne 2" }]),
      ];
  const memberIds = members.map((member) => member.id);
  const p1Id = memberIds.includes("person1") ? "person1" : memberIds[0] || "person1";
  const p2Id =
    memberIds.includes("person2") && memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
      ? "person2"
      : memberIds.find((id) => id !== p1Id) || "person2";
  const memberIncomes: Record<string, number> = {};
  for (const id of memberIds) memberIncomes[id] = 0;

  const monthlyAmount = (income: SavingsStrategy["incomes"][number]) => {
    const amount = Number(income.amount) || 0;
    return income.frequency === "yearly" ? amount / 12 : amount;
  };

  if (isSolo) {
    // En solo, tous les revenus de la stratégie sont perçus par le membre principal.
    memberIncomes[p1Id] = strategy.incomes.reduce(
      (sum, income) => sum + monthlyAmount(income),
      0,
    );
  } else {
    let sharedIncome = 0;
    for (const income of strategy.incomes) {
      const pid = income.personId || "person1";
      if (pid === "shared") {
        sharedIncome += monthlyAmount(income);
      } else if (memberIds.includes(pid)) {
        memberIncomes[pid] += monthlyAmount(income);
      } else {
        sharedIncome += monthlyAmount(income);
      }
    }
    if (sharedIncome > 0) {
      // Revenu commun : réparti à parts égales entre tous les membres,
      // comme dans calculateHouseholdSummary et calculateMonthlyBudgetSummary.
      const shares = allocateCents(
        toCents(Math.round(sharedIncome * 100) / 100),
        memberIds.map(() => 1n),
      );
      memberIds.forEach((id, index) => {
        memberIncomes[id] += fromCents(shares[index]);
      });
    }
  }
  for (const id of memberIds) {
    memberIncomes[id] = Math.round((memberIncomes[id] || 0) * 100) / 100;
  }

  const p1Inc = memberIncomes[p1Id] || 0;
  const p2Inc = isSolo ? 0 : memberIncomes[p2Id] || 0;
  const totalInc = memberIds.reduce((sum, id) => sum + (memberIncomes[id] || 0), 0);
  const targetSavingsRate =
    totalInc > 0
      ? Math.round(
          (strategy.pockets
            .filter((p) => isPlacementPocket(p))
            .reduce((sum, p) => sum + getPocketMonthlyAmount(p, totalInc), 0) /
            totalInc) *
            1000,
        ) / 10
      : 0;

  const newConfig: MonthlyTricountConfig = {
    month: monthKey,
    p1Income: p1Inc,
    p2Income: p2Inc,
    memberIncomes,
    isStrategyApplied: true,
    appliedStrategyDate: new Date().toISOString(),
    targetSavingsRate,
  };

  // Ne ré-écrire que si la config stockée diffère réellement : sans ce
  // garde-fou, un appel effectué pendant le rendu (via getMonthlyConfig)
  // peut boucler lecture → recalcul → écriture → event → re-rendu → relecture.
  const existing = getStoredConfigs(profile)[monthKey];
  const memberIncomesUnchanged =
    memberIds.length <= 2 ||
    JSON.stringify(existing?.memberIncomes || {}) ===
      JSON.stringify(newConfig.memberIncomes || {});
  const unchanged =
    !!existing &&
    existing.p1Income === newConfig.p1Income &&
    existing.p2Income === newConfig.p2Income &&
    existing.isStrategyApplied === newConfig.isStrategyApplied &&
    existing.targetSavingsRate === newConfig.targetSavingsRate &&
    memberIncomesUnchanged;

  if (!unchanged) saveMonthlyConfig(newConfig, profile);
  return newConfig;
};

export const calculateTricountBalance = (
  expenses: TricountExpense[],
  p1Income: number,
  p2Income: number,
  householdConfig?: HouseholdConfig,
  memberIncomes?: Record<string, number>,
): TricountBalanceSummary => {
  const isSolo = householdConfig?.enabled === false;
  const totalSpentCents = sumExpenseCents(expenses);

  if (isSolo) {
    return {
      totalSpent: fromCents(totalSpentCents),
      totalP1Paid: fromCents(totalSpentCents),
      totalP2Paid: 0,
      p1ShouldPay: fromCents(totalSpentCents),
      p2ShouldPay: 0,
      debtor: "none",
      creditor: "none",
      transferAmount: 0,
      sharedExpensesCount: 0,
      p1PersonalSpent: fromCents(totalSpentCents),
      p2PersonalSpent: 0,
    };
  }

  const listedMembers = getHouseholdMembersList(householdConfig);
  const members = listedMembers.length > 0
    ? listedMembers
    : [
        householdConfig?.person1 || { id: "person1", name: "Personne 1" },
        householdConfig?.person2 || { id: "person2", name: "Personne 2" },
      ];
  const memberIds = members.map((member) => member.id);
  const isMulti = memberIds.length > 2;
  const firstId = memberIds[0] || "person1";
  const p1Id = memberIds.includes("person1") ? "person1" : firstId;
  const p2Id =
    memberIds.includes("person2") && memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
      ? "person2"
      : memberIds.find((id) => id !== p1Id) || "person2";

  const emptyBigMap = (): Record<string, bigint> => {
    const map: Record<string, bigint> = {};
    for (const id of memberIds) map[id] = 0n;
    return map;
  };
  const paidCents = emptyBigMap();
  const shouldPayCents = emptyBigMap();
  const personalSpentCents = emptyBigMap();
  const incomeCents = emptyBigMap();

  if (memberIncomes) {
    for (const id of memberIds) {
      incomeCents[id] = safeToCents(memberIncomes[id] ?? 0);
    }
  } else {
    incomeCents[p1Id] = safeToCents(p1Income);
    if (p2Id !== p1Id) incomeCents[p2Id] = safeToCents(p2Income);
  }
  const totalIncomeCents = memberIds.reduce(
    (sum, id) => sum + (incomeCents[id] || 0n),
    0n,
  );

  let sharedExpensesCount = 0;

  for (const exp of expenses) {
    const amt = safeToCents(exp.amount);
    const payerId = memberIds.includes(exp.payerPersonId)
      ? exp.payerPersonId
      : exp.payerPersonId === "person1"
        ? p1Id
        : memberIds.includes("person2")
          ? "person2"
          : firstId;
    paidCents[payerId] += amt;

    const target = getSplitTarget(exp.splitMethod, members);
    if (target) {
      shouldPayCents[target] += amt;
      personalSpentCents[target] += amt;
      continue;
    }

    const fixedAmounts = exp.splitAmounts;
    if (
      isFixedSplitMethod(exp.splitMethod) ||
      (fixedAmounts && Object.keys(fixedAmounts).length > 0)
    ) {
      let fixedTotal = 0n;
      const shares: Record<string, bigint> = {};
      for (const id of memberIds) {
        const share = safeToCents(fixedAmounts?.[id] ?? 0);
        shares[id] = share;
        fixedTotal += share;
      }
      if (fixedTotal > 0n) {
        sharedExpensesCount++;
        for (const id of memberIds) shouldPayCents[id] += shares[id];
        continue;
      }
      // Montants fixes absents : repli sur une part égale.
      sharedExpensesCount++;
      const equalShares = allocateCents(amt, memberIds.map(() => 1n));
      memberIds.forEach((id, index) => {
        shouldPayCents[id] += equalShares[index];
      });
      continue;
    }

    if (exp.splitMethod === "proportional") {
      sharedExpensesCount++;
      if (totalIncomeCents <= 0n) {
        if (memberIds.length === 2) {
          shouldPayCents[memberIds[1]] += amt;
        } else {
          const equalShares = allocateCents(amt, memberIds.map(() => 1n));
          memberIds.forEach((id, index) => {
            shouldPayCents[id] += equalShares[index];
          });
        }
      } else {
        const shares = allocateCents(
          amt,
          memberIds.map((id) => incomeCents[id] || 0n),
        );
        memberIds.forEach((id, index) => {
          shouldPayCents[id] += shares[index];
        });
      }
    } else {
      // "50_50" par défaut pour les dépenses partagées.
      sharedExpensesCount++;
      const shares = allocateCents(amt, memberIds.map(() => 1n));
      memberIds.forEach((id, index) => {
        shouldPayCents[id] += shares[index];
      });
    }
  }

  const netCents = emptyBigMap();
  for (const id of memberIds) {
    netCents[id] = paidCents[id] - shouldPayCents[id];
  }

  // Règlements optimisés : les débiteurs paient les créanciers.
  const debtors = memberIds
    .filter((id) => netCents[id] < 0n)
    .map((id) => ({ id, amount: -netCents[id] }))
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  const creditors = memberIds
    .filter((id) => netCents[id] > 0n)
    .map((id) => ({ id, amount: netCents[id] }))
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  const settlements: Array<{ from: string; to: string; amountCents: bigint }> = [];
  let debtorIndex = 0;
  let creditorIndex = 0;
  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amount = debtor.amount < creditor.amount ? debtor.amount : creditor.amount;
    if (amount > 0n) {
      settlements.push({ from: debtor.id, to: creditor.id, amountCents: amount });
    }
    debtor.amount -= amount;
    creditor.amount -= amount;
    if (debtor.amount === 0n) debtorIndex++;
    if (creditor.amount === 0n) creditorIndex++;
  }

  const p1NetCents = netCents[p1Id] || 0n;
  let debtor = "none";
  let creditor = "none";
  let transferAmountCents = 0n;
  if (isMulti) {
    if (settlements.length > 0) {
      debtor = settlements[0].from;
      creditor = settlements[0].to;
      transferAmountCents = settlements[0].amountCents;
    }
  } else if (p1NetCents !== 0n) {
    if (p1NetCents > 0n) {
      debtor = p2Id;
      creditor = p1Id;
      transferAmountCents = p1NetCents;
    } else {
      debtor = p1Id;
      creditor = p2Id;
      transferAmountCents = -p1NetCents;
    }
  }

  const result: TricountBalanceSummary = {
    totalSpent: fromCents(totalSpentCents),
    totalP1Paid: fromCents(paidCents[p1Id] || 0n),
    totalP2Paid: fromCents(paidCents[p2Id] || 0n),
    p1ShouldPay: fromCents(shouldPayCents[p1Id] || 0n),
    p2ShouldPay: fromCents(shouldPayCents[p2Id] || 0n),
    debtor,
    creditor,
    transferAmount: fromCents(transferAmountCents),
    sharedExpensesCount,
    p1PersonalSpent: fromCents(personalSpentCents[p1Id] || 0n),
    p2PersonalSpent: fromCents(personalSpentCents[p2Id] || 0n),
  };
  if (isMulti) {
    result.members = memberIds.map((id) => ({
      personId: id,
      name: members.find((member) => member.id === id)?.name || id,
      paid: fromCents(paidCents[id] || 0n),
      shouldPay: fromCents(shouldPayCents[id] || 0n),
      balance: fromCents(netCents[id] || 0n),
      personalSpent: fromCents(personalSpentCents[id] || 0n),
    }));
    result.settlements = settlements.map((settlement) => ({
      from: settlement.from,
      to: settlement.to,
      amount: fromCents(settlement.amountCents),
    }));
  }
  return result;
};

export const calculateMonthlyBudgetSummary = (
  monthKey: string,
  strategy: SavingsStrategy,
  userId: string,
): MonthlyBudgetSummary => {
  const profile = requireProfile(userId, "au budget Tricount");
  const expenses = getExpensesForMonth(monthKey, profile);
  const config = getMonthlyConfig(monthKey, profile, strategy);
  const monthlyIncomes = getIncomesForMonth(monthKey, profile);

  const household = strategy.household;
  const isSolo = household?.enabled === false;
  const listedMembers = getHouseholdMembersList(household);
  const members = listedMembers.length > 0
    ? listedMembers
    : [
        household?.person1 || { id: "person1", name: "Personne 1" },
        ...(isSolo ? [] : [household?.person2 || { id: "person2", name: "Personne 2" }]),
      ];
  const memberIds = members.map((member) => member.id);
  const firstId = memberIds[0] || "person1";
  const p1Id = memberIds.includes("person1") ? "person1" : firstId;
  const p2Id =
    memberIds.includes("person2") && memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
      ? "person2"
      : memberIds.find((id) => id !== p1Id) || "person2";

  const emptyBigMap = (): Record<string, bigint> => {
    const map: Record<string, bigint> = {};
    for (const id of memberIds) map[id] = 0n;
    return map;
  };
  const resolvePayerId = (payer?: string): string => {
    if (isSolo) return firstId;
    if (payer && memberIds.includes(payer)) return payer;
    if (payer === "person1") return p1Id;
    if (payer === "person2" && memberIds.includes("person2")) return "person2";
    return firstId;
  };

  const incomeCents = emptyBigMap();
  if (monthlyIncomes.length > 0) {
    if (isSolo) {
      incomeCents[firstId] = monthlyIncomes.reduce(
        (sum, income) => sum + safeToCents(income.amount),
        0n,
      );
    } else {
      let sharedCents = 0n;
      for (const income of monthlyIncomes) {
        const pid = income.beneficiaryPersonId || "person1";
        const amount = safeToCents(income.amount);
        if (pid === "shared") sharedCents += amount;
        else if (memberIds.includes(pid)) incomeCents[pid] += amount;
        else sharedCents += amount;
      }
      if (sharedCents > 0n) {
        const shares = allocateCents(sharedCents, memberIds.map(() => 1n));
        memberIds.forEach((id, index) => {
          incomeCents[id] += shares[index];
        });
      }
    }
  }

  const totalIncomeCents = memberIds.reduce(
    (sum, id) => sum + (incomeCents[id] || 0n),
    0n,
  );
  const p1IncomeCents = incomeCents[p1Id] || 0n;
  const p2IncomeCents = isSolo ? 0n : incomeCents[p2Id] || 0n;
  const p1Income = fromCents(p1IncomeCents);
  const p2Income = fromCents(p2IncomeCents);
  const memberIncomes: Record<string, number> = {};
  for (const id of memberIds) memberIncomes[id] = fromCents(incomeCents[id] || 0n);

  // Référence de revenus pour les cibles théoriques de la stratégie (plannedAmount)
  const plannedStrategyIncome = getTotalMonthlyIncome(strategy.incomes || []);
  const plannedStrategyIncomeCents = safeToCents(plannedStrategyIncome);
  const referenceIncomeCents =
    plannedStrategyIncomeCents > 0n
      ? plannedStrategyIncomeCents
      : totalIncomeCents > 0n
        ? totalIncomeCents
        : 100n;

  const balance = calculateTricountBalance(
    expenses,
    p1Income,
    p2Income,
    strategy.household,
    memberIncomes,
  );

  // 1. Séparer les dépenses réelles de vie des placements/épargne.
  const budgetExpenses = expenses.filter((e) => !isSettlementExpense(e));
  const budgetPaidCents = emptyBigMap();
  for (const expense of budgetExpenses) {
    const payerId = resolvePayerId(expense.payerPersonId);
    budgetPaidCents[payerId] += safeToCents(expense.amount);
  }
  const p1BudgetPaid = fromCents(budgetPaidCents[p1Id] || 0n);
  const p2BudgetPaid = isSolo ? 0 : fromCents(budgetPaidCents[p2Id] || 0n);

  const livingExpensesList = budgetExpenses.filter((e) => {
    const pocket = strategy.pockets.find((p) => p.id === e.pocketId);
    if (pocket && isPlacementPocket(pocket)) return false;
    if (e.nature === "placement") return false;
    if (e.nature === "expense") return true;
    return !isPlacementPocket(pocket);
  });

  const placementExpensesList = budgetExpenses.filter((e) => {
    const pocket = strategy.pockets.find((p) => p.id === e.pocketId);
    if (pocket && isPlacementPocket(pocket)) return true;
    if (e.nature === "placement") return true;
    if (e.nature === "expense") return false;
    return isPlacementPocket(pocket);
  });

  const totalLivingExpensesCents = sumExpenseCents(livingExpensesList);
  const totalPlacementsCents = sumExpenseCents(placementExpensesList);

  // 2. Capacité d'épargne réelle dégagée (Revenus réels - Dépenses réelles de vie)
  const realSavingsAmountCents = totalIncomeCents - totalLivingExpensesCents;
  const realSavingsAmount = fromCents(realSavingsAmountCents);
  const realSavingsRate =
    totalIncomeCents > 0n
      ? Number(roundDivide(realSavingsAmountCents * 1000n, totalIncomeCents)) / 10
      : 0;

  // 3. Reste non encore placé (Cash libre sur le compte courant)
  const unplacedSavingsCents = realSavingsAmountCents - totalPlacementsCents;
  const unplacedSavings = fromCents(unplacedSavingsCents);

  // 4. Poches de dépenses de vie
  const expensePockets = strategy.pockets.filter((p) => !isPlacementPocket(p));
  const expenseComparisons: MonthlyPocketComparison[] = expensePockets.map(
    (pocket) => {
      const plannedCents = plannedPocketCents(pocket, referenceIncomeCents);
      const spentInPocketCents = sumExpenseCents(
        livingExpensesList.filter((e) => e.pocketId === pocket.id),
      );
      const diffCents = plannedCents - spentInPocketCents;
      const status: "under_budget" | "over_budget" | "exact" =
        (diffCents < 0n ? -diffCents : diffCents) < 50n
          ? "exact"
          : diffCents > 0n
            ? "under_budget"
            : "over_budget";
      return {
        pocketId: pocket.id,
        pocketName: pocket.name,
        category: pocket.category,
        pocketType: "expense",
        color: pocket.color,
        ownership: pocket.ownership,
        plannedAmount: fromCents(plannedCents),
        realSpent: fromCents(spentInPocketCents),
        difference: fromCents(diffCents),
        status,
      };
    },
  );

  const unclassifiedLivingSpentCents = sumExpenseCents(
    livingExpensesList.filter(
      (e) =>
        !e.pocketId ||
        e.pocketId === "unallocated" ||
        !strategy.pockets.some((p) => p.id === e.pocketId),
    ),
  );
  if (unclassifiedLivingSpentCents > 0n) {
    expenseComparisons.push({
      pocketId: "unallocated",
      pocketName: "Autres dépenses / Non classé",
      category: "other",
      pocketType: "expense",
      color: "#94a3b8",
      plannedAmount: 0,
      realSpent: fromCents(unclassifiedLivingSpentCents),
      difference: fromCents(-unclassifiedLivingSpentCents),
      status: "over_budget",
    });
  }

  // 5. Poches de placement / épargne (charges fixes déduites d'abord)
  const placementPockets = strategy.pockets.filter((p) => isPlacementPocket(p));
  const plannedHousehold = calculateHouseholdSummary(strategy);

  const plannedIncomeCents = emptyBigMap();
  for (const id of memberIds) {
    const plannedMember = plannedHousehold.byId[id];
    plannedIncomeCents[id] = safeToCents(
      plannedMember?.monthlyIncome ??
        (id === p1Id
          ? plannedHousehold.p1.monthlyIncome
          : id === p2Id
            ? plannedHousehold.p2.monthlyIncome
            : 0) ?? 0,
    );
  }
  const plannedSumCents = memberIds.reduce(
    (sum, id) => sum + (plannedIncomeCents[id] || 0n),
    0n,
  );
  const fallbackWeights = memberIds.map((id) =>
    plannedSumCents > 0n
      ? plannedIncomeCents[id] || 0n
      : 1n,
  );
  const defaultWeights = memberIds.map((id) =>
    totalIncomeCents > 0n ? incomeCents[id] || 0n : fallbackWeights[memberIds.indexOf(id)],
  );

  const livingDueCents = emptyBigMap();
  for (const exp of livingExpensesList) {
    const amtCents = safeToCents(exp.amount);
    if (isSolo) {
      livingDueCents[firstId] += amtCents;
      continue;
    }
    const target = getSplitTarget(exp.splitMethod, members);
    if (target) {
      livingDueCents[target] += amtCents;
      continue;
    }
    if (
      isFixedSplitMethod(exp.splitMethod) ||
      (exp.splitAmounts && Object.keys(exp.splitAmounts).length > 0)
    ) {
      let fixedTotal = 0n;
      const shares: Record<string, bigint> = {};
      for (const id of memberIds) {
        const share = safeToCents(exp.splitAmounts?.[id] ?? 0);
        shares[id] = share;
        fixedTotal += share;
      }
      if (fixedTotal > 0n) {
        for (const id of memberIds) livingDueCents[id] += shares[id];
      } else {
        const equalShares = allocateCents(amtCents, memberIds.map(() => 1n));
        memberIds.forEach((id, index) => {
          livingDueCents[id] += equalShares[index];
        });
      }
      continue;
    }
    if (exp.splitMethod === "proportional") {
      if (memberIds.length === 2) {
        const numerator = totalIncomeCents > 0n ? p1IncomeCents : fallbackWeights[0];
        const denominator = totalIncomeCents > 0n ? totalIncomeCents : fallbackWeights[0] + fallbackWeights[1];
        const [p1Share, p2Share] = splitByRatio(amtCents, numerator, denominator);
        livingDueCents[p1Id] += p1Share;
        livingDueCents[p2Id] += p2Share;
      } else {
        const shares = allocateCents(amtCents, defaultWeights);
        memberIds.forEach((id, index) => {
          livingDueCents[id] += shares[index];
        });
      }
    } else {
      const shares = allocateCents(amtCents, memberIds.map(() => 1n));
      memberIds.forEach((id, index) => {
        livingDueCents[id] += shares[index];
      });
    }
  }

  const savingsAmountCents = emptyBigMap();
  const realNetCents = emptyBigMap();
  for (const id of memberIds) {
    savingsAmountCents[id] = (incomeCents[id] || 0n) - (livingDueCents[id] || 0n);
    realNetCents[id] = savingsAmountCents[id] > 0n ? savingsAmountCents[id] : 0n;
  }
  const p1SavingsAmountCents = savingsAmountCents[p1Id] || 0n;
  const p2SavingsAmountCents = isSolo ? 0n : savingsAmountCents[p2Id] || 0n;
  const p1RealNetCents = realNetCents[p1Id] || 0n;
  const p2RealNetCents = isSolo ? 0n : realNetCents[p2Id] || 0n;
  const totalRealNetCents = memberIds.reduce(
    (sum, id) => sum + (realNetCents[id] || 0n),
    0n,
  );

  const totalAllocatedByMember = emptyBigMap();
  const totalPlacedByMember = emptyBigMap();
  const totalRemainingByMember = emptyBigMap();

  const placementComparisons: MonthlyPocketComparison[] = placementPockets.map(
    (pocket) => {
      const planBreakdown = plannedHousehold.pocketBreakdowns[pocket.id];
      const plannedByMember = emptyBigMap();
      if (isSolo) {
        plannedByMember[firstId] = safeToCents(planBreakdown?.monthlyAmount ?? 0);
      } else {
        for (const id of memberIds) {
          const fromMap = planBreakdown?.paidByMember?.[id];
          const fallback =
            id === p1Id
              ? planBreakdown?.paidByP1
              : id === p2Id
                ? planBreakdown?.paidByP2
                : 0;
          plannedByMember[id] = safeToCents(fromMap ?? fallback ?? 0);
        }
      }
      const plannedAmountCents = memberIds.reduce(
        (sum, id) => sum + (plannedByMember[id] || 0n),
        0n,
      );

      const allocatedByMember = emptyBigMap();
      let splitRuleLabel = "50/50";

      if (isSolo) {
        splitRuleLabel = "Solo";
        if (pocket.allocationType === "percent") {
          const pct = Number(pocket.allocationValue) || 0;
          allocatedByMember[firstId] = percentOfCents(p1RealNetCents, pct);
        } else {
          allocatedByMember[firstId] = minCents(
            p1RealNetCents,
            plannedByMember[firstId] || 0n,
          );
        }
      } else if (pocket.allocationType === "percent") {
        const pct = Number(pocket.allocationValue) || 0;
        splitRuleLabel = `${pct}% net`;
        if (
          pocket.ownership &&
          pocket.ownership !== "shared" &&
          pocket.ownership !== "dossier" &&
          memberIds.includes(pocket.ownership)
        ) {
          allocatedByMember[pocket.ownership] = percentOfCents(
            realNetCents[pocket.ownership] || 0n,
            pct,
          );
        } else {
          for (const id of memberIds) {
            allocatedByMember[id] = percentOfCents(realNetCents[id] || 0n, pct);
          }
        }
      } else if (
        pocket.ownership &&
        pocket.ownership !== "shared" &&
        pocket.ownership !== "dossier" &&
        memberIds.includes(pocket.ownership)
      ) {
        const owner = members.find((member) => member.id === pocket.ownership);
        splitRuleLabel = owner?.name || "Personne";
        allocatedByMember[pocket.ownership] = minCents(
          realNetCents[pocket.ownership] || 0n,
          plannedByMember[pocket.ownership] || 0n,
        );
      } else if (pocket.ownership === "dossier") {
        splitRuleLabel =
          pocket.splitMethod === "50_50"
            ? "50/50"
            : pocket.splitMethod === "proportional"
              ? "Prorata"
              : "Dossier";
        for (const id of memberIds) {
          allocatedByMember[id] = minCents(
            realNetCents[id] || 0n,
            plannedByMember[id] || 0n,
          );
        }
      } else {
        // shared
        const method = pocket.splitMethod || "50_50";
        if (method === "50_50") {
          splitRuleLabel = "50/50";
          const caps = allocateCents(plannedAmountCents, memberIds.map(() => 1n));
          memberIds.forEach((id, index) => {
            allocatedByMember[id] = minCents(realNetCents[id] || 0n, caps[index]);
          });
        } else if (isFixedSplitMethod(method)) {
          splitRuleLabel = "Montants fixes";
          for (const id of memberIds) {
            allocatedByMember[id] = minCents(
              realNetCents[id] || 0n,
              plannedByMember[id] || 0n,
            );
          }
        } else if (getSplitTarget(method, members)) {
          const target = getSplitTarget(method, members) as string;
          const targetMember = members.find((member) => member.id === target);
          splitRuleLabel = `100 % ${targetMember?.name || target}`;
          allocatedByMember[target] = minCents(
            realNetCents[target] || 0n,
            plannedAmountCents,
          );
        } else {
          splitRuleLabel = "Prorata";
          if (memberIds.length === 2) {
            const numerator =
              totalRealNetCents > 0n
                ? p1RealNetCents
                : totalIncomeCents > 0n
                  ? p1IncomeCents
                  : fallbackWeights[0];
            const denominator =
              totalRealNetCents > 0n
                ? totalRealNetCents
                : totalIncomeCents > 0n
                  ? totalIncomeCents
                  : fallbackWeights[0] + fallbackWeights[1];
            const [p1Cap, p2Cap] = splitByRatio(
              plannedAmountCents,
              numerator,
              denominator,
            );
            allocatedByMember[p1Id] = minCents(p1RealNetCents, p1Cap);
            allocatedByMember[p2Id] = minCents(p2RealNetCents, p2Cap);
          } else {
            const weights =
              totalRealNetCents > 0n
                ? memberIds.map((id) => realNetCents[id] || 0n)
                : defaultWeights;
            const caps = allocateCents(plannedAmountCents, weights);
            memberIds.forEach((id, index) => {
              allocatedByMember[id] = minCents(realNetCents[id] || 0n, caps[index]);
            });
          }
        }
      }

      const placedByMember = emptyBigMap();
      for (const expense of placementExpensesList) {
        if (expense.pocketId !== pocket.id) continue;
        const payerId = resolvePayerId(expense.payerPersonId);
        placedByMember[payerId] += safeToCents(expense.amount);
      }
      const allocatedFromRealCents = memberIds.reduce(
        (sum, id) => sum + (allocatedByMember[id] || 0n),
        0n,
      );
      const placedInPocketCents = memberIds.reduce(
        (sum, id) => sum + (placedByMember[id] || 0n),
        0n,
      );
      const remainingByMember = emptyBigMap();
      for (const id of memberIds) {
        const allocated = allocatedByMember[id] || 0n;
        const placed = placedByMember[id] || 0n;
        remainingByMember[id] = allocated > placed ? allocated - placed : 0n;
        totalAllocatedByMember[id] += allocated;
        totalPlacedByMember[id] += placed;
        totalRemainingByMember[id] += remainingByMember[id];
      }
      const remainingToPlaceCents = memberIds.reduce(
        (sum, id) => sum + (remainingByMember[id] || 0n),
        0n,
      );
      const diffCents = allocatedFromRealCents - placedInPocketCents;
      const status: "under_budget" | "over_budget" | "exact" =
        (diffCents < 0n ? -diffCents : diffCents) < 50n
          ? "exact"
          : diffCents > 0n
            ? "under_budget"
            : "over_budget";

      const memberMap = (map: Record<string, bigint>) => {
        const result: Record<string, number> = {};
        for (const id of memberIds) result[id] = fromCents(map[id] || 0n);
        return result;
      };

      return {
        pocketId: pocket.id,
        pocketName: pocket.name,
        category: pocket.category,
        pocketType: "placement",
        color: pocket.color,
        ownership: pocket.ownership,
        plannedAmount: fromCents(plannedAmountCents),
        allocatedFromReal: fromCents(allocatedFromRealCents),
        realSpent: fromCents(placedInPocketCents),
        difference: fromCents(diffCents),
        remainingToPlace: fromCents(remainingToPlaceCents),
        status,
        p1Planned: fromCents(plannedByMember[p1Id] || 0n),
        p2Planned: isSolo ? 0 : fromCents(plannedByMember[p2Id] || 0n),
        p1Allocated: fromCents(allocatedByMember[p1Id] || 0n),
        p2Allocated: isSolo ? 0 : fromCents(allocatedByMember[p2Id] || 0n),
        p1Placed: fromCents(placedByMember[p1Id] || 0n),
        p2Placed: isSolo ? 0 : fromCents(placedByMember[p2Id] || 0n),
        p1Remaining: fromCents(remainingByMember[p1Id] || 0n),
        p2Remaining: isSolo ? 0 : fromCents(remainingByMember[p2Id] || 0n),
        splitRuleLabel,
        memberPlanned: memberMap(plannedByMember),
        memberAllocated: memberMap(allocatedByMember),
        memberPlaced: memberMap(placedByMember),
        memberRemaining: memberMap(remainingByMember),
      };
    },
  );

  const isUnclassifiedPlacement = (e: TricountExpense) =>
    !e.pocketId ||
    e.pocketId === "unallocated" ||
    !strategy.pockets.some((p) => p.id === e.pocketId);
  const unclassifiedPlacedCents = sumExpenseCents(
    placementExpensesList.filter(isUnclassifiedPlacement),
  );
  if (unclassifiedPlacedCents > 0n) {
    const unclassByMember = emptyBigMap();
    for (const expense of placementExpensesList) {
      if (!isUnclassifiedPlacement(expense)) continue;
      const payerId = resolvePayerId(expense.payerPersonId);
      unclassByMember[payerId] += safeToCents(expense.amount);
    }
    for (const id of memberIds) {
      totalPlacedByMember[id] += unclassByMember[id] || 0n;
    }
    const memberMap = (map: Record<string, bigint>) => {
      const result: Record<string, number> = {};
      for (const id of memberIds) result[id] = fromCents(map[id] || 0n);
      return result;
    };
    placementComparisons.push({
      pocketId: "unallocated_placement",
      pocketName: "Placements non classés",
      category: "other",
      pocketType: "placement",
      color: "#94a3b8",
      plannedAmount: 0,
      allocatedFromReal: 0,
      realSpent: fromCents(unclassifiedPlacedCents),
      difference: fromCents(-unclassifiedPlacedCents),
      remainingToPlace: 0,
      status: "over_budget",
      p1Planned: 0,
      p2Planned: 0,
      p1Allocated: 0,
      p2Allocated: 0,
      p1Placed: fromCents(unclassByMember[p1Id] || 0n),
      p2Placed: isSolo ? 0 : fromCents(unclassByMember[p2Id] || 0n),
      p1Remaining: 0,
      p2Remaining: 0,
      splitRuleLabel: "Non classé",
      memberPlanned: memberMap(emptyBigMap()),
      memberAllocated: memberMap(emptyBigMap()),
      memberPlaced: memberMap(unclassByMember),
      memberRemaining: memberMap(emptyBigMap()),
    });
  }

  const p1TotalAllocatedCents = totalAllocatedByMember[p1Id] || 0n;
  const p2TotalAllocatedCents = isSolo ? 0n : totalAllocatedByMember[p2Id] || 0n;
  const p1TotalPlacedCents = totalPlacedByMember[p1Id] || 0n;
  const p2TotalPlacedCents = isSolo ? 0n : totalPlacedByMember[p2Id] || 0n;
  const p1TotalRemainingCents = totalRemainingByMember[p1Id] || 0n;
  const p2TotalRemainingCents = isSolo ? 0n : totalRemainingByMember[p2Id] || 0n;

  const unplacedByMember = emptyBigMap();
  for (const id of memberIds) {
    unplacedByMember[id] =
      (savingsAmountCents[id] || 0n) - (totalPlacedByMember[id] || 0n);
  }
  const p1UnplacedSavingsCents = unplacedByMember[p1Id] || 0n;
  const p2UnplacedSavingsCents = isSolo ? 0n : unplacedByMember[p2Id] || 0n;

  const pocketComparisons = [...expenseComparisons, ...placementComparisons];
  const memberNumberMap = (map: Record<string, bigint>) => {
    const result: Record<string, number> = {};
    for (const id of memberIds) result[id] = fromCents(map[id] || 0n);
    return result;
  };

  return {
    month: monthKey,
    totalIncome: fromCents(totalIncomeCents),
    p1Income: fromCents(p1IncomeCents),
    p2Income: fromCents(p2IncomeCents),
    totalExpenses: fromCents(totalLivingExpensesCents),
    realSavingsAmount,
    realSavingsRate,
    p1SavingsAmount: fromCents(p1SavingsAmountCents),
    p2SavingsAmount: fromCents(p2SavingsAmountCents),
    p1BudgetPaid,
    p2BudgetPaid,
    p1LivingDue: fromCents(livingDueCents[p1Id] || 0n),
    p2LivingDue: isSolo ? 0 : fromCents(livingDueCents[p2Id] || 0n),
    totalPlacements: fromCents(totalPlacementsCents),
    unplacedSavings,
    p1UnplacedSavings: fromCents(p1UnplacedSavingsCents),
    p2UnplacedSavings: fromCents(p2UnplacedSavingsCents),
    targetSavingsRate: config.targetSavingsRate,
    balance,
    pocketComparisons,
    expenseComparisons,
    placementComparisons,
    incomesCount: monthlyIncomes.length,
    p1TotalAllocated: fromCents(p1TotalAllocatedCents),
    p2TotalAllocated: fromCents(p2TotalAllocatedCents),
    p1TotalPlaced: fromCents(p1TotalPlacedCents),
    p2TotalPlaced: fromCents(p2TotalPlacedCents),
    p1TotalRemaining: fromCents(p1TotalRemainingCents),
    p2TotalRemaining: fromCents(p2TotalRemainingCents),
    memberIncomes,
    memberLivingDue: memberNumberMap(livingDueCents),
    memberSavingsAmount: memberNumberMap(savingsAmountCents),
    memberBudgetPaid: memberNumberMap(budgetPaidCents),
    memberUnplacedSavings: memberNumberMap(unplacedByMember),
    memberTotalAllocated: memberNumberMap(totalAllocatedByMember),
    memberTotalPlaced: memberNumberMap(totalPlacedByMember),
    memberTotalRemaining: memberNumberMap(totalRemainingByMember),
  };
};

export const getAvailableMonths = (userId: string): string[] => {
  const profile = requireProfile(userId, "aux mois Tricount");
  const current = getCurrentMonthKey();
  const set = new Set<string>();

  // Le mois en cours est toujours inclus
  set.add(current);

  const allExpenses = getStoredExpenses(profile);
  for (const exp of allExpenses) {
    if (exp.month) set.add(exp.month);
  }

  const allIncomes = getStoredIncomes(profile);
  for (const inc of allIncomes) {
    if (inc.month) set.add(inc.month);
  }

  // Règle : un mois sans aucune transaction (ni dépense ni revenu) n'apparaît pas,
  // sauf s'il s'agit du mois courant actif.
  const activeMonths = Array.from(set).filter((m) => {
    if (m === current) return true;
    const hasExpenses = allExpenses.some((e) => e.month === m);
    const hasIncomes = allIncomes.some((i) => i.month === m);
    return hasExpenses || hasIncomes;
  });

  return activeMonths.sort((a, b) => b.localeCompare(a));
};
