// Contrat HTTP : statuts d'authentification, création de profil, connexion et
// déconnexion. Les goldens figent les enveloppes d'erreur et de succès.
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "../shims";
import {
  expectGolden,
  jsonRequest,
  loadGolden,
  readJson,
} from "./helpers";

const base = TEST_SERVER.baseUrl;
const goldens = loadGolden("auth");
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

describe("contrat d'authentification", () => {
  it("expose le statut d'un profil inexistant puis existant sans énumérer le nom", async () => {
    const username = `ContratStatut_${runId}`;
    const before = await fetch(
      `${base}/api/mage/auth/status?username=${encodeURIComponent(username)}`,
    );
    expect(before.status).toBe(200);
    expect(before.headers.get("cache-control")).toBe("no-store");
    expectGolden(await readJson(before), goldens.statusNewUser);

    await ensureTestSession(username);
    const after = await fetch(
      `${base}/api/mage/auth/status?username=${encodeURIComponent(username)}`,
    );
    expect(after.status).toBe(200);
    expectGolden(await readJson(after), goldens.statusExistingUser);
  });

  it("refuse /auth/status sans nom d'utilisateur avec l'enveloppe d'erreur", async () => {
    const response = await fetch(`${base}/api/mage/auth/status`);
    expect(response.status).toBe(400);
    expectGolden(await readJson(response), goldens.statusNoUser);
  });

  it("distingue session anonyme et session authentifiée sur /auth/me", async () => {
    const anonymous = await fetch(`${base}/api/mage/auth/me`);
    expect(anonymous.status).toBe(200);
    expectGolden(await readJson(anonymous), goldens.meAnonymous);

    const username = `ContratMe_${runId}`;
    const cookie = await ensureTestSession(username);
    const authenticated = await fetch(`${base}/api/mage/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(authenticated.status).toBe(200);
    expectGolden(await readJson(authenticated), goldens.meAuthenticated, {
      username,
    });
  });

  it("protège /auth/setup par le code d'initialisation et valide le profil", async () => {
    const url = `${base}/api/mage/auth/setup`;
    const username = `ContratSetup_${runId}`;

    const noToken = await jsonRequest(url, {
      body: { username, password: "MotDePasseSolide-123!" },
    });
    expect(noToken.status).toBe(403);
    expectGolden(await readJson(noToken), goldens.setupTokenRequired);

    const badToken = await jsonRequest(url, {
      body: { username, password: "MotDePasseSolide-123!" },
      headers: { "X-Setup-Token": "mauvais-code-initialisation" },
    });
    expect(badToken.status).toBe(403);
    expectGolden(await readJson(badToken), goldens.setupTokenInvalid);

    const invalidUsername = await jsonRequest(url, {
      body: { username: "!", password: "MotDePasseSolide-123!" },
      headers: { "X-Setup-Token": TEST_SERVER.setupToken },
    });
    expect(invalidUsername.status).toBe(400);
    expectGolden(await readJson(invalidUsername), goldens.setupInvalidUsername);

    const weakPassword = await jsonRequest(url, {
      body: { username, password: "court" },
      headers: { "X-Setup-Token": TEST_SERVER.setupToken },
    });
    expect(weakPassword.status).toBe(400);
    expectGolden(await readJson(weakPassword), goldens.setupWeakPassword);
  });

  it("refuse des identifiants incorrects avec le même contrat d'erreur", async () => {
    const response = await jsonRequest(`${base}/api/mage/auth/verify`, {
      body: {
        username: `ContratVerify_${runId}`,
        password: "MauvaisMotDePasse-123!",
      },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectGolden(await readJson(response), goldens.invalidCredentials);
  });

  it("déconnecte une session et accepte aussi un logout anonyme", async () => {
    const anonyme = await jsonRequest(`${base}/api/mage/auth/logout`, {
      body: {},
    });
    expect(anonyme.status).toBe(200);
    expectGolden(await readJson(anonyme), goldens.logout);

    const username = `ContratLogout_${runId}`;
    const cookie = await ensureTestSession(username);
    const response = await jsonRequest(`${base}/api/mage/auth/logout`, {
      body: {},
      headers: { Cookie: cookie },
    });
    expect(response.status).toBe(200);
    expectGolden(await readJson(response), goldens.logout);
  });

  it("renvoie une erreur JSON propre pour un corps JSON invalide", async () => {
    const response = await jsonRequest(`${base}/api/mage/auth/verify`, {
      body: "{invalide",
    });
    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({ error: "JSON invalide" });
  });
});
