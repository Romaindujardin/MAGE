// Installation PWA : capture de l'événement beforeinstallprompt dès le
// démarrage de l'application, contrôle du contexte sécurisé (HTTPS avec
// certificat approuvé, y compris CA interne) et détection des modes où
// l'installation passe par une instruction manuelle. Ce module ne fait
// qu'écouter des événements du navigateur et conserver l'invitation différée :
// il n'ajoute ni service worker ni cache hors ligne.

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export type PwaInstallOutcome = "accepted" | "dismissed" | "unavailable";

export type PwaInstallGuide =
  | "ios"
  | "android"
  | "edge"
  | "chrome"
  | "safari"
  | "firefox"
  | "other";

export interface PwaInstallSnapshot {
  installed: boolean;
  canPrompt: boolean;
  iosManual: boolean;
  insecureContext: boolean;
  dismissed: boolean;
  guide: PwaInstallGuide;
}

interface NavigatorLike {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}

type MatchMediaLike = (query: string) => { matches: boolean };

const defaultNavigator = (): NavigatorLike | undefined => {
  if (typeof navigator === "undefined") return undefined;
  return navigator as unknown as NavigatorLike;
};

const defaultMatchMedia = (): MatchMediaLike | undefined => {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return undefined;
  }
  return window.matchMedia.bind(window);
};

// `isSecureContext` est faux en HTTP et lorsque le certificat n'est pas
// approuvé (avertissement non contourné). En l'absence de propriété (tests,
// anciens navigateurs), on ne bloque pas le parcours.
const defaultIsSecureContext = (): boolean => {
  if (typeof window === "undefined") return false;
  return window.isSecureContext !== false;
};

export const isStandaloneMode = (
  nav: NavigatorLike | undefined = defaultNavigator(),
  matchMedia: MatchMediaLike | undefined = defaultMatchMedia(),
): boolean => {
  if (nav?.standalone === true) return true;
  if (!matchMedia) return false;
  try {
    return matchMedia("(display-mode: standalone)").matches;
  } catch {
    return false;
  }
};

export const isIosDevice = (
  nav: NavigatorLike | undefined = defaultNavigator(),
): boolean => {
  if (!nav) return false;
  const userAgent = nav.userAgent || "";
  if (/iPad|iPhone|iPod/.test(userAgent)) return true;
  // iPadOS 13+ utilise un agent utilisateur macOS avec écran tactile.
  return (
    (nav.platform === "MacIntel" || /Macintosh/.test(userAgent)) &&
    (nav.maxTouchPoints ?? 0) > 1
  );
};

/**
 * Guide d'installation adapté au navigateur. Le navigateur décide seul s'il
 * propose l'invite ; ce guide sert de repli manuel (refus, invite expirée ou
 * absence de beforeinstallprompt).
 */
export const getPwaInstallGuide = (
  nav: NavigatorLike | undefined = defaultNavigator(),
): PwaInstallGuide => {
  if (!nav) return "other";
  const userAgent = nav.userAgent || "";
  if (isIosDevice(nav)) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  if (/Edg\//i.test(userAgent)) return "edge";
  if (/Firefox\//i.test(userAgent)) return "firefox";
  if (/Chrome\//i.test(userAgent) || /Chromium\//i.test(userAgent)) {
    return "chrome";
  }
  if (/Safari\//i.test(userAgent)) return "safari";
  return "other";
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;
let dismissedInSession = false;
let captureCleanup: (() => void) | null = null;
const listeners = new Set<() => void>();

const notify = (): void => {
  for (const listener of Array.from(listeners)) {
    listener();
  }
};

/**
 * Capte beforeinstallprompt et appinstalled une seule fois pour toute la
 * session. À appeler au démarrage de l'application : l'événement peut arriver
 * avant l'ouverture des réglages. La fonction renvoie un nettoyage (utile aux
 * tests) ; l'application n'a pas besoin de l'appeler.
 */
export const initPwaInstallCapture = (): (() => void) => {
  if (typeof window === "undefined") return () => {};
  if (captureCleanup) return captureCleanup;

  const handleBeforeInstallPrompt = (event: Event): void => {
    // Après un refus, le guide manuel reste la référence jusqu'à la fin de la
    // session : Chromium peut réémettre immédiatement l'invite.
    if (installedInSession || dismissedInSession) return;
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  };
  const handleAppInstalled = (): void => {
    deferredPrompt = null;
    installedInSession = true;
    dismissedInSession = false;
    notify();
  };

  window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
  window.addEventListener("appinstalled", handleAppInstalled);
  captureCleanup = () => {
    window.removeEventListener(
      "beforeinstallprompt",
      handleBeforeInstallPrompt,
    );
    window.removeEventListener("appinstalled", handleAppInstalled);
    captureCleanup = null;
  };
  return captureCleanup;
};

export const subscribePwaInstall = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getPwaInstallSnapshot = (
  nav: NavigatorLike | undefined = defaultNavigator(),
  matchMedia: MatchMediaLike | undefined = defaultMatchMedia(),
  secureContext: boolean = defaultIsSecureContext(),
): PwaInstallSnapshot => {
  const installed = installedInSession || isStandaloneMode(nav, matchMedia);
  const insecureContext = !secureContext;
  return {
    installed,
    canPrompt:
      !installed && !insecureContext && deferredPrompt !== null,
    iosManual:
      !installed &&
      !insecureContext &&
      deferredPrompt === null &&
      isIosDevice(nav),
    insecureContext,
    dismissed: !installed && !insecureContext && dismissedInSession,
    guide: getPwaInstallGuide(nav),
  };
};

export const promptPwaInstall = async (): Promise<PwaInstallOutcome> => {
  const promptEvent = deferredPrompt;
  if (!promptEvent) return "unavailable";

  let outcome: PwaInstallOutcome = "dismissed";
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    outcome = choice?.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    // Invite expirée ou erreur du navigateur : ce n'est pas un refus, le guide
    // manuel reste affiché sans message « Installation annulée ».
    outcome = "unavailable";
  } finally {
    // L'événement beforeinstallprompt ne peut servir qu'une fois.
    deferredPrompt = null;
    if (outcome === "dismissed") dismissedInSession = true;
    notify();
  }
  return outcome;
};
