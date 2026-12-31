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
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "href",
      "/manifest.webmanifest",
    );
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      "crossorigin",
      "use-credentials",
    );
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "href",
      "/apple-touch-icon.png?v=4",
    );
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
      "content",
      "#0a0a0a",
    );
    await expect(
      page.locator('meta[name="apple-mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");

    const html = await response!.text();
    expect(html).toContain('<div id="root">');

    for (const asset of [
      "/favicon.ico",
      "/favicon.svg",
      "/mage-entier.svg",
      "/theme-init.js",
      "/apple-touch-icon.png",
      "/apple-touch-icon-precomposed.png",
      "/icon-192.png",
      "/icon-512.png",
      "/icon-maskable-512.png",
    ]) {
      const assetResponse = await request.get(asset);
      expect(assetResponse.ok(), asset).toBeTruthy();
    }

    const manifestResponse = await request.get("/manifest.webmanifest");
    expect(manifestResponse.ok()).toBeTruthy();
    expect(manifestResponse.headers()["content-type"]).toContain(
      "manifest+json",
    );
    const manifest = await manifestResponse.json();
    expect(manifest).toMatchObject({
      name: "MAGE — Suivi de patrimoine",
      short_name: "MAGE",
      display: "standalone",
      start_url: "/",
      theme_color: "#0a0a0a",
    });
    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ src: "/icon-192.png", sizes: "192x192" }),
        expect.objectContaining({ src: "/icon-512.png", sizes: "512x512" }),
        expect.objectContaining({
          src: "/icon-maskable-512.png",
          purpose: "maskable",
        }),
      ]),
    );
  });

  test("le serveur répond aussi sur /healthz", async ({ request }) => {
    const response = await request.get("/healthz");
    expect(response.status()).toBe(200);
    expect(await response.text()).toBe("ok");
  });
});
