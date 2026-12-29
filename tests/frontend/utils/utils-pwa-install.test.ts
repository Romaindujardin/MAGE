import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BeforeInstallPromptEvent } from "../../../src/utils/pwaInstall";

type PwaModule = typeof import("../../../src/utils/pwaInstall");

let pwa: PwaModule;
let cleanups: Array<() => void> = [];

const desktop = { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" };

const makePromptEvent = (
  outcome: "accepted" | "dismissed" = "accepted",
  prompt = vi.fn().mockResolvedValue(undefined),
) =>
  Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: "web" }),
  }) as unknown as BeforeInstallPromptEvent;

beforeEach(async () => {
  vi.resetModules();
  pwa = await import("../../../src/utils/pwaInstall");
  cleanups = [];
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  vi.restoreAllMocks();
});

describe("pwaInstall", () => {
  it("détecte le mode standalone par display-mode ou navigator.standalone", () => {
    expect(
      pwa.isStandaloneMode({ userAgent: "", standalone: true }, () => ({
        matches: false,
      })),
    ).toBe(true);
    expect(
      pwa.isStandaloneMode(desktop, (query) => ({
        matches: query === "(display-mode: standalone)",
      })),
    ).toBe(true);
    expect(
      pwa.isStandaloneMode(desktop, () => ({ matches: false })),
    ).toBe(false);
    expect(pwa.isStandaloneMode(undefined, undefined)).toBe(false);
  });

  it("utilise matchMedia par défaut pour détecter le mode standalone", () => {
    const matchMedia = vi
      .spyOn(window, "matchMedia")
      .mockReturnValue({ matches: true } as MediaQueryList);
    expect(pwa.isStandaloneMode()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith("(display-mode: standalone)");
    expect(pwa.getPwaInstallSnapshot()).toMatchObject({
      installed: true,
      canPrompt: false,
      iosManual: false,
    });
  });

  it("détecte les appareils iOS et iPadOS", () => {
    expect(
      pwa.isIosDevice({
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
      }),
    ).toBe(true);
    expect(
      pwa.isIosDevice({
        userAgent:
          "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
      }),
    ).toBe(true);
    expect(
      pwa.isIosDevice({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      pwa.isIosDevice({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
        platform: "MacIntel",
        maxTouchPoints: 0,
      }),
    ).toBe(false);
    expect(
      pwa.isIosDevice({
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        platform: "Win32",
      }),
    ).toBe(false);
    expect(pwa.isIosDevice(undefined)).toBe(false);
  });

  it("propose l'instruction manuelle iOS sans invitation différée", () => {
    const snapshot = pwa.getPwaInstallSnapshot(
      { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)" },
      () => ({ matches: false }),
    );
    expect(snapshot).toEqual({
      installed: false,
      canPrompt: false,
      iosManual: true,
      insecureContext: false,
      dismissed: false,
      guide: "ios",
    });
  });

  it("capte beforeinstallprompt, appelle prompt() et consomme l'invitation", async () => {
    const cleanup = pwa.initPwaInstallCapture();
    cleanups.push(cleanup);
    const listener = vi.fn();
    const unsubscribe = pwa.subscribePwaInstall(listener);
    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = makePromptEvent("accepted", prompt);

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })),
    ).toEqual({
      installed: false,
      canPrompt: true,
      iosManual: false,
      insecureContext: false,
      dismissed: false,
      guide: "other",
    });

    await expect(pwa.promptPwaInstall()).resolves.toBe("accepted");
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })),
    ).toEqual({
      installed: false,
      canPrompt: false,
      iosManual: false,
      insecureContext: false,
      dismissed: false,
      guide: "other",
    });
    expect(listener).toHaveBeenCalledTimes(2);

    await expect(pwa.promptPwaInstall()).resolves.toBe("unavailable");
    unsubscribe();
  });

  it("retourne dismissed quand l'utilisateur refuse l'invitation", async () => {
    cleanups.push(pwa.initPwaInstallCapture());
    const event = makePromptEvent("dismissed");
    window.dispatchEvent(event);

    await expect(pwa.promptPwaInstall()).resolves.toBe("dismissed");
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })).canPrompt,
    ).toBe(false);
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })),
    ).toMatchObject({ dismissed: true, iosManual: false });

    // Une nouvelle invite immédiate après refus ne masque pas le guide manuel.
    window.dispatchEvent(makePromptEvent("accepted"));
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })).canPrompt,
    ).toBe(false);
  });

  it("ne confond pas une erreur d'invite avec un refus", async () => {
    cleanups.push(pwa.initPwaInstallCapture());
    const prompt = vi.fn().mockRejectedValue(new Error("invite expirée"));
    window.dispatchEvent(makePromptEvent("dismissed", prompt));

    await expect(pwa.promptPwaInstall()).resolves.toBe("unavailable");
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })),
    ).toMatchObject({ canPrompt: false, dismissed: false });
  });

  it("détecte l'absence de contexte sécurisé (HTTP ou CA non approuvée)", () => {
    cleanups.push(pwa.initPwaInstallCapture());
    const iphone = {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    };
    const event = makePromptEvent("accepted");
    window.dispatchEvent(event);

    const snapshot = pwa.getPwaInstallSnapshot(
      iphone,
      () => ({ matches: false }),
      false,
    );
    expect(snapshot).toMatchObject({
      installed: false,
      canPrompt: false,
      iosManual: false,
      insecureContext: true,
      dismissed: false,
      guide: "ios",
    });
    expect(snapshot.iosManual).toBe(false);

    // En contexte sécurisé, l'invite captée reste disponible.
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false }), true)
        .canPrompt,
    ).toBe(true);
  });

  it("choisit le guide d'installation selon le navigateur", () => {
    const guide = (userAgent: string, extra: Record<string, unknown> = {}) =>
      pwa.getPwaInstallSnapshot({ userAgent, ...extra }).guide;
    expect(guide("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(
      "ios",
    );
    expect(guide("Mozilla/5.0 (Linux; Android 14) Chrome/120.0")).toBe(
      "android",
    );
    expect(guide("Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Edg/120.0")).toBe(
      "edge",
    );
    expect(guide("Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0")).toBe(
      "chrome",
    );
    expect(guide("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1")).toBe(
      "safari",
    );
    expect(guide("Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:120.0) Firefox/120.0")).toBe(
      "firefox",
    );
    expect(guide("curl/8.0")).toBe("other");
  });

  it("passe à l'état installé sur appinstalled et notifie les abonnés", () => {
    const cleanup = pwa.initPwaInstallCapture();
    cleanups.push(cleanup);
    expect(pwa.initPwaInstallCapture()).toBe(cleanup);

    const listener = vi.fn();
    const unsubscribe = pwa.subscribePwaInstall(listener);
    window.dispatchEvent(makePromptEvent());
    expect(listener).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("appinstalled"));
    expect(listener).toHaveBeenCalledTimes(2);
    expect(
      pwa.getPwaInstallSnapshot(desktop, () => ({ matches: false })),
    ).toEqual({
      installed: true,
      canPrompt: false,
      iosManual: false,
      insecureContext: false,
      dismissed: false,
      guide: "other",
    });

    unsubscribe();
    window.dispatchEvent(makePromptEvent());
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
