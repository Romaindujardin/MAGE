import { test, expect } from "@playwright/test";

test.describe("Démarrage de l'application", () => {
  test("l'API de santé répond et annonce le service statique", async ({ request }) => {
    const health = await request.get("/api/health");
    expect(health.ok()).toBeTruthy();
    const body = await health.json();
    expect(body).toMatchObject({ ok: true, service: "mage", static: true });
    expect(body.uptime).toBeGreaterThanOrEqual(0);

    const headers = health.headers();
    expect(headers["content-type"]).toContain("application/json");
    expect(headers["cache-control"]).toBe("no-store");
  });

  test("le build Vite est servi avec le titre et les assets publics", async ({ request, page }) => {
    const response = await page.goto("/");
    expect(response?.ok()).toBeTruthy();
    await expect(page).toHaveTitle(/MAGE/i);
    expect(await page.locator('link[rel="icon"]').count()).toBeGreaterThan(0);

    const html = await response!.text();
    expect(html).toContain('<div id="root">');

    for (const asset of ["/favicon.svg", "/mage-entier.svg", "/theme-init.js"]) {
      const assetResponse = await request.get(asset);
      expect(assetResponse.ok(), asset).toBeTruthy();
    }
  });

  test("le serveur répond aussi sur /healthz", async ({ request }) => {
    const response = await request.get("/healthz");
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe("ok");
  });
});
