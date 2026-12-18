// Tests étape 3 : partage explicite en lecture entre membres et tableau de
// bord « foyer » agrégé uniquement sur les comptes partagés.
import "./shims";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  createAccountAsync,
  createFirstAdminAsync,
  setAccountRole,
} from "../server/services/accountService.js";
import { MageRepository } from "../server/services/mageRepository.js";
import {
  SharingError,
  getHouseholdOverview,
  listAccountShares,
  replaceAccountShares,
} from "../server/services/sharingService.js";
import { TEST_SERVER, ensureTestSession } from "./shims";

const makeDb = () => {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  initializeMageSchema(db);
  return db;
};

const seedAccounts = async (db: Database.Database) => {
  await createFirstAdminAsync(db, { username: "admin", password: "MotDePasse-123!" });
  await createAccountAsync(db, { username: "lea", password: "MotDePasse-123!" });
  await createAccountAsync(db, { username: "marc", password: "MotDePasse-123!" });
  await createAccountAsync(db, { username: "nina", password: "MotDePasse-123!" });
  setAccountRole(db, "admin", "admin");
};

describe("étape 3 — partage explicite en lecture", () => {
  it("garde un compte privé par défaut puis le partage en lecture à un membre choisi", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const repo = new MageRepository(db);
      const account = repo.createAccount("lea", {
        name: "Livret A",
        type: "SAVINGS",
        balance: 1500,
        currency: "EUR",
      });

      // Privé par défaut.
      expect(repo.listAccounts("marc")).toHaveLength(0);
      expect(repo.getAccount(account.id, "marc")).toBeNull();
      expect(repo.listTransactions(account.id, "marc")).toHaveLength(0);

      // Lea partage avec Marc uniquement.
      const shares = replaceAccountShares(db, {
        accountId: account.id,
        ownerId: "lea",
        members: ["marc"],
      });
      expect(shares).toHaveLength(1);
      expect(shares[0]).toMatchObject({
        memberUsername: "marc",
        permission: "read",
      });

      // Marc voit le compte en lecture.
      const marcAccounts = repo.listAccounts("marc");
      expect(marcAccounts.map((item) => item.id)).toEqual([account.id]);
      expect(repo.getAccount(account.id, "marc")?.name).toBe("Livret A");

      // Nina ne voit rien.
      expect(repo.listAccounts("nina")).toHaveLength(0);
      expect(repo.getAccount(account.id, "nina")).toBeNull();

      // L'écriture reste réservée au propriétaire.
      expect(repo.updateAccount(account.id, "marc", { balance: 9999 })).toBeNull();
      expect(repo.getOwnedAccount(account.id, "marc")).toBeNull();
      expect(repo.getOwnedAccount(account.id, "lea")?.balance).toBe(1500);

      // Un co-owner en lecture seule (même admin) ne peut pas contourner.
      expect(repo.updateAccount(account.id, "admin", { balance: 1 })).toBeNull();
      setAccountRole(db, "admin", "admin");
      expect(repo.getAccount(account.id, "admin")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("valide les membres actifs et réserve la gestion des partages au propriétaire", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const repo = new MageRepository(db);
      const account = repo.createAccount("lea", {
        name: "PEL",
        type: "SAVINGS",
        balance: 5000,
      });

      expect(() =>
        replaceAccountShares(db, {
          accountId: account.id,
          ownerId: "marc",
          members: ["nina"],
        }),
      ).toThrowError(SharingError);

      try {
        replaceAccountShares(db, {
          accountId: account.id,
          ownerId: "marc",
          members: ["nina"],
        });
      } catch (error) {
        expect((error as SharingError).status).toBe(404);
        expect((error as SharingError).code).toBe("ACCOUNT_NOT_FOUND");
      }

      try {
        replaceAccountShares(db, {
          accountId: account.id,
          ownerId: "lea",
          members: ["inconnu"],
        });
      } catch (error) {
        expect((error as SharingError).code).toBe("MEMBER_NOT_FOUND");
      }

      // Le propriétaire ne peut pas se partager à lui-même.
      const self = replaceAccountShares(db, {
        accountId: account.id,
        ownerId: "lea",
        members: ["lea"],
      });
      expect(self).toEqual([]);

      // Remplacement idempotent de la liste.
      replaceAccountShares(db, {
        accountId: account.id,
        ownerId: "lea",
        members: ["marc", "nina", "marc"],
      });
      expect(
        listAccountShares(db, account.id).map((share) => share.memberUsername),
      ).toEqual(["marc", "nina"]);
      replaceAccountShares(db, {
        accountId: account.id,
        ownerId: "lea",
        members: [],
      });
      expect(listAccountShares(db, account.id)).toEqual([]);
      expect(repo.getAccount(account.id, "marc")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("agrège le foyer uniquement avec les comptes possédés et explicitement partagés", async () => {
    const db = makeDb();
    try {
      await seedAccounts(db);
      const repo = new MageRepository(db);
      const leaAccount = repo.createAccount("lea", {
        name: "Compte courant Lea",
        type: "CHECKING",
        balance: 1000,
        currency: "EUR",
      });
      repo.createAccount("lea", {
        name: "Livret Lea",
        type: "SAVINGS",
        balance: 500,
        currency: "EUR",
      });
      repo.createAccount("marc", {
        name: "Compte courant Marc",
        type: "CHECKING",
        balance: 2000,
        currency: "EUR",
      });
      repo.createAccount("marc", {
        name: "Compte USD",
        type: "CHECKING",
        balance: 100,
        currency: "USD",
      });
      repo.createAccount("nina", {
        name: "Compte privé Nina",
        type: "CHECKING",
        balance: 9999,
        currency: "EUR",
      });
      replaceAccountShares(db, {
        accountId: leaAccount.id,
        ownerId: "lea",
        members: ["marc"],
      });

      const leaOverview = getHouseholdOverview(db, "lea");
      expect(leaOverview.accounts.map((account) => account.name).sort()).toEqual([
        "Compte courant Lea",
        "Livret Lea",
      ]);
      expect(leaOverview.totals.sharedCount).toBe(0);
      const leaShared = leaOverview.accounts.find(
        (account) => account.name === "Compte courant Lea",
      );
      expect(leaShared).toMatchObject({ access: "owner", shareCount: 1 });
      const leaPrivate = leaOverview.accounts.find(
        (account) => account.name === "Livret Lea",
      );
      expect(leaPrivate).toMatchObject({ access: "owner", shareCount: 0 });

      const marcOverview = getHouseholdOverview(db, "marc");
      expect(marcOverview.accounts.map((account) => account.name).sort()).toEqual([
        "Compte USD",
        "Compte courant Lea",
        "Compte courant Marc",
      ]);
      expect(marcOverview.totals.sharedCount).toBe(1);
      const byCurrency = Object.fromEntries(
        marcOverview.totals.byCurrency.map((entry) => [entry.currency, entry.balance]),
      );
      expect(byCurrency).toEqual({ EUR: 3000, USD: 100 });
      const shared = marcOverview.accounts.find(
        (account) => account.name === "Compte courant Lea",
      );
      expect(shared).toMatchObject({ access: "shared", ownerId: "lea" });

      const ninaOverview = getHouseholdOverview(db, "nina");
      expect(ninaOverview.accounts.map((account) => account.name)).toEqual([
        "Compte privé Nina",
      ]);
    } finally {
      db.close();
    }
  });

  it("expose l'API de partage avec 404 pour un compte étranger et un tableau de bord foyer", async () => {
    await ensureTestSession("Romain");
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const owner = `ShareOwner_${suffix}`;
    const member = `ShareMember_${suffix}`;
    const stranger = `ShareStranger_${suffix}`;
    await ensureTestSession(owner);
    await ensureTestSession(member);
    await ensureTestSession(stranger);

    const call = async (
      user: string,
      method: string,
      path: string,
      body?: unknown,
    ) => {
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

    // Compte créé par le propriétaire via l'API patrimoine.
    const created = await call(owner, "POST", "/mage/accounts", {
      user_id: owner,
      name: "Compte Partagé",
      type: "CHECKING",
      balance: 250,
      currency: "EUR",
    });
    expect(created.response.status).toBe(201);
    const accountId = created.payload.account.id;

    // Étranger : 404 discret pour la gestion des partages.
    const foreignShares = await call(stranger, "GET", `/mage/accounts/${accountId}/shares`);
    expect(foreignShares.response.status).toBe(404);
    const foreignPut = await call(stranger, "PUT", `/mage/accounts/${accountId}/shares`, {
      members: [stranger],
    });
    expect(foreignPut.response.status).toBe(404);

    // Avant partage : le membre ne voit pas le compte dans le foyer.
    const before = await call(member, "GET", "/mage/household/overview");
    expect(before.response.status).toBe(200);
    expect(
      before.payload.accounts.some((account: { id: string }) => account.id === accountId),
    ).toBe(false);

    // Partage par le propriétaire.
    const put = await call(owner, "PUT", `/mage/accounts/${accountId}/shares`, {
      members: [member],
    });
    expect(put.response.status).toBe(200);
    expect(put.payload.shares[0].memberUsername).toBe(member);

    // Le membre voit le compte en lecture dans le foyer et le patrimoine.
    const after = await call(member, "GET", "/mage/household/overview");
    const sharedRow = after.payload.accounts.find(
      (account: { id: string }) => account.id === accountId,
    );
    expect(sharedRow).toMatchObject({ access: "shared", ownerId: owner });
    const accountsList = await call(member, "GET", `/mage/accounts?user_id=${member}`);
    expect(accountsList.response.status).toBe(200);
    expect(
      accountsList.payload.accounts.some(
        (account: { id: string }) => account.id === accountId,
      ),
    ).toBe(true);

    // Le membre (non propriétaire) ne peut ni gérer les partages ni modifier.
    const memberShares = await call(member, "GET", `/mage/accounts/${accountId}/shares`);
    expect(memberShares.response.status).toBe(404);
    const memberPatch = await call(member, "PATCH", `/mage/accounts/${accountId}`, {
      user_id: member,
      balance: 9999,
    });
    expect(memberPatch.response.ok).toBe(false);
    const ownerCheck = await call(owner, "GET", `/mage/accounts?user_id=${owner}`);
    const account = ownerCheck.payload.accounts.find(
      (item: { id: string }) => item.id === accountId,
    );
    expect(account.balance).toBe(250);
  });

  it("interdit toute écriture partagée sur biens, prêts, valorisations et snapshots (SEC-01)", async () => {
    await ensureTestSession("Romain");
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const owner = `AssetOwner_${suffix}`;
    const member = `AssetMember_${suffix}`;
    const stranger = `AssetStranger_${suffix}`;
    await ensureTestSession(owner);
    await ensureTestSession(member);
    await ensureTestSession(stranger);

    const call = async (
      user: string,
      method: string,
      path: string,
      body?: unknown,
    ) => {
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

    // Bien créé par le propriétaire, avec son compte et son snapshot initial.
    const createdProperty = await call(owner, "POST", "/mage/properties", {
      user_id: owner,
      name: "Maison Partagée",
      address: "1 rue de la Paix",
      city: "Paris",
      purchase_price: 200000,
      current_value: 250000,
    });
    expect(createdProperty.response.status).toBe(201);
    const propertyId = createdProperty.payload.property.id;
    const propertyAccountId = createdProperty.payload.account.id;
    expect(
      (
        await call(owner, "PUT", `/mage/accounts/${propertyAccountId}/shares`, {
          members: [member],
        })
      ).response.status,
    ).toBe(200);

    // Lecture partagée : bien, valorisations et snapshots sont visibles.
    const memberProperty = await call(
      member,
      "GET",
      `/mage/properties/${propertyId}?user_id=${member}`,
    );
    expect(memberProperty.response.status).toBe(200);
    expect(memberProperty.payload.property.name).toBe("Maison Partagée");
    const memberSnapshots = await call(
      member,
      "GET",
      `/mage/accounts/${propertyAccountId}/snapshots?user_id=${member}`,
    );
    expect(memberSnapshots.response.status).toBe(200);
    expect(memberSnapshots.payload.snapshots.length).toBeGreaterThanOrEqual(1);
    expect(memberSnapshots.payload.snapshots[0].balance).toBe(250000);

    // Le propriétaire crée une valorisation manuelle, visible en lecture.
    const ownerValuation = await call(
      owner,
      "POST",
      `/mage/properties/${propertyId}/valuate`,
      { user_id: owner, mode: "manual", value: 260000 },
    );
    expect(ownerValuation.response.status).toBe(200);
    const memberValuations = await call(
      member,
      "GET",
      `/mage/properties/${propertyId}/valuations?user_id=${member}`,
    );
    expect(memberValuations.response.status).toBe(200);
    expect(memberValuations.payload.valuations).toHaveLength(1);
    expect(memberValuations.payload.valuations[0].estimatedValue).toBe(260000);

    // Le membre partagé ne peut ni modifier, ni valoriser, ni supprimer le bien.
    const forbiddenPatch = await call(member, "PATCH", `/mage/properties/${propertyId}`, {
      user_id: member,
      name: "Bien détourné",
      current_value: 999999,
    });
    expect(forbiddenPatch.response.status).toBe(403);
    const forbiddenValuation = await call(
      member,
      "POST",
      `/mage/properties/${propertyId}/valuate`,
      { user_id: member, mode: "manual", value: 999999 },
    );
    expect(forbiddenValuation.response.status).toBe(403);
    const forbiddenDelete = await call(
      member,
      "DELETE",
      `/mage/properties/${propertyId}?user_id=${member}`,
    );
    expect(forbiddenDelete.response.status).toBe(403);

    // Aucune écriture n'a eu lieu : bien, valorisations et snapshots inchangés.
    const ownerProperty = await call(
      owner,
      "GET",
      `/mage/properties/${propertyId}?user_id=${owner}`,
    );
    expect(ownerProperty.response.status).toBe(200);
    expect(ownerProperty.payload.property.name).toBe("Maison Partagée");
    expect(ownerProperty.payload.property.currentValue).toBe(260000);
    const ownerValuations = await call(
      owner,
      "GET",
      `/mage/properties/${propertyId}/valuations?user_id=${owner}`,
    );
    expect(ownerValuations.payload.valuations).toHaveLength(1);
    const ownerSnapshots = await call(
      owner,
      "GET",
      `/mage/accounts/${propertyAccountId}/snapshots?user_id=${owner}`,
    );
    expect(ownerSnapshots.payload.snapshots).toHaveLength(1);

    // Prêt partagé : lecture autorisée, modification et suppression interdites.
    const createdLoan = await call(owner, "POST", "/mage/loans", {
      user_id: owner,
      name: "Prêt Partagé",
      principal: 10000,
      annual_rate: 2,
      start_date: "2026-01-01",
      term_months: 24,
    });
    expect(createdLoan.response.status).toBe(201);
    const loanId = createdLoan.payload.loan.id;
    const loanAccountId = createdLoan.payload.account.id;
    expect(
      (
        await call(owner, "PUT", `/mage/accounts/${loanAccountId}/shares`, {
          members: [member],
        })
      ).response.status,
    ).toBe(200);
    const memberLoans = await call(member, "GET", `/mage/loans?user_id=${member}`);
    expect(memberLoans.response.status).toBe(200);
    expect(
      memberLoans.payload.loans.some((loan: { id: string }) => loan.id === loanId),
    ).toBe(true);
    const forbiddenLoanPatch = await call(member, "PATCH", `/mage/loans/${loanId}`, {
      user_id: member,
      name: "Prêt détourné",
    });
    expect(forbiddenLoanPatch.response.status).toBe(403);
    const forbiddenLoanDelete = await call(
      member,
      "DELETE",
      `/mage/loans/${loanId}?user_id=${member}`,
    );
    expect(forbiddenLoanDelete.response.status).toBe(403);
    const ownerLoans = await call(owner, "GET", `/mage/loans?user_id=${owner}`);
    expect(ownerLoans.response.status).toBe(200);
    expect(
      ownerLoans.payload.loans.find((loan: { id: string }) => loan.id === loanId)?.name,
    ).toBe("Prêt Partagé");

    // Ressource étrangère : 404 discret.
    const strangerPatch = await call(stranger, "PATCH", `/mage/properties/${propertyId}`, {
      user_id: stranger,
      name: "Intrus",
    });
    expect(strangerPatch.response.status).toBe(404);
  });
});
