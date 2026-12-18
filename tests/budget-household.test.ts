// Tests des foyers Budget & Stratégie : modes Couple/Famille, invitations
// entre comptes réels, copie des données dans le scope hh_, transfert d'hôte
// et suppression du scope quand le dernier membre quitte.
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  createAccountAsync,
  createFirstAdminAsync,
  setAccountRole,
} from "../server/services/accountService.js";
import {
  BudgetHouseholdError,
  budgetScopeId,
  cancelBudgetHouseholdInvitation,
  createBudgetHousehold,
  getBudgetHouseholdState,
  inviteToBudgetHousehold,
  leaveBudgetHousehold,
  purgeBudgetHouseholdUserRows,
  removeBudgetHouseholdMember,
  respondToBudgetHouseholdInvitation,
  updateBudgetHouseholdMode,
} from "../server/services/budgetHouseholdService.js";

const makeDb = () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  initializeMageSchema(db);
  return db;
};

const seedAccounts = async (db: Database.Database) => {
  await createFirstAdminAsync(db, {
    username: "alice",
    password: "MotDePasse-123!",
  });
  await createAccountAsync(db, { username: "bob", password: "MotDePasse-123!" });
  await createAccountAsync(db, { username: "carol", password: "MotDePasse-123!" });
  await createAccountAsync(db, { username: "dave", password: "MotDePasse-123!" });
  setAccountRole(db, "alice", "admin");
};

describe("foyers Budget & Stratégie", () => {
  it("copie les données de l'hôte dans le scope hh_ et invite un compte réel en mode Couple", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      db.exec(
        "CREATE TABLE IF NOT EXISTS savings_strategies (user_id TEXT PRIMARY KEY, strategy_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
      );
      db.prepare(
        "INSERT INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
      ).run("alice", JSON.stringify({ pockets: ["pea"] }), "2026-01-01T00:00:00.000Z");

      const state = createBudgetHousehold(db, {
        owner: "alice",
        mode: "couple",
        invite: ["bob"],
      });
      expect(state.household).toMatchObject({
        mode: "couple",
        owner: "alice",
        myRole: "owner",
      });
      expect(state.household?.members.map((m) => m.username)).toEqual(["alice"]);
      expect(state.household?.invitations.map((i) => i.username)).toEqual(["bob"]);

      const scopeId = budgetScopeId(state.household!.id);
      const copied = db
        .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
        .get(scopeId) as { strategy_json: string } | undefined;
      expect(copied?.strategy_json).toBe(JSON.stringify({ pockets: ["pea"] }));
      const solo = db
        .prepare("SELECT strategy_json FROM savings_strategies WHERE user_id = ?")
        .get("alice") as { strategy_json: string };
      expect(solo.strategy_json).toBe(JSON.stringify({ pockets: ["pea"] }));

      // Le compte solo hors foyer reste vide.
      expect(getBudgetHouseholdState(db, "bob").household).toBeNull();
      expect(getBudgetHouseholdState(db, "bob").invitations).toHaveLength(1);
    } finally {
      db.close();
    }
  });

  it("sauvegarde automatiquement le budget avant les opérations sur le foyer", async () => {
    const db = makeDb();
    const backupsFor = (scopeId: string) =>
      db
        .prepare(
          `SELECT label, reason, created_by, summary_json
             FROM budget_backups WHERE scope_id = ? ORDER BY rowid ASC`,
        )
        .all(scopeId) as Array<{
        label: string | null;
        reason: string;
        created_by: string;
        summary_json: string;
      }>;
    try {
      await seedAccounts(db);
      db.exec(
        "CREATE TABLE IF NOT EXISTS savings_strategies (user_id TEXT PRIMARY KEY, strategy_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
      );
      db.prepare(
        "INSERT INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
      ).run("alice", JSON.stringify({ pockets: [] }), "2026-01-01T00:00:00.000Z");

      const created = createBudgetHousehold(db, {
        owner: "alice",
        mode: "couple",
        invite: ["bob"],
      });
      const householdId = created.household!.id;
      const householdScope = budgetScopeId(householdId);
      let rows = backupsFor(householdScope);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        label: "Avant création du foyer",
        reason: "pre_household_create",
        created_by: "alice",
      });
      expect(JSON.parse(rows[0].summary_json).hasStrategy).toBe(true);

      respondToBudgetHouseholdInvitation(db, {
        invitationId: created.household!.invitations[0].id,
        username: "bob",
        accept: true,
      });
      rows = backupsFor(householdScope);
      expect(rows.at(-1)).toMatchObject({
        label: "Avant arrivée d'un membre",
        reason: "pre_household_change",
      });

      updateBudgetHouseholdMode(db, { actor: "alice", mode: "family" });
      rows = backupsFor(householdScope);
      expect(rows.at(-1)).toMatchObject({
        label: "Avant changement de mode du foyer",
        reason: "pre_household_change",
      });

      leaveBudgetHousehold(db, { username: "bob" });
      rows = backupsFor(householdScope);
      expect(rows.at(-1)).toMatchObject({
        label: "Avant départ d'un membre",
        reason: "pre_household_change",
      });

      // Dernier membre : l'état du foyer est conservé dans l'espace solo.
      leaveBudgetHousehold(db, { username: "alice" });
      expect(backupsFor(householdScope)).toHaveLength(0);
      const soloRows = backupsFor("alice");
      expect(soloRows).toHaveLength(1);
      expect(soloRows[0]).toMatchObject({
        label: "Avant suppression du foyer",
        reason: "pre_household_change",
        created_by: "alice",
      });
      expect(JSON.parse(soloRows[0].summary_json).hasStrategy).toBe(true);
    } finally {
      db.close();
    }
  });

  it("sauvegarde le foyer avant le retrait d'un membre", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      db.exec(
        "CREATE TABLE IF NOT EXISTS savings_strategies (user_id TEXT PRIMARY KEY, strategy_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
      );
      db.prepare(
        "INSERT INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
      ).run("alice", JSON.stringify({ pockets: [] }), "2026-01-01T00:00:00.000Z");
      const created = createBudgetHousehold(db, {
        owner: "alice",
        mode: "family",
        invite: ["bob", "carol"],
      });
      for (const invitation of created.household!.invitations) {
        respondToBudgetHouseholdInvitation(db, {
          invitationId: invitation.id,
          username: invitation.username,
          accept: true,
        });
      }
      removeBudgetHouseholdMember(db, { actor: "alice", username: "bob" });
      const row = db
        .prepare(
          `SELECT label, reason FROM budget_backups
            WHERE scope_id = ? ORDER BY rowid DESC LIMIT 1`,
        )
        .get(budgetScopeId(created.household!.id)) as {
        label: string;
        reason: string;
      };
      expect(row).toEqual({
        label: "Avant retrait d'un membre",
        reason: "pre_household_change",
      });
    } finally {
      db.close();
    }
  });

  it("valide les modes, refuse les doublons et limite le couple à 2 membres", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      expect(() =>
        createBudgetHousehold(db, { owner: "alice", mode: "invalid", invite: ["bob"] }),
      ).toThrowError(BudgetHouseholdError);
      expect(() =>
        createBudgetHousehold(db, { owner: "alice", mode: "couple", invite: [] }),
      ).toThrowError(/exactement un compte/);
      expect(() =>
        createBudgetHousehold(db, { owner: "alice", mode: "family", invite: ["bob"] }),
      ).toThrowError(/au moins deux comptes/);
      expect(() =>
        createBudgetHousehold(db, {
          owner: "alice",
          mode: "couple",
          invite: ["bob", "ghost"],
        }),
      ).toThrowError(/exactement un compte/);

      const state = createBudgetHousehold(db, {
        owner: "alice",
        mode: "couple",
        invite: ["bob"],
      });
      expect(() =>
        createBudgetHousehold(db, { owner: "alice", mode: "couple", invite: ["carol"] }),
      ).toThrowError(/déjà un foyer/);
      expect(() =>
        inviteToBudgetHousehold(db, { actor: "alice", username: "alice" }),
      ).toThrowError(/vous inviter/);
      expect(() =>
        inviteToBudgetHousehold(db, { actor: "alice", username: "ghost" }),
      ).toThrowError(/n'existe pas/);
      const invitation = state.household!.invitations[0];
      respondToBudgetHouseholdInvitation(db, {
        invitationId: invitation.id,
        username: "bob",
        accept: true,
      });
      expect(() =>
        inviteToBudgetHousehold(db, { actor: "alice", username: "carol" }),
      ).toThrowError(/complet/);
      const bobState = getBudgetHouseholdState(db, "bob");
      expect(bobState.household?.members.map((m) => m.slotId)).toEqual([
        "person1",
        "person2",
      ]);
      // Bob ne peut pas être invité dans un autre foyer.
      expect(() =>
        createBudgetHousehold(db, { owner: "carol", mode: "couple", invite: ["bob"] }),
      ).toThrowError(/déjà partie d'un foyer/);
    } finally {
      db.close();
    }
  });

  it("refuse automatiquement les autres invitations quand une invitation est acceptée", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const aliceState = createBudgetHousehold(db, {
        owner: "alice",
        mode: "couple",
        invite: ["bob"],
      });
      const daveState = createBudgetHousehold(db, {
        owner: "dave",
        mode: "couple",
        invite: ["bob"],
      });
      const invites = getBudgetHouseholdState(db, "bob").invitations;
      expect(invites).toHaveLength(2);
      const aliceInvite = aliceState.household!.invitations[0];
      const daveInvite = daveState.household!.invitations[0];

      const joined = respondToBudgetHouseholdInvitation(db, {
        invitationId: aliceInvite.id,
        username: "bob",
        accept: true,
      });
      expect(joined.household?.id).toBe(aliceState.household!.id);
      expect(getBudgetHouseholdState(db, "bob").invitations).toHaveLength(0);
      const daveInvitations = getBudgetHouseholdState(db, "dave").household!
        .invitations;
      expect(daveInvitations.find((i) => i.id === daveInvite.id)).toBeUndefined();
      expect(() =>
        respondToBudgetHouseholdInvitation(db, {
          invitationId: daveInvite.id,
          username: "bob",
          accept: true,
        }),
      ).toThrowError(/introuvable/);
    } finally {
      db.close();
    }
  });

  it("gère le mode Famille à 3+ membres, le transfert d'hôte et le départ du dernier membre", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const created = createBudgetHousehold(db, {
        owner: "alice",
        mode: "couple",
        invite: ["bob"],
      });
      const householdId = created.household!.id;
      respondToBudgetHouseholdInvitation(db, {
        invitationId: created.household!.invitations[0].id,
        username: "bob",
        accept: true,
      });

      const family = updateBudgetHouseholdMode(db, {
        actor: "alice",
        mode: "family",
      });
      expect(family.household?.mode).toBe("family");
      expect(() =>
        updateBudgetHouseholdMode(db, { actor: "bob", mode: "couple" }),
      ).toThrowError(/hôte/);

      const invited = inviteToBudgetHousehold(db, {
        actor: "alice",
        username: "carol",
      });
      const carolInvite = invited.household!.invitations[0];
      const carolState = respondToBudgetHouseholdInvitation(db, {
        invitationId: carolInvite.id,
        username: "carol",
        accept: true,
      });
      const carolMember = carolState.household!.members.find(
        (m) => m.username === "carol",
      );
      expect(carolMember?.slotId).toBe("person3");
      expect(carolState.household?.members).toHaveLength(3);

      const pending = inviteToBudgetHousehold(db, {
        actor: "alice",
        username: "dave",
      });
      expect(pending.household?.invitations).toHaveLength(1);
      const cancelled = cancelBudgetHouseholdInvitation(db, {
        actor: "alice",
        invitationId: pending.household!.invitations[0].id,
      });
      expect(cancelled.household?.invitations).toHaveLength(0);

      // Alice quitte : l'hôte passe au membre le plus ancien (Bob).
      const afterLeave = leaveBudgetHousehold(db, { username: "alice" });
      expect(afterLeave.household).toBeNull();
      const bobState = getBudgetHouseholdState(db, "bob");
      expect(bobState.household?.owner).toBe("bob");
      expect(bobState.household?.myRole).toBe("owner");
      expect(bobState.household?.members.map((m) => m.username)).toEqual([
        "bob",
        "carol",
      ]);

      // Bob retire Carol, puis quitte : le foyer et le scope hh_ disparaissent.
      db.exec(
        "CREATE TABLE IF NOT EXISTS savings_strategies (user_id TEXT PRIMARY KEY, strategy_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
      );
      db.prepare(
        "INSERT OR REPLACE INTO savings_strategies (user_id, strategy_json, updated_at) VALUES (?, ?, ?)",
      ).run(budgetScopeId(householdId), "{}", "2026-01-01T00:00:00.000Z");
      removeBudgetHouseholdMember(db, { actor: "bob", username: "carol" });
      expect(getBudgetHouseholdState(db, "carol").household).toBeNull();
      const left = leaveBudgetHousehold(db, { username: "bob" });
      expect(left.household).toBeNull();
      expect(
        db
          .prepare("SELECT COUNT(*) AS count FROM budget_households WHERE id = ?")
          .get(householdId),
      ).toEqual({ count: 0 });
      expect(
        db
          .prepare("SELECT COUNT(*) AS count FROM savings_strategies WHERE user_id = ?")
          .get(budgetScopeId(householdId)),
      ).toEqual({ count: 0 });
    } finally {
      db.close();
    }
  });

  it("nettoie les appartenances et invitations d'un profil supprimé", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const created = createBudgetHousehold(db, {
        owner: "alice",
        mode: "family",
        invite: ["bob", "carol"],
      });
      const counts = purgeBudgetHouseholdUserRows(db, "alice");
      expect(counts.budget_household_members).toBe(1);
      expect(counts.budget_households).toBe(1);
      expect(getBudgetHouseholdState(db, "bob").invitations).toHaveLength(0);
      expect(
        db
          .prepare("SELECT COUNT(*) AS count FROM budget_households WHERE id = ?")
          .get(created.household!.id),
      ).toEqual({ count: 0 });
    } finally {
      db.close();
    }
  });
});
