import { test, expect } from "@playwright/test";
import { openAuthenticatedApp } from "./helpers";
import { generateTotp } from "./totp";

test.describe("Second facteur TOTP", () => {
  test("activation, codes de secours, connexion MFA et désactivation", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "totp" });
    await page.goto(`/settings/${profile.username}`);

    await expect(page.getByRole("heading", { name: "Second facteur (2FA TOTP)" })).toBeVisible();
    await page.getByRole("button", { name: "Configurer le second facteur" }).click();

    const secretEl = page.locator("code").filter({ hasText: /^[A-Z2-7]{16,}$/ }).first();
    await expect(secretEl).toBeVisible();
    const secret = (await secretEl.innerText()).trim();
    await expect(page.locator('a[href^="otpauth://totp/"]')).toBeVisible();

    const code = generateTotp(secret);
    await page.getByPlaceholder("Code à 6 chiffres").fill(code);
    await page.getByRole("button", { name: "Confirmer et activer" }).click();

    await expect(
      page.getByText("Second facteur activé. Conservez les codes de secours ci-dessous."),
    ).toBeVisible();
    await expect(page.getByText("Codes de secours à usage unique")).toBeVisible();
    await expect(page.getByText(/Le second facteur est activé/)).toBeVisible();

    const recoveryBox = page
      .locator("div")
      .filter({ hasText: "Codes de secours à usage unique" })
      .filter({ has: page.getByRole("button", { name: "Copier les codes" }) })
      .last();
    const recoveryText = await recoveryBox.innerText();
    const codes = [...recoveryText.matchAll(/[A-Z2-7]{5}-[A-Z2-7]{5}/g)].map((m) => m[0]);
    expect(codes.length).toBeGreaterThanOrEqual(10);

    // Verrouillage puis connexion avec mot de passe + code de secours.
    await page.getByRole("button", { name: "Afficher les icônes" }).click();
    await page
      .getByRole("button", { name: `Verrouiller la session de ${profile.username}` })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("••••••••").fill(profile.password);
    await dialog.locator('button[type="submit"]').click();

    const mfaInput = dialog.getByPlaceholder("123456 ou code de secours");
    await expect(mfaInput).toBeVisible();
    await mfaInput.fill(codes[0]);
    await dialog.getByRole("button", { name: "Valider le code" }).click();
    await expect(dialog).toHaveCount(0);
    const me = await page.request.get("/api/mage/auth/me");
    expect(await me.json()).toEqual({ authenticated: true, username: profile.username });

    // Désactivation avec un autre code de secours.
    await page.goto(`/settings/${profile.username}`);
    await expect(page.getByText(/Le second facteur est activé/)).toBeVisible();
    await page.getByPlaceholder("Mot de passe actuel").fill(profile.password);
    await page.getByPlaceholder("Code TOTP ou code de secours").fill(codes[1]);
    await page.getByRole("button", { name: "Désactiver le second facteur" }).click();
    await expect(page.getByText("Second facteur désactivé.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Configurer le second facteur" })).toBeVisible();
    await context.close();
  });

  test("un code TOTP invalide est refusé à l'activation", async ({ browser }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, { prefix: "totpb" });
    await page.goto(`/settings/${profile.username}`);
    await page.getByRole("button", { name: "Configurer le second facteur" }).click();
    await expect(page.getByPlaceholder("Code à 6 chiffres")).toBeVisible();
    await page.getByPlaceholder("Code à 6 chiffres").fill("000000");
    await page.getByRole("button", { name: "Confirmer et activer" }).click();
    await expect(page.getByText("Code TOTP invalide.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Configurer le second facteur" })).toHaveCount(0);
    await context.close();
  });
});
