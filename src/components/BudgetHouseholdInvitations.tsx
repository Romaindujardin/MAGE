import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Home, Check, X } from "lucide-react";
import { useUser } from "../contexts/UserContext";
import {
  acceptBudgetHouseholdInvitation,
  declineBudgetHouseholdInvitation,
  type BudgetHouseholdInvitation,
  type BudgetHouseholdState,
} from "../services/mageApi";
import {
  applyBudgetHouseholdState,
  BUDGET_HOUSEHOLD_UPDATED_EVENT,
  getCachedBudgetHouseholdState,
  syncBudgetHousehold,
} from "../utils/budgetHousehold";
import { syncSavingsWithDatabase } from "../utils/savingsStorage";
import { syncTricountWithDatabase } from "../utils/tricountStorage";

const modeLabel = (mode?: string) =>
  mode === "family" ? "Famille" : "Couple";

export interface BudgetHouseholdInvitationsController {
  invitations: BudgetHouseholdInvitation[];
  current: BudgetHouseholdInvitation | null;
  index: number;
  busyId: string | null;
  error: string | null;
  goPrev: () => void;
  goNext: () => void;
  handleAccept: () => Promise<void>;
  handleDecline: () => Promise<void>;
}

/**
 * Charge et met à jour les invitations au foyer. Le contrôleur est partagé
 * entre la sidebar (bureau) et le menu Profil du dock (mobile), qui affiche
 * aussi le compteur dans une pastille.
 */
export const useBudgetHouseholdInvitations =
  (): BudgetHouseholdInvitationsController => {
    const { currentUser } = useUser();
    const [state, setState] = useState<BudgetHouseholdState | null>(() =>
      currentUser ? getCachedBudgetHouseholdState(currentUser) : null,
    );
    const [index, setIndex] = useState(0);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
      if (!currentUser) return;
      const previousId =
        getCachedBudgetHouseholdState(currentUser)?.household?.id || null;
      const next = await syncBudgetHousehold(currentUser);
      const nextId = next?.household?.id || null;
      if (previousId !== nextId) {
        await Promise.all([
          syncSavingsWithDatabase(currentUser),
          syncTricountWithDatabase(currentUser),
        ]);
        window.dispatchEvent(new Event("savings_strategy_updated"));
        window.dispatchEvent(new Event("tricount_data_updated"));
      }
      setState(next);
    }, [currentUser]);

    useEffect(() => {
      if (!currentUser) {
        setState(null);
        return;
      }
      setState(getCachedBudgetHouseholdState(currentUser));
      setIndex(0);
      setError(null);
      void refresh();
      const interval = window.setInterval(() => {
        void refresh();
      }, 30000);
      const handleUpdated = (event: Event) => {
        const detail = (event as CustomEvent).detail;
        if (detail?.username && detail.username !== currentUser) return;
        setState(
          detail?.state ?? getCachedBudgetHouseholdState(currentUser),
        );
      };
      window.addEventListener(BUDGET_HOUSEHOLD_UPDATED_EVENT, handleUpdated);
      return () => {
        window.clearInterval(interval);
        window.removeEventListener(
          BUDGET_HOUSEHOLD_UPDATED_EVENT,
          handleUpdated,
        );
      };
    }, [currentUser, refresh]);

    const invitations = useMemo<BudgetHouseholdInvitation[]>(() => {
      const list = Array.isArray(state?.invitations) ? state.invitations : [];
      return list.filter((invitation) => invitation?.id);
    }, [state]);

    useEffect(() => {
      if (invitations.length === 0) {
        setIndex(0);
      } else if (index >= invitations.length) {
        setIndex(invitations.length - 1);
      }
    }, [invitations.length, index]);

    const current =
      invitations.length > 0
        ? (invitations[Math.min(index, invitations.length - 1)] ?? null)
        : null;

    const handleAccept = async () => {
      if (!currentUser || !current || busyId) return;
      setBusyId(current.id);
      setError(null);
      try {
        const next = await acceptBudgetHouseholdInvitation(current.id);
        applyBudgetHouseholdState(currentUser, next);
        setState(next);
        await Promise.all([
          syncSavingsWithDatabase(currentUser),
          syncTricountWithDatabase(currentUser),
        ]);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Impossible d'accepter l'invitation.",
        );
      } finally {
        setBusyId(null);
      }
    };

    const handleDecline = async () => {
      if (!current || busyId) return;
      setBusyId(current.id);
      setError(null);
      try {
        const next = await declineBudgetHouseholdInvitation(current.id);
        if (currentUser) applyBudgetHouseholdState(currentUser, next);
        setState(next);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Impossible de refuser l'invitation.",
        );
      } finally {
        setBusyId(null);
      }
    };

    const goPrev = () => {
      if (invitations.length === 0) return;
      setIndex(
        (prev) => (prev - 1 + invitations.length) % invitations.length,
      );
    };
    const goNext = () => {
      if (invitations.length === 0) return;
      setIndex((prev) => (prev + 1) % invitations.length);
    };

    return {
      invitations,
      current,
      index,
      busyId,
      error,
      goPrev,
      goNext,
      handleAccept,
      handleDecline,
    };
  };

interface InvitationsViewProps {
  controller: BudgetHouseholdInvitationsController;
  embedded?: boolean;
}

const BudgetHouseholdInvitationsView: React.FC<InvitationsViewProps> = ({
  controller,
  embedded = false,
}) => {
  const {
    invitations,
    current,
    index,
    busyId,
    error,
    goPrev,
    goNext,
    handleAccept,
    handleDecline,
  } = controller;

  if (!current) return null;

  return (
    <div
      className={
        embedded
          ? "border-b border-[rgba(255,255,255,0.08)] bg-[rgba(200,165,94,0.06)] px-3 py-3"
          : "mx-3 mb-2 rounded-xl border border-[rgba(200,165,94,0.35)] bg-[#161616] px-3 py-2.5 shadow-lg"
      }
      data-testid="budget-household-invitations"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#c8a55e]">
          <Home className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">Invitation</span>
        </div>
        {invitations.length > 1 && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={goPrev}
              aria-label="Invitation précédente"
              title="Invitation précédente"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="text-[10px] tabular-nums text-[#8a8a8a]">
              {index + 1}/{invitations.length}
            </span>
            <button
              type="button"
              onClick={goNext}
              aria-label="Invitation suivante"
              title="Invitation suivante"
              className="inline-flex h-5 w-5 items-center justify-center rounded-md text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.06)] hover:text-[#f5f5f5]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div key={current.id} className="animate-bubble-slide">
        <p className="mt-1.5 text-xs leading-snug text-[#d4d4d4]">
          <span className="font-medium text-[#f5f5f5]">
            {current.inviterName || current.invitedBy || "Un compte"}
          </span>{" "}
          t&apos;invite dans son foyer Budget &amp; Stratégie{" "}
          <span className="text-[#c8a55e]">
            {current.householdName ? `« ${current.householdName} » ` : ""}
          </span>
          ({modeLabel(current.mode)}).
        </p>
      </div>

      {error && (
        <p className="mt-1.5 text-[11px] text-red-400" role="alert">
          {error}
        </p>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          onClick={handleAccept}
          disabled={busyId === current.id}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#c8a55e] px-2 py-1.5 text-[11px] font-semibold text-[#0a0a0a] transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Check className="h-3 w-3" />
          Accepter
        </button>
        <button
          type="button"
          onClick={handleDecline}
          disabled={busyId === current.id}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[rgba(255,255,255,0.1)] px-2 py-1.5 text-[11px] font-medium text-[#b0b0b0] transition-colors hover:bg-[rgba(255,255,255,0.05)] hover:text-[#f5f5f5] disabled:opacity-50"
        >
          <X className="h-3 w-3" />
          Refuser
        </button>
      </div>
    </div>
  );
};

const StandaloneBudgetHouseholdInvitations: React.FC<{
  embedded?: boolean;
}> = ({ embedded }) => {
  const controller = useBudgetHouseholdInvitations();
  return (
    <BudgetHouseholdInvitationsView
      controller={controller}
      embedded={embedded}
    />
  );
};

interface BudgetHouseholdInvitationsProps {
  controller?: BudgetHouseholdInvitationsController;
  embedded?: boolean;
}

const BudgetHouseholdInvitations: React.FC<
  BudgetHouseholdInvitationsProps
> = ({ controller, embedded }) => {
  if (controller) {
    return (
      <BudgetHouseholdInvitationsView
        controller={controller}
        embedded={embedded}
      />
    );
  }
  return <StandaloneBudgetHouseholdInvitations embedded={embedded} />;
};

export default BudgetHouseholdInvitations;
