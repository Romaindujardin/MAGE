import {
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  BASE_URL,
  E2E_DEFAULT_PASSWORD,
  E2E_SETUP_TOKEN,
} from "./constants";

export { BASE_URL };
export const SETUP_TOKEN = E2E_SETUP_TOKEN;
export const DEFAULT_PASSWORD = E2E_DEFAULT_PASSWORD;

let sequence = 0;

/** Nom de profil unique et valide (lettres, chiffres, underscore ; max 64). */
export const uniqueUsername = (prefix = "e2e"): string => {
  sequence += 1;
  const stamp = Date.now().toString(36).slice(-5);
  return `${prefix}_${stamp}_${sequence}`.slice(0, 64);
};

export interface TestProfile {
  username: string;
  password: string;
}

/**
 * Crée un profil via l'API d'initialisation avec le jeton de test.
 * Retourne aussi la réponse brute pour les assertions.
 */
export const setupProfileViaApi = async (
  context: Pick<BrowserContext, "request"> | APIRequestContext,
  profile: TestProfile,
) => {
  const request = "request" in context ? context.request : context;
  const response = await request.post("/api/mage/auth/setup", {
    headers: { "X-Setup-Token": SETUP_TOKEN },
    data: { username: profile.username, password: profile.password },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response;
};

/**
 * Ouvre un contexte navigateur neuf avec un profil déjà créé et connecté :
 * - cookie de session obtenu via /api/mage/auth/setup (partagé avec le contexte)
 * - profil courant mémorisé dans le localStorage pour que l'interface le charge
 */
export const openAuthenticatedApp = async (
  browser: Browser,
  options: {
    username?: string;
    password?: string;
    prefix?: string;
    viewport?: { width: number; height: number };
    hasTouch?: boolean;
    isMobile?: boolean;
  } = {},
): Promise<{
  context: BrowserContext;
  page: Page;
  profile: TestProfile;
}> => {
  const profile: TestProfile = {
    username: options.username ?? uniqueUsername(options.prefix),
    password: options.password ?? DEFAULT_PASSWORD,
  };
  const context = await browser.newContext({
    baseURL: BASE_URL,
    ...(options.viewport ? { viewport: options.viewport } : {}),
    ...(options.hasTouch ? { hasTouch: true } : {}),
    ...(options.isMobile ? { isMobile: true } : {}),
  });
  await context.addInitScript(({ username }) => {
    try {
      if (!window.localStorage.getItem("mage_current_user")) {
        window.localStorage.setItem("mage_current_user", username);
      }
    } catch {
      // ignore
    }
  }, { username: profile.username });

  await setupProfileViaApi(context, profile);

  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  return { context, page, profile };
};

/** Ouvre un contexte sans session en ciblant un compte existant (écran de connexion). */
export const openFreshApp = async (
  browser: Browser,
  username: string,
): Promise<{ context: BrowserContext; page: Page }> => {
  const context = await browser.newContext({ baseURL: BASE_URL });
  await context.addInitScript(({ user }) => {
    try {
      window.localStorage.setItem("mage_current_user", user);
    } catch {
      // ignore
    }
  }, { user: username });
  const page = await context.newPage();
  await page.goto("/");
  return { context, page };
};

/** Renseigne le mot de passe dans la modale d'authentification et valide. */
export const submitAuthPassword = async (page: Page, password: string) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const passwordInput = dialog.getByPlaceholder("••••••••");
  await passwordInput.fill(password);
  await dialog.locator('button[type="submit"]').click();
};

/** Crée un compte manuel via l'API avec la session du contexte. */
export const createAccountViaApi = async (
  context: BrowserContext,
  data: {
    name: string;
    type?: string;
    balance: number;
    currency?: string;
  },
) => {
  const response = await context.request.post("/api/mage/accounts", {
    data: {
      type: "CHECKING",
      currency: "EUR",
      ...data,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = (await response.json()) as { account: { id: string; name: string } };
  return body.account;
};

/** Date locale au format AAAA-MM-JJ (pour les formulaires date). */
export const todayIso = (): string => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};
