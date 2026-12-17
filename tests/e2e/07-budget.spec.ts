import { test, expect } from "@playwright/test";
import { openAuthenticatedApp, todayIso } from "./helpers";

test.describe("Budget et Tricount", () => {
  test("la page Budget affiche les indicateurs et le menu d'ajout", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "budgetview" });
    await page.goto("/budget");
    await expect(page.getByRole("heading", { level: 1, name: "Budget", exact: true })).toBeVisible();
    await expect(page.getByText(/Revenus Réels/).first()).toBeVisible();
    await expect(page.getByText("Dépenses Fixes", { exact: true })).toBeVisible();
    await expect(page.getByText("Capacité d'Épargne", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.getByRole("button", { name: /Nouveau revenu/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Nouvelle dépense fixe/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Nouveau placement/ })).toBeVisible();
    await expect(page.getByText("Voir la stratégie")).toBeVisible();
    await context.close();
  });

  test("ajout d'un revenu puis persistance après rechargement", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "budgetincome" });
    await page.goto("/budget");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await page.getByRole("button", { name: /Nouveau revenu/ }).click();

    await expect(page.getByRole("heading", { name: "Nouveau revenu" })).toBeVisible();
    await page.locator('input[type="date"]').fill(todayIso());
    await page.getByPlaceholder("Ex: 2400.00").fill("2400");
    await page.getByPlaceholder("Ex: Salaire, Prime, Vente, Remboursement...").fill("Salaire E2E");
    await page.getByRole("button", { name: "Ajouter le revenu" }).click();

    await expect(page.getByRole("heading", { name: "Nouveau revenu" })).toHaveCount(0);
    await expect(page.getByText(/Revenu ajouté avec succès/)).toBeVisible();
    await expect(page.getByText("Salaire E2E", { exact: true })).toBeVisible();
    await expect(page.getByText(/2\s*400,00\s*€/).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText(/2\s*400,00\s*€/).first()).toBeVisible();
    await page.getByRole("button", { name: "Dérouler les revenus" }).click();
    await expect(page.getByText("Salaire E2E", { exact: true })).toBeVisible();
    await context.close();
  });

  test("ajout d'une dépense fixe et calcul du total des dépenses", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "budgetexpense" });
    await page.goto("/budget");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await page.getByRole("button", { name: /Nouvelle dépense fixe/ }).click();

    await expect(page.getByRole("heading", { name: "Nouvelle dépense" })).toBeVisible();
    await page.locator('input[type="date"]').fill(todayIso());
    await page.getByPlaceholder("Ex: 45.50").fill("45.50");
    await page.getByPlaceholder("Ex: Courses Carrefour, Loyer, Restaurant...").fill("Courses E2E");
    await page.getByRole("button", { name: "Ajouter la dépense" }).click();

    await expect(page.getByRole("heading", { name: "Nouvelle dépense" })).toHaveCount(0);
    await expect(page.getByText("Courses E2E", { exact: true })).toBeVisible();
    await expect(page.getByText(/45,50\s*€/).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText(/45,50\s*€/).first()).toBeVisible();
    await expect(page.getByText("Autres dépenses / Non classé")).toBeVisible();
    await page.getByText("Autres dépenses / Non classé").click();
    await expect(page.getByText("Courses E2E", { exact: true })).toBeVisible();
    await context.close();
  });

  test("le bouton Voir la stratégie transmet le mois sélectionné", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "budgetstrat" });
    await page.goto("/budget");
    await page.getByRole("button", { name: "Voir la stratégie" }).click();
    await expect(page).toHaveURL(/\/strategy\?mois=\d{4}-\d{2}$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await context.close();
  });
});
