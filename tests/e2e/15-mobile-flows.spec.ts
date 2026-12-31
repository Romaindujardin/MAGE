import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  createAccountViaApi,
  openAuthenticatedApp,
  todayIso,
} from "./helpers";

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const NARROW_VIEWPORT = { width: 320, height: 700 };

const horizontalOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

const expectBudgetToastAtTopCenter = async (
  page: Page,
  viewportWidth: number,
  withDock = true,
) => {
  const toast = page
    .getByRole("status")
    .filter({ hasText: /Dépense ajoutée avec succès/ });
  await expect(toast).toBeVisible();
  const toastBox = await toast.boundingBox();
  expect(toastBox).not.toBeNull();
  // Le toast est en haut de l'écran, centré horizontalement.
  expect(toastBox!.y).toBeGreaterThanOrEqual(8);
  expect(toastBox!.y).toBeLessThanOrEqual(40);
  expect(toastBox!.x).toBeGreaterThanOrEqual(0);
  expect(toastBox!.x + toastBox!.width).toBeLessThanOrEqual(viewportWidth);
  const toastCenterX = toastBox!.x + toastBox!.width / 2;
  expect(Math.abs(toastCenterX - viewportWidth / 2)).toBeLessThanOrEqual(2);
  if (withDock) {
    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    await expect(dock).toBeVisible();
    const dockBox = await dock.boundingBox();
    expect(dockBox).not.toBeNull();
    expect(toastBox!.y + toastBox!.height).toBeLessThan(dockBox!.y);
  }
};

const addFixedExpenseViaUi = async (page: Page, label: string) => {
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await page.getByRole("button", { name: /Nouvelle dépense fixe/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Nouvelle dépense" }),
  ).toBeVisible();
  await dialog.locator('input[type="date"]').fill(todayIso());
  const amount = dialog.getByPlaceholder("Ex: 45.50");
  await expect(amount).toHaveAttribute("inputmode", "decimal");
  await amount.fill("45.50");
  await dialog
    .getByPlaceholder("Ex: Courses Carrefour, Loyer, Restaurant...")
    .fill(label);
  await dialog.getByRole("button", { name: "Ajouter la dépense" }).click();
  await expect(dialog).toHaveCount(0);
};

const TOAST_VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 767, height: 800 },
  { width: 700, height: 800 },
  NARROW_VIEWPORT,
];

const recentMonths = (count: number): string[] => {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
};

const seedRecentExpenses = async (
  request: APIRequestContext,
  username: string,
  count = 6,
) => {
  for (const month of recentMonths(count)) {
    const response = await request.post("/api/database/tricount/expenses", {
      data: {
        userId: username,
        expense: {
          id: `exp-mobile-${username}-${month}`,
          month,
          date: `${month}-01`,
          label: `Dépense ${month}`,
          amount: 50,
          payerPersonId: "person1",
          pocketId: "unallocated",
          pocketName: "Autre / Non classé",
          splitMethod: "50_50",
          nature: "expense",
          source: "manual",
          createdAt: Date.now(),
        },
      },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
  }
};

const mainRoutes = (page: Page, username: string) => [
  {
    path: "/",
    ready: page.getByText("Patrimoine net", { exact: true }).first(),
  },
  {
    path: "/patrimoine",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Patrimoine",
      exact: true,
    }),
  },
  {
    path: "/market",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Marché",
      exact: true,
    }),
  },
  {
    path: "/budget",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Budget",
      exact: true,
    }),
  },
  {
    path: "/savings",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Épargne & Placements Réels",
      exact: true,
    }),
  },
  {
    path: "/strategy",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Stratégie d'Épargne",
      exact: true,
    }),
  },
  {
    path: "/ai-analysis",
    ready: page.getByRole("heading", {
      level: 1,
      name: "Conseiller IA",
      exact: true,
    }),
  },
  {
    path: `/settings/${username}`,
    ready: page.getByRole("heading", {
      level: 1,
      name: `Paramètres de ${username}`,
      exact: true,
    }),
  },
];

test.describe("Parcours mobile", () => {
  test("ajouter une dépense fixe depuis le budget", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobileexpense",
      viewport: MOBILE_VIEWPORT,
    });
    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    await dock.getByRole("link", { name: "Budget", exact: true }).click();
    await expect(page).toHaveURL(/\/budget$/);

    await addFixedExpenseViaUi(page, "Courses Mobile");
    // Le toast éphémère s'affiche en haut au centre de l'écran.
    await expectBudgetToastAtTopCenter(page, MOBILE_VIEWPORT.width);
    await expect(page.getByText("Courses Mobile", { exact: true })).toBeVisible();
    await expect(page.getByText(/45,50\s*€/).first()).toBeVisible();
    await context.close();
  });

  test("le toast du Budget s'affiche en haut au centre à 1280, 767, 700 et 320 px", async ({
    browser,
  }) => {
    for (const viewport of TOAST_VIEWPORTS) {
      const { context, page } = await openAuthenticatedApp(browser, {
        prefix: `mobiletoast${viewport.width}`,
        viewport,
      });
      await page.goto("/budget");
      await expect(
        page.getByRole("heading", { level: 1, name: "Budget", exact: true }),
      ).toBeVisible();
      await addFixedExpenseViaUi(page, `Toast ${viewport.width}`);
      await expectBudgetToastAtTopCenter(
        page,
        viewport.width,
        viewport.width < 768,
      );
      await context.close();
    }
  });

  test("en dock, l'invitation est dans le menu Profil avec un badge rouge", async ({
    browser,
  }) => {
    const host = await openAuthenticatedApp(browser, {
      prefix: "toastinvitehost",
    });
    const member = await openAuthenticatedApp(browser, {
      prefix: "toastinvitemember",
    });
    try {
      await host.page.reload();
      await host.page.goto("/strategy");
      await expect(
        host.page.getByRole("heading", {
          level: 1,
          name: "Stratégie d'Épargne",
        }),
      ).toBeVisible();
      await host.page
        .locator("main")
        .getByRole("button", { name: /^Mode (Solo|Couple|Famille)/ })
        .click();
      await host.page.getByRole("button", { name: /^Mode Couple/ }).click();
      const createDialog = host.page.getByRole("dialog", {
        name: "Gérer le foyer Budget et Stratégie",
      });
      await createDialog
        .getByRole("button", {
          name: member.profile.username,
          exact: true,
        })
        .click();
      await createDialog
        .getByRole("button", { name: "Créer le foyer et inviter" })
        .click();
      await createDialog.getByRole("button", { name: "Fermer" }).last().click();
      await expect(createDialog).toHaveCount(0);

      await member.page.setViewportSize(MOBILE_VIEWPORT);
      await member.page.goto("/budget");
      await expect(
        member.page.getByRole("heading", {
          level: 1,
          name: "Budget",
          exact: true,
        }),
      ).toBeVisible();

      const dock = member.page.getByRole("navigation", {
        name: "Navigation mobile",
      });
      const profileButton = dock.getByRole("button", { name: /^Plus/ });
      const badge = profileButton.getByTestId("mobile-profile-badge");
      await expect(badge).toBeVisible();
      await expect(badge).toHaveText("1");
      await expect(badge).toHaveClass(/rounded-full/);
      await expect(badge).toHaveClass(/bg-red-500/);
      await expect(badge).toHaveCSS("background-color", "rgb(239, 68, 68)");
      const badgeBox = await badge.boundingBox();
      expect(badgeBox).not.toBeNull();
      expect(badgeBox!.width).toBeLessThanOrEqual(16);
      expect(badgeBox!.width).toBeGreaterThanOrEqual(14);
      expect(badgeBox!.height).toBeLessThanOrEqual(16);
      expect(badgeBox!.height).toBeGreaterThanOrEqual(14);
      // L'invitation n'apparaît plus en bas de page.
      await expect(member.page.getByTestId("budget-household-invitations")).toHaveCount(0);

      // Le toast éphémère reste en haut au centre, même avec une invitation.
      await addFixedExpenseViaUi(member.page, "Toast avec invitation");
      await expectBudgetToastAtTopCenter(member.page, MOBILE_VIEWPORT.width);
      await expect(badge).toBeVisible();

      // L'invitation s'affiche dans la feuille Plus, au-dessus des comptes.
      await profileButton.click();
      const profileMenu = member.page.getByRole("dialog", { name: "Plus" });
      await expect(profileMenu).toBeVisible();
      const invitation = profileMenu.getByTestId("budget-household-invitations");
      await expect(invitation).toBeVisible();
      await expect(invitation).toContainText(host.profile.username);
      await expect(
        invitation.getByRole("button", { name: "Accepter" }),
      ).toBeVisible();
      await expect(
        invitation.getByRole("button", { name: "Refuser" }),
      ).toBeVisible();
      const menuBox = await profileMenu.boundingBox();
      const dockBox = await dock.boundingBox();
      expect(menuBox).not.toBeNull();
      expect(dockBox).not.toBeNull();
      expect(menuBox!.x).toBeGreaterThanOrEqual(0);
      expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.width,
      );
      expect(menuBox!.y).toBeGreaterThanOrEqual(0);
      expect(menuBox!.y + menuBox!.height).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.height,
      );
      expect(Math.abs(menuBox!.y + menuBox!.height - MOBILE_VIEWPORT.height)).toBeLessThanOrEqual(1);
      expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(MOBILE_VIEWPORT.height + 1);

      // À 320 px, la feuille et l'invitation restent lisibles et dans l'écran.
      await member.page.setViewportSize(NARROW_VIEWPORT);
      await expect(profileMenu).toBeVisible();
      await expect(invitation).toBeVisible();
      const narrowMenuBox = await profileMenu.boundingBox();
      const narrowInvitationBox = await invitation.boundingBox();
      expect(narrowMenuBox).not.toBeNull();
      expect(narrowInvitationBox).not.toBeNull();
      expect(narrowMenuBox!.x).toBeGreaterThanOrEqual(0);
      expect(narrowMenuBox!.x + narrowMenuBox!.width).toBeLessThanOrEqual(
        NARROW_VIEWPORT.width,
      );
      expect(narrowMenuBox!.y).toBeGreaterThanOrEqual(0);
      expect(
        narrowMenuBox!.y + narrowMenuBox!.height,
      ).toBeLessThanOrEqual(NARROW_VIEWPORT.height);
      expect(narrowInvitationBox!.x).toBeGreaterThanOrEqual(0);
      expect(
        narrowInvitationBox!.x + narrowInvitationBox!.width,
      ).toBeLessThanOrEqual(NARROW_VIEWPORT.width);
      await expect(
        invitation.getByRole("button", { name: "Refuser" }),
      ).toBeVisible();

      // Refuser retire l'invitation et le badge rouge.
      await invitation.getByRole("button", { name: "Refuser" }).click();
      await expect(
        profileMenu.getByTestId("budget-household-invitations"),
      ).toHaveCount(0);
      await expect(badge).toHaveCount(0);
      await expect(profileButton).not.toHaveAccessibleName(/notification/);
      await member.page.keyboard.press("Escape");
      await expect(profileMenu).toHaveCount(0);

      await addFixedExpenseViaUi(member.page, "Toast après refus");
      await expectBudgetToastAtTopCenter(member.page, NARROW_VIEWPORT.width);
    } finally {
      await host.context.close();
      await member.context.close();
    }
  });

  test("ouvrir les transactions d'un compte", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobiletx",
      viewport: MOBILE_VIEWPORT,
    });
    const account = await createAccountViaApi(context, {
      name: "Compte Mobile E2E",
      type: "CHECKING",
      balance: 1200.5,
    });
    const transactionResponse = await context.request.post(
      `/api/mage/accounts/${account.id}/transactions`,
      {
        data: {
          date: todayIso(),
          amount: -42.5,
          label: "Boulangerie Mobile",
          category: "Alimentation",
        },
      },
    );
    expect(
      transactionResponse.status(),
      await transactionResponse.text(),
    ).toBe(201);
    await page.goto("/patrimoine");
    await expect(page.getByText("Compte Mobile E2E", { exact: true })).toBeVisible();
    await page.getByText("Compte Mobile E2E", { exact: true }).click();
    await page.getByRole("button", { name: "Transactions", exact: true }).click();

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Transactions — Compte Mobile E2E" }),
    ).toBeVisible();
    await expect(
      dialog.getByPlaceholder("Rechercher par libellé ou montant..."),
    ).toBeVisible();
    await expect(dialog.getByText("Boulangerie Mobile")).toBeVisible();
    // La modale reste dans l'écran mobile.
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
    await context.close();
  });

  test("ajouter un compte manuel via une modale", async ({ browser }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobileaccount",
      viewport: MOBILE_VIEWPORT,
    });
    await page.goto("/patrimoine");
    await page.getByRole("button", { name: "Compte", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Ajouter un compte manuel" }),
    ).toBeVisible();

    await dialog.getByLabel(/^Nom/).fill("Livret Mobile");
    await dialog.getByLabel(/^Type/).selectOption("SAVINGS");
    const balance = dialog.getByLabel(/^Solde total/);
    await expect(balance).toHaveAttribute("inputmode", "decimal");
    await balance.fill("1500.50");
    await dialog.getByRole("button", { name: "Ajouter", exact: true }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByText("Compte ajouté.")).toBeVisible();
    await expect(page.getByText("Livret Mobile", { exact: true })).toBeVisible();
    await context.close();
  });

  test("ouvrir la Stratégie depuis Épargne et faire défiler les mois", async ({
    browser,
  }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "mobilestrategy",
      viewport: MOBILE_VIEWPORT,
    });
    await seedRecentExpenses(context.request, profile.username);

    await page.goto("/savings");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Épargne & Placements Réels",
      }),
    ).toBeVisible();
    // Le bouton de la page Épargne est remplacé par l'icône Stratégie du dock.
    await expect(
      page.getByRole("button", { name: "Voir la stratégie", exact: true }),
    ).toHaveCount(0);
    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    const plusButton = dock.getByRole("button", { name: "Plus", exact: true });
    await expect(plusButton).toBeVisible();
    await plusButton.click();
    const sheet = page.getByTestId("mobile-profile-menu");
    await expect(sheet).toBeVisible();
    const strategyLink = sheet.getByRole("link", { name: /^Stratégie/ });
    await expect(strategyLink).toBeVisible();
    await strategyLink.click();
    await expect(page).toHaveURL(/\/strategy(\?.*)?$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(plusButton).toHaveClass(/text-\[#c8a55e\]/);

    const tabs = page.getByRole("group", { name: "Onglets des mois" });
    await expect(tabs).toBeVisible();
    const leftArrow = page.getByRole("button", {
      name: "Faire défiler vers la gauche",
    });
    const rightArrow = page.getByRole("button", {
      name: "Faire défiler vers la droite",
    });
    await expect(leftArrow).toHaveAttribute("aria-disabled", "true");
    await expect(rightArrow).toHaveAttribute("aria-disabled", "false");
    await rightArrow.click();
    await expect
      .poll(() => tabs.evaluate((el) => el.scrollLeft))
      .toBeGreaterThan(0);
    await expect(leftArrow).toHaveAttribute("aria-disabled", "false");

    // Le même repère fonctionne sur les onglets des mois du Budget.
    await page.goto("/budget");
    const budgetTabs = page.getByRole("group", { name: "Onglets des mois" });
    await expect(budgetTabs).toBeVisible();
    const budgetLeft = page.getByRole("button", {
      name: "Faire défiler vers la gauche",
    });
    const budgetRight = page.getByRole("button", {
      name: "Faire défiler vers la droite",
    });
    await expect(budgetLeft).toHaveAttribute("aria-disabled", "true");
    await expect(budgetRight).toHaveAttribute("aria-disabled", "false");
    await budgetRight.click();
    await expect
      .poll(() => budgetTabs.evaluate((el) => el.scrollLeft))
      .toBeGreaterThan(0);
    await expect(budgetLeft).toHaveAttribute("aria-disabled", "false");
    await context.close();
  });

  test("Budget et Stratégie ne débordent pas horizontalement à 390 px", async ({
    browser,
  }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "mobileoverflow",
      viewport: MOBILE_VIEWPORT,
    });
    await seedRecentExpenses(context.request, profile.username);

    await page.goto("/budget");
    // Attendre la synchronisation des 6 mois et du montant seedés.
    const budgetTabs = page.getByRole("group", { name: "Onglets des mois" });
    await expect(budgetTabs.getByRole("button")).toHaveCount(6);
    await expect(page.getByText(/50,00\s*€/).first()).toBeVisible();
    await expect(page.getByText(/allouable/).first()).toBeVisible();
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);

    await page.goto("/strategy");
    const applyButton = page.getByRole("button", { name: /^Appliquer à / });
    await expect(applyButton).toBeVisible();
    // Attendre que la liste des mois soit chargée : c'est elle qui élargit
    // le sélecteur avant la correction.
    const sourceSelect = page
      .locator("select")
      .filter({ hasText: "Choisir un mois..." });
    await expect
      .poll(() => sourceSelect.locator("option").count())
      .toBeGreaterThan(1);
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);
    await context.close();
  });

  test("le menu Ajouter du Budget ne déborde pas à 320 px", async ({
    browser,
  }) => {
    const { context, page } = await openAuthenticatedApp(browser, {
      prefix: "mobileadd320",
      viewport: NARROW_VIEWPORT,
    });
    await page.goto("/budget");

    const addButton = page.getByRole("button", { name: "Ajouter", exact: true });
    await expect(addButton).toBeVisible();
    await expect(addButton).toHaveAttribute("aria-expanded", "false");
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);

    await addButton.click();
    await expect(addButton).toHaveAttribute("aria-expanded", "true");
    const addMenu = page.getByRole("group", { name: "Options d'ajout" });
    await expect(addMenu).toBeVisible();
    for (const name of [
      /Nouveau revenu/,
      /Nouvelle dépense fixe/,
      /Nouveau placement/,
    ]) {
      await expect(page.getByRole("button", { name })).toBeVisible();
    }
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);
    const menuBox = await addMenu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.x).toBeGreaterThanOrEqual(0);
    expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(320);

    // Échap ferme le menu et rend le focus au bouton Ajouter.
    await page.keyboard.press("Escape");
    await expect(addMenu).toHaveCount(0);
    await expect(addButton).toHaveAttribute("aria-expanded", "false");
    await expect(addButton).toBeFocused();
    await context.close();
  });

  test("Stratégie et Épargne ne débordent pas horizontalement à 320 px", async ({
    browser,
  }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "mobileoverflow320",
      viewport: NARROW_VIEWPORT,
    });
    await seedRecentExpenses(context.request, profile.username);

    await page.goto("/savings");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Épargne & Placements Réels",
      }),
    ).toBeVisible();
    await expect(
      page.getByText("Capital suivi", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText(/Détail des Poches d'Épargne \(\d+\)/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Voir la stratégie", exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);
    const dock = page.getByRole("navigation", { name: "Navigation mobile" });
    // Quatre onglets libellés et le bouton Plus dans la barre.
    await expect(dock.getByText("Synthèse", { exact: true })).toBeVisible();
    await expect(dock.getByText("Plus", { exact: true })).toBeVisible();
    const plusButton = dock.getByRole("button", { name: "Plus", exact: true });
    await expect(plusButton).toBeVisible();
    const plusButtonBox = await plusButton.boundingBox();
    expect(plusButtonBox).not.toBeNull();
    expect(plusButtonBox!.x).toBeGreaterThanOrEqual(0);
    expect(plusButtonBox!.x + plusButtonBox!.width).toBeLessThanOrEqual(
      NARROW_VIEWPORT.width,
    );
    // Les 5 entrées de la barre tiennent dans l'écran à 320 px.
    const dockEntries = await dock.locator("a, button").evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      }),
    );
    expect(dockEntries).toHaveLength(5);
    for (const entry of dockEntries) {
      expect(entry.left).toBeGreaterThanOrEqual(0);
      expect(entry.right).toBeLessThanOrEqual(NARROW_VIEWPORT.width);
      expect(entry.width).toBeGreaterThanOrEqual(44);
      expect(entry.height).toBeGreaterThanOrEqual(44);
    }

    // Plus ouvre la feuille avec Stratégie, dont les onglets et le sélecteur sont chargés.
    await plusButton.click();
    const sheet = page.getByTestId("mobile-profile-menu");
    await expect(sheet).toBeVisible();
    const sheetBox = await sheet.boundingBox();
    expect(sheetBox).not.toBeNull();
    expect(sheetBox!.x).toBeGreaterThanOrEqual(0);
    expect(sheetBox!.x + sheetBox!.width).toBeLessThanOrEqual(
      NARROW_VIEWPORT.width,
    );
    expect(sheetBox!.y).toBeGreaterThanOrEqual(0);
    expect(sheetBox!.y + sheetBox!.height).toBeLessThanOrEqual(
      NARROW_VIEWPORT.height,
    );
    const strategyIcon = sheet.getByRole("link", { name: /^Stratégie/ });
    await expect(strategyIcon).toBeVisible();
    const strategyIconBox = await strategyIcon.boundingBox();
    expect(strategyIconBox).not.toBeNull();
    expect(strategyIconBox!.x).toBeGreaterThanOrEqual(0);
    expect(strategyIconBox!.x + strategyIconBox!.width).toBeLessThanOrEqual(
      NARROW_VIEWPORT.width,
    );
    await strategyIcon.click();
    await expect(page).toHaveURL(/\/strategy(\?.*)?$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(plusButton).toHaveClass(/text-\[#c8a55e\]/);
    const tabs = page.getByRole("group", { name: "Onglets des mois" });
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole("button")).toHaveCount(6);
    const rightArrow = page.getByRole("button", {
      name: "Faire défiler vers la droite",
    });
    await expect(rightArrow).toHaveAttribute("aria-disabled", "false");
    await rightArrow.click();
    await expect
      .poll(() => tabs.evaluate((el) => el.scrollLeft))
      .toBeGreaterThan(0);
    const sourceSelect = page
      .locator("select")
      .filter({ hasText: "Choisir un mois..." });
    await expect
      .poll(() => sourceSelect.locator("option").count())
      .toBeGreaterThan(1);
    await expect(
      page.getByRole("button", { name: /^Appliquer à / }),
    ).toBeVisible();
    await expect
      .poll(() => horizontalOverflow(page))
      .toBeLessThanOrEqual(1);
    await context.close();
  });

  test("aucune page mobile principale ne déborde horizontalement à 320 px", async ({
    browser,
  }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "mobileall320",
      viewport: NARROW_VIEWPORT,
    });
    await seedRecentExpenses(context.request, profile.username);
    await createAccountViaApi(context, {
      name: "Compte 320",
      type: "CHECKING",
      balance: 1200.5,
    });

    const routes = mainRoutes(page, profile.username);

    for (const { path, ready } of routes) {
      await page.goto(path);
      await expect(ready).toBeVisible();
      await expect
        .poll(() => horizontalOverflow(page), {
          message: `débordement horizontal sur ${path}`,
        })
        .toBeLessThanOrEqual(1);
    }
    await context.close();
  });

  test("aucune page mobile principale ne déborde horizontalement à 390 px", async ({
    browser,
  }) => {
    const { context, page, profile } = await openAuthenticatedApp(browser, {
      prefix: "mobileall390",
      viewport: MOBILE_VIEWPORT,
    });
    await seedRecentExpenses(context.request, profile.username);
    await createAccountViaApi(context, {
      name: "Compte 390",
      type: "CHECKING",
      balance: 1200.5,
    });

    const routes = mainRoutes(page, profile.username);

    for (const { path, ready } of routes) {
      await page.goto(path);
      await expect(ready).toBeVisible();
      await expect
        .poll(() => horizontalOverflow(page), {
          message: `débordement horizontal sur ${path}`,
        })
        .toBeLessThanOrEqual(1);
    }
    await context.close();
  });
});
