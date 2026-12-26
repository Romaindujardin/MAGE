// Tests d'intégration du serveur MCP complet : portées lecture/écriture,
// outils comptes, transactions, positions, budget/Tricount, épargne, immobilier,
// prêts, synchronisation et paramètres. Aucun appel réseau externe n'est fait :
// les positions utilisent un prix manuel et les déclencheurs sont lancés sur
// des comptes sans données distantes.
import "./shims";
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "./shims";

const base = TEST_SERVER.baseUrl;
const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const postJson = (
  pathname: string,
  payload: unknown,
  headers: Record<string, string> = {},
) =>
  fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });

const callTool = async (
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) => {
  const response = await postJson(
    "/api/mcp",
    {
      jsonrpc: "2.0",
      id: Math.random(),
      method: "tools/call",
      params: { name, arguments: args },
    },
    { Authorization: `Bearer ${token}` },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as any;
  if (body.error) {
    throw new Error(
      `Outil ${name} en erreur ${body.error.code}: ${body.error.message}`,
    );
  }
  return JSON.parse(body.result.content[0].text as string);
};

const expectToolError = async (
  token: string,
  name: string,
  args: Record<string, unknown>,
  code: number,
) => {
  const response = await postJson(
    "/api/mcp",
    {
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name, arguments: args },
    },
    { Authorization: `Bearer ${token}` },
  );
  const body = (await response.json()) as any;
  expect(body.error?.code).toBe(code);
  return body.error;
};

const createToken = async (
  cookie: string,
  body: Record<string, unknown>,
): Promise<{ token: string; scopes: string[] }> => {
  const response = await postJson("/api/tokens", body, { Cookie: cookie });
  expect(response.status).toBe(201);
  const json = (await response.json()) as any;
  return { token: json.token, scopes: json.apiToken.scopes };
};

describe("MCP complet : portées et outils lecture/écriture", () => {
  it("un jeton créé sans portées reste en lecture seule", async () => {
    const user = `McpDefault_${suffix}`;
    const cookie = await ensureTestSession(user);
    const defaultToken = await createToken(cookie, { name: "Défaut" });
    expect(defaultToken.scopes).toEqual([
      "read:profile",
      "read:accounts",
      "read:holdings",
      "read:transactions",
      "read:budget",
      "read:savings",
      "read:properties",
      "read:loans",
      "read:market",
      "read:crypto",
      "read:connections",
      "read:settings",
    ]);
    expect(defaultToken.scopes).not.toContain("write:budget");
    expect(defaultToken.scopes).not.toContain("sync:trigger");

    const list = await postJson(
      "/api/mcp",
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { Authorization: `Bearer ${defaultToken.token}` },
    );
    const names = ((await list.json()) as any).result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(names).toContain("get_budget_month");
    expect(names).toContain("get_savings_strategy");
    expect(names).toContain("list_crypto_accounts");
    expect(names).toContain("get_user_settings");
    expect(names).not.toContain("add_budget_expense");
    expect(names).not.toContain("create_savings_pocket");
    expect(names).not.toContain("trigger_crypto_sync");
  });

  it("suit un cycle complet compte, budget, épargne, immobilier et prêt", async () => {
    const user = `McpWrite_${suffix}`;
    const cookie = await ensureTestSession(user);
    const coOwner = `McpCoOwner_${suffix}`;
    const coOwnerCookie = await ensureTestSession(coOwner);

    const allScopes = (
      (await (await fetch(`${base}/api/tokens`, {
        headers: { Cookie: cookie },
      })).json()) as { scopes: string[] }
    ).scopes;
    const { token } = await createToken(cookie, {
      name: "Agent complet",
      scopes: allScopes,
    });

    const list = await postJson(
      "/api/mcp",
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { Authorization: `Bearer ${token}` },
    );
    const names = ((await list.json()) as any).result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    for (const name of [
      "create_account",
      "add_transaction",
      "upsert_holding",
      "add_budget_expense",
      "settle_budget_month",
      "create_savings_pocket",
      "simulate_savings_projection",
      "create_property",
      "estimate_property_value",
      "create_loan",
      "trigger_bank_sync",
      "trigger_market_refresh",
      "trigger_crypto_sync",
      "update_user_settings",
      "get_etf_breakdown",
      "search_market",
      "create_budget_household",
      "invite_budget_household_member",
      "respond_budget_household_invitation",
      "leave_budget_household",
    ]) {
      expect(names).toContain(name);
    }

    // ── Foyer Budget & Stratégie explicite (couple) ───────────────────────
    // Hors foyer explicite, un profil reste en mode solo.
    const soloMonth = await callTool(token, "get_budget_month", {
      month: "2026-03",
    });
    expect(soloMonth.household.enabled).toBe(false);
    expect(soloMonth.household.mode).toBe("solo");

    const householdCreated = await callTool(token, "create_budget_household", {
      mode: "couple",
      invite: [coOwner],
      name: "Foyer agent",
    });
    expect(householdCreated.household.enabled).toBeUndefined();
    expect(householdCreated.household.mode).toBe("couple");
    expect(householdCreated.household.members).toHaveLength(1);
    const invitation = householdCreated.household.invitations.find(
      (entry: any) => entry.username === coOwner,
    );
    expect(invitation).toBeTruthy();

    const coOwnerToken = await createToken(coOwnerCookie, {
      name: "Agent foyer",
      scopes: ["read:budget", "write:budget"],
    });
    const accepted = await callTool(
      coOwnerToken.token,
      "respond_budget_household_invitation",
      { invitationId: invitation.id, accept: true },
    );
    expect(accepted.household.members).toHaveLength(2);
    const householdState = await callTool(token, "get_budget_household");
    expect(householdState.household.members).toHaveLength(2);
    expect(householdState.household.members[0].username).toBe(user);
    expect(householdState.household.members[1].username).toBe(coOwner);

    // ── Comptes, relevés, parts et transactions ───────────────────────────
    const createdAccount = await callTool(token, "create_account", {
      name: "Compte courant agent",
      type: "CHECKING",
      currency: "EUR",
      balance: 1000,
    });
    const accountId = createdAccount.account.id as string;
    expect(createdAccount.account.balance).toBe(1000);

    const secondAccount = await callTool(token, "create_account", {
      name: "Livret agent",
      type: "SAVINGS",
      balance: 500,
    });
    expect(secondAccount.account.type).toBe("SAVINGS");

    await callTool(token, "update_account", {
      accountId,
      name: "Compte courant agent (renommé)",
    });
    const detail = await callTool(token, "get_account", { accountId });
    expect(detail.account.name).toBe("Compte courant agent (renommé)");
    expect(detail.snapshots.length).toBeGreaterThanOrEqual(1);

    await callTool(token, "add_balance_snapshot", {
      accountId,
      balance: 1234.56,
      date: "2026-03-15",
    });
    const history = await callTool(token, "get_account_balance_history", {
      accountId,
      from: "2026-03-01",
      to: "2026-03-31",
    });
    expect(history.snapshots).toHaveLength(1);
    expect(history.snapshots[0].balance).toBe(1234.56);

    const ownership = await callTool(token, "set_account_ownership", {
      accountId,
      shares: [{ ownerName: coOwner, sharePercent: 30 }],
    });
    expect(ownership.ownerships).toHaveLength(1);
    expect(ownership.ownerships[0].ownerName).toBe(coOwner);

    const addedTx = await callTool(token, "add_transaction", {
      accountId,
      date: "2026-03-10",
      amount: -42.5,
      label: "Boulangerie",
      externalId: "ext-agent-1",
    });
    expect(addedTx.created).toBe(true);
    expect(addedTx.transaction.amount).toBe(-42.5);
    const replayTx = await callTool(token, "add_transaction", {
      accountId,
      date: "2026-03-10",
      amount: -42.5,
      label: "Boulangerie",
      externalId: "ext-agent-1",
    });
    expect(replayTx.created).toBe(false);
    expect(replayTx.transaction.id).toBe(addedTx.transaction.id);

    const listedTx = await callTool(token, "list_account_transactions", {
      accountId,
    });
    expect(listedTx.transactions).toHaveLength(1);
    const allTx = await callTool(token, "list_transactions", {
      accountId,
      limit: 10,
    });
    expect(allTx).toHaveLength(1);
    await callTool(token, "delete_transaction", {
      transactionId: addedTx.transaction.id,
    });
    const afterDelete = await callTool(token, "list_account_transactions", {
      accountId,
    });
    expect(afterDelete.transactions).toHaveLength(0);

    // ── Positions d'investissement (prix manuel, aucun appel réseau) ──────
    const pea = await callTool(token, "create_account", {
      name: "PEA agent",
      type: "PEA",
      balance: 0,
    });
    const peaId = pea.account.id as string;
    const holding = await callTool(token, "upsert_holding", {
      accountId: peaId,
      ticker: "TEST.PA",
      name: "ETF Test",
      quantity: 2,
      costBasis: 8,
      price: 10,
      currency: "EUR",
    });
    expect(holding.holding.value).toBe(20);
    expect(holding.account.balance).toBe(20);
    const positions = await callTool(token, "list_holdings", {
      accountId: peaId,
    });
    expect(positions).toHaveLength(1);
    const accountHoldings = await callTool(token, "list_account_holdings", {
      accountId: peaId,
    });
    expect(accountHoldings.holdings[0].ticker).toBe("TEST.PA");
    await callTool(token, "delete_holding", {
      accountId: peaId,
      holdingId: holding.holding.id,
    });
    expect(
      (await callTool(token, "list_holdings", { accountId: peaId })).length,
    ).toBe(0);

    // ── Stratégie d'épargne et poches ─────────────────────────────────────
    const strategy = await callTool(token, "get_savings_strategy");
    expect(strategy.strategy).toBeNull();

    await callTool(token, "set_savings_strategy", {
      strategy: {
        incomes: [
          { label: "Salaire Alice", amount: 3000, frequency: "monthly" },
          { label: "Salaire Bruno", amount: 1000, frequency: "monthly" },
        ],
        pockets: [],
        horizonYears: 10,
      },
    });
    const courses = await callTool(token, "create_savings_pocket", {
      name: "Courses",
      category: "fixed_expense",
      allocationType: "fixed",
      allocationValue: 400,
    });
    expect(courses.pocket.pocketType).toBe("expense");
    const holidays = await callTool(token, "create_savings_pocket", {
      name: "Vacances",
      category: "savings_goal",
      allocationType: "percent",
      allocationValue: 10,
      currentAmount: 500,
      targetAmount: 2000,
      expectedReturnRate: 3,
    });
    expect(holidays.pocket.pocketType).toBe("placement");
    expect(holidays.pocket.id).toMatch(/^poc-/);

    const updatedHolidays = await callTool(token, "update_savings_pocket", {
      pocketId: holidays.pocket.id,
      targetAmount: 2500,
      notes: "Objectif révisé",
    });
    expect(updatedHolidays.pocket.targetAmount).toBe(2500);

    const summary = await callTool(token, "get_savings_summary");
    expect(summary.hasStrategy).toBe(true);
    expect(summary.strategy.pockets).toHaveLength(2);

    const projection = await callTool(token, "simulate_savings_projection", {
      horizonYears: 1,
    });
    // Les poches de dépenses de vie (Courses) ne génèrent pas de capital.
    expect(projection.pockets).toHaveLength(1);
    const holidayProjection = projection.pockets.find(
      (pocket: any) => pocket.pocketId === holidays.pocket.id,
    );
    expect(holidayProjection.monthlyAmount).toBe(400);
    expect(holidayProjection.monthsToTarget).not.toBeNull();
    expect(projection.totals.monthlyContribution).toBe(400);
    expect(projection.totals.projected).toBeGreaterThan(500 + 12 * 400);

    // Stratégie mensuelle personnalisée puis retour à la globale.
    const globalForMonth = await callTool(token, "get_savings_month", {
      month: "2026-04",
    });
    expect(globalForMonth.isCustom).toBe(false);
    await callTool(token, "set_savings_month_strategy", {
      month: "2026-04",
      strategy: {
        ...globalForMonth.strategy,
        horizonYears: 5,
      },
    });
    const customMonth = await callTool(token, "get_savings_month", {
      month: "2026-04",
    });
    expect(customMonth.isCustom).toBe(true);
    expect(customMonth.strategy.horizonYears).toBe(5);
    // Cascade : le mois suivant hérite du mois personnalisé le plus récent.
    const inheritedMonth = await callTool(token, "get_savings_month", {
      month: "2026-05",
    });
    expect(inheritedMonth.isCustom).toBe(false);
    expect(inheritedMonth.inheritedFrom).toBe("2026-04");
    expect(inheritedMonth.strategy.horizonYears).toBe(5);
    const months = await callTool(token, "list_savings_months");
    expect(months.months).toContain("2026-04");
    await callTool(token, "delete_savings_month_strategy", {
      month: "2026-04",
    });
    expect(
      (
        await callTool(token, "get_savings_month", { month: "2026-04" })
      ).isCustom,
    ).toBe(false);
    const backToGlobal = await callTool(token, "get_savings_month", {
      month: "2026-05",
    });
    expect(backToGlobal.inheritedFrom).toBeNull();
    expect(backToGlobal.strategy.horizonYears).toBe(10);

    // ── Budget / Tricount : dépenses, revenus, équilibre, règlement ───────
    const month = "2026-03";
    const expense1 = await callTool(token, "add_budget_expense", {
      label: "Courses du mois",
      amount: 100,
      month,
      payerPersonId: "person1",
      pocketId: courses.pocket.id,
      splitMethod: "50_50",
      bankRowId: "bank-row-1",
    });
    expect(expense1.created).toBe(true);
    expect(expense1.expense.pocketName).toBe("Courses");
    expect(expense1.expense.date).toBe("2026-03-01");

    const replayExpense = await callTool(token, "add_budget_expense", {
      label: "Courses du mois",
      amount: 100,
      month,
      payerPersonId: "person1",
      pocketId: courses.pocket.id,
      bankRowId: "bank-row-1",
    });
    expect(replayExpense.created).toBe(false);
    expect(replayExpense.expense.id).toBe(expense1.expense.id);

    const expense2 = await callTool(token, "add_budget_expense", {
      label: "Restaurant",
      amount: 40,
      date: "2026-03-20",
      payerPersonId: "person2",
      splitMethod: "50_50",
    });
    await callTool(token, "update_budget_expense", {
      id: expense2.expense.id,
      notes: "Payé par Bruno",
    });
    expect(
      (await callTool(token, "list_budget_expenses", { month })).length,
    ).toBe(2);

    const tempExpense = await callTool(token, "add_budget_expense", {
      label: "À supprimer",
      amount: 12,
      month,
    });
    await callTool(token, "delete_budget_expense", {
      id: tempExpense.expense.id,
    });
    expect(
      (await callTool(token, "list_budget_expenses", { month })).length,
    ).toBe(2);

    const income = await callTool(token, "add_budget_income", {
      label: "Salaire Alice",
      amount: 3000,
      month,
      beneficiaryPersonId: "person1",
      bankReference: "payroll-2026-03",
    });
    expect(income.created).toBe(true);
    const replayIncome = await callTool(token, "add_budget_income", {
      label: "Salaire Alice",
      amount: 3000,
      month,
      bankReference: "payroll-2026-03",
    });
    expect(replayIncome.created).toBe(false);
    await callTool(token, "update_budget_income", {
      id: income.income.id,
      notes: "Mars",
    });
    expect(
      (await callTool(token, "list_budget_incomes", { month })).length,
    ).toBe(1);

    const quickSummary = await callTool(token, "get_budget_summary", { month });
    expect(quickSummary.expenses.count).toBe(2);
    expect(quickSummary.expenses.total).toBe(140);
    expect(quickSummary.incomes.total).toBe(3000);
    expect(quickSummary.balance).toBe(2860);

    const monthSummary = await callTool(token, "get_budget_month", { month });
    expect(monthSummary.household.enabled).toBe(true);
    expect(monthSummary.household.mode).toBe("couple");
    expect(monthSummary.household.members).toHaveLength(2);
    expect(monthSummary.balance.debtor).toBe("person2");
    expect(monthSummary.balance.creditor).toBe("person1");
    expect(monthSummary.balance.transferAmount).toBe(30);
    expect(monthSummary.totals.expensesTotal).toBe(140);
    expect(monthSummary.realSavingsAmount).toBe(2860);
    expect(monthSummary.realSavingsRate).toBe(95.3);
    expect(monthSummary.unplacedSavings).toBe(2860);
    const coursesPocket = monthSummary.pockets.find(
      (pocket: any) => pocket.pocketId === courses.pocket.id,
    );
    expect(coursesPocket.plannedAmount).toBe(400);
    expect(coursesPocket.realSpent).toBe(100);
    expect(coursesPocket.status).toBe("under_budget");
    const holidaysPocket = monthSummary.placementComparisons.find(
      (pocket: any) => pocket.pocketId === holidays.pocket.id,
    );
    expect(holidaysPocket.pocketType).toBe("placement");
    expect(holidaysPocket.plannedAmount).toBe(400);
    expect(holidaysPocket.realSpent).toBe(0);
    expect(holidaysPocket.remainingToPlace).toBe(400);

    const config = await callTool(token, "set_budget_config", {
      month,
      p1Income: 3000,
      p2Income: 1000,
      notes: "Budget de mars",
    });
    expect(config.config.p1Income).toBe(3000);
    expect(
      (await callTool(token, "get_budget_config", { month })).config.notes,
    ).toBe("Budget de mars");

    const settlement = await callTool(token, "settle_budget_month", { month });
    expect(settlement.settled).toBe(true);
    expect(settlement.settlements).toHaveLength(1);
    expect(settlement.settlements[0].from).toBe("person2");
    expect(settlement.settlements[0].to).toBe("person1");
    expect(settlement.settlements[0].amount).toBe(30);
    expect(settlement.expenses).toHaveLength(1);
    expect(settlement.expense.source).toBe("settlement");
    expect(settlement.expense.splitMethod).toBe("100_person1");
    expect(settlement.expense.payerPersonId).toBe("person2");
    expect(settlement.balanceAfter.transferAmount).toBe(0);
    const settledMonth = await callTool(token, "get_budget_month", { month });
    expect(settledMonth.balance.transferAmount).toBe(0);
    expect(settledMonth.totals.settlementsTotal).toBe(30);
    // Le règlement est neutre : il ne dégrade ni les dépenses ni le solde.
    expect(settledMonth.totals.expensesTotal).toBe(140);
    expect(settledMonth.realSavingsAmount).toBe(2860);
    expect(settledMonth.unplacedSavings).toBe(2860);
    expect(settledMonth.totals.balance).toBe(2860);

    const postSettleSummary = await callTool(token, "get_budget_summary", {
      month,
    });
    expect(postSettleSummary.expenses.total).toBe(140);
    expect(postSettleSummary.settlements.count).toBe(1);
    expect(postSettleSummary.balance).toBe(2860);

    const secondSettlement = await callTool(token, "settle_budget_month", {
      month,
    });
    expect(secondSettlement.settled).toBe(false);
    expect(secondSettlement.settlements).toEqual([]);

    // Idempotence et tombstones : une dépense bancaire supprimée n'est pas
    // recréée par l'agent au passage suivant.
    const tempBankExpense = await callTool(token, "add_budget_expense", {
      label: "Abonnement à supprimer",
      amount: 9.99,
      month,
      bankRowId: "bank-row-supprime",
      source: "bank_import",
    });
    expect(tempBankExpense.created).toBe(true);
    await callTool(token, "delete_budget_expense", {
      id: tempBankExpense.expense.id,
    });
    const resurrected = await callTool(token, "add_budget_expense", {
      label: "Abonnement à supprimer",
      amount: 9.99,
      month,
      bankRowId: "bank-row-supprime",
      source: "bank_import",
    });
    expect(resurrected.created).toBe(false);
    expect(resurrected.skipped).toBe(true);
    expect(resurrected.expense).toBeNull();
    expect(
      (await callTool(token, "list_budget_expenses", { month })).length,
    ).toBe(3);

    await callTool(token, "delete_savings_pocket", {
      pocketId: holidays.pocket.id,
    });
    expect(
      (await callTool(token, "get_savings_strategy")).strategy.pockets,
    ).toHaveLength(1);

    // ── Immobilier ────────────────────────────────────────────────────────
    const property = await callTool(token, "create_property", {
      name: "Appartement agent",
      city: "Paris",
      propertyType: "APARTMENT",
      surfaceM2: 42,
      purchasePrice: 200000,
      currentValue: 220000,
    });
    expect(property.property.currentValue).toBe(220000);
    expect(property.account.type).toBe("REAL_ESTATE");
    expect(property.account.balance).toBe(220000);
    const propertyId = property.property.id as string;

    await callTool(token, "update_property", {
      propertyId,
      currentValue: 230000,
      city: "Lyon",
    });
    const afterUpdate = await callTool(token, "get_property", { propertyId });
    expect(afterUpdate.property.currentValue).toBe(230000);
    expect(afterUpdate.property.city).toBe("Lyon");

    const manualValuation = await callTool(token, "set_property_value", {
      propertyId,
      value: 240000,
      date: "2026-03-31",
    });
    expect(manualValuation.property.currentValue).toBe(240000);
    const portfolioAccount = (
      await callTool(token, "list_accounts", {})
    ).find((account: any) => account.id === property.account.id);
    expect(portfolioAccount.balance).toBe(240000);
    const propertyDetail = await callTool(token, "get_property", {
      propertyId,
    });
    expect(propertyDetail.valuations.length).toBeGreaterThanOrEqual(1);
    expect(
      propertyDetail.valuations.some(
        (valuation: any) =>
          valuation.provider === "MANUAL" &&
          valuation.estimatedValue === 240000 &&
          valuation.valuedAt === "2026-03-31",
      ),
    ).toBe(true);
    expect(
      (await callTool(token, "list_properties")).some(
        (entry: any) => entry.id === propertyId,
      ),
    ).toBe(true);

    await callTool(token, "delete_property", { propertyId });
    expect(
      (await callTool(token, "list_accounts", {})).some(
        (account: any) => account.id === property.account.id,
      ),
    ).toBe(false);

    // ── Prêts ─────────────────────────────────────────────────────────────
    const loan = await callTool(token, "create_loan", {
      name: "Prêt immobilier agent",
      lender: "Banque test",
      principal: 100000,
      annualRate: 2,
      startDate: "2026-01-01",
      termMonths: 240,
      insuranceMonthly: 25,
    });
    expect(loan.loan.accountId).toBeTruthy();
    expect(loan.account.type).toBe("LOAN");
    expect(loan.account.balance).toBeLessThan(0);
    expect(loan.summary.monthlyPayment).toBeGreaterThan(0);
    const loanId = loan.loan.id as string;

    const schedule = await callTool(token, "get_loan_schedule", {
      loanId,
      asOf: "2026-01-01",
    });
    expect(schedule.installments).toHaveLength(240);
    expect(schedule.summary.remainingBalance).toBeLessThan(100000);

    await callTool(token, "update_loan", {
      loanId,
      principal: 110000,
    });
    const listedLoans = await callTool(token, "list_loans");
    expect(
      listedLoans.find((entry: any) => entry.id === loanId).principal,
    ).toBe(110000);
    await callTool(token, "delete_loan", { loanId });
    expect((await callTool(token, "list_loans")).length).toBe(0);
    expect(
      (await callTool(token, "list_accounts", {})).some(
        (account: any) => account.id === loan.account.id,
      ),
    ).toBe(false);

    // ── Synthèse, ETF, synchronisations (sans données distantes) ──────────
    const netWorth = await callTool(token, "get_net_worth");
    expect(netWorth.baseCurrency).toBe("EUR");
    expect(typeof netWorth.totals.netWorth).toBe("number");
    expect(netWorth.perOwner[user]).toBeDefined();

    const etf = await callTool(token, "get_etf_breakdown");
    expect(etf).toBeTruthy();

    const crypto = await callTool(token, "trigger_crypto_sync", {});
    expect(crypto.total).toBe(0);
    expect(crypto.results).toEqual([]);

    const marketRefresh = await callTool(token, "trigger_market_refresh", {});
    expect(marketRefresh.updated).toBe(0);
    expect(marketRefresh.accounts).toBe(0);

    const bankSync = await callTool(token, "trigger_bank_sync", {});
    expect(bankSync.results).toEqual([]);
    expect(bankSync.sidecars).toHaveProperty("bourso");

    const syncStatus = await callTool(token, "get_sync_status");
    expect(syncStatus.connections).toEqual([]);
    expect(syncStatus.recentRuns).toEqual([]);
    expect(syncStatus.enableBanking).toHaveProperty("configured");
    // Aucun secret ne doit apparaître dans l'état des connexions : seuls des
    // booléens indicateurs (passwordRequired, customerIdSaved) sont exposés.
    expect(JSON.stringify(syncStatus)).not.toMatch(
      /"(password|privateKey|sessionId|apiKey|customerId|login)":/i,
    );

    // ── Paramètres et foyer ───────────────────────────────────────────────
    await callTool(token, "update_user_settings", {
      settings: { theme: "dark", currency: "EUR", language: "fr" },
    });
    const settings = await callTool(token, "get_user_settings");
    expect(settings.settings.theme).toBe("dark");
    await expectToolError(
      token,
      "update_user_settings",
      { settings: { binanceApiKey: "secret" } },
      -32602,
    );
    await expectToolError(
      token,
      "update_user_settings",
      { settings: { theme: "fluorescent" } },
      -32602,
    );

    await expectToolError(token, "create_account", {}, -32602);
    await expectToolError(
      token,
      "get_account",
      { accountId: "compte-inconnu" },
      -32002,
    );
    await expectToolError(
      token,
      "add_budget_expense",
      { label: "Montant négatif", amount: -5, month },
      -32602,
    );
    const propertyIdForNull = (
      await callTool(token, "create_property", {
        name: "Bien test null",
        currentValue: 100000,
      })
    ).property.id;
    await expectToolError(
      token,
      "update_property",
      { propertyId: propertyIdForNull, currentValue: null },
      -32602,
    );
    await callTool(token, "delete_property", { propertyId: propertyIdForNull });

    const household = await callTool(token, "get_budget_household");
    expect(household).toBeTruthy();

    const deleteAccount = await callTool(token, "delete_account", {
      accountId: secondAccount.account.id,
    });
    expect(deleteAccount.deleted).toBe(true);

    // Le compte géré par un prêt ne peut pas être supprimé directement.
    const managedLoan = await callTool(token, "create_loan", {
      name: "Prêt verrouillé",
      principal: 5000,
      annualRate: 1,
      startDate: "2026-01-01",
      termMonths: 12,
    });
    await expectToolError(
      token,
      "delete_account",
      { accountId: managedLoan.account.id },
      -32002,
    );
    await callTool(token, "delete_loan", { loanId: managedLoan.loan.id });

    // Un jeton limité à read:profile ne voit pas les outils d'écriture.
    const readOnly = await createToken(cookie, {
      name: "Lecture seule",
      scopes: ["read:profile"],
    });
    await expectToolError(
      readOnly.token,
      "create_account",
      { name: "Interdit" },
      -32001,
    );
  });
});
