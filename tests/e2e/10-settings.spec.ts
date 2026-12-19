import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";

test.describe("Paramètres et sécurité", () => {
  test("le menu utilisateur mène aux paramètres et une URL d'un autre profil est redirigée", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingsnav" });
    await page
      .locator("aside")
      .getByRole("button")
      .filter({ hasText: profile.username })
      .first()
      .click();
    await page
      .getByTitle(`Paramètres de mon profil (${profile.username})`)
      .click();
    await expect(page).toHaveURL(new RegExp(`/settings/${profile.username}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: `Paramètres de ${profile.username}` }),
    ).toBeVisible();

    await page.goto("/settings/autre_profil");
    await expect(page).toHaveURL(new RegExp(`/settings/${profile.username}$`));
    await expect(
      page.getByRole("heading", { level: 1, name: `Paramètres de ${profile.username}` }),
    ).toBeVisible();
    await context.close();
  });

  test("les sections de sécurité, sessions, jetons et audit sont chargées", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingssec" });
    await page.goto(`/settings/${profile.username}`);

    await expect(
      page.getByRole("heading", { level: 1, name: `Paramètres de ${profile.username}` }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sécurité & Mot de passe" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Second facteur (2FA TOTP)" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sessions connectées" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Jetons d'API et accès MCP" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Journal d'audit" })).toBeVisible();

    await expect(page.getByText("Session actuelle")).toBeVisible();
    await expect(page.getByText("auth.setup").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Configurer le second facteur" })).toBeVisible();
    await expect(page.getByText("Aucun jeton actif.")).toBeVisible();
    await context.close();
  });

  test("création puis révocation d'un jeton d'API depuis l'interface", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingstoken" });
    await page.goto(`/settings/${profile.username}`);

    const nameInput = page.getByPlaceholder("Nom du jeton (ex. Assistant MCP)");
    await expect(nameInput).toBeVisible();
    await expect(page.getByRole("button", { name: "Créer un jeton" })).toBeDisabled();
    await nameInput.fill("Assistant MCP E2E");
    await page.getByRole("button", { name: "Créer un jeton" }).click();

    await expect(
      page.getByText("Jeton créé. Copiez-le maintenant : il ne sera plus réaffiché."),
    ).toBeVisible();
    const createdToken = page.locator("code").filter({ hasText: /^mage_pat_/ }).first();
    await expect(createdToken).toBeVisible();
    expect((await createdToken.innerText()).trim()).toMatch(/^mage_pat_[A-Za-z0-9_-]+$/);
    await expect(page.getByText("Assistant MCP E2E").first()).toBeVisible();

    const tokenRow = page
      .locator("div.p-3.rounded-lg")
      .filter({ hasText: "Assistant MCP E2E" })
      .first();
    await tokenRow.getByRole("button", { name: "Révoquer" }).click();
    await expect(page.getByText("Assistant MCP E2E")).toHaveCount(0);
    await expect(page.getByText("Aucun jeton actif.")).toBeVisible();
    await context.close();
  });

  test("révocation des autres sessions puis de toutes les sessions", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingssessions" });
    await page.goto(`/settings/${profile.username}`);
    await expect(page.getByText("Session actuelle")).toBeVisible();

    await page.getByRole("button", { name: "Révoquer les autres sessions" }).click();
    await expect(page.getByText("0 session(s) révoquée(s).")).toBeVisible();

    await page.getByRole("button", { name: "Révoquer toutes les sessions" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog").getByText("Profil Verrouillé")).toBeVisible();
    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: false, username: null });
    await context.close();
  });

  test("changement de mot de passe : erreur si l'ancien est faux, succès puis reconnexion", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingspwd" });
    await page.goto(`/settings/${profile.username}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `Paramètres de ${profile.username}` }),
    ).toBeVisible();

    const passwordInputs = page.locator('input[placeholder="••••••••"]');
    const current = passwordInputs.nth(0);
    const next = passwordInputs.nth(1);
    const confirm = passwordInputs.nth(2);
    const newPassword = "Nouveau-Mot-De-Passe-456!";

    await current.fill("Mauvais-Mot-De-Passe-000!");
    await next.fill(newPassword);
    await confirm.fill(newPassword);
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(page.getByText("Le mot de passe actuel est incorrect.")).toBeVisible();

    await current.fill(profile.password);
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(page.getByText("Mot de passe modifié avec succès !")).toBeVisible();

    await page.getByTitle("Verrouiller la session maintenant").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("••••••••").fill(profile.password);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.getByText("Mot de passe incorrect. Veuillez réessayer.")).toBeVisible();

    await dialog.getByPlaceholder("••••••••").fill(newPassword);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toHaveCount(0);
    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: true, username: profile.username });
    await context.close();
  });

  test("la sauvegarde des préférences confirme le succès", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingssave" });
    await page.goto(`/settings/${profile.username}`);
    await expect(page.getByText("Couleur du profil")).toBeVisible();
    await page.getByRole("button", { name: "Sauvegarder" }).click();
    await expect(page.getByText("Paramètres sauvegardés avec succès !")).toBeVisible();
    await context.close();
  });

  test("la personnalisation de la page d'accueil masque les blocs désactivés", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "settingshome" });
    const marketClock = page.getByTitle("Cliquer pour changer de bourse");
    await expect(marketClock).toBeVisible();

    await page.goto(`/settings/${profile.username}`);
    await expect(
      page.getByRole("heading", {
        name: "Personnalisation de la page d'accueil",
      }),
    ).toBeVisible();
    const clockToggle = page.getByRole("checkbox", { name: /Horloge des bourses/ });
    await expect(clockToggle).toBeChecked();
    await clockToggle.uncheck();
    await page.getByRole("button", { name: "Sauvegarder" }).click();
    await expect(page.getByText("Paramètres sauvegardés avec succès !")).toBeVisible();

    await page.goto("/");
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();
    await expect(marketClock).toHaveCount(0);

    await page.reload();
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();
    await expect(marketClock).toHaveCount(0);
    await context.close();
  });
});
