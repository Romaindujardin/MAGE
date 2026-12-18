import React, {
  createContext,
  useContext,
  useState,
  ReactNode,
  useEffect,
  useCallback,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { deleteUserData } from "../utils/storage";
import { applyUserTheme, getUserAccentColor } from "../utils/theme";
import { syncTricountWithDatabase } from "../utils/tricountStorage";
import { syncSavingsWithDatabase } from "../utils/savingsStorage";
import { syncBudgetHousehold } from "../utils/budgetHousehold";
import {
  getAuthAccounts,
  getSession,
  getSetupStatus,
  logoutSession,
  setupAdmin,
  type AccountSummary,
} from "../services/mageApi";

export type AccountRole = "admin" | "member" | "";

export interface SetupAdminPayload {
  displayName: string;
  username: string;
  password: string;
  setupCode?: string;
}

export interface UserContextType {
  currentUser: string;
  setCurrentUser: (user: string) => void;
  availableUsers: string[];
  availableAccounts: AccountSummary[];
  currentDisplayName: string;
  currentRole: AccountRole;
  isAdmin: boolean;
  getDisplayName: (username: string) => string;
  deleteUser: (userName: string, password: string) => Promise<boolean>;

  // Première initialisation : création du compte administrateur.
  setupRequired: boolean;
  setupCodeRequired: boolean;
  completeSetup: (payload: SetupAdminPayload) => Promise<void>;

  // Sécurité et verrouillage de session
  isLocked: boolean;
  isUnlocked: boolean;
  authTargetUser: string;
  authMode: "unlock" | null;
  isCheckingAuth: boolean;
  unlockUser: (user: string) => void;
  lockUser: (user?: string) => void;
  lockAll: () => void;
  requestUserSwitch: (targetUser: string) => Promise<void>;
  openAuthModal: (user: string, mode?: "unlock") => void;
  cancelAuthModal: () => void;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};

interface UserProviderProps {
  children: ReactNode;
}

const LEGACY_USERS_KEY = "mage_users";
const CURRENT_USER_KEY = "mage_current_user";

const isSessionUnlocked = (username: string): boolean => {
  try {
    return sessionStorage.getItem("mage_auth_unlocked_user") === username;
  } catch {
    return false;
  }
};

const markSessionUnlocked = (username: string) => {
  try {
    sessionStorage.setItem("mage_auth_unlocked_user", username);
    // Nettoyer les clés héritées pour éviter toute fuite ou confusion d'état
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (
        key &&
        key.startsWith("mage_auth_unlocked_") &&
        key !== "mage_auth_unlocked_user"
      ) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {}
};

const clearSessionUnlocked = (username?: string) => {
  try {
    const active = sessionStorage.getItem("mage_auth_unlocked_user");
    if (!username || active === username) {
      sessionStorage.removeItem("mage_auth_unlocked_user");
    }
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (
        key &&
        (key.startsWith("mage_auth_unlocked_") ||
          key === "mage_auth_unlocked_user")
      ) {
        sessionStorage.removeItem(key);
      }
    }
  } catch {}
};

const readStoredUser = (): string => {
  try {
    return localStorage.getItem(CURRENT_USER_KEY) || "";
  } catch {
    return "";
  }
};

export const UserProvider: React.FC<UserProviderProps> = ({ children }) => {
  const location = useLocation();
  const navigate = useNavigate();

  // La liste des comptes vient exclusivement du serveur : plus de liste
  // locale `mage_users`, plus de limite à 2 profils, plus de noms par défaut.
  const [availableAccounts, setAvailableAccounts] = useState<AccountSummary[]>([]);
  const [currentUser, setCurrentUser] = useState<string>(readStoredUser);
  const [setupRequired, setSetupRequired] = useState<boolean>(false);
  const [setupCodeRequired, setSetupCodeRequired] = useState<boolean>(true);

  // États de sécurité & authentification
  const [isLocked, setIsLocked] = useState<boolean>(true);
  const [authTargetUser, setAuthTargetUser] = useState<string>(readStoredUser);
  const [authMode, setAuthMode] = useState<"unlock" | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState<boolean>(true);

  const availableUsers = availableAccounts.map((account) => account.username);

  const getDisplayName = useCallback(
    (username: string) => {
      if (!username) return "";
      const found = availableAccounts.find(
        (account) => account.username === username,
      );
      return found?.displayName || username;
    },
    [availableAccounts],
  );

  const currentDisplayName = currentUser ? getDisplayName(currentUser) : "";
  const currentRole: AccountRole =
    (availableAccounts.find((account) => account.username === currentUser)
      ?.role as AccountRole | undefined) || "";
  const isAdmin = currentRole === "admin";

  const loadAccounts = useCallback(async (): Promise<AccountSummary[]> => {
    const accounts = await getAuthAccounts();
    const clean = (Array.isArray(accounts) ? accounts : []).filter(
      (account) =>
        account &&
        typeof account.username === "string" &&
        account.username.length > 0,
    );
    setAvailableAccounts(clean);
    try {
      localStorage.setItem(
        "mage_account_usernames",
        JSON.stringify(clean.map((account) => account.username)),
      );
    } catch {}
    return clean;
  }, []);

  const bootstrap = useCallback(async () => {
    setIsCheckingAuth(true);
    try {
      const status = await getSetupStatus();
      if (status.needsSetup) {
        setSetupRequired(true);
        setSetupCodeRequired(status.setupCodeRequired !== false);
        setAvailableAccounts([]);
        setCurrentUser("");
        setAuthTargetUser("");
        setAuthMode(null);
        setIsLocked(true);
        return;
      }
      setSetupRequired(false);
      const accounts = await loadAccounts();

      let session: { authenticated: boolean; username: string | null } | null =
        null;
      try {
        session = await getSession();
      } catch (error) {
        console.warn("Impossible de vérifier l'état d'authentification:", error);
      }

      if (session?.authenticated && session.username) {
        markSessionUnlocked(session.username);
        setCurrentUser(session.username);
        setAuthTargetUser(session.username);
        setIsLocked(false);
        setAuthMode(null);
        return;
      }

      // Nettoyer l'ancienne liste locale de profils.
      try {
        localStorage.removeItem(LEGACY_USERS_KEY);
      } catch {}

      clearSessionUnlocked();
      const stored = readStoredUser();
      const target = accounts.some((account) => account.username === stored)
        ? stored
        : accounts[0]?.username || "";
      setCurrentUser(target);
      setAuthTargetUser(target);
      setIsLocked(true);
      setAuthMode(target ? "unlock" : null);
    } catch (err) {
      console.warn("Impossible de vérifier l'état d'authentification:", err);
      clearSessionUnlocked();
      const stored = readStoredUser();
      setCurrentUser(stored);
      setAuthTargetUser(stored);
      setIsLocked(true);
      setAuthMode("unlock");
    } finally {
      setIsCheckingAuth(false);
    }
  }, [loadAccounts]);

  // Vérifier l'initialisation et l'authentification au démarrage de l'app.
  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Synchroniser les données du profil actif une fois la session déverrouillée.
  // Chaque profil a ses propres clés locales et son propre espace serveur.
  useEffect(() => {
    if (isLocked || isCheckingAuth || setupRequired || !currentUser) return;
    let cancelled = false;
    void (async () => {
      // Le foyer Budget/Stratégie doit être connu avant de choisir l'espace
      // de stockage local (solo ou household_<id>).
      await syncBudgetHousehold(currentUser).catch((error) =>
        console.warn("Synchronisation foyer Budget impossible:", error),
      );
      if (cancelled) return;
      await Promise.all([
        syncTricountWithDatabase(currentUser).catch((error) =>
          console.warn("Synchronisation Tricount impossible:", error),
        ),
        syncSavingsWithDatabase(currentUser).catch((error) =>
          console.warn("Synchronisation épargne impossible:", error),
        ),
      ]);
    })();
    return () => {
      cancelled = true;
    };
  }, [isLocked, isCheckingAuth, setupRequired, currentUser]);

  // Sauvegarder l'utilisateur actuel dans le localStorage quand il change.
  useEffect(() => {
    if (!currentUser) return;
    try {
      localStorage.setItem(CURRENT_USER_KEY, currentUser);
    } catch {}
  }, [currentUser]);

  // Appliquer dynamiquement la couleur d'accent de l'utilisateur actif
  useEffect(() => {
    if (!currentUser) return;
    const applyTheme = () => {
      const color = getUserAccentColor(currentUser);
      applyUserTheme(color);
    };

    applyTheme();

    const handleSettingsUpdated = (e: Event) => {
      const customEvent = e as CustomEvent;
      if (!customEvent.detail || customEvent.detail.username === currentUser) {
        applyTheme();
      }
    };

    window.addEventListener("userSettingsUpdated", handleSettingsUpdated);
    return () => {
      window.removeEventListener("userSettingsUpdated", handleSettingsUpdated);
    };
  }, [currentUser]);

  // Rediriger automatiquement si on est sur une page Settings d'un autre utilisateur
  useEffect(() => {
    if (!currentUser) return;
    const settingsMatch = location.pathname.match(/^\/settings\/(.+)$/);
    if (settingsMatch) {
      const settingsUser = settingsMatch[1];
      if (settingsUser !== currentUser) {
        navigate(`/settings/${currentUser}`, { replace: true });
      }
    }
  }, [currentUser, location.pathname, navigate]);

  const completeSetup = async (payload: SetupAdminPayload) => {
    const result = await setupAdmin({
      displayName: payload.displayName,
      username: payload.username,
      password: payload.password,
      setupCode: payload.setupCode,
    });
    const username = result.username;
    clearSessionUnlocked();
    markSessionUnlocked(username);
    setSetupRequired(false);
    setCurrentUser(username);
    setAuthTargetUser(username);
    setAuthMode(null);
    setIsLocked(false);
    try {
      localStorage.removeItem(LEGACY_USERS_KEY);
      localStorage.setItem(CURRENT_USER_KEY, username);
    } catch {}
    try {
      await loadAccounts();
    } catch (error) {
      console.warn("Chargement des comptes impossible:", error);
    }
  };

  const unlockUser = (user: string) => {
    markSessionUnlocked(user);
    setCurrentUser(user);
    setAuthTargetUser(user);
    setIsLocked(false);
    setAuthMode(null);
    void loadAccounts().catch(() => {});
  };

  const lockUser = (user?: string) => {
    const target = user || currentUser;
    clearSessionUnlocked(target);
    void logoutSession().catch(() => {});
    setIsLocked(true);
    setAuthTargetUser(target);
    setAuthMode("unlock");
  };

  const lockAll = () => {
    clearSessionUnlocked();
    void logoutSession().catch(() => {});
    setIsLocked(true);
    setAuthTargetUser(currentUser);
    setAuthMode("unlock");
  };

  const requestUserSwitch = async (targetUser: string) => {
    if (targetUser === currentUser) {
      if (authTargetUser !== currentUser) {
        setAuthTargetUser(currentUser);
        setAuthMode(isSessionUnlocked(currentUser) ? null : "unlock");
        return;
      }
      if (isLocked) {
        try {
          const session = await getSession();
          if (session.authenticated && session.username === currentUser) {
            markSessionUnlocked(currentUser);
            setIsLocked(false);
            setAuthMode(null);
            return;
          }
        } catch (error) {
          console.warn(
            "Erreur lors de la vérification de l'état d'authentification:",
            error,
          );
        }
        setAuthMode("unlock");
      }
      return;
    }

    // Basculer vers un autre compte exige toujours son mot de passe.
    setAuthTargetUser(targetUser);
    setAuthMode("unlock");
  };

  const openAuthModal = (user: string, _mode?: "unlock") => {
    setAuthTargetUser(user);
    setAuthMode("unlock");
  };

  const cancelAuthModal = () => {
    if (authTargetUser !== currentUser) {
      setAuthTargetUser(currentUser);
      setAuthMode(isSessionUnlocked(currentUser) ? null : "unlock");
    }
  };

  const deleteUser = async (
    userName: string,
    password: string,
  ): Promise<boolean> => {
    if (availableUsers.length <= 1) return false;
    if (userName !== currentUser) {
      console.warn(
        "Suppression refusée : authentifiez-vous sur le profil à supprimer.",
      );
      return false;
    }
    if (typeof password !== "string" || password.length === 0) {
      console.warn("Suppression refusée : mot de passe requis.");
      return false;
    }
    // Supprimer toutes les données de l'utilisateur (serveur + local)
    try {
      await deleteUserData(userName, password);
    } catch (error) {
      console.error("Suppression du profil impossible:", error);
      return false;
    }
    clearSessionUnlocked(userName);

    let remainingAccounts: AccountSummary[];
    try {
      remainingAccounts = await loadAccounts();
    } catch {
      remainingAccounts = availableAccounts.filter(
        (account) => account.username !== userName,
      );
      setAvailableAccounts(remainingAccounts);
    }

    if (currentUser === userName) {
      const nextUser = remainingAccounts[0]?.username || "";
      setCurrentUser(nextUser);
      setAuthTargetUser(nextUser);
      setIsLocked(true);
      setAuthMode(nextUser ? "unlock" : null);
    }
    return true;
  };

  return (
    <UserContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        availableUsers,
        availableAccounts,
        currentDisplayName,
        currentRole,
        isAdmin,
        getDisplayName,
        deleteUser,
        setupRequired,
        setupCodeRequired,
        completeSetup,
        isLocked,
        isUnlocked: !isLocked && !setupRequired,
        authTargetUser,
        authMode,
        isCheckingAuth,
        unlockUser,
        lockUser,
        lockAll,
        requestUserSwitch,
        openAuthModal,
        cancelAuthModal,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};
