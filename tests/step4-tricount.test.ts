// Tests étape 4 : Tricount multi-membres (groupes solo/couple/3+/4+),
// invitations, parts, soldes généralisés, règlements et migration de couple
// avec consentement des deux profils.
import "./shims";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import os from "node:os";
import path from "node:path";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { deleteUserData } from "../server/services/userDataService.js";
import {
  createAccountAsync,
  createFirstAdminAsync,
} from "../server/services/accountService.js";
import {
  TricountError,
  addGroupExpense,
  addGroupSettlement,
  computeBalancesFromOperations,
  computeSharesCents,
  createGroup,
  emptyGroupDetail,
  getGroupBalances,
  inviteGroupMember,
  listGroupExpenses,
  listGroupIncomes,
  listGroupsForUser,
  listInvitationsForUser,
  removeGroupMember,
  requestLegacyMigration,
  respondLegacyMigration,
  respondToInvitation,
} from "../server/services/tricountService.js";
import { TEST_SERVER, ensureTestSession } from "./shims";

const makeDb = () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  initializeMageSchema(db);
  return db;
};

const seedUsers = async (db: Database.Database) => {
  await createFirstAdminAsync(db, { username: "alice", password: "MotDePasse-123!" });
  for (const username of ["bob", "carol", "dave"]) {
    await createAccountAsync(db, { username, password: "MotDePasse-123!" });
  }
};

const addActiveMember = (db: Database.Database, groupId: string, owner: string, member: string) => {
  inviteGroupMember(db, { groupId, actor: owner, username: member });
  const invitation = listInvitationsForUser(db, member).find(
    (item) => item.groupId === groupId,
  );
  expect(invitation).toBeTruthy();
  respondToInvitation(db, {
    invitationId: invitation!.id,
    username: member,
    accept: true,
  });
};

describe("étape 4 — calcul des parts en centimes", () => {
  it("répartit à parts égales sans perdre de centime", () => {
    const shares = computeSharesCents({
      amountCents: 1000,
      splitMode: "equal",
      payerUsername: "alice",
      members: ["alice", "bob", "carol"],
    });
    expect(shares).toEqual([
      { username: "alice", amountCents: 334 },
      { username: "bob", amountCents: 333 },
      { username: "carol", amountCents: 333 },
    ]);
    expect(shares.reduce((sum, share) => sum + share.amountCents, 0)).toBe(1000);
  });

  it("gère le prorata par poids et les montants fixes", () => {
    const proportional = computeSharesCents({
      amountCents: 10000,
      splitMode: "proportional",
      payerUsername: "alice",
      members: ["alice", "bob"],
      shares: [
        { username: "alice", weight: 1 },
        { username: "bob", weight: 3 },
      ],
    });
    expect(proportional).toEqual([
      { username: "alice", amountCents: 2500 },
      { username: "bob", amountCents: 7500 },
    ]);

    const fixed = computeSharesCents({
      amountCents: 10000,
      splitMode: "fixed",
      payerUsername: "alice",
      members: ["alice", "bob", "carol"],
      shares: [
        { username: "alice", amount: 20 },
        { username: "bob", amount: 30 },
        { username: "carol", amount: 50 },
      ],
    });
    expect(fixed).toEqual([
      { username: "alice", amountCents: 2000 },
      { username: "bob", amountCents: 3000 },
      { username: "carol", amountCents: 5000 },
    ]);

    expect(() =>
      computeSharesCents({
        amountCents: 10000,
        splitMode: "fixed",
        payerUsername: "alice",
        members: ["alice", "bob"],
        shares: [
          { username: "alice", amount: 20 },
          { username: "bob", amount: 30 },
        ],
      }),
    ).toThrow(/égaler/i);
  });

  it("gère le mode 100 % pour un seul bénéficiaire", () => {
    const shares = computeSharesCents({
      amountCents: 4250,
      splitMode: "full",
      payerUsername: "alice",
      members: ["alice", "bob"],
      shares: [{ username: "bob" }],
    });
    expect(shares).toEqual([{ username: "bob", amountCents: 4250 }]);
    expect(() =>
      computeSharesCents({
        amountCents: 100,
        splitMode: "full",
        payerUsername: "alice",
        members: ["alice", "bob"],
        shares: [{ username: "inconnu" }],
      }),
    ).toThrow(/n'appartient pas/);
  });
});

describe("étape 4 — soldes à 3 et 4 membres et règlements généralisés", () => {
  it("calcule les soldes à 3 membres et propose les règlements", () => {
    const { balances, settlements } = computeBalancesFromOperations(
      ["alice", "bob", "carol"],
      [
        {
          amountCents: 9000,
          payerUsername: "alice",
          shares: [
            { username: "alice", amountCents: 3000 },
            { username: "bob", amountCents: 3000 },
            { username: "carol", amountCents: 3000 },
          ],
        },
      ],
    );
    expect(balances).toEqual([
      { username: "alice", balanceCents: 6000, balance: 60 },
      { username: "bob", balanceCents: -3000, balance: -30 },
      { username: "carol", balanceCents: -3000, balance: -30 },
    ]);
    expect(settlements).toEqual([
      { from: "bob", to: "alice", amount: 30, amountCents: 3000 },
      { from: "carol", to: "alice", amount: 30, amountCents: 3000 },
    ]);
  });

  it("équilibre les soldes à 4 membres après plusieurs dépenses et règlements", async () => {
    const db = makeDb();
    try {
      await seedUsers(db);
      const created = createGroup(db, { creator: "alice", name: "Coloc 4" });
      const groupId = created.group.id;
      addActiveMember(db, groupId, "alice", "bob");
      addActiveMember(db, groupId, "alice", "carol");
      addActiveMember(db, groupId, "alice", "dave");

      addGroupExpense(db, {
        groupId,
        actor: "alice",
        label: "Courses communes",
        amount: 100,
        date: "2026-12-01",
        payerUsername: "alice",
        splitMode: "equal",
      });
      addGroupExpense(db, {
        groupId,
        actor: "bob",
        label: "Cadeau pour Carol",
        amount: 40,
        date: "2026-12-02",
        payerUsername: "bob",
        splitMode: "full",
        shares: [{ username: "carol" }],
      });

      const afterExpenses = getGroupBalances(db, groupId);
      expect(afterExpenses.balances).toEqual([
        { username: "alice", balanceCents: 7500, balance: 75 },
        { username: "bob", balanceCents: 1500, balance: 15 },
        { username: "carol", balanceCents: -6500, balance: -65 },
        { username: "dave", balanceCents: -2500, balance: -25 },
      ]);
      expect(afterExpenses.settlements).toEqual([
        { from: "carol", to: "alice", amount: 65, amountCents: 6500 },
        { from: "dave", to: "alice", amount: 10, amountCents: 1000 },
        { from: "dave", to: "bob", amount: 15, amountCents: 1500 },
      ]);
      expect(
        afterExpenses.balances.reduce((sum, entry) => sum + entry.balanceCents, 0),
      ).toBe(0);

      // Appliquer chaque règlement suggéré ramène tous les soldes à zéro.
      for (const settlement of afterExpenses.settlements) {
        addGroupSettlement(db, {
          groupId,
          actor: "alice",
          fromUsername: settlement.from,
          toUsername: settlement.to,
          amount: settlement.amount,
          date: "2026-12-10",
        });
      }
      const settled = getGroupBalances(db, groupId);
      expect(settled.balances.every((entry) => entry.balanceCents === 0)).toBe(true);
      expect(settled.settlements).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("gère un groupe solo, les invitations acceptées/refusées et les droits du créateur", async () => {
    const db = makeDb();
    try {
      await seedUsers(db);
      const solo = createGroup(db, { creator: "alice", name: "Solo" });
      addGroupExpense(db, {
        groupId: solo.group.id,
        actor: "alice",
        label: "Abonnement",
        amount: 12.5,
        date: "2026-12-05",
        payerUsername: "alice",
        splitMode: "full",
        shares: [{ username: "alice" }],
      });
      expect(getGroupBalances(db, solo.group.id).balances).toEqual([
        { username: "alice", balanceCents: 0, balance: 0 },
      ]);

      const group = createGroup(db, { creator: "alice", name: "Couple" });
      const groupId = group.group.id;
      // Bob n'est pas encore membre : 404 discret.
      try {
        emptyGroupDetail(db, groupId, "bob");
        throw new Error("aurait dû échouer");
      } catch (error) {
        expect((error as TricountError).status).toBe(404);
        expect((error as TricountError).code).toBe("GROUP_NOT_FOUND");
      }
      inviteGroupMember(db, { groupId, actor: "alice", username: "bob" });
      expect(listInvitationsForUser(db, "bob")).toHaveLength(1);
      // Un refus retire l'invitation sans ajouter le membre.
      const declined = respondToInvitation(db, {
        invitationId: listInvitationsForUser(db, "bob")[0].id,
        username: "bob",
        accept: false,
      });
      expect(declined.status).toBe("declined");
      expect(listGroupsForUser(db, "bob")).toHaveLength(0);

      // Nouvelle invitation puis acceptation.
      addActiveMember(db, groupId, "alice", "bob");
      const bobGroups = listGroupsForUser(db, "bob");
      expect(bobGroups.map((item) => item.group.id)).toEqual([groupId]);
      expect(bobGroups[0].myRole).toBe("member");

      // Un membre ne peut pas inviter ni retirer quelqu'un.
      expect(() =>
        inviteGroupMember(db, { groupId, actor: "bob", username: "carol" }),
      ).toThrowError(TricountError);
      expect(() =>
        removeGroupMember(db, { groupId, actor: "bob", username: "alice" }),
      ).toThrowError(TricountError);

      // Le créateur ne peut pas quitter son groupe, mais peut retirer bob.
      expect(() =>
        removeGroupMember(db, { groupId, actor: "alice", username: "alice" }),
      ).toThrowError(/créateur/i);
      removeGroupMember(db, { groupId, actor: "alice", username: "bob" });
      expect(listGroupsForUser(db, "bob")).toHaveLength(0);
      expect(() => emptyGroupDetail(db, groupId, "bob")).toThrowError(TricountError);
    } finally {
      db.close();
    }
  });

  it("refuse de retirer un membre ayant des dépenses et purge ses dépenses à la suppression du profil", async () => {
    const db = makeDb();
    try {
      await seedUsers(db);
      const group = createGroup(db, { creator: "alice", name: "Voyage" });
      const groupId = group.group.id;
      addActiveMember(db, groupId, "alice", "bob");
      addGroupExpense(db, {
        groupId,
        actor: "alice",
        label: "Train",
        amount: 60,
        date: "2026-12-01",
        payerUsername: "alice",
        splitMode: "equal",
      });

      // Retrait bloqué : les parts de bob sont encore dans les dépenses.
      try {
        removeGroupMember(db, { groupId, actor: "alice", username: "bob" });
        throw new Error("aurait dû échouer");
      } catch (error) {
        expect((error as TricountError).status).toBe(409);
        expect((error as TricountError).code).toBe("MEMBER_HAS_ACTIVITY");
      }
      expect(listGroupsForUser(db, "bob")).toHaveLength(1);
      const before = getGroupBalances(db, groupId);
      expect(before.balances.reduce((sum, entry) => sum + entry.balanceCents, 0)).toBe(0);

      // Suppression du profil : ses dépenses/parts sont retirées du groupe
      // d'alice, qui reste cohérent et sans solde fantôme.
      deleteUserData(db, "bob", {
        backupDir: path.join(os.tmpdir(), `mage-step4-backups-${Date.now()}`),
      });
      expect(listGroupsForUser(db, "bob")).toHaveLength(0);
      expect(listGroupsForUser(db, "alice").map((item) => item.group.id)).toEqual([
        groupId,
      ]);
      expect(listGroupExpenses(db, { groupId, actor: "alice" })).toHaveLength(0);
      expect(getGroupBalances(db, groupId).balances).toEqual([
        { username: "alice", balanceCents: 0, balance: 0 },
      ]);
    } finally {
      db.close();
    }
  });

  it("migre les anciennes données de couple uniquement avec le consentement des deux", async () => {
    const db = makeDb();
    try {
      await seedUsers(db);
      db.exec(`
        CREATE TABLE tricount_expenses (
          id TEXT PRIMARY KEY, user_id TEXT, month TEXT, date TEXT, label TEXT,
          amount REAL, payer_person_id TEXT, pocket_id TEXT, pocket_name TEXT,
          split_method TEXT DEFAULT '50_50', nature TEXT, source TEXT, notes TEXT,
          created_at TEXT
        );
        CREATE TABLE tricount_incomes (
          id TEXT PRIMARY KEY, user_id TEXT, month TEXT, date TEXT, label TEXT,
          amount REAL, beneficiary_person_id TEXT, source TEXT, created_at TEXT
        );
        CREATE TABLE tricount_configs (
          user_id TEXT, month TEXT, p1_income REAL, p2_income REAL
        );
      `);
      const insertExpense = db.prepare(
        `INSERT INTO tricount_expenses
           (id, user_id, month, date, label, amount, payer_person_id, pocket_id, pocket_name, split_method, nature, source, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      insertExpense.run(
        "e1", "alice", "2026-10", "2026-10-05", "Courses", 90, "person1",
        "poc-1", "Courses", "50_50", "expense", "manual", null,
        "2026-10-05T10:00:00.000Z",
      );
      insertExpense.run(
        "e2", "alice", "2026-10", "2026-10-06", "Cadeau Bob", 20, "person1",
        "unallocated", null, "100_person2", "expense", "manual", null,
        "2026-10-06T10:00:00.000Z",
      );
      insertExpense.run(
        "e3", "alice", "2026-10", "2026-10-07", "Loyer prorata", 100, "person1",
        "unallocated", null, "proportional", "expense", "manual", null,
        "2026-10-07T10:00:00.000Z",
      );
      // Ligne portée par le profil de bob : person1 = bob, person2 = alice.
      insertExpense.run(
        "e4", "bob", "2026-10", "2026-10-08", "Avance Alice pour Bob", 10, "person2",
        "unallocated", null, "100_person1", "expense", "manual", null,
        "2026-10-08T10:00:00.000Z",
      );
      insertExpense.run(
        "e5", "alice", "2026-10", "2026-10-09", "Règlement", 45, "person1",
        "unallocated", null, "100_person2", "expense", "settlement", null,
        "2026-10-09T10:00:00.000Z",
      );
      db.prepare(
        `INSERT INTO tricount_configs (user_id, month, p1_income, p2_income)
         VALUES ('alice', '2026-10', 1000, 3000)`,
      ).run();
      const insertIncome = db.prepare(
        `INSERT INTO tricount_incomes
           (id, user_id, month, date, label, amount, beneficiary_person_id, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      insertIncome.run(
        "i1", "alice", "2026-10", "2026-10-01", "Salaire", 2000, "person2",
        "manual", "2026-10-01T09:00:00.000Z",
      );
      // Revenu porté par bob : person2 = alice.
      insertIncome.run(
        "i2", "bob", "2026-10", "2026-10-02", "Prime", 500, "person2",
        "manual", "2026-10-02T09:00:00.000Z",
      );

      const requested = requestLegacyMigration(db, {
        requester: "alice",
        partner: "bob",
        groupName: "Foyer Couple",
      });
      expect(requested.status).toBe("pending");
      // Le demandeur ne peut pas consentir à sa propre place (404 discret).
      expect(() =>
        respondLegacyMigration(db, { id: requested.id, actor: "alice", accept: true }),
      ).toThrowError(TricountError);
      expect(
        listGroupsForUser(db, "alice").some((item) => item.group.name === "Foyer Couple"),
      ).toBe(false);

      const accepted = respondLegacyMigration(db, {
        id: requested.id,
        actor: "bob",
        accept: true,
      });
      expect(accepted.status).toBe("accepted");
      expect(accepted.groupId).toBeTruthy();

      const groups = listGroupsForUser(db, "bob");
      const migrated = groups.find((item) => item.group.id === accepted.groupId);
      expect(migrated).toBeTruthy();
      expect(migrated!.group.name).toBe("Foyer Couple");
      expect(migrated!.members.map((member) => member.username).sort()).toEqual([
        "alice",
        "bob",
      ]);
      expect(migrated!.members.find((member) => member.username === "alice")?.role).toBe(
        "owner",
      );
      const expenses = listGroupExpenses(db, {
        groupId: accepted.groupId,
        actor: "bob",
      });
      expect(expenses).toHaveLength(5);
      const byLabel = (label: string) =>
        expenses.find((expense) => expense.label === label)!;
      expect(byLabel("Courses")).toMatchObject({
        amount: 90,
        payerUsername: "alice",
        splitMode: "equal",
        pocketName: "Courses",
      });
      expect(byLabel("Courses").shares).toEqual([
        { username: "alice", amount: 45, amountCents: 4500 },
        { username: "bob", amount: 45, amountCents: 4500 },
      ]);
      // 100 % person2 (bob) : alice paie pour bob.
      expect(byLabel("Cadeau Bob")).toMatchObject({
        amount: 20,
        payerUsername: "alice",
        splitMode: "full",
      });
      expect(byLabel("Cadeau Bob").shares).toEqual([
        { username: "bob", amount: 20, amountCents: 2000 },
      ]);
      // Prorata des revenus configurés : 1000 / 3000 = 25 % / 75 %.
      expect(byLabel("Loyer prorata")).toMatchObject({
        amount: 100,
        payerUsername: "alice",
        splitMode: "proportional",
      });
      expect(byLabel("Loyer prorata").shares).toEqual([
        { username: "alice", amount: 25, amountCents: 2500 },
        { username: "bob", amount: 75, amountCents: 7500 },
      ]);
      // Ligne du profil bob : person2 = alice paie, 100 % person1 = bob.
      expect(byLabel("Avance Alice pour Bob")).toMatchObject({
        amount: 10,
        payerUsername: "alice",
        splitMode: "full",
      });
      expect(byLabel("Avance Alice pour Bob").shares).toEqual([
        { username: "bob", amount: 10, amountCents: 1000 },
      ]);
      // Règlement historique conservé comme règlement.
      expect(byLabel("Règlement")).toMatchObject({
        amount: 45,
        payerUsername: "alice",
        splitMode: "full",
        source: "settlement",
        nature: "settlement",
      });
      const incomes = listGroupIncomes(db, {
        groupId: accepted.groupId,
        actor: "alice",
      });
      expect(incomes).toHaveLength(2);
      expect(incomes.find((income) => income.label === "Salaire")).toMatchObject({
        amount: 2000,
        beneficiaryUsername: "bob",
      });
      expect(incomes.find((income) => income.label === "Prime")).toMatchObject({
        amount: 500,
        beneficiaryUsername: "alice",
      });
      // Soldes : 45 + 20 + 75 + 10 + 45 = 195 € pour alice.
      expect(getGroupBalances(db, accepted.groupId).balances).toEqual([
        { username: "alice", balanceCents: 19500, balance: 195 },
        { username: "bob", balanceCents: -19500, balance: -195 },
      ]);

      // Idempotence : pas de second groupe ni double copie.
      expect(() =>
        respondLegacyMigration(db, { id: requested.id, actor: "bob", accept: true }),
      ).toThrowError(TricountError);
      expect(() =>
        requestLegacyMigration(db, { requester: "alice", partner: "bob" }),
      ).toThrowError(TricountError);
      expect(() =>
        requestLegacyMigration(db, { requester: "bob", partner: "alice" }),
      ).toThrowError(TricountError);
      expect(
        listGroupsForUser(db, "alice").filter((item) => item.group.name === "Foyer Couple"),
      ).toHaveLength(1);
      expect(
        listGroupExpenses(db, { groupId: accepted.groupId, actor: "alice" }),
      ).toHaveLength(5);

      // Refus puis nouvelle demande acceptée pour un autre couple.
      const declined = requestLegacyMigration(db, {
        requester: "carol",
        partner: "dave",
        groupName: "Autre couple",
      });
      expect(
        respondLegacyMigration(db, { id: declined.id, actor: "dave", accept: false })
          .status,
      ).toBe("declined");
      expect(listGroupsForUser(db, "carol")).toHaveLength(0);
      const retried = requestLegacyMigration(db, {
        requester: "carol",
        partner: "dave",
        groupName: "Autre couple",
      });
      expect(retried.status).toBe("pending");
      const accepted2 = respondLegacyMigration(db, {
        id: retried.id,
        actor: "dave",
        accept: true,
      });
      expect(accepted2.status).toBe("accepted");
    } finally {
      db.close();
    }
  });
});

describe("étape 4 — API Tricount multi-membres", () => {
  it("gère les invitations, l'accès aux groupes et les soldes via HTTP", async () => {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const owner = `TriOwner_${suffix}`;
    const member = `TriMember_${suffix}`;
    const stranger = `TriStranger_${suffix}`;
    await ensureTestSession(owner);
    await ensureTestSession(member);
    await ensureTestSession(stranger);

    const call = async (user: string, method: string, path: string, body?: unknown) => {
      const cookie = await ensureTestSession(user);
      const response = await fetch(`${TEST_SERVER.baseUrl}/api${path}`, {
        method,
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      let payload: any = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      return { response, payload };
    };

    const created = await call(owner, "POST", "/mage/tricount/groups", {
      name: "Coloc API",
    });
    expect(created.response.status).toBe(201);
    const groupId = created.payload.group.id;

    // Invitation d'un membre existant.
    const invited = await call(
      owner,
      "POST",
      `/mage/tricount/groups/${groupId}/invitations`,
      { username: member },
    );
    expect(invited.response.status).toBe(201);

    const invitations = await call(member, "GET", "/mage/tricount/invitations");
    expect(invitations.payload.invitations).toHaveLength(1);
    expect(invitations.payload.invitations[0].groupName).toBe("Coloc API");

    // Avant acceptation, le membre et l'étranger reçoivent 404.
    expect((await call(member, "GET", `/mage/tricount/groups/${groupId}`)).response.status).toBe(404);
    expect((await call(stranger, "GET", `/mage/tricount/groups/${groupId}`)).response.status).toBe(404);

    const accepted = await call(
      member,
      "POST",
      `/mage/tricount/invitations/${invitations.payload.invitations[0].id}/accept`,
      {},
    );
    expect(accepted.response.status).toBe(200);
    const detail = await call(member, "GET", `/mage/tricount/groups/${groupId}`);
    expect(detail.response.status).toBe(200);
    expect(detail.payload.members).toHaveLength(2);

    // Dépense ajoutée par le membre, payée par le propriétaire.
    const expense = await call(member, "POST", `/mage/tricount/groups/${groupId}/expenses`, {
      label: "Courses",
      amount: 60,
      date: "2026-12-12",
      payerUsername: owner,
      splitMode: "equal",
    });
    expect(expense.response.status).toBe(201);

    const afterExpense = await call(member, "GET", `/mage/tricount/groups/${groupId}`);
    const balanceByUser = Object.fromEntries(
      afterExpense.payload.balances.map(
        (entry: { username: string; balanceCents: number }) => [
          entry.username,
          entry.balanceCents,
        ],
      ),
    );
    expect(balanceByUser).toEqual({ [owner]: 3000, [member]: -3000 });

    // L'étranger ne peut ni lire les dépenses ni en ajouter (404).
    expect(
      (await call(stranger, "GET", `/mage/tricount/groups/${groupId}/expenses`)).response.status,
    ).toBe(404);
    expect(
      (
        await call(stranger, "POST", `/mage/tricount/groups/${groupId}/expenses`, {
          label: "Intrusion",
          amount: 10,
          date: "2026-12-12",
          payerUsername: stranger,
          splitMode: "full",
          shares: [{ username: stranger }],
        })
      ).response.status,
    ).toBe(404);

    const settled = await call(
      member,
      "POST",
      `/mage/tricount/groups/${groupId}/settlements`,
      {
        fromUsername: member,
        toUsername: owner,
        amount: 30,
        date: "2026-12-13",
      },
    );
    expect(settled.response.status).toBe(201);
    expect(
      settled.payload.detail.balances.every(
        (entry: { balanceCents: number }) => entry.balanceCents === 0,
      ),
    ).toBe(true);

    const income = await call(owner, "POST", `/mage/tricount/groups/${groupId}/incomes`, {
      label: "Prime",
      amount: 100,
      date: "2026-12-14",
      beneficiaryUsername: member,
    });
    expect(income.response.status).toBe(201);
    const incomes = await call(member, "GET", `/mage/tricount/groups/${groupId}/incomes`);
    expect(incomes.payload.incomes).toHaveLength(1);
  });
});
