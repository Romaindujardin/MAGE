import { test, expect } from "@playwright/test";
import { createAccountViaApi, openAuthenticatedApp } from "./helpers";

test.describe("Patrimoine", () => {
  test("les onglets Comptes, Crypto, Connexions, Immobilier et Prêts s'affichent", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "patrimoines" });
    await page.goto("/patrimoine");
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();

    await expect(page.getByText("Comptes normalisés")).toBeVisible();

    await page.getByRole("button", { name: "Crypto", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Actifs Crypto & Web3" })).toBeVisible();

    await page.getByRole("button", { name: "Connexions", exact: true }).click();
    await expect(page.getByText("Connexion bancaire — Enable Banking")).toBeVisible();

    await page.getByRole("button", { name: "Immobilier", exact: true }).click();
    await expect(page.getByText("Estimation automatique à partir des ventes DVF")).toBeVisible();

    await page.getByRole("button", { name: "Prêts", exact: true }).click();
    await expect(page.getByText("Prêts immobiliers", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Comptes", exact: true }).click();
    await expect(page.getByText("Comptes normalisés")).toBeVisible();
    await context.close();
  });

  test("le lien profond ?tab=crypto ouvre directement l'onglet Crypto", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "patrimdeep" });
    await page.goto("/patrimoine?tab=crypto");
    await expect(page.getByRole("heading", { name: "Actifs Crypto & Web3" })).toBeVisible();
    await expect(page.getByText("Comptes normalisés")).toHaveCount(0);
    await context.close();
  });

  test("création, détail, modification et suppression d'un compte manuel depuis l'interface", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "patrimcrud" });

    await page.goto("/patrimoine");
    await expect(page.getByText("Aucun compte", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Compte", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ajouter un compte manuel" })).toBeVisible();
    await expect(page.getByLabel(/^Nom/)).toBeVisible();
    await page.getByLabel(/^Nom/).fill("Livret E2E");
    await page.getByLabel(/^Type/).selectOption("SAVINGS");
    await page.getByLabel(/^Solde total/).fill("1500.50");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();

    await expect(page.getByText("Livret E2E", { exact: true })).toBeVisible();
    await expect(page.getByText("Compte ajouté.")).toBeVisible();

    let accountsResponse = await page.request.get("/api/mage/accounts");
    let accounts = (await accountsResponse.json()).accounts as Array<{ id: string; name: string; balance: number }>;
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ name: "Livret E2E", balance: 1500.5 });

    // Détail et modification.
    await page.getByText("Livret E2E", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Modifier", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Modifier", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Modifier le compte" })).toBeVisible();
    await page.getByLabel(/^Nom/).fill("Livret E2E Modifié");
    await page.getByLabel(/^Solde total/).fill("2000");
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText("Livret E2E Modifié", { exact: true })).toBeVisible();
    await expect(page.getByText(/2\s*000,00\s*€/).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText("Livret E2E Modifié", { exact: true })).toBeVisible();
    accountsResponse = await page.request.get("/api/mage/accounts");
    accounts = (await accountsResponse.json()).accounts;
    expect(accounts[0]).toMatchObject({ name: "Livret E2E Modifié", balance: 2000 });

    // Suppression avec confirmation.
    await page.getByText("Livret E2E Modifié", { exact: true }).click();
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Supprimer", exact: true }).click();
    await expect(page.getByText("Livret E2E Modifié", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Compte supprimé.")).toBeVisible();
    await expect(page.getByText("Aucun compte", { exact: true })).toBeVisible();

    accountsResponse = await page.request.get("/api/mage/accounts");
    accounts = (await accountsResponse.json()).accounts;
    expect(accounts).toHaveLength(0);
    await context.close();
  });

  test("le filtre Tous / Manuels / Connectés compte les comptes affichés", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "patrimfilter" });
    await createAccountViaApi(context, { name: "Compte Manuel Filtre", type: "CHECKING", balance: 100 });
    await page.goto("/patrimoine");
    await expect(page.getByText("Compte Manuel Filtre", { exact: true })).toBeVisible();
    await expect(page.getByText("1 compte affiché")).toBeVisible();

    await page.getByRole("button", { name: "Connectés", exact: true }).click();
    await expect(page.getByText("0 compte affiché")).toBeVisible();
    await expect(page.getByText("Compte Manuel Filtre", { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Manuels", exact: true }).click();
    await expect(page.getByText("Compte Manuel Filtre", { exact: true })).toBeVisible();
    await expect(page.getByText("1 compte affiché")).toBeVisible();

    await page.getByRole("button", { name: "Tous", exact: true }).click();
    await expect(page.getByText("Compte Manuel Filtre", { exact: true })).toBeVisible();
    await context.close();
  });
});
