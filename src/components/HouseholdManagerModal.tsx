import React, { useEffect, useMemo, useState } from "react";
import { Check, Home, Send, Trash2, UserMinus, Users, X } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import {
  cancelBudgetHouseholdInvitation,
  createBudgetHousehold,
  getBudgetHousehold,
  inviteToBudgetHousehold,
  leaveBudgetHousehold,
  removeBudgetHouseholdMember,
  updateBudgetHousehold,
  type BudgetHouseholdState,
} from "../services/mageApi";
import {
  applyBudgetHouseholdState,
  getCachedBudgetHouseholdState,
} from "../utils/budgetHousehold";
import { syncSavingsWithDatabase } from "../utils/savingsStorage";
import { syncTricountWithDatabase } from "../utils/tricountStorage";

interface HouseholdManagerModalProps {
  open: boolean;
  initialMode?: "couple" | "family";
  onClose: () => void;
  onChanged: () => void | Promise<void>;
}

const HouseholdManagerModal: React.FC<HouseholdManagerModalProps> = ({
  open,
  initialMode = "couple",
  onClose,
  onChanged,
}) => {
  const { currentUser, availableUsers } = useUser();
  const [state, setState] = useState<BudgetHouseholdState | null>(() =>
    currentUser ? getCachedBudgetHouseholdState(currentUser) : null,
  );
  const [mode, setMode] = useState<"couple" | "family">(initialMode);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [inviteTarget, setInviteTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setName("");
    setSelected([]);
    setInviteTarget("");
    setError(null);
    if (!currentUser) return;
    setState(getCachedBudgetHouseholdState(currentUser));
    let cancelled = false;
    getBudgetHousehold()
      .then((next) => {
        if (!cancelled) {
          setState(next);
          applyBudgetHouseholdState(currentUser, next);
        }
      })
      .catch(() => {
        // Le cache local reste disponible hors ligne.
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialMode, currentUser]);

  const household = state?.household || null;
  const isOwner = household?.myRole === "owner" || household?.owner === currentUser;
  const memberUsernames = useMemo(
    () =>
      new Set(
        [
          ...(household?.members || []).map((member) => member.username),
          ...(household?.invitations || []).map((inv) => inv.username),
          currentUser,
        ].filter(Boolean),
      ),
    [household, currentUser],
  );

  const availableAccounts = useMemo(() => {
    const accounts = Array.isArray(state?.accounts) ? state.accounts : [];
    const map = new Map<string, string>();
    for (const account of accounts) {
      if (account?.username) {
        map.set(account.username, account.displayName || account.username);
      }
    }
    for (const username of availableUsers || []) {
      if (username && !map.has(username)) map.set(username, username);
    }
    return Array.from(map.entries())
      .filter(([username]) => username !== currentUser)
      .map(([username, displayName]) => ({ username, displayName }));
  }, [state, availableUsers, currentUser]);

  const freeAccounts = useMemo(
    () => availableAccounts.filter((account) => !memberUsernames.has(account.username)),
    [availableAccounts, memberUsernames],
  );

  if (!open) return null;

  const pendingInvitations = household?.invitations || [];
  const totalPendingAndMembers =
    (household?.members?.length || 0) + pendingInvitations.length;

  const runAction = async (
    action: () => Promise<BudgetHouseholdState>,
    options: { syncData?: boolean } = {},
  ) => {
    if (!currentUser) return;
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      applyBudgetHouseholdState(currentUser, next);
      setState(next);
      if (options.syncData) {
        await Promise.all([
          syncSavingsWithDatabase(currentUser),
          syncTricountWithDatabase(currentUser),
        ]);
      }
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Une erreur est survenue.",
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (username: string) => {
    setSelected((prev) => {
      if (prev.includes(username)) return prev.filter((name) => name !== username);
      if (mode === "couple") return [username];
      return [...prev, username];
    });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "couple" && selected.length !== 1) {
      setError("Choisissez exactement un compte à inviter pour le mode Couple.");
      return;
    }
    if (mode === "family" && selected.length < 2) {
      setError("Choisissez au moins deux comptes à inviter pour le mode Famille.");
      return;
    }
    if (currentUser) {
      // Pousser les éventuelles modifications locales avant la copie du foyer.
      await Promise.all([
        syncSavingsWithDatabase(currentUser),
        syncTricountWithDatabase(currentUser),
      ]);
    }
    await runAction(
      () =>
        createBudgetHousehold({
          mode,
          invite: selected,
          name: name.trim() || undefined,
        }),
      { syncData: true },
    );
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteTarget) return;
    await runAction(() => inviteToBudgetHousehold(inviteTarget));
    setInviteTarget("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Gérer le foyer Budget et Stratégie"
    >
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[rgba(255,255,255,0.1)] bg-[#111111] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[rgba(255,255,255,0.08)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Home className="h-4 w-4 text-[#c8a55e]" />
            <h2 className="text-sm font-bold text-[#f5f5f5]">
              {household ? "Gérer le foyer" : "Créer un foyer"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="rounded-lg p-1 text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {!household ? (
            <form onSubmit={handleCreate} className="space-y-4">
              <p className="text-xs leading-relaxed text-[#8a8a8a]">
                Le foyer partage Budget et Stratégie entre comptes réels. Vos
                données solo restent conservées et reviennent si vous quittez
                le foyer.
              </p>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#f5f5f5]">
                  Mode du foyer
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["couple", "family"] as const).map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => {
                        setMode(option);
                        setSelected((prev) =>
                          option === "couple" ? prev.slice(0, 1) : prev,
                        );
                      }}
                      className={`rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                        mode === option
                          ? "border-[#c8a55e] bg-[rgba(200,165,94,0.12)] text-[#f5f5f5]"
                          : "border-[rgba(255,255,255,0.08)] text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.04)]"
                      }`}
                    >
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Users className="h-3.5 w-3.5" />
                        {option === "couple" ? "Couple" : "Famille"}
                      </span>
                      <span className="mt-1 block text-[10px] text-[#777777]">
                        {option === "couple"
                          ? "2 membres maximum"
                          : "3 membres ou plus"}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#f5f5f5]">
                  Nom du foyer (optionnel)
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex : Foyer Martin"
                  className="input-field text-xs"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#f5f5f5]">
                  {mode === "couple"
                    ? "Inviter un compte (1)"
                    : "Inviter des comptes (2 minimum)"}
                </label>
                {freeAccounts.length === 0 ? (
                  <p className="rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#161616] px-3 py-2 text-xs text-[#777777]">
                    Aucun autre compte disponible à inviter.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {freeAccounts.map((account) => {
                      const checked = selected.includes(account.username);
                      return (
                        <button
                          key={account.username}
                          type="button"
                          onClick={() => toggleSelected(account.username)}
                          className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                            checked
                              ? "border-[#c8a55e] bg-[rgba(200,165,94,0.1)] text-[#f5f5f5]"
                              : "border-[rgba(255,255,255,0.06)] text-[#9a9a9a] hover:bg-[rgba(255,255,255,0.04)]"
                          }`}
                        >
                          <span className="min-w-0 truncate">
                            {account.displayName}
                            {account.displayName !== account.username && (
                              <span className="ml-1 text-[10px] text-[#666666]">
                                ({account.username})
                              </span>
                            )}
                          </span>
                          {checked && <Check className="h-3.5 w-3.5 text-[#c8a55e]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {error && (
                <p className="text-xs text-red-400" role="alert">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-[rgba(255,255,255,0.06)] pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="btn btn-secondary text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn btn-primary text-xs disabled:opacity-50"
                >
                  {busy ? "Création..." : "Créer le foyer et inviter"}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#161616] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#f5f5f5]">
                      {household.name || "Foyer Budget & Stratégie"}
                    </p>
                    <p className="text-[11px] text-[#8a8a8a]">
                      {household.mode === "family" ? "Mode Famille" : "Mode Couple"} ·{" "}
                      {household.members.length} membre
                      {household.members.length > 1 ? "s" : ""}
                    </p>
                  </div>
                  <span className="rounded-full border border-[rgba(200,165,94,0.3)] px-2 py-0.5 text-[10px] font-semibold text-[#c8a55e]">
                    {household.mode === "family" ? "Famille" : "Couple"}
                  </span>
                </div>
                {isOwner && household.mode === "couple" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() => updateBudgetHousehold("family"))
                    }
                    className="mt-2 text-[11px] font-semibold text-[#c8a55e] hover:underline disabled:opacity-50"
                  >
                    Passer en mode Famille (3 membres ou plus)
                  </button>
                )}
                {isOwner &&
                  household.mode === "family" &&
                  totalPendingAndMembers <= 2 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runAction(() => updateBudgetHousehold("couple"))
                      }
                      className="mt-2 text-[11px] font-semibold text-[#c8a55e] hover:underline disabled:opacity-50"
                    >
                      Passer en mode Couple (2 membres max)
                    </button>
                  )}
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#777777]">
                  Membres
                </h3>
                <div className="space-y-1.5">
                  {household.members.map((member) => (
                    <div
                      key={member.username}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#161616] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[#f5f5f5]">
                          {member.displayName || member.username}
                          {member.username === currentUser && (
                            <span className="ml-1 text-[10px] text-[#c8a55e]">
                              (moi)
                            </span>
                          )}
                        </p>
                        <p className="text-[10px] text-[#666666]">
                          {member.role === "owner" ? "Hôte" : "Membre"} ·{" "}
                          {member.slotId}
                        </p>
                      </div>
                      {isOwner && member.username !== currentUser && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Retirer ${member.displayName || member.username} du foyer ?`,
                              )
                            ) {
                              void runAction(() =>
                                removeBudgetHouseholdMember(member.username),
                              );
                            }
                          }}
                          title={`Retirer ${member.displayName || member.username}`}
                          className="rounded-lg p-1.5 text-[#777777] hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {pendingInvitations.length > 0 && (
                <div>
                  <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#777777]">
                    Invitations en attente
                  </h3>
                  <div className="space-y-1.5">
                    {pendingInvitations.map((invitation) => (
                      <div
                        key={invitation.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#161616] px-3 py-2 text-xs"
                      >
                        <span className="truncate text-[#b0b0b0]">
                          {invitation.displayName || invitation.username}
                        </span>
                        {isOwner && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction(() =>
                                cancelBudgetHouseholdInvitation(invitation.id),
                              )
                            }
                            className="rounded-lg p-1.5 text-[#777777] hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                            title="Annuler l'invitation"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {isOwner &&
                (household.mode !== "couple" || totalPendingAndMembers < 2) &&
                freeAccounts.length > 0 && (
                  <form onSubmit={handleInvite} className="space-y-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[#777777]">
                      Inviter un compte
                    </h3>
                    <div className="flex gap-2">
                      <select
                        value={inviteTarget}
                        onChange={(e) => setInviteTarget(e.target.value)}
                        className="input-field flex-1 text-xs"
                      >
                        <option value="">Choisir un compte...</option>
                        {freeAccounts.map((account) => (
                          <option key={account.username} value={account.username}>
                            {account.displayName}
                            {account.displayName !== account.username
                              ? ` (${account.username})`
                              : ""}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        disabled={busy || !inviteTarget}
                        className="btn btn-primary inline-flex items-center gap-1 text-xs disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Inviter
                      </button>
                    </div>
                  </form>
                )}

              {error && (
                <p className="text-xs text-red-400" role="alert">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[rgba(255,255,255,0.06)] pt-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    const message =
                      isOwner && household.members.length > 1
                        ? "Quitter le foyer ? La propriété sera transmise au membre le plus ancien."
                        : "Quitter le foyer ? Vous retrouverez vos données Budget et Stratégie personnelles.";
                    if (window.confirm(message)) {
                      void runAction(() => leaveBudgetHousehold(), {
                        syncData: true,
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                  Quitter le foyer
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn btn-secondary text-xs"
                >
                  Fermer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default HouseholdManagerModal;
