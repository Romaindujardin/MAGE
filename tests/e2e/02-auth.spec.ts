import { test, expect } from "@playwright/test";
import { E2E_ADMIN_USER } from "./constants";
import {
  DEFAULT_PASSWORD,
  SETUP_TOKEN,
  openAuthenticatedApp,
  openFreshApp,
  uniqueUsername,
} from "./helpers";

test.describe("Authentification et session", () => {
  test("premier lancement : l'écran de connexion utilise les comptes du serveur", async ({ browser, request }) => {
    const setupStatus = await request.get("/api/mage/setup/status");
    expect(await setupStatus.json()).toEqual({
      needsSetup: false,
      setupCodeRequired: false,
    });
    const accounts = await request.get("/api/mage/auth/accounts");
    const body = (await accounts.json()) as {
      accounts: Array<{ username: string; displayName: string; role: string }>;
    };
    expect(body.accounts).toEqual(
      expect.arrayContaining([
        {
          username: E2E_ADMIN_USER,
          displayName: E2E_ADMIN_USER,
          role: "admin",
        },
      ]),
    );

    const { context, page } = await openFreshApp(browser, E2E_ADMIN_USER);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "Profil Verrouillé" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Ajouter un utilisateur" }),
    ).toHaveCount(0);
    await context.close();
  });

  test("un code d'initialisation incorrect refuse la création d'un membre", async ({ browser, request }) => {
    const username = uniqueUsername("badtoken");
    const badToken = await request.post("/api/mage/auth/setup", {
      headers: { "X-Setup-Token": "mauvais-jeton-de-test-123456" },
      data: { username, password: DEFAULT_PASSWORD },
    });
    expect(badToken.status()).toBe(403);
    expect(await badToken.json()).toMatchObject({ code: "SETUP_TOKEN_INVALID" });

    const { context, page } = await openFreshApp(browser, E2E_ADMIN_USER);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: false, username: null });
    await context.close();
  });

  test("le formulaire de connexion exige un mot de passe", async ({ browser }) => {
    const { context, page } = await openFreshApp(browser, E2E_ADMIN_USER);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const submit = dialog.locator('button[type="submit"]');
    await expect(submit).toBeDisabled();
    await dialog.getByPlaceholder("••••••••").fill(DEFAULT_PASSWORD);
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

    await page.getByRole("button", { name: "Afficher les icônes" }).click();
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
