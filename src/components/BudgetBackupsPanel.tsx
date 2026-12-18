import React, { useCallback, useEffect, useState } from "react";
import { Archive, Save, Trash2 } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import {
  createBudgetBackup,
  deleteBudgetBackup,
  getBudgetBackups,
  restoreBudgetBackup,
  type BudgetBackup,
  type BudgetBackupSummary,
} from "../services/mageApi";
import { ErrorBanner, NoticeBanner } from "./SettingsModal";
import { clearBudgetScopeLocalCache } from "../utils/budgetHousehold";
import { syncSavingsWithDatabase, flushSavingsWrites } from "../utils/savingsStorage";
import {
  syncTricountWithDatabase,
  flushTricountWrites,
} from "../utils/tricountStorage";

interface BudgetBackupsPanelProps {
  onRestored?: () => void | Promise<void>;
}

const formatBackupDate = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return date.toLocaleString("fr-FR");
  }
};

const plural = (count: number, singular: string, pluralLabel: string) =>
  `${count} ${count > 1 ? pluralLabel : singular}`;

export const formatBackupSummary = (summary: BudgetBackupSummary): string => {
  const parts: string[] = [];
  if (summary.expenses > 0) {
    parts.push(plural(summary.expenses, "dépense", "dépenses"));
  }
  if (summary.incomes > 0) {
    parts.push(plural(summary.incomes, "revenu", "revenus"));
  }
  if (summary.configs > 0) {
    parts.push(plural(summary.configs, "mois configuré", "mois configurés"));
  }
  if (summary.monthlyStrategies > 0) {
    parts.push(
      plural(
        summary.monthlyStrategies,
        "stratégie mensuelle",
        "stratégies mensuelles",
      ),
    );
  }
  if (summary.hasStrategy) {
    parts.push("stratégie d'épargne incluse");
  }
  return parts.join(" · ") || "Budget vide";
};

const REASON_LABELS: Record<string, string> = {
  manual: "Manuelle",
  pre_restore: "Sécurité avant restauration",
  pre_household_create: "Création de foyer",
  pre_household_change: "Changement de foyer",
  pre_migration: "Migration",
};

const reasonLabel = (reason: string): string =>
  REASON_LABELS[reason] || "Automatique";

const BudgetBackupsPanel: React.FC<BudgetBackupsPanelProps> = ({
  onRestored,
}) => {
  const { currentUser } = useUser();
  const [backups, setBackups] = useState<BudgetBackup[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [label, setLabel] = useState("");
  const [busyAction, setBusyAction] = useState<
    "create" | "restore" | "delete" | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    id: string;
    action: "restore" | "delete";
  } | null>(null);

  const loadBackups = useCallback(async () => {
    try {
      const list = await getBudgetBackups();
      setBackups(list);
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible de charger les sauvegardes du budget.",
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    getBudgetBackups()
      .then((list) => {
        if (!cancelled) {
          setBackups(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Impossible de charger les sauvegardes du budget.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyAction) return;
    setBusyAction("create");
    setError(null);
    setNotice(null);
    try {
      await createBudgetBackup(label.trim() || undefined);
      setLabel("");
      await loadBackups();
      setNotice("Sauvegarde enregistrée.");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Impossible d'enregistrer la sauvegarde.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirm = async () => {
    if (!pendingConfirm || busyAction) return;
    const target = pendingConfirm;
    setBusyAction(target.action);
    setError(null);
    setNotice(null);
    try {
      if (target.action === "restore") {
        if (!currentUser) {
          throw new Error("Profil actif introuvable.");
        }
        // Terminer les écritures locales en attente avant de restaurer, pour
        // que la sauvegarde de sécurité capture bien l'état courant.
        await Promise.all([flushSavingsWrites(), flushTricountWrites()]);
        const result = await restoreBudgetBackup(target.id);
        clearBudgetScopeLocalCache(currentUser);
        await Promise.all([
          syncTricountWithDatabase(currentUser),
          syncSavingsWithDatabase(currentUser),
        ]);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event("tricount_data_updated"));
          window.dispatchEvent(new Event("savings_strategy_updated"));
        }
        setNotice(
          result.safetyBackup
            ? "Budget restauré. Une sauvegarde de sécurité de l'état précédent a été créée."
            : "Budget restauré.",
        );
        await loadBackups();
        await onRestored?.();
      } else {
        await deleteBudgetBackup(target.id);
        await loadBackups();
        setNotice("Sauvegarde supprimée.");
      }
      setPendingConfirm(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : target.action === "restore"
            ? "Impossible de restaurer cette sauvegarde."
            : "Impossible de supprimer cette sauvegarde.",
      );
    } finally {
      setBusyAction(null);
    }
  };

  const confirmTarget = pendingConfirm
    ? backups.find((item) => item.id === pendingConfirm.id) || null
    : null;

  return (
    <div className="space-y-4">
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {notice && <NoticeBanner>{notice}</NoticeBanner>}

      <form onSubmit={handleCreate} className="space-y-2">
        <label
          htmlFor="budget-backup-label"
          className="block text-xs font-semibold text-[#f5f5f5]"
        >
          Nom de la sauvegarde (optionnel)
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="budget-backup-label"
            type="text"
            value={label}
            maxLength={80}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Ex : Avant modification du foyer"
            className="input-field flex-1 text-sm"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#c8a55e] px-4 py-2 text-sm font-semibold text-[#0a0a0a] transition hover:bg-[#d4b06a] disabled:opacity-50"
          >
            <Save size={15} />
            {busyAction === "create"
              ? "Enregistrement..."
              : "Enregistrer une sauvegarde"}
          </button>
        </div>
        <p className="text-[11px] text-[#8a8a8a]">
          Capture les dépenses, revenus, configurations mensuelles et la
          stratégie d'épargne de l'espace Budget actif (compte solo ou foyer).
          Une sauvegarde automatique est aussi créée avant une création ou un
          changement de foyer et avant une migration.
        </p>
      </form>

      <div>
        <h3 className="mb-2 text-sm font-semibold text-[#f5f5f5]">
          Sauvegardes disponibles
        </h3>
        {isLoading ? (
          <p className="text-xs text-[#8a8a8a]">Chargement des sauvegardes...</p>
        ) : backups.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[rgba(255,255,255,0.1)] px-4 py-5 text-center">
            <Archive className="mx-auto h-6 w-6 text-[#555555]" />
            <p className="mt-2 text-xs text-[#8a8a8a]">
              Aucune sauvegarde enregistrée pour cet espace Budget.
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {backups.map((backup) => {
              const title =
                backup.label ||
                `Sauvegarde du ${formatBackupDate(backup.createdAt)}`;
              return (
                <li
                  key={backup.id}
                  className="rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#111111] p-3"
                >
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-[#f5f5f5]">
                          {title}
                        </p>
                        <span className="rounded-full border border-[#c8a55e]/30 bg-[#c8a55e]/10 px-2 py-0.5 text-[10px] font-medium text-[#c8a55e]">
                          {reasonLabel(backup.reason)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#8a8a8a]">
                        {formatBackupDate(backup.createdAt)}
                        {backup.createdBy
                          ? ` · par ${backup.createdBy}`
                          : ""}
                      </p>
                      <p className="mt-1 text-xs text-[#a0a0a0]">
                        {formatBackupSummary(backup.summary)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          setPendingConfirm({
                            id: backup.id,
                            action: "restore",
                          })
                        }
                        className="rounded-lg border border-[#c8a55e]/40 px-2.5 py-1 text-xs font-semibold text-[#c8a55e] transition hover:bg-[#c8a55e]/10 disabled:opacity-40"
                      >
                        Restaurer
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          setPendingConfirm({
                            id: backup.id,
                            action: "delete",
                          })
                        }
                        aria-label={`Supprimer la sauvegarde ${title}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[rgba(255,255,255,0.08)] px-2 py-1 text-xs font-medium text-[#8a8a8a] transition hover:border-red-500/40 hover:text-red-300 disabled:opacity-40"
                      >
                        <Trash2 size={13} />
                        Supprimer
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {pendingConfirm && (
        <div
          data-testid="budget-backup-confirm"
          className="rounded-lg border border-[#c8a55e]/30 bg-[#c8a55e]/10 px-4 py-3 text-sm text-[#e6cf9a]"
        >
          <p>
            {pendingConfirm.action === "restore"
              ? "Restaurer cette sauvegarde ? Le budget actuel sera remplacé. Une sauvegarde de sécurité de l'état actuel sera créée automatiquement."
              : "Supprimer définitivement cette sauvegarde ?"}
          </p>
          {confirmTarget && (
            <p className="mt-1 text-xs text-[#b8a87f]">
              {confirmTarget.label ||
                `Sauvegarde du ${formatBackupDate(confirmTarget.createdAt)}`}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleConfirm}
              className="rounded-lg bg-[#c8a55e] px-3 py-1.5 text-xs font-semibold text-[#0a0a0a] transition hover:bg-[#d4b06a] disabled:opacity-50"
            >
              {busyAction === "restore"
                ? "Restauration..."
                : busyAction === "delete"
                  ? "Suppression..."
                  : pendingConfirm.action === "restore"
                    ? "Confirmer la restauration"
                    : "Confirmer la suppression"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setPendingConfirm(null)}
              className="btn btn-secondary text-xs"
            >
              Annuler
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default BudgetBackupsPanel;
