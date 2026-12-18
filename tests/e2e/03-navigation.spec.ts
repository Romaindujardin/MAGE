import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Navigation et en-tête", () => {
  test("la barre latérale mène à toutes les pages principales", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "nav" });
    const nav = page.locator("aside nav");
    await expect(nav.getByRole("link", { name: "Tricount", exact: true })).toHaveCount(0);

    const destinations: Array<{ link: string; url: RegExp; heading?: string; text?: string }> = [
      { link: "Patrimoine", url: /\/patrimoine$/, heading: "Patrimoine" },
      { link: "Marché", url: /\/market$/, heading: "Marché" },
      { link: "Budget", url: /\/budget$/, heading: "Budget" },
      { link: "Épargne", url: /\/savings$/, heading: "Épargne & Placements Réels" },
      { link: "Mage", url: /\/ai-analysis$/, heading: "Conseiller IA" },
      { link: "Synthèse", url: /\/$/, text: "Patrimoine net" },
    ];

    for (const destination of destinations) {
      await nav.getByRole("link", { name: destination.link, exact: true }).click();
      await expect(page).toHaveURL(destination.url);
      if (destination.heading) {
        await expect(
          page.getByRole("heading", { level: 1, name: destination.heading, exact: true }),
        ).toBeVisible();
      } else {
        await expect(page.getByText(destination.text!, { exact: true }).first()).toBeVisible();
      }
    }
    await context.close();
  });

  test("la sous-page Stratégie de Budget s'ouvre depuis le menu", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "stratnav" });
    const nav = page.locator("aside nav");
    await nav.getByRole("link", { name: "Budget", exact: true }).click();
    await expect(page).toHaveURL(/\/budget$/);

    const toggle = nav.getByRole("button", { name: "Afficher la sous-page Stratégie" });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(
      nav.getByRole("button", { name: "Masquer la sous-page Stratégie" }),
    ).toHaveAttribute("aria-expanded", "true");

    await nav.getByRole("link", { name: "Stratégie", exact: true }).click();
    await expect(page).toHaveURL(/\/strategy(\?.*)?$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(page.getByText("Plan sauvegardé !")).toHaveCount(0);
    await context.close();
  });

  test("les commandes d'en-tête changent le thème, le masquage et la devise", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "header" });
    const header = page.locator("header");
    await expect(
      header.getByRole("button", { name: "Passer en mode clair" }),
    ).toHaveCount(0);
    await header.getByRole("button", { name: "Afficher les icônes" }).click();

    const themeButton = header.getByRole("button", { name: "Passer en mode clair" });
    await expect(themeButton).toBeVisible();
    await themeButton.click();
    await expect(
      header.getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeVisible();

    const maskButton = header.getByRole("button", { name: "Masquer les chiffres" });
    await maskButton.click();
    await expect(
      header.getByRole("button", { name: "Afficher les chiffres" }),
    ).toBeVisible();
    await header.getByRole("button", { name: "Afficher les chiffres" }).click();

    const currencyButton = header.getByRole("button", {
      name: "Basculer entre Euro et Dollar",
    });
    await expect(currencyButton).toHaveAttribute("title", /Devise actuelle : EUR/);
    await currencyButton.click();
    await expect(currencyButton).toHaveAttribute("title", /Devise actuelle : USD/);
    await currencyButton.click();
    await expect(currencyButton).toHaveAttribute("title", /Devise actuelle : EUR/);
    await context.close();
  });

  test("l'en-tête affiche la date et l'heure et replie les icônes", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "headerclock" });
    const header = page.locator("header");
    await expect(
      header.getByRole("button", { name: "Ajouter des actifs" }),
    ).toHaveCount(0);
    const clock = header.locator("time");
    await expect(clock).toBeVisible();
    await expect(clock).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    await expect(clock).toContainText(/\d{2}:\d{2}/);

    const toggle = header.getByRole("button", { name: "Afficher les icônes" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(
      header.getByRole("button", { name: "Masquer les icônes" }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      header.getByRole("button", {
        name: `Verrouiller la session de ${profile.username}`,
      }),
    ).toBeVisible();
    await context.close();
  });
});

test.describe("Redirections des anciennes routes", () => {
  test("/banking redirige vers /patrimoine", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "redirbank" });
    await page.goto("/banking");
    await expect(page).toHaveURL(/\/patrimoine$/);
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();
    await context.close();
  });

  test("/marche redirige vers /market", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "redirmarche" });
    await page.goto("/marche");
    await expect(page).toHaveURL(/\/market$/);
    await expect(page.getByRole("heading", { level: 1, name: "Marché", exact: true })).toBeVisible();
    await context.close();
  });

  test("/investments redirige vers l'onglet crypto du patrimoine", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "redirinvest" });
    await page.goto("/investments");
    await expect(page).toHaveURL(/\/patrimoine\?tab=crypto$/);
    await expect(page.getByRole("heading", { name: "Actifs Crypto & Web3" })).toBeVisible();
    await context.close();
  });

  test("/admin/accounts redirige vers les paramètres du compte", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "rediradmin" });
    await page.goto("/admin/accounts");
    await expect(page).toHaveURL(/\/settings\/[^/]+$/);
    await expect(page.getByRole("heading", { name: /Paramètres de/ })).toBeVisible();
    await context.close();
  });

  test("/household redirige vers les paramètres du compte", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "redirfoyer" });
    await page.goto("/household");
    await expect(page).toHaveURL(/\/settings\/[^/]+$/);
    await expect(page.getByRole("heading", { name: /Paramètres de/ })).toBeVisible();
    await context.close();
  });

  test("/tricount redirige vers Budget", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "redirtricount" });
    await page.goto("/tricount");
    await expect(page).toHaveURL(/\/budget$/);
    await expect(page.getByRole("heading", { level: 1, name: "Budget" })).toBeVisible();
    await context.close();
  });
});
