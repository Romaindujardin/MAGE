import { test, expect } from "@playwright/test";
import {
  BASE_URL,
  DEFAULT_PASSWORD,
  SETUP_TOKEN,
  openAuthenticatedApp,
  uniqueUsername,
} from "./helpers";

test.describe("Sécurité HTTP et API", () => {
  test("les routes protégées sans session renvoient 401 en JSON, y compris en casse mixte", async ({ request }) => {
    for (const path of [
      "/api/mage/overview",
      "/api/mage/accounts",
      "/API/MAGE/ACCOUNTS",
      "/Api/Mage/Overview",
      "/api/database/wallets",
      "/api/test",
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(401);
      expect(response.headers()["content-type"]).toContain("application/json");
      expect(response.headers()["cache-control"]).toBe("no-store");
      const body = await response.json();
      expect(body).toMatchObject({ code: "AUTH_REQUIRED" });
    }
  });

  test("les routes publiques restent accessibles et bornées", async ({ request }) => {
    const status = await request.get("/api/mage/auth/status?username=profilInconnu");
    expect(status.status()).toBe(200);
    const statusBody = await status.json();
    expect(statusBody).toEqual({
      hasPassword: false,
      setup: { enabled: true, tokenRequired: true },
    });
    expect(statusBody).not.toHaveProperty("username");

    const upper = await request.get("/API/MAGE/AUTH/STATUS?username=profilInconnu");
    expect(upper.status()).toBe(200);

    const oidc = await request.get("/api/oidc/status");
    expect(oidc.status()).toBe(200);

    const cspReport = await request.post("/api/csp-report", {
      data: { "csp-report": { "violated-directive": "script-src" } },
    });
    expect(cspReport.status()).toBe(204);
  });

  test("les en-têtes de sécurité sont appliqués au HTML et à l'API", async ({ request }) => {
    const html = await request.get("/");
    expect(html.ok()).toBeTruthy();
    const htmlHeaders = html.headers();
    expect(htmlHeaders["content-security-policy"]).toContain("default-src 'self'");
    expect(htmlHeaders["content-security-policy"]).toContain("script-src 'self'");
    expect(htmlHeaders["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(htmlHeaders["content-security-policy-report-only"]).toBeUndefined();
    expect(htmlHeaders["x-frame-options"]).toBe("DENY");
    expect(htmlHeaders["x-content-type-options"]).toBe("nosniff");
    expect(htmlHeaders["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(htmlHeaders["permissions-policy"]).toContain("camera=()");
    expect(htmlHeaders["cross-origin-opener-policy"]).toBe("same-origin");
    // Le serveur e2e tourne en HTTP avec TRUST_PROXY=false et HSTS désactivé :
    // aucun HSTS ne doit être émis. Le cas HTTPS est couvert par les tests
    // unitaires (HSTS_ENABLED=true + req.secure).
    expect(htmlHeaders["strict-transport-security"]).toBeUndefined();

    const api = await request.get("/api/health");
    const apiHeaders = api.headers();
    expect(apiHeaders["cache-control"]).toBe("no-store");
    expect(apiHeaders["pragma"]).toBe("no-cache");
    expect(apiHeaders["content-security-policy"]).toBeTruthy();
  });

  test("la création de profil exige le jeton d'initialisation", async ({ request }) => {
    const username = uniqueUsername("token");
    const withoutToken = await request.post("/api/mage/auth/setup", {
      data: { username, password: DEFAULT_PASSWORD },
    });
    expect(withoutToken.status()).toBe(403);
    expect(await withoutToken.json()).toMatchObject({ code: "SETUP_TOKEN_REQUIRED" });

    const badToken = await request.post("/api/mage/auth/setup", {
      headers: { "X-Setup-Token": "mauvais-jeton-0123456789abcdef" },
      data: { username, password: DEFAULT_PASSWORD },
    });
    expect(badToken.status()).toBe(403);
    expect(await badToken.json()).toMatchObject({ code: "SETUP_TOKEN_INVALID" });

    const weakPassword = await request.post("/api/mage/auth/setup", {
      headers: { "X-Setup-Token": SETUP_TOKEN },
      data: { username, password: "court" },
    });
    expect(weakPassword.status()).toBe(400);

    const status = await request.get(`/api/mage/auth/status?username=${username}`);
    expect(await status.json()).toMatchObject({ hasPassword: false });
  });

  test("le contrôle CSRF bloque les mutations cross-origin et accepte la même origine", async ({ browser }) => {
    const { context } = await openAuthenticatedApp(browser, { prefix: "csrf" });

    const crossOrigin = await context.request.post("/api/mage/accounts", {
      headers: { Origin: "https://evil.example" },
      data: { name: "Compte interdit", type: "CHECKING", balance: 100 },
    });
    expect(crossOrigin.status()).toBe(403);
    expect(await crossOrigin.json()).toMatchObject({ code: "CSRF_BLOCKED" });

    const crossSite = await context.request.post("/api/mage/accounts", {
      headers: { "Sec-Fetch-Site": "cross-site" },
      data: { name: "Compte interdit 2", type: "CHECKING", balance: 100 },
    });
    expect(crossSite.status()).toBe(403);
    expect(await crossSite.json()).toMatchObject({ code: "CSRF_BLOCKED" });

    const sameOrigin = await context.request.post("/api/mage/accounts", {
      headers: { Origin: BASE_URL },
      data: { name: "Compte même origine", type: "CHECKING", balance: 100 },
    });
    expect(sameOrigin.status()).toBe(201);
    expect((await sameOrigin.json()).account.name).toBe("Compte même origine");

    const accounts = await context.request.get("/api/mage/accounts");
    const list = (await accounts.json()).accounts as Array<{ name: string }>;
    expect(list.map((a) => a.name)).toEqual(["Compte même origine"]);
    await context.close();
  });

  test("une route API inconnue renvoie 404 JSON avec une session valide et un corps invalide renvoie 400", async ({ browser }) => {
    const { context } = await openAuthenticatedApp(browser, { prefix: "apierrors" });

    const unknown = await context.request.get("/api/mage/route-inexistante");
    expect(unknown.status()).toBe(404);
    expect(await unknown.json()).toEqual({ error: "API route not found" });

    const badJson = await context.request.post("/api/mage/accounts", {
      headers: { "Content-Type": "application/json" },
      data: "{ceci n'est pas du json",
    });
    expect(badJson.status()).toBe(400);
    expect(await badJson.json()).toMatchObject({ error: "JSON invalide" });
    await context.close();
  });
});
