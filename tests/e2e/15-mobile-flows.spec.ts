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

const expectBudgetToastAboveDock = async (page: Page, viewportWidth: number) => {
  const dock = page.getByRole("navigation", { name: "Navigation mobile" });
  await expect(dock).toBeVisible();
  const toast = page
    .getByRole("status")
    .filter({ hasText: /Dépense ajoutée avec succès/ });
  await expect(toast).toBeVisible();
  const toastBox = await toast.boundingBox();
  const dockBox = await dock.boundingBox();
  expect(toastBox).not.toBeNull();
  expect(dockBox).not.toBeNull();
  expect(toastBox!.y).toBeGreaterThanOrEqual(0);
  expect(toastBox!.x).toBeGreaterThanOrEqual(0);
  expect(toastBox!.x + toastBox!.width).toBeLessThanOrEqual(viewportWidth);
  expect(dockBox!.y - (toastBox!.y + toastBox!.height)).toBeGreaterThan(0);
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

const TOAST_DOCK_VIEWPORTS = [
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
    // Le toast reste dans l'écran et au-dessus du dock mobile.
    await expectBudgetToastAboveDock(page, MOBILE_VIEWPORT.width);
    await expect(page.getByText("Courses Mobile", { exact: true })).toBeVisible();
    await expect(page.getByText(/45,50\s*€/).first()).toBeVisible();
    await context.close();
  });

  test("le toast du Budget reste au-dessus du dock mobile à 767, 700 et 320 px", async ({
    browser,
  }) => {
    for (const viewport of TOAST_DOCK_VIEWPORTS) {
      const { context, page } = await openAuthenticatedApp(browser, {
        prefix: `mobiletoast${viewport.width}`,
        viewport,
      });
      await page.goto("/budget");
      await expect(
        page.getByRole("heading", { level: 1, name: "Budget", exact: true }),
      ).toBeVisible();
      await addFixedExpenseViaUi(page, `Toast ${viewport.width}`);
      await expectBudgetToastAboveDock(page, viewport.width);
      await context.close();
    }
  });

  test("le toast du Budget reste au-dessus de la notification d'invitation", async ({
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
      const invitation = member.page.getByTestId(
        "budget-household-invitations",
      );
      await expect(invitation).toBeVisible();
      await addFixedExpenseViaUi(member.page, "Toast avec invitation");
      await expectBudgetToastAboveDock(member.page, MOBILE_VIEWPORT.width);

      const dock = member.page.getByRole("navigation", {
        name: "Navigation mobile",
      });
      const toast = member.page
        .getByRole("status")
        .filter({ hasText: /Dépense ajoutée avec succès/ });
      const toastBox = await toast.boundingBox();
      const invitationBox = await invitation.boundingBox();
      const dockBox = await dock.boundingBox();
      expect(toastBox).not.toBeNull();
      expect(invitationBox).not.toBeNull();
      expect(dockBox).not.toBeNull();
      expect(invitationBox!.x).toBeGreaterThanOrEqual(0);
      expect(invitationBox!.x + invitationBox!.width).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.width,
      );
      expect(invitationBox!.y + invitationBox!.height).toBeLessThanOrEqual(
        dockBox!.y,
      );
      expect(
        invitationBox!.y - (toastBox!.y + toastBox!.height),
      ).toBeGreaterThan(0);

      // Quand l'invitation disparaît, le toast redescend au-dessus du dock seul.
      await invitation.getByRole("button", { name: "Refuser" }).click();
      await expect(invitation).toHaveCount(0);
      await addFixedExpenseViaUi(member.page, "Toast après refus");
      await expectBudgetToastAboveDock(member.page, MOBILE_VIEWPORT.width);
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
    const strategyLink = dock.getByRole("link", {
      name: "Stratégie",
      exact: true,
    });
    await expect(strategyLink).toBeVisible();
    await strategyLink.click();
    await expect(page).toHaveURL(/\/strategy(\?.*)?$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(strategyLink).toHaveAttribute("aria-current", "page");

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
    // Icônes seules : aucun texte sous les icônes dans le dock.
    await expect(dock.getByText("Synthèse", { exact: true })).toHaveCount(0);
    await expect(dock.getByText("Stratégie", { exact: true })).toHaveCount(0);
    const strategyIcon = dock.getByRole("link", {
      name: "Stratégie",
      exact: true,
    });
    await expect(strategyIcon).toBeVisible();
    const strategyIconBox = await strategyIcon.boundingBox();
    expect(strategyIconBox).not.toBeNull();
    expect(strategyIconBox!.x).toBeGreaterThanOrEqual(0);
    expect(strategyIconBox!.x + strategyIconBox!.width).toBeLessThanOrEqual(
      NARROW_VIEWPORT.width,
    );
    // Les 8 entrées du dock tiennent dans l'écran à 320 px.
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
    expect(dockEntries).toHaveLength(8);
    for (const entry of dockEntries) {
      expect(entry.left).toBeGreaterThanOrEqual(0);
      expect(entry.right).toBeLessThanOrEqual(NARROW_VIEWPORT.width);
      expect(entry.width).toBeGreaterThanOrEqual(34);
      expect(entry.height).toBeGreaterThanOrEqual(40);
    }
    // L'icône est centrée dans le bouton, sans compter le trait doré.
    const iconCenterOffsets = await dock
      .locator("a, button")
      .evaluateAll((els) =>
        els.map((el) => {
          const entry = el.getBoundingClientRect();
          const icon = el.querySelector(
            "svg, img, span:not(.mobile-dock-indicator)",
          );
          if (!icon) return null;
          const iconBox = icon.getBoundingClientRect();
          return Math.abs(
            iconBox.top +
              iconBox.height / 2 -
              (entry.top + entry.height / 2),
          );
        }),
      );
    for (const offset of iconCenterOffsets) {
      expect(offset).not.toBeNull();
      expect(offset!).toBeLessThanOrEqual(1);
    }

    // L'icône du dock ouvre la Stratégie, dont les onglets et le sélecteur sont chargés.
    await strategyIcon.click();
    await expect(page).toHaveURL(/\/strategy(\?.*)?$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Stratégie d'Épargne" }),
    ).toBeVisible();
    await expect(strategyIcon).toHaveAttribute("aria-current", "page");
    await expect(
      strategyIcon.locator(".mobile-dock-indicator"),
    ).toHaveCSS("background-color", "rgb(200, 165, 94)");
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
