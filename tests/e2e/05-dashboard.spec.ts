import { test, expect } from "@playwright/test";
import { createAccountViaApi, openAuthenticatedApp } from "./helpers";

test.describe("Tableau de bord", () => {
  test("un profil neuf affiche un patrimoine vide et un lien vers les comptes", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "dash" });
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();
    await expect(page.getByText("Aucun actif trouvé")).toBeVisible();
    await expect(page.getByRole("link", { name: "Gérer les comptes et patrimoines" })).toBeVisible();
    await expect(page.getByText(/^0,00\s*€$/).first()).toBeVisible();

    await page.getByRole("link", { name: "Gérer les comptes et patrimoines" }).click();
    await expect(page).toHaveURL(/\/patrimoine$/);
    await expect(page.getByRole("heading", { level: 1, name: "Patrimoine", exact: true })).toBeVisible();
    await context.close();
  });

  test("un compte créé côté API apparaît dans le patrimoine net après rechargement", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "dashaccount" });
    await createAccountViaApi(context, {
      name: "Livret Tableau de bord",
      type: "SAVINGS",
      balance: 2500,
    });

    await page.reload();
    await expect(page.getByText(/2\s*500,00\s*€/).first()).toBeVisible();
    await expect(page.getByText("Aucun actif trouvé")).toHaveCount(0);
    await expect(page.getByText("Livret Tableau de bord").first()).toBeVisible();
    await expect(page.getByText(/1\s+compte/).first()).toBeVisible();
    await context.close();
  });

  test("les filtres de période du patrimoine net sont interactifs", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, { prefix: "dashperiod" });
    const oneMonth = page.getByRole("button", { name: "1M", exact: true });
    const oneYear = page.getByRole("button", { name: "1A", exact: true });
    await expect(oneYear).toBeVisible();
    await oneYear.click();
    await expect(oneYear).toHaveClass(/\bactive\b/);
    await oneMonth.click();
    await expect(oneMonth).toHaveClass(/\bactive\b/);
    await expect(page.getByText("Patrimoine net", { exact: true })).toBeVisible();
    await context.close();
  });
});
