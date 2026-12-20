import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Responsive et résilience", () => {
  test("sur mobile, le dock inférieur permet de changer de page", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobile",
      viewport: { width: 390, height: 844 },
    });

    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine" })).toHaveCount(0);
    // La sidebar est masquée sur mobile, seul le dock reste visible.
    await expect(page.locator("aside.sidebar")).toBeHidden();
    await expect(page.locator("button.md\\:hidden")).toHaveCount(0);

    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    await expect(dock).toBeVisible();
    const dockBox = await dock.boundingBox();
    expect(dockBox).not.toBeNull();
    // Le dock est détaché du bas de l'écran par un petit espace.
    const dockGap = 844 - (dockBox!.y + dockBox!.height);
    expect(dockGap).toBeGreaterThanOrEqual(8);
    expect(dockGap).toBeLessThanOrEqual(24);
    // Le dock est légèrement transparent.
    const dockBackground = await dock.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    const dockAlpha = dockBackground.startsWith("rgba")
      ? Number(dockBackground.split(",")[3]?.replace(")", ""))
      : 1;
    expect(dockAlpha).toBeGreaterThan(0.5);
    expect(dockAlpha).toBeLessThan(1);

    // Le dock n'affiche que des icônes, sans nom sous les icônes.
    await expect(dock.getByText("Synthèse", { exact: true })).toHaveCount(0);
    await expect(dock.getByText("Stratégie", { exact: true })).toHaveCount(0);
    await expect(dock.getByText("Profil", { exact: true })).toHaveCount(0);
    const dockLinks = dock.getByRole("link");
    await expect(dockLinks).toHaveCount(7);
    const syntheseLink = dock.getByRole("link", {
      name: "Synthèse",
      exact: true,
    });
    const strategyLink = dock.getByRole("link", {
      name: "Stratégie",
      exact: true,
    });
    await expect(strategyLink).toBeVisible();
    await expect(strategyLink).toHaveAttribute("href", "/strategy");
    await expect(
      syntheseLink.locator(".mobile-dock-indicator"),
    ).toHaveCSS("background-color", "rgb(200, 165, 94)");
    await expect(
      strategyLink.locator(".mobile-dock-indicator"),
    ).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    const dockEntryBoxes = await dockLinks.evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      }),
    );
    for (const entryBox of dockEntryBoxes) {
      expect(entryBox.width).toBeGreaterThanOrEqual(40);
      expect(entryBox.height).toBeGreaterThanOrEqual(40);
    }
    // L'icône est centrée dans le bouton, sans compter le trait doré.
    const iconCenterOffsets = await dock
      .locator("a, button")
      .evaluateAll((els) =>
        els.map((el) => {
          const entry = el.getBoundingClientRect();
          const icon = el.querySelector(
            "svg, img, span:not(.mobile-dock-indicator)",
          );
          if (!icon) return null;
          const iconBox = icon.getBoundingClientRect();
          return Math.abs(
            iconBox.top +
              iconBox.height / 2 -
              (entry.top + entry.height / 2),
          );
        }),
      );
    for (const offset of iconCenterOffsets) {
      expect(offset).not.toBeNull();
      expect(offset!).toBeLessThanOrEqual(1);
    }

    // Le bouton Profil ouvre le menu du compte au-dessus du dock.
    const profileButton = dock.getByRole("button", { name: /Profil de/ });
    await profileButton.click();
    await expect(page.getByText("Verrouiller la session")).toBeVisible();
    const profileMenu = page.getByTestId("mobile-profile-menu");
    const profileMenuBox = await profileMenu.boundingBox();
    expect(profileMenuBox).not.toBeNull();
    expect(profileMenuBox!.x).toBeGreaterThan(0);
    // Le menu du profil prend seulement la largeur nécessaire, pas celle du dock.
    expect(profileMenuBox!.width).toBeLessThan(dockBox!.width - 20);
    expect(profileMenuBox!.x + profileMenuBox!.width).toBeLessThanOrEqual(390);
    await page.keyboard.press("Escape");
    await expect(page.getByText("Verrouiller la session")).toHaveCount(0);

    const patrimoineLink = dock.getByRole("link", { name: "Patrimoine", exact: true });
    await patrimoineLink.click();
    await expect(page).toHaveURL(/\/patrimoine$/);
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();
    await expect(patrimoineLink).toHaveAttribute("aria-current", "page");
    await expect(
      patrimoineLink.locator(".mobile-dock-indicator"),
    ).toHaveCSS("background-color", "rgb(200, 165, 94)");
    await expect(
      syntheseLink.locator(".mobile-dock-indicator"),
    ).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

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
