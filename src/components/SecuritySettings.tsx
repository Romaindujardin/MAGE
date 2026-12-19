// Paramètres de sécurité avancés : second facteur TOTP, sessions connectées,
// jetons d'API / MCP et journal d'audit.
import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  Link2,
  ListChecks,
  Loader2,
  Monitor,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useUser } from "../contexts/UserContext";
import {
  createApiToken,
  disableTotp,
  enableTotp,
  getApiTokens,
  getAuditLog,
  getOidcStatus,
  getSessions,
  getTotpStatus,
  revokeApiToken,
  revokeAllSessions,
  revokeOtherSessions,
  revokeSession,
  setupTotp,
  type ApiTokenInfo,
  type AuditEvent,
  type TotpStatus,
  type UserSession,
} from "../services/mageApi";
import { API_BASE } from "../utils/apiBase";

const SafetyCard: React.FC<{ children: React.ReactNode; startColumn?: boolean }> = ({
  children,
  startColumn = false,
}) => (
  <div
    className={`mb-6 break-inside-avoid bg-[#111111] rounded-lg p-6 border border-[rgba(255,255,255,0.06)] space-y-4${
      startColumn ? " settings-column-start" : ""
    }`}
  >
    {children}
  </div>
);

const Feedback: React.FC<{ type: "success" | "error"; text: string }> = ({
  type,
  text,
}) => (
  <div
    className={`p-3 rounded-lg text-xs font-medium flex items-center gap-2 ${
      type === "success"
        ? "bg-green-950/40 text-green-300 border border-green-500/30"
        : "bg-red-950/40 text-red-300 border border-red-500/30"
    }`}
  >
    {type === "success" ? (
      <Check className="h-4 w-4 flex-shrink-0 text-green-400" />
    ) : (
      <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-400" />
    )}
    <span className="break-all">{text}</span>
  </div>
);

const formatDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const SecuritySettings: React.FC = () => {
  const { lockUser } = useUser();

  const [totpStatus, setTotpStatus] = useState<TotpStatus | null>(null);
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    otpauthUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [twoFactorMessage, setTwoFactorMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);

  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [sessionsMessage, setSessionsMessage] = useState<string | null>(null);

  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [tokenName, setTokenName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>([
    "read:profile",
  ]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [tokensBusy, setTokensBusy] = useState(false);
  const [tokensMessage, setTokensMessage] = useState<string | null>(null);

  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [auditMessage, setAuditMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [oidcEnabled, setOidcEnabled] = useState(false);

  const loadTwoFactor = useCallback(async () => {
    try {
      setTotpStatus(await getTotpStatus());
    } catch (error) {
      setTwoFactorMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Chargement 2FA impossible.",
      });
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const result = await getSessions();
      setSessions(result.sessions);
    } catch (error) {
      setSessionsMessage(
        error instanceof Error ? error.message : "Chargement des sessions impossible.",
      );
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const result = await getApiTokens();
      setTokens(result.tokens);
      setScopes(result.scopes);
    } catch (error) {
      setTokensMessage(
        error instanceof Error ? error.message : "Chargement des jetons impossible.",
      );
    }
  }, []);

  const loadAudit = useCallback(async () => {
    try {
      const result = await getAuditLog(50);
      setEvents(result.events);
    } catch (error) {
      setAuditMessage(
        error instanceof Error ? error.message : "Chargement de l'audit impossible.",
      );
    }
  }, []);

  useEffect(() => {
    void loadTwoFactor();
    void loadSessions();
    void loadTokens();
    void loadAudit();
    void getOidcStatus()
      .then((status) => setOidcEnabled(Boolean(status.enabled)))
      .catch(() => setOidcEnabled(false));
  }, [loadTwoFactor, loadSessions, loadTokens, loadAudit]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Le presse-papiers peut être indisponible en HTTP non sécurisé.
    }
  };

  const handleStartTotp = async () => {
    setTwoFactorBusy(true);
    setTwoFactorMessage(null);
    setRecoveryCodes(null);
    try {
      setTotpSetup(await setupTotp());
    } catch (error) {
      setTwoFactorMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Initialisation 2FA impossible.",
      });
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleEnableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorBusy(true);
    setTwoFactorMessage(null);
    try {
      const result = await enableTotp(totpCode.trim());
      setRecoveryCodes(result.recoveryCodes);
      setTotpSetup(null);
      setTotpCode("");
      setTwoFactorMessage({
        type: "success",
        text: "Second facteur activé. Conservez les codes de secours ci-dessous.",
      });
      await loadTwoFactor();
    } catch (error) {
      setTwoFactorMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Activation 2FA impossible.",
      });
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFactorBusy(true);
    setTwoFactorMessage(null);
    try {
      await disableTotp(disablePassword, disableCode.trim());
      setDisablePassword("");
      setDisableCode("");
      setRecoveryCodes(null);
      setTwoFactorMessage({
        type: "success",
        text: "Second facteur désactivé.",
      });
      await loadTwoFactor();
    } catch (error) {
      setTwoFactorMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Désactivation 2FA impossible.",
      });
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleRevokeSession = async (session: UserSession) => {
    setSessionsBusy(true);
    setSessionsMessage(null);
    try {
      await revokeSession(session.id);
      if (session.current) {
        lockUser();
        return;
      }
      await loadSessions();
    } catch (error) {
      setSessionsMessage(
        error instanceof Error ? error.message : "Révocation impossible.",
      );
    } finally {
      setSessionsBusy(false);
    }
  };

  const handleRevokeOthers = async () => {
    setSessionsBusy(true);
    setSessionsMessage(null);
    try {
      const result = await revokeOtherSessions();
      setSessionsMessage(`${result.revoked} session(s) révoquée(s).`);
      await loadSessions();
    } catch (error) {
      setSessionsMessage(
        error instanceof Error ? error.message : "Révocation impossible.",
      );
    } finally {
      setSessionsBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    setSessionsBusy(true);
    setSessionsMessage(null);
    try {
      await revokeAllSessions();
      lockUser();
    } catch (error) {
      setSessionsMessage(
        error instanceof Error ? error.message : "Révocation impossible.",
      );
    } finally {
      setSessionsBusy(false);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setTokensBusy(true);
    setTokensMessage(null);
    setNewToken(null);
    try {
      const result = await createApiToken(tokenName.trim(), selectedScopes);
      setNewToken(result.token);
      setTokenName("");
      setTokensMessage("Jeton créé. Copiez-le maintenant : il ne sera plus réaffiché.");
      await loadTokens();
      await loadAudit();
    } catch (error) {
      setTokensMessage(
        error instanceof Error ? error.message : "Création du jeton impossible.",
      );
    } finally {
      setTokensBusy(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    setTokensBusy(true);
    setTokensMessage(null);
    try {
      await revokeApiToken(id);
      await loadTokens();
      await loadAudit();
    } catch (error) {
      setTokensMessage(
        error instanceof Error ? error.message : "Révocation du jeton impossible.",
      );
    } finally {
      setTokensBusy(false);
    }
  };

  return (
    <>
      <SafetyCard>
        <div className="flex items-center gap-2">
          <Smartphone className="h-5 w-5 text-[#c8a55e]" />
          <h2 className="text-lg font-semibold text-[#f5f5f5]">
            Second facteur (2FA TOTP)
          </h2>
        </div>
        <p className="text-xs text-[#8a8a8a]">
          Ajoutez un code à 6 chiffres généré par une application
          d'authentification (Google Authenticator, Aegis, 1Password…).
        </p>
        {twoFactorMessage && (
          <Feedback type={twoFactorMessage.type} text={twoFactorMessage.text} />
        )}
        {!totpStatus && (
          <div className="flex items-center gap-2 text-xs text-[#8a8a8a]">
            <Loader2 className="h-4 w-4 animate-spin" /> Chargement…
          </div>
        )}
        {totpStatus?.enabled && (
          <form onSubmit={handleDisableTotp} className="space-y-3">
            <p className="text-xs text-green-300">
              Le second facteur est activé. Codes de secours restants :{" "}
              {totpStatus.recoveryCodesRemaining}.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                placeholder="Mot de passe actuel"
                required
                className="input-field text-sm"
              />
              <input
                type="text"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="Code TOTP ou code de secours"
                required
                className="input-field text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={twoFactorBusy}
              className="px-4 py-2 text-xs font-medium bg-[#1a1a1a] text-red-300 rounded-md hover:bg-[#252525] transition-colors disabled:opacity-50 flex items-center gap-1.5"
            >
              {twoFactorBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Désactiver le second facteur
            </button>
          </form>
        )}
        {totpStatus && !totpStatus.enabled && !totpSetup && (
          <button
            type="button"
            onClick={handleStartTotp}
            disabled={twoFactorBusy}
            className="px-4 py-2 text-xs font-medium bg-[#c8a55e] text-[#0a0a0a] rounded-md hover:bg-[#d4b06a] transition-colors disabled:opacity-50 flex items-center gap-1.5"
          >
            {twoFactorBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Configurer le second facteur
          </button>
        )}
        {totpSetup && (
          <form onSubmit={handleEnableTotp} className="space-y-3">
            <p className="text-xs text-[#8a8a8a]">
              Ajoutez cette clé dans votre application, puis saisissez le code
              affiché pour confirmer.
            </p>
            <div className="p-3 rounded-lg bg-[#0a0a0a] border border-[rgba(255,255,255,0.06)] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <code className="text-sm text-[#f5f5f5] break-all">
                  {totpSetup.secret}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(totpSetup.secret)}
                  className="p-1.5 text-[#8a8a8a] hover:text-[#f5f5f5]"
                  title="Copier la clé"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-green-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
              <a
                href={totpSetup.otpauthUrl}
                className="block text-[11px] text-[#c8a55e] break-all hover:underline"
              >
                {totpSetup.otpauthUrl}
              </a>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="Code à 6 chiffres"
                required
                className="input-field text-sm flex-1"
              />
              <button
                type="submit"
                disabled={twoFactorBusy}
                className="px-4 py-2 text-xs font-medium bg-[#c8a55e] text-[#0a0a0a] rounded-md hover:bg-[#d4b06a] transition-colors disabled:opacity-50"
              >
                Confirmer et activer
              </button>
            </div>
          </form>
        )}
        {recoveryCodes && (
          <div className="p-3 rounded-lg bg-amber-950/30 border border-amber-500/30 space-y-2">
            <p className="text-xs text-amber-200">
              Codes de secours à usage unique — conservez-les hors ligne :
            </p>
            <div className="grid grid-cols-2 gap-1 font-mono text-xs text-[#f5f5f5]">
              {recoveryCodes.map((code) => (
                <span key={code}>{code}</span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void copyText(recoveryCodes.join("\n"))}
              className="text-xs text-[#c8a55e] hover:underline flex items-center gap-1"
            >
              <Copy className="h-3 w-3" /> Copier les codes
            </button>
          </div>
        )}
      </SafetyCard>

      <SafetyCard>
        <div className="flex items-center gap-2">
          <Monitor className="h-5 w-5 text-[#c8a55e]" />
          <h2 className="text-lg font-semibold text-[#f5f5f5]">
            Sessions connectées
          </h2>
        </div>
        {sessionsMessage && <Feedback type="error" text={sessionsMessage} />}
        <div className="space-y-2">
          {sessions.map((session) => (
            <div
              key={session.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-[#0a0a0a] border border-[rgba(255,255,255,0.06)]"
            >
              <div className="text-xs text-[#8a8a8a] space-y-0.5">
                <p className="text-[#f5f5f5] font-medium">
                  {session.current ? "Session actuelle" : "Session distante"}
                  {session.remember ? " · Remember Me" : ""}
                </p>
                <p className="break-all">
                  {session.userAgent || "Client inconnu"} — {session.ip || "IP inconnue"}
                </p>
                <p>
                  Dernière activité : {formatDate(session.lastSeenAt)} · expire :{" "}
                  {formatDate(session.expiresAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRevokeSession(session)}
                disabled={sessionsBusy}
                className="px-3 py-1.5 text-xs text-red-300 bg-[#1a1a1a] hover:bg-[#252525] rounded-md disabled:opacity-50 flex items-center gap-1.5 self-start"
              >
                <Trash2 className="h-3.5 w-3.5" /> Révoquer
              </button>
            </div>
          ))}
          {sessions.length === 0 && (
            <p className="text-xs text-[#8a8a8a]">Aucune session active.</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleRevokeOthers()}
            disabled={sessionsBusy}
            className="px-3 py-1.5 text-xs bg-[#1a1a1a] text-[#f5f5f5] hover:bg-[#252525] rounded-md disabled:opacity-50"
          >
            Révoquer les autres sessions
          </button>
          <button
            type="button"
            onClick={() => void handleRevokeAll()}
            disabled={sessionsBusy}
            className="px-3 py-1.5 text-xs bg-[#1a1a1a] text-red-300 hover:bg-[#252525] rounded-md disabled:opacity-50"
          >
            Révoquer toutes les sessions
          </button>
        </div>
      </SafetyCard>

      <SafetyCard startColumn>
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-[#c8a55e]" />
          <h2 className="text-lg font-semibold text-[#f5f5f5]">
            Jetons d'API et accès MCP
          </h2>
        </div>
        <p className="text-xs text-[#8a8a8a]">
          Créez un jeton à portées limitées pour connecter un assistant IA via
          MCP. Point d'accès : <code>{`${typeof window !== "undefined" ? window.location.origin : ""}/api/mcp`}</code>.
        </p>
        {tokensMessage && (
          <Feedback
            type={tokensMessage.startsWith("Jeton créé") ? "success" : "error"}
            text={tokensMessage}
          />
        )}
        {newToken && (
          <div className="p-3 rounded-lg bg-[#0a0a0a] border border-[#c8a55e]/30 space-y-2">
            <p className="text-xs text-amber-200">
              Copiez ce jeton maintenant. Il ne sera plus jamais affiché.
            </p>
            <div className="flex items-start justify-between gap-2">
              <code className="text-xs text-[#f5f5f5] break-all">{newToken}</code>
              <button
                type="button"
                onClick={() => void copyText(newToken)}
                className="p-1.5 text-[#8a8a8a] hover:text-[#f5f5f5]"
                title="Copier le jeton"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-green-400" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        )}
        <form onSubmit={handleCreateToken} className="space-y-3">
          <input
            type="text"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Nom du jeton (ex. Assistant MCP)"
            required
            maxLength={80}
            className="input-field text-sm"
          />
          <div className="flex flex-wrap gap-2">
            {scopes.map((scope) => {
              const active = selectedScopes.includes(scope);
              return (
                <button
                  key={scope}
                  type="button"
                  onClick={() =>
                    setSelectedScopes((prev) =>
                      prev.includes(scope)
                        ? prev.filter((item) => item !== scope)
                        : [...prev, scope],
                    )
                  }
                  className={`px-2.5 py-1 rounded-full text-[11px] border transition-colors ${
                    active
                      ? "bg-[#c8a55e] text-[#0a0a0a] border-[#c8a55e]"
                      : "bg-[#1a1a1a] text-[#8a8a8a] border-[rgba(255,255,255,0.08)] hover:text-[#f5f5f5]"
                  }`}
                >
                  {scope}
                </button>
              );
            })}
          </div>
          <button
            type="submit"
            disabled={tokensBusy || !tokenName.trim() || selectedScopes.length === 0}
            className="px-4 py-2 text-xs font-medium bg-[#c8a55e] text-[#0a0a0a] rounded-md hover:bg-[#d4b06a] transition-colors disabled:opacity-50 flex items-center gap-1.5"
          >
            {tokensBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Créer un jeton
          </button>
        </form>
        <div className="space-y-2">
          {tokens.map((token) => (
            <div
              key={token.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-[#0a0a0a] border border-[rgba(255,255,255,0.06)]"
            >
              <div className="text-xs text-[#8a8a8a]">
                <p className="text-[#f5f5f5] font-medium">
                  {token.name} <span className="font-mono">{token.tokenPrefix}…</span>
                </p>
                <p>{token.scopes.join(", ")}</p>
                <p>
                  Dernière utilisation : {formatDate(token.lastUsedAt)}
                  {token.expiresAt ? ` · expire : ${formatDate(token.expiresAt)}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRevokeToken(token.id)}
                disabled={tokensBusy}
                className="px-3 py-1.5 text-xs text-red-300 bg-[#1a1a1a] hover:bg-[#252525] rounded-md disabled:opacity-50 flex items-center gap-1.5 self-start"
              >
                <Trash2 className="h-3.5 w-3.5" /> Révoquer
              </button>
            </div>
          ))}
          {tokens.length === 0 && (
            <p className="text-xs text-[#8a8a8a]">Aucun jeton actif.</p>
          )}
        </div>
      </SafetyCard>

      {oidcEnabled && (
        <SafetyCard>
          <div className="flex items-center gap-2">
            <Link2 className="h-5 w-5 text-[#c8a55e]" />
            <h2 className="text-lg font-semibold text-[#f5f5f5]">
              Compte SSO (OIDC)
            </h2>
          </div>
          <p className="text-xs text-[#8a8a8a]">
            Liez explicitement votre identité SSO à ce profil MAGE. Une connexion
            SSO ne crée plus de liaison automatique : seule une identité liée
            depuis ce profil peut ouvrir une session (et la 2FA reste exigée si
            elle est activée).
          </p>
          <a
            href={`${API_BASE}/oidc/link`}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#c8a55e] text-[#0a0a0a] rounded-md hover:bg-[#d4b06a] transition-colors"
          >
            <Link2 className="h-3.5 w-3.5" /> Lier mon compte SSO
          </a>
        </SafetyCard>
      )}

      <SafetyCard>
        <div className="flex items-center gap-2">
          <ListChecks className="h-5 w-5 text-[#c8a55e]" />
          <h2 className="text-lg font-semibold text-[#f5f5f5]">
            Journal d'audit
          </h2>
        </div>
        {auditMessage && <Feedback type="error" text={auditMessage} />}
        <div className="max-h-64 overflow-y-auto space-y-1.5">
          {events.map((event) => (
            <div
              key={event.id}
              className="flex items-start justify-between gap-3 text-xs py-1.5 border-b border-[rgba(255,255,255,0.04)] last:border-0"
            >
              <span className="text-[#f5f5f5] font-mono">{event.action}</span>
              <span
                className={
                  event.status === "success"
                    ? "text-green-400"
                    : "text-amber-300"
                }
              >
                {event.status}
              </span>
              <span className="text-[#8a8a8a] whitespace-nowrap">
                {formatDate(event.createdAt)}
              </span>
            </div>
          ))}
          {events.length === 0 && (
            <p className="text-xs text-[#8a8a8a]">Aucun événement enregistré.</p>
          )}
        </div>
      </SafetyCard>
    </>
  );
};

export default SecuritySettings;
