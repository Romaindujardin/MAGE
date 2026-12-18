import { test, expect } from "@playwright/test";
import { E2E_ADMIN_USER } from "./constants";
import {
  DEFAULT_PASSWORD,
  createAccountViaApi,
  openAuthenticatedApp,
  openFreshApp,
  setupProfileViaApi,
  uniqueUsername,
} from "./helpers";

const loginAs = async (
  page: import("@playwright/test").Page,
  password: string,
) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder("••••••••").fill(password);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("navigation")).toBeVisible();
};

test.describe("Étapes 2 et 3 — administration et partage", () => {
  test("admin : création d'un compte invité puis activation par lien", async ({
    browser,
  }) => {
    const { context, page } = await openFreshApp(browser, E2E_ADMIN_USER);
    await loginAs(page, DEFAULT_PASSWORD);

    // L'administration est maintenant dans les paramètres de l'admin.
    await expect(
      page.getByRole("link", { name: "Administration" }),
    ).toHaveCount(0);
    await page.locator("aside").getByRole("button", { name: /Romain/ }).click();
    await page.getByTitle(`Paramètres de mon profil (${E2E_ADMIN_USER})`).click();
    await expect(page).toHaveURL(new RegExp(`/settings/${E2E_ADMIN_USER}$`));
    await expect(
      page.getByRole("heading", { name: "Administration des comptes" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Créer un compte" }).click();
    const createDialog = page.getByRole("dialog");
    await expect(
      createDialog.getByRole("heading", { name: "Créer un compte" }),
    ).toBeVisible();

    const username = uniqueUsername("invite");
    await createDialog.getByLabel("Identifiant").fill(username);
    await createDialog.getByLabel("Nom affiché").fill("Invité E2E");
    await createDialog
      .getByRole("button", { name: "Créer le compte" })
      .click();

    await expect(
      createDialog.getByText(`Compte ${username} créé`, { exact: false }),
    ).toBeVisible();
    const link = await createDialog.locator("code").first().innerText();
    expect(link).toContain("/activate/");
    await createDialog.getByRole("button", { name: "Annuler" }).click();
    await expect(createDialog).toHaveCount(0);

    // La modale de gestion liste bien le compte créé.
    await page.getByRole("button", { name: "Gérer les comptes" }).click();
    const manageDialog = page.getByRole("dialog");
    await expect(
      manageDialog.getByRole("heading", { name: "Comptes & accès" }),
    ).toBeVisible();
    await expect(manageDialog.getByText(username)).toBeVisible();
    await manageDialog.getByRole("button", { name: "Fermer" }).click();
    await expect(manageDialog).toHaveCount(0);
    await context.close();

    // Ouverture du lien d'activation dans un navigateur vierge.
    const activationContext = await browser.newContext();
    const activationPage = await activationContext.newPage();
    await activationPage.goto(link);
    await expect(
      activationPage.getByRole("heading", { name: "Activer votre compte" }),
    ).toBeVisible();
    const passwordInputs = activationPage.locator('input[type="password"]');
    await passwordInputs.nth(0).fill("MotDePasse-Activation-123!");
    await passwordInputs.nth(1).fill("MotDePasse-Activation-123!");
    await activationPage
      .getByRole("button", { name: "Activer mon compte" })
      .click();

    await expect(activationPage.getByRole("navigation")).toBeVisible();
    await expect(activationPage.getByRole("dialog")).toHaveCount(0);
    const me = await activationPage.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({
      authenticated: true,
      username,
    });

    // Un membre ne voit ni lien d'administration ni section admin dans ses paramètres.
    await expect(
      activationPage.getByRole("link", { name: "Administration" }),
    ).toHaveCount(0);
    await activationPage.goto(`/settings/${username}`);
    await expect(
      activationPage.getByRole("heading", { name: `Paramètres de ${username}` }),
    ).toBeVisible();
    await expect(
      activationPage.getByRole("heading", { name: "Administration des comptes" }),
    ).toHaveCount(0);
    await activationContext.close();
  });

  test("foyer : partage explicite en lecture d'un compte à un autre membre", async ({
    browser,
    request,
  }) => {
    const partner = {
      username: uniqueUsername("partner"),
      password: DEFAULT_PASSWORD,
    };
    await setupProfileViaApi(request, partner);

    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "owner",
    });
    const account = await createAccountViaApi(context, {
      name: "Livret Partagé E2E",
      balance: 1200,
    });
    expect(account.name).toBe("Livret Partagé E2E");

    // Le foyer est maintenant dans les paramètres du profil courant.
    await page.locator("aside").getByRole("button", { name: new RegExp(profile.username) }).click();
    await page.getByTitle(`Paramètres de mon profil (${profile.username})`).click();
    await expect(page).toHaveURL(new RegExp(`/settings/${profile.username}$`));
    await expect(
      page.getByRole("heading", { name: "Foyer", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Ouvrir le foyer" }).click();
    const foyerDialog = page.getByRole("dialog", {
      name: "Tableau de bord du foyer",
    });
    await expect(foyerDialog).toBeVisible();
    await expect(foyerDialog.getByText("Livret Partagé E2E")).toBeVisible();
    await foyerDialog.getByRole("button", { name: "Gérer le partage" }).click();
    await foyerDialog
      .locator(`label:has-text("${partner.username}") input[type="checkbox"]`)
      .check();
    await foyerDialog
      .getByRole("button", { name: "Enregistrer le partage" })
      .click();
    await expect(
      foyerDialog.getByText("Partage en lecture enregistré", { exact: false }),
    ).toBeVisible();
    await foyerDialog.getByRole("button", { name: "Fermer" }).click();
    await expect(foyerDialog).toHaveCount(0);
    await context.close();

    // Le membre invité voit le compte en lecture, sans pouvoir le gérer.
    const partnerApp = await openFreshApp(browser, partner.username);
    await loginAs(partnerApp.page, partner.password);
    // L'ancienne route /household redirige vers les paramètres.
    await partnerApp.page.goto("/household");
    await expect(partnerApp.page).toHaveURL(
      new RegExp(`/settings/${partner.username}$`),
    );
    await partnerApp.page
      .getByRole("button", { name: "Ouvrir le foyer" })
      .click();
    const partnerDialog = partnerApp.page.getByRole("dialog", {
      name: "Tableau de bord du foyer",
    });
    await expect(partnerDialog).toBeVisible();
    await expect(
      partnerDialog.getByText("Livret Partagé E2E"),
    ).toBeVisible();
    await expect(
      partnerDialog.getByText("Partagé par", { exact: false }),
    ).toBeVisible();
    await expect(
      partnerDialog.getByRole("button", { name: "Gérer le partage" }),
    ).toHaveCount(0);
    await partnerApp.context.close();
  });
});
