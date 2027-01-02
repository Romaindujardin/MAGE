import React, { useState, useEffect } from "react";
import { Link } from "react-router-dom";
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
import { MageLogo, MageWordmark } from "./MageBrand";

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

  const iconButtonClass =
    "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8a8a8a] transition-colors hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5] md:h-auto md:w-auto md:p-2";
  const iconClass = "h-[18px] w-[18px] md:h-4 md:w-4";

  return (
    <header className="app-header sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[rgba(255,255,255,0.06)] bg-[#0a0a0a]/95 px-3 pb-2 backdrop-blur-md md:justify-end md:px-6 md:pb-4">
      <Link
        to="/"
        aria-label="MAGE — Synthèse"
        className="flex min-w-0 items-center gap-2 md:hidden"
      >
        <MageLogo variant="medium" height={26} />
        <MageWordmark className="text-base font-bold tracking-tight" />
      </Link>

      <div className="flex min-w-0 items-center gap-0.5 sm:gap-2">
        {/* Toggle Arrow (avant le panneau dans le DOM pour l'ordre clavier) */}
        <button
          type="button"
          onClick={() => setShowActions((open) => !open)}
          title={showActions ? "Masquer les icônes" : "Afficher les icônes"}
          aria-label={showActions ? "Masquer les icônes" : "Afficher les icônes"}
          aria-expanded={showActions}
          aria-controls="top-header-actions"
          className={`order-2 ${iconButtonClass}`}
        >
          <ChevronLeft
            className={`${iconClass} transition-transform duration-300 ${
              showActions ? "rotate-180" : ""
            }`}
          />
        </button>

        {/* Collapsible Actions (repliées par défaut ; menu flottant sur mobile) */}
        <div
          id="top-header-actions"
          aria-hidden={!showActions}
          className={`header-actions-panel order-1 min-w-0 overflow-hidden transition-all duration-300 ease-out max-md:absolute max-md:right-3 max-md:top-full max-md:z-40 max-md:mt-1 md:static ${
            showActions
              ? "max-w-[220px] opacity-100 translate-x-0"
              : "max-w-0 opacity-0 translate-x-3 pointer-events-none"
          }`}
        >
          <div className="flex items-center gap-0 md:gap-0.5">
            {/* Dark / Light Mode Progressive Toggle */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={(e) =>
                toggleThemeWithTransition(e, (dark) => setIsDark(dark))
              }
              title={isDark ? "Passer en mode clair" : "Passer en mode sombre"}
              className={`${iconButtonClass} group`}
              aria-label={
                isDark ? "Passer en mode clair" : "Passer en mode sombre"
              }
            >
              {isDark ? (
                <Sun
                  className={`${iconClass} text-[#c8a55e] transition-transform duration-300 group-hover:rotate-45`}
                />
              ) : (
                <Moon
                  className={`${iconClass} text-[#3b82f6] transition-transform duration-300 group-hover:-rotate-12`}
                />
              )}
            </button>

            {/* Toggle Anonymous Eye */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={toggleMasked}
              title={isMasked ? "Afficher les chiffres" : "Masquer les chiffres"}
              className={iconButtonClass}
              aria-label={
                isMasked ? "Afficher les chiffres" : "Masquer les chiffres"
              }
            >
              {isMasked ? (
                <EyeOff className={`${iconClass} text-[#c8a55e]`} />
              ) : (
                <Eye className={iconClass} />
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
              className={`${iconButtonClass} group`}
              aria-label="Basculer entre Euro et Dollar"
            >
              {currency === "EUR" ? (
                <Euro
                  className={`${iconClass} text-[#c8a55e] transition-transform duration-200 group-hover:scale-110`}
                />
              ) : (
                <DollarSign
                  className={`${iconClass} text-[#c8a55e] transition-transform duration-200 group-hover:scale-110`}
                />
              )}
            </button>

            {/* Verrouiller la session */}
            <button
              type="button"
              tabIndex={actionTabIndex}
              onClick={() => lockUser(currentUser)}
              title={`Verrouiller la session (${currentUser})`}
              className={iconButtonClass}
              aria-label={`Verrouiller la session de ${currentUser}`}
            >
              <Lock className={iconClass} />
            </button>
          </div>
        </div>

        {/* Date and Time */}
        <time
          dateTime={now.toISOString()}
          title={`${dateLabel} à ${timeLabel}`}
          className="order-3 shrink-0 whitespace-nowrap text-[11px] font-medium tabular-nums text-[#8a8a8a] sm:text-sm"
        >
          <span className="sm:hidden">
            {shortDateLabel} <span className="text-[#c8a55e]">·</span>{" "}
            {timeLabel}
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
