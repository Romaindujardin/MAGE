import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Building2,
  CreditCard,
  Landmark,
  RefreshCw,
  ShieldCheck,
  Wallet2,
  User,
} from "lucide-react";
import { useUser } from "../contexts/UserContext";
import { useCurrency } from "../contexts/CurrencyContext";
import type {
  Connection,
  Holding,
  IntegrationStatus,
  Overview,
} from "../types/mage";
import {
  getAllHoldings,
  getConnections,
  getOverview,
} from "../services/mageApi";
import {
  Button,
  Card,
  ErrorBanner,
  FxWarning,
  Spinner,
  SuccessBanner,
  cn,
  formatEur,
  formatPercent,
} from "../components/patrimoine/shared";
import AccountsTab from "../components/patrimoine/AccountsTab";
import CryptoTab from "../components/patrimoine/CryptoTab";
import ConnectionsTab from "../components/patrimoine/ConnectionsTab";
import RealEstateTab from "../components/patrimoine/RealEstateTab";
import { ownerShareRatio } from "../utils/ownershipShare";
import LoansTab from "../components/patrimoine/LoansTab";
import { Coins } from "lucide-react";

type TabKey = "accounts" | "crypto" | "connections" | "realestate" | "loans";

type Notice = { kind: "success" | "error"; message: string } | null;

const fxRateToEur = (
  fxRates: Record<string, number> | undefined,
  currency?: string | null,
): number => {
  const code = String(currency || "EUR").toUpperCase();
  if (code === "EUR") return 1;
  const rate = Number(fxRates?.[code]);
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
};

const TABS: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
  { key: "accounts", label: "Comptes", icon: <Wallet2 className="h-3.5 w-3.5" /> },
  { key: "crypto", label: "Crypto", icon: <Coins className="h-3.5 w-3.5" /> },
  { key: "connections", label: "Connexions", icon: <Landmark className="h-3.5 w-3.5" /> },
  { key: "realestate", label: "Immobilier", icon: <Building2 className="h-3.5 w-3.5" /> },
  { key: "loans", label: "Prêts", icon: <CreditCard className="h-3.5 w-3.5" /> },
];

const Patrimoine: React.FC = () => {
  const { currentUser } = useUser();
  useCurrency();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<TabKey>("accounts");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<Notice>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    const results = await Promise.allSettled([
      getOverview(currentUser),
      getConnections(currentUser),
      getAllHoldings(currentUser),
    ]);
    const [overviewResult, connectionsResult, holdingsResult] = results;

    if (overviewResult.status === "fulfilled") {
      setOverview(overviewResult.value);
    } else {
      setError(
        overviewResult.reason instanceof Error
          ? overviewResult.reason.message
          : "Impossible de charger la synthèse patrimoine.",
      );
    }
    if (connectionsResult.status === "fulfilled") {
      setConnections(connectionsResult.value.connections);
      setStatus(connectionsResult.value.status);
    }
    if (holdingsResult.status === "fulfilled") {
      setHoldings(holdingsResult.value);
    }
    setLoading(false);
  }, [currentUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const navigate = useNavigate();

  useEffect(() => {
    const rawTab = searchParams.get("tab");
    if (rawTab === "market") {
      navigate("/market", { replace: true });
      return;
    }
    const tabParam = rawTab as TabKey | null;
    if (tabParam && ["accounts", "crypto", "connections", "realestate", "loans"].includes(tabParam)) {
      setTab(tabParam);
    }
    const connection = searchParams.get("connection");
    if (!connection) return;
    const message = searchParams.get("message");
    setTab("connections");
    if (connection === "success") {
      setNotice({ kind: "success", message: "Connexion bancaire réussie et comptes synchronisés." });
    } else if (connection === "pending") {
      setNotice({
        kind: "success",
        message:
          "Autorisation acceptée. La banque n'a pas encore renvoyé les comptes : réessayez la synchronisation dans quelques instants.",
      });
    } else if (connection === "error") {
      setNotice({ kind: "error", message: message || "La connexion bancaire a échoué." });
    }
    const next = new URLSearchParams(searchParams);
    next.delete("connection");
    next.delete("message");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const myShare = overview?.perOwner
    ? overview.perOwner[currentUser] ?? 0
    : null;
  const hasOwnershipSplit = useMemo(() => {
    if (!overview) return false;
    return overview.accounts.some(
      (account) =>
        (account.ownerships || []).length > 0 ||
        Boolean(account.userId && account.userId !== currentUser),
    );
  }, [overview, currentUser]);
  // Part du profil dans chaque compte : sert à pondérer les biens et prêts liés.
  const accountShares = useMemo(() => {
    const map: Record<string, number> = {};
    for (const account of overview?.accounts || []) {
      map[account.id] = ownerShareRatio(
        account.ownerships,
        currentUser,
        account.userId,
      );
    }
    return map;
  }, [overview, currentUser]);
  // Totaux du profil : dès qu'une part de propriété ou un compte d'un autre
  // profil existe, les cartes et la répartition par enveloppe sont pondérées
  // comme les onglets et le Dashboard (FE-01).
  const summary = useMemo(() => {
    if (!overview) {
      return {
        totals: { assets: 0, debts: 0, netWorth: 0 },
        byType: {} as Overview["byType"],
      };
    }
    if (!hasOwnershipSplit) {
      return { totals: overview.totals, byType: overview.byType };
    }
    const fxRates = overview.fx?.rates;
    let assets = 0;
    let debts = 0;
    const byType: Overview["byType"] = {};
    for (const account of overview.accounts) {
      const rate = fxRateToEur(fxRates, account.currency);
      const holdingsValue = (account.holdings || []).reduce(
        (sum, holding) =>
          sum +
          (holding.quantity || 0) *
            (holding.price || 0) *
            fxRateToEur(fxRates, holding.currency || account.currency),
        0,
      );
      const isInvestment = [
        "PEA",
        "SECURITIES",
        "CRYPTO",
        "EMPLOYEE_SAVINGS",
      ].includes(account.type);
      const value =
        isInvestment && account.cashBalance != null
          ? (account.cashBalance || 0) * rate + holdingsValue
          : (account.balance || 0) * rate;
      // Même arrondi que distributeValue côté serveur : chaque part est
      // arrondie au centime par compte.
      const weighted =
        Math.round(value * (accountShares[account.id] ?? 1) * 100) / 100;
      if (account.type === "LOAN" || weighted < 0) {
        debts += Math.abs(weighted);
      } else {
        assets += weighted;
      }
      byType[account.type] = (byType[account.type] || 0) + weighted;
    }
    return {
      totals: {
        assets: Math.round(assets * 100) / 100,
        debts: Math.round(debts * 100) / 100,
        netWorth: Math.round((assets - debts) * 100) / 100,
      },
      byType,
    };
  }, [overview, hasOwnershipSplit, accountShares]);
  const totals = summary.totals;
  // Avec des parts, la part affichée vient du même calcul que les cartes
  // au-dessus (arrondi par compte identique à perOwner côté serveur).
  const maPart = hasOwnershipSplit ? totals.netWorth : myShare ?? totals.netWorth;

  const notify = (kind: "success" | "error", message: string) => {
    setNotice({ kind, message });
  };

  if (loading && !overview) {
    return (
      <div className="rounded-xl border border-[rgba(255,255,255,0.07)] bg-[#111111]">
        <Spinner label="Chargement du patrimoine…" />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* En-tête Principal */}
      <div className="flex items-start justify-between gap-3 border-b border-[rgba(255,255,255,0.06)] pb-4 sm:flex-row sm:items-center sm:gap-4 sm:pb-5">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
            <h1 className="text-2xl md:text-3xl font-bold text-[#f5f5f5]">
              Patrimoine
            </h1>
            <span className="inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-[rgba(255,255,255,0.08)] bg-[rgba(255,255,255,0.05)] px-2.5 py-0.5 text-[11px] font-medium text-[#a3a3a3] sm:text-xs">
              <User className="w-3.5 h-3.5 shrink-0 text-[#c8a55e]" /> <span className="truncate">Profil de {currentUser}</span>
            </span>
          </div>
          <p className="mt-1 hidden text-sm text-[#8a8a8a] sm:block">
            Vue consolidée de vos comptes bancaires, investissements, crypto, biens immobiliers et emprunts.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 self-start sm:self-center">
          <Button onClick={() => void loadAll()} loading={loading} aria-label="Actualiser" title="Actualiser">
            <RefreshCw className="h-4 w-4" /> <span className="hidden sm:inline">Actualiser</span>
          </Button>
        </div>
      </div>

      {notice && (
        <div>
          {notice.kind === "success" ? (
            <SuccessBanner message={notice.message} onClose={() => setNotice(null)} />
          ) : (
            <ErrorBanner message={notice.message} onClose={() => setNotice(null)} />
          )}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[rgba(239,68,68,0.25)] bg-[rgba(239,68,68,0.06)] p-4">
          <p className="text-sm font-medium text-[#fca5a5]">Serveur patrimoine indisponible</p>
          <p className="mt-1 text-xs text-[#d4a0a0]">{error}</p>
          <p className="mt-2 text-[11px] text-[#8a8a8a]">
            Vérifiez que le serveur local est démarré (<code>npm run server</code>) et que le
            schéma a bien été initialisé. Les autres pages de l'application ne sont pas affectées.
          </p>
        </div>
      )}

      <FxWarning currencies={overview?.fx?.missing} />

      {/* Cartes de synthèse */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <Card className="flex flex-col justify-between p-3 sm:p-4">
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-wide text-[#6a6a6a] sm:text-[11px]">Patrimoine net</p>
            <Wallet2 className="h-4 w-4 text-[#c8a55e]" />
          </div>
          <p
            className={cn(
              "mt-1 text-lg font-semibold tabular-nums sm:text-xl",
              totals.netWorth >= 0 ? "text-[#f5f5f5]" : "text-[#f87171]",
            )}
          >
            {formatEur(totals.netWorth)}
          </p>
          <p className="mt-0.5 text-[9px] leading-tight text-[#6a6a6a] sm:text-[10px]">
            Actifs {formatEur(totals.assets, { compact: true })} · dettes{" "}
            {formatEur(totals.debts, { compact: true })}
          </p>
        </Card>
        <Card className="flex flex-col justify-between p-3 sm:p-4">
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-wide text-[#6a6a6a] sm:text-[11px]">Actifs</p>
            <Landmark className="h-4 w-4 text-[#34d399]" />
          </div>
          <p className="mt-1 text-lg font-semibold tabular-nums sm:text-xl text-[#f5f5f5]">
            {formatEur(totals.assets)}
          </p>
          <p className="mt-0.5 text-[10px] leading-tight text-[#6a6a6a]">
            {overview?.counts.accounts ?? 0} compte(s) · {overview?.counts.properties ?? 0} bien(s)
          </p>
        </Card>
        <Card className="flex flex-col justify-between p-3 sm:p-4">
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-wide text-[#6a6a6a] sm:text-[11px]">Dettes</p>
            <CreditCard className="h-4 w-4 text-[#f87171]" />
          </div>
          <p className="mt-1 text-lg font-semibold tabular-nums sm:text-xl text-[#f87171]">
            {formatEur(totals.debts)}
          </p>
          <p className="mt-0.5 text-[10px] leading-tight text-[#6a6a6a]">
            {overview?.counts.loans ?? 0} prêt(s) suivi(s)
          </p>
        </Card>
        <Card className="flex flex-col justify-between p-3 sm:p-4">
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-wide text-[#6a6a6a] sm:text-[11px]">
              {hasOwnershipSplit ? `Ma part (${currentUser})` : "Ma situation"}
            </p>
            <ShieldCheck className="h-4 w-4 text-[#60a5fa]" />
          </div>
          <p className="mt-1 text-lg font-semibold tabular-nums sm:text-xl text-[#d4b56e]">
            {formatEur(maPart)}
          </p>
          <p className="mt-0.5 text-[10px] leading-tight text-[#6a6a6a]">
            {hasOwnershipSplit
              ? "Après répartition des parts de propriété"
              : "Aucune part configurée : 100\u00a0%"}
          </p>
        </Card>
      </div>

      {/* Répartition par type */}
      {overview && Object.keys(summary.byType).length > 0 && (
        <Card className="flex flex-col justify-between p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#d4d4d4]">Répartition par enveloppe</p>
            <p className="text-[10px] text-[#6a6a6a]">
              Les prêts sont comptés en négatif dans le patrimoine net.
            </p>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(summary.byType)
              .filter(([, value]) => Math.abs(value) > 0.5)
              .sort(([, a], [, b]) => Math.abs(b) - Math.abs(a))
              .map(([type, value]) => (
                <div
                  key={type}
                  className="flex items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.07)] bg-[#0d0d0d] px-2.5 py-1.5"
                >
                  <span className="text-[10px] text-[#6a6a6a]">
                    {type === "REAL_ESTATE"
                      ? "Immobilier"
                      : type === "LOAN"
                        ? "Prêts"
                        : type === "CHECKING"
                          ? "Comptes courants"
                          : type === "SAVINGS"
                            ? "Épargne"
                            : type === "PEA"
                              ? "PEA"
                              : type === "SECURITIES"
                                ? "Compte-titres"
                                : type === "CRYPTO"
                                  ? "Crypto"
                                  : type === "EMPLOYEE_SAVINGS"
                                    ? "Épargne salariale"
                                    : type}
                  </span>
                  <span
                    className={cn(
                      "text-xs font-medium tabular-nums",
                      value < 0 ? "text-[#f87171]" : "text-[#f5f5f5]",
                    )}
                  >
                    {formatEur(value, { compact: true })}
                  </span>
                  <span className="text-[10px] text-[#555555]">
                    {totals.assets > 0 && value > 0
                      ? formatPercent((value / totals.assets) * 100, 0)
                      : ""}
                  </span>
                </div>
              ))}
          </div>
        </Card>
      )}

      {/* Onglets */}
      <div className="-mx-4 flex items-center gap-0 overflow-x-auto scrollbar-none border-b border-[rgba(255,255,255,0.07)] px-4 sm:mx-0 sm:flex-wrap sm:gap-1 sm:overflow-visible sm:px-0">
        {TABS.map((item) => {
          const count =
            item.key === "accounts"
              ? overview?.accounts.filter((a) => a.type !== "CRYPTO").length
              : item.key === "crypto"
                ? overview?.accounts.filter((a) => a.type === "CRYPTO").length
                : item.key === "connections"
                  ? connections.length
                  : item.key === "realestate"
                    ? overview?.counts.properties
                    : item.key === "loans"
                      ? overview?.counts.loans
                      : overview?.counts.holdings;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={cn(
                "-mb-px flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors sm:min-h-0 sm:px-3 sm:py-2",
                tab === item.key
                  ? "border-[#c8a55e] text-[#d4b56e]"
                  : "border-transparent text-[#8a8a8a] hover:text-[#f5f5f5]",
              )}
            >
              {item.icon}
              {item.label}
              {count != null && count > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[9px]",
                    tab === item.key
                      ? "bg-[rgba(200,165,94,0.15)] text-[#d4b56e]"
                      : "bg-[rgba(255,255,255,0.05)] text-[#6a6a6a]",
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div>
        {tab === "accounts" && overview && (
          <AccountsTab
            userId={currentUser}
            accounts={overview.accounts.filter((a) => a.type !== "CRYPTO")}
            holdings={holdings}
            fxRates={overview.fx?.rates}
            onReload={loadAll}
            notify={notify}
          />
        )}
        {tab === "crypto" && (
          <CryptoTab
            userId={currentUser}
            onReload={loadAll}
            notify={notify}
          />
        )}
        {tab === "connections" && (
          <ConnectionsTab
            userId={currentUser}
            connections={connections}
            status={status}
            onReload={loadAll}
            notify={notify}
          />
        )}
        {tab === "realestate" && overview && (
          <RealEstateTab
            userId={currentUser}
            properties={overview.properties}
            accountShares={accountShares}
            onReload={loadAll}
            notify={notify}
          />
        )}
        {tab === "loans" && overview && (
          <LoansTab
            userId={currentUser}
            loans={overview.loans}
            properties={overview.properties}
            accountShares={accountShares}
            onReload={loadAll}
            notify={notify}
          />
        )}
      </div>
    </div>
  );
};

export default Patrimoine;
