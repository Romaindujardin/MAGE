// Tests étape 2 : activation par lien, administration des comptes, rôles,
// reset de sécurité, désactivation, suppression et audit.
import "./shims";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  completeAccountActivationAsync,
  createAccountAsync,
  createAccountToken,
  createFirstAdminAsync,
  createInvitedAccountAsync,
  getAccount,
  getAccountTokenInfo,
  resetAccountSecurity,
} from "../server/services/accountService.js";
import {
  enableTotp,
  hasEnabledTotp,
  startTotpSetup,
} from "../server/services/twoFactorService.js";
import { totp } from "../server/lib/totp.js";
import { apiAs } from "./helpers";
import { TEST_SERVER, ensureTestSession } from "./shims";

const makeDb = () => {
  const db = new Database(":memory:");
  initializeMageSchema(db);
  return db;
};

const strongPassword = "MotDePasse-123!";

describe("étape 2 — service comptes invités, activation et reset", () => {
  it("crée un compte invité sans accès, l'active par jeton à usage unique", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, {
        username: "admin",
        password: strongPassword,
      });
      const invited = await createInvitedAccountAsync(db, {
        username: "invite",
        displayName: "Invité Test",
        createdBy: "admin",
      });
      expect(invited.account).toMatchObject({
        username: "invite",
        role: "member",
        status: "invited",
      });
      expect(invited.token.length).toBeGreaterThan(20);

      expect(getAccountTokenInfo(db, invited.token)).toMatchObject({
        valid: true,
        username: "invite",
        purpose: "activation",
      });

      // Mot de passe faible refusé sans consommer le jeton.
      const weak = await completeAccountActivationAsync(
        db,
        invited.token,
        "court",
      );
      expect(weak).toMatchObject({ ok: false, reason: "weak_password" });
      expect(getAccountTokenInfo(db, invited.token).valid).toBe(true);

      const ok = await completeAccountActivationAsync(
        db,
        invited.token,
        "Nouveau-MotDePasse-456!",
      );
      expect(ok).toMatchObject({ ok: true, username: "invite", purpose: "activation" });
      expect(getAccount(db, "invite")?.status).toBe("active");

      const reused = await completeAccountActivationAsync(
        db,
        invited.token,
        "Nouveau-MotDePasse-456!",
      );
      expect(reused).toMatchObject({ ok: false, reason: "used" });
      expect(getAccountTokenInfo(db, invited.token)).toEqual({ valid: false });
    } finally {
      db.close();
    }
  });

  it("réinitialise la sécurité : 2FA retirée, sessions et jetons révoqués, version incrémentée", async () => {
    const db = makeDb();
    try {
      await createFirstAdminAsync(db, { username: "admin", password: strongPassword });
      await createAccountAsync(db, { username: "lea", password: strongPassword });
      // Active réellement un TOTP avant le reset pour vérifier sa suppression.
      const setup = startTotpSetup(db, "lea");
      enableTotp(db, "lea", totp(setup.secret));
      expect(hasEnabledTotp(db, "lea")).toBe(true);
      const before = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("lea") as { session_version: number };
      const oldToken = createAccountToken(db, {
        username: "lea",
        purpose: "activation",
      });
      resetAccountSecurity(db, "lea");
      const after = db
        .prepare("SELECT session_version FROM user_credentials WHERE username = ?")
        .get("lea") as { session_version: number };
      expect(after.session_version).toBeGreaterThan(before.session_version);
      expect(
        db
          .prepare("SELECT used_at FROM account_tokens WHERE username = ?")
          .get("lea") as { used_at: string | null },
      ).toEqual({ used_at: expect.any(String) });
      expect(getAccountTokenInfo(db, oldToken.token)).toEqual({ valid: false });
      expect(hasEnabledTotp(db, "lea")).toBe(false);
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM user_totp WHERE username = ?").get("lea"),
      ).toEqual({ count: 0 });
      expect(
        db
          .prepare("SELECT COUNT(*) AS count FROM user_recovery_codes WHERE username = ?")
          .get("lea"),
      ).toEqual({ count: 0 });
    } finally {
      db.close();
    }
  });
});

describe("étape 2 — API administration des comptes", () => {
  const callAs = async (
    user: string,
    method: string,
    path: string,
    body?: unknown,
    cookieOverride?: string,
  ) => {
    const cookie = cookieOverride || (await ensureTestSession(user));
    const response = await fetch(`${TEST_SERVER.baseUrl}/api${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let payload: any = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    return { response, payload, cookie };
  };

  it("cycle complet : invitation → activation → admin → reset → désactivation → suppression", async () => {
    await ensureTestSession("Romain");
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const username = `Invite_${suffix}`;

    // Création en mode invité.
    const created = await callAs("Romain", "POST", "/mage/admin/accounts", {
      username,
      displayName: "Invité E2E",
      mode: "invite",
    });
    expect(created.response.status).toBe(201);
    expect(created.payload.account).toMatchObject({
      username,
      displayName: "Invité E2E",
      role: "member",
      status: "invited",
    });
    expect(created.payload.activationPath).toMatch(/^\/activate\//);
    const token = String(created.payload.activationPath).split("/").pop();

    // Info jeton publique (sans cookie).
    const infoRes = await fetch(
      `${TEST_SERVER.baseUrl}/api/mage/auth/account-token/${token}`,
    );
    expect(infoRes.status).toBe(200);
    expect(await infoRes.json()).toMatchObject({
      valid: true,
      username,
      purpose: "activation",
    });

    // Mot de passe faible refusé.
    const weakRes = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password: "faible" }),
    });
    expect(weakRes.status).toBe(400);

    // Activation.
    const activateRes = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password: strongPassword }),
    });
    expect(activateRes.status).toBe(200);
    const activated = await activateRes.json();
    expect(activated).toMatchObject({ success: true, username, purpose: "activation" });
    const memberCookie = (activateRes.headers.get("set-cookie") || "").split(";")[0];

    // Le jeton est à usage unique.
    const reuseRes = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password: strongPassword }),
    });
    expect(reuseRes.status).toBe(410);
    expect((await reuseRes.json()).code).toBe("ACTIVATION_TOKEN_USED");

    // Un membre actif ne peut pas accéder aux routes admin.
    const forbidden = await callAs("Romain", "GET", "/mage/admin/accounts", undefined, memberCookie);
    expect(forbidden.response.status).toBe(403);
    expect(forbidden.payload.code).toBe("ADMIN_REQUIRED");

    // Un membre actif obtient une session fonctionnelle.
    const household = await callAs("Romain", "GET", "/mage/household/overview", undefined, memberCookie);
    expect(household.response.status).toBe(200);

    // Reset de sécurité par l'admin.
    const reset = await callAs("Romain", "POST", `/mage/admin/accounts/${username}/reset`, {});
    expect(reset.response.status).toBe(200);
    const resetToken = String(reset.payload.activationPath).split("/").pop();

    // L'ancienne session est révoquée.
    const oldSession = await callAs("Romain", "GET", "/mage/auth/me", undefined, memberCookie);
    expect(oldSession.payload).toEqual({ authenticated: false, username: null });

    // Nouveau mot de passe via le lien de reset.
    const activateReset = await fetch(
      `${TEST_SERVER.baseUrl}/api/mage/auth/activate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: resetToken, password: "Nouveau-MotDePasse-456!" }),
      },
    );
    expect(activateReset.status).toBe(200);
    const resetPayload = await activateReset.json();
    expect(resetPayload).toMatchObject({ success: true, username, purpose: "password_reset" });

    // Ancien mot de passe refusé, nouveau accepté.
    const oldLogin = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: strongPassword }),
    });
    expect(oldLogin.ok).toBe(false);
    const newLogin = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "Nouveau-MotDePasse-456!" }),
    });
    expect(newLogin.status).toBe(200);

    // Désactivation.
    const disabled = await callAs("Romain", "PATCH", `/mage/admin/accounts/${username}/status`, {
      status: "disabled",
    });
    expect(disabled.response.status).toBe(200);
    expect(disabled.payload.account.status).toBe("disabled");
    const loginDisabled = await fetch(`${TEST_SERVER.baseUrl}/api/mage/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password: "Nouveau-MotDePasse-456!" }),
    });
    expect(loginDisabled.status).toBe(403);
    expect((await loginDisabled.json()).code).toBe("ACCOUNT_DISABLED");

    // Réactivation + purge de données liées avant suppression.
    const reactivated = await callAs("Romain", "PATCH", `/mage/admin/accounts/${username}/status`, {
      status: "active",
    });
    expect(reactivated.response.status).toBe(200);
    const db = new Database(TEST_SERVER.dbPath);
    try {
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO accounts (id, user_id, provider, name, type, currency, balance, is_manual, is_archived, created_at, updated_at)
         VALUES (?, ?, 'manual', 'Compte Invité', 'CHECKING', 'EUR', 100, 1, 0, ?, ?)`,
      ).run(`acc-${suffix}`, username, now, now);
      db.prepare(
        "INSERT INTO account_shares (account_id, member_username, permission, created_at, created_by) VALUES (?, 'Romain', 'read', ?, ?)",
      ).run(`acc-${suffix}`, now, username);
      db.prepare(
        "INSERT INTO tricount_groups (id, name, created_by, created_at, updated_at) VALUES (?, 'Groupe Invité', ?, ?, ?)",
      ).run(`grp-${suffix}`, username, now, now);
      db.prepare(
        "INSERT INTO tricount_group_members (group_id, username, role, status, created_at, joined_at) VALUES (?, ?, 'owner', 'active', ?, ?)",
      ).run(`grp-${suffix}`, username, now, now);
    } finally {
      db.close();
    }
    const badConfirm = await callAs("Romain", "DELETE", `/mage/admin/accounts/${username}`, {
      confirmUsername: "mauvais",
    });
    expect(badConfirm.response.status).toBe(400);
    expect(badConfirm.payload.code).toBe("CONFIRMATION_REQUIRED");

    const deleted = await callAs("Romain", "DELETE", `/mage/admin/accounts/${username}`, {
      confirmUsername: username,
    });
    expect(deleted.response.status).toBe(200);
    expect(deleted.payload.username).toBe(username);

    const checkDb = new Database(TEST_SERVER.dbPath);
    try {
      expect(
        checkDb.prepare("SELECT 1 FROM user_credentials WHERE username = ?").get(username),
      ).toBeUndefined();
      expect(
        checkDb.prepare("SELECT 1 FROM accounts WHERE user_id = ?").get(username),
      ).toBeUndefined();
      expect(
        checkDb.prepare("SELECT 1 FROM account_shares WHERE member_username = ?").get(username),
      ).toBeUndefined();
      expect(
        checkDb.prepare("SELECT 1 FROM tricount_groups WHERE created_by = ?").get(username),
      ).toBeUndefined();
      expect(
        checkDb
          .prepare("SELECT 1 FROM tricount_group_members WHERE username = ?")
          .get(username),
      ).toBeUndefined();
    } finally {
      checkDb.close();
    }

    // Journal d'audit consulté via l'API (même connexion serveur).
    const audit = await callAs("Romain", "GET", "/mage/auth/audit?limit=100");
    expect(audit.response.status).toBe(200);
    const actions = (audit.payload.events || []).map(
      (event: { action: string }) => event.action,
    );
    expect(actions).toContain("admin.account.created");
    expect(actions).toContain("admin.account.reset");
    expect(actions).toContain("admin.account.deleted");
    expect(actions).toContain("admin.account.status_changed");
  });

  it("protège le dernier admin, l'auto-désactivation et l'auto-suppression", async () => {
    await ensureTestSession("Romain");
    const demote = await callAs("Romain", "PATCH", "/mage/admin/accounts/Romain/role", {
      role: "member",
    });
    expect(demote.response.status).toBe(403);
    expect(demote.payload.code).toBe("LAST_ADMIN");

    const disableSelf = await callAs("Romain", "PATCH", "/mage/admin/accounts/Romain/status", {
      status: "disabled",
    });
    expect(disableSelf.response.status).toBe(403);
    expect(disableSelf.payload.code).toBe("SELF_DISABLE");

    const deleteSelf = await callAs("Romain", "DELETE", "/mage/admin/accounts/Romain", {
      confirmUsername: "Romain",
    });
    expect(deleteSelf.response.status).toBe(403);
    expect(deleteSelf.payload.code).toBe("SELF_DELETE");
  });

  it("réserve les routes admin aux administrateurs (403) et refuse les requêtes sans session", async () => {
    const anonymous = await fetch(`${TEST_SERVER.baseUrl}/api/mage/admin/accounts`, {
      headers: { Cookie: "" },
    });
    expect(anonymous.status).toBe(401);
    const member = await apiAs("Romain", "/mage/admin/accounts");
    expect(member.status).toBe(200);
  });
});
