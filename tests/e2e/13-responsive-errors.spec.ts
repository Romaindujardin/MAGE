import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Responsive et résilience", () => {
  test("sur mobile, la barre d'onglets et la feuille Plus permettent de changer de page", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobile",
      viewport: { width: 390, height: 844 },
    });

    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine" })).toHaveCount(0);
    // La sidebar est masquée sur mobile, seule la barre d'onglets reste visible.
    await expect(page.locator("aside.sidebar")).toBeHidden();
    await expect(page.locator("button.md\\:hidden")).toHaveCount(0);

    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    await expect(dock).toBeVisible();
    const dockBox = await dock.boundingBox();
    expect(dockBox).not.toBeNull();
    expect(dockBox!.x).toBe(0);
    expect(dockBox!.width).toBe(390);
    expect(dockBox!.height).toBeGreaterThanOrEqual(56);
    // La barre est ancrée en bas de l'écran, au-dessus de la zone sûre.
    expect(844 - (dockBox!.y + dockBox!.height)).toBeLessThanOrEqual(1);

    const tabbar = page.locator(".mobile-tabbar");
    const dockBackground = await tabbar.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    const dockAlpha = dockBackground.startsWith("rgba")
      ? Number(dockBackground.split(",")[3]?.replace(")", ""))
      : 1;
    expect(dockAlpha).toBeGreaterThan(0.5);
    expect(dockAlpha).toBeLessThan(1);

    // Quatre destinations principales libellées et un bouton Plus.
    for (const name of ["Synthèse", "Patrimoine", "Budget", "Épargne"]) {
      await expect(dock.getByText(name, { exact: true })).toBeVisible();
      await expect(dock.getByRole("link", { name, exact: true })).toBeVisible();
    }
    const dockLinks = dock.getByRole("link");
    await expect(dockLinks).toHaveCount(4);
    const plusButton = dock.getByRole("button", { name: "Plus", exact: true });
    await expect(plusButton).toBeVisible();
    await expect(plusButton).toHaveText("Plus");
    await expect(plusButton).toHaveAttribute("aria-expanded", "false");

    const syntheseLink = dock.getByRole("link", {
      name: "Synthèse",
      exact: true,
    });
    await expect(syntheseLink).toHaveAttribute("aria-current", "page");
    await expect(syntheseLink).toHaveClass(/text-\[#c8a55e\]/);
    await expect(
      dock.getByRole("link", { name: "Patrimoine", exact: true }),
    ).not.toHaveAttribute("aria-current");

    const dockEntryBoxes = await dock.locator("a, button").evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width, height: rect.height };
      }),
    );
    expect(dockEntryBoxes).toHaveLength(5);
    for (const entryBox of dockEntryBoxes) {
      expect(entryBox.left).toBeGreaterThanOrEqual(0);
      expect(entryBox.right).toBeLessThanOrEqual(390);
      expect(entryBox.width).toBeGreaterThanOrEqual(44);
      expect(entryBox.height).toBeGreaterThanOrEqual(44);
    }

    // Le bouton Plus ouvre la feuille des destinations secondaires et du compte.
    await plusButton.click();
    await expect(plusButton).toHaveAttribute("aria-expanded", "true");
    const sheet = page.getByRole("dialog", { name: "Plus" });
    await expect(sheet).toBeVisible();
    await expect(page.getByText("Verrouiller la session")).toBeVisible();
    const sheetBox = await sheet.boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(sheetBox!.x).toBe(0);
    expect(sheetBox!.width).toBe(390);
    expect(sheetBox!.y).toBeGreaterThanOrEqual(0);
    expect(Math.abs(sheetBox!.y + sheetBox!.height - 844)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(plusButton).toHaveAttribute("aria-expanded", "false");

    const patrimoineLink = dock.getByRole("link", { name: "Patrimoine", exact: true });
    await patrimoineLink.click();
    await expect(page).toHaveURL(/\/patrimoine$/);
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();
    await expect(patrimoineLink).toHaveAttribute("aria-current", "page");
    await expect(patrimoineLink).toHaveClass(/text-\[#c8a55e\]/);
    await expect(syntheseLink).not.toHaveAttribute("aria-current");

    // Le contenu reste lisible sans débordement horizontal du document.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);

    // Sur mobile, les champs sont à 16 px (pas de zoom iOS) et le montant
    // ouvre un clavier décimal.
    await dock.getByRole("link", { name: "Budget", exact: true }).click();
    await expect(page).toHaveURL(/\/budget$/);
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await page.getByRole("button", { name: /Nouvelle dépense fixe/ }).click();
    const expenseDialog = page.getByRole("dialog");
    await expect(
      expenseDialog.getByRole("heading", { name: "Nouvelle dépense" }),
    ).toBeVisible();
    const expenseDialogBox = await expenseDialog.boundingBox();
    expect(expenseDialogBox).not.toBeNull();
    expect(expenseDialogBox!.x).toBeGreaterThanOrEqual(0);
    expect(expenseDialogBox!.x + expenseDialogBox!.width).toBeLessThanOrEqual(390);
    expect(expenseDialogBox!.y + expenseDialogBox!.height).toBeLessThanOrEqual(845);
    await expect(expenseDialog.getByPlaceholder("Ex: 45.50")).toHaveAttribute(
      "inputmode",
      "decimal",
    );
    const fieldSizes = await expenseDialog
      .locator("input, select, textarea")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize));
    expect(fieldSizes.length).toBeGreaterThan(0);
    expect(fieldSizes.every((size) => size === "16px")).toBe(true);
    await context.close();
  });

  test("en paysage sur un téléphone tactile, les champs restent à 16 px", async ({
    browser,
  }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobilelandscape",
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      isMobile: true,
    });
    await page.goto("/budget");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await page.getByRole("button", { name: /Nouvelle dépense fixe/ }).click();
    const expenseDialog = page.getByRole("dialog");
    await expect(
      expenseDialog.getByRole("heading", { name: "Nouvelle dépense" }),
    ).toBeVisible();
    await expect(expenseDialog.getByPlaceholder("Ex: 45.50")).toHaveAttribute(
      "inputmode",
      "decimal",
    );
    const fieldSizes = await expenseDialog
      .locator("input, select, textarea")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize));
    expect(fieldSizes.length).toBeGreaterThan(0);
    expect(fieldSizes.every((size) => size === "16px")).toBe(true);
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
