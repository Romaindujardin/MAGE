import React, { useCallback, useState } from "react";
import { Eye, Loader2, Lock, RefreshCw, Users } from "lucide-react";
import ModalShell, { ErrorBanner, NoticeBanner } from "./SettingsModal";
import { accountTypeLabel } from "./patrimoine/shared";
import {
  MageApiError,
  getAccountShares,
  getHouseholdOverview,
  setAccountShares,
  type HouseholdOverview,
} from "../services/mageApi";

const formatMoney = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: currency || "EUR",
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
};

const HouseholdSettings: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [overview, setOverview] = useState<HouseholdOverview | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<
    Array<{ username: string; displayName: string }>
  >([]);
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const loadOverview = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setOverview(await getHouseholdOverview());
    } catch (err) {
      setError(
        err instanceof MageApiError
          ? err.message
          : "Impossible de charger le tableau de bord du foyer.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  const openModal = () => {
    setError(null);
    setNotice(null);
    setEditingAccountId(null);
    setCandidates([]);
    setSelectedMembers([]);
    setIsOpen(true);
    void loadOverview();
  };

  const closeModal = useCallback(() => {
    if (isSaving) return;
    setIsOpen(false);
    setEditingAccountId(null);
    setCandidates([]);
    setSelectedMembers([]);
    setError(null);
    setNotice(null);
  }, [isSaving]);

  const openSharing = async (accountId: string) => {
    setError(null);
    setNotice(null);
    try {
      const data = await getAccountShares(accountId);
      setCandidates(
        data.members.map((member) => ({
          username: member.username,
          displayName: member.displayName || member.username,
        })),
      );
      setSelectedMembers(data.shares.map((share) => share.memberUsername));
      setEditingAccountId(accountId);
    } catch (err) {
      setError(
        err instanceof MageApiError
          ? err.message
          : "Impossible de charger les partages de ce compte.",
      );
    }
  };

  const toggleMember = (username: string) => {
    setSelectedMembers((previous) =>
      previous.includes(username)
        ? previous.filter((member) => member !== username)
        : [...previous, username],
    );
  };

  const saveSharing = async () => {
    if (!editingAccountId) return;
    setIsSaving(true);
    setError(null);
    setNotice(null);
    try {
      await setAccountShares(editingAccountId, selectedMembers);
      setNotice(
        selectedMembers.length > 0
          ? "Partage en lecture enregistré. Les membres choisis voient ce compte sans pouvoir le modifier."
          : "Ce compte est de nouveau privé.",
      );
      setEditingAccountId(null);
      await loadOverview();
    } catch (err) {
      setError(
        err instanceof MageApiError
          ? err.message
          : "Enregistrement du partage impossible.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className="mb-8 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#111111] p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#c8a55e]/10 text-[#c8a55e]">
              <Users className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-[#f5f5f5]">Foyer</h2>
              <p className="mt-1 text-sm text-[#8a8a8a]">
                Tableau de bord partagé : retrouvez vos comptes et ceux que
                d'autres membres vous partagent en lecture. Vous seul gérez le
                partage de vos comptes.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={openModal}
              className="inline-flex items-center gap-2 rounded-lg bg-[#c8a55e] px-3 py-2 text-sm font-semibold text-[#0a0a0a] hover:bg-[#d6b56f]"
            >
              <Users className="h-4 w-4" /> Ouvrir le foyer
            </button>
          </div>
        </div>
      </div>

      {isOpen && (
        <ModalShell
          title="Tableau de bord du foyer"
          subtitle="Vos comptes restent privés par défaut. Ce tableau de bord agrège uniquement vos comptes et ceux que d'autres membres vous ont explicitement partagés en lecture."
          maxWidth="max-w-3xl"
          closeDisabled={isSaving}
          onClose={closeModal}
        >
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={isLoading}
              className="inline-flex items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-sm text-[#b3b3b3] hover:text-[#f5f5f5] disabled:opacity-40"
            >
              <RefreshCw
                className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`}
              />{" "}
              Rafraîchir
            </button>
          </div>

          <div className="mt-4 space-y-4">
            {error && <ErrorBanner>{error}</ErrorBanner>}
            {notice && <NoticeBanner>{notice}</NoticeBanner>}

            {isLoading ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] px-4 py-8 text-sm text-[#8a8a8a]">
                <Loader2 className="h-4 w-4 animate-spin" /> Chargement du
                foyer…
              </div>
            ) : overview ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {overview.totals.byCurrency.map((total) => (
                    <div
                      key={total.currency}
                      className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] p-5"
                    >
                      <p className="text-xs uppercase tracking-wide text-[#777777]">
                        Total visible ({total.currency})
                      </p>
                      <p className="mt-2 text-2xl font-semibold text-[#f5f5f5]">
                        {formatMoney(total.balance, total.currency)}
                      </p>
                    </div>
                  ))}
                  <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] p-5">
                    <p className="text-xs uppercase tracking-wide text-[#777777]">
                      Comptes visibles
                    </p>
                    <p className="mt-2 text-2xl font-semibold text-[#f5f5f5]">
                      {overview.totals.count}
                    </p>
                    <p className="mt-1 text-xs text-[#8a8a8a]">
                      dont {overview.totals.sharedCount} partagé(s) par un autre
                      membre
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  {overview.accounts.length === 0 ? (
                    <div className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] p-6 text-sm text-[#8a8a8a]">
                      Aucun compte visible. Créez un compte dans Patrimoine ou
                      demandez à un membre de partager un compte avec vous.
                    </div>
                  ) : (
                    overview.accounts.map((account) => (
                      <div
                        key={account.id}
                        className="rounded-xl border border-[rgba(255,255,255,0.08)] bg-[#0f0f0f] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-medium text-[#f5f5f5]">
                                {account.name}
                              </p>
                              {account.access === "shared" ? (
                                <span className="inline-flex items-center gap-1 rounded bg-[#c8a55e]/15 px-2 py-0.5 text-[11px] text-[#e6cf9a]">
                                  <Eye className="h-3 w-3" /> Partagé par{" "}
                                  {account.ownerName} · lecture seule
                                </span>
                              ) : account.shareCount > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded bg-[#c8a55e]/15 px-2 py-0.5 text-[11px] text-[#e6cf9a]">
                                  <Eye className="h-3 w-3" /> Mon compte ·
                                  partagé en lecture avec {account.shareCount}{" "}
                                  membre
                                  {account.shareCount > 1 ? "s" : ""}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded bg-[rgba(255,255,255,0.06)] px-2 py-0.5 text-[11px] text-[#b3b3b3]">
                                  <Lock className="h-3 w-3" /> Mon compte ·
                                  privé
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs text-[#777777]">
                              {accountTypeLabel[account.type] || account.type}
                            </p>
                          </div>
                          <div className="flex w-full items-center justify-between gap-4 sm:w-auto sm:justify-end">
                            <p className="text-base font-semibold text-[#f5f5f5]">
                              {formatMoney(account.balance, account.currency)}
                            </p>
                            {account.access === "owner" && (
                              <button
                                type="button"
                                onClick={() => void openSharing(account.id)}
                                className="rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-1.5 text-xs text-[#b3b3b3] hover:text-[#f5f5f5]"
                              >
                                Gérer le partage
                              </button>
                            )}
                          </div>
                        </div>

                        {editingAccountId === account.id && (
                          <div className="mt-4 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#141414] p-4">
                            <p className="text-sm font-medium text-[#f5f5f5]">
                              Membres autorisés à voir « {account.name} » en
                              lecture
                            </p>
                            <p className="mt-1 text-xs text-[#777777]">
                              Lecture seule : ils ne peuvent ni modifier ni
                              supprimer ce compte, et un administrateur ne
                              contourne pas ce réglage.
                            </p>
                            {candidates.length === 0 ? (
                              <p className="mt-3 text-xs text-[#8a8a8a]">
                                Aucun autre membre actif à qui partager.
                              </p>
                            ) : (
                              <div className="mt-3 flex flex-wrap gap-2">
                                {candidates.map((candidate) => {
                                  const checked = selectedMembers.includes(
                                    candidate.username,
                                  );
                                  return (
                                    <label
                                      key={candidate.username}
                                      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                                        checked
                                          ? "border-[#c8a55e]/60 bg-[#c8a55e]/10 text-[#e6cf9a]"
                                          : "border-[rgba(255,255,255,0.1)] text-[#b3b3b3]"
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          toggleMember(candidate.username)
                                        }
                                        className="accent-[#c8a55e]"
                                      />
                                      {candidate.displayName}
                                      {candidate.displayName !==
                                        candidate.username && (
                                        <span className="text-[#777777]">
                                          ({candidate.username})
                                        </span>
                                      )}
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                            <div className="mt-4 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void saveSharing()}
                                className="rounded-lg bg-[#c8a55e] px-3 py-2 text-xs font-semibold text-[#0a0a0a] hover:bg-[#d6b56f] disabled:opacity-40"
                              >
                                {isSaving
                                  ? "Enregistrement…"
                                  : "Enregistrer le partage"}
                              </button>
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => setEditingAccountId(null)}
                                className="rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-xs text-[#b3b3b3] disabled:opacity-40"
                              >
                                Annuler
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : null}
          </div>
        </ModalShell>
      )}
    </>
  );
};

export default HouseholdSettings;
