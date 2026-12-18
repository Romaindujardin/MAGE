import React, { useCallback, useEffect, useMemo, useState } from "react";
import { HandCoins, Plus, RefreshCw, Trash2, UserPlus, Users } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { formatDate } from "../components/patrimoine/shared";
import {
  MageApiError,
  acceptTricountInvitation,
  addTricountExpense,
  addTricountIncome,
  addTricountSettlement,
  createTricountGroup,
  declineTricountInvitation,
  deleteTricountGroup,
  getTricountExpenses,
  getTricountGroup,
  getTricountGroups,
  getTricountIncomes,
  getTricountInvitations,
  getTricountLegacyMigrations,
  inviteTricountMember,
  removeTricountMember,
  requestTricountLegacyMigration,
  respondTricountLegacyMigration,
  type TricountExpense,
  type TricountGroupDetail,
  type TricountIncome,
  type TricountInvitation,
  type TricountLegacyMigration,
  type TricountSplitMode,
} from "../services/mageApi";

const todayIso = () => new Date().toISOString().slice(0, 10);

const formatMoney = (amount: number) => {
  try {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} €`;
  }
};

const SPLIT_LABELS: Record<TricountSplitMode, string> = {
  equal: "Part égale",
  proportional: "Proportionnelle (poids)",
  fixed: "Montant fixe par membre",
  full: "100 % pour un membre",
};

const TricountGroups: React.FC = () => {
  const { currentUser, availableUsers, getDisplayName } = useUser();
  const otherUsers = useMemo(
    () => availableUsers.filter((username) => username !== currentUser),
    [availableUsers, currentUser],
  );

  const [groups, setGroups] = useState<TricountGroupDetail[]>([]);
  const [invitations, setInvitations] = useState<TricountInvitation[]>([]);
  const [migrations, setMigrations] = useState<TricountLegacyMigration[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TricountGroupDetail | null>(null);
  const [expenses, setExpenses] = useState<TricountExpense[]>([]);
  const [incomes, setIncomes] = useState<TricountIncome[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupMembers, setNewGroupMembers] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);

  const [expenseLabel, setExpenseLabel] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseDate, setExpenseDate] = useState(todayIso());
  const [payerUsername, setPayerUsername] = useState("");
  const [splitMode, setSplitMode] = useState<TricountSplitMode>("equal");
  const [fullTarget, setFullTarget] = useState("");
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [fixedAmounts, setFixedAmounts] = useState<Record<string, string>>({});
  const [isAddingExpense, setIsAddingExpense] = useState(false);

  const [inviteUsername, setInviteUsername] = useState("");
  const [incomeLabel, setIncomeLabel] = useState("");
  const [incomeAmount, setIncomeAmount] = useState("");
  const [incomeBeneficiary, setIncomeBeneficiary] = useState("");
  const [legacyPartner, setLegacyPartner] = useState("");

  const loadLists = useCallback(async () => {
    try {
      const [groupList, invitationList, migrationList] = await Promise.all([
        getTricountGroups(),
        getTricountInvitations(),
        getTricountLegacyMigrations(),
      ]);
      setGroups(groupList);
      setInvitations(invitationList);
      setMigrations(migrationList);
      return groupList;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Chargement de Tricount impossible.",
      );
      return [];
    }
  }, []);

  const loadDetail = useCallback(async (groupId: string) => {
    try {
      const [groupDetail, expenseList, incomeList] = await Promise.all([
        getTricountGroup(groupId),
        getTricountExpenses(groupId),
        getTricountIncomes(groupId),
      ]);
      setDetail(groupDetail);
      setExpenses(expenseList);
      setIncomes(incomeList);
      setPayerUsername((previous) =>
        previous && groupDetail.members.some((m) => m.username === previous)
          ? previous
          : groupDetail.members[0]?.username || currentUser,
      );
      setFullTarget((previous) =>
        previous && groupDetail.members.some((m) => m.username === previous)
          ? previous
          : groupDetail.members[1]?.username ||
            groupDetail.members[0]?.username ||
            currentUser,
      );
      setIncomeBeneficiary((previous) =>
        previous && groupDetail.members.some((m) => m.username === previous)
          ? previous
          : currentUser,
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Chargement du groupe impossible.",
      );
    }
  }, [currentUser]);

  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      setIsLoading(true);
      const groupList = await loadLists();
      if (cancelled) return;
      if (groupList.length > 0) {
        const firstId = groupList[0].group.id;
        setSelectedGroupId(firstId);
        await loadDetail(firstId);
      }
      if (!cancelled) setIsLoading(false);
    };
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadLists, loadDetail]);

  const selectGroup = async (groupId: string) => {
    setSelectedGroupId(groupId);
    setError(null);
    setNotice(null);
    await loadDetail(groupId);
  };

  const run = async (action: () => Promise<string | void>) => {
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
    } catch (err) {
      setError(
        err instanceof MageApiError || err instanceof Error
          ? err.message
          : "Action impossible.",
      );
    }
  };

  const handleCreateGroup = (event: React.FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setIsCreating(true);
      try {
        const created = await createTricountGroup({
          name: newGroupName.trim(),
          members: newGroupMembers,
        });
        setNewGroupName("");
        setNewGroupMembers([]);
        await loadLists();
        setSelectedGroupId(created.group.id);
        await loadDetail(created.group.id);
        return newGroupMembers.length > 0
          ? "Groupe créé. Les membres invités doivent accepter l'invitation."
          : "Groupe créé.";
      } finally {
        setIsCreating(false);
      }
    });
  };

  const handleAddExpense = (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    const amount = Number.parseFloat(expenseAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Montant invalide.");
      return;
    }
    const activeMembers = detail.members.filter((member) => member.status === "active");
    let shares:
      | Array<{ username: string; amount?: number; weight?: number }>
      | undefined;
    if (splitMode === "full") {
      shares = [{ username: fullTarget }];
    } else if (splitMode === "proportional") {
      shares = activeMembers.map((member) => ({
        username: member.username,
        weight: Number.parseFloat(weights[member.username] || "1") || 1,
      }));
    } else if (splitMode === "fixed") {
      shares = activeMembers.map((member) => ({
        username: member.username,
        amountCents: Math.round(
          (Number.parseFloat(fixedAmounts[member.username] || "0") || 0) * 100,
        ),
      }));
    }
    void run(async () => {
      setIsAddingExpense(true);
      try {
        await addTricountExpense(detail.group.id, {
          label: expenseLabel.trim(),
          amount,
          date: expenseDate,
          payerUsername,
          splitMode,
          shares,
        });
        setExpenseLabel("");
        setExpenseAmount("");
        await loadDetail(detail.group.id);
        await loadLists();
        return "Dépense ajoutée.";
      } finally {
        setIsAddingExpense(false);
      }
    });
  };

  const handleSettle = (from: string, to: string, amount: number) => {
    if (!detail) return;
    void run(async () => {
      await addTricountSettlement(detail.group.id, {
        fromUsername: from,
        toUsername: to,
        amount,
        date: todayIso(),
      });
      await loadDetail(detail.group.id);
      await loadLists();
      return "Règlement enregistré.";
    });
  };

  const handleInvite = (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail || !inviteUsername.trim()) return;
    void run(async () => {
      await inviteTricountMember(detail.group.id, inviteUsername.trim());
      setInviteUsername("");
      await loadDetail(detail.group.id);
      return "Invitation envoyée.";
    });
  };

  const handleRespondInvitation = (invitationId: string, accept: boolean) => {
    void run(async () => {
      if (accept) await acceptTricountInvitation(invitationId);
      else await declineTricountInvitation(invitationId);
      const groupList = await loadLists();
      if (accept && groupList.length > 0) {
        const firstId = groupList[0].group.id;
        setSelectedGroupId(firstId);
        await loadDetail(firstId);
      }
      return accept ? "Invitation acceptée." : "Invitation refusée.";
    });
  };

  const handleRemoveMember = (username: string) => {
    if (!detail) return;
    void run(async () => {
      await removeTricountMember(detail.group.id, username);
      await loadLists();
      if (username === currentUser) {
        setDetail(null);
        setSelectedGroupId(null);
      } else {
        await loadDetail(detail.group.id);
      }
      return "Membre retiré du groupe.";
    });
  };

  const handleDeleteGroup = () => {
    if (!detail) return;
    if (!window.confirm(`Supprimer le groupe « ${detail.group.name} » et toutes ses données ?`)) {
      return;
    }
    void run(async () => {
      await deleteTricountGroup(detail.group.id);
      setDetail(null);
      setExpenses([]);
      setIncomes([]);
      setSelectedGroupId(null);
      await loadLists();
      return "Groupe supprimé.";
    });
  };

  const handleAddIncome = (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    const amount = Number.parseFloat(incomeAmount.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Montant de revenu invalide.");
      return;
    }
    void run(async () => {
      await addTricountIncome(detail.group.id, {
        label: incomeLabel.trim(),
        amount,
        date: todayIso(),
        beneficiaryUsername: incomeBeneficiary || currentUser,
      });
      setIncomeLabel("");
      setIncomeAmount("");
      await loadDetail(detail.group.id);
      return "Revenu ajouté.";
    });
  };

  const handleRequestLegacy = (event: React.FormEvent) => {
    event.preventDefault();
    if (!legacyPartner) return;
    void run(async () => {
      await requestTricountLegacyMigration(legacyPartner, "Foyer");
      await loadLists();
      return "Demande envoyée. La migration attend le consentement des deux profils.";
    });
  };

  const handleRespondLegacy = (migrationId: string, accept: boolean) => {
    void run(async () => {
      await respondTricountLegacyMigration(migrationId, accept);
      const groupList = await loadLists();
      if (accept && groupList.length > 0) {
        const migrated = groupList.find((g) => g.group.name === "Foyer") || groupList[0];
        setSelectedGroupId(migrated.group.id);
        await loadDetail(migrated.group.id);
      }
      return accept ? "Migration acceptée." : "Migration refusée.";
    });
  };

  const activeMembers = detail
    ? detail.members.filter((member) => member.status === "active")
    : [];
  const isOwner = detail?.members.some(
    (member) => member.username === currentUser && member.role === "owner",
  );
  const incomingMigrations = migrations.filter(
    (migration) =>
      migration.partner === currentUser && migration.status === "pending",
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold text-[#f5f5f5]">
            <HandCoins className="h-6 w-6 text-[#c8a55e]" /> Tricount par groupe
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-[#8a8a8a]">
            Groupes solo, couple, 3 membres ou plus : dépenses, revenus, parts
            configurables, soldes et règlements. Chaque membre doit accepter
            l'invitation pour rejoindre un groupe.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void run(async () => {
            const groupList = await loadLists();
            if (selectedGroupId && groupList.some((g) => g.group.id === selectedGroupId)) {
              await loadDetail(selectedGroupId);
            }
          })}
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

      {invitations.length > 0 && (
        <section className="rounded-xl border border-[#c8a55e]/30 bg-[#141414] p-4">
          <h2 className="text-sm font-semibold text-[#f5f5f5]">
            Invitations reçues
          </h2>
          <div className="mt-3 space-y-2">
            {invitations.map((invitation) => (
              <div
                key={invitation.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] px-3 py-2"
              >
                <p className="text-sm text-[#d0d0d0]">
                  <strong>{invitation.groupName}</strong> — invité par{" "}
                  {invitation.inviterName || invitation.invitedBy}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleRespondInvitation(invitation.id, true)}
                    className="rounded-lg bg-[#c8a55e] px-3 py-1.5 text-xs font-semibold text-[#0a0a0a]"
                  >
                    Accepter
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondInvitation(invitation.id, false)}
                    className="rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-1.5 text-xs text-[#b3b3b3]"
                  >
                    Refuser
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <form
            onSubmit={handleCreateGroup}
            className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-4"
          >
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f5f5f5]">
              <Plus className="h-4 w-4 text-[#c8a55e]" /> Nouveau groupe
            </h2>
            <label className="mt-3 block text-xs text-[#b3b3b3]">
              Nom du groupe
              <input
                value={newGroupName}
                onChange={(event) => setNewGroupName(event.target.value)}
                placeholder="Solo, Couple, Coloc…"
                required
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
              />
            </label>
            {otherUsers.length > 0 && (
              <div className="mt-3">
                <p className="text-xs text-[#b3b3b3]">
                  Inviter des membres (facultatif)
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {otherUsers.map((username) => {
                    const checked = newGroupMembers.includes(username);
                    return (
                      <label
                        key={username}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                          checked
                            ? "border-[#c8a55e]/60 bg-[#c8a55e]/10 text-[#e6cf9a]"
                            : "border-[rgba(255,255,255,0.1)] text-[#b3b3b3]"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setNewGroupMembers((previous) =>
                              previous.includes(username)
                                ? previous.filter((u) => u !== username)
                                : [...previous, username],
                            )
                          }
                          className="accent-[#c8a55e]"
                        />
                        {getDisplayName(username)}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            <button
              type="submit"
              disabled={isCreating || !newGroupName.trim()}
              className="mt-4 w-full rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
            >
              {isCreating ? "Création…" : "Créer le groupe"}
            </button>
          </form>

          <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f5f5f5]">
              <Users className="h-4 w-4 text-[#c8a55e]" /> Mes groupes
            </h2>
            <div className="mt-3 space-y-2">
              {isLoading ? (
                <p className="text-xs text-[#8a8a8a]">Chargement…</p>
              ) : groups.length === 0 ? (
                <p className="text-xs text-[#8a8a8a]">
                  Aucun groupe pour le moment.
                </p>
              ) : (
                groups.map((group) => (
                  <button
                    key={group.group.id}
                    type="button"
                    onClick={() => void selectGroup(group.group.id)}
                    className={`w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                      selectedGroupId === group.group.id
                        ? "border-[#c8a55e]/60 bg-[#c8a55e]/10 text-[#e6cf9a]"
                        : "border-[rgba(255,255,255,0.08)] text-[#b3b3b3] hover:text-[#f5f5f5]"
                    }`}
                  >
                    <span className="block font-medium">{group.group.name}</span>
                    <span className="text-xs text-[#777777]">
                      {group.memberCount ?? group.members.length} membre(s)
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          <form
            onSubmit={handleRequestLegacy}
            className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-4"
          >
            <h2 className="text-sm font-semibold text-[#f5f5f5]">
              Migrer les anciennes données de couple
            </h2>
            <p className="mt-1 text-xs text-[#777777]">
              La migration n'a lieu qu'après le consentement des deux profils.
            </p>
            <label className="mt-3 block text-xs text-[#b3b3b3]">
              Partenaire
              <select
                value={legacyPartner}
                onChange={(event) => setLegacyPartner(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
              >
                <option value="">Choisir un membre</option>
                {otherUsers.map((username) => (
                  <option key={username} value={username}>
                    {getDisplayName(username)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              disabled={!legacyPartner}
              className="mt-3 w-full rounded-lg border border-[rgba(255,255,255,0.12)] px-3 py-2 text-xs text-[#d0d0d0] hover:border-[#c8a55e]/50 disabled:opacity-40"
            >
              Demander la migration
            </button>
            {incomingMigrations.length > 0 && (
              <div className="mt-3 space-y-2">
                {incomingMigrations.map((migration) => (
                  <div
                    key={migration.id}
                    className="rounded-lg border border-[#c8a55e]/30 bg-[#0f0f0f] p-3"
                  >
                    <p className="text-xs text-[#d0d0d0]">
                      {getDisplayName(migration.requester)} demande à migrer les
                      données de couple vers « {migration.groupName} ».
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleRespondLegacy(migration.id, true)}
                        className="rounded-lg bg-[#c8a55e] px-2.5 py-1.5 text-xs font-semibold text-[#0a0a0a]"
                      >
                        Accepter
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRespondLegacy(migration.id, false)}
                        className="rounded-lg border border-[rgba(255,255,255,0.1)] px-2.5 py-1.5 text-xs text-[#b3b3b3]"
                      >
                        Refuser
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {migrations.some((migration) => migration.status === "accepted") && (
              <p className="mt-3 text-xs text-emerald-300">
                Migration de couple acceptée et effectuée.
              </p>
            )}
            {migrations.some(
              (migration) =>
                migration.status === "pending" && migration.requester === currentUser,
            ) && (
              <p className="mt-3 text-xs text-[#d6b56f]">
                Demande envoyée : en attente du consentement de votre partenaire.
              </p>
            )}
          </form>
        </div>

        <div className="space-y-4">
          {!detail ? (
            <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-6 text-sm text-[#8a8a8a]">
              Sélectionnez un groupe ou créez-en un pour gérer les dépenses,
              les soldes et les règlements.
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#f5f5f5]">
                      {detail.group.name}
                    </h2>
                    <p className="mt-1 text-xs text-[#777777]">
                      {activeMembers.length} membre(s) actif(s)
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {detail.myRole !== "owner" && detail.group.createdBy !== currentUser && (
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(currentUser)}
                        className="rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-1.5 text-xs text-[#b3b3b3]"
                      >
                        Quitter le groupe
                      </button>
                    )}
                    {isOwner && (
                      <button
                        type="button"
                        onClick={handleDeleteGroup}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs text-red-300 hover:bg-red-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Supprimer le groupe
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {detail.members.map((member) => (
                    <span
                      key={member.username}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                        member.status === "active"
                          ? "border-[rgba(255,255,255,0.1)] text-[#d0d0d0]"
                          : "border-[#c8a55e]/30 text-[#d6b56f]"
                      }`}
                    >
                      {member.displayName}
                      {member.role === "owner" ? " · créateur" : ""}
                      {member.status !== "active" ? " · invitation en attente" : ""}
                      {isOwner && member.username !== currentUser && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(member.username)}
                          aria-label={`Retirer ${member.username}`}
                          className="ml-1 text-[#777777] hover:text-red-300"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                  {detail.invitations.map((invitation) => (
                    <span
                      key={invitation.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#c8a55e]/30 px-2.5 py-1.5 text-xs text-[#d6b56f]"
                    >
                      {getDisplayName(invitation.username)} · invitation en attente
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(invitation.username)}
                          aria-label={`Retirer ${invitation.username}`}
                          className="ml-1 text-[#777777] hover:text-red-300"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                {isOwner && (
                  <form
                    onSubmit={handleInvite}
                    className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap"
                  >
                    <input
                      value={inviteUsername}
                      onChange={(event) => setInviteUsername(event.target.value)}
                      placeholder="Identifiant du membre à inviter"
                      list="tricount-invite-candidates"
                      className="w-full flex-1 rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e] sm:w-auto sm:min-w-[200px]"
                    />
                    <datalist id="tricount-invite-candidates">
                      {otherUsers.map((username) => (
                        <option key={username} value={username} />
                      ))}
                    </datalist>
                    <button
                      type="submit"
                      disabled={!inviteUsername.trim()}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[rgba(255,255,255,0.12)] px-3 py-2 text-xs text-[#d0d0d0] disabled:opacity-40 sm:w-auto"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> Inviter
                    </button>
                  </form>
                )}
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5">
                  <h3 className="text-sm font-semibold text-[#f5f5f5]">Soldes par membre</h3>
                  <div className="mt-3 space-y-2">
                    {detail.balances.map((balance) => (
                      <div
                        key={balance.username}
                        className="flex items-center justify-between text-sm"
                      >
                        <span className="text-[#b3b3b3]">
                          {getDisplayName(balance.username)}
                        </span>
                        <span
                          className={
                            balance.balanceCents > 0
                              ? "text-emerald-300"
                              : balance.balanceCents < 0
                                ? "text-red-300"
                                : "text-[#8a8a8a]"
                          }
                        >
                          {formatMoney(balance.balance)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5">
                  <h3 className="text-sm font-semibold text-[#f5f5f5]">
                    Règlements suggérés
                  </h3>
                  {detail.settlements.length === 0 ? (
                    <p className="mt-3 text-xs text-[#8a8a8a]">
                      Aucun règlement nécessaire : les comptes sont équilibrés.
                    </p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {detail.settlements.map((settlement, index) => (
                        <div
                          key={`${settlement.from}-${settlement.to}-${index}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] px-3 py-2 text-xs"
                        >
                          <span className="text-[#d0d0d0]">
                            {getDisplayName(settlement.from)} →{" "}
                            {getDisplayName(settlement.to)} :{" "}
                            <strong>{formatMoney(settlement.amount)}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleSettle(
                                settlement.from,
                                settlement.to,
                                settlement.amount,
                              )
                            }
                            className="rounded-lg border border-[#c8a55e]/40 px-2.5 py-1 text-[#e6cf9a]"
                          >
                            Marquer réglé
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <form
                onSubmit={handleAddExpense}
                className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5"
              >
                <h3 className="text-sm font-semibold text-[#f5f5f5]">
                  Ajouter une dépense
                </h3>
                <div className="mt-3 grid gap-3 md:grid-cols-2 2xl:grid-cols-4">
                  <label className="text-xs text-[#b3b3b3] md:col-span-2">
                    Libellé
                    <input
                      value={expenseLabel}
                      onChange={(event) => setExpenseLabel(event.target.value)}
                      placeholder="Courses, loyer…"
                      required
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                    />
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Montant (€)
                    <input
                      value={expenseAmount}
                      onChange={(event) => setExpenseAmount(event.target.value)}
                      inputMode="decimal"
                      placeholder="42,50"
                      required
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                    />
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Date
                    <input
                      type="date"
                      value={expenseDate}
                      onChange={(event) => setExpenseDate(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5] outline-none focus:border-[#c8a55e]"
                    />
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Payeur
                    <select
                      value={payerUsername}
                      onChange={(event) => setPayerUsername(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                    >
                      {activeMembers.map((member) => (
                        <option key={member.username} value={member.username}>
                          {member.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Répartition
                    <select
                      value={splitMode}
                      onChange={(event) =>
                        setSplitMode(event.target.value as TricountSplitMode)
                      }
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                    >
                      {(Object.keys(SPLIT_LABELS) as TricountSplitMode[]).map((mode) => (
                        <option key={mode} value={mode}>
                          {SPLIT_LABELS[mode]}
                        </option>
                      ))}
                    </select>
                  </label>
                  {splitMode === "full" && (
                    <label className="text-xs text-[#b3b3b3]">
                      Bénéficiaire (100 %)
                      <select
                        value={fullTarget}
                        onChange={(event) => setFullTarget(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                      >
                        {activeMembers.map((member) => (
                          <option key={member.username} value={member.username}>
                            {member.displayName}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                {splitMode === "proportional" && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 2xl:grid-cols-4">
                    {activeMembers.map((member) => (
                      <label key={member.username} className="text-xs text-[#b3b3b3]">
                        Poids {member.displayName}
                        <input
                          value={weights[member.username] ?? "1"}
                          onChange={(event) =>
                            setWeights((previous) => ({
                              ...previous,
                              [member.username]: event.target.value,
                            }))
                          }
                          inputMode="decimal"
                          className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-1.5 text-sm text-[#f5f5f5]"
                        />
                      </label>
                    ))}
                  </div>
                )}
                {splitMode === "fixed" && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 2xl:grid-cols-4">
                    {activeMembers.map((member) => (
                      <label key={member.username} className="text-xs text-[#b3b3b3]">
                        Part de {member.displayName} (€)
                        <input
                          value={fixedAmounts[member.username] ?? ""}
                          onChange={(event) =>
                            setFixedAmounts((previous) => ({
                              ...previous,
                              [member.username]: event.target.value,
                            }))
                          }
                          inputMode="decimal"
                          placeholder="0"
                          className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-1.5 text-sm text-[#f5f5f5]"
                        />
                      </label>
                    ))}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={isAddingExpense || activeMembers.length === 0}
                  className="mt-4 rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
                >
                  {isAddingExpense ? "Ajout…" : "Ajouter la dépense"}
                </button>
              </form>

              <form
                onSubmit={handleAddIncome}
                className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5"
              >
                <h3 className="text-sm font-semibold text-[#f5f5f5]">
                  Ajouter un revenu au groupe
                </h3>
                <div className="mt-3 grid gap-3 md:grid-cols-3">
                  <label className="text-xs text-[#b3b3b3]">
                    Libellé
                    <input
                      value={incomeLabel}
                      onChange={(event) => setIncomeLabel(event.target.value)}
                      placeholder="Salaire, prime…"
                      required
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                    />
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Montant (€)
                    <input
                      value={incomeAmount}
                      onChange={(event) => setIncomeAmount(event.target.value)}
                      inputMode="decimal"
                      required
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                    />
                  </label>
                  <label className="text-xs text-[#b3b3b3]">
                    Bénéficiaire
                    <select
                      value={incomeBeneficiary || currentUser}
                      onChange={(event) => setIncomeBeneficiary(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-[rgba(255,255,255,0.1)] bg-[#0f0f0f] px-3 py-2 text-sm text-[#f5f5f5]"
                    >
                      {activeMembers.map((member) => (
                        <option key={member.username} value={member.username}>
                          {member.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  type="submit"
                  className="mt-3 rounded-lg border border-[rgba(255,255,255,0.12)] px-3 py-2 text-xs text-[#d0d0d0] hover:border-[#c8a55e]/50"
                >
                  Ajouter le revenu
                </button>
              </form>

              <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#141414] p-5">
                <h3 className="text-sm font-semibold text-[#f5f5f5]">
                  Dépenses et règlements
                </h3>
                {expenses.length === 0 ? (
                  <p className="mt-3 text-xs text-[#8a8a8a]">
                    Aucune dépense dans ce groupe.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {expenses.map((expense) => (
                      <div
                        key={expense.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#0f0f0f] px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="text-sm text-[#e5e5e5]">
                            {expense.label}
                            {expense.source === "settlement" && (
                              <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                règlement
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[#777777]">
                            {formatDate(expense.date)} · payé par{" "}
                            {getDisplayName(expense.payerUsername)} ·{" "}
                            {SPLIT_LABELS[expense.splitMode] || expense.splitMode}
                          </p>
                        </div>
                        <span className="font-medium text-[#f5f5f5]">
                          {formatMoney(expense.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {incomes.length > 0 && (
                  <>
                    <h3 className="mt-5 text-sm font-semibold text-[#f5f5f5]">
                      Revenus du groupe
                    </h3>
                    <div className="mt-2 space-y-2">
                      {incomes.map((income) => (
                        <div
                          key={income.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#0f0f0f] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-sm text-[#e5e5e5]">
                              {income.label}
                            </p>
                            <p className="mt-0.5 text-[#777777]">
                              {formatDate(income.date)} ·{" "}
                              {getDisplayName(income.beneficiaryUsername)}
                            </p>
                          </div>
                          <span className="font-medium text-emerald-300">
                            +{formatMoney(income.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default TricountGroups;
