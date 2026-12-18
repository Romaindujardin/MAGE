import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  Copy,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { useUser } from "../contexts/UserContext";
import {
  createAdminAccount,
  deleteAdminAccount,
  getAdminAccounts,
  resetAdminAccount,
  updateAdminAccountRole,
  updateAdminAccountStatus,
  type AdminAccount,
} from "../services/mageApi";

const STATUS_LABELS: Record<string, string> = {
  active: "Actif",
  invited: "Invité",
  disabled: "Désactivé",
};

type AdminModal =
  | "manage"
  | "create"
  | "reset"
  | "resetResult"
  | "delete"
  | null;

const fullActivationUrl = (path: string) =>
  typeof window !== "undefined" && window.location?.origin
    ? `${window.location.origin}${path}`
    : path;

const ErrorBanner: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    role="alert"
    className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300"
  >
    {children}
  </div>
);

const NoticeBanner: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    role="status"
    className="rounded-lg border border-[#c8a55e]/30 bg-[#c8a55e]/10 px-4 py-3 text-sm text-[#e6cf9a]"
  >
    {children}
  </div>
);

const LinkBox: React.FC<{
  link: string;
  onCopy: () => void;
  copyStatus: string | null;
}> = ({ link, onCopy, copyStatus }) => (
  <div className="rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] p-3">
    <p className="text-xs text-[#8a8a8a]">
      Lien à transmettre (usage unique, 24 h) :
    </p>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <code className="flex-1 break-all rounded bg-[#191919] px-2 py-1.5 text-xs text-[#e6cf9a]">
        {link}
      </code>
      <button
        type="button"
        onClick={onCopy}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-1.5 text-xs text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)]"
      >
        <Copy className="h-3.5 w-3.5" /> Copier
      </button>
    </div>
    {copyStatus && <p className="mt-2 text-xs text-[#8a8a8a]">{copyStatus}</p>}
  </div>
);

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const ModalShell: React.FC<{
  title: string;
  subtitle?: string;
  maxWidth?: string;
  closeDisabled?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}> = ({
  title,
  subtitle,
  maxWidth = "max-w-lg",
  closeDisabled = false,
  onClose,
  children,
}) => {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (!dialog.contains(document.activeElement)) {
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      const initialTarget =
        dialog.querySelector<HTMLElement>("[data-autofocus]") ||
        focusable[0] ||
        dialog;
      initialTarget.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !dialog.contains(document.activeElement)
        ) {
          event.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialog.contains(document.activeElement)
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative max-h-[90vh] w-full ${maxWidth} overflow-y-auto rounded-xl border border-[rgba(255,255,255,0.1)] bg-[#141414] p-5 shadow-2xl sm:p-6`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-lg font-semibold text-[#f5f5f5]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-xs text-[#8a8a8a]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Fermer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8a8a8a] transition-colors hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
};

const AdminAccountsSettings: React.FC = () => {
  const { isAdmin, currentUser } = useUser();

  const [modal, setModal] = useState<AdminModal>(null);
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyUser, setBusyUser] = useState<string | null>(null);

  const [createFromManage, setCreateFromManage] = useState(false);
  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newMode, setNewMode] = useState<"invite" | "password">("invite");
  const [newPassword, setNewPassword] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AdminAccount | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [resetTarget, setResetTarget] = useState<AdminAccount | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);
  const [isResetting, setIsResetting] = useState(false);
  const [resetResult, setResetResult] = useState<{
    username: string;
    link: string;
  } | null>(null);

  const [copyStatus, setCopyStatus] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await getAdminAccounts();
      setAccounts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chargement impossible.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const resetCreateForm = useCallback(() => {
    setNewUsername("");
    setNewDisplayName("");
    setNewMode("invite");
    setNewPassword("");
    setCreateError(null);
    setCreateNotice(null);
    setGeneratedLink(null);
    setCopyStatus(null);
  }, []);

  const closeModal = useCallback(() => {
    if (isCreating || isDeleting || isResetting || busyUser) return;
    if (modal === "create") {
      resetCreateForm();
      if (createFromManage) {
        setModal("manage");
        void loadAccounts();
      } else {
        setModal(null);
      }
      return;
    }
    if (modal === "delete") {
      setDeleteTarget(null);
      setDeleteConfirmation("");
      setDeleteError(null);
      setModal("manage");
      return;
    }
    if (modal === "reset") {
      setResetTarget(null);
      setResetError(null);
      setModal("manage");
      return;
    }
    if (modal === "resetResult") {
      setResetResult(null);
      setCopyStatus(null);
      setModal("manage");
      return;
    }
    setModal(null);
  }, [
    modal,
    createFromManage,
    isCreating,
    isDeleting,
    isResetting,
    busyUser,
    loadAccounts,
    resetCreateForm,
  ]);

  useEffect(() => {
    if (!modal) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeModal();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [modal, closeModal]);

  useEffect(() => {
    if (!modal) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [modal]);

  if (!isAdmin) return null;

  const openManage = () => {
    setError(null);
    setNotice(null);
    setCopyStatus(null);
    setModal("manage");
    void loadAccounts();
  };

  const openCreate = (fromManage = false) => {
    resetCreateForm();
    setCreateFromManage(fromManage);
    setModal("create");
  };

  const openDelete = (account: AdminAccount) => {
    setDeleteTarget(account);
    setDeleteConfirmation("");
    setDeleteError(null);
    setModal("delete");
  };

  const openReset = (account: AdminAccount) => {
    setResetTarget(account);
    setResetError(null);
    setModal("reset");
  };

  const runAction = async (username: string, action: () => Promise<void>) => {
    setBusyUser(username);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action impossible.");
    } finally {
      setBusyUser(null);
    }
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus("Lien copié dans le presse-papiers.");
    } catch {
      setCopyStatus("Copie impossible : sélectionnez le lien manuellement.");
    }
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    setCreateNotice(null);
    setGeneratedLink(null);
    setCopyStatus(null);
    setIsCreating(true);
    try {
      const result = await createAdminAccount({
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || undefined,
        mode: newMode,
        password: newMode === "password" ? newPassword : undefined,
      });
      setNewUsername("");
      setNewDisplayName("");
      setNewPassword("");
      if (result.activationPath) {
        setGeneratedLink(fullActivationUrl(result.activationPath));
        setCreateNotice(
          `Compte ${result.account.username} créé. Copiez le lien d'activation et transmettez-le au titulaire.`,
        );
      } else {
        setCreateNotice(`Compte ${result.account.username} créé et actif.`);
      }
      if (createFromManage) void loadAccounts();
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Création impossible.",
      );
    } finally {
      setIsCreating(false);
    }
  };

  const handleRoleChange = (account: AdminAccount, role: "admin" | "member") => {
    void runAction(account.username, async () => {
      await updateAdminAccountRole(account.username, role);
      setNotice(`Rôle de ${account.username} mis à jour.`);
      await loadAccounts();
    });
  };

  const handleToggleStatus = (account: AdminAccount) => {
    const nextStatus = account.status === "disabled" ? "active" : "disabled";
    void runAction(account.username, async () => {
      await updateAdminAccountStatus(account.username, nextStatus);
      setNotice(
        nextStatus === "disabled"
          ? `${account.username} désactivé : ses sessions sont révoquées.`
          : `${account.username} réactivé.`,
      );
      await loadAccounts();
    });
  };

  const handleResetConfirm = async () => {
    if (!resetTarget) return;
    const target = resetTarget;
    setIsResetting(true);
    setResetError(null);
    try {
      const result = await resetAdminAccount(target.username);
      const link = fullActivationUrl(result.activationPath);
      setResetTarget(null);
      setResetResult({ username: target.username, link });
      setCopyStatus(null);
      setNotice(
        `Lien de réinitialisation généré pour ${target.username}. 2FA retirée, sessions révoquées.`,
      );
      setModal("resetResult");
      await loadAccounts();
    } catch (err) {
      setResetError(
        err instanceof Error ? err.message : "Réinitialisation impossible.",
      );
    } finally {
      setIsResetting(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    if (deleteConfirmation.trim() !== deleteTarget.username) {
      setDeleteError("Saisissez exactement l'identifiant du compte pour confirmer.");
      return;
    }
    const target = deleteTarget;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await deleteAdminAccount(target.username);
      setDeleteTarget(null);
      setDeleteConfirmation("");
      setModal("manage");
      setNotice(
        `Compte ${target.username} supprimé (données serveur et clés locales purgées).`,
      );
      await loadAccounts();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Suppression impossible.",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      <div className="mb-8 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#111111] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#c8a55e]/10 text-[#c8a55e]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-[#f5f5f5]">
                Administration des comptes
              </h2>
              <p className="mt-1 text-sm text-[#8a8a8a]">
                Créez des comptes, gérez les rôles, réinitialisez la sécurité et
                supprimez définitivement un profil.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openCreate(false)}
              className="inline-flex items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5]"
            >
              <UserPlus className="h-4 w-4" /> Créer un compte
            </button>
            <button
              type="button"
              onClick={openManage}
              className="inline-flex items-center gap-2 rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f]"
            >
              <Users className="h-4 w-4" /> Gérer les comptes
            </button>
          </div>
        </div>
      </div>

      {modal === "manage" && (
        <ModalShell
          title="Comptes & accès"
          subtitle="Gérez les rôles, la sécurité et les statuts des comptes."
          maxWidth="max-w-3xl"
          closeDisabled={Boolean(busyUser)}
          onClose={closeModal}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => openCreate(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f]"
            >
              <UserPlus className="h-4 w-4" /> Créer un compte
            </button>
            <button
              type="button"
              onClick={() => void loadAccounts()}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
              />{" "}
              Rafraîchir
            </button>
          </div>

          <div className="mt-4 space-y-3">
            {error && <ErrorBanner>{error}</ErrorBanner>}
            {notice && <NoticeBanner>{notice}</NoticeBanner>}

            {isLoading ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] px-4 py-8 text-sm text-[#8a8a8a]">
                <Loader2 className="h-4 w-4 animate-spin" /> Chargement des
                comptes…
              </div>
            ) : accounts.length === 0 ? (
              <div className="rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] px-4 py-8 text-center text-sm text-[#8a8a8a]">
                Aucun compte.
              </div>
            ) : (
              accounts.map((account) => (
                <div
                  key={account.username}
                  className="rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] p-4"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-medium text-[#f5f5f5]">
                          {account.displayName || account.username}
                        </span>
                        {account.username === currentUser && (
                          <span className="rounded bg-[#c8a55e]/15 px-1.5 py-0.5 text-[10px] text-[#c8a55e]">
                            vous
                          </span>
                        )}
                        <span
                          className={`inline-block rounded px-2 py-0.5 text-[11px] ${
                            account.status === "active"
                              ? "bg-emerald-500/15 text-emerald-300"
                              : account.status === "invited"
                                ? "bg-[#c8a55e]/15 text-[#e6cf9a]"
                                : "bg-red-500/15 text-red-300"
                          }`}
                        >
                          {STATUS_LABELS[account.status] || account.status}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-[#777777]">
                        {account.username}
                      </div>
                    </div>
                    <select
                      aria-label={`Rôle de ${account.username}`}
                      value={account.role}
                      disabled={busyUser === account.username}
                      onChange={(event) =>
                        handleRoleChange(
                          account,
                          event.target.value === "admin" ? "admin" : "member",
                        )
                      }
                      className="w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-2 py-1.5 text-xs text-[#f5f5f5] outline-none focus:border-[#c8a55e] sm:w-auto"
                    >
                      <option value="member">Membre</option>
                      <option value="admin">Administrateur</option>
                    </select>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[rgba(255,255,255,0.06)] pt-3">
                    {account.twoFactorEnabled ? (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
                        <Shield className="h-3.5 w-3.5" /> 2FA activée
                      </span>
                    ) : (
                      <span className="text-xs text-[#777777]">
                        2FA non activée
                      </span>
                    )}

                    <div className="ml-auto flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyUser === account.username}
                        onClick={() => openReset(account)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[rgba(255,255,255,0.1)] px-2.5 py-1.5 text-xs text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
                      >
                        <KeyRound className="h-3.5 w-3.5" /> Réinitialiser
                      </button>
                      {account.status === "disabled" ? (
                        <button
                          type="button"
                          disabled={busyUser === account.username}
                          onClick={() => handleToggleStatus(account)}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-40"
                        >
                          <Shield className="h-3.5 w-3.5" /> Réactiver
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            busyUser === account.username ||
                            account.username === currentUser ||
                            account.status === "invited"
                          }
                          onClick={() => handleToggleStatus(account)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[rgba(255,255,255,0.1)] px-2.5 py-1.5 text-xs text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
                        >
                          <ShieldOff className="h-3.5 w-3.5" /> Désactiver
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={
                          busyUser === account.username ||
                          account.username === currentUser
                        }
                        onClick={() => openDelete(account)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Supprimer
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </ModalShell>
      )}

      {modal === "create" && (
        <ModalShell
          title="Créer un compte"
          subtitle="Le compte invité reçoit un lien d'activation à usage unique (24 h)."
          closeDisabled={isCreating}
          onClose={closeModal}
        >
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && <ErrorBanner>{createError}</ErrorBanner>}
            {createNotice && <NoticeBanner>{createNotice}</NoticeBanner>}
            {generatedLink && (
              <LinkBox
                link={generatedLink}
                onCopy={() => void copyLink(generatedLink)}
                copyStatus={copyStatus}
              />
            )}

            <label className="block text-sm text-[#b3b3b3]">
              Identifiant
              <input
                value={newUsername}
                onChange={(event) => setNewUsername(event.target.value)}
                placeholder="pseudo sans e-mail"
                data-autofocus
                required
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              />
            </label>
            <label className="block text-sm text-[#b3b3b3]">
              Nom affiché
              <input
                value={newDisplayName}
                onChange={(event) => setNewDisplayName(event.target.value)}
                placeholder="facultatif"
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              />
            </label>
            <label className="block text-sm text-[#b3b3b3]">
              Mode de création
              <select
                value={newMode}
                onChange={(event) =>
                  setNewMode(
                    event.target.value === "password" ? "password" : "invite",
                  )
                }
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              >
                <option value="invite">Invitation (lien d'activation)</option>
                <option value="password">Mot de passe immédiat</option>
              </select>
            </label>
            {newMode === "password" && (
              <label className="block text-sm text-[#b3b3b3]">
                Mot de passe initial
                <input
                  type="password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  autoComplete="new-password"
                  required
                  className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                />
              </label>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeModal}
                disabled={isCreating}
                className="rounded-lg border border-[rgba(255,255,255,0.1)] px-4 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
              >
                {createFromManage ? "Retour aux comptes" : "Annuler"}
              </button>
              <button
                type="submit"
                disabled={isCreating}
                className="rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
              >
                {isCreating ? "Création…" : "Créer le compte"}
              </button>
            </div>
          </form>
        </ModalShell>
      )}

      {modal === "delete" && deleteTarget && (
        <ModalShell
          title="Supprimer le compte"
          closeDisabled={isDeleting}
          onClose={closeModal}
        >
          <div className="space-y-4">
            {deleteError && <ErrorBanner>{deleteError}</ErrorBanner>}
            <p className="text-sm text-[#b3b3b3]">
              Suppression définitive de{" "}
              <strong className="text-[#f5f5f5]">
                {deleteTarget.username}
              </strong>{" "}
              : toutes ses données serveur et ses clés locales seront purgées.
              Cette action est irréversible.
            </p>
            <label className="block text-sm text-[#b3b3b3]">
              Saisissez « {deleteTarget.username} » pour confirmer
              <input
                value={deleteConfirmation}
                onChange={(event) =>
                  setDeleteConfirmation(event.target.value)
                }
                data-autofocus
                className="mt-1 w-full rounded-lg border border-red-500/30 bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-red-400"
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeModal}
                disabled={isDeleting}
                className="rounded-lg border border-[rgba(255,255,255,0.1)] px-4 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteConfirm()}
                disabled={
                  isDeleting ||
                  deleteConfirmation.trim() !== deleteTarget.username
                }
                className="rounded-lg bg-red-500 px-4 py-2 text-sm font-semibold text-white hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {isDeleting ? "Suppression…" : "Confirmer la suppression"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {modal === "reset" && resetTarget && (
        <ModalShell
          title="Réinitialiser la sécurité"
          closeDisabled={isResetting}
          onClose={closeModal}
        >
          <div className="space-y-4">
            {resetError && <ErrorBanner>{resetError}</ErrorBanner>}
            <p className="text-sm text-[#b3b3b3]">
              Réinitialiser le mot de passe et la 2FA de{" "}
              <strong className="text-[#f5f5f5]">
                {resetTarget.username}
              </strong>{" "}
              ? Ses sessions seront révoquées et un lien de réinitialisation à
              usage unique sera généré.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeModal}
                disabled={isResetting}
                className="rounded-lg border border-[rgba(255,255,255,0.1)] px-4 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void handleResetConfirm()}
                disabled={isResetting}
                className="inline-flex items-center gap-2 rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
              >
                {isResetting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />{" "}
                    Réinitialisation…
                  </>
                ) : (
                  "Réinitialiser"
                )}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {modal === "resetResult" && resetResult && (
        <ModalShell
          title="Lien de réinitialisation"
          subtitle={`Pour ${resetResult.username}`}
          onClose={closeModal}
        >
          <div className="space-y-4">
            <NoticeBanner>
              Lien de réinitialisation généré pour {resetResult.username}. 2FA
              retirée, sessions révoquées.
            </NoticeBanner>
            <LinkBox
              link={resetResult.link}
              onCopy={() => void copyLink(resetResult.link)}
              copyStatus={copyStatus}
            />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f]"
              >
                Retour aux comptes
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </>
  );
};

export default AdminAccountsSettings;
