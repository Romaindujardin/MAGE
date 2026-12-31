import React, { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  LayoutGrid,
  PiggyBank,
  ChevronDown,
  ChevronRight,
  Menu,
  X,
  Settings,
  Building2,
  Receipt,
  TrendingUp,
  Target,
  Lock,
} from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { MageLogo, MageWordmark } from "./MageBrand";
import BudgetHouseholdInvitations, {
  useBudgetHouseholdInvitations,
} from "./BudgetHouseholdInvitations";
import type { LucideIcon } from "lucide-react";

interface NavChild {
  name: string;
  path: string;
}

interface NavItem {
  name: string;
  path: string;
  icon?: LucideIcon;
  logoSrc?: string;
  logoActiveSrc?: string;
  children?: NavChild[];
}

const navItems: NavItem[] = [
  {
    name: "Synthèse",
    path: "/",
    icon: LayoutGrid,
  },
  {
    name: "Patrimoine",
    path: "/patrimoine",
    icon: Building2,
  },
  {
    name: "Marché",
    path: "/market",
    icon: TrendingUp,
  },
  {
    name: "Budget",
    path: "/budget",
    icon: Receipt,
    children: [{ name: "Stratégie", path: "/strategy" }],
  },
  {
    name: "Épargne",
    path: "/savings",
    icon: PiggyBank,
  },
  {
    name: "Mage",
    path: "/ai-analysis",
    logoSrc: "/mage-chapeau-outline.svg",
    logoActiveSrc: "/mage-chapeau.svg",
  },
];

// Barre d'onglets mobile : 4 destinations principales + « Plus ».
const mobileTabItems: NavItem[] = navItems.filter((item) =>
  ["/", "/patrimoine", "/budget", "/savings"].includes(item.path),
);

// Destinations secondaires et compte, regroupés dans la feuille « Plus ».
const mobileMoreItems: Array<
  NavItem & { description: string }
> = [
  {
    name: "Marché",
    path: "/market",
    icon: TrendingUp,
    description: "Indices, ETF et recherche",
  },
  {
    name: "Stratégie",
    path: "/strategy",
    icon: Target,
    description: "Plan d'épargne mensuel",
  },
  {
    name: "Conseiller IA",
    path: "/ai-analysis",
    logoSrc: "/mage-chapeau-outline.svg",
    logoActiveSrc: "/mage-chapeau.svg",
    description: "Analyse et questions",
  },
];

const mobileMorePaths = mobileMoreItems.map((item) => item.path);

const Sidebar: React.FC = () => {
  const location = useLocation();
  const {
    currentUser,
    availableUsers,
    currentDisplayName,
    getDisplayName,
    deleteUser,
    lockUser,
    requestUserSwitch,
  } = useUser();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isMobileUserMenuOpen, setIsMobileUserMenuOpen] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const displayNameFor = (username: string) =>
    typeof getDisplayName === "function"
      ? getDisplayName(username)
      : username;
  const activeDisplayName = currentDisplayName || displayNameFor(currentUser);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const mobileSheetRef = useRef<HTMLDivElement>(null);
  const mobilePlusButtonRef = useRef<HTMLButtonElement>(null);
  const householdInvitations = useBudgetHouseholdInvitations();
  const mobileInvitationCount = isMobileViewport
    ? householdInvitations.invitations.length
    : 0;

  // Suit la largeur d'écran pour placer les invitations dans le menu Profil mobile.
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const update = () => setIsMobileViewport(mediaQuery.matches);
    update();
    mediaQuery.addEventListener?.("change", update);
    return () => mediaQuery.removeEventListener?.("change", update);
  }, []);

  // Fermer le menu bureau lors d'un clic extérieur ou de la touche Échap
  useEffect(() => {
    if (!isUserMenuOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setIsUserMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isUserMenuOpen]);

  // Fermer le menu utilisateur bureau avec Échap.
  useEffect(() => {
    if (!isUserMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsUserMenuOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isUserMenuOpen]);

  // Feuille mobile « Plus » : Échap, piège de focus, verrouillage du fond et fermeture au changement de page.
  useEffect(() => {
    if (!isMobileUserMenuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const sheet = mobileSheetRef.current;
    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const closeButton = sheet?.querySelector<HTMLElement>(
      'button[aria-label="Fermer le menu"]',
    );
    closeButton?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMobileUserMenuOpen(false);
        return;
      }
      if (event.key !== "Tab" || !sheet) return;
      const items = Array.from(
        sheet.querySelectorAll<HTMLElement>(focusableSelector),
      );
      if (items.length === 0) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const activeInside = sheet.contains(document.activeElement);
      if (event.shiftKey && (!activeInside || document.activeElement === firstItem)) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && (!activeInside || document.activeElement === lastItem)) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      mobilePlusButtonRef.current?.focus();
    };
  }, [isMobileUserMenuOpen]);

  useEffect(() => {
    setIsUserMenuOpen(false);
    setIsMobileUserMenuOpen(false);
  }, [location.pathname]);

  // Sous-page(s) dépliée(s) : « Budget › Stratégie » s'ouvre automatiquement sur sa route
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  React.useEffect(() => {
    const activeGroup = navItems.find((item) =>
      item.children?.some((child) => location.pathname === child.path),
    );
    if (activeGroup) {
      setOpenGroups((prev) =>
        prev[activeGroup.name] ? prev : { ...prev, [activeGroup.name]: true },
      );
    }
  }, [location.pathname]);

  const closeUserMenus = () => {
    setIsUserMenuOpen(false);
    setIsMobileUserMenuOpen(false);
  };

  const handleDeleteUser = async (userName: string) => {
    if (
      !window.confirm(
        `Êtes-vous sûr de vouloir supprimer l'utilisateur "${userName}" ? Toutes ses données seront supprimées.`,
      )
    ) {
      return;
    }
    const password = window.prompt(
      `Confirmez la suppression de "${userName}" avec votre mot de passe :`,
    );
    if (!password) return;
    const ok = await deleteUser(userName, password);
    if (!ok) {
      window.alert(
        "Suppression impossible : mot de passe incorrect ou erreur serveur.",
      );
    }
  };

  // Get initials for avatar
  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const userMenuList = (
    <div className="py-1">
      {availableUsers.map((user) => (
        <div
          key={user}
          className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-[rgba(255,255,255,0.04)] transition-colors duration-200"
        >
          <button
            onClick={() => {
              requestUserSwitch(user);
              closeUserMenus();
            }}
            className={`flex min-w-0 flex-1 items-center gap-2 text-left text-sm transition-colors duration-200 ${
              currentUser === user
                ? "text-[#c8a55e]"
                : "text-[#8a8a8a] hover:text-[#f5f5f5]"
            }`}
          >
            <div
              className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[10px] font-semibold"
              style={
                currentUser === user
                  ? {
                      background:
                        "linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)",
                      color: "#0a0a0a",
                    }
                  : { backgroundColor: "#2a2a2a", color: "#8a8a8a" }
              }
            >
              {getInitials(displayNameFor(user))}
            </div>
            <span className="min-w-0 flex-1 truncate">
              {displayNameFor(user)}
            </span>
            {currentUser !== user && (
              <span
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center text-[#666666]"
                title="Mot de passe requis pour accéder à ce compte"
              >
                <Lock className="h-3.5 w-3.5 text-[#8a8a8a]" />
              </span>
            )}
          </button>
          {currentUser === user && (
            <div className="ml-1 flex shrink-0 items-center gap-0.5">
              <Link
                to={`/settings/${user}`}
                onClick={closeUserMenus}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#555555] hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5] transition-colors duration-200"
                title={`Paramètres de mon profil (${user})`}
              >
                <Settings className="h-3.5 w-3.5" />
              </Link>
              {availableUsers.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDeleteUser(user)}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#555555] hover:bg-red-500/10 hover:text-[#ef4444] transition-colors duration-200"
                  title={`Supprimer mon profil (${user})`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      ))}

      {/* Option Verrouiller la session */}
      <div className="border-t border-[rgba(255,255,255,0.06)] pt-1">
        <button
          onClick={() => {
            lockUser(currentUser);
            closeUserMenus();
          }}
          className="flex items-center w-full px-3 py-2 text-sm text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)] transition-colors duration-200"
        >
          <Lock className="h-3.5 w-3.5 mr-2 text-[#c8a55e]" />
          Verrouiller la session
        </button>
      </div>
    </div>
  );

  const sidebarContent = (
    <>
      {/* Logo */}
      <div className="px-5 py-6 flex items-center gap-2.5">
        <MageLogo variant="medium" height={32} />
        <MageWordmark className="text-xl font-bold tracking-tight" />
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-2 space-y-1">
        {navItems.map((item) => {
          const isActive = location.pathname === item.path;
          const Icon = item.icon;
          const hasLogo = Boolean(item.logoSrc);
          const hasChildren = Boolean(item.children?.length);
          const isGroupOpen = hasChildren
            ? Boolean(openGroups[item.name])
            : false;
          return (
            <React.Fragment key={item.name}>
              <div className="flex items-center gap-0.5">
                <Link
                  to={item.path}
                  className={`sidebar-link flex-1 min-w-0 ${isActive ? "active" : ""}`}
                >
                  {hasLogo ? (
                    <img
                      src={isActive ? item.logoActiveSrc : item.logoSrc}
                      alt=""
                      aria-hidden="true"
                      draggable={false}
                      className="h-5 w-5 flex-shrink-0 select-none object-contain"
                    />
                  ) : Icon ? (
                    <Icon className="w-[18px] h-[18px] flex-shrink-0" />
                  ) : null}
                  <span>{item.name}</span>
                </Link>
                {hasChildren && (
                  <button
                    type="button"
                    onClick={() =>
                      setOpenGroups((prev) => ({
                        ...prev,
                        [item.name]: !isGroupOpen,
                      }))
                    }
                    className="p-1.5 rounded-md text-[#555555] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)] transition-all duration-200 flex-shrink-0"
                    title={
                      isGroupOpen
                        ? "Masquer la sous-page"
                        : "Afficher la sous-page"
                    }
                    aria-label={
                      isGroupOpen
                        ? `Masquer la sous-page ${item.children![0].name}`
                        : `Afficher la sous-page ${item.children![0].name}`
                    }
                    aria-expanded={isGroupOpen}
                  >
                    <ChevronDown
                      size={14}
                      className={`transition-transform duration-200 ${
                        isGroupOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
              </div>
              {hasChildren && isGroupOpen && (
                <div className="relative -mt-0.5 ml-[25px] space-y-0.5">
                  {item.children!.map((child, childIndex) => {
                    const isChildActive =
                      location.pathname === child.path;
                    const isLastChild =
                      childIndex === item.children!.length - 1;
                    return (
                      <div key={child.path} className="group relative">
                        {/* Connecteur d'arborescence : descente depuis l'icône du parent puis coude vers la sous-page */}
                        <span
                          aria-hidden="true"
                          className={`absolute left-0 top-0 w-[18px] border-l transition-colors duration-200 ${
                            isLastChild
                              ? "h-1/2 rounded-bl-md border-b"
                              : "bottom-0"
                          } ${
                            isChildActive
                              ? "border-[#c8a55e]"
                              : "border-[#8a8a8a] group-hover:border-[#f5f5f5]"
                          }`}
                        />
                        <Link
                          to={child.path}
                          className={`flex items-center py-2 pl-[21px] pr-4 rounded-lg text-sm font-medium transition-all duration-200 ${
                            isChildActive
                              ? "text-[#c8a55e]"
                              : "text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)]"
                          }`}
                        >
                          <span>{child.name}</span>
                        </Link>
                      </div>
                    );
                  })}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Notifications d'invitation au foyer Budget & Stratégie (sidebar bureau) */}
      {!isMobileViewport && (
        <BudgetHouseholdInvitations controller={householdInvitations} />
      )}

      {/* Bottom section: User selector */}
      <div className="mt-auto border-t border-[rgba(255,255,255,0.06)]">
        {/* User selector */}
        <div className="px-4 py-4">
          <div className="relative" ref={userMenuRef}>
            <button
              onClick={() => {
                setIsMobileUserMenuOpen(false);
                setIsUserMenuOpen(!isUserMenuOpen);
              }}
              className="flex items-center gap-3 w-full px-2 py-2.5 rounded-lg hover:bg-[rgba(255,255,255,0.04)] transition-all duration-200"
            >
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold"
                style={{ background: 'linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)', color: '#0a0a0a' }}
              >
                {getInitials(activeDisplayName || currentUser)}
              </div>
              <div className="flex-1 text-left min-w-0">
                <p className="text-sm font-medium text-[#f5f5f5] truncate">{activeDisplayName || currentUser}</p>
                {activeDisplayName && activeDisplayName !== currentUser && (
                  <p className="text-[11px] text-[#777777] truncate">{currentUser}</p>
                )}
              </div>
              <ChevronDown className={`w-4 h-4 text-[#8a8a8a] transition-transform duration-200 ${isUserMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {isUserMenuOpen && (
              <div
                data-testid="desktop-profile-menu"
                className="absolute bottom-full left-0 right-0 mb-2 max-h-[calc(100dvh-6rem)] max-w-full overflow-x-hidden overflow-y-auto rounded-xl shadow-2xl border border-[rgba(255,255,255,0.08)] bg-[#161616]"
              >
                {userMenuList}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* Sidebar (ordinateur) */}
      <aside className="sidebar">{sidebarContent}</aside>

      {/* Barre d'onglets (mobile) */}
      <div className="mobile-tabbar md:hidden fixed inset-x-0 bottom-0 z-40">
        <nav
          aria-label="Navigation mobile"
          className="mobile-tabbar-nav grid grid-cols-5 items-stretch"
        >
          {mobileTabItems.map((item) => {
            const isActive = location.pathname === item.path;
            const Icon = item.icon;
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={closeUserMenus}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-w-0 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium leading-none transition-colors ${
                  isActive
                    ? "text-[#c8a55e]"
                    : "text-[#8a8a8a] active:text-[#f5f5f5]"
                }`}
              >
                <span
                  className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                    isActive ? "bg-[rgba(200,165,94,0.16)]" : "bg-transparent"
                  }`}
                >
                  {Icon ? <Icon className="h-[21px] w-[21px]" /> : null}
                </span>
                <span className="max-w-full truncate">{item.name}</span>
              </Link>
            );
          })}
          <button
            type="button"
            ref={mobilePlusButtonRef}
            onClick={() => {
              setIsUserMenuOpen(false);
              setIsMobileUserMenuOpen((open) => !open);
            }}
            aria-label={`Plus${
              mobileInvitationCount > 0
                ? `, ${mobileInvitationCount} notification${
                    mobileInvitationCount > 1 ? "s" : ""
                  }`
                : ""
            }`}
            aria-expanded={isMobileUserMenuOpen}
            className={`flex min-w-0 flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium leading-none transition-colors ${
              isMobileUserMenuOpen ||
              mobileMorePaths.includes(location.pathname) ||
              location.pathname.startsWith("/settings/")
                ? "text-[#c8a55e]"
                : "text-[#8a8a8a] active:text-[#f5f5f5]"
            }`}
          >
            <span
              className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                isMobileUserMenuOpen ||
                mobileMorePaths.includes(location.pathname) ||
                location.pathname.startsWith("/settings/")
                  ? "bg-[rgba(200,165,94,0.16)]"
                  : "bg-transparent"
              }`}
            >
              <Menu className="h-[21px] w-[21px]" />
              {mobileInvitationCount > 0 && (
                <span
                  data-testid="mobile-profile-badge"
                  aria-hidden="true"
                  className="absolute right-2 top-0 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold leading-none text-white ring-2 ring-[#0e0e0e]"
                >
                  {mobileInvitationCount > 9 ? "9+" : mobileInvitationCount}
                </span>
              )}
            </span>
            <span className="max-w-full truncate">Plus</span>
          </button>
        </nav>
      </div>

      {/* Feuille « Plus » (mobile) : destinations secondaires et compte */}
      {isMobileUserMenuOpen && (
        <div
          className="mobile-sheet-backdrop fixed inset-0 z-50 flex items-end md:hidden"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsMobileUserMenuOpen(false);
            }
          }}
        >
          <div
            ref={mobileSheetRef}
            data-testid="mobile-profile-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Plus"
            className="mobile-sheet-panel flex w-full flex-col overflow-hidden border-t border-[rgba(255,255,255,0.1)] bg-[#141414] shadow-2xl"
          >
            <div
              aria-hidden="true"
              className="mx-auto mt-2 h-1 w-10 rounded-full bg-white/15"
            />
            <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-1">
              <div className="min-w-0">
                <p className="text-[11px] uppercase tracking-wider text-[#8a8a8a]">
                  Mon espace
                </p>
                <p className="truncate text-base font-semibold text-[#f5f5f5]">
                  {activeDisplayName || currentUser}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileUserMenuOpen(false)}
                aria-label="Fermer le menu"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8a8a8a] active:bg-white/10 active:text-[#f5f5f5]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mobile-sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
              {mobileInvitationCount > 0 && (
                <div className="mb-3 overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#161616]">
                  <BudgetHouseholdInvitations
                    controller={householdInvitations}
                    embedded
                  />
                </div>
              )}

              <div className="overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#161616]">
                {mobileMoreItems.map((item, index) => {
                  const Icon = item.icon;
                  const isActive = location.pathname === item.path;
                  return (
                    <Link
                      key={item.path}
                      to={item.path}
                      onClick={closeUserMenus}
                      aria-current={isActive ? "page" : undefined}
                      className={`flex min-h-[56px] items-center gap-3 px-4 py-2.5 transition-colors active:bg-white/5 ${
                        index > 0
                          ? "border-t border-[rgba(255,255,255,0.06)]"
                          : ""
                      }`}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[rgba(200,165,94,0.12)]">
                        {item.logoSrc ? (
                          <img
                            src={
                              isActive ? item.logoActiveSrc : item.logoSrc
                            }
                            alt=""
                            aria-hidden="true"
                            draggable={false}
                            className="h-5 w-5 select-none object-contain"
                          />
                        ) : Icon ? (
                          <Icon className="h-[18px] w-[18px] text-[#c8a55e]" />
                        ) : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block text-sm font-medium ${
                            isActive ? "text-[#c8a55e]" : "text-[#f5f5f5]"
                          }`}
                        >
                          {item.name}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-[#8a8a8a]">
                          {item.description}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#555555]" />
                    </Link>
                  );
                })}
              </div>

              <div className="mt-3 overflow-hidden rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#161616]">
                <p className="px-4 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wider text-[#8a8a8a]">
                  Comptes et profil
                </p>
                {userMenuList}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Sidebar;
