import React, { useState, useEffect } from "react";
import {
  Eye,
  EyeOff,
  Sun,
  Moon,
  Euro,
  DollarSign,
  Lock,
  ChevronLeft,
} from "lucide-react";
import { toggleThemeWithTransition } from "../utils/themeToggle";
import { useCurrency } from "../contexts/CurrencyContext";
import { useUser } from "../contexts/UserContext";

const DATE_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "2-digit",
});

const TIME_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
});

const TopHeader: React.FC = () => {
  const { currentUser, lockUser } = useUser();
  const { isMasked, toggleMasked, currency, toggleCurrency, rateEurToUsd } =
    useCurrency();
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === "undefined") return true;
    return document.documentElement.classList.contains("dark");
  });
  const [showActions, setShowActions] = useState(false);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const handleThemeChange = (event: Event) => {
      const custom = event as CustomEvent;
      if (typeof custom.detail?.isDark === "boolean") {
        setIsDark(custom.detail.isDark);
      } else {
        setIsDark(document.documentElement.classList.contains("dark"));
      }
    };
    window.addEventListener("themeChanged", handleThemeChange);

    return () => {
      window.removeEventListener("themeChanged", handleThemeChange);
    };
  }, []);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const msToNextMinute = 60_000 - (Date.now() % 60_000);
    let intervalId: number | undefined;
    const timeoutId = window.setTimeout(() => {
      tick();
      intervalId = window.setInterval(tick, 60_000);
    }, msToNextMinute);
    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, []);

  const dateLabel = DATE_FORMATTER.format(now);
  const shortDateLabel = SHORT_DATE_FORMATTER.format(now);
  const timeLabel = TIME_FORMATTER.format(now);
  const actionTabIndex = showActions ? 0 : -1;

  return (
    <header className="sticky top-0 z-30 flex items-center justify-end px-4 sm:px-6 py-4 bg-[#0a0a0a]/90 backdrop-blur-md border-b border-[rgba(255,255,255,0.06)]">
      {/* Right Actions */}
      <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
        {/* Toggle Arrow (avant le panneau dans le DOM pour l'ordre clavier) */}
        <button
          type="button"
          onClick={() => setShowActions((open) => !open)}
          title={showActions ? "Masquer les icônes" : "Afficher les icônes"}
          aria-label={showActions ? "Masquer les icônes" : "Afficher les icônes"}
          aria-expanded={showActions}
          aria-controls="top-header-actions"
          className="order-2 shrink-0 p-2 rounded-full text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200"
        >
          <ChevronLeft
            className={`w-4 h-4 transition-transform duration-300 ${
              showActions ? "rotate-180" : ""
            }`}
          />
        </button>

        {/* Collapsible Actions */}
        <div
          id="top-header-actions"
          aria-hidden={!showActions}
          className={`order-1 min-w-0 overflow-hidden transition-all duration-300 ease-out ${
            showActions
              ? "max-w-[200px] opacity-100 translate-x-0"
              : "max-w-0 opacity-0 translate-x-3 pointer-events-none"
          }`}
        >
          <div className="flex items-center gap-0.5 sm:gap-2 pr-0.5">
            {/* Dark / Light Mode Progressive Toggle */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={(e) =>
                toggleThemeWithTransition(e, (dark) => setIsDark(dark))
              }
              title={isDark ? "Passer en mode clair" : "Passer en mode sombre"}
              className="p-1.5 sm:p-2 rounded-full text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200 group"
              aria-label={
                isDark ? "Passer en mode clair" : "Passer en mode sombre"
              }
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-[#c8a55e] transition-transform duration-300 group-hover:rotate-45" />
              ) : (
                <Moon className="w-4 h-4 text-[#3b82f6] transition-transform duration-300 group-hover:-rotate-12" />
              )}
            </button>

            {/* Toggle Anonymous Eye */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={toggleMasked}
              title={isMasked ? "Afficher les chiffres" : "Masquer les chiffres"}
              className="p-1.5 sm:p-2 rounded-full text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200"
              aria-label={
                isMasked ? "Afficher les chiffres" : "Masquer les chiffres"
              }
            >
              {isMasked ? (
                <EyeOff className="w-4 h-4 text-[#c8a55e]" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>

            {/* Currency Switcher (EUR / USD) */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={toggleCurrency}
              title={
                currency === "EUR"
                  ? `Devise actuelle : EUR (€). Cliquer pour convertir en USD ($) (taux : 1 € = ${rateEurToUsd.toFixed(4)} $)`
                  : `Devise actuelle : USD ($). Cliquer pour convertir en EUR (€) (taux : 1 € = ${rateEurToUsd.toFixed(4)} $)`
              }
              className="p-1.5 sm:p-2 rounded-full text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200 group flex items-center justify-center"
              aria-label="Basculer entre Euro et Dollar"
            >
              {currency === "EUR" ? (
                <Euro className="w-4 h-4 text-[#c8a55e] transition-transform duration-200 group-hover:scale-110" />
              ) : (
                <DollarSign className="w-4 h-4 text-[#c8a55e] transition-transform duration-200 group-hover:scale-110" />
              )}
            </button>

            {/* Verrouiller la session */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={() => lockUser(currentUser)}
              title={`Verrouiller la session (${currentUser})`}
              className="p-1.5 sm:p-2 rounded-full text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.06)] transition-all duration-200 group flex items-center justify-center"
              aria-label={`Verrouiller la session de ${currentUser}`}
            >
              <Lock className="w-4 h-4 text-[#8a8a8a] group-hover:text-[#c8a55e] transition-colors duration-200" />
            </button>
          </div>
        </div>

        {/* Date and Time */}
        <time
          dateTime={now.toISOString()}
          title={`${dateLabel} à ${timeLabel}`}
          className="order-3 shrink-0 whitespace-nowrap text-[11px] sm:text-sm font-medium text-[#64748b] dark:text-[#8a8a8a] tabular-nums"
        >
          <span className="sm:hidden">
            {shortDateLabel} <span className="text-[#c8a55e]">·</span> {timeLabel}
          </span>
          <span className="hidden sm:inline">
            {dateLabel} <span className="text-[#c8a55e]">·</span> {timeLabel}
          </span>
        </time>
      </div>
    </header>
  );
};

export default TopHeader;
