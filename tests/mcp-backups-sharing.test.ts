// Tests d'intégration MCP des sauvegardes Budget & Stratégie et du partage
// de comptes : catalogue par portées, cycle sauvegarde/restauration/suppression,
// vue foyer, partage en lecture seule et refus des écritures non propriétaires.
import "./shims";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "./shims";

const base = TEST_SERVER.baseUrl;
const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
let rpcId = 1;

const postJson = (pathname: string, payload: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });

const createToken = async (
  cookie: string,
  body: Record<string, unknown>,
): Promise<string> => {
  const response = await postJson("/api/tokens", body, { Cookie: cookie });
  expect(response.status).toBe(201);
  const json = (await response.json()) as any;
  return json.token;
};

const listToolNames = async (token: string): Promise<string[]> => {
  const response = await postJson(
    "/api/mcp",
    { jsonrpc: "2.0", id: rpcId++, method: "tools/list" },
    { Authorization: `Bearer ${token}` },
  );
  const body = (await response.json()) as any;
  expect(body.error).toBeUndefined();
  return body.result.tools.map((tool: { name: string }) => tool.name);
};

const callTool = async (
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<any> => {
  const response = await postJson(
    "/api/mcp",
    {
      jsonrpc: "2.0",
      id: rpcId++,
      method: "tools/call",
      params: { name, arguments: args },
    },
    { Authorization: `Bearer ${token}` },
  );
  const body = (await response.json()) as any;
  if (body.error) {
    throw new Error(`Erreur MCP ${name} : ${body.error.code} ${body.error.message}`);
  }
  expect(body.result?.isError).toBe(false);
  return JSON.parse(body.result.content[0].text);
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
      id: rpcId++,
      method: "tools/call",
      params: { name, arguments: args },
    },
    { Authorization: `Bearer ${token}` },
  );
  const body = (await response.json()) as any;
  expect(body.error?.code).toBe(code);
};

const getAuditEvents = async (cookie: string): Promise<any[]> => {
  const response = await fetch(`${base}/api/mage/auth/audit?limit=100`, {
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as any).events;
};

describe("MCP : sauvegardes Budget & Stratégie et partage de comptes", () => {
  it("sauvegarde, liste, restaure et supprime le budget et la stratégie", async () => {
    const user = `MbBackup_${suffix}`;
    const cookie = await ensureTestSession(user);
    const token = await createToken(cookie, {
      name: "Sauvegardes",
      scopes: ["read:budget", "write:budget", "read:savings", "write:savings"],
    });

    const toolNames = await listToolNames(token);
    for (const name of [
      "list_budget_backups",
      "create_budget_backup",
      "restore_budget_backup",
      "delete_budget_backup",
    ]) {
      expect(toolNames).toContain(name);
    }

    const month = "2026-12";
    await callTool(token, "add_budget_expense", {
      month,
      date: "2026-12-01",
      label: "Loyer sauvegarde",
      amount: 800,
    });
    await callTool(token, "add_budget_income", {
      month,
      date: "2026-12-01",
      label: "Salaire sauvegarde",
      amount: 3000,
    });
    const pocketCreated = await callTool(token, "create_savings_pocket", {
      name: "Poche sauvegarde",
      category: "investment",
      allocationType: "fixed",
      allocationValue: 200,
      pocketType: "placement",
    });
    const pocketId = pocketCreated.pocket.id;

    const created = await callTool(token, "create_budget_backup", {
      label: "Avant modification",
    });
    const backupId = created.backup.id;
    expect(created.backup).toMatchObject({
      label: "Avant modification",
      reason: "manual",
      summary: {
        expenses: 1,
        incomes: 1,
        hasStrategy: true,
      },
    });

    const listed = await callTool(token, "list_budget_backups", {});
    expect(listed.backups.map((backup: any) => backup.id)).toContain(backupId);
    expect(JSON.stringify(listed)).not.toContain("Loyer sauvegarde");

    // Modifie le budget et la stratégie après la sauvegarde.
    await callTool(token, "add_budget_expense", {
      month,
      date: "2026-12-02",
      label: "Dépense après sauvegarde",
      amount: 50,
    });
    await callTool(token, "delete_savings_pocket", { pocketId });

    const restored = await callTool(token, "restore_budget_backup", { backupId });
    expect(restored.restored.id).toBe(backupId);
    expect(restored.summary).toMatchObject({
      expenses: 1,
      incomes: 1,
      hasStrategy: true,
    });
    expect(restored.safetyBackup).toMatchObject({
      label: "Avant restauration",
      reason: "pre_restore",
    });
    expect(restored.safetyBackup.summary.expenses).toBe(2);

    const restoredExpenses = await callTool(token, "list_budget_expenses", { month });
    expect(restoredExpenses.map((expense: any) => expense.label)).toEqual([
      "Loyer sauvegarde",
    ]);
    const restoredBudgetSummary = await callTool(token, "get_budget_summary", {
      month,
    });
    expect(restoredBudgetSummary.expenses).toMatchObject({ count: 1, total: 800 });
    expect(restoredBudgetSummary.incomes).toMatchObject({ count: 1, total: 3000 });
    expect(restoredBudgetSummary.balance).toBe(2200);
    const restoredStrategy = await callTool(token, "get_savings_strategy", {});
    expect(
      restoredStrategy.strategy?.pockets?.some(
        (pocket: any) => pocket.id === pocketId,
      ),
    ).toBe(true);

    // La restauration MCP actualise aussi le miroir disque de l'espace Budget.
    const mirrorPath = path.join(
      TEST_SERVER.tmpDir,
      "data",
      `tricount_${user}.json`,
    );
    expect(fs.existsSync(mirrorPath)).toBe(true);
    const mirror = JSON.parse(fs.readFileSync(mirrorPath, "utf-8"));
    expect(mirror.expenses.map((expense: any) => expense.label)).toEqual([
      "Loyer sauvegarde",
    ]);

    const listedAfterRestore = await callTool(token, "list_budget_backups", {});
    const listedIds = listedAfterRestore.backups.map((backup: any) => backup.id);
    expect(listedIds).toContain(backupId);
    expect(listedIds).toContain(restored.safetyBackup.id);

    // Isolation : un autre compte ne voit ni ne restaure cette sauvegarde.
    const other = `MbBackupOther_${suffix}`;
    const otherCookie = await ensureTestSession(other);
    const otherToken = await createToken(otherCookie, {
      name: "Autre",
      scopes: ["read:budget", "write:budget"],
    });
    expect((await callTool(otherToken, "list_budget_backups", {})).backups).toEqual([]);
    await expectToolError(
      otherToken,
      "restore_budget_backup",
      { backupId },
      -32002,
    );
    await expectToolError(otherToken, "delete_budget_backup", { backupId }, -32002);
    await expectToolError(
      otherToken,
      "create_budget_backup",
      { label: "Espace vide" },
      -32002,
    );

    const deletedSafety = await callTool(token, "delete_budget_backup", {
      backupId: restored.safetyBackup.id,
    });
    expect(deletedSafety).toEqual({
      deleted: true,
      backupId: restored.safetyBackup.id,
    });
    const deleted = await callTool(token, "delete_budget_backup", { backupId });
    expect(deleted).toEqual({ deleted: true, backupId });
    const finalList = await callTool(token, "list_budget_backups", {});
    expect(
      finalList.backups.some(
        (backup: any) =>
          backup.id === backupId || backup.id === restored.safetyBackup.id,
      ),
    ).toBe(false);

    await expectToolError(token, "delete_budget_backup", { backupId }, -32002);
    await expectToolError(
      token,
      "restore_budget_backup",
      { backupId: "sauvegarde-inconnue" },
      -32002,
    );
    await expectToolError(token, "restore_budget_backup", {}, -32602);
    await expectToolError(
      token,
      "create_budget_backup",
      { label: "x".repeat(81) },
      -32602,
    );

    const auditEvents = await getAuditEvents(cookie);
    expect(auditEvents.map((event: any) => event.action)).toEqual(
      expect.arrayContaining([
        "budget_backup.created",
        "budget_backup.restored",
        "budget_backup.deleted",
      ]),
    );
    const restoreEvent = auditEvents.find(
      (event: any) => event.action === "budget_backup.restored",
    );
    expect(restoreEvent?.metadata).toMatchObject({
      backupId,
      safetyBackupId: restored.safetyBackup.id,
    });
  });

  it("gère le partage en lecture et la vue foyer sans exposer les comptes privés", async () => {
    const owner = `MbShareOwner_${suffix}`;
    const member = `MbShareMember_${suffix}`;
    const stranger = `MbShareStranger_${suffix}`;
    const ownerCookie = await ensureTestSession(owner);
    const memberCookie = await ensureTestSession(member);
    const strangerCookie = await ensureTestSession(stranger);
    const scopes = ["read:accounts", "write:accounts"];
    const ownerToken = await createToken(ownerCookie, { name: "Propriétaire", scopes });
    const memberToken = await createToken(memberCookie, { name: "Membre", scopes });
    const strangerToken = await createToken(strangerCookie, { name: "Étranger", scopes });

    const created = await callTool(ownerToken, "create_account", {
      name: "Compte partagé MCP",
      type: "CHECKING",
      balance: 250,
    });
    const accountId = created.account.id as string;
    const privateCreated = await callTool(ownerToken, "create_account", {
      name: "Compte privé MCP",
      type: "SAVINGS",
      balance: 100,
    });
    const privateId = privateCreated.account.id as string;

    const initial = await callTool(ownerToken, "get_account_shares", { accountId });
    expect(initial.shares).toEqual([]);
    const candidateNames = initial.members.map((entry: any) => entry.username);
    expect(candidateNames).toEqual(expect.arrayContaining([member, stranger]));
    expect(candidateNames).not.toContain(owner);

    const shared = await callTool(ownerToken, "set_account_shares", {
      accountId,
      members: [member, member],
    });
    expect(shared.shares).toHaveLength(1);
    expect(shared.shares[0]).toMatchObject({
      memberUsername: member,
      permission: "read",
      createdBy: owner,
    });

    const ownerOverview = await callTool(ownerToken, "get_household_overview", {});
    expect(
      ownerOverview.accounts.find((account: any) => account.id === accountId),
    ).toMatchObject({ access: "owner", shareCount: 1 });
    expect(
      ownerOverview.accounts.some((account: any) => account.id === privateId),
    ).toBe(true);

    const memberOverview = await callTool(memberToken, "get_household_overview", {});
    expect(memberOverview.accounts).toHaveLength(1);
    expect(memberOverview.accounts[0]).toMatchObject({
      id: accountId,
      access: "shared",
      ownerId: owner,
      shareCount: 0,
    });
    expect(memberOverview.totals).toMatchObject({ count: 1, sharedCount: 1 });
    expect(memberOverview.totals.byCurrency).toContainEqual({
      currency: "EUR",
      balance: 250,
    });

    const strangerOverview = await callTool(strangerToken, "get_household_overview", {});
    expect(strangerOverview.accounts).toEqual([]);

    // Lecture partagée : visible dans les comptes et le détail, sans le compte privé.
    const memberAccounts = await callTool(memberToken, "list_accounts", {});
    const memberAccountIds = memberAccounts.map((account: any) => account.id);
    expect(memberAccountIds).toContain(accountId);
    expect(memberAccountIds).not.toContain(privateId);
    const sharedDetail = await callTool(memberToken, "get_account", { accountId });
    expect(sharedDetail.account.id).toBe(accountId);

    // Le membre ne peut ni gérer les partages ni écrire sur le compte partagé.
    await expectToolError(
      memberToken,
      "get_account_shares",
      { accountId },
      -32002,
    );
    await expectToolError(
      memberToken,
      "set_account_shares",
      { accountId, members: [stranger] },
      -32002,
    );
    await expectToolError(
      memberToken,
      "update_account",
      { accountId, balance: 9999 },
      -32002,
    );
    await expectToolError(
      memberToken,
      "add_balance_snapshot",
      { accountId, balance: 9999 },
      -32002,
    );
    const ownerCheck = await callTool(ownerToken, "get_account", { accountId });
    expect(ownerCheck.account.balance).toBe(250);
    expect(
      (
        await callTool(ownerToken, "get_account_shares", { accountId })
      ).shares.map((entry: any) => entry.memberUsername),
    ).toEqual([member]);

    // Un étranger ne peut ni lire la liste des partages ni les modifier.
    await expectToolError(
      strangerToken,
      "get_account_shares",
      { accountId },
      -32002,
    );
    await expectToolError(
      strangerToken,
      "set_account_shares",
      { accountId, members: [stranger] },
      -32002,
    );

    await expectToolError(
      ownerToken,
      "set_account_shares",
      { accountId, members: [`MembreInconnu_${suffix}`] },
      -32002,
    );
    await expectToolError(
      ownerToken,
      "set_account_shares",
      { accountId, members: "pas-un-tableau" },
      -32602,
    );
    await expectToolError(
      ownerToken,
      "set_account_shares",
      { accountId, members: [42] },
      -32602,
    );

    // Remplace le partage par un autre membre, puis le retire.
    const replaced = await callTool(ownerToken, "set_account_shares", {
      accountId,
      members: [stranger],
    });
    expect(replaced.shares.map((entry: any) => entry.memberUsername)).toEqual([
      stranger,
    ]);
    expect(
      (await callTool(memberToken, "get_household_overview", {})).accounts.some(
        (account: any) => account.id === accountId,
      ),
    ).toBe(false);
    expect(
      (await callTool(memberToken, "list_accounts", {})).some(
        (account: any) => account.id === accountId,
      ),
    ).toBe(false);
    expect(
      (
        await callTool(strangerToken, "get_household_overview", {})
      ).accounts.find((account: any) => account.id === accountId),
    ).toMatchObject({ access: "shared", ownerId: owner });

    const cleared = await callTool(ownerToken, "set_account_shares", {
      accountId,
      members: [],
    });
    expect(cleared.shares).toEqual([]);
    expect(
      (await callTool(strangerToken, "get_household_overview", {})).accounts.some(
        (account: any) => account.id === accountId,
      ),
    ).toBe(false);

    const shareEvents = (await getAuditEvents(ownerCookie)).filter(
      (event: any) => event.action === "account.shares_updated",
    );
    expect(
      shareEvents.some(
        (event: any) =>
          event.metadata?.accountId === accountId &&
          Array.isArray(event.metadata?.members) &&
          event.metadata.members.includes(member),
      ),
    ).toBe(true);
    expect(
      shareEvents.some(
        (event: any) =>
          event.metadata?.accountId === accountId &&
          Array.isArray(event.metadata?.members) &&
          event.metadata.members.length === 0,
      ),
    ).toBe(true);
  });

  it("partage les sauvegardes entre membres d'un foyer Budget explicite", async () => {
    const owner = `MbBackupHhOwner_${suffix}`;
    const partner = `MbBackupHhPartner_${suffix}`;
    const ownerCookie = await ensureTestSession(owner);
    const partnerCookie = await ensureTestSession(partner);
    const scopes = ["read:budget", "write:budget"];
    const ownerToken = await createToken(ownerCookie, { name: "Hôte", scopes });
    const partnerToken = await createToken(partnerCookie, { name: "Invité", scopes });

    const created = await callTool(ownerToken, "create_budget_household", {
      mode: "couple",
      invite: [partner],
      name: "Foyer sauvegardes MCP",
    });
    const invitation = created.household.invitations.find(
      (entry: any) => entry.username === partner,
    );
    expect(invitation).toBeTruthy();
    const accepted = await callTool(
      partnerToken,
      "respond_budget_household_invitation",
      { invitationId: invitation.id, accept: true },
    );
    expect(accepted.household.members).toHaveLength(2);

    const month = "2026-12";
    await callTool(ownerToken, "add_budget_expense", {
      month,
      date: "2026-12-01",
      label: "Dépense foyer",
      amount: 120,
    });
    const backup = await callTool(ownerToken, "create_budget_backup", {
      label: "Sauvegarde foyer",
    });
    const backupId = backup.backup.id;
    expect(backup.backup.summary.expenses).toBe(1);

    // Les deux membres voient la même sauvegarde d'espace foyer.
    const partnerList = await callTool(partnerToken, "list_budget_backups", {});
    expect(partnerList.backups.map((entry: any) => entry.id)).toContain(backupId);

    await callTool(partnerToken, "add_budget_expense", {
      month,
      date: "2026-12-02",
      label: "Dépense après sauvegarde foyer",
      amount: 30,
    });
    const restored = await callTool(partnerToken, "restore_budget_backup", {
      backupId,
    });
    expect(restored.restored.id).toBe(backupId);
    expect(restored.safetyBackup.summary.expenses).toBe(2);

    const restoredExpenses = await callTool(ownerToken, "list_budget_expenses", {
      month,
    });
    expect(restoredExpenses.map((expense: any) => expense.label)).toEqual([
      "Dépense foyer",
    ]);
    const ownerList = await callTool(ownerToken, "list_budget_backups", {});
    const ownerIds = ownerList.backups.map((entry: any) => entry.id);
    expect(ownerIds).toContain(backupId);
    expect(ownerIds).toContain(restored.safetyBackup.id);

    await callTool(ownerToken, "delete_budget_backup", { backupId });
    await callTool(partnerToken, "delete_budget_backup", {
      backupId: restored.safetyBackup.id,
    });
    const finalList = await callTool(ownerToken, "list_budget_backups", {});
    expect(finalList.backups.map((entry: any) => entry.id)).not.toContain(
      backupId,
    );
  });

  it("filtre les nouveaux outils selon les portées du jeton", async () => {
    const user = `MbScopes_${suffix}`;
    const cookie = await ensureTestSession(user);
    const readToken = await createToken(cookie, {
      name: "Lecture",
      scopes: ["read:accounts", "read:budget"],
    });
    const writeToken = await createToken(cookie, {
      name: "Écriture",
      scopes: ["write:accounts", "write:budget"],
    });

    const readTools = await listToolNames(readToken);
    for (const name of [
      "get_household_overview",
      "get_account_shares",
      "list_budget_backups",
    ]) {
      expect(readTools).toContain(name);
    }
    for (const name of [
      "set_account_shares",
      "create_budget_backup",
      "restore_budget_backup",
      "delete_budget_backup",
    ]) {
      expect(readTools).not.toContain(name);
    }

    await expectToolError(
      readToken,
      "set_account_shares",
      { accountId: "x", members: [] },
      -32001,
    );
    await expectToolError(
      readToken,
      "create_budget_backup",
      { label: "Interdit" },
      -32001,
    );
    await expectToolError(
      readToken,
      "restore_budget_backup",
      { backupId: "x" },
      -32001,
    );
    await expectToolError(
      readToken,
      "delete_budget_backup",
      { backupId: "x" },
      -32001,
    );

    const writeTools = await listToolNames(writeToken);
    for (const name of [
      "set_account_shares",
      "create_budget_backup",
      "restore_budget_backup",
      "delete_budget_backup",
    ]) {
      expect(writeTools).toContain(name);
    }
    for (const name of [
      "get_household_overview",
      "get_account_shares",
      "list_budget_backups",
    ]) {
      expect(writeTools).not.toContain(name);
    }
  });
});
