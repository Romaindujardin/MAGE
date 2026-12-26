// Stratégie d'épargne : stockage par espace budgétaire, poches et projection.
// Les lectures respectent l'espace du foyer explicite (`hh_<id>`) ou le profil.

import { round2 } from "../lib/validate.js";
import { toCents } from "../lib/decimal.js";
import { tableExists } from "./budgetScopeService.js";

const safeToCents = (value) => {
  try {
    return toCents(value ?? 0);
  } catch {
    return 0n;
  }
};

const parseStrategy = (raw) => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
};

export const cloneStrategy = (strategy) =>
  strategy && typeof strategy === "object" && !Array.isArray(strategy)
    ? JSON.parse(JSON.stringify(strategy))
    : null;

export const getGlobalStrategy = (db, scopeId) => {
  if (!tableExists(db, "savings_strategies")) {
    return { strategy: null, updatedAt: null };
  }
  const row = db
    .prepare(
      `SELECT strategy_json, updated_at FROM savings_strategies
        WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(String(scopeId || ""));
  return {
    strategy: row ? parseStrategy(row.strategy_json) : null,
    updatedAt: row?.updated_at || null,
  };
};

export const saveGlobalStrategy = (db, scopeId, strategy) => {
  if (!tableExists(db, "savings_strategies")) {
    throw new Error("Table de stratégie d'épargne absente");
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO savings_strategies (user_id, strategy_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       strategy_json = excluded.strategy_json,
       updated_at = excluded.updated_at`,
  ).run(String(scopeId || ""), JSON.stringify(strategy), now);
  return { strategy, updatedAt: now };
};

export const getMonthlyStrategies = (db, scopeId) => {
  const result = {};
  if (!tableExists(db, "savings_monthly_strategies")) return result;
  const rows = db
    .prepare(
      `SELECT month, strategy_json FROM savings_monthly_strategies
        WHERE user_id = ? ORDER BY updated_at ASC`,
    )
    .all(String(scopeId || ""));
  for (const row of rows) {
    const parsed = parseStrategy(row.strategy_json);
    if (parsed) result[row.month] = parsed;
  }
  return result;
};

export const getMonthlyStrategy = (db, scopeId, month) => {
  if (!tableExists(db, "savings_monthly_strategies")) return null;
  const row = db
    .prepare(
      `SELECT strategy_json, updated_at FROM savings_monthly_strategies
        WHERE user_id = ? AND month = ? ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(String(scopeId || ""), String(month || ""));
  if (!row) return null;
  const strategy = parseStrategy(row.strategy_json);
  return strategy ? { strategy, updatedAt: row.updated_at } : null;
};

export const getStrategyForMonth = (db, scopeId, month) => {
  const cleanMonth = String(month || "");
  const custom = getMonthlyStrategy(db, scopeId, cleanMonth);
  if (custom) {
    return {
      strategy: custom.strategy,
      updatedAt: custom.updatedAt,
      isCustom: true,
      inheritedFrom: null,
    };
  }
  // Cascade identique à l'interface : un mois personnalisé s'applique aux
  // mois suivants jusqu'à la prochaine personnalisation.
  const monthlyMap = getMonthlyStrategies(db, scopeId);
  const earlier = Object.keys(monthlyMap)
    .filter((key) => key < cleanMonth)
    .sort();
  if (earlier.length > 0) {
    const source = earlier[earlier.length - 1];
    const inherited = getMonthlyStrategy(db, scopeId, source);
    if (inherited) {
      return {
        strategy: inherited.strategy,
        updatedAt: inherited.updatedAt,
        isCustom: false,
        inheritedFrom: source,
      };
    }
  }
  const global = getGlobalStrategy(db, scopeId);
  return {
    strategy: global.strategy ? cloneStrategy(global.strategy) : null,
    updatedAt: global.updatedAt,
    isCustom: false,
    inheritedFrom: null,
  };
};

export const saveMonthlyStrategy = (db, scopeId, month, strategy) => {
  if (!tableExists(db, "savings_monthly_strategies")) {
    throw new Error("Table des stratégies mensuelles absente");
  }
  const cleanScope = String(scopeId || "");
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO savings_monthly_strategies (id, user_id, month, strategy_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       strategy_json = excluded.strategy_json,
       updated_at = excluded.updated_at`,
  ).run(
    `${cleanScope}_${month}`,
    cleanScope,
    String(month),
    JSON.stringify(strategy),
    now,
  );
  return { strategy, updatedAt: now };
};

export const deleteMonthlyStrategy = (db, scopeId, month) => {
  if (!tableExists(db, "savings_monthly_strategies")) return false;
  const changes = db
    .prepare(
      "DELETE FROM savings_monthly_strategies WHERE user_id = ? AND month = ?",
    )
    .run(String(scopeId || ""), String(month || "")).changes;
  return changes > 0;
};

export const countMonthlyStrategies = (db, scopeId) => {
  if (!tableExists(db, "savings_monthly_strategies")) return 0;
  const row = db
    .prepare(
      "SELECT COUNT(*) AS count FROM savings_monthly_strategies WHERE user_id = ?",
    )
    .get(String(scopeId || ""));
  return Number(row?.count) || 0;
};

// ─── Poches ────────────────────────────────────────────────────────────────

export const addPocket = (strategy, pocket) => {
  const next = cloneStrategy(strategy) || {};
  if (!Array.isArray(next.pockets)) next.pockets = [];
  next.pockets.push(pocket);
  return next;
};

export const updatePocket = (strategy, pocketId, patch) => {
  const next = cloneStrategy(strategy) || {};
  if (!Array.isArray(next.pockets)) next.pockets = [];
  const index = next.pockets.findIndex(
    (entry) => entry && entry.id === pocketId,
  );
  if (index < 0) return null;
  next.pockets[index] = { ...next.pockets[index], ...patch, id: pocketId };
  return next;
};

export const deletePocket = (strategy, pocketId) => {
  const next = cloneStrategy(strategy) || {};
  if (!Array.isArray(next.pockets)) next.pockets = [];
  const index = next.pockets.findIndex(
    (entry) => entry && entry.id === pocketId,
  );
  if (index < 0) return null;
  next.pockets.splice(index, 1);
  return next;
};

// ─── Simulation ────────────────────────────────────────────────────────────

const monthlyIncomeCents = (strategy) => {
  let total = 0n;
  for (const income of strategy?.incomes || []) {
    const amount = Number(income.amount) || 0;
    const monthly = income.frequency === "yearly" ? amount / 12 : amount;
    total += safeToCents(monthly);
  }
  return total;
};

const isPocketPlacement = (pocket) =>
  pocket &&
  (pocket.pocketType === "placement" ||
    (pocket.pocketType !== "expense" && pocket.category !== "fixed_expense"));

/** Poches qui génèrent une projection de capital (même règle que l'interface). */
export const isProjectedSavingsPocket = (pocket) => {
  if (!pocket) return false;
  if (pocket.category === "investment") return true;
  if (pocket.pocketType === "placement") return true;
  const trackedCategory =
    pocket.category === "savings_goal" ||
    pocket.category === "emergency" ||
    pocket.category === "leisure";
  if (!trackedCategory) return false;
  return (
    (Number(pocket.currentAmount) || 0) > 0 ||
    (Number(pocket.targetAmount) || 0) > 0 ||
    (Number(pocket.expectedReturnRate) || 0) > 0 ||
    (Array.isArray(pocket.subItems) ? pocket.subItems : []).some(
      (item) =>
        (Number(item?.currentAmount) || 0) > 0 ||
        (Number(item?.targetAmount) || 0) > 0 ||
        (Number(item?.expectedReturnRate) || 0) > 0,
    )
  );
};

/** Somme par membre des sous-postes d'un dossier (hors part partagée). */
const subItemsByMemberCents = (pocket, field) => {
  const byMember = {};
  for (const item of Array.isArray(pocket?.subItems) ? pocket.subItems : []) {
    const personId = item?.personId;
    if (!personId || personId === "shared") continue;
    const cents = safeToCents(Number(item?.[field]) || 0);
    if (cents <= 0n) continue;
    byMember[personId] = (byMember[personId] || 0n) + cents;
  }
  return Object.values(byMember).reduce((sum, value) => sum + value, 0n);
};

const sumRecordCents = (record) => {
  if (!record || typeof record !== "object") return 0n;
  return Object.values(record).reduce((sum, value) => {
    const numeric = Number(value);
    return sum + (Number.isFinite(numeric) ? safeToCents(numeric) : 0n);
  }, 0n);
};

const sumFieldsCents = (...values) =>
  values.reduce(
    (sum, value) => sum + (Number.isFinite(Number(value)) ? safeToCents(value) : 0n),
    0n,
  );

export const pocketMonthlyCents = (pocket, incomeCents) => {
  if (!pocket) return 0n;
  if (pocket.ownership === "dossier") {
    const method = pocket.splitMethod || "custom";
    if (method === "50_50" || method === "proportional") {
      const value = Number(pocket.allocationValue) || 0;
      if (pocket.allocationType === "percent") {
        return (incomeCents * safeToCents(value)) / 10000n;
      }
      if (value > 0) return safeToCents(value);
    }
    const memberSum = sumRecordCents(pocket.memberAmounts);
    if (memberSum > 0n) return memberSum;
    const subSum = subItemsByMemberCents(pocket, "amount");
    if (subSum > 0n) return subSum;
    return sumFieldsCents(pocket.person1Amount, pocket.person2Amount);
  }
  const value = Number(pocket.allocationValue) || 0;
  if (pocket.allocationType === "percent") {
    return (incomeCents * safeToCents(value)) / 10000n;
  }
  return safeToCents(value);
};

export const pocketCurrentCents = (pocket) => {
  if (pocket?.ownership === "dossier") {
    const memberCurrent = sumRecordCents(pocket.memberCurrent);
    if (memberCurrent > 0n) return memberCurrent;
    const subCurrent = subItemsByMemberCents(pocket, "currentAmount");
    if (subCurrent > 0n) return subCurrent;
    const parts = sumFieldsCents(pocket.person1Current, pocket.person2Current);
    if (parts > 0n) return parts;
    const subItems = Array.isArray(pocket.subItems) ? pocket.subItems : [];
    if (subItems.length > 0) {
      return subItems.reduce(
        (sum, item) => sum + safeToCents(Number(item?.currentAmount) || 0),
        0n,
      );
    }
  }
  return safeToCents(Number(pocket?.currentAmount) || 0);
};

export const pocketTargetCents = (pocket) => {
  if (pocket?.ownership === "dossier") {
    const memberTarget = sumRecordCents(pocket.memberTarget);
    if (memberTarget > 0n) return memberTarget;
    const parts = sumFieldsCents(pocket.person1Target, pocket.person2Target);
    if (parts > 0n) return parts;
    const subItems = Array.isArray(pocket.subItems) ? pocket.subItems : [];
    if (subItems.length > 0) {
      const fromItems = subItems.reduce(
        (sum, item) => sum + safeToCents(Number(item.targetAmount) || 0),
        0n,
      );
      if (fromItems > 0n) return fromItems;
    }
  }
  const raw = pocket?.targetAmount;
  return raw == null ? 0n : safeToCents(raw);
};

/**
 * Projette le capital des poches avec intérêts composés mensuels.
 * Hypothèses : rendement annuel net constant, versements mensuels constants.
 */
export const simulateProjection = (strategy, { horizonYears = 10 } = {}) => {
  const years = Math.min(Math.max(Number(horizonYears) || 10, 1), 50);
  const months = years * 12;
  const incomeCents = monthlyIncomeCents(strategy);
  const monthlyFactor = (ratePercent) => 1 + (Number(ratePercent) || 0) / 12 / 100;

  let totalCurrentCents = 0n;
  let totalMonthlyCents = 0n;
  let totalProjectedCents = 0n;
  let totalTargetCents = 0n;
  const pockets = (strategy?.pockets || [])
    .filter((pocket) => isProjectedSavingsPocket(pocket))
    .map((pocket) => {
    const currentCents = pocketCurrentCents(pocket);
    const monthlyCents = pocketMonthlyCents(pocket, incomeCents);
    const targetCents = pocketTargetCents(pocket);
    const ratePercent = Number(pocket.expectedReturnRate) || 0;
    const factor = monthlyFactor(ratePercent);
    let value = Number(currentCents) / 100;
    let monthsToTarget = null;
    if (targetCents > 0n && currentCents >= targetCents) monthsToTarget = 0;
    for (let month = 1; month <= months; month += 1) {
      value = value * factor + Number(monthlyCents) / 100;
      if (
        monthsToTarget == null &&
        targetCents > 0n &&
        Math.round(value * 100) >= Number(targetCents)
      ) {
        monthsToTarget = month;
      }
    }
    totalCurrentCents += currentCents;
    totalMonthlyCents += monthlyCents;
    totalProjectedCents += safeToCents(round2(value));
    totalTargetCents += targetCents;
    return {
      pocketId: pocket.id,
      pocketName: pocket.name,
      category: pocket.category,
      pocketType: isPocketPlacement(pocket) ? "placement" : "expense",
      expectedReturnRate: ratePercent,
      currentAmount: round2(Number(currentCents) / 100),
      monthlyAmount: round2(Number(monthlyCents) / 100),
      projectedAmount: round2(value),
      targetAmount: targetCents > 0n ? round2(Number(targetCents) / 100) : null,
      monthsToTarget,
      goalReachedWithinHorizon:
        targetCents > 0n ? monthsToTarget != null : null,
    };
  });

  return {
    horizonYears: years,
    horizonMonths: months,
    monthlyIncome: round2(Number(incomeCents) / 100),
    totals: {
      current: round2(Number(totalCurrentCents) / 100),
      monthlyContribution: round2(Number(totalMonthlyCents) / 100),
      projected: round2(Number(totalProjectedCents) / 100),
      target: round2(Number(totalTargetCents) / 100),
    },
    pockets,
  };
};

export default {
  cloneStrategy,
  getGlobalStrategy,
  saveGlobalStrategy,
  getMonthlyStrategies,
  getMonthlyStrategy,
  getStrategyForMonth,
  saveMonthlyStrategy,
  deleteMonthlyStrategy,
  countMonthlyStrategies,
  addPocket,
  updatePocket,
  deletePocket,
  simulateProjection,
  pocketMonthlyCents,
  pocketCurrentCents,
  pocketTargetCents,
  isProjectedSavingsPocket,
};
