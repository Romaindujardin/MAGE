import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

interface ScrollableTabsProps {
  children: React.ReactNode;
  /** Classes du conteneur défilant (flex, espacement, marges…). */
  className?: string;
  /** Classes du conteneur externe (largeur en flex, bordure…). */
  wrapperClassName?: string;
  /** Nom accessible du groupe d'onglets. */
  ariaLabel?: string;
}

/**
 * Barre d'onglets horizontale débordable : quand les onglets dépassent, des
 * flèches placées à côté (sans recouvrir les libellés) permettent de défiler
 * et indiquent qu'il reste du contenu. La barre de défilement est masquée.
 */
const ScrollableTabs: React.FC<ScrollableTabsProps> = ({
  children,
  className = "",
  wrapperClassName = "",
  ariaLabel = "Onglets",
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isScrollable, setIsScrollable] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setIsScrollable(maxScroll > 2);
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let cancelled = false;
    updateScrollState();
    el.addEventListener("scroll", updateScrollState, { passive: true });
    window.addEventListener("resize", updateScrollState);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateScrollState)
        : null;
    observer?.observe(el);
    // Le chargement de la police peut changer la largeur des onglets.
    document.fonts?.ready
      .then(() => {
        if (!cancelled) updateScrollState();
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      el.removeEventListener("scroll", updateScrollState);
      window.removeEventListener("resize", updateScrollState);
      observer?.disconnect();
    };
  }, [updateScrollState]);

  // Les onglets peuvent changer après le chargement (mois, enveloppes) :
  // on recalcule les flèches à chaque rendu.
  useEffect(() => {
    updateScrollState();
  });

  const scrollByStep = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(120, Math.round(el.clientWidth * 0.6));
    el.scrollBy({ left: direction * step, behavior: "smooth" });
  };

  const arrowButton = (direction: -1 | 1) => {
    const available = direction === -1 ? canScrollLeft : canScrollRight;
    const Icon = direction === -1 ? ChevronLeft : ChevronRight;
    const label =
      direction === -1
        ? "Faire défiler vers la gauche"
        : "Faire défiler vers la droite";
    return (
      <button
        type="button"
        onClick={() => {
          if (available) scrollByStep(direction);
        }}
        aria-label={label}
        aria-disabled={!available}
        title={label}
        className={`group flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c8a55e]/60 ${
          available ? "opacity-100" : "cursor-default opacity-30"
        }`}
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(255,255,255,0.12)] bg-[#1a1a1a] text-[#c8a55e] shadow-md transition-colors group-hover:bg-[#242424]">
          <Icon size={16} />
        </span>
      </button>
    );
  };

  return (
    <div className={`flex min-w-0 items-center gap-1 ${wrapperClassName}`}>
      {isScrollable && arrowButton(-1)}
      <div
        ref={scrollRef}
        role="group"
        aria-label={ariaLabel}
        className={`scrollbar-none min-w-0 flex-1 overflow-x-auto ${className}`}
      >
        {children}
      </div>
      {isScrollable && arrowButton(1)}
    </div>
  );
};

export default ScrollableTabs;
