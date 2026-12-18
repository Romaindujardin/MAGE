import {
  getBudgetHousehold,
  type BudgetHouseholdState,
  type BudgetHousehold,
  type BudgetHouseholdInvitation,
} from "../services/mageApi";

export const BUDGET_HOUSEHOLD_UPDATED_EVENT = "budget_household_updated";

const CACHE_PREFIX = "mage_budget_household_state_";

const cacheKey = (username: string): string => `${CACHE_PREFIX}${username}`;

const HOUSEHOLD_SCOPED_PREFIXES = [
  "savings_strategy_",
  "savings_monthly_",
  "savings_goals_",
  "mage_monthly_savings_strategies_",
  "mage_savings_strategy_dirty_",
  "mage_savings_monthly_dirty_",
  "mage_tricount_expenses_",
  "mage_tricount_incomes_",
  "mage_tricount_monthly_configs_",
  "mage_tricount_tombstones_",
  "mage_tricount_revision_",
  "mage_savings_revision_",
];

/** Supprime les caches locaux d'un espace foyer (household_<id>). */
export const clearHouseholdLocalCache = (householdId: string): void => {
  const cleanId = String(householdId || "").replace(/[^A-Za-z0-9_-]/g, "");
  if (!cleanId || typeof window === "undefined") return;
  try {
    const scope = `household_${cleanId}`;
    for (const prefix of HOUSEHOLD_SCOPED_PREFIXES) {
      localStorage.removeItem(`${prefix}${scope}`);
    }
  } catch {
    // Best-effort : le cache ne doit jamais bloquer l'application.
  }
};

/**
 * Supprime les caches locaux de l'espace Budget actif (solo ou foyer) et ses
 * drapeaux de modification en attente. Utilisé après une restauration serveur
 * pour recharger l'état restauré sans pousser l'ancien état local.
 */
export const clearBudgetScopeLocalCache = (username: string): void => {
  if (!username || typeof window === "undefined") return;
  try {
    const scope = getBudgetStorageScope(username);
    for (const prefix of HOUSEHOLD_SCOPED_PREFIXES) {
      localStorage.removeItem(`${prefix}${scope}`);
    }
  } catch {
    // Best-effort : le cache ne doit jamais bloquer l'application.
  }
};

/** En-tête envoyé au serveur pour vérifier l'appartenance au foyer au moment d'écrire. */
export const getBudgetHouseholdScopeHeaders = (
  username: string,
): Record<string, string> => {
  const household = getActiveBudgetHousehold(username);
  if (!household?.id) return {};
  const cleanId = String(household.id).replace(/[^A-Za-z0-9_-]/g, "");
  return cleanId ? { "X-Mage-Budget-Household": cleanId } : {};
};

export const getCachedBudgetHouseholdState = (
  username: string,
): BudgetHouseholdState | null => {
  if (!username || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(cacheKey(username));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as BudgetHouseholdState;
  } catch {
    return null;
  }
};

export const setCachedBudgetHouseholdState = (
  username: string,
  state: BudgetHouseholdState | null,
): void => {
  if (!username || typeof window === "undefined") return;
  try {
    if (state) {
      localStorage.setItem(cacheKey(username), JSON.stringify(state));
    } else {
      localStorage.removeItem(cacheKey(username));
    }
  } catch {
    // Best-effort : le cache ne doit jamais bloquer l'application.
  }
};

export const getActiveBudgetHousehold = (
  username: string,
): BudgetHousehold | null => {
  const state = getCachedBudgetHouseholdState(username);
  return state?.household || null;
};

export const getBudgetStorageScope = (username: string): string => {
  const profile = String(username || "").trim();
  const household = getActiveBudgetHousehold(profile);
  if (household?.id) {
    const cleanId = String(household.id).replace(/[^A-Za-z0-9_-]/g, "");
    if (cleanId) return `household_${cleanId}`;
  }
  return profile;
};

export const notifyBudgetHouseholdUpdated = (
  username: string,
  state: BudgetHouseholdState | null,
): void => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(BUDGET_HOUSEHOLD_UPDATED_EVENT, {
      detail: { username, state },
    }),
  );
};

export const applyBudgetHouseholdState = (
  username: string,
  state: BudgetHouseholdState | null,
): void => {
  const previousId = getCachedBudgetHouseholdState(username)?.household?.id || null;
  const nextId = state?.household?.id || null;
  // Nettoyer l'ancien espace local en cas de départ/retrait et l'éventuel cache
  // périmé du nouveau foyer avant de charger les données serveur.
  if (previousId && previousId !== nextId) clearHouseholdLocalCache(previousId);
  if (nextId && nextId !== previousId) clearHouseholdLocalCache(nextId);
  setCachedBudgetHouseholdState(username, state);
  notifyBudgetHouseholdUpdated(username, state);
};

export const syncBudgetHousehold = async (
  username: string,
): Promise<BudgetHouseholdState | null> => {
  if (!username) return null;
  try {
    const state = await getBudgetHousehold();
    applyBudgetHouseholdState(username, state);
    return state;
  } catch {
    return getCachedBudgetHouseholdState(username);
  }
};

export const clearCachedBudgetHousehold = (username: string): void => {
  if (!username || typeof window === "undefined") return;
  try {
    localStorage.removeItem(cacheKey(username));
  } catch {
    // ignore
  }
};

export const mapHouseholdInvitationsForSidebar = (
  state: BudgetHouseholdState | null,
): BudgetHouseholdInvitation[] => {
  const list = Array.isArray(state?.invitations) ? state.invitations : [];
  return list.filter((invitation) => invitation?.id);
};
