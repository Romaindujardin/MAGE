import { test, expect } from "@playwright/test";
import {
  DEFAULT_PASSWORD,
  SETUP_TOKEN,
  openAuthenticatedApp,
  openFreshApp,
  uniqueUsername,
} from "./helpers";

test.describe("Authentification et session", () => {
  test("premier lancement : création du profil avec le code d'initialisation", async ({ browser }) => {
    const username = uniqueUsername("setup");
    const { context, page } = await openFreshApp(browser, username);
    const dialog = page.getByRole("dialog");

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Sécuriser votre profil" })).toBeVisible();
    await expect(dialog.getByText(`Définissez un mot de passe pour le profil de ${username}`)).toBeVisible();

    const submit = dialog.locator('button[type="submit"]');
    await expect(submit).toBeDisabled();

    await dialog.getByPlaceholder("Fourni par l'administrateur").fill(SETUP_TOKEN);
    const passwords = dialog.getByPlaceholder("••••••••");
    await passwords.nth(0).fill(DEFAULT_PASSWORD);
    await passwords.nth(1).fill(DEFAULT_PASSWORD);
    await expect(submit).toBeEnabled();
    await submit.click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("navigation")).toBeVisible();

    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: true, username });

    await page.reload();
    await expect(page.getByRole("navigation")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await context.close();
  });

  test("un code d'initialisation incorrect refuse la création du profil", async ({ browser }) => {
    const username = uniqueUsername("badtoken");
    const { context, page } = await openFreshApp(browser, username);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByPlaceholder("Fourni par l'administrateur").fill("mauvais-jeton-de-test-123456");
    const passwords = dialog.getByPlaceholder("••••••••");
    await passwords.nth(0).fill(DEFAULT_PASSWORD);
    await passwords.nth(1).fill(DEFAULT_PASSWORD);
    await dialog.locator('button[type="submit"]').click();

    await expect(dialog.getByText("Code d'initialisation invalide.")).toBeVisible();
    await expect(page.getByRole("dialog")).toBeVisible();
    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: false, username: null });
    await context.close();
  });

  test("les mots de passe différents bloquent la validation du formulaire", async ({ browser }) => {
    const username = uniqueUsername("mismatch");
    const { context, page } = await openFreshApp(browser, username);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    await dialog.getByPlaceholder("Fourni par l'administrateur").fill(SETUP_TOKEN);
    const passwords = dialog.getByPlaceholder("••••••••");
    const submit = dialog.locator('button[type="submit"]');
    await passwords.nth(0).fill("Premier-Mot-De-Passe-123!");
    await passwords.nth(1).fill("Autre-Mot-De-Passe-456!");
    await expect(submit).toBeDisabled();

    await passwords.nth(1).fill("Premier-Mot-De-Passe-123!");
    await expect(submit).toBeEnabled();
    await context.close();
  });

  test("connexion : mauvais mot de passe refusé, bon mot de passe accepté et session persistante", async ({ browser, request }) => {
    const username = uniqueUsername("login");
    const setup = await request.post("/api/mage/auth/setup", {
      headers: { "X-Setup-Token": SETUP_TOKEN },
      data: { username, password: DEFAULT_PASSWORD },
    });
    expect(setup.status(), await setup.text()).toBe(201);

    const { context, page } = await openFreshApp(browser, username);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Profil Verrouillé")).toBeVisible();

    await dialog.getByPlaceholder("••••••••").fill("Mauvais-Mot-De-Passe-999!");
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog.getByText("Mot de passe incorrect. Veuillez réessayer.")).toBeVisible();

    await dialog.getByPlaceholder("••••••••").fill(DEFAULT_PASSWORD);
    await dialog.getByRole("checkbox").check();
    await dialog.locator('button[type="submit"]').click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("navigation")).toBeVisible();

    await page.reload();
    await expect(page.getByRole("navigation")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: true, username });
    await context.close();
  });

  test("verrouiller la session révoque l'accès API puis le déverrouillage le restaure", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "lock" });
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: `Verrouiller la session de ${profile.username}` }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Profil Verrouillé")).toBeVisible();

    const meLocked = await page.request.get("/api/mage/auth/me");
    expect(await meLocked.json()).toEqual({ authenticated: false, username: null });
    const overviewLocked = await page.request.get("/api/mage/overview");
    expect(overviewLocked.status()).toBe(401);
    expect(await overviewLocked.json()).toMatchObject({ code: "AUTH_REQUIRED" });

    await dialog.getByPlaceholder("••••••••").fill(profile.password);
    await dialog.locator('button[type="submit"]').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();

    const meUnlocked = await page.request.get("/api/mage/auth/me");
    expect(await meUnlocked.json()).toEqual({ authenticated: true, username: profile.username });
    await context.close();
  });
});
