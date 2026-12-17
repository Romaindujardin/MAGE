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

const expensesKey = (userId: string) =>
  `${STORAGE_KEY_EXPENSES}_${requireProfile(userId, "aux dépenses Tricount")}`;
const incomesKey = (userId: string) =>
  `${STORAGE_KEY_INCOMES}_${requireProfile(userId, "aux revenus Tricount")}`;
const configsKey = (userId: string) =>
  `${STORAGE_KEY_CONFIGS}_${requireProfile(userId, "aux configurations Tricount")}`;
const tombstonesKey = (userId: string) =>
  `${STORAGE_KEY_TOMBSTONES}_${requireProfile(userId, "aux suppressions Tricount")}`;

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
    };
  } catch (e) {
    console.warn("Could not fetch tricount data from server:", e);
    return null;
  }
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
    const res = await fetch(`${API_BASE}/sync`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expenses,
        incomes,
        configs,
        userId: profile,
        deletedExpenseIds,
        deletedIncomeIds,
      }),
    });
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
    const localExpenses = getStoredExpenses(profile);
    const localIncomes = getStoredIncomes(profile);
    const localConfigs = getStoredConfigs(profile);

    if (!serverData) {
      if (localExpenses.length > 0 || localIncomes.length > 0) {
        await enqueueTricountWrite(profile, () =>
          pushTricountToDatabase(profile),
        );
      }
      return;
    }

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
  const isSolo = strategy.household?.enabled === false;
  const p1Inc = strategy.incomes
    .filter(
      (i) =>
        isSolo ||
        (i.personId || "person1") === "person1" ||
        i.personId === "shared",
    )
    .reduce(
      (sum, i) => sum + (i.frequency === "yearly" ? i.amount / 12 : i.amount),
      0,
    );
  const p2Inc = isSolo
    ? 0
    : strategy.incomes
        .filter((i) => i.personId === "person2")
        .reduce(
          (sum, i) =>
            sum + (i.frequency === "yearly" ? i.amount / 12 : i.amount),
          0,
        );

  const totalInc = p1Inc + p2Inc;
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
    p1Income: Math.round(p1Inc * 100) / 100,
    p2Income: Math.round(p2Inc * 100) / 100,
    isStrategyApplied: true,
    appliedStrategyDate: new Date().toISOString(),
    targetSavingsRate,
  };

  // Ne ré-écrire que si la config stockée diffère réellement : sans ce
  // garde-fou, un appel effectué pendant le rendu (via getMonthlyConfig)
  // peut boucler lecture → recalcul → écriture → event → re-rendu → relecture.
  const existing = getStoredConfigs(profile)[monthKey];
  const unchanged =
    !!existing &&
    existing.p1Income === newConfig.p1Income &&
    existing.p2Income === newConfig.p2Income &&
    existing.isStrategyApplied === newConfig.isStrategyApplied &&
    existing.targetSavingsRate === newConfig.targetSavingsRate;

  if (!unchanged) saveMonthlyConfig(newConfig, profile);
  return newConfig;
};

export const calculateTricountBalance = (
  expenses: TricountExpense[],
  p1Income: number,
  p2Income: number,
  householdConfig?: HouseholdConfig,
): TricountBalanceSummary => {
  const isSolo = householdConfig?.enabled === false;

  let totalSpentCents = 0n;
  let totalP1PaidCents = 0n;
  let totalP2PaidCents = 0n;
  let p1ShouldPayCents = 0n;
  let p2ShouldPayCents = 0n;
  let p1PersonalSpentCents = 0n;
  let p2PersonalSpentCents = 0n;
  let sharedExpensesCount = 0;

  if (isSolo) {
    totalSpentCents = sumExpenseCents(expenses);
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

  const p1IncomeCents = safeToCents(p1Income);
  const p2IncomeCents = safeToCents(p2Income);
  const totalIncomeCents =
    p1IncomeCents + p2IncomeCents > 0n
      ? p1IncomeCents + p2IncomeCents
      : 1n;

  for (const exp of expenses) {
    const amt = safeToCents(exp.amount);
    totalSpentCents += amt;

    if (exp.payerPersonId === "person1") {
      totalP1PaidCents += amt;
    } else {
      totalP2PaidCents += amt;
    }

    if (exp.splitMethod === "100_person1") {
      p1ShouldPayCents += amt;
      p1PersonalSpentCents += amt;
    } else if (exp.splitMethod === "100_person2") {
      p2ShouldPayCents += amt;
      p2PersonalSpentCents += amt;
    } else if (exp.splitMethod === "proportional") {
      sharedExpensesCount++;
      const [p1Share, p2Share] = splitByRatio(
        amt,
        p1IncomeCents,
        totalIncomeCents,
      );
      p1ShouldPayCents += p1Share;
      p2ShouldPayCents += p2Share;
    } else {
      // "50_50" par défaut pour les dépenses partagées
      sharedExpensesCount++;
      const p1Share = roundDivide(amt, 2n);
      p1ShouldPayCents += p1Share;
      p2ShouldPayCents += amt - p1Share;
    }
  }

  // Équilibrage : Person 1 net = total payé - part due
  const p1NetCents = totalP1PaidCents - p1ShouldPayCents;

  let debtor: "person1" | "person2" | "none" = "none";
  let creditor: "person1" | "person2" | "none" = "none";
  let transferAmountCents = 0n;

  if (p1NetCents !== 0n) {
    if (p1NetCents > 0n) {
      // P1 a trop payé, P2 lui doit
      debtor = "person2";
      creditor = "person1";
      transferAmountCents = p1NetCents;
    } else {
      // P2 a trop payé, P1 lui doit
      debtor = "person1";
      creditor = "person2";
      transferAmountCents = -p1NetCents;
    }
  }

  return {
    totalSpent: fromCents(totalSpentCents),
    totalP1Paid: fromCents(totalP1PaidCents),
    totalP2Paid: fromCents(totalP2PaidCents),
    p1ShouldPay: fromCents(p1ShouldPayCents),
    p2ShouldPay: fromCents(p2ShouldPayCents),
    debtor,
    creditor,
    transferAmount: fromCents(transferAmountCents),
    sharedExpensesCount,
    p1PersonalSpent: fromCents(p1PersonalSpentCents),
    p2PersonalSpent: fromCents(p2PersonalSpentCents),
  };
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

  const isSolo = strategy.household?.enabled === false;
  let p1IncomeCents = 0n;
  let p2IncomeCents = 0n;

  if (monthlyIncomes.length > 0) {
    if (isSolo) {
      p1IncomeCents = monthlyIncomes.reduce(
        (sum, income) => sum + safeToCents(income.amount),
        0n,
      );
    } else {
      const p1DirectCents = monthlyIncomes
        .filter((i) => (i.beneficiaryPersonId || "person1") === "person1")
        .reduce((sum, i) => sum + safeToCents(i.amount), 0n);
      const p2DirectCents = monthlyIncomes
        .filter((i) => i.beneficiaryPersonId === "person2")
        .reduce((sum, i) => sum + safeToCents(i.amount), 0n);
      const sharedCents = monthlyIncomes
        .filter((i) => i.beneficiaryPersonId === "shared")
        .reduce((sum, i) => sum + safeToCents(i.amount), 0n);
      const [p1SharedCents, p2SharedCents] = allocateCents(sharedCents, [1n, 1n]);
      p1IncomeCents = p1DirectCents + p1SharedCents;
      p2IncomeCents = p2DirectCents + p2SharedCents;
    }
  }

  const totalIncomeCents = p1IncomeCents + p2IncomeCents;
  const p1Income = fromCents(p1IncomeCents);
  const p2Income = fromCents(p2IncomeCents);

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
  );

  // 1. Séparer rigoureusement les dépenses réelles de vie des placements/épargne.
  // Les règlements d'équilibre soldent une dette entre les deux personnes : ils
  // restent visibles dans la liste et comptent dans calculateTricountBalance,
  // mais ne sont ni une dépense de vie ni un placement. Sans cette exclusion,
  // régler le solde gonflerait les dépenses du mois et ferait baisser la
  // capacité d'épargne du créancier, qui reçoit pourtant l'argent.
  const budgetExpenses = expenses.filter((e) => !isSettlementExpense(e));

  const p1BudgetPaidCents = budgetExpenses
    .filter((e) => e.payerPersonId === "person1")
    .reduce((sum, e) => sum + safeToCents(e.amount), 0n);
  const p2BudgetPaidCents = isSolo
    ? 0n
    : budgetExpenses
        .filter((e) => e.payerPersonId === "person2")
        .reduce((sum, e) => sum + safeToCents(e.amount), 0n);
  const p1BudgetPaid = fromCents(p1BudgetPaidCents);
  const p2BudgetPaid = fromCents(p2BudgetPaidCents);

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
  const realSavingsAmountCents =
    totalIncomeCents - totalLivingExpensesCents;
  const realSavingsAmount = fromCents(realSavingsAmountCents);
  const realSavingsRate =
    totalIncomeCents > 0n
      ? Number(
          roundDivide(realSavingsAmountCents * 1000n, totalIncomeCents),
        ) / 10
      : 0;

  // 3. Reste non encore placé (Cash libre sur le compte courant)
  const unplacedSavingsCents =
    realSavingsAmountCents - totalPlacementsCents;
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

  // Dépenses de vie non classées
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

  // 5. Poches de placement / épargne (Calcul séquentiel : charges fixes déduites d'abord)
  const placementPockets = strategy.pockets.filter((p) => isPlacementPocket(p));

  // Référence planifiée issue de la Stratégie d'épargne
  const plannedHousehold = calculateHouseholdSummary(strategy);

  // Quote-part des dépenses de vie réelles dues par chaque personne
  let p1LivingDueCents = 0n;
  let p2LivingDueCents = 0n;

  const plannedP1IncomeCents = safeToCents(
    plannedHousehold.p1.monthlyIncome || 0,
  );
  const plannedP2IncomeCents = safeToCents(
    plannedHousehold.p2.monthlyIncome || 0,
  );
  const plannedSumCents = plannedP1IncomeCents + plannedP2IncomeCents;
  const fallbackRatio =
    plannedSumCents > 0n
      ? { numerator: plannedP1IncomeCents, denominator: plannedSumCents }
      : { numerator: 1n, denominator: 2n };
  const defaultRatio =
    totalIncomeCents > 0n
      ? { numerator: p1IncomeCents, denominator: totalIncomeCents }
      : fallbackRatio;

  for (const exp of livingExpensesList) {
    const amtCents = safeToCents(exp.amount);
    if (isSolo) {
      p1LivingDueCents += amtCents;
    } else if (exp.splitMethod === "100_person1") {
      p1LivingDueCents += amtCents;
    } else if (exp.splitMethod === "100_person2") {
      p2LivingDueCents += amtCents;
    } else if (exp.splitMethod === "proportional") {
      const [p1Share, p2Share] = splitByRatio(
        amtCents,
        defaultRatio.numerator,
        defaultRatio.denominator,
      );
      p1LivingDueCents += p1Share;
      p2LivingDueCents += p2Share;
    } else {
      // 50_50 par défaut pour les charges communes
      const p1Share = roundDivide(amtCents, 2n);
      p1LivingDueCents += p1Share;
      p2LivingDueCents += amtCents - p1Share;
    }
  }
  const p1LivingDue = fromCents(p1LivingDueCents);
  const p2LivingDue = fromCents(p2LivingDueCents);

  // Capacité réelle d'épargne dégagée par personne (Revenus personnels - quote-part des dépenses réelles de vie)
  const p1SavingsAmountCents = p1IncomeCents - p1LivingDueCents;
  const p2SavingsAmountCents = isSolo
    ? 0n
    : p2IncomeCents - p2LivingDueCents;
  const p1SavingsAmount = fromCents(p1SavingsAmountCents);
  const p2SavingsAmount = fromCents(p2SavingsAmountCents);

  // Capacité nette réelle disponible de chacun avant épargne / placements
  const p1RealNetCents =
    p1SavingsAmountCents > 0n ? p1SavingsAmountCents : 0n;
  const p2RealNetCents = isSolo
    ? 0n
    : p2SavingsAmountCents > 0n
      ? p2SavingsAmountCents
      : 0n;
  const totalRealNetCents = p1RealNetCents + p2RealNetCents;

  const placementComparisons: MonthlyPocketComparison[] = placementPockets.map(
    (pocket) => {
      // Référence planifiée de la stratégie
      const planBreakdown = plannedHousehold.pocketBreakdowns[pocket.id];
      const p1PlannedCents = safeToCents(
        isSolo ? planBreakdown?.monthlyAmount ?? 0 : planBreakdown?.paidByP1 ?? 0,
      );
      const p2PlannedCents = isSolo
        ? 0n
        : safeToCents(planBreakdown?.paidByP2 ?? 0);
      const plannedAmountCents = p1PlannedCents + p2PlannedCents;

      let p1AllocatedCents = 0n;
      let p2AllocatedCents = 0n;
      let splitRuleLabel = "50/50";

      if (isSolo) {
        splitRuleLabel = "Solo";
        if (pocket.allocationType === "percent") {
          const pct = Number(pocket.allocationValue) || 0;
          p1AllocatedCents = percentOfCents(p1RealNetCents, pct);
        } else {
          p1AllocatedCents = minCents(p1RealNetCents, p1PlannedCents);
        }
        p2AllocatedCents = 0n;
      } else {
        if (pocket.allocationType === "percent") {
          const pct = Number(pocket.allocationValue) || 0;
          splitRuleLabel = `${pct}% net`;

          if (pocket.ownership === "person1") {
            p1AllocatedCents = percentOfCents(p1RealNetCents, pct);
            p2AllocatedCents = 0n;
          } else if (pocket.ownership === "person2") {
            p1AllocatedCents = 0n;
            p2AllocatedCents = percentOfCents(p2RealNetCents, pct);
          } else {
            // shared ou dossier : chacun alloue son % sur son reste net disponible personnel
            p1AllocatedCents = percentOfCents(p1RealNetCents, pct);
            p2AllocatedCents = percentOfCents(p2RealNetCents, pct);
          }
        } else {
          // allocationType === "fixed"
          if (pocket.ownership === "person1") {
            splitRuleLabel = strategy.household?.person1?.name || "Personne 1";
            p1AllocatedCents = minCents(p1RealNetCents, p1PlannedCents);
            p2AllocatedCents = 0n;
          } else if (pocket.ownership === "person2") {
            splitRuleLabel = strategy.household?.person2?.name || "Personne 2";
            p1AllocatedCents = 0n;
            p2AllocatedCents = minCents(p2RealNetCents, p2PlannedCents);
          } else if (pocket.ownership === "dossier") {
            splitRuleLabel =
              pocket.splitMethod === "50_50"
                ? "50/50"
                : pocket.splitMethod === "proportional"
                  ? "Prorata"
                  : "Dossier";
            p1AllocatedCents = minCents(p1RealNetCents, p1PlannedCents);
            p2AllocatedCents = minCents(p2RealNetCents, p2PlannedCents);
          } else {
            // shared
            if (pocket.splitMethod === "50_50") {
              splitRuleLabel = "50/50";
              const half = roundDivide(plannedAmountCents, 2n);
              p1AllocatedCents = minCents(p1RealNetCents, half);
              p2AllocatedCents = minCents(
                p2RealNetCents,
                plannedAmountCents - half,
              );
            } else {
              splitRuleLabel = "Prorata";
              const ratio =
                totalRealNetCents > 0n
                  ? {
                      numerator: p1RealNetCents,
                      denominator: totalRealNetCents,
                    }
                  : defaultRatio;
              const [p1Cap, p2Cap] = splitByRatio(
                plannedAmountCents,
                ratio.numerator,
                ratio.denominator,
              );
              p1AllocatedCents = minCents(p1RealNetCents, p1Cap);
              p2AllocatedCents = minCents(p2RealNetCents, p2Cap);
            }
          }
        }
      }

      const allocatedFromRealCents = p1AllocatedCents + p2AllocatedCents;

      // Déjà placé par personne dans cette poche
      const p1PlacedCents = placementExpensesList
        .filter(
          (e) =>
            e.pocketId === pocket.id &&
            (e.payerPersonId === "person1" || (!e.payerPersonId && isSolo)),
        )
        .reduce((sum, e) => sum + safeToCents(e.amount), 0n);
      const p2PlacedCents = isSolo
        ? 0n
        : placementExpensesList
            .filter(
              (e) => e.pocketId === pocket.id && e.payerPersonId === "person2",
            )
            .reduce((sum, e) => sum + safeToCents(e.amount), 0n);

      const placedInPocketCents = p1PlacedCents + p2PlacedCents;

      // Reste à placer par personne
      const p1RemainingCents =
        p1AllocatedCents > p1PlacedCents
          ? p1AllocatedCents - p1PlacedCents
          : 0n;
      const p2RemainingCents = isSolo
        ? 0n
        : p2AllocatedCents > p2PlacedCents
          ? p2AllocatedCents - p2PlacedCents
          : 0n;
      const remainingToPlaceCents = p1RemainingCents + p2RemainingCents;

      const diffCents = allocatedFromRealCents - placedInPocketCents;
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
        pocketType: "placement",
        color: pocket.color,
        ownership: pocket.ownership,
        plannedAmount: fromCents(plannedAmountCents),
        allocatedFromReal: fromCents(allocatedFromRealCents),
        realSpent: fromCents(placedInPocketCents),
        difference: fromCents(diffCents),
        remainingToPlace: fromCents(remainingToPlaceCents),
        status,
        p1Planned: fromCents(p1PlannedCents),
        p2Planned: fromCents(p2PlannedCents),
        p1Allocated: fromCents(p1AllocatedCents),
        p2Allocated: fromCents(p2AllocatedCents),
        p1Placed: fromCents(p1PlacedCents),
        p2Placed: fromCents(p2PlacedCents),
        p1Remaining: fromCents(p1RemainingCents),
        p2Remaining: fromCents(p2RemainingCents),
        splitRuleLabel,
      };
    },
  );

  const unclassifiedPlacedCents = sumExpenseCents(
    placementExpensesList.filter(
      (e) =>
        !e.pocketId ||
        e.pocketId === "unallocated" ||
        !strategy.pockets.some((p) => p.id === e.pocketId),
    ),
  );

  if (unclassifiedPlacedCents > 0n) {
    const p1UnclassPlacedCents = placementExpensesList
      .filter(
        (e) =>
          (!e.pocketId ||
            e.pocketId === "unallocated" ||
            !strategy.pockets.some((p) => p.id === e.pocketId)) &&
          (e.payerPersonId === "person1" || (!e.payerPersonId && isSolo)),
      )
      .reduce((sum, e) => sum + safeToCents(e.amount), 0n);
    const p2UnclassPlacedCents = isSolo
      ? 0n
      : placementExpensesList
          .filter(
            (e) =>
              (!e.pocketId ||
                e.pocketId === "unallocated" ||
                !strategy.pockets.some((p) => p.id === e.pocketId)) &&
              e.payerPersonId === "person2",
          )
          .reduce((sum, e) => sum + safeToCents(e.amount), 0n);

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
      p1Placed: fromCents(p1UnclassPlacedCents),
      p2Placed: fromCents(p2UnclassPlacedCents),
      p1Remaining: 0,
      p2Remaining: 0,
      splitRuleLabel: "Non classé",
    });
  }

  const sumComparisonField = (
    field:
      | "p1Allocated"
      | "p2Allocated"
      | "p1Placed"
      | "p2Placed"
      | "p1Remaining"
      | "p2Remaining",
  ): bigint =>
    placementComparisons.reduce(
      (sum, comparison) => sum + safeToCents(comparison[field] || 0),
      0n,
    );
  const p1TotalAllocatedCents = sumComparisonField("p1Allocated");
  const p2TotalAllocatedCents = sumComparisonField("p2Allocated");
  const p1TotalPlacedCents = sumComparisonField("p1Placed");
  const p2TotalPlacedCents = sumComparisonField("p2Placed");
  const p1TotalRemainingCents = sumComparisonField("p1Remaining");
  const p2TotalRemainingCents = sumComparisonField("p2Remaining");

  const p1UnplacedSavingsCents =
    p1SavingsAmountCents - p1TotalPlacedCents;
  const p2UnplacedSavingsCents = isSolo
    ? 0n
    : p2SavingsAmountCents - p2TotalPlacedCents;

  const pocketComparisons = [...expenseComparisons, ...placementComparisons];

  return {
    month: monthKey,
    totalIncome: fromCents(totalIncomeCents),
    p1Income: fromCents(p1IncomeCents),
    p2Income: fromCents(p2IncomeCents),
    totalExpenses: fromCents(totalLivingExpensesCents),
    realSavingsAmount,
    realSavingsRate,
    p1SavingsAmount,
    p2SavingsAmount,
    p1BudgetPaid,
    p2BudgetPaid,
    p1LivingDue,
    p2LivingDue,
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
