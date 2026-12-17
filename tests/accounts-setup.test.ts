// Tests des comptes, rôles, statuts et jetons d'action (étape 1).
import "./shims";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  consumeAccountToken,
  countActiveAdmins,
  countAccounts,
  createAccountAsync,
  createAccountToken,
  createFirstAdminAsync,
  getAccount,
  isActiveAccount,
  isAdminUser,
  listAccounts,
  listPublicAccounts,
  needsSetup,
  revokeAccountTokens,
  setAccountRole,
  setAccountStatus,
} from "../server/services/accountService.js";
import { createAuthSession, validateAuthSession } from "../server/services/sessionService.js";
import { createApiToken, verifyBearerToken } from "../server/services/apiTokenService.js";
import { apiAs, postJson } from "./helpers";
import { TEST_SERVER, ensureTestSession } from "./shims";

const makeDb = () => {
  const db = new Database(":memory:");
  initializeMageSchema(db);
  return db;
};

const expectLastAdminError = (action: () => unknown) => {
  let caught: { code?: string } | null = null;
  try {
    action();
  } catch (error) {
    caught = error as { code?: string };
  }
  expect(caught?.code).toBe("LAST_ADMIN");
};

describe("accountService — comptes et rôles", () => {
  it("crée le premier admin de façon atomique et refuse un second premier admin", async () => {
    const db = makeDb();
    try {
      expect(needsSetup(db)).toBe(true);
      expect(countAccounts(db)).toBe(0);

      const admin = await createFirstAdminAsync(db, {
        username: "camille",
        displayName: "Camille Martin",
        password: "MotDePasse-123!",
      });
      expect(admin).toMatchObject({
        username: "camille",
        displayName: "Camille Martin",
        role: "admin",
        status: "active",
        createdBy: "setup",
      });
      expect(needsSetup(db)).toBe(false);
      expect(countAccounts(db)).toBe(1);
      expect(isAdminUser(db, "camille")).toBe(true);
      expect(countActiveAdmins(db)).toBe(1);

      await expect(
        createFirstAdminAsync(db, {
          username: "second",
          password: "MotDePasse-123!",
        }),
      ).rejects.toMatchObject({ code: "SETUP_ALREADY_CLAIMED" });
      expect(countAccounts(db)).toBe(1);
    } finally {
      db.close();
    }
  });

  it("crée des membres par défaut, avec nom affiché et validations", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        displayName: "Administrateur",
        password: "MotDePasse-123!",
      });
      const member = await createAccountAsync(db, {
        username: "coloc",
        password: "MotDePasse-123!",
        displayName: "  Léa   Dupont  ",
      });
      expect(member).toMatchObject({
        username: "coloc",
        displayName: "Léa Dupont",
        role: "member",
        status: "active",
      });
      expect(isAdminUser(db, "coloc")).toBe(false);

      // Sans nom affiché, l'identifiant sert de nom.
      const fallback = await createAccountAsync(db, {
        username: "sansnom",
        password: "MotDePasse-123!",
      });
      expect(fallback.displayName).toBe("sansnom");

      await expect(
        createAccountAsync(db, {
          username: "coloc",
          password: "MotDePasse-123!",
        }),
      ).rejects.toThrow(/déjà configuré/i);
      await expect(
        createAccountAsync(db, {
          username: "x",
          password: "MotDePasse-123!",
          role: "superadmin",
        }),
      ).rejects.toThrow(/Rôle/i);
      await expect(
        createAccountAsync(db, {
          username: "y",
          password: "MotDePasse-123!",
          displayName: "n".repeat(81),
        }),
      ).rejects.toThrow(/80/);
    } finally {
      db.close();
    }
  });

  it("liste les comptes actifs publiquement sans secret et masque les comptes désactivés", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        displayName: "Administrateur",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "lea",
        displayName: "Léa",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "inactif",
        displayName: "Inactif",
        password: "MotDePasse-123!",
      });
      setAccountStatus(db, "inactif", "disabled");

      const publicAccounts = listPublicAccounts(db);
      expect(publicAccounts.map((account) => account.username)).toEqual([
        "admin",
        "lea",
      ]);
      expect(publicAccounts[0]).toEqual({
        username: "admin",
        displayName: "Administrateur",
        role: "admin",
      });
      for (const account of publicAccounts) {
        expect(account).not.toHaveProperty("password_hash");
        expect(account).not.toHaveProperty("salt");
        expect(account).not.toHaveProperty("session_version");
      }
      expect(listAccounts(db).map((a) => a.username)).toEqual(["admin", "lea"]);
      expect(listAccounts(db, { includeDisabled: true }).map((a) => a.username)).toEqual([
        "admin",
        "lea",
        "inactif",
      ]);
    } finally {
      db.close();
    }
  });

  it("désactive un compte, révoque ses sessions et retire son rôle admin", async () => {
    const db = makeDb();
    try {
      const admin = await createFirstAdminAsync(db, {
        username: "admin",
        displayName: "Administrateur",
        password: "MotDePasse-123!",
      });
      expect(admin.role).toBe("admin");
      // Un second admin actif est nécessaire pour pouvoir désactiver le premier.
      await createAccountAsync(db, {
        username: "second",
        password: "MotDePasse-123!",
        role: "admin",
      });
      const raw = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("admin") as { session_version: number };
      const session = createAuthSession(db, {
        username: "admin",
        sessionVersion: raw.session_version,
      });
      // La session est valide avant la désactivation.
      expect(
        validateAuthSession(db, {
          sessionId: session.sessionId,
          username: "admin",
          sessionVersion: raw.session_version,
        }),
      ).toBeTruthy();

      const disabled = setAccountStatus(db, "admin", "disabled");
      expect(disabled.status).toBe("disabled");
      expect(isActiveAccount(db, "admin")).toBe(false);
      expect(isAdminUser(db, "admin")).toBe(false);
      expect(countActiveAdmins(db)).toBe(1);
      const after = getAccount(db, "admin");
      expect(after.status).toBe("disabled");
      const row = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("admin") as { session_version: number };
      expect(row.session_version).toBeGreaterThan(raw.session_version);
      expect(
        validateAuthSession(db, {
          sessionId: session.sessionId,
          username: "admin",
          sessionVersion: row.session_version,
        }),
      ).toBeNull();
    } finally {
      db.close();
    }
  });

  it("promeut un membre en admin et incrémente sa version de session", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "lea",
        password: "MotDePasse-123!",
      });
      const before = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("lea") as { session_version: number };
      const promoted = setAccountRole(db, "lea", "admin");
      expect(promoted.role).toBe("admin");
      expect(isAdminUser(db, "lea")).toBe(true);
      expect(countActiveAdmins(db)).toBe(2);
      const after = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("lea") as { session_version: number };
      expect(after.session_version).toBeGreaterThan(before.session_version);
      expect(() => setAccountRole(db, "lea", "root")).toThrow(/Rôle/i);
    } finally {
      db.close();
    }
  });

  it("refuse de désactiver ou rétrograder le dernier administrateur actif", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "lea",
        password: "MotDePasse-123!",
      });

      expectLastAdminError(() => setAccountStatus(db, "admin", "disabled"));
      expect(getAccount(db, "admin")?.status).toBe("active");
      expectLastAdminError(() => setAccountRole(db, "admin", "member"));
      expect(getAccount(db, "admin")?.role).toBe("admin");

      // Avec un second admin actif, la rétrogradation puis la désactivation
      // du premier sont autorisées.
      setAccountRole(db, "lea", "admin");
      const demoted = setAccountRole(db, "admin", "member");
      expect(demoted.role).toBe("member");
      const promoted = setAccountRole(db, "admin", "admin");
      expect(promoted.role).toBe("admin");
      expect(setAccountStatus(db, "lea", "disabled").status).toBe("disabled");
      // Il ne reste que admin actif : le protéger à nouveau.
      expectLastAdminError(() => setAccountStatus(db, "admin", "invited"));
      expect(countActiveAdmins(db)).toBe(1);
    } finally {
      db.close();
    }
  });

  it("révoque les jetons d'API et refuse leur usage quand le compte est désactivé", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "lea",
        password: "MotDePasse-123!",
      });
      const token = createApiToken(db, "lea", {
        name: "Test",
        scopes: ["read:profile"],
      });
      const rawToken = token.token;
      expect(verifyBearerToken(db, rawToken)?.username).toBe("lea");

      setAccountStatus(db, "lea", "disabled");
      expect(verifyBearerToken(db, rawToken)).toBeNull();
      const row = db
        .prepare("SELECT revoked_at FROM api_tokens WHERE username = ?")
        .get("lea") as { revoked_at: string | null };
      expect(row.revoked_at).toBeTruthy();
    } finally {
      db.close();
    }
  });
});

describe("accountService — jetons d'activation et de réinitialisation", () => {
  it("stocke un hash, consomme une seule fois et respecte l'objet", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: "MotDePasse-123!",
      });
      await createAccountAsync(db, {
        username: "lea",
        password: "MotDePasse-123!",
      });

      const created = createAccountToken(db, {
        username: "lea",
        purpose: "activation",
        createdBy: "admin",
      });
      expect(created.token.length).toBeGreaterThanOrEqual(32);
      const rows = db
        .prepare("SELECT token_hash FROM account_tokens WHERE username = ?")
        .all("lea") as Array<{ token_hash: string }>;
      expect(rows).toHaveLength(1);
      expect(rows[0].token_hash).not.toBe(created.token);
      expect(rows[0].token_hash).not.toContain(created.token);

      // Mauvais objet : refusé sans consommer.
      expect(
        consumeAccountToken(db, created.token, { purpose: "password_reset" }),
      ).toEqual({ ok: false, reason: "invalid" });

      const consumed = consumeAccountToken(db, created.token, {
        purpose: "activation",
      });
      expect(consumed).toEqual({ ok: true, username: "lea", purpose: "activation" });

      // Usage unique.
      expect(
        consumeAccountToken(db, created.token, { purpose: "activation" }),
      ).toEqual({ ok: false, reason: "used" });
      expect(consumeAccountToken(db, "jeton-inconnu")).toEqual({
        ok: false,
        reason: "invalid",
      });
    } finally {
      db.close();
    }
  });

  it("refuse un jeton expiré et invalide l'ancien quand un nouveau est créé", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: "MotDePasse-123!",
      });
      const first = createAccountToken(db, {
        username: "admin",
        purpose: "password_reset",
        ttlMs: 1000,
      });
      expect(
        consumeAccountToken(db, first.token, {
          purpose: "password_reset",
          nowMs: Date.now() + 5000,
        }),
      ).toEqual({ ok: false, reason: "expired" });

      const second = createAccountToken(db, {
        username: "admin",
        purpose: "password_reset",
      });
      const third = createAccountToken(db, {
        username: "admin",
        purpose: "password_reset",
      });
      expect(consumeAccountToken(db, second.token)).toEqual({
        ok: false,
        reason: "used",
      });
      expect(consumeAccountToken(db, third.token)).toEqual({
        ok: true,
        username: "admin",
        purpose: "password_reset",
      });
      expect(revokeAccountTokens(db, "admin")).toBe(0);
    } finally {
      db.close();
    }
  });
});

describe("API — rôles, liste des comptes et statut", () => {
  let disabledUser = "";

  afterEach(() => {
    if (disabledUser) {
      disabledUser = "";
    }
  });

  it("expose la liste publique des comptes actifs avec leur rôle", async () => {
    await ensureTestSession("Romain");
    const response = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/accounts`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as {
      accounts: Array<{ username: string; displayName: string; role: string }>;
    };
    const romain = body.accounts.find((account) => account.username === "Romain");
    expect(romain).toEqual({
      username: "Romain",
      displayName: "Romain",
      role: "admin",
    });
    for (const account of body.accounts) {
      expect(Object.keys(account).sort()).toEqual([
        "displayName",
        "role",
        "username",
      ]);
    }
  });

  it("attribue le rôle admin au premier compte et membre aux comptes provisionnés", async () => {
    const member = `RoleMember_${Date.now()}`;
    await ensureTestSession("Romain");
    const created = await postJson(
      "/mage/auth/setup",
      { username: member, password: "MotDePasse-123!", displayName: "Membre Test" },
      { "X-Setup-Token": TEST_SERVER.setupToken },
    );
    expect(created.status).toBe(201);
    const memberCookie = (created.headers.get("set-cookie") || "").split(";")[0];
    expect(memberCookie).toContain("mage_session=");

    const adminStatus = await apiAs("Romain", "/mage/connections/status");
    expect(adminStatus.status).toBe(200);
    expect((await adminStatus.json()).status.canManage).toBe(true);

    const memberStatus = await fetch(
      `${TEST_SERVER.baseUrl}/api/mage/connections/status`,
      { headers: { Cookie: memberCookie } },
    );
    expect(memberStatus.status).toBe(200);
    expect((await memberStatus.json()).status.canManage).toBe(false);

    const db = new Database(TEST_SERVER.dbPath);
    try {
      const row = db
        .prepare("SELECT role, status, display_name FROM user_credentials WHERE username = ?")
        .get(member) as { role: string; status: string; display_name: string };
      expect(row).toEqual({
        role: "member",
        status: "active",
        display_name: "Membre Test",
      });
    } finally {
      db.close();
    }
  });

  it("refuse la connexion et invalide la session d'un compte désactivé", async () => {
    disabledUser = `Disabled_${Date.now()}`;
    const password = "MotDePasse-123!";
    const created = await postJson(
      "/mage/auth/setup",
      { username: disabledUser, password },
      { "X-Setup-Token": TEST_SERVER.setupToken },
    );
    expect(created.status).toBe(201);
    const cookie = (created.headers.get("set-cookie") || "").split(";")[0];
    expect(cookie).toContain("mage_session=");

    const db = new Database(TEST_SERVER.dbPath);
    try {
      db.prepare(
        "UPDATE user_credentials SET status = 'disabled', updated_at = ? WHERE username = ?",
      ).run(new Date().toISOString(), disabledUser);
    } finally {
      db.close();
    }

    const verify = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: disabledUser, password }),
    });
    expect(verify.status).toBe(403);
    expect((await verify.json()).code).toBe("ACCOUNT_DISABLED");

    const me = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ authenticated: false, username: null });

    const accounts = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/accounts`);
    const list = (await accounts.json()) as {
      accounts: Array<{ username: string }>;
    };
    expect(list.accounts.some((a) => a.username === disabledUser)).toBe(false);
  });
});
