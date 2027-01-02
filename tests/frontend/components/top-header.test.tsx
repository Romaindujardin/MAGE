import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TopHeader from "../../../src/components/TopHeader";

const { useUserMock, useCurrencyMock, toggleThemeMock } = vi.hoisted(() => ({
  useUserMock: vi.fn(),
  useCurrencyMock: vi.fn(),
  toggleThemeMock: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));
vi.mock("../../../src/contexts/CurrencyContext", () => ({
  useCurrency: useCurrencyMock,
}));
vi.mock("../../../src/utils/themeToggle", () => ({
  toggleThemeWithTransition: toggleThemeMock,
}));

type CurrencyValue = {
  isMasked: boolean;
  toggleMasked: ReturnType<typeof vi.fn>;
  currency: "EUR" | "USD";
  toggleCurrency: ReturnType<typeof vi.fn>;
  rateEurToUsd: number;
};

const makeCurrency = (overrides: Partial<CurrencyValue> = {}): CurrencyValue => ({
  isMasked: false,
  toggleMasked: vi.fn(),
  currency: "EUR",
  toggleCurrency: vi.fn(),
  rateEurToUsd: 1.08,
  ...overrides,
});

const renderHeader = (
  currency = makeCurrency(),
  user = { currentUser: "Romain", lockUser: vi.fn() },
) => {
  useUserMock.mockReturnValue(user);
  useCurrencyMock.mockReturnValue(currency);
  const result = render(
    <MemoryRouter initialEntries={["/"]}>
      <TopHeader />
    </MemoryRouter>,
  );
  return { ...result, currency, user };
};

const openActions = () =>
  fireEvent.click(screen.getByRole("button", { name: "Afficher les icônes" }));

const desktopPanel = () => document.getElementById("top-header-actions")!;

describe("TopHeader", () => {
  beforeEach(() => {
    useUserMock.mockReset();
    useCurrencyMock.mockReset();
    toggleThemeMock.mockReset();
    document.documentElement.classList.remove("dark");
  });

  afterEach(() => {
    document.documentElement.classList.remove("dark");
  });

  it("affiche la date et l'heure du jour et cache les actions derrière la flèche", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 18, 18, 42, 0));
      const { container, unmount } = renderHeader();
      const clock = container.querySelector("time");
      expect(clock).not.toBeNull();
      expect(clock).toHaveAttribute(
        "datetime",
        expect.stringMatching(/^2026-12-18T/),
      );
      expect(clock).toHaveTextContent(/2026/);
      expect(clock).toHaveTextContent(/18:42/);

      expect(
        screen.queryByRole("button", { name: /Ajouter des actifs/ }),
      ).toBeNull();
      const panel = desktopPanel();
      expect(panel).not.toBeNull();
      // Panneau bureau replié : les actions n'y sont pas accessibles.
      expect(panel).toHaveAttribute("aria-hidden", "true");
      expect(
        within(panel).queryByRole("button", { name: "Passer en mode sombre" }),
      ).toBeNull();
      expect(
        within(panel).queryByRole("button", { name: "Masquer les chiffres" }),
      ).toBeNull();
      // Toutes les icônes, verrouillage compris, sont repliées par défaut.
      expect(
        screen.queryByRole("button", { name: "Passer en mode sombre" }),
      ).toBeNull();
      expect(
        screen.queryByRole("button", {
          name: "Verrouiller la session de Romain",
        }),
      ).toBeNull();

      const toggle = screen.getByRole("button", { name: "Afficher les icônes" });
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAttribute("aria-controls", "top-header-actions");
      // Le bouton flèche précède le panneau dans le DOM pour l'ordre clavier.
      expect(
        toggle.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      openActions();
      expect(panel).toHaveAttribute("aria-hidden", "false");
      expect(
        screen.getByRole("button", { name: "Masquer les icônes" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        within(panel).getByRole("button", { name: "Passer en mode sombre" }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByRole("button", { name: "Masquer les chiffres" }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByRole("button", {
          name: "Basculer entre Euro et Dollar",
        }),
      ).toBeInTheDocument();
      expect(
        within(panel).getByRole("button", {
          name: "Verrouiller la session de Romain",
        }),
      ).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(clock).toHaveTextContent(/18:43/);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("replie les actions au second clic sur la flèche", () => {
    renderHeader();
    openActions();
    const panel = desktopPanel();
    expect(
      within(panel).getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Masquer les icônes" }));
    expect(
      screen.getByRole("button", { name: "Afficher les icônes" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveAttribute("aria-hidden", "true");
    expect(
      within(panel).queryByRole("button", { name: "Passer en mode sombre" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Passer en mode sombre" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Verrouiller la session de Romain",
      }),
    ).toBeNull();
  });

  it("affiche le libellé de thème sombre quand la classe dark est présente", () => {
    document.documentElement.classList.add("dark");
    renderHeader();
    openActions();
    expect(
      within(desktopPanel()).getByRole("button", { name: "Passer en mode clair" }),
    ).toBeInTheDocument();
  });

  it("bascule le thème et met le bouton à jour", () => {
    document.documentElement.classList.add("dark");
    toggleThemeMock.mockImplementation(
      (_event: unknown, onDone: (isDark: boolean) => void) => onDone(false),
    );
    renderHeader();
    openActions();
    fireEvent.click(
      within(desktopPanel()).getByRole("button", { name: "Passer en mode clair" }),
    );
    expect(toggleThemeMock).toHaveBeenCalledTimes(1);
    expect(
      within(desktopPanel()).getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();
  });

  it("réagit à l'événement personnalisé themeChanged", () => {
    renderHeader();
    openActions();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("themeChanged", { detail: { isDark: true } }),
      );
    });
    expect(
      within(desktopPanel()).getByRole("button", { name: "Passer en mode clair" }),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent("themeChanged"));
    });
    expect(
      within(desktopPanel()).getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();
  });

  it("appelle le masquage, la devise et le verrouillage", () => {
    const { currency, user } = renderHeader();
    openActions();
    const panel = desktopPanel();
    fireEvent.click(
      within(panel).getByRole("button", { name: "Masquer les chiffres" }),
    );
    expect(currency.toggleMasked).toHaveBeenCalledTimes(1);

    fireEvent.click(
      within(panel).getByRole("button", { name: "Basculer entre Euro et Dollar" }),
    );
    expect(currency.toggleCurrency).toHaveBeenCalledTimes(1);

    fireEvent.click(
      within(panel).getByRole("button", {
        name: "Verrouiller la session de Romain",
      }),
    );
    expect(user.lockUser).toHaveBeenCalledWith("Romain");
  });

  it("affiche les libellés masqués et la devise USD", () => {
    const currency = {
      ...makeCurrency(),
      isMasked: true,
      currency: "USD" as const,
    };
    const { container } = renderHeader(currency);
    openActions();
    const panel = desktopPanel();
    expect(
      within(panel).getByRole("button", { name: "Afficher les chiffres" }),
    ).toBeInTheDocument();
    const currencyButton = within(panel).getByRole("button", {
      name: "Basculer entre Euro et Dollar",
    });
    expect(currencyButton).toHaveAttribute(
      "title",
      expect.stringContaining("Devise actuelle : USD ($)"),
    );
    expect(container.querySelector("svg.lucide-dollar-sign")).not.toBeNull();
  });

  it("affiche le taux de change dans l'infobulle de devise", () => {
    renderHeader();
    openActions();
    expect(
      within(desktopPanel()).getByRole("button", {
        name: "Basculer entre Euro et Dollar",
      }),
    ).toHaveAttribute(
      "title",
      expect.stringContaining("1 € = 1.0800 $"),
    );
  });
});
