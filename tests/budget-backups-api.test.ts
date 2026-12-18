// Tests d'intégration des routes /api/mage/budget-backups : session requise,
// création, liste, restauration avec sauvegarde de sécurité et isolation.
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "./shims";

const API_BASE = `${TEST_SERVER.baseUrl}/api`;

const requestAs = async (
  user: string,
  pathname: string,
  init: RequestInit = {},
): Promise<Response> => {
  const cookie = await ensureTestSession(user);
  const headers = new Headers(init.headers);
  headers.set("Cookie", cookie);
  if (init.body) headers.set("Content-Type", "application/json");
  return fetch(`${API_BASE}${pathname}`, { ...init, headers });
};

const jsonOf = async <T = any>(response: Response): Promise<T> =>
  (await response.json()) as T;

describe("API sauvegardes du budget", () => {
  const user = "BackupApiUser";
  const other = "BackupApiOther";
  let backupId = "";

  it("exige une session authentifiée", async () => {
    const response = await fetch(`${API_BASE}/mage/budget-backups`, {
      headers: { Cookie: "" },
    });
    expect(response.status).toBe(401);
  });

  it("crée et liste une sauvegarde du budget courant", async () => {
    const seedExpense = await requestAs(user, "/database/tricount/expenses", {
      method: "POST",
      body: JSON.stringify({
        userId: user,
        expense: {
          id: "api-exp-1",
          month: "2026-12",
          date: "2026-12-01",
          label: "Loyer API",
          amount: 750,
          payerPersonId: "person1",
          pocketId: "poc-1",
          pocketName: "Loyer",
          splitMethod: "50_50",
          nature: "expense",
          createdAt: Date.now(),
        },
      }),
    });
    expect(seedExpense.status).toBe(200);

    const seedIncome = await requestAs(user, "/database/tricount/incomes", {
      method: "POST",
      body: JSON.stringify({
        userId: user,
        income: {
          id: "api-inc-1",
          month: "2026-12",
          date: "2026-12-01",
          label: "Salaire API",
          amount: 2800,
          beneficiaryPersonId: "person1",
          createdAt: Date.now(),
        },
      }),
    });
    expect(seedIncome.status).toBe(200);

    const create = await requestAs(user, "/mage/budget-backups", {
      method: "POST",
      body: JSON.stringify({ label: "Avant essai" }),
    });
    expect(create.status).toBe(201);
    const created = await jsonOf(create);
    backupId = created.backup.id;
    expect(created.backup).toMatchObject({
      label: "Avant essai",
      reason: "manual",
      summary: { expenses: 1, incomes: 1, configs: 0, hasStrategy: false },
    });

    const list = await requestAs(user, "/mage/budget-backups");
    expect(list.status).toBe(200);
    const listed = await jsonOf(list);
    expect(listed.backups.some((item: any) => item.id === backupId)).toBe(true);
  });

  it("restaure la sauvegarde et crée une sauvegarde de sécurité", async () => {
    const addExpense = await requestAs(user, "/database/tricount/expenses", {
      method: "POST",
      body: JSON.stringify({
        userId: user,
        expense: {
          id: "api-exp-2",
          month: "2026-12",
          date: "2026-12-02",
          label: "Dépense ajoutée après sauvegarde",
          amount: 100,
          payerPersonId: "person1",
          pocketId: "poc-1",
          pocketName: "Loyer",
          splitMethod: "50_50",
          nature: "expense",
          createdAt: Date.now(),
        },
      }),
    });
    expect(addExpense.status).toBe(200);

    const restore = await requestAs(
      user,
      `/mage/budget-backups/${backupId}/restore`,
      { method: "POST", body: "{}" },
    );
    expect(restore.status).toBe(200);
    const body = await jsonOf(restore);
    expect(body.restored.id).toBe(backupId);
    expect(body.safetyBackup).toMatchObject({ reason: "pre_restore" });

    const dataResponse = await requestAs(
      user,
      `/database/tricount/data?user_id=${user}`,
    );
    expect(dataResponse.status).toBe(200);
    const data = await jsonOf(dataResponse);
    expect(data.expenses.map((item: any) => item.id)).toEqual(["api-exp-1"]);
    expect(data.expenses.some((item: any) => item.id === "api-exp-2")).toBe(false);
    expect(typeof data.revision).toBe("string");
    expect(data.revision.length).toBeGreaterThan(0);

    const savingsResponse = await requestAs(
      user,
      `/database/savings/strategy?user_id=${user}`,
    );
    expect(savingsResponse.status).toBe(200);
    const savingsData = await jsonOf(savingsResponse);
    expect(savingsData.revision).toBe(data.revision);

    const staleSync = await requestAs(user, "/database/tricount/sync", {
      method: "POST",
      body: JSON.stringify({
        userId: user,
        expenses: [],
        incomes: [],
        configs: {},
      }),
    });
    expect(staleSync.status).toBe(409);
    expect((await jsonOf(staleSync)).code).toBe("BUDGET_REVISION_CONFLICT");

    const freshSync = await requestAs(user, "/database/tricount/sync", {
      method: "POST",
      headers: { "X-Mage-Budget-Revision": data.revision },
      body: JSON.stringify({
        userId: user,
        expenses: [],
        incomes: [],
        configs: {},
      }),
    });
    expect(freshSync.status).toBe(200);

    const listResponse = await requestAs(user, "/mage/budget-backups");
    const list = await jsonOf(listResponse);
    expect(
      list.backups.some((item: any) => item.reason === "pre_restore"),
    ).toBe(true);
  });

  it("isole les sauvegardes entre comptes et permet leur suppression", async () => {
    const forbiddenRestore = await requestAs(
      other,
      `/mage/budget-backups/${backupId}/restore`,
      { method: "POST", body: "{}" },
    );
    expect(forbiddenRestore.status).toBe(404);

    const forbiddenDelete = await requestAs(
      other,
      `/mage/budget-backups/${backupId}`,
      { method: "DELETE" },
    );
    expect(forbiddenDelete.status).toBe(404);

    const remove = await requestAs(user, `/mage/budget-backups/${backupId}`, {
      method: "DELETE",
    });
    expect(remove.status).toBe(200);

    const listResponse = await requestAs(user, "/mage/budget-backups");
    const list = await jsonOf(listResponse);
    expect(list.backups.some((item: any) => item.id === backupId)).toBe(false);
  });
});
