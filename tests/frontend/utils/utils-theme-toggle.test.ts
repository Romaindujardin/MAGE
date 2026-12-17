import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toggleThemeWithTransition } from "../../../src/utils/themeToggle";

const mockMatchMedia = (matches: boolean) => {
  const fn = vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: fn,
  });
  return fn;
};

describe("themeToggle", () => {
  beforeEach(() => {
    document.documentElement.className = "";
    delete (document as any).startViewTransition;
    delete (document.documentElement as any).animate;
    localStorage.clear();
    mockMatchMedia(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.documentElement.className = "";
  });

  it("bascule vers le thème sombre sans View Transitions", () => {
    const callback = vi.fn();
    const listener = vi.fn();
    window.addEventListener("themeChanged", listener);

    toggleThemeWithTransition(undefined, callback);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("mage_theme")).toBe("dark");
    expect(callback).toHaveBeenCalledWith(true);
    expect(listener).toHaveBeenCalledTimes(1);
    const event = listener.mock.calls[0][0] as CustomEvent;
    expect(event.detail).toEqual({ isDark: true });

    window.removeEventListener("themeChanged", listener);
  });

  it("bascule du sombre vers le clair", () => {
    document.documentElement.classList.add("dark");
    toggleThemeWithTransition();

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("mage_theme")).toBe("light");
  });

  it("ajoute puis retire la classe de transition temporaire", () => {
    vi.useFakeTimers();
    toggleThemeWithTransition();
    expect(document.documentElement.classList.contains("theme-transitioning")).toBe(
      true,
    );
    vi.advanceTimersByTime(449);
    expect(document.documentElement.classList.contains("theme-transitioning")).toBe(
      true,
    );
    vi.advanceTimersByTime(1);
    expect(document.documentElement.classList.contains("theme-transitioning")).toBe(
      false,
    );
  });

  it("force le chemin sans animation si l'utilisateur préfère réduire les animations", () => {
    mockMatchMedia(true);
    const startViewTransition = vi.fn();
    (document as any).startViewTransition = startViewTransition;

    toggleThemeWithTransition();

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  it("utilise View Transitions depuis le point de clic quand l'API est disponible", async () => {
    document.documentElement.classList.remove("dark");
    const animate = vi.fn();
    (document.documentElement as any).animate = animate;
    const ready = Promise.resolve();
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { ready };
    });
    (document as any).startViewTransition = startViewTransition;

    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    toggleThemeWithTransition({ clientX: 100, clientY: 200 } as MouseEvent);

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("theme-transitioning")).toBe(
      false,
    );
    await ready;
    expect(animate).toHaveBeenCalledTimes(1);
    const [keyframes, options] = animate.mock.calls[0];
    expect(keyframes.clipPath[0]).toBe("circle(0px at 100px 200px)");
    expect(keyframes.clipPath[1]).toMatch(/^circle\(\d+(\.\d+)?px at 100px 200px\)$/);
    expect(options).toMatchObject({
      duration: 500,
      pseudoElement: "::view-transition-new(root)",
    });
  });

  it("utilise le centre de l'écran sans événement de clic", async () => {
    const animate = vi.fn();
    (document.documentElement as any).animate = animate;
    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve() };
    });
    (document as any).startViewTransition = startViewTransition;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });

    toggleThemeWithTransition();
    await Promise.resolve();

    expect(animate.mock.calls[0][0].clipPath[0]).toBe("circle(0px at 400px 300px)");
  });
});
