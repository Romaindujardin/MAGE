import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useUser } from "../contexts/UserContext";
import {
  Save,
  ArrowLeft,
  Eye,
  EyeOff,
  Copy,
  Check,
  Wallet,
  Loader2,
  Lock,
  AlertCircle,
  Trash2,
  Archive,
  Download,
} from "lucide-react";
import { ACCENT_COLORS, applyUserTheme, getAccentColorDef } from "../utils/theme";
import {
  getUserSettings,
  saveUserSettings,
  UserSettings,
} from "../utils/userSettings";
import {
  DEFAULT_DASHBOARD_VISIBILITY,
  normalizeDashboardVisibility,
  type DashboardSectionId,
} from "../utils/dashboardSections";
import DashboardPersonalizationSettings from "../components/DashboardPersonalizationSettings";
import { getBinanceAccountInfo } from "../utils/binanceService";
import { addWallet, getStoredWallets } from "../utils/storage";
import {
  changePassword,
  deleteSecret,
  getSecretsStatus,
  saveSecret,
  type SecretStatus,
} from "../services/mageApi";
import { scorePassword } from "../utils/passwordStrength";
import SecuritySettings from "../components/SecuritySettings";
import AdminAccountsSettings from "../components/AdminAccountsSettings";
import HouseholdSettings from "../components/HouseholdSettings";
import BudgetBackupsModal from "../components/BudgetBackupsModal";
import { getReadableTextColor } from "../utils/colorContrast";
import {
  getPwaInstallSnapshot,
  promptPwaInstall,
  subscribePwaInstall,
  type PwaInstallGuide,
  type PwaInstallSnapshot,
} from "../utils/pwaInstall";

const PWA_GUIDE_TEXT: Record<PwaInstallGuide, string> = {
  ios: "Sur iPhone ou iPad : ouvrez le menu Partager → Sur l'écran d'accueil.",
  android:
    "Sur Android (Chrome) : ouvrez le menu ⋮ puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».",
  edge: "Sur Edge (ordinateur) : menu ⋯ → Applications → « Installer ce site comme une application ».",
  chrome:
    "Sur Chrome (ordinateur) : menu ⋮ → « Installer MAGE » (ou l'icône d'installation dans la barre d'adresse).",
  safari: "Sur Safari (macOS) : menu Fichier → « Ajouter au Dock ».",
  firefox:
    "Firefox n'installe pas les applications web sur ordinateur : utilisez Chrome ou Edge, ou ajoutez MAGE en favori.",
  other:
    "Ouvrez le menu du navigateur puis choisissez « Installer l'application » ou « Ajouter à l'écran d'accueil ».",
};

type StringSettingKeys = {
  [K in keyof UserSettings]-?: UserSettings[K] extends string ? K : never;
}[keyof UserSettings];

const Settings: React.FC = () => {
  const { username } = useParams<{ username: string }>();
  const navigate = useNavigate();
  const { currentUser, lockUser, isUnlocked, isAdmin } = useUser();
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [settings, setSettings] = useState<UserSettings>({
    customApiEndpoint: "",
    accountSections: [
      { id: "bank", label: "Compte bancaire", kind: "bank" },
      { id: "pea", label: "PEA", kind: "investment" },
      { id: "pee", label: "PEE", kind: "investment" },
    ],
    csvColumnMappings: {},
    boursoAccountMappings: [],
    theme: "auto",
    currency: "EUR",
    language: "fr",
    accentColor: "blue",
    dashboardSections: { ...DEFAULT_DASHBOARD_VISIBILITY },
  });

  // Les secrets ne sont jamais préremplis : on ne reçoit que leur état.
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [secretStatuses, setSecretStatuses] = useState<
    Record<string, SecretStatus>
  >({});
  const [showSecret, setShowSecret] = useState<Record<string, boolean>>({});
  const [secretMessage, setSecretMessage] = useState<string | null>(null);

  // États pour gérer les boutons de copie
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // États pour la connexion Binance
  const [isConnectingBinance, setIsConnectingBinance] = useState(false);
  const [binanceConnectionStatus, setBinanceConnectionStatus] = useState<{
    type: "success" | "error" | "info" | null;
    message: string;
  }>({ type: null, message: "" });

  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState("");

  // État d'installation PWA (invitation différée, standalone, iOS).
  const [pwaInstall, setPwaInstall] = useState<PwaInstallSnapshot>(() =>
    getPwaInstallSnapshot(),
  );
  const [isInstallingPwa, setIsInstallingPwa] = useState(false);

  // États pour le changement de mot de passe
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const newPwStrength = scorePassword(newPassword);
  const newPwMatches = newPassword.length > 0 && newPassword === confirmNewPassword;
  const canSubmitPasswordChange =
    currentPassword.length > 0 &&
    newPassword.length >= 8 &&
    newPwMatches &&
    !isChangingPassword;

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !canSubmitPasswordChange) return;

    if (newPassword !== confirmNewPassword) {
      setPasswordFeedback({
        type: "error",
        text: "Les nouveaux mots de passe ne correspondent pas.",
      });
      return;
    }

    setIsChangingPassword(true);
    setPasswordFeedback(null);

    try {
      await changePassword(username, currentPassword, newPassword);
      setPasswordFeedback({
        type: "success",
        text: "Mot de passe modifié avec succès !",
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setTimeout(() => setPasswordFeedback(null), 4000);
    } catch (err: any) {
      setPasswordFeedback({
        type: "error",
        text:
          err.status === 401 || err.message?.toLowerCase().includes("incorrect")
            ? "Le mot de passe actuel est incorrect."
            : err.message || "Erreur lors du changement de mot de passe.",
      });
    } finally {
      setIsChangingPassword(false);
    }
  };

  const refreshSecretStatuses = async () => {
    try {
      const data = await getSecretsStatus();
      setSecretStatuses(data.secrets || {});
    } catch (error) {
      console.warn("Impossible de charger l'état des clés API:", error);
    }
  };

  useEffect(() => {
    if (username) {
      const userSettings = getUserSettings(username);
      setSettings({
        ...userSettings,
        dashboardSections: normalizeDashboardVisibility(
          userSettings.dashboardSections,
        ),
      });
      if (isUnlocked) void refreshSecretStatuses();
    }
  }, [username, isUnlocked]);

  useEffect(() => {
    // La capture de beforeinstallprompt est initialisée dans main.tsx au
    // démarrage de l'application ; ici on ne fait que lire l'état courant.
    const refresh = () => setPwaInstall(getPwaInstallSnapshot());
    refresh();
    return subscribePwaInstall(refresh);
  }, []);

  const handleInstallPwa = async () => {
    if (isInstallingPwa) return;
    setIsInstallingPwa(true);
    try {
      await promptPwaInstall();
    } finally {
      setPwaInstall(getPwaInstallSnapshot());
      setIsInstallingPwa(false);
    }
  };

  const persistSecretInputs = async () => {
    const entries = Object.entries(secretInputs).filter(
      ([, value]) => value.trim().length > 0,
    );
    for (const [key, value] of entries) {
      await saveSecret(key, value.trim());
    }
    if (entries.length > 0) {
      setSecretInputs({});
      await refreshSecretStatuses();
      setSecretMessage(
        `${entries.length} clé(s) enregistrée(s) dans le coffre chiffré.`,
      );
      setTimeout(() => setSecretMessage(null), 4000);
    }
    return entries.length;
  };

  const saveSettings = async () => {
    if (!username) return;

    setIsLoading(true);
    try {
      saveUserSettings(username, settings);
      if (settings.accentColor) {
        applyUserTheme(settings.accentColor);
      }
      await persistSecretInputs();
      setMessage("Paramètres sauvegardés avec succès !");
      setTimeout(() => setMessage(""), 3000);
    } catch (error: any) {
      setMessage(
        error?.message || "Erreur lors de la sauvegarde des paramètres",
      );
      setTimeout(() => setMessage(""), 4000);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInputChange = (field: StringSettingKeys, value: string) => {
    setSettings((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleDashboardSectionChange = (
    sectionId: DashboardSectionId,
    visible: boolean,
  ) => {
    setSettings((prev) => ({
      ...prev,
      dashboardSections: {
        ...normalizeDashboardVisibility(prev.dashboardSections),
        [sectionId]: visible,
      },
    }));
  };

  const showAllDashboardSections = () => {
    setSettings((prev) => ({
      ...prev,
      dashboardSections: { ...DEFAULT_DASHBOARD_VISIBILITY },
    }));
  };

  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(fieldName);
      setTimeout(() => setCopiedField(null), 2000);
    } catch (error) {
      console.error("Erreur lors de la copie:", error);
    }
  };

  const handleConnectBinance = async () => {
    const apiKey = secretInputs.binanceApiKey?.trim() || "";
    const secretKey = secretInputs.binanceSecretKey?.trim() || "";
    const hasStoredKeys =
      secretStatuses.binanceApiKey?.configured &&
      secretStatuses.binanceSecretKey?.configured;

    if ((!apiKey || !secretKey) && !hasStoredKeys) {
      setBinanceConnectionStatus({
        type: "error",
        message:
          "Saisissez la clé API et le secret Binance, ou enregistrez-les d'abord.",
      });
      return;
    }
    if ((apiKey && !secretKey) || (!apiKey && secretKey)) {
      setBinanceConnectionStatus({
        type: "error",
        message: "La clé API et le secret Binance doivent être fournis ensemble.",
      });
      return;
    }

    setIsConnectingBinance(true);
    setBinanceConnectionStatus({ type: null, message: "" });

    try {
      if (apiKey && secretKey) {
        await saveSecret("binanceApiKey", apiKey);
        await saveSecret("binanceSecretKey", secretKey);
        setSecretInputs((prev) => {
          const next = { ...prev };
          delete next.binanceApiKey;
          delete next.binanceSecretKey;
          return next;
        });
        await refreshSecretStatuses();
      }

      // Vérifier si un wallet Binance existe déjà
      const existingWallets = await getStoredWallets(username || currentUser);
      const existingBinanceWallet = existingWallets.find(
        (wallet) => wallet.walletType === "binance",
      );

      if (existingBinanceWallet) {
        setBinanceConnectionStatus({
          type: "error",
          message:
            "Un compte Binance est déjà connecté. Veuillez d'abord le supprimer depuis l'onglet Investissements.",
        });
        return;
      }

      // Tester la connexion et récupérer les assets (clés lues côté serveur)
      const assets = await getBinanceAccountInfo();

      // Calculer la valeur totale
      const totalValue = assets.reduce(
        (sum, asset) => sum + (asset.value || 0),
        0,
      );

      // Créer le wallet Binance
      const wallet = {
        id: `binance-${Date.now()}`,
        name: "Compte Binance",
        address: "Binance API",
        walletType: "binance" as const,
        blockchains: ["binance"],
        assets,
        nfts: [],
        totalValue,
        lastUpdated: new Date().toISOString(),
        addedAt: new Date().toISOString(),
      };

      // Ajouter le wallet
      await addWallet(wallet, username || currentUser);

      // Sauvegarder automatiquement les paramètres utilisateur
      if (username) {
        try {
          saveUserSettings(username, settings);
        } catch (error) {
          console.error(
            "❌ Erreur lors de la sauvegarde automatique des paramètres:",
            error,
          );
        }
      }

      setBinanceConnectionStatus({
        type: "success",
        message: `Compte Binance connecté avec succès ! ${
          assets.length
        } assets trouvés ($${totalValue.toLocaleString()}) - Paramètres sauvegardés`,
      });

      // Rediriger vers l'onglet Crypto du Patrimoine après 2 secondes
      setTimeout(() => {
        navigate("/patrimoine?tab=crypto");
      }, 2000);
    } catch (error: any) {
      setBinanceConnectionStatus({
        type: "error",
        message: error.message || "Erreur lors de la connexion à Binance",
      });
    } finally {
      setIsConnectingBinance(false);
    }
  };

  const renderSecretField = (
    label: string,
    secretKey: string,
    placeholder: string,
  ) => {
    const status = secretStatuses[secretKey];
    const value = secretInputs[secretKey] || "";
    const isVisible = Boolean(showSecret[secretKey]);

    return (
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="block text-sm font-medium text-[#8a8a8a]">
            {label}
          </label>
          <span
            className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${
              status?.configured
                ? "bg-green-950/50 text-green-400 border border-green-500/20"
                : "bg-[#1a1a1a] text-[#777] border border-white/5"
            }`}
          >
            {status?.configured ? "Configurée" : "Non configurée"}
          </span>
        </div>
        <div className="relative">
          <input
            type={isVisible ? "text" : "password"}
            value={value}
            onChange={(e) =>
              setSecretInputs((prev) => ({
                ...prev,
                [secretKey]: e.target.value,
              }))
            }
            placeholder={
              status?.configured
                ? "Clé configurée — laisser vide pour conserver"
                : placeholder
            }
            className="input-field pr-20"
            autoComplete="new-password"
          />
          <div className="absolute right-2 top-1/2 transform -translate-y-1/2 flex space-x-1">
            <button
              type="button"
              onClick={() =>
                setShowSecret((prev) => ({
                  ...prev,
                  [secretKey]: !prev[secretKey],
                }))
              }
              className="p-1 text-[#555555] hover:text-[#f5f5f5] transition-colors"
              title={isVisible ? "Masquer" : "Afficher"}
            >
              {isVisible ? (
                <EyeOff className="h-4 w-4" />
              ) : (
                <Eye className="h-4 w-4" />
              )}
            </button>
            {status?.configured && (
              <button
                type="button"
                onClick={async () => {
                  await deleteSecret(secretKey);
                  await refreshSecretStatuses();
                }}
                className="p-1 text-[#555555] hover:text-red-400 transition-colors"
                title="Supprimer la clé"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-[#555555] mt-1">
          Chiffrée côté serveur (AES-256-GCM), jamais renvoyée au navigateur.
        </p>
      </div>
    );
  };

  if (!username) {
    return <div>Utilisateur non trouvé</div>;
  }

  const dashboardVisibility = normalizeDashboardVisibility(
    settings.dashboardSections,
  );

  return (
    <div className="settings-page mx-auto max-w-4xl sm:p-6">
      {/* Header */}
      <div className="mb-5 flex flex-col gap-3 sm:mb-8 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 items-start gap-2.5 sm:items-center sm:gap-4">
          <button
            onClick={() => navigate(-1)}
            aria-label="Retour"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#8a8a8a] transition-colors hover:bg-white/5 hover:text-[#f5f5f5] sm:h-auto sm:w-auto sm:p-2"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-xl font-bold text-[#f5f5f5] sm:text-2xl">
              Paramètres de {username}
            </h1>
            <p className="mt-0.5 hidden text-sm text-[#8a8a8a] sm:block">
              Configurez vos clés API et préférences d'application
            </p>
          </div>
        </div>
        <button
          onClick={saveSettings}
          disabled={isLoading}
          className="flex min-h-[44px] w-full shrink-0 items-center justify-center gap-2 self-start whitespace-nowrap rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-medium text-[#0a0a0a] shadow-sm transition-colors duration-200 hover:bg-[#d4b06a] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:self-auto"
        >
          <Save className="h-4 w-4" />
          <span>{isLoading ? "Sauvegarde..." : "Sauvegarder"}</span>
        </button>
      </div>

      {/* Message de confirmation */}
      {message && (
        <div
          className={`mb-6 p-4 rounded-md ${
            message.includes("succès")
              ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200"
              : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200"
          }`}
        >
          {message}
        </div>
      )}
      {secretMessage && (
        <div className="mb-6 p-4 rounded-md bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200">
          {secretMessage}
        </div>
      )}

      {isAdmin && username === currentUser && <AdminAccountsSettings />}
      {username === currentUser && <HouseholdSettings />}
      {username === currentUser && (
        <div className="mb-8 flex flex-col gap-4 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#111111] p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-[#f5f5f5]">
              Sauvegardes du budget
            </h2>
            <p className="mt-1 text-xs text-[#8a8a8a]">
              Enregistrez l'état de votre budget et restaurez une version
              antérieure en cas de problème.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsBackupModalOpen(true)}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f]"
          >
            <Archive className="h-4 w-4" />
            Gérer les sauvegardes
          </button>
        </div>
      )}

      {username === currentUser && (
        <DashboardPersonalizationSettings
          visibility={dashboardVisibility}
          onChange={handleDashboardSectionChange}
          onShowAll={showAllDashboardSections}
        />
      )}

      <div className="columns-1 gap-6 lg:columns-2">
          {/* Section Installation PWA */}
          {username === currentUser && (
            <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
              <h2 className="text-lg font-semibold text-[#f5f5f5] mb-4">
                Installer l'application
              </h2>

              {pwaInstall.installed ? (
                <div className="flex items-center gap-2 text-sm font-medium text-green-400">
                  <Check className="h-4 w-4 shrink-0" />
                  <span>Application installée</span>
                </div>
              ) : pwaInstall.insecureContext ? (
                <div
                  role="alert"
                  className="space-y-2 rounded-md border border-amber-500/30 bg-amber-950/30 p-3 text-xs text-amber-200"
                >
                  <p className="font-medium text-amber-100">
                    Installation impossible sans HTTPS approuvé
                  </p>
                  <p>
                    L'installation d'une application web exige un contexte
                    sécurisé : une adresse HTTPS avec un certificat reconnu par
                    cet appareil.
                  </p>
                  <p>
                    Serveur privé avec la CA interne de MAGE : installez et
                    approuvez <code>mage-root-ca.crt</code> sur cet appareil
                    (procédure dans <code>docs/deployment.md</code>), puis
                    rouvrez MAGE à l'adresse HTTPS. En HTTP, l'installation
                    reste indisponible.
                  </p>
                </div>
              ) : pwaInstall.canPrompt ? (
                <>
                  <p className="text-xs text-[#8a8a8a] mb-4">
                    Installez MAGE sur cet appareil pour l'ouvrir comme une
                    application.
                  </p>
                  <button
                    type="button"
                    onClick={handleInstallPwa}
                    disabled={isInstallingPwa}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Download className="h-4 w-4" />
                    Installer l'application
                  </button>
                </>
              ) : pwaInstall.iosManual ? (
                <p className="text-xs text-[#8a8a8a]">
                  {PWA_GUIDE_TEXT.ios}
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-xs text-[#8a8a8a]">
                    {pwaInstall.dismissed
                      ? "Installation annulée. Vous pouvez la relancer depuis le menu du navigateur."
                      : "Ce navigateur ne propose pas l'installation directe automatiquement."}
                  </p>
                  <p className="text-xs text-[#8a8a8a]">
                    {PWA_GUIDE_TEXT[pwaInstall.guide]}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Section Couleur du profil */}
          <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-[#f5f5f5]">
                Couleur du profil
              </h2>
              <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-[#1a1a1a] text-[#8a8a8a]">
                {getAccentColorDef(settings.accentColor).name}
              </span>
            </div>

            <p className="text-xs text-[#555555] mb-4">
              Choisissez la couleur principale d'accentuation pour {username} :
            </p>

            <div className="flex flex-wrap items-center gap-3">
              {ACCENT_COLORS.map((color) => {
                const isSelected = (settings.accentColor || "blue") === color.id;
                return (
                  <button
                    key={color.id}
                    type="button"
                    onClick={() => {
                      setSettings((prev) => ({ ...prev, accentColor: color.id }));
                      applyUserTheme(color.id);
                      if (username) {
                        saveUserSettings(username, {
                          ...settings,
                          accentColor: color.id,
                        });
                      }
                    }}
                    title={color.name}
                    className={`w-9 h-9 rounded-full transition-all flex items-center justify-center ${
                      isSelected
                        ? "ring-2 ring-offset-2 ring-[#c8a55e] dark:ring-offset-[#111111] scale-110"
                        : "hover:scale-105 opacity-80 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: color.hex }}
                  >
                    {isSelected && (
                      <Check
                        size={16}
                        className="stroke-[3] drop-shadow-sm"
                        style={{ color: getReadableTextColor(color.hex) }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Section Compte CEX */}
          <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
            <h2 className="text-lg font-semibold text-[#f5f5f5] mb-4">
              Compte Binance (CEX)
            </h2>

            <div className="space-y-4">
              {/* Binance API Key */}
              {renderSecretField(
                "Clé API Binance",
                "binanceApiKey",
                "Votre clé API Binance",
              )}

              {/* Binance Secret Key */}
              {renderSecretField(
                "Clé secrète Binance",
                "binanceSecretKey",
                "Votre clé secrète Binance",
              )}

              {/* Bouton de connexion Binance */}
              <div className="pt-2">
                <button
                  onClick={handleConnectBinance}
                  disabled={isConnectingBinance}
                  className="w-full flex items-center justify-center space-x-2 px-4 py-2 bg-[#c8a55e] hover:bg-[#d4b06a] disabled:bg-gray-400 text-[#0a0a0a] rounded-md transition-colors duration-200 disabled:cursor-not-allowed"
                >
                  {isConnectingBinance ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Connexion en cours...</span>
                    </>
                  ) : (
                    <>
                      <Wallet className="h-4 w-4" />
                      <span>Connecter le compte Binance</span>
                    </>
                  )}
                </button>
              </div>

              {/* Status de connexion Binance */}
              {binanceConnectionStatus.type && (
                <div
                  className={`p-3 rounded-md text-sm ${
                    binanceConnectionStatus.type === "success"
                      ? "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200"
                      : binanceConnectionStatus.type === "error"
                        ? "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200"
                        : "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200"
                  }`}
                >
                  {binanceConnectionStatus.message}
                </div>
              )}
            </div>
          </div>

          {/* Section Sécurité & Mot de passe */}
          <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-[#f5f5f5]">
                Sécurité & Mot de passe
              </h2>
              <span className="text-xs px-2.5 py-1 rounded-full font-medium bg-[#1a1a1a] text-[#c8a55e] border border-[rgba(200,165,94,0.2)]">
                Chiffré scrypt
              </span>
            </div>

            <p className="text-xs text-[#8a8a8a] mb-4">
              Modifiez le mot de passe d'accès pour la session de {username}.
            </p>

            {passwordFeedback && (
              <div
                className={`mb-4 p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
                  passwordFeedback.type === "success"
                    ? "bg-green-950/40 text-green-300 border border-green-500/30"
                    : "bg-red-950/40 text-red-300 border border-red-500/30"
                }`}
              >
                {passwordFeedback.type === "success" ? (
                  <Check className="h-4 w-4 flex-shrink-0 text-green-400" />
                ) : (
                  <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-400" />
                )}
                <span>{passwordFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-4">
              {/* Mot de passe actuel */}
              <div>
                <label className="block text-xs font-medium text-[#8a8a8a] mb-1.5">
                  Mot de passe actuel
                </label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="input-field pr-10 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#555555] hover:text-[#f5f5f5] transition-colors"
                    tabIndex={-1}
                  >
                    {showCurrentPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {/* Nouveau mot de passe */}
              <div>
                <label className="block text-xs font-medium text-[#8a8a8a] mb-1.5">
                  Nouveau mot de passe
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="input-field pr-10 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#555555] hover:text-[#f5f5f5] transition-colors"
                    tabIndex={-1}
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>

                {newPassword.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-[#8a8a8a]">Force :</span>
                      <span style={{ color: newPwStrength.color }} className="font-medium">
                        {newPwStrength.label}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-[#252525] rounded-full overflow-hidden">
                      <div
                        className="h-full transition-all duration-300 rounded-full"
                        style={{
                          width: `${newPwStrength.percent}%`,
                          backgroundColor: newPwStrength.color,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Confirmer le nouveau mot de passe */}
              <div>
                <label className="block text-xs font-medium text-[#8a8a8a] mb-1.5">
                  Confirmer le nouveau mot de passe
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? "text" : "password"}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="input-field pr-10 text-sm"
                  />
                  {newPwMatches && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-green-400">
                      <Check className="h-4 w-4" />
                    </div>
                  )}
                </div>
                {confirmNewPassword.length > 0 && !newPwMatches && (
                  <p className="text-xs text-red-400 mt-1">
                    Les mots de passe ne correspondent pas.
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => lockUser(username)}
                  className="px-3 py-2 text-xs font-medium text-[#8a8a8a] hover:text-[#f5f5f5] bg-[#1a1a1a] hover:bg-[#252525] rounded-md transition-colors flex items-center gap-1.5"
                  title="Verrouiller la session maintenant"
                >
                  <Lock className="h-3.5 w-3.5 text-[#c8a55e]" />
                  <span>Verrouiller</span>
                </button>

                <button
                  type="submit"
                  disabled={!canSubmitPasswordChange}
                  className="px-4 py-2 text-xs font-medium bg-[#c8a55e] text-[#0a0a0a] rounded-md hover:bg-[#d4b06a] transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                >
                  {isChangingPassword ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Modification...</span>
                    </>
                  ) : (
                    <span>Changer le mot de passe</span>
                  )}
                </button>
              </div>
            </form>
          </div>

          <SecuritySettings />

          {/* Section IA et API Personnalisée */}
          <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
            <h2 className="text-lg font-semibold text-[#f5f5f5] mb-4">
              IA & Conseiller Financier
            </h2>

            <div className="space-y-4">
              {/* Gemini API Key */}
              {renderSecretField(
                "Clé API Google Gemini",
                "geminiApiKey",
                "Votre clé API Gemini (pour l'assistant IA)",
              )}

              {/* Custom API Endpoint */}
              <div>
                <label className="block text-sm font-medium text-[#8a8a8a] mb-2">
                  Endpoint API personnalisé (optionnel)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={settings.customApiEndpoint}
                    onChange={(e) =>
                      handleInputChange("customApiEndpoint", e.target.value)
                    }
                    placeholder="https://api.example.com"
                    className="input-field pr-12"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        settings.customApiEndpoint,
                        "customApiEndpoint",
                      )
                    }
                    className="absolute right-2 top-1/2 transform -translate-y-1/2 p-1 text-[#555555] hover:text-[#f5f5f5] transition-colors"
                    title="Copier"
                  >
                    {copiedField === "customApiEndpoint" ? (
                      <Check className="h-4 w-4 text-green-500" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Clés API Web3 & Marchés */}
          <div className="mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)]">
            <h2 className="text-lg font-semibold text-[#f5f5f5] mb-4">
              Données Marchés & Web3
            </h2>

            <div className="space-y-4">
              {/* Etherscan API Key */}
              {renderSecretField(
                "Clé API Etherscan",
                "etherscanApiKey",
                "Votre clé API Etherscan (optionnel)",
              )}

              {/* CoinGecko API Key */}
              {renderSecretField(
                "Clé API CoinGecko",
                "coinGeckoApiKey",
                "Votre clé API CoinGecko Pro (optionnel)",
              )}

              {/* OpenSea API Key */}
              {renderSecretField(
                "Clé API OpenSea",
                "openSeaApiKey",
                "Votre clé API OpenSea (pour les NFTs)",
              )}
            </div>
          </div>
      </div>

      <BudgetBackupsModal
        open={isBackupModalOpen}
        onClose={() => setIsBackupModalOpen(false)}
      />
    </div>
  );
};

export default Settings;
