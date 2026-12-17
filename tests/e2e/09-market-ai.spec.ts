import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Marché", () => {
  test("la page Marché affiche ses trois onglets et bascule entre eux", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "market" });
    await page.goto("/market");
    await expect(page.getByRole("heading", { level: 1, name: "Marché", exact: true })).toBeVisible();
    await expect(page.getByText("Analyse par transparence (Look-Through) des ETF et Fonds")).toBeVisible();
    await page.getByRole("button", { name: "Baromètres & Grands Indices" }).click();
    await expect(page.getByText("Baromètres & Grands Indices Mondiaux")).toBeVisible();

    await page.getByRole("button", { name: "Recherche & Fiche Titre" }).click();
    await expect(page.getByText("Rechercher un Titre ou ETF")).toBeVisible();
    await expect(page.getByPlaceholder("Ex : CW8, PE500, LVMH, AAPL, BTC...")).toBeVisible();

    await page.getByRole("button", { name: "Répartition & Look-Through ETF" }).click();
    await expect(page.getByText("Analyse par transparence (Look-Through) des ETF et Fonds")).toBeVisible();
    await context.close();
  });

});

test.describe("Conseiller IA", () => {
  test("la page Mage affiche l'avertissement de clé et le formulaire de question", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "mage" });
    await page.goto("/ai-analysis");
    await expect(page.getByRole("heading", { level: 1, name: "Conseiller IA" })).toBeVisible();
    await expect(page.getByText("Clé API Gemini non configurée")).toBeVisible();
    await expect(page.getByText(`Profil de ${profile.username}`)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Votre question", exact: true })).toBeVisible();

    const textarea = page.locator("textarea");
    await expect(textarea).toBeVisible();
    await textarea.fill("Analyse ma stratégie d'épargne");
    await expect(textarea).toHaveValue("Analyse ma stratégie d'épargne");
    await expect(page.getByRole("button", { name: "Demander conseil" })).toBeDisabled();
    await context.close();
  });

  test("le lien paramètres depuis l'IA ouvre les paramètres du profil", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "aiparam" });
    await page.goto("/ai-analysis");
    await page.getByRole("link", { name: "paramètres", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/settings/${profile.username}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: `Paramètres de ${profile.username}` }),
    ).toBeVisible();
    await context.close();
  });
});
