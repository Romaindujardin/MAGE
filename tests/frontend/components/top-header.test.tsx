import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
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
      <Routes>
        <Route path="/" element={<div>Accueil</div>} />
        <Route path="/patrimoine" element={<div>Page patrimoine</div>} />
      </Routes>
    </MemoryRouter>,
  );
  return { ...result, currency, user };
};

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

  it("affiche les actions principales en thème clair", () => {
    renderHeader();
    expect(
      screen.getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Masquer les chiffres" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Basculer entre Euro et Dollar" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Verrouiller la session de Romain" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajouter des actifs/ }),
    ).toBeInTheDocument();
  });

  it("affiche le libellé de thème sombre quand la classe dark est présente", () => {
    document.documentElement.classList.add("dark");
    renderHeader();
    expect(
      screen.getByRole("button", { name: "Passer en mode clair" }),
    ).toBeInTheDocument();
  });

  it("bascule le thème et met le bouton à jour", () => {
    document.documentElement.classList.add("dark");
    toggleThemeMock.mockImplementation(
      (_event: unknown, onDone: (isDark: boolean) => void) => onDone(false),
    );
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Passer en mode clair" }));
    expect(toggleThemeMock).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();
  });

  it("réagit à l'événement personnalisé themeChanged", () => {
    renderHeader();
    act(() => {
      window.dispatchEvent(
        new CustomEvent("themeChanged", { detail: { isDark: true } }),
      );
    });
    expect(
      screen.getByRole("button", { name: "Passer en mode clair" }),
    ).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent("themeChanged"));
    });
    expect(
      screen.getByRole("button", { name: "Passer en mode sombre" }),
    ).toBeInTheDocument();
  });

  it("appelle le masquage, la devise et le verrouillage", () => {
    const { currency, user } = renderHeader();
    fireEvent.click(screen.getByRole("button", { name: "Masquer les chiffres" }));
    expect(currency.toggleMasked).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Basculer entre Euro et Dollar" }),
    );
    expect(currency.toggleCurrency).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: "Verrouiller la session de Romain" }),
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
    expect(
      screen.getByRole("button", { name: "Afficher les chiffres" }),
    ).toBeInTheDocument();
    const currencyButton = screen.getByRole("button", {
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
    expect(
      screen.getByRole("button", { name: "Basculer entre Euro et Dollar" }),
    ).toHaveAttribute(
      "title",
      expect.stringContaining("1 € = 1.0800 $"),
    );
  });

  it("navigue vers les actifs au clic sur Ajouter", () => {
    renderHeader();
    fireEvent.click(screen.getByRole("button", { name: /Ajouter des actifs/ }));
    expect(screen.getByText("Page patrimoine")).toBeInTheDocument();
  });
});
