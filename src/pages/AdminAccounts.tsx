import React, { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, RefreshCw, Shield, ShieldOff, Trash2, UserPlus } from "lucide-react";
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

const MobileFieldLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-[#777777] xl:hidden">
    {children}
  </span>
);

const fullActivationUrl = (path: string) =>
  typeof window !== "undefined" && window.location?.origin
    ? `${window.location.origin}${path}`
    : path;

const AdminAccounts: React.FC = () => {
  const { isAdmin, currentUser } = useUser();
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);
  const [busyUser, setBusyUser] = useState<string | null>(null);

  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newMode, setNewMode] = useState<"invite" | "password">("invite");
  const [newPassword, setNewPassword] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const [deletingUsername, setDeletingUsername] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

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

  useEffect(() => {
    if (isAdmin) void loadAccounts();
    else setIsLoading(false);
  }, [isAdmin, loadAccounts]);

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

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setGeneratedLink(null);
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
        setNotice(
          `Compte ${result.account.username} créé. Copiez le lien d'activation et transmettez-le au titulaire.`,
        );
      } else {
        setNotice(`Compte ${result.account.username} créé et actif.`);
      }
      await loadAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Création impossible.");
    } finally {
      setIsCreating(false);
    }
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setNotice("Lien copié dans le presse-papiers.");
    } catch {
      setNotice("Copie impossible : sélectionnez le lien manuellement.");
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

  const handleReset = (account: AdminAccount) => {
    setGeneratedLink(null);
    void runAction(account.username, async () => {
      const result = await resetAdminAccount(account.username);
      const link = fullActivationUrl(result.activationPath);
      setGeneratedLink(link);
      setNotice(
        `Lien de réinitialisation généré pour ${account.username}. 2FA retirée, sessions révoquées.`,
      );
      await loadAccounts();
    });
  };

  const handleDelete = (account: AdminAccount) => {
    if (deleteConfirmation.trim() !== account.username) {
      setError("Saisissez exactement l'identifiant du compte pour confirmer.");
      return;
    }
    void runAction(account.username, async () => {
      await deleteAdminAccount(account.username);
      setDeletingUsername(null);
      setDeleteConfirmation("");
      setNotice(`Compte ${account.username} supprimé (données serveur et clés locales purgées).`);
      await loadAccounts();
    });
  };

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-6">
        <h1 className="text-xl font-semibold text-[#f5f5f5]">Administration des comptes</h1>
        <p className="mt-2 text-sm text-[#8a8a8a]">
          Accès réservé aux administrateurs.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-[#f5f5f5]">Comptes & accès</h1>
          <p className="mt-1 text-sm text-[#8a8a8a]">
            Créez des comptes, gérez les rôles, réinitialisez la sécurité et
            supprimez définitivement un profil.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAccounts()}
          className="inline-flex items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5]"
        >
          <RefreshCw className="h-4 w-4" /> Rafraîchir
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-[#c8a55e]/30 bg-[#c8a55e]/10 px-4 py-3 text-sm text-[#e6cf9a]">
          {notice}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5"
      >
        <h2 className="flex items-center gap-2 text-base font-semibold text-[#f5f5f5]">
          <UserPlus className="h-4 w-4 text-[#c8a55e]" /> Créer un compte
        </h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm text-[#b3b3b3]">
            Identifiant
            <input
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
              placeholder="pseudo sans e-mail"
              className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              required
            />
          </label>
          <label className="text-sm text-[#b3b3b3]">
            Nom affiché
            <input
              value={newDisplayName}
              onChange={(event) => setNewDisplayName(event.target.value)}
              placeholder="facultatif"
              className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
            />
          </label>
          <label className="text-sm text-[#b3b3b3]">
            Mode de création
            <select
              value={newMode}
              onChange={(event) =>
                setNewMode(event.target.value === "password" ? "password" : "invite")
              }
              className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
            >
              <option value="invite">Invitation (lien d'activation)</option>
              <option value="password">Mot de passe immédiat</option>
            </select>
          </label>
          {newMode === "password" && (
            <label className="text-sm text-[#b3b3b3]">
              Mot de passe initial
              <input
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                autoComplete="new-password"
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                required
              />
            </label>
          )}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={isCreating}
            className="rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
          >
            {isCreating ? "Création…" : "Créer le compte"}
          </button>
          <p className="text-xs text-[#777777]">
            Le compte invité ne peut pas se connecter avant d'avoir défini son
            mot de passe via le lien d'activation.
          </p>
        </div>
        {generatedLink && (
          <div className="mt-4 rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] p-3">
            <p className="text-xs text-[#8a8a8a]">Lien à transmettre (usage unique, 24 h) :</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="flex-1 break-all rounded bg-[#191919] px-2 py-1.5 text-xs text-[#e6cf9a]">
                {generatedLink}
              </code>
              <button
                type="button"
                onClick={() => void copyLink(generatedLink)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-1.5 text-xs text-[#f5f5f5]"
              >
                <Copy className="h-3.5 w-3.5" /> Copier
              </button>
            </div>
          </div>
        )}
      </form>

      <div className="overflow-x-auto rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414]">
        <table className="block w-full text-left text-sm xl:table xl:min-w-[760px]">
          <thead className="hidden border-b border-[rgba(255,255,255,0.08)] text-xs uppercase tracking-wide text-[#777777] xl:table-header-group">
            <tr>
              <th className="px-4 py-3">Compte</th>
              <th className="px-4 py-3">Rôle</th>
              <th className="px-4 py-3">Statut</th>
              <th className="px-4 py-3">2FA</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="block xl:table-row-group">
            {isLoading ? (
              <tr className="block xl:table-row">
                <td
                  colSpan={5}
                  className="block px-4 py-6 text-center text-[#8a8a8a] xl:table-cell"
                >
                  Chargement des comptes…
                </td>
              </tr>
            ) : accounts.length === 0 ? (
              <tr className="block xl:table-row">
                <td
                  colSpan={5}
                  className="block px-4 py-6 text-center text-[#8a8a8a] xl:table-cell"
                >
                  Aucun compte.
                </td>
              </tr>
            ) : (
              accounts.map((account) => (
                <React.Fragment key={account.username}>
                  <tr className="grid grid-cols-2 gap-3 border-b border-[rgba(255,255,255,0.05)] p-4 xl:table-row xl:gap-0 xl:p-0">
                    <td className="col-span-2 block min-w-0 xl:table-cell xl:px-4 xl:py-3">
                      <div className="font-medium text-[#f5f5f5]">
                        {account.displayName || account.username}
                        {account.username === currentUser && (
                          <span className="ml-2 rounded bg-[#c8a55e]/15 px-1.5 py-0.5 text-[10px] text-[#c8a55e]">
                            vous
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#777777]">{account.username}</div>
                    </td>
                    <td className="block xl:table-cell xl:px-4 xl:py-3">
                      <MobileFieldLabel>Rôle</MobileFieldLabel>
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
                        className="w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-2 py-1.5 text-xs text-[#f5f5f5] xl:w-auto"
                      >
                        <option value="member">Membre</option>
                        <option value="admin">Administrateur</option>
                      </select>
                    </td>
                    <td className="block xl:table-cell xl:px-4 xl:py-3">
                      <MobileFieldLabel>Statut</MobileFieldLabel>
                      <span
                        className={`inline-block rounded px-2 py-1 text-xs ${
                          account.status === "active"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : account.status === "invited"
                              ? "bg-[#c8a55e]/15 text-[#e6cf9a]"
                              : "bg-red-500/15 text-red-300"
                        }`}
                      >
                        {STATUS_LABELS[account.status] || account.status}
                      </span>
                    </td>
                    <td className="block text-xs xl:table-cell xl:px-4 xl:py-3">
                      <MobileFieldLabel>2FA</MobileFieldLabel>
                      {account.twoFactorEnabled ? (
                        <span className="inline-flex items-center gap-1 text-emerald-300">
                          <Shield className="h-3.5 w-3.5" /> Activée
                        </span>
                      ) : (
                        <span className="text-[#777777]">Non</span>
                      )}
                    </td>
                    <td className="col-span-2 block xl:table-cell xl:px-4 xl:py-3">
                      <MobileFieldLabel>Actions</MobileFieldLabel>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busyUser === account.username}
                          onClick={() => handleReset(account)}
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
                          onClick={() => {
                            setDeletingUsername(
                              deletingUsername === account.username
                                ? null
                                : account.username,
                            );
                            setDeleteConfirmation("");
                            setError(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-xs text-red-300 hover:bg-red-500/10 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Supprimer
                        </button>
                      </div>
                    </td>
                  </tr>
                  {deletingUsername === account.username && (
                    <tr className="block border-b border-[rgba(255,255,255,0.05)] bg-red-500/5 xl:table-row">
                      <td colSpan={5} className="block px-4 py-4 xl:table-cell">
                        <p className="text-sm text-red-200">
                          Suppression définitive de{" "}
                          <strong>{account.username}</strong> : toutes ses
                          données serveur et ses clés locales seront purgées.
                        </p>
                        <div className="mt-3 flex flex-wrap items-end gap-3">
                          <label className="text-xs text-[#b3b3b3]">
                            Saisissez « {account.username} » pour confirmer
                            <input
                              value={deleteConfirmation}
                              onChange={(event) =>
                                setDeleteConfirmation(event.target.value)
                              }
                              className="mt-1 block w-52 rounded-lg border border-red-500/30 bg-[#0f0f0f] px-3 py-1.5 text-sm text-[#f5f5f5] outline-none"
                            />
                          </label>
                          <button
                            type="button"
                            disabled={
                              busyUser === account.username ||
                              deleteConfirmation.trim() !== account.username
                            }
                            onClick={() => handleDelete(account)}
                            className="rounded-lg bg-red-500 px-3 py-2 text-xs font-semibold text-white hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Confirmer la suppression
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeletingUsername(null);
                              setDeleteConfirmation("");
                            }}
                            className="rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-xs text-[#b3b3b3]"
                          >
                            Annuler
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AdminAccounts;
