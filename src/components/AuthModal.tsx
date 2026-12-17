import React, { useState, useEffect, useRef } from "react";
import { Lock, Shield, Eye, EyeOff, Loader2, Check, AlertCircle, ArrowLeftRight } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { verifyPassword, setupPassword, verifyMfa, getOidcStatus } from "../services/mageApi";
import { API_BASE } from "../utils/apiBase";
import { scorePassword } from "../utils/passwordStrength";
import { MageLogo, MageWordmark } from "./MageBrand";

export const AuthModal: React.FC = () => {
  const {
    currentUser,
    availableUsers,
    isLocked,
    authTargetUser,
    authMode,
    authSetup,
    unlockUser,
    cancelAuthModal,
    requestUserSwitch,
  } = useUser();

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  // Focus automatique du champ mot de passe
  const isOpen = Boolean(authMode) || isLocked;

  useEffect(() => {
    if (authMode || isLocked) {
      setPassword("");
      setConfirmPassword("");
      setSetupToken("");
      setRememberMe(false);
      setMfaChallenge(null);
      setTotpCode("");
      setError(null);
      setTimeout(() => inputRef.current?.focus(), 80);
      void getOidcStatus()
        .then((status) => setOidcEnabled(Boolean(status.enabled)))
        .catch(() => setOidcEnabled(false));
    }
  }, [authMode, isLocked, authTargetUser]);

  // Affiche les erreurs renvoyées par le callback SSO OIDC (?oidc_error=...).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const oidcError = params.get("oidc_error");
    if (!oidcError) return;
    const messages: Record<string, string> = {
      mfa_required:
        "Ce profil a activé le second facteur. Connectez-vous avec votre mot de passe puis votre code TOTP.",
      profile_not_found:
        "Aucun profil MAGE ne correspond à cette identité OIDC.",
      identity_mismatch:
        "Cette identité OIDC est déjà liée à un autre profil.",
      access_denied: "Connexion SSO refusée par le fournisseur.",
      oidc_not_configured: "Le SSO OIDC n'est pas configuré sur ce serveur.",
    };
    setError(messages[oidcError] || "La connexion SSO a échoué. Veuillez réessayer.");
    params.delete("oidc_error");
    const query = params.toString();
    window.history.replaceState(
      {},
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, []);

  const targetUser = authTargetUser || currentUser;
  const isSetup = authMode === "setup";
  const mfaRequired = Boolean(mfaChallenge);

  if (!isOpen) return null;

  const strength = scorePassword(password);
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const setupTokenReady =
    !authSetup.tokenRequired || setupToken.trim().length > 0;
  const canSubmit = isSetup
    ? authSetup.enabled &&
      password.length >= 8 &&
      passwordsMatch &&
      setupTokenReady &&
      !isSubmitting
    : mfaRequired
      ? totpCode.trim().length >= 6 && !isSubmitting
      : password.length > 0 && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    setError(null);
    setIsSubmitting(true);

    try {
      if (isSetup) {
        if (!authSetup.enabled) {
          setError("La création de profil est désactivée sur ce serveur.");
          setIsSubmitting(false);
          return;
        }
        if (password.length < 8) {
          setError("Le mot de passe doit comporter au moins 8 caractères.");
          setIsSubmitting(false);
          return;
        }
        if (password !== confirmPassword) {
          setError("Les deux mots de passe ne correspondent pas.");
          setIsSubmitting(false);
          return;
        }
        if (authSetup.tokenRequired && !setupToken.trim()) {
          setError("Le code d'initialisation est requis.");
          setIsSubmitting(false);
          return;
        }
        await setupPassword(
          targetUser,
          password,
          authSetup.tokenRequired ? setupToken.trim() : undefined,
          rememberMe,
        );
        unlockUser(targetUser);
      } else if (mfaRequired && mfaChallenge) {
        await verifyMfa(mfaChallenge, totpCode.trim(), rememberMe);
        unlockUser(targetUser);
      } else {
        const result = await verifyPassword(targetUser, password, rememberMe);
        if ("mfaRequired" in result && result.mfaRequired) {
          setMfaChallenge(result.challenge);
          setTotpCode("");
          setRememberMe(false);
          setError(null);
          return;
        }
        unlockUser(targetUser);
      }
    } catch (err: any) {
      console.error("Erreur d'authentification:", err);
      if (mfaRequired) {
        setError(
          err.status === 401
            ? "Code de vérification invalide. Veuillez réessayer."
            : err.message || "Une erreur est survenue lors de la vérification.",
        );
      } else if (err.status === 401 || err.message?.toLowerCase().includes("incorrect")) {
        setError("Mot de passe incorrect. Veuillez réessayer.");
      } else {
        setError(err.message || "Une erreur est survenue lors de l'authentification.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  // Possibilité d'annuler uniquement si on essayait de basculer vers un autre utilisateur
  const canCancel = authTargetUser !== null && authTargetUser !== currentUser;

  // Autres utilisateurs disponibles pour basculer facilement
  const otherUsers = availableUsers.filter((u) => u !== targetUser);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md transition-all duration-300"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md bg-[#121212] border border-[rgba(255,255,255,0.08)] rounded-2xl shadow-2xl p-6 sm:p-8 animate-in fade-in zoom-in-95 duration-200">
        {/* Header avec Avatar */}
        <div className="text-center mb-6">
          <div className="flex flex-col items-center gap-2 mb-4">
            <MageLogo variant="hero" height={88} />
            <MageWordmark className="text-xl font-bold tracking-tight" />
          </div>
          <div className="relative inline-block mb-3">
            <div
              className="w-16 h-16 rounded-full flex items-center justify-center text-xl font-bold mx-auto shadow-lg"
              style={{
                background:
                  "linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)",
                color: "#0a0a0a",
              }}
            >
              {getInitials(targetUser)}
            </div>
            <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#1b1b1b] border border-[rgba(255,255,255,0.12)] flex items-center justify-center text-[#c8a55e]">
              {isSetup ? (
                <Shield className="w-3.5 h-3.5" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
            </div>
          </div>

          <h2 className="text-xl font-bold text-[#f5f5f5]">
            {isSetup
              ? "Sécuriser votre profil"
              : authTargetUser && authTargetUser !== currentUser
                ? `Accès au profil de ${targetUser}`
                : "Profil Verrouillé"}
          </h2>
          <p className="text-sm text-[#8a8a8a] mt-1">
            {isSetup
              ? authSetup.enabled
                ? `Définissez un mot de passe pour le profil de ${targetUser}`
                : "La création de profil est désactivée sur ce serveur."
              : mfaRequired
                ? `Saisissez le code à 6 chiffres de votre application d'authentification (ou un code de secours) pour ${targetUser}.`
                : authTargetUser && authTargetUser !== currentUser
                  ? `Ce compte est protégé. Saisissez le mot de passe de ${targetUser} pour y accéder.`
                  : `Saisissez votre mot de passe pour accéder à ${targetUser}`}
          </p>
        </div>

        {/* Message d'erreur */}
        {error && (
          <div className="mb-5 p-3 rounded-xl bg-red-950/40 border border-red-500/30 flex items-center gap-2.5 text-red-300 text-sm">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-red-400" />
            <p className="flex-1">{error}</p>
          </div>
        )}

        {isSetup && !authSetup.enabled && (
          <div className="mb-5 p-3 rounded-xl bg-amber-950/40 border border-amber-500/30 flex items-center gap-2.5 text-amber-200 text-sm">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-400" />
            <p className="flex-1">
              Contactez l'administrateur du serveur : la création de profil
              nécessite un code d'initialisation.
            </p>
          </div>
        )}

        {/* Formulaire */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {isSetup && authSetup.enabled && authSetup.tokenRequired && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
                Code d'initialisation
              </label>
              <input
                type="password"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="Fourni par l'administrateur"
                autoComplete="one-time-code"
                required
                className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200"
              />
              <p className="text-xs text-[#777777] mt-1.5">
                Ce code protège la création de profil sur un serveur exposé.
              </p>
            </div>
          )}

          {!mfaRequired && (
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
              {isSetup ? "Nouveau mot de passe" : "Mot de passe"}
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                disabled={isSetup && !authSetup.enabled}
                className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 pr-11 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#666666] hover:text-[#f5f5f5] p-1 transition-colors"
                tabIndex={-1}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
          )}

          {mfaRequired && !isSetup && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
                Code de vérification
              </label>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456 ou code de secours"
                required
                autoFocus
                className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 tracking-widest"
              />
              <button
                type="button"
                onClick={() => {
                  setMfaChallenge(null);
                  setTotpCode("");
                  setError(null);
                }}
                className="mt-2 text-xs text-[#c8a55e] hover:text-[#e0bc72]"
              >
                Revenir au mot de passe
              </button>
            </div>
          )}

          {/* Indicateur de force du mot de passe en mode setup */}
          {isSetup && password.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between items-center text-xs">
                <span className="text-[#8a8a8a]">Force du mot de passe :</span>
                <span style={{ color: strength.color }} className="font-medium">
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

          {/* Confirmation du mot de passe en mode setup */}
          {isSetup && (
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
                Confirmer le mot de passe
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                  disabled={isSetup && !authSetup.enabled}
                  className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 pr-11 disabled:opacity-50"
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
          )}

          {!isSetup && !mfaRequired && (
            <label className="flex items-center gap-2 text-xs text-[#8a8a8a] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 accent-[#c8a55e]"
              />
              <span>Se souvenir de moi sur cet appareil (30 jours)</span>
            </label>
          )}

          {/* Boutons d'action */}
          <div className="pt-2 space-y-2">
            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full py-3 px-4 rounded-xl font-medium text-sm text-[#0a0a0a] transition-all duration-200 shadow-md flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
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
                  <span>
                    {isSetup
                      ? "Enregistrement..."
                      : mfaRequired
                        ? "Vérification du code..."
                        : "Vérification..."}
                  </span>
                </>
              ) : (
                <span>
                  {isSetup
                    ? "Définir mon mot de passe"
                    : mfaRequired
                      ? "Valider le code"
                      : authTargetUser && authTargetUser !== currentUser
                        ? `Déverrouiller et accéder à ${targetUser}`
                        : "Déverrouiller"}
                </span>
              )}
            </button>

            {canCancel && (
              <button
                type="button"
                onClick={cancelAuthModal}
                className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-[#8a8a8a] hover:text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)] transition-all duration-200"
              >
                Annuler et rester sur {currentUser}
              </button>
            )}
          </div>
        </form>

        {!isSetup && !mfaRequired && oidcEnabled && (
          <div className="mt-4">
            <a
              href={`${API_BASE}/oidc/login`}
              className="block w-full py-2.5 px-4 rounded-xl text-center text-xs font-medium text-[#c8a55e] hover:text-[#e0bc72] bg-[rgba(255,255,255,0.04)] hover:bg-[rgba(255,255,255,0.08)] border border-[rgba(255,255,255,0.06)] transition-colors"
            >
              Se connecter avec le SSO de l'organisation
            </a>
          </div>
        )}

        {/* Changer d'utilisateur si profil bloqué */}
        {otherUsers.length > 0 && (
          <div className="mt-6 pt-5 border-t border-[rgba(255,255,255,0.06)] text-center">
            <p className="text-xs text-[#8a8a8a] mb-2.5">
              Ce n'est pas vous ?
            </p>
            <div className="flex justify-center gap-2">
              {otherUsers.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => requestUserSwitch(u)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[rgba(255,255,255,0.04)] hover:bg-[rgba(255,255,255,0.08)] border border-[rgba(255,255,255,0.06)] text-xs font-medium text-[#c8a55e] transition-colors"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Accéder à {u}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AuthModal;
