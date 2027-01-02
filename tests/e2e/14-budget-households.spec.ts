import { test, expect, type Page } from "@playwright/test";
import {
  DEFAULT_PASSWORD,
  openAuthenticatedApp,
  openFreshApp,
  setupProfileViaApi,
  uniqueUsername,
} from "./helpers";

const loginAs = async (page: Page, password: string) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder("••••••••").fill(password);
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("navigation")).toBeVisible();
};

const openModeMenu = async (page: Page) => {
  const trigger = page.locator("main").getByRole("button", {
    name: /^Mode (Solo|Couple|Famille)/,
  });
  await trigger.click();
};

test.describe("Foyers Budget & Stratégie", () => {
  test("3 modes, bulle d'invitation avec flèches, foyer Famille 3+ et règlements", async ({
    browser,
    request,
  }) => {
    const memberOne = { username: uniqueUsername("membre1"), password: DEFAULT_PASSWORD };
    const memberTwo = { username: uniqueUsername("membre2"), password: DEFAULT_PASSWORD };

    const host = await openAuthenticatedApp(browser, { prefix: "foyerhost" });
    const otherHost = await openAuthenticatedApp(browser, { prefix: "foyerautre" });
    await setupProfileViaApi(request, memberOne);
    await setupProfileViaApi(request, memberTwo);

    // La stratégie démarre en Solo avec le menu des 3 modes.
    await host.page.reload();
    await host.page.goto("/strategy");
    await expect(
      host.page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(
      host.page.locator("main").getByRole("button", { name: "Mode Solo" }),
    ).toBeVisible();
    await expect(host.page.getByText("Espace Solo")).toHaveCount(0);
    await openModeMenu(host.page);
    await expect(
      host.page.getByRole("button", { name: /^Mode Couple/ }),
    ).toBeVisible();
    await expect(
      host.page.getByRole("button", { name: /^Mode Famille/ }),
    ).toBeVisible();

    // Création du foyer Famille avec 2 invitations réelles.
    await host.page.getByRole("button", { name: /^Mode Famille/ }).click();
    const createDialog = host.page.getByRole("dialog", {
      name: "Gérer le foyer Budget et Stratégie",
    });
    await expect(
      createDialog.getByRole("heading", { name: "Créer un foyer" }),
    ).toBeVisible();
    await createDialog
      .getByRole("button", { name: memberOne.username, exact: true })
      .click();
    await createDialog
      .getByRole("button", { name: memberTwo.username, exact: true })
      .click();
    await createDialog
      .getByRole("button", { name: "Créer le foyer et inviter" })
      .click();
    await expect(createDialog.getByText("Mode Famille · 1 membre")).toBeVisible();
    await expect(createDialog.getByText(memberOne.username)).toBeVisible();
    await expect(createDialog.getByText(memberTwo.username)).toBeVisible();
    await createDialog.getByRole("button", { name: "Fermer" }).last().click();
    await expect(createDialog).toHaveCount(0);
    await expect(
      host.page.locator("main").getByRole("button", { name: "Mode Famille" }),
    ).toBeVisible();
    await expect(
      host.page.getByRole("button", { name: "Vue d'ensemble (Famille)" }),
    ).toBeVisible();

    // Un second foyer invite memberOne : deux invitations en attente.
    await otherHost.page.reload();
    await otherHost.page.goto("/strategy");
    await openModeMenu(otherHost.page);
    await otherHost.page.getByRole("button", { name: /^Mode Couple/ }).click();
    const otherDialog = otherHost.page.getByRole("dialog", {
      name: "Gérer le foyer Budget et Stratégie",
    });
    await otherDialog
      .getByRole("button", { name: memberOne.username, exact: true })
      .click();
    await otherDialog
      .getByRole("button", { name: "Créer le foyer et inviter" })
      .click();
    await otherDialog.getByRole("button", { name: "Fermer" }).last().click();

    // memberOne voit la bulle avec flèches et compteur 1/2.
    const m1App = await openFreshApp(browser, memberOne.username);
    await loginAs(m1App.page, memberOne.password);
    const bubble = m1App.page.getByTestId("budget-household-invitations");
    await expect(bubble).toBeVisible();
    await expect(bubble.getByText("1/2")).toBeVisible();
    await expect(
      bubble.getByRole("button", { name: "Invitation précédente" }),
    ).toBeVisible();
    await bubble.getByRole("button", { name: "Invitation suivante" }).click();
    await expect(bubble.getByText("2/2")).toBeVisible();
    await expect(bubble).toContainText(otherHost.profile.username);
    await bubble.getByRole("button", { name: "Invitation précédente" }).click();
    await expect(bubble.getByText("1/2")).toBeVisible();
    await expect(bubble).toContainText(host.profile.username);
    await bubble.getByRole("button", { name: "Accepter" }).click();
    await expect(m1App.page.getByTestId("budget-household-invitations")).toHaveCount(0);
    await m1App.page.goto("/strategy");
    await expect(
      m1App.page.locator("main").getByRole("button", { name: "Mode Famille" }),
    ).toBeVisible();
    await expect(
      m1App.page.getByRole("button", { name: `Vue ${host.profile.username}` }),
    ).toBeVisible();

    // memberTwo n'a qu'une invitation : pas de flèches.
    const m2App = await openFreshApp(browser, memberTwo.username);
    await loginAs(m2App.page, memberTwo.password);
    const m2Bubble = m2App.page.getByTestId("budget-household-invitations");
    await expect(m2Bubble).toBeVisible();
    await expect(
      m2Bubble.getByRole("button", { name: "Invitation précédente" }),
    ).toHaveCount(0);
    await m2Bubble.getByRole("button", { name: "Accepter" }).click();
    await expect(m2Bubble).toHaveCount(0);
    await m2App.page.goto("/strategy");
    await expect(
      m2App.page.locator("main").getByRole("button", { name: "Mode Famille" }),
    ).toBeVisible();
    await expect(
      m2App.page.getByRole("button", { name: `Vue ${memberOne.username}` }),
    ).toBeVisible();

    // L'hôte voit 3 membres, les onglets et les KPI par membre.
    await host.page.reload();
    await expect(
      host.page.locator("main").getByRole("button", { name: "Mode Famille" }),
    ).toBeVisible();
    await expect(
      host.page.getByRole("button", { name: "Vue d'ensemble (Famille)" }),
    ).toBeVisible();
    await expect(
      host.page.getByRole("button", { name: `Vue ${host.profile.username}` }),
    ).toBeVisible();
    await expect(
      host.page.getByRole("button", { name: `Vue ${memberOne.username}` }),
    ).toBeVisible();
    await host.page
      .getByRole("button", { name: `Vue ${memberTwo.username}` })
      .click();
    await expect(
      host.page
        .getByText(`Revenu Mensuel (${memberTwo.username})`)
        .first(),
    ).toBeVisible();
    await expect(
      host.page
        .getByText(new RegExp(`Taux d'Épargne.*${memberTwo.username}`, "i"))
        .first(),
    ).toBeVisible();

    // Budget : dépense partagée et deux règlements multi-virements.
    await host.page.goto("/budget");
    await expect(host.page.getByText("Espace Foyer")).toHaveCount(0);
    await host.page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await host.page.getByRole("button", { name: /Nouvelle dépense fixe/ }).click();
    await expect(
      host.page.getByRole("heading", { name: "Nouvelle dépense" }),
    ).toBeVisible();
    await host.page.getByPlaceholder("Ex: 45.50").fill("90");
    await host.page
      .getByPlaceholder("Ex: Courses Carrefour, Loyer, Restaurant...")
      .fill("Dépense Famille E2E");
    await expect(
      host.page.getByRole("button", { name: /100% / }).first(),
    ).toBeVisible();
    await host.page
      .getByRole("button", { name: "Ajouter la dépense" })
      .click();
    await expect(host.page.getByText("2 règlements à faire")).toBeVisible();

    const firstTransfer = host.page
      .locator("button")
      .filter({ hasText: "→" })
      .first();
    await firstTransfer.click();
    await expect(
      host.page.getByRole("heading", { name: "Régler l'équilibre du mois" }),
    ).toBeVisible();
    await host.page
      .getByRole("button", { name: "Équilibrer les comptes", exact: true })
      .click();
    await expect(
      host.page.getByRole("heading", { name: "Régler l'équilibre du mois" }),
    ).toHaveCount(0);
    await expect(host.page.getByText(/doit.*30,00\s*€/)).toBeVisible();
    await host.page
      .getByRole("button", {
        name: /Ajouter une dépense de .* pour équilibrer les comptes/,
      })
      .click();
    await expect(
      host.page.getByRole("heading", { name: "Régler l'équilibre du mois" }),
    ).toBeVisible();
    await host.page
      .getByRole("button", { name: "Équilibrer les comptes", exact: true })
      .click();
    await expect(host.page.getByText("Comptes équilibrés")).toBeVisible();

    await otherHost.context.close();
    await m1App.context.close();
    await m2App.context.close();
    await host.context.close();
  });
});
