// Données Budget (Tricount) et calculs d'équilibre côté serveur.
// Les montants sont manipulés en centimes entiers (BigInt) pour les calculs
// de répartition, comme dans le navigateur.

import crypto from "crypto";
import { round2 } from "../lib/validate.js";
import {
  allocateCents,
  fromCents,
  toCents,
} from "../lib/decimal.js";
import {
  listBudgetHouseholdMembers,
  tableExists,
} from "./budgetScopeService.js";
import { pocketMonthlyCents } from "./savingsStrategyService.js";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const isValidMonth = (value) => MONTH_RE.test(String(value || ""));

export const isValidDate = (value) => {
  const raw = String(value || "");
  if (!DATE_RE.test(raw)) return false;
  const parsed = new Date(`${raw}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
};

export const currentMonth = () => new Date().toISOString().slice(0, 7);

const safeToCents = (value) => {
  try {
    return toCents(value ?? 0);
  } catch {
    return 0n;
  }
};

// ─── Lecture et écriture ───────────────────────────────────────────────────

const mapExpenseRow = (row) => {
  if (!row) return null;
  let splitAmounts;
  if (row.split_amounts_json) {
    try {
      splitAmounts = JSON.parse(row.split_amounts_json);
    } catch {
      splitAmounts = undefined;
    }
  }
  return {
    id: row.id,
    month: row.month,
    date: row.date,
    label: row.label,
    amount: Number(row.amount) || 0,
    payerPersonId: row.payer_person_id,
    pocketId: row.pocket_id,
    pocketName: row.pocket_name,
    subPocketId: row.sub_pocket_id,
    subPocketName: row.sub_pocket_name,
    splitMethod: row.split_method,
    nature: row.nature,
    source: row.source,
    bankAccount: row.bank_account,
    bankReference: row.bank_reference,
    bankRowId: row.bank_row_id,
    notes: row.notes,
    ...(splitAmounts !== undefined ? { splitAmounts } : {}),
    createdAt: row.created_at,
  };
};

const mapIncomeRow = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    month: row.month,
    date: row.date,
    label: row.label,
    amount: Number(row.amount) || 0,
    beneficiaryPersonId: row.beneficiary_person_id,
    source: row.source,
    bankAccount: row.bank_account,
    bankReference: row.bank_reference,
    bankRowId: row.bank_row_id,
    notes: row.notes,
    createdAt: row.created_at,
  };
};

const mapConfigRows = (rows) => {
  const configs = {};
  for (const row of rows) {
    let memberIncomes;
    if (row.member_incomes_json) {
      try {
        memberIncomes = JSON.parse(row.member_incomes_json);
      } catch {
        memberIncomes = undefined;
      }
    }
    configs[row.month] = {
      month: row.month,
      p1Income: Number(row.p1_income) || 0,
      p2Income: Number(row.p2_income) || 0,
      isStrategyApplied: Boolean(row.is_strategy_applied),
      appliedStrategyDate: row.applied_strategy_date,
      targetSavingsRate:
        row.target_savings_rate == null ? null : Number(row.target_savings_rate),
      notes: row.notes,
      ...(memberIncomes !== undefined ? { memberIncomes } : {}),
    };
  }
  return configs;
};

export const readTricountData = (db, scopeId, { month = null } = {}) => {
  const cleanScope = String(scopeId || "");
  const expenses = [];
  const incomes = [];
  let configs = {};
  if (!cleanScope) return { expenses, incomes, configs };

  if (tableExists(db, "tricount_expenses")) {
    const params = [cleanScope];
    let sql = "SELECT * FROM tricount_expenses WHERE user_id = ?";
    if (month) {
      sql += " AND month = ?";
      params.push(month);
    }
    sql += " ORDER BY date DESC, created_at DESC";
    expenses.push(
      ...db
        .prepare(sql)
        .all(...params)
        .map(mapExpenseRow),
    );
  }
  if (tableExists(db, "tricount_incomes")) {
    const params = [cleanScope];
    let sql = "SELECT * FROM tricount_incomes WHERE user_id = ?";
    if (month) {
      sql += " AND month = ?";
      params.push(month);
    }
    sql += " ORDER BY date DESC, created_at DESC";
    incomes.push(
      ...db
        .prepare(sql)
        .all(...params)
        .map(mapIncomeRow),
    );
  }
  if (tableExists(db, "tricount_configs")) {
    const rows = db
      .prepare("SELECT * FROM tricount_configs WHERE user_id = ?")
      .all(cleanScope);
    configs = mapConfigRows(month ? rows.filter((row) => row.month === month) : rows);
  }
  return { expenses, incomes, configs };
};

export const getTricountExpense = (db, scopeId, id) => {
  if (!tableExists(db, "tricount_expenses")) return null;
  return mapExpenseRow(
    db
      .prepare("SELECT * FROM tricount_expenses WHERE id = ? AND user_id = ?")
      .get(String(id || ""), String(scopeId || "")),
  );
};

export const getTricountIncome = (db, scopeId, id) => {
  if (!tableExists(db, "tricount_incomes")) return null;
  return mapIncomeRow(
    db
      .prepare("SELECT * FROM tricount_incomes WHERE id = ? AND user_id = ?")
      .get(String(id || ""), String(scopeId || "")),
  );
};

export const getTricountConfig = (db, scopeId, month) => {
  if (!tableExists(db, "tricount_configs")) return null;
  const row = db
    .prepare("SELECT * FROM tricount_configs WHERE user_id = ? AND month = ?")
    .get(String(scopeId || ""), String(month || ""));
  return row ? mapConfigRows([row])[row.month] || null : null;
};

export const saveTricountExpense = (db, scopeId, expense) => {
  if (!tableExists(db, "tricount_expenses")) {
    throw new Error("Table des dépenses budget absente");
  }
  const cleanScope = String(scopeId || "");
  const existing = db
    .prepare("SELECT id, user_id, created_at FROM tricount_expenses WHERE id = ?")
    .get(String(expense.id || ""));
  if (existing && existing.user_id !== cleanScope) {
    throw new Error("Cette dépense appartient à un autre espace budgétaire");
  }
  const createdAt =
    expense.createdAt ||
    (existing && existing.created_at ? existing.created_at : Date.now());
  db.prepare(
    `INSERT INTO tricount_expenses (
       id, user_id, month, date, label, amount, payer_person_id,
       pocket_id, pocket_name, sub_pocket_id, sub_pocket_name,
       split_method, nature, source, bank_account, bank_reference,
       bank_row_id, notes, split_amounts_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       month = excluded.month,
       date = excluded.date,
       label = excluded.label,
       amount = excluded.amount,
       payer_person_id = excluded.payer_person_id,
       pocket_id = excluded.pocket_id,
       pocket_name = excluded.pocket_name,
       sub_pocket_id = excluded.sub_pocket_id,
       sub_pocket_name = excluded.sub_pocket_name,
       split_method = excluded.split_method,
       nature = excluded.nature,
       source = excluded.source,
       bank_account = excluded.bank_account,
       bank_reference = excluded.bank_reference,
       bank_row_id = excluded.bank_row_id,
       notes = excluded.notes,
       split_amounts_json = excluded.split_amounts_json`,
  ).run(
    expense.id,
    cleanScope,
    expense.month,
    expense.date,
    expense.label,
    round2(expense.amount),
    expense.payerPersonId || "person1",
    expense.pocketId || "unallocated",
    expense.pocketName ?? null,
    expense.subPocketId ?? null,
    expense.subPocketName ?? null,
    expense.splitMethod || "50_50",
    expense.nature || "expense",
    expense.source || "manual",
    expense.bankAccount ?? null,
    expense.bankReference ?? null,
    expense.bankRowId ?? null,
    expense.notes ?? null,
    expense.splitAmounts ? JSON.stringify(expense.splitAmounts) : null,
    createdAt,
  );
  return getTricountExpense(db, cleanScope, expense.id);
};

const recordTombstone = (db, scopeId, itemType, id) => {
  if (!tableExists(db, "tricount_tombstones")) return;
  db.prepare(
    `INSERT INTO tricount_tombstones (user_id, item_type, item_id, deleted_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET
       deleted_at = excluded.deleted_at`,
  ).run(String(scopeId), itemType, String(id), new Date().toISOString());
};

/** Clés de tombstones dérivées des références bancaires (anti-résurrection). */
const bankTombstoneKeys = (item) => {
  const keys = [];
  if (item?.bankRowId) keys.push(`bankrow:${item.bankRowId}`);
  if (item?.bankReference) keys.push(`bankref:${item.bankReference}`);
  return keys;
};

/**
 * Indique si une opération bancaire a déjà été supprimée volontairement.
 * Une dépense ou un revenu importé puis supprimé ne doit pas être recréé par
 * un agent lors d'un passage ultérieur (même référence bancaire).
 */
export const isTricountOperationTombstoned = (
  db,
  scopeId,
  itemType,
  { bankRowId, bankReference } = {},
) => {
  if (!tableExists(db, "tricount_tombstones")) return false;
  const keys = [];
  if (bankRowId) keys.push(`bankrow:${bankRowId}`);
  if (bankReference) keys.push(`bankref:${bankReference}`);
  if (keys.length === 0) return false;
  const normalizedType = itemType === "income" ? "income" : "expense";
  const placeholders = keys.map(() => "?").join(", ");
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM tricount_tombstones
          WHERE user_id = ? AND item_type = ? AND item_id IN (${placeholders})
          LIMIT 1`,
      )
      .get(String(scopeId || ""), normalizedType, ...keys),
  );
};

export const deleteTricountExpense = (db, scopeId, id) => {
  if (!tableExists(db, "tricount_expenses")) return false;
  const existing = getTricountExpense(db, scopeId, id);
  const changes = db
    .prepare("DELETE FROM tricount_expenses WHERE id = ? AND user_id = ?")
    .run(String(id || ""), String(scopeId || "")).changes;
  if (changes > 0) {
    recordTombstone(db, scopeId, "expense", id);
    for (const key of bankTombstoneKeys(existing)) {
      recordTombstone(db, scopeId, "expense", key);
    }
  }
  return changes > 0;
};

export const saveTricountIncome = (db, scopeId, income) => {
  if (!tableExists(db, "tricount_incomes")) {
    throw new Error("Table des revenus budget absente");
  }
  const cleanScope = String(scopeId || "");
  const existing = db
    .prepare("SELECT id, user_id, created_at FROM tricount_incomes WHERE id = ?")
    .get(String(income.id || ""));
  if (existing && existing.user_id !== cleanScope) {
    throw new Error("Ce revenu appartient à un autre espace budgétaire");
  }
  const createdAt =
    income.createdAt ||
    (existing && existing.created_at ? existing.created_at : Date.now());
  db.prepare(
    `INSERT INTO tricount_incomes (
       id, user_id, month, date, label, amount, beneficiary_person_id,
       source, bank_account, bank_reference, bank_row_id, notes, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       month = excluded.month,
       date = excluded.date,
       label = excluded.label,
       amount = excluded.amount,
       beneficiary_person_id = excluded.beneficiary_person_id,
       source = excluded.source,
       bank_account = excluded.bank_account,
       bank_reference = excluded.bank_reference,
       bank_row_id = excluded.bank_row_id,
       notes = excluded.notes`,
  ).run(
    income.id,
    cleanScope,
    income.month,
    income.date,
    income.label,
    round2(income.amount),
    income.beneficiaryPersonId || "person1",
    income.source || "manual",
    income.bankAccount ?? null,
    income.bankReference ?? null,
    income.bankRowId ?? null,
    income.notes ?? null,
    createdAt,
  );
  return getTricountIncome(db, cleanScope, income.id);
};

export const deleteTricountIncome = (db, scopeId, id) => {
  if (!tableExists(db, "tricount_incomes")) return false;
  const existing = getTricountIncome(db, scopeId, id);
  const changes = db
    .prepare("DELETE FROM tricount_incomes WHERE id = ? AND user_id = ?")
    .run(String(id || ""), String(scopeId || "")).changes;
  if (changes > 0) {
    recordTombstone(db, scopeId, "income", id);
    for (const key of bankTombstoneKeys(existing)) {
      recordTombstone(db, scopeId, "income", key);
    }
  }
  return changes > 0;
};

export const saveTricountConfig = (db, scopeId, config) => {
  if (!tableExists(db, "tricount_configs")) {
    throw new Error("Table des configurations budget absente");
  }
  const cleanScope = String(scopeId || "");
  db.prepare(
    `INSERT INTO tricount_configs (
       id, month, user_id, p1_income, p2_income, is_strategy_applied,
       applied_strategy_date, target_savings_rate, notes, member_incomes_json
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       p1_income = excluded.p1_income,
       p2_income = excluded.p2_income,
       is_strategy_applied = excluded.is_strategy_applied,
       applied_strategy_date = excluded.applied_strategy_date,
       target_savings_rate = excluded.target_savings_rate,
       notes = excluded.notes,
       member_incomes_json = excluded.member_incomes_json`,
  ).run(
    `${cleanScope}_${config.month}`,
    config.month,
    cleanScope,
    Number(config.p1Income) || 0,
    Number(config.p2Income) || 0,
    config.isStrategyApplied ? 1 : 0,
    config.appliedStrategyDate || null,
    config.targetSavingsRate == null ? null : Number(config.targetSavingsRate),
    config.notes ?? null,
    config.memberIncomes ? JSON.stringify(config.memberIncomes) : null,
  );
  return getTricountConfig(db, cleanScope, config.month);
};

// ─── Foyer et répartition ──────────────────────────────────────────────────

const slotRank = (slotId) => {
  const match = /^person(\d+)$/.exec(String(slotId || ""));
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

const householdDisplayName = (db, username) => {
  try {
    if (tableExists(db, "user_credentials")) {
      const row = db
        .prepare("SELECT display_name FROM user_credentials WHERE username = ?")
        .get(String(username || ""));
      if (row?.display_name) return row.display_name;
    }
  } catch {
    // Repli sur le nom de profil.
  }
  return username || "Personne 1";
};

/**
 * Détermine les membres du foyer Budget : seul un foyer explicite en base
 * (Budget & Stratégie) active le mode couple/famille. Hors foyer explicite,
 * le profil reste en mode solo, comme dans l'interface ; une stratégie
 * d'épargne ne peut pas créer un foyer fictif.
 */
export const resolveHousehold = (db, username, strategy = null) => {
  void strategy;
  if (
    tableExists(db, "budget_household_members") &&
    tableExists(db, "budget_households")
  ) {
    try {
      const membership = db
        .prepare(
          `SELECT m.household_id, h.mode
             FROM budget_household_members m
             JOIN budget_households h ON h.id = m.household_id
            WHERE m.username = ?`,
        )
        .get(String(username || ""));
      if (membership) {
        const rows = listBudgetHouseholdMembers(db, membership.household_id);
        const members = rows
          .filter((row) => row.username)
          .sort((a, b) => slotRank(a.slot_id) - slotRank(b.slot_id))
          .map((row, index) => ({
            id: row.slot_id || `person${index + 1}`,
            name: row.display_name || row.username,
            username: row.username,
          }));
        if (members.length > 0) {
          return {
            enabled: true,
            mode: membership.mode === "family" ? "family" : "couple",
            members,
          };
        }
      }
    } catch {
      // Repli sur le mode solo.
    }
  }
  return normalizeHousehold({
    enabled: false,
    person1: { id: "person1", name: householdDisplayName(db, username) },
  });
};

const normalizeHousehold = (household) => {
  const enabled = household.enabled !== false;
  const rawMembers =
    Array.isArray(household.members) && household.members.length > 0
      ? household.members
      : [household.person1, household.person2].filter(Boolean);
  const seen = new Set();
  const members = [];
  for (const person of rawMembers) {
    if (!person || !person.id || seen.has(String(person.id))) continue;
    seen.add(String(person.id));
    members.push({
      id: String(person.id),
      name: person.displayName || person.name || String(person.id),
    });
  }
  if (!enabled) {
    const primary =
      members.find((member) => member.id === "person1") ||
      members[0] || { id: "person1", name: "Personne 1" };
    return { enabled: false, mode: "solo", members: [primary] };
  }
  if (members.length === 0) {
    members.push({ id: "person1", name: "Personne 1" });
  }
  return {
    enabled: true,
    mode: household.mode || (members.length > 2 ? "family" : "couple"),
    members,
  };
};

const splitTargetFromMethod = (method, members) => {
  const raw = String(method || "");
  if (!raw.startsWith("100_")) return null;
  const target = raw.slice(4);
  return target && members.some((member) => member.id === target) ? target : null;
};

const isFixedSplitMethod = (method) =>
  method === "custom" || method === "fixed";

/**
 * Calcule l'équilibre du mois (payé, dû, solde, virements de règlement).
 * Reproduit la logique exacte de `calculateTricountBalance` côté interface.
 */
export const calculateBalance = ({
  expenses = [],
  household,
  memberIncomes = null,
  p1Income = 0,
  p2Income = 0,
} = {}) => {
  const members = household?.members?.length
    ? household.members
    : [{ id: "person1", name: "Personne 1" }];
  const memberIds = members.map((member) => member.id);
  const firstId = memberIds[0];

  if (!household?.enabled) {
    const totalCents = expenses.reduce(
      (sum, expense) => sum + safeToCents(expense.amount),
      0n,
    );
    return {
      totalSpent: fromCents(totalCents),
      totalP1Paid: fromCents(totalCents),
      totalP2Paid: 0,
      p1ShouldPay: fromCents(totalCents),
      p2ShouldPay: 0,
      debtor: "none",
      creditor: "none",
      transferAmount: 0,
      sharedExpensesCount: 0,
      p1PersonalSpent: fromCents(totalCents),
      p2PersonalSpent: 0,
      members: [
        {
          personId: firstId,
          name: members[0]?.name || firstId,
          paid: fromCents(totalCents),
          shouldPay: fromCents(totalCents),
          balance: 0,
          personalSpent: fromCents(totalCents),
        },
      ],
      settlements: [],
    };
  }

  const p1Id = memberIds.includes("person1") ? "person1" : firstId;
  const p2Id =
    memberIds.includes("person2") &&
    memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
      ? "person2"
      : memberIds.find((id) => id !== p1Id) || p1Id;
  const isMulti = memberIds.length > 2;

  const emptyMap = () => {
    const map = {};
    for (const id of memberIds) map[id] = 0n;
    return map;
  };
  const paid = emptyMap();
  const shouldPay = emptyMap();
  const personalSpent = emptyMap();
  const incomeCents = emptyMap();

  if (memberIncomes && typeof memberIncomes === "object") {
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
  for (const expense of expenses) {
    const amountCents = safeToCents(expense.amount);
    let payerId = memberIds.includes(expense.payerPersonId)
      ? expense.payerPersonId
      : expense.payerPersonId === "person1"
        ? p1Id
        : memberIds.includes("person2")
          ? "person2"
          : firstId;
    if (!memberIds.includes(payerId)) payerId = firstId;
    paid[payerId] += amountCents;

    const target = splitTargetFromMethod(expense.splitMethod, members);
    if (target) {
      shouldPay[target] += amountCents;
      personalSpent[target] += amountCents;
      continue;
    }

    const fixedAmounts = expense.splitAmounts;
    const hasFixedAmounts =
      fixedAmounts &&
      typeof fixedAmounts === "object" &&
      Object.keys(fixedAmounts).length > 0;
    if (isFixedSplitMethod(expense.splitMethod) || hasFixedAmounts) {
      let fixedTotal = 0n;
      const shares = {};
      for (const id of memberIds) {
        const share = safeToCents(fixedAmounts?.[id] ?? 0);
        shares[id] = share;
        fixedTotal += share;
      }
      if (fixedTotal > 0n) {
        sharedExpensesCount += 1;
        for (const id of memberIds) shouldPay[id] += shares[id];
        continue;
      }
      sharedExpensesCount += 1;
      const equal = allocateCents(
        amountCents,
        memberIds.map(() => 1n),
      );
      memberIds.forEach((id, index) => {
        shouldPay[id] += equal[index];
      });
      continue;
    }

    if (expense.splitMethod === "proportional") {
      sharedExpensesCount += 1;
      if (totalIncomeCents <= 0n) {
        if (memberIds.length === 2) {
          shouldPay[memberIds[1]] += amountCents;
        } else {
          const equal = allocateCents(
            amountCents,
            memberIds.map(() => 1n),
          );
          memberIds.forEach((id, index) => {
            shouldPay[id] += equal[index];
          });
        }
      } else {
        const shares = allocateCents(
          amountCents,
          memberIds.map((id) => incomeCents[id] || 0n),
        );
        memberIds.forEach((id, index) => {
          shouldPay[id] += shares[index];
        });
      }
    } else {
      sharedExpensesCount += 1;
      const equal = allocateCents(
        amountCents,
        memberIds.map(() => 1n),
      );
      memberIds.forEach((id, index) => {
        shouldPay[id] += equal[index];
      });
    }
  }

  const net = emptyMap();
  for (const id of memberIds) net[id] = paid[id] - shouldPay[id];

  const debtors = memberIds
    .filter((id) => net[id] < 0n)
    .map((id) => ({ id, amount: -net[id] }))
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  const creditors = memberIds
    .filter((id) => net[id] > 0n)
    .map((id) => ({ id, amount: net[id] }))
    .sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  const settlements = [];
  let debtorIndex = 0;
  let creditorIndex = 0;
  while (debtorIndex < debtors.length && creditorIndex < creditors.length) {
    const debtor = debtors[debtorIndex];
    const creditor = creditors[creditorIndex];
    const amount = debtor.amount < creditor.amount ? debtor.amount : creditor.amount;
    if (amount > 0n) {
      settlements.push({
        from: debtor.id,
        to: creditor.id,
        amountCents: amount,
      });
    }
    debtor.amount -= amount;
    creditor.amount -= amount;
    if (debtor.amount === 0n) debtorIndex += 1;
    if (creditor.amount === 0n) creditorIndex += 1;
  }

  const p1NetCents = net[p1Id] || 0n;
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

  return {
    totalSpent: fromCents(
      expenses.reduce((sum, expense) => sum + safeToCents(expense.amount), 0n),
    ),
    totalP1Paid: fromCents(paid[p1Id] || 0n),
    totalP2Paid: fromCents(paid[p2Id] || 0n),
    p1ShouldPay: fromCents(shouldPay[p1Id] || 0n),
    p2ShouldPay: fromCents(shouldPay[p2Id] || 0n),
    debtor,
    creditor,
    transferAmount: fromCents(transferAmountCents),
    sharedExpensesCount,
    p1PersonalSpent: fromCents(personalSpent[p1Id] || 0n),
    p2PersonalSpent: fromCents(personalSpent[p2Id] || 0n),
    members: memberIds.map((id) => ({
      personId: id,
      name: members.find((member) => member.id === id)?.name || id,
      paid: fromCents(paid[id] || 0n),
      shouldPay: fromCents(shouldPay[id] || 0n),
      balance: fromCents(net[id] || 0n),
      personalSpent: fromCents(personalSpent[id] || 0n),
    })),
    settlements: settlements.map((settlement) => ({
      from: settlement.from,
      to: settlement.to,
      amount: fromCents(settlement.amountCents),
    })),
  };
};

const pocketPlacement = (pocket) => {
  if (!pocket) return false;
  if (pocket.pocketType === "expense") return false;
  if (pocket.pocketType === "placement") return true;
  return pocket.category !== "fixed_expense";
};

export const isPlacementExpense = (expense, strategy = null) => {
  if (!expense || expense.source === "settlement") return false;
  const pocket = (strategy?.pockets || []).find(
    (entry) => entry.id === expense.pocketId,
  );
  return pocketPlacement(pocket) || expense.nature === "placement";
};

const monthlyIncomeTotalCents = (strategy) => {
  let total = 0n;
  for (const income of strategy?.incomes || []) {
    const amount = Number(income.amount) || 0;
    const monthly = income.frequency === "yearly" ? amount / 12 : amount;
    total += safeToCents(monthly);
  }
  return total;
};

const plannedPocketCents = (pocket, referenceIncomeCents) =>
  pocketMonthlyCents(pocket, referenceIncomeCents);

const incomeByMemberFromMonth = (incomes, household, config) => {
  const members = household.members || [];
  const memberIds = members.map((member) => member.id);
  const firstId = memberIds[0];
  const result = {};
  for (const id of memberIds) result[id] = 0;

  if (incomes.length > 0) {
    if (!household.enabled) {
      result[firstId] = incomes.reduce(
        (sum, income) => sum + (Number(income.amount) || 0),
        0,
      );
    } else {
      let shared = 0;
      for (const income of incomes) {
        const amount = Number(income.amount) || 0;
        const beneficiary = income.beneficiaryPersonId || "person1";
        if (beneficiary === "shared") shared += amount;
        else if (memberIds.includes(beneficiary)) result[beneficiary] += amount;
        else shared += amount;
      }
      if (shared > 0) {
        const shares = allocateCents(
          safeToCents(shared),
          memberIds.map(() => 1n),
        );
        memberIds.forEach((id, index) => {
          result[id] += fromCents(shares[index]);
        });
      }
    }
  } else if (config?.memberIncomes && typeof config.memberIncomes === "object") {
    for (const id of memberIds) {
      result[id] = Number(config.memberIncomes[id]) || 0;
    }
  } else if (config && (config.p1Income || config.p2Income)) {
    if (!household.enabled) {
      result[firstId] = Number(config.p1Income) || 0;
    } else {
      const p1Id = memberIds.includes("person1") ? "person1" : firstId;
      const p2Id =
        memberIds.includes("person2") && memberIds.indexOf("person2") !== memberIds.indexOf(p1Id)
          ? "person2"
          : memberIds.find((id) => id !== p1Id) || p1Id;
      result[p1Id] = Number(config.p1Income) || 0;
      result[p2Id] = Number(config.p2Income) || 0;
    }
  }
  for (const id of memberIds) {
    result[id] = round2(result[id] || 0);
  }
  return result;
};

/**
 * Résumé complet d'un mois de budget : configuration, opérations, équilibre
 * du foyer, comparaison des poches et règlement proposé.
 */
export const computeMonthSummary = ({
  db,
  username,
  scopeId,
  month,
  strategy = null,
}) => {
  const data = readTricountData(db, scopeId, { month });
  const config =
    data.configs[month] || {
      month,
      p1Income: 0,
      p2Income: 0,
      isStrategyApplied: false,
    };
  const household = resolveHousehold(db, username, strategy);
  const memberIncomes = incomeByMemberFromMonth(data.incomes, household, config);
  const balance = calculateBalance({
    expenses: data.expenses,
    household,
    memberIncomes,
    p1Income: config.p1Income,
    p2Income: config.p2Income,
  });

  const sumCents = (list) =>
    list.reduce((sum, entry) => sum + safeToCents(entry.amount), 0n);
  const budgetExpenses = data.expenses.filter(
    (expense) => expense.source !== "settlement",
  );
  const settlementExpenses = data.expenses.filter(
    (expense) => expense.source === "settlement",
  );
  const livingExpenses = budgetExpenses.filter(
    (expense) => !isPlacementExpense(expense, strategy),
  );
  const placementExpenses = budgetExpenses.filter((expense) =>
    isPlacementExpense(expense, strategy),
  );
  const livingTotalCents = sumCents(livingExpenses);
  const placementsTotalCents = sumCents(placementExpenses);
  const settlementsTotalCents = sumCents(settlementExpenses);
  const incomesTotalCents = sumCents(data.incomes);

  // Épargne réelle = revenus - dépenses de vie. Les placements sont des
  // affectations de cette épargne et les règlements sont neutres.
  const realSavingsCents = incomesTotalCents - livingTotalCents;
  const unplacedSavingsCents = realSavingsCents - placementsTotalCents;
  const realSavingsRate =
    incomesTotalCents > 0n
      ? Number(
          (realSavingsCents * 2000n + incomesTotalCents) /
            (2n * incomesTotalCents),
        ) / 10
      : 0;

  const strategyIncomeCents = monthlyIncomeTotalCents(strategy);
  const referenceIncomeCents =
    strategyIncomeCents > 0n
      ? strategyIncomeCents
      : incomesTotalCents > 0n
        ? incomesTotalCents
        : 0n;

  const pocketsList = (strategy?.pockets || []).filter(Boolean);
  const knownPocketIds = new Set(pocketsList.map((pocket) => pocket.id));
  const comparisonStatus = (diffCents) => {
    const absDiff = diffCents < 0n ? -diffCents : diffCents;
    return absDiff < 50n
      ? "exact"
      : diffCents > 0n
        ? "under_budget"
        : "over_budget";
  };
  const sumByPocket = (list, pocketId) =>
    list
      .filter((expense) => expense.pocketId === pocketId)
      .reduce((sum, expense) => sum + safeToCents(expense.amount), 0n);

  const expenseComparisons = pocketsList
    .filter((pocket) => !pocketPlacement(pocket))
    .map((pocket) => {
      const plannedCents = plannedPocketCents(pocket, referenceIncomeCents);
      const spentCents = sumByPocket(livingExpenses, pocket.id);
      const diffCents = plannedCents - spentCents;
      return {
        pocketId: pocket.id,
        pocketName: pocket.name,
        category: pocket.category,
        pocketType: "expense",
        color: pocket.color,
        ownership: pocket.ownership,
        plannedAmount: fromCents(plannedCents),
        realSpent: fromCents(spentCents),
        difference: fromCents(diffCents),
        status: comparisonStatus(diffCents),
      };
    });

  const unallocatedLivingCents = livingExpenses
    .filter(
      (expense) =>
        !expense.pocketId ||
        expense.pocketId === "unallocated" ||
        !knownPocketIds.has(expense.pocketId),
    )
    .reduce((sum, expense) => sum + safeToCents(expense.amount), 0n);
  if (unallocatedLivingCents > 0n) {
    expenseComparisons.push({
      pocketId: "unallocated",
      pocketName: "Autres dépenses / Non classé",
      category: "other",
      pocketType: "expense",
      color: "#94a3b8",
      plannedAmount: 0,
      realSpent: fromCents(unallocatedLivingCents),
      difference: fromCents(-unallocatedLivingCents),
      status: "over_budget",
    });
  }

  const placementComparisons = pocketsList
    .filter((pocket) => pocketPlacement(pocket))
    .map((pocket) => {
      const plannedCents = plannedPocketCents(pocket, referenceIncomeCents);
      const placedCents = sumByPocket(placementExpenses, pocket.id);
      const diffCents = plannedCents - placedCents;
      return {
        pocketId: pocket.id,
        pocketName: pocket.name,
        category: pocket.category,
        pocketType: "placement",
        color: pocket.color,
        ownership: pocket.ownership,
        plannedAmount: fromCents(plannedCents),
        allocatedFromReal: fromCents(plannedCents),
        realSpent: fromCents(placedCents),
        difference: fromCents(diffCents),
        remainingToPlace: fromCents(diffCents > 0n ? diffCents : 0n),
        status: comparisonStatus(diffCents),
      };
    });

  const unclassifiedPlacedCents = placementExpenses
    .filter(
      (expense) =>
        !expense.pocketId ||
        expense.pocketId === "unallocated" ||
        !knownPocketIds.has(expense.pocketId),
    )
    .reduce((sum, expense) => sum + safeToCents(expense.amount), 0n);
  if (unclassifiedPlacedCents > 0n) {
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
    });
  }

  const pocketComparisons = [
    ...expenseComparisons,
    ...placementComparisons,
  ];

  return {
    month,
    currency: "EUR",
    household: {
      mode: household.mode,
      enabled: household.enabled,
      members: household.members,
    },
    config,
    totals: {
      expensesCount: livingExpenses.length,
      expensesTotal: fromCents(livingTotalCents),
      livingExpensesTotal: fromCents(livingTotalCents),
      placementsCount: placementExpenses.length,
      placementsTotal: fromCents(placementsTotalCents),
      settlementsCount: settlementExpenses.length,
      settlementsTotal: fromCents(settlementsTotalCents),
      incomesCount: data.incomes.length,
      incomesTotal: fromCents(incomesTotalCents),
      balance: fromCents(unplacedSavingsCents),
      incomeByMember: memberIncomes,
      plannedIncome: fromCents(strategyIncomeCents),
    },
    realSavingsAmount: fromCents(realSavingsCents),
    realSavingsRate,
    unplacedSavings: fromCents(unplacedSavingsCents),
    totalPlacements: fromCents(placementsTotalCents),
    targetSavingsRate: config.targetSavingsRate ?? null,
    balance,
    settlement: {
      debtor: balance.debtor,
      creditor: balance.creditor,
      amount: balance.transferAmount,
      settlements: balance.settlements,
    },
    pockets: pocketComparisons,
    pocketComparisons,
    expenseComparisons,
    placementComparisons,
    expenses: data.expenses,
    incomes: data.incomes,
  };
};

export const buildSettlementExpense = ({
  month,
  date,
  amount,
  debtor,
  creditor,
  pocketId = "unallocated",
  pocketName = "Autre / Non classé",
  subPocketId = null,
  subPocketName = null,
  label = "Règlement de l'équilibre Tricount",
  notes = null,
  createdAt = Date.now(),
}) => {
  const amountCents = safeToCents(amount);
  if (amountCents <= 0n) return null;
  if (!debtor || !creditor || debtor === creditor) return null;
  return {
    id: `exp-settle-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    month,
    date,
    label,
    amount: fromCents(amountCents),
    payerPersonId: debtor,
    pocketId,
    pocketName,
    subPocketId,
    subPocketName,
    nature: "expense",
    splitMethod: `100_${creditor}`,
    source: "settlement",
    notes,
    createdAt,
  };
};

export default {
  isValidMonth,
  isValidDate,
  currentMonth,
  readTricountData,
  getTricountExpense,
  getTricountIncome,
  getTricountConfig,
  saveTricountExpense,
  deleteTricountExpense,
  saveTricountIncome,
  deleteTricountIncome,
  saveTricountConfig,
  resolveHousehold,
  calculateBalance,
  isPlacementExpense,
  computeMonthSummary,
  buildSettlementExpense,
};
