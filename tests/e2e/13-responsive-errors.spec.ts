import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Responsive et résilience", () => {
  test("sur mobile, le menu hamburger ouvre la navigation et permet de changer de page", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobile",
      viewport: { width: 390, height: 844 },
    });

    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine" })).toHaveCount(0);
    const hamburger = page.locator("button.md\\:hidden").first();
    await expect(hamburger).toBeVisible();
    await hamburger.click();

    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar).toHaveClass(/\bopen\b/);
    await sidebar.getByRole("link", { name: "Patrimoine", exact: true }).click();
    await expect(page).toHaveURL(/\/patrimoine$/);
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();
    await expect(sidebar).not.toHaveClass(/\bopen\b/);

    // Le contenu reste lisible sans débordement horizontal du document.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
    await context.close();
  });

  test("une URL inconnue conserve la coquille de l'application sans écran d'erreur", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "unknownroute" });
    await page.goto("/route-qui-nexiste-pas");
    await expect(page.locator("aside")).toBeVisible();
    await expect(page.getByText("Erreur de chargement de la page")).toHaveCount(0);
    await page.locator("aside nav").getByRole("link", { name: "Synthèse", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Patrimoine net", { exact: true }).first()).toBeVisible();
    await context.close();
  });

  test("aucune erreur JavaScript non rattrapée en parcourant les pages principales", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "resilience" });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    for (const path of [
      "/",
      "/patrimoine",
      "/market",
      "/budget",
      "/savings",
      "/strategy",
      "/ai-analysis",
      `/settings/${profile.username}`,
    ]) {
      await page.goto(path);
      await expect(page.locator("aside")).toBeVisible();
      await page.waitForTimeout(600);
      await expect(page.getByText("Erreur de chargement de la page")).toHaveCount(0);
    }
    expect(pageErrors).toEqual([]);
    await context.close();
  });

  test("une erreur 401 sur l'API d'authentification affiche l'écran de connexion sans casser l'application", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "autherr" });
    await page.route("**/api/mage/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentification requise", code: "AUTH_REQUIRED" }),
      }),
    );
    await page.reload();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator("aside")).toBeVisible();
    await expect(page.getByText("Erreur de chargement de la page")).toHaveCount(0);
    await context.close();
  });
});
