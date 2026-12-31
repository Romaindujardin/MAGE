import React, { useState, useEffect, useRef } from "react";
import { Lock, Eye, EyeOff, Loader2, AlertCircle, ArrowLeftRight } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { verifyPassword, verifyMfa, getOidcStatus } from "../services/mageApi";
import { API_BASE } from "../utils/apiBase";
import { MageLogo, MageWordmark } from "./MageBrand";

export const AuthModal: React.FC = () => {
  const {
    currentUser,
    availableUsers,
    setupRequired,
    isLocked,
    authTargetUser,
    authMode,
    unlockUser,
    cancelAuthModal,
    requestUserSwitch,
  } = useUser();

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [oidcEnabled, setOidcEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  // Focus automatique du champ mot de passe
  const isOpen = !setupRequired && (Boolean(authMode) || isLocked);

  useEffect(() => {
    if (!setupRequired && (authMode || isLocked)) {
      setPassword("");
      setRememberMe(false);
      setMfaChallenge(null);
      setTotpCode("");
      setError(null);
      setTimeout(() => inputRef.current?.focus(), 80);
      void getOidcStatus()
        .then((status) => setOidcEnabled(Boolean(status.enabled)))
        .catch(() => setOidcEnabled(false));
    }
  }, [authMode, isLocked, authTargetUser, setupRequired]);

  // Affiche les erreurs renvoyées par le callback SSO OIDC (?oidc_error=...).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const oidcError = params.get("oidc_error");
    if (!oidcError) return;
    const messages: Record<string, string> = {
      mfa_required:
        "Ce profil a activé le second facteur. Connectez-vous avec votre mot de passe puis votre code TOTP.",
      identity_not_linked:
        "Cette identité SSO n'est pas liée à un profil MAGE. Connectez-vous avec votre mot de passe, puis liez votre compte SSO dans Paramètres > Sécurité.",
      link_session_required:
        "Reconnectez-vous à votre profil avant de lier votre compte SSO.",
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
  const mfaRequired = Boolean(mfaChallenge);

  if (!isOpen) return null;

  const canSubmit = mfaRequired
    ? totpCode.trim().length >= 6 && !isSubmitting
    : password.length > 0 && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !targetUser) return;

    setError(null);
    setIsSubmitting(true);

    try {
      if (mfaRequired && mfaChallenge) {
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
      .filter(Boolean)
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  // Possibilité d'annuler uniquement si on essayait de basculer vers un autre utilisateur
  const canCancel = Boolean(authTargetUser) && authTargetUser !== currentUser;

  // Autres utilisateurs disponibles pour basculer facilement
  const otherUsers = availableUsers.filter((u) => u !== targetUser);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/80 backdrop-blur-md transition-all duration-300 md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="auth-panel w-full max-w-md max-h-[calc(100dvh-0.5rem)] overflow-y-auto overscroll-contain rounded-t-2xl border border-[rgba(255,255,255,0.08)] bg-[#121212] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-2xl animate-in fade-in zoom-in-95 duration-200 md:max-h-[calc(100vh-2rem)] md:rounded-2xl md:p-8">
        <div aria-hidden="true" className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15 md:hidden" />
        {/* Header avec Avatar */}
        <div className="text-center mb-5 md:mb-6">
          <div className="flex flex-col items-center gap-1.5 mb-3 md:gap-2 md:mb-4">
            <MageLogo variant="hero" height={64} />
            <MageWordmark className="text-lg md:text-xl font-bold tracking-tight" />
          </div>
          <div className="relative inline-block mb-2.5 md:mb-3">
            <div
              className="w-14 h-14 md:w-16 md:h-16 rounded-full flex items-center justify-center text-lg md:text-xl font-bold mx-auto shadow-lg"
              style={{
                background:
                  "linear-gradient(135deg, #c8a55e 0%, #b8944e 100%)",
                color: "#0a0a0a",
              }}
            >
              {getInitials(targetUser || "?")}
            </div>
            <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-[#1b1b1b] border border-[rgba(255,255,255,0.12)] flex items-center justify-center text-[#c8a55e]">
              <Lock className="w-3.5 h-3.5" />
            </div>
          </div>

          <h2 className="text-lg md:text-xl font-bold text-[#f5f5f5]">
            {!targetUser
              ? "Aucun compte actif"
              : authTargetUser && authTargetUser !== currentUser
                ? `Accès au profil de ${targetUser}`
                : "Profil Verrouillé"}
          </h2>
          <p className="text-sm text-[#8a8a8a] mt-1">
            {!targetUser
              ? "Aucun compte actif n'est disponible. Contactez l'administrateur du serveur."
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

        {/* Formulaire */}
        {targetUser && (
          <form onSubmit={handleSubmit} className="space-y-4">
            {!mfaRequired && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
                  Mot de passe
                </label>
                <div className="relative">
                  <input
                    ref={inputRef}
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-[#8a8a8a] transition-colors hover:text-[#f5f5f5]"
                    aria-label={
                      showPassword
                        ? "Masquer le mot de passe"
                        : "Afficher le mot de passe"
                    }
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

            {!mfaRequired && (
              <label className="flex min-h-[44px] items-center gap-2 text-xs text-[#8a8a8a] cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 accent-[#c8a55e]"
                />
                Se souvenir de moi pendant 30 jours
              </label>
            )}

            {mfaRequired && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-[#8a8a8a] mb-1.5">
                  Code de vérification
                </label>
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="123456 ou code de secours"
                  className="w-full px-4 py-3 bg-[#1a1a1a] border border-[rgba(255,255,255,0.08)] focus:border-[#c8a55e] focus:outline-none rounded-xl text-[#f5f5f5] placeholder-[#555555] transition-all duration-200 tracking-widest text-center"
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

            <button
              type="submit"
              disabled={!canSubmit}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed"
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
                    {mfaRequired
                      ? "Vérification du code..."
                      : "Vérification..."}
                  </span>
                </>
              ) : (
                <span>
                  {mfaRequired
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
                className="flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 py-2.5 text-xs font-medium text-[#8a8a8a] transition-all duration-200 hover:bg-[rgba(255,255,255,0.04)] hover:text-[#f5f5f5]"
              >
                Annuler et rester sur {currentUser}
              </button>
            )}
          </form>
        )}

        {targetUser && !mfaRequired && oidcEnabled && (
          <div className="mt-4">
            <a
              href={`${API_BASE}/oidc/login`}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.04)] px-4 py-2.5 text-center text-xs font-medium text-[#c8a55e] transition-colors hover:bg-[rgba(255,255,255,0.08)] hover:text-[#e0bc72]"
            >
              Se connecter avec le SSO de l'organisation
            </a>
          </div>
        )}

        {/* Changer d'utilisateur si profil bloqué */}
        {otherUsers.length > 0 && (
          <div className="mt-5 border-t border-[rgba(255,255,255,0.06)] pt-4 text-center md:mt-6 md:pt-5">
            <p className="text-xs text-[#8a8a8a] mb-2.5">
              Ce n'est pas vous ?
            </p>
            <div className="flex flex-wrap justify-center gap-2 max-h-40 overflow-y-auto">
              {otherUsers.map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => requestUserSwitch(u)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.04)] px-3 py-1.5 text-xs font-medium text-[#c8a55e] transition-colors hover:bg-[rgba(255,255,255,0.08)]"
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
