import { test, expect } from "@playwright/test";
import {
  DEFAULT_PASSWORD,
  openAuthenticatedApp,
  setupProfileViaApi,
  uniqueUsername,
} from "./helpers";

test.describe("Épargne et stratégie", () => {
  test("la page Épargne affiche les indicateurs, graphiques et poches", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "savings" });
    await page.goto("/savings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Épargne & Placements Réels" }),
    ).toBeVisible();
    await expect(page.getByText("Capital suivi", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Moyenne Mensuelle", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Taux d'Épargne Moyen", { exact: true }).first()).toBeVisible();

    await expect(page.getByRole("button", { name: "Évolution par poche" })).toBeVisible();
    await page.getByRole("button", { name: "Capital cumulé" }).click();
    await page.getByRole("button", { name: "Répartition globale" }).click();
    await page.getByRole("button", { name: "Évolution par poche" }).click();

    await expect(page.getByText(/Détail des Poches d'Épargne \(\d+\)/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Toutes \(/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Actives \(/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Historiques \(/ })).toBeVisible();
    await context.close();
  });

  test("la recherche et les filtres de poches masquent les poches non correspondantes", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "savingsfilter" });
    await page.goto("/savings");
    const search = page.getByPlaceholder("Rechercher une poche...");
    await expect(search).toBeVisible();
    await expect(page.getByRole("button", { name: /^Toutes \(/ })).toBeVisible();

    await search.fill("poche-inexistante-xyz");
    await expect(page.getByText("Aucune poche trouvée pour ce filtre.")).toBeVisible();
    await expect(page.getByText(/Détail des Poches d'Épargne \(0\)/)).toBeVisible();

    await search.fill("");
    await expect(page.getByText("Aucune poche trouvée pour ce filtre.")).toHaveCount(0);
    await expect(page.getByText(/Détail des Poches d'Épargne \([1-9]\d*\)/)).toBeVisible();

    await page.getByRole("button", { name: /^Historiques \(/ }).click();
    await expect(page.getByRole("button", { name: /^Toutes \(/ })).toBeVisible();
    await page.getByRole("button", { name: /^Actives \(/ }).click();
    await expect(page.getByText(/Détail des Poches d'Épargne \([1-9]\d*\)/)).toBeVisible();
    await context.close();
  });

  test("la stratégie d'épargne permet de sauvegarder le plan et de passer en mode couple", async ({ browser, request }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "strategy" });
    // Un second compte membre est nécessaire pour activer le mode Couple :
    // il est créé côté serveur sans écraser la session du navigateur.
    await setupProfileViaApi(request, {
      username: uniqueUsername("partenaire"),
      password: DEFAULT_PASSWORD,
    });
    await page.reload();
    await expect(page.getByRole("navigation")).toBeVisible();
    await page.goto("/strategy");
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Sauvegarder le plan" }).click();
    await expect(page.getByText("Plan sauvegardé !")).toBeVisible();

    // Avec deux comptes actifs, la stratégie démarre en mode Couple :
    // ouvrir le menu, passer en Solo, puis revenir en Couple.
    await page.getByRole("button", { name: "Mode Couple" }).click();
    await page.getByRole("button", { name: "Mode Solo" }).click();
    await expect(page.getByRole("button", { name: "Mode Solo" })).toBeVisible();
    await page.getByRole("button", { name: "Mode Solo" }).click();
    await page.getByRole("button", { name: "Mode Couple" }).click();
    await expect(page.getByRole("button", { name: "Mode Couple" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Onglets de vue" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "Onglets de vue" }).getByRole("button").first(),
    ).toBeVisible();

    await page.getByRole("button", { name: "Sauvegarder le plan" }).click();
    await expect(page.getByText("Plan sauvegardé !")).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Mode Couple" })).toBeVisible();
    await context.close();
  });
});
