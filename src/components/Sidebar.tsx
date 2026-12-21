import React, { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  LayoutGrid,
  PiggyBank,
  ChevronDown,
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

// Le dock mobile affiche directement la sous-page Stratégie avec sa propre icône.
const dockNavItems: NavItem[] = navItems.flatMap((item) => {
  const child = item.children?.[0];
  if (!child) return [item];
  return [item, { name: child.name, path: child.path, icon: Target }];
});

const DockIndicator: React.FC<{ active: boolean }> = ({ active }) => (
  <span
    aria-hidden="true"
    className={`mobile-dock-indicator absolute bottom-1 left-1/2 h-0.5 w-4 -translate-x-1/2 rounded-full transition-colors ${
      active ? "bg-[#c8a55e]" : "bg-transparent"
    }`}
  />
);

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
  const mobileUserMenuRef = useRef<HTMLDivElement>(null);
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

  // Fermer les menus utilisateur lors d'un clic extérieur, changement d'URL ou touche Échap
  useEffect(() => {
    if (!isUserMenuOpen && !isMobileUserMenuOpen) return;

    const handleClickOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (userMenuRef.current && !userMenuRef.current.contains(target)) {
        setIsUserMenuOpen(false);
      }
      if (
        mobileUserMenuRef.current &&
        !mobileUserMenuRef.current.contains(target)
      ) {
        setIsMobileUserMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsUserMenuOpen(false);
        setIsMobileUserMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isUserMenuOpen, isMobileUserMenuOpen]);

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

      {/* Dock de navigation (mobile) */}
      <div
        ref={mobileUserMenuRef}
        className="mobile-dock md:hidden fixed inset-x-0 z-40"
      >
        {isMobileUserMenuOpen && (
          <div className="mb-2 flex justify-end px-3">
            <div
              data-testid="mobile-profile-menu"
              className={`${
                mobileInvitationCount > 0
                  ? "w-[min(21rem,calc(100vw-1.5rem))]"
                  : "w-fit"
              } max-h-[calc(100dvh-5.5rem)] max-w-full overflow-x-hidden overflow-y-auto rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#161616] shadow-2xl`}
            >
              {mobileInvitationCount > 0 && (
                <BudgetHouseholdInvitations
                  controller={householdInvitations}
                  embedded
                />
              )}
              {userMenuList}
            </div>
          </div>
        )}
        <nav
          aria-label="Navigation mobile"
          className="mobile-dock-nav mx-3 flex items-stretch"
        >
          {dockNavItems.map((item) => {
            const isActive = location.pathname === item.path;
            const Icon = item.icon;
            const hasLogo = Boolean(item.logoSrc);
            return (
              <Link
                key={item.name}
                to={item.path}
                onClick={closeUserMenus}
                aria-label={item.name}
                title={item.name}
                aria-current={isActive ? "page" : undefined}
                className={`relative flex h-12 flex-1 basis-0 min-w-0 items-center justify-center px-1 font-medium transition-colors ${
                  isActive
                    ? "text-[#c8a55e]"
                    : "text-[#8a8a8a] active:text-[#f5f5f5]"
                }`}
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
                  <Icon className="h-5 w-5 flex-shrink-0" />
                ) : null}
                <DockIndicator active={isActive} />
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setIsUserMenuOpen(false);
              setIsMobileUserMenuOpen((open) => !open);
            }}
            aria-label={`Profil de ${activeDisplayName || currentUser}${
              mobileInvitationCount > 0
                ? ` (${mobileInvitationCount} notification${
                    mobileInvitationCount > 1 ? "s" : ""
                  })`
                : ""
            }`}
            title="Profil"
            aria-expanded={isMobileUserMenuOpen}
            className={`relative flex h-12 flex-1 basis-0 min-w-0 items-center justify-center px-1 font-medium transition-colors ${
              isMobileUserMenuOpen
                ? "text-[#c8a55e]"
                : "text-[#8a8a8a] active:text-[#f5f5f5]"
            }`}
          >
            <span className="relative flex h-5 w-5 items-center justify-center">
              <span
                className="flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-semibold"
                style={{ background: 'linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)', color: '#0a0a0a' }}
              >
                {getInitials(activeDisplayName || currentUser)}
              </span>
              {mobileInvitationCount > 0 && (
                <span
                  data-testid="mobile-profile-badge"
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 flex h-[11px] min-w-[11px] items-center justify-center rounded-full bg-red-500 px-0.5 text-[8px] font-bold leading-none text-white ring-2 ring-[#0e0e0e]"
                >
                  {mobileInvitationCount > 9
                    ? "9+"
                    : mobileInvitationCount}
                </span>
              )}
            </span>
            <DockIndicator active={isMobileUserMenuOpen} />
          </button>
        </nav>
      </div>
    </>
  );
};

export default Sidebar;
