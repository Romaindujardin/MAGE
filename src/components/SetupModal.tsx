import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Shield,
} from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { scorePassword } from "../utils/passwordStrength";
import { MageLogo, MageWordmark } from "./MageBrand";

const USERNAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DISPLAY_NAME_MAX_LENGTH = 80;

/**
 * Modale de première initialisation : crée le compte administrateur unique.
 *
 * La modale est conçue par sections pour accueillir plus tard d'autres
 * réglages de l'instance (section « Compte administrateur » aujourd'hui).
 */
export const SetupModal: React.FC = () => {
  const { setupRequired, setupCodeRequired, completeSetup } = useUser();

  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!setupRequired) {
      setError(null);
      setPassword("");
      setConfirmPassword("");
      setSetupCode("");
    }
  }, [setupRequired]);

  if (!setupRequired) return null;

  const cleanUsername = username.trim();
  const cleanDisplayName = displayName.trim();
  const usernameValid = USERNAME_RE.test(cleanUsername);
  const displayNameValid =
    cleanDisplayName.length > 0 &&
    cleanDisplayName.length <= DISPLAY_NAME_MAX_LENGTH;
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const codeReady = !setupCodeRequired || setupCode.trim().length > 0;
  const strength = scorePassword(password);
  const canSubmit =
    displayNameValid &&
    usernameValid &&
    password.length >= 8 &&
    passwordsMatch &&
    codeReady &&
    !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setIsSubmitting(true);
    try {
      await completeSetup({
        displayName: cleanDisplayName,
        username: cleanUsername,
        password,
        setupCode: setupCodeRequired ? setupCode.trim() : undefined,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Impossible de créer le compte administrateur.";
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] overflow-y-auto bg-[#0a0a0a] md:bg-black/85 md:backdrop-blur-md md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="setup-title"
    >
      <div className="flex min-h-full items-start justify-center md:items-center">
        <div className="setup-panel w-full max-w-lg border-0 border-[rgba(255,255,255,0.08)] bg-[#121212] p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-[calc(1rem+env(safe-area-inset-top,0px))] shadow-2xl md:my-4 md:min-h-0 md:rounded-2xl md:border md:p-8">
        <div className="text-center mb-5 md:mb-6">
          <div className="flex flex-col items-center gap-1.5 mb-2.5 md:gap-2 md:mb-3">
            <MageLogo variant="hero" height={64} />
            <MageWordmark className="text-lg md:text-xl font-bold tracking-tight" />
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#c8a55e]/10 border border-[#c8a55e]/20 text-[#c8a55e] text-xs font-medium mb-2.5 md:mb-3">
            <Shield className="w-3.5 h-3.5" />
            Première utilisation
          </div>
          <h2
            id="setup-title"
            className="text-lg md:text-xl font-bold text-[#f5f5f5]"
          >
            Configurer l'instance
          </h2>
          <p className="text-sm text-[#8a8a8a] mt-1">
            Créez le compte administrateur de MAGE. Vous pourrez ensuite gérer
            les autres comptes.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 p-3 rounded-xl bg-red-950/40 border border-red-500/30 flex items-center gap-2.5 text-red-300 text-sm"
          >
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-400" />
            <p className="flex-1">{error}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <section aria-labelledby="setup-admin-heading" className="space-y-4">
            <h3
              id="setup-admin-heading"
              className="text-xs font-semibold uppercase tracking-wider text-[#c8a55e]"
            >
              Compte administrateur
            </h3>

            <div>
              <label
                htmlFor="setup-display-name"
                className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5"
              >
                Nom affiché
              </label>
              <input
                id="setup-display-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Ex. Camille Martin"
                autoComplete="name"
                maxLength={DISPLAY_NAME_MAX_LENGTH}
                required
                className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200"
              />
              <p className="text-xs text-[#777777] mt-1.5">
                Le nom affiché dans l'application. L'identifiant de connexion
                reste séparé.
              </p>
            </div>

            <div>
              <label
                htmlFor="setup-username"
                className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5"
              >
                Identifiant de connexion
              </label>
              <input
                id="setup-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="camille"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={64}
                required
                className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200"
              />
              {username.length > 0 && !usernameValid && (
                <p className="text-xs text-red-400 mt-1">
                  Lettres, chiffres, tiret et souligné uniquement (64
                  caractères max).
                </p>
              )}
            </div>

            {setupCodeRequired && (
              <div>
                <label
                  htmlFor="setup-code"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5"
                >
                  Code d'installation
                </label>
                <input
                  id="setup-code"
                  type="password"
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  placeholder="Affiché dans les journaux du serveur"
                  autoComplete="one-time-code"
                  required
                  className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200"
                />
                <p className="text-xs text-[#777777] mt-1.5">
                  Affiché au démarrage dans les journaux du serveur, ou défini
                  par AUTH_SETUP_TOKEN.
                </p>
              </div>
            )}

            <div>
              <label
                htmlFor="setup-password"
                className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5"
              >
                Mot de passe
              </label>
              <div className="relative">
                <input
                  id="setup-password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  required
                  className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={
                    showPassword
                      ? "Masquer le mot de passe"
                      : "Afficher le mot de passe"
                  }
                  className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-[#8a8a8a] transition-colors hover:text-[#f5f5f5]"
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
              {password.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-[#8a8a8a]">
                      Force du mot de passe :
                    </span>
                    <span
                      style={{ color: strength.color }}
                      className="font-medium"
                    >
                      {strength.label}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-[#252525] rounded-full overflow-hidden">
                    <div
                      className="h-full transition-all duration-300 rounded-full"
                      style={{
                        width: `${strength.percent}%`,
                        backgroundColor: strength.color,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="setup-confirm-password"
                className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5"
              >
                Confirmer le mot de passe
              </label>
              <div className="relative">
                <input
                  id="setup-confirm-password"
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                  required
                  className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 pr-11"
                />
                {passwordsMatch && (
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 text-green-400 p-1">
                    <Check className="w-4 h-4" />
                  </div>
                )}
              </div>
              {confirmPassword.length > 0 && !passwordsMatch && (
                <p className="text-xs text-red-400 mt-1">
                  Les mots de passe ne correspondent pas.
                </p>
              )}
            </div>
          </section>

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              background: canSubmit
                ? "linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)"
                : "#2a2a2a",
              color: canSubmit ? "#0a0a0a" : "#666666",
            }}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Création...</span>
              </>
            ) : (
              <span>Créer le compte administrateur</span>
            )}
          </button>
        </form>
        </div>
      </div>
    </div>
  );
};

export default SetupModal;
