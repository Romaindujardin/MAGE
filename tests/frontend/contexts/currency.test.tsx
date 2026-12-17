import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  CurrencyProvider,
  formatEur,
  formatMoney,
  formatPercent,
  getGlobalCurrency,
  getGlobalMasked,
  getGlobalRateEurToUsd,
  maskDigits,
  useCurrency,
} from "../../../src/contexts/CurrencyContext";

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const Probe: React.FC = () => {
  const c = useCurrency();
  return (
    <div>
      <span data-testid="currency">{c.currency}</span>
      <span data-testid="symbol">{c.currencySymbol}</span>
      <span data-testid="masked">{String(c.isMasked)}</span>
      <span data-testid="rate">{c.rateEurToUsd}</span>
      <span data-testid="formatted">{c.formatMoney(100)}</span>
      <span data-testid="masked-text">{c.maskDigits("IBAN 1234")}</span>
      <span data-testid="converted">{c.convertAmount(100, "USD")}</span>
      <button onClick={c.toggleCurrency}>toggle-currency</button>
      <button onClick={c.toggleMasked}>toggle-masked</button>
      <button onClick={() => c.setCurrency("EUR")}>set-eur</button>
      <button onClick={() => c.setCurrency("USD")}>set-usd</button>
      <button onClick={() => c.setIsMasked(false)}>unmask</button>
    </div>
  );
};

describe("CurrencyContext — fonctions pures", () => {
  it("expose les valeurs globales par défaut (EUR, non masqué, taux 1,08)", () => {
    expect(getGlobalCurrency()).toBe("EUR");
    expect(getGlobalMasked()).toBe(false);
    expect(getGlobalRateEurToUsd()).toBe(1.08);
  });

  it("formate les montants en EUR et USD avec conversion", () => {
    const eur = formatMoney(1234.5, {}, "EUR", false, 1.08);
    expect(eur).toContain("1");
    expect(eur).toContain("234,50");
    expect(eur).toContain("€");

    const usd = formatMoney(100, {}, "USD", false, 1.2);
    expect(usd).toContain("120,00");
    expect(usd).toContain("$");
  });

  it("retourne le fallback pour null, undefined ou NaN", () => {
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney(undefined, { fallback: "0,00 €" })).toBe("0,00 €");
    expect(formatMoney(Number.NaN, { fallback: "N/A" })).toBe("N/A");
    expect(formatMoney(null, { fallback: "0,00 €" }, "EUR", false, 1)).toBe(
      "0,00 €",
    );
  });

  it("applique les options compact, digits et signed", () => {
    const compact = formatMoney(123456, { compact: true }, "EUR", false, 1);
    expect(compact.replace(/\s/g, "")).toMatch(/123\s?k€/i);

    const digits = formatMoney(12.3456, { digits: 0 }, "EUR", false, 1);
    expect(digits).toContain("12");
    expect(digits).not.toContain("34");

    const positive = formatMoney(50, { signed: true }, "EUR", false, 1);
    expect(positive.startsWith("+")).toBe(true);
    const zero = formatMoney(0, { signed: true }, "EUR", false, 1);
    expect(zero.startsWith("+")).toBe(false);
  });

  it("masque tous les chiffres d'un montant formaté", () => {
    const masked = formatMoney(1234.56, {}, "EUR", true, 1);
    expect(masked).not.toMatch(/[0-9]/);
    expect(masked).toContain("*");
    expect(masked).toContain("€");
  });

  it("maskDigits et formatEur respectent le masquage forcé", () => {
    expect(maskDigits("Compte 12345", true)).toBe("Compte *****");
    expect(maskDigits("Compte 12345", false)).toBe("Compte 12345");
    expect(formatEur(42, { digits: 0 })).toContain("42");
  });

  it("formate les pourcentages et renvoie un tiret pour les valeurs invalides", () => {
    expect(formatPercent(null)).toBe("—");
    expect(formatPercent(Number.NaN)).toBe("—");
    expect(formatPercent(12.345, 1)).toBe("12,3 %");
    expect(formatPercent(1000, 0).replace(/\s/g, "")).toBe("1000%");
  });

  it("gère le repli Intl en cas d'erreur du formateur", () => {
    const original = Intl.NumberFormat;
    const spy = vi
      .spyOn(Intl, "NumberFormat")
      .mockImplementationOnce(() => {
        throw new Error("Intl indisponible");
      });
    expect(formatMoney(10, {}, "EUR", false, 1)).toContain("10.00 €");
    spy.mockRestore();
    expect(Intl.NumberFormat).toBe(original);
  });
});

describe("CurrencyContext — provider", () => {
  it("charge le taux EUR/USD depuis l'API et le persiste", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ eur_usd: 1.15 }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("rate")).toHaveTextContent("1.15"),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/mage/fx/rates",
      expect.objectContaining({ credentials: "include" }),
    );
    expect(localStorage.getItem("mage_eur_usd_rate")).toBe("1.15");
    expect(getGlobalRateEurToUsd()).toBe(1.15);
  });

  it("bascule EUR/USD, persiste et met à jour le symbole et les montants", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ eur_usd: 1.1 }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("rate")).toHaveTextContent("1.1"),
    );

    fireEvent.click(screen.getByText("toggle-currency"));
    expect(screen.getByTestId("currency")).toHaveTextContent("USD");
    expect(screen.getByTestId("symbol")).toHaveTextContent("$");
    expect(screen.getByTestId("formatted")).toHaveTextContent("110,00");
    expect(localStorage.getItem("mage_currency")).toBe("USD");
    expect(getGlobalCurrency()).toBe("USD");
    expect(screen.getByTestId("converted")).toHaveTextContent("110");

    fireEvent.click(screen.getByText("toggle-currency"));
    expect(screen.getByTestId("currency")).toHaveTextContent("EUR");
    expect(localStorage.getItem("mage_currency")).toBe("EUR");
  });

  it("masque et démasque les montants du provider", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ eur_usd: 1 }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );

    fireEvent.click(screen.getByText("toggle-masked"));
    expect(screen.getByTestId("masked")).toHaveTextContent("true");
    expect(localStorage.getItem("dashboardAnonymous")).toBe("1");
    expect(getGlobalMasked()).toBe(true);
    expect(screen.getByTestId("formatted")).not.toMatch(/[0-9]/);
    expect(screen.getByTestId("masked-text").textContent).toBe("IBAN ****");

    fireEvent.click(screen.getByText("unmask"));
    expect(screen.getByTestId("masked")).toHaveTextContent("false");
    expect(localStorage.getItem("dashboardAnonymous")).toBe("0");
    expect(screen.getByTestId("formatted").textContent).toMatch(/[0-9]/);
  });

  it("synchronise l'état sur les événements storage et personnalisés", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ eur_usd: 1 }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "mage_currency",
          newValue: "USD",
        }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "dashboardAnonymous",
          newValue: "1",
        }),
      );
    });
    expect(screen.getByTestId("currency")).toHaveTextContent("USD");
    expect(screen.getByTestId("masked")).toHaveTextContent("true");

    act(() => {
      window.dispatchEvent(
        new CustomEvent("mageCurrencyChanged", { detail: { value: "EUR" } }),
      );
      window.dispatchEvent(
        new CustomEvent("dashboardAnonymousChanged", {
          detail: { value: false },
        }),
      );
    });
    expect(screen.getByTestId("currency")).toHaveTextContent("EUR");
    expect(screen.getByTestId("masked")).toHaveTextContent("false");

    // Les événements avec une valeur invalide sont ignorés.
    act(() => {
      window.dispatchEvent(
        new CustomEvent("mageCurrencyChanged", { detail: { value: "GBP" } }),
      );
      window.dispatchEvent(
        new CustomEvent("dashboardAnonymousChanged", {
          detail: { value: "oui" },
        }),
      );
      window.dispatchEvent(
        new StorageEvent("storage", { key: "autre", newValue: "x" }),
      );
    });
    expect(screen.getByTestId("currency")).toHaveTextContent("EUR");
    expect(screen.getByTestId("masked")).toHaveTextContent("false");
  });

  it("utilise Frankfurter en secours si le backend échoue", async () => {
    fetchMock
      .mockRejectedValueOnce(new Error("backend down"))
      .mockResolvedValueOnce(jsonResponse({ rates: { USD: 1.07 } }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("rate")).toHaveTextContent("1.07"),
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://api.frankfurter.app/latest?from=EUR&to=USD",
    );
    expect(localStorage.getItem("mage_eur_usd_rate")).toBe("1.07");
  });

  it("ignore une réponse FX invalide sans casser l'interface", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ eur_usd: "nope" }));
    render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("currency")).toHaveTextContent("EUR");
  });

  it("rafraîchit le taux toutes les 10 minutes et nettoie l'intervalle", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(jsonResponse({ eur_usd: 1.09 }));
    const { unmount } = render(
      <CurrencyProvider>
        <Probe />
      </CurrencyProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(10 * 60 * 1000);
      await Promise.resolve();
    });
    const afterRefresh = fetchMock.mock.calls.length;
    expect(afterRefresh).toBeGreaterThanOrEqual(2);
    unmount();
    await act(async () => {
      vi.advanceTimersByTime(20 * 60 * 1000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(afterRefresh);
  });

  it("retourne un fallback fonctionnel hors provider", () => {
    let api!: ReturnType<typeof useCurrency>;
    const Outside: React.FC = () => {
      api = useCurrency();
      return null;
    };
    render(<Outside />);
    const initial = api.currency;
    expect(api.currencySymbol).toBe(initial === "EUR" ? "€" : "$");
    api.toggleCurrency();
    expect(getGlobalCurrency()).not.toBe(initial);
    expect(api.convertAmount(100)).toBeCloseTo(getGlobalRateEurToUsd() * 100);

    api.setCurrency("EUR");
    api.setIsMasked(true);
    expect(api.maskDigits("abc 12")).toBe("abc **");
    api.setIsMasked(false);
    expect(api.maskDigits("abc 12")).toBe("abc 12");
    expect(api.formatMoney(50, { digits: 0 })).toContain("50");
    expect(api.formatMoney(null)).toBe("—");
    expect(getGlobalCurrency()).toBe("EUR");
    expect(getGlobalMasked()).toBe(false);
  });
});
