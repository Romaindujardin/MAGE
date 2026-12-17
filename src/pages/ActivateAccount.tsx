import React, { useEffect, useState } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { MageLogo, MageWordmark } from "../components/MageBrand";
import { useUser } from "../contexts/UserContext";
import {
  MageApiError,
  activateAccount,
  getAccountTokenInfo,
} from "../services/mageApi";

const ActivateAccount: React.FC = () => {
  const location = useLocation();
  // Page rendue hors <Routes> : le jeton est lu directement dans l'URL.
  const token = decodeURIComponent(
    location.pathname.match(/^\/activate\/([^/]+)\/?$/)?.[1] || "",
  );
  const navigate = useNavigate();
  const { unlockUser } = useUser();
  const [isLoading, setIsLoading] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<{
    valid: boolean;
    username?: string;
    displayName?: string;
    purpose?: "activation" | "password_reset";
  } | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      try {
        const info = await getAccountTokenInfo(token);
        if (!cancelled) setTokenInfo(info);
      } catch (err) {
        if (!cancelled) {
          setTokenInfo({ valid: false });
          if (err instanceof MageApiError && err.status === 429) {
            setError("Trop de tentatives. Réessayez dans quelques minutes.");
          }
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const isReset = tokenInfo?.purpose === "password_reset";
  const passwordsMatch = password.length > 0 && password === confirmPassword;
  const passwordLongEnough = password.length >= 10;
  const canSubmit =
    Boolean(tokenInfo?.valid) &&
    passwordsMatch &&
    passwordLongEnough &&
    !isSubmitting;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const result = await activateAccount(token, password);
      unlockUser(result.username);
      navigate("/", { replace: true });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Activation impossible.";
      setError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0a0a0a] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-6 shadow-2xl">
        <div className="flex flex-col items-center gap-2 mb-6">
          <MageLogo variant="medium" height={44} />
          <MageWordmark className="text-xl font-bold tracking-tight" />
        </div>

        {isLoading ? (
          <p className="text-sm text-[#8a8a8a] text-center" role="status">
            Vérification du lien…
          </p>
        ) : !tokenInfo?.valid ? (
          <div className="space-y-4 text-center">
            <h1 className="text-lg font-semibold text-[#f5f5f5]">
              Lien invalide ou expiré
            </h1>
            <p className="text-sm text-[#8a8a8a]">
              Ce lien d'activation a déjà été utilisé, a expiré ou n'est pas
              reconnu. Demandez un nouveau lien à un administrateur.
            </p>
            {error && <p className="text-sm text-red-400">{error}</p>}
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-medium text-[#0a0a0a] hover:bg-[#d6b56f]"
            >
              Retour à l'accueil
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="text-center space-y-1">
              <h1 className="text-lg font-semibold text-[#f5f5f5]">
                {isReset
                  ? "Réinitialiser votre mot de passe"
                  : "Activer votre compte"}
              </h1>
              <p className="text-sm text-[#8a8a8a]">
                Compte :{" "}
                <span className="text-[#f5f5f5]">
                  {tokenInfo.displayName || tokenInfo.username}
                </span>
                {tokenInfo.username &&
                  tokenInfo.displayName &&
                  tokenInfo.displayName !== tokenInfo.username && (
                    <span className="text-[#777777]"> ({tokenInfo.username})</span>
                  )}
              </p>
              <p className="text-xs text-[#777777]">
                La double authentification (2FA) pourra être activée plus tard
                dans les Paramètres.
              </p>
            </div>

            <label className="block text-sm text-[#b3b3b3]">
              Nouveau mot de passe
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                placeholder="10 caractères minimum"
              />
            </label>
            <label className="block text-sm text-[#b3b3b3]">
              Confirmer le mot de passe
              <input
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              />
            </label>

            {password.length > 0 && !passwordLongEnough && (
              <p className="text-xs text-[#d6b56f]">
                Le mot de passe doit contenir au moins 10 caractères.
              </p>
            )}
            {confirmPassword.length > 0 && password !== confirmPassword && (
              <p className="text-xs text-red-400">
                Les mots de passe ne correspondent pas.
              </p>
            )}
            {error && (
              <p className="text-sm text-red-400" role="alert">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              className="w-full rounded-lg bg-[#c8a55e] px-4 py-2.5 text-sm font-semibold text-[#0a0a0a] transition-colors hover:bg-[#d6b56f] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSubmitting
                ? "Validation…"
                : isReset
                  ? "Définir le nouveau mot de passe"
                  : "Activer mon compte"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

export default ActivateAccount;
