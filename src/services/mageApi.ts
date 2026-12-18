// Client HTTP de la couche patrimoine connecté.
// Toutes les routes sont additives : /api/mage/*.

import type {
  Connection,
  Holding,
  Institution,
  IntegrationStatus,
  Loan,
  LoanSchedule,
  Overview,
  Ownership,
  MageAccount,
  MageAccountType,
  Property,
  PropertyValuation,
  Quote,
  Security,
  Snapshot,
  SyncResult,
  Transaction,
  EtfProfile,
  MageEtfBreakdown,
} from "../types/mage";
import { API_BASE } from "../utils/apiBase";

const MAGE_API_BASE = `${API_BASE}/mage`;

export class MageApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "MageApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const request = async <T>(
  path: string,
  options: RequestInit & { query?: Record<string, unknown> } = {},
): Promise<T> => {
  const { query, ...init } = options;
  const runtimeOrigin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost";
  const url = new URL(`${MAGE_API_BASE}${path}`, runtimeOrigin);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
  }
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      ...init,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });
  } catch (error) {
    throw new MageApiError(
      "Impossible de joindre le serveur. Vérifiez que le backend est démarré et que l'URL de l'API est correcte.",
      0,
      "NETWORK_ERROR",
      error,
    );
  }
  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new MageApiError(
      payload?.error || `Erreur serveur (HTTP ${response.status})`,
      response.status,
      payload?.code,
      payload?.details,
    );
  }
  return payload as T;
};

const json = (body: unknown): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
});

// ─── Vue d'ensemble ─────────────────────────────────────────────────────────

export const getOverview = (userId: string) =>
  request<Overview>("/overview", { query: { user_id: userId } });

export const getHealth = (userId: string) =>
  request<{
    ok: boolean;
    enableBanking: IntegrationStatus;
    counts: Overview["counts"];
  }>("/health", { query: { user_id: userId } });

// ─── Comptes ────────────────────────────────────────────────────────────────

export const getAccounts = (userId: string, includeArchived = false) =>
  request<{ accounts: MageAccount[] }>("/accounts", {
    query: { user_id: userId, include_archived: includeArchived ? 1 : undefined },
  }).then((data) => data.accounts);

export const createAccount = (
  userId: string,
  payload: {
    name: string;
    type: MageAccountType;
    balance: number;
    cash_balance?: number | null;
    currency?: string;
    color?: string;
    metadata?: Record<string, unknown>;
  },
) =>
  request<{ account: MageAccount }>("/accounts", {
    ...json({ user_id: userId, ...payload }),
  }).then((data) => data.account);

export const updateAccount = (
  accountId: string,
  userId: string,
  payload: Partial<{
    name: string;
    type: MageAccountType;
    balance: number;
    cash_balance: number | null;
    currency: string;
    color: string | null;
    is_archived: boolean;
    metadata: Record<string, unknown>;
  }>,
) =>
  request<{ account: MageAccount }>(`/accounts/${accountId}`, {
    method: "PATCH",
    body: JSON.stringify({ user_id: userId, ...payload }),
  }).then((data) => data.account);

export const deleteAccount = (accountId: string, userId: string) =>
  request<{ deleted: boolean }>(`/accounts/${accountId}`, {
    method: "DELETE",
    query: { user_id: userId },
  });

export const getTransactions = (
  accountId: string,
  userId: string,
  options: { from?: string; to?: string; limit?: number } = {},
) =>
  request<{ transactions: Transaction[] }>(`/accounts/${accountId}/transactions`, {
    query: { user_id: userId, ...options },
  }).then((data) => data.transactions);

export const getAllTransactions = (
  userId: string,
  options: { from?: string; to?: string; limit?: number; accountId?: string } = {},
) =>
  request<{ transactions: Transaction[] }>("/transactions", {
    query: {
      user_id: userId,
      account_id: options.accountId,
      from: options.from,
      to: options.to,
      limit: options.limit,
    },
  }).then((data) => data.transactions);

export const createTransaction = (
  accountId: string,
  userId: string,
  payload: {
    date: string;
    amount: number;
    label: string;
    category?: string;
    counterparty?: string;
    notes?: string;
  },
) =>
  request<{ transaction: Transaction }>(
    `/accounts/${accountId}/transactions`,
    json({ user_id: userId, ...payload }),
  ).then((data) => data.transaction);

export const getSnapshots = (
  accountId: string,
  userId: string,
  options: { from?: string; to?: string } = {},
) =>
  request<{ snapshots: Snapshot[] }>(`/accounts/${accountId}/snapshots`, {
    query: { user_id: userId, ...options },
  }).then((data) => data.snapshots);

// ─── Holdings ───────────────────────────────────────────────────────────────

export const getHoldings = (accountId: string, userId: string) =>
  request<{ holdings: Holding[] }>(`/accounts/${accountId}/holdings`, {
    query: { user_id: userId },
  }).then((data) => data.holdings);

export const createHolding = (
  accountId: string,
  userId: string,
  payload: {
    isin?: string;
    ticker?: string;
    name?: string;
    quantity: number;
    cost_basis?: number;
    price?: number;
    currency?: string;
    cash_balance?: number;
  },
) =>
  request<{ holding: Holding; account: MageAccount }>(
    `/accounts/${accountId}/holdings`,
    json({ user_id: userId, ...payload }),
  );

export const deleteHolding = (accountId: string, holdingId: string, userId: string) =>
  request<{ deleted: boolean }>(`/accounts/${accountId}/holdings/${holdingId}`, {
    method: "DELETE",
    query: { user_id: userId },
  });

export const getAllHoldings = (userId: string) =>
  request<{ holdings: Holding[] }>("/market/holdings", {
    query: { user_id: userId },
  }).then((data) => data.holdings);

// ─── Parts ──────────────────────────────────────────────────────────────────

export const getOwnership = (accountId: string, userId: string) =>
  request<{ ownerships: Ownership[] }>(`/accounts/${accountId}/ownership`, {
    query: { user_id: userId },
  }).then((data) => data.ownerships);

export const setOwnership = (
  accountId: string,
  userId: string,
  shares: Array<{ ownerName: string; sharePercent: number }>,
) =>
  request<{ ownerships: Ownership[] }>(`/accounts/${accountId}/ownership`, {
    method: "PUT",
    body: JSON.stringify({ user_id: userId, shares }),
  }).then((data) => data.ownerships);

// ─── Connexions ─────────────────────────────────────────────────────────────

export const getConnections = (userId: string) =>
  request<{ connections: Connection[]; status: IntegrationStatus }>("/connections", {
    query: { user_id: userId },
  });

export const getIntegrationStatus = () =>
  request<{ status: IntegrationStatus }>("/connections/status").then((data) => data.status);

export const getCountries = () =>
  request<{ countries: string[] }>("/connections/countries").then((data) => data.countries);

export const searchInstitutions = (query: string, country = "FR") =>
  request<{ institutions: Institution[] }>("/connections/institutions", {
    query: { query, country },
  }).then((data) => data.institutions);

export const saveIntegrationSettings = (payload: {
  applicationId: string;
  privateKey: string;
  redirectUri: string;
}) =>
  request<{ status: IntegrationStatus }>("/connections/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  }).then((data) => data.status);

export const deleteIntegrationSettings = () =>
  request<{ status: IntegrationStatus }>("/connections/settings", {
    method: "DELETE",
  }).then((data) => data.status);

export const startConnection = (
  userId: string,
  institutionId: string,
  label?: string,
) =>
  request<{ connection: Connection; url: string; state: string }>(
    "/connections/enable-banking/start",
    json({ user_id: userId, institution_id: institutionId, label }),
  );

export const completeConnection = (userId: string, callbackUrl: string) =>
  request<SyncResult>("/connections/enable-banking/complete", {
    ...json({ user_id: userId, callback_url: callbackUrl }),
  });

export const syncConnection = (connectionId: string, userId: string, force = false) =>
  request<SyncResult>(`/connections/${connectionId}/sync`, {
    ...json({ user_id: userId, force }),
  });

export const syncAllConnections = (userId: string, force = false) =>
  request<{ results: SyncResult[] }>("/connections/sync-all", {
    ...json({ user_id: userId, force }),
  }).then((data) => data.results);

export const disconnect = (
  connectionId: string,
  userId: string,
  archiveAccounts = false,
) =>
  request<{ deleted: boolean }>(`/connections/${connectionId}`, {
    method: "DELETE",
    query: { user_id: userId, archive_accounts: archiveAccounts ? 1 : undefined },
  });

export const getSyncRuns = (connectionId: string, userId: string) =>
  request<{ runs: unknown[] }>(`/connections/${connectionId}/runs`, {
    query: { user_id: userId },
  }).then((data) => data.runs);

// ─── Immobilier ─────────────────────────────────────────────────────────────

export const getProperties = (userId: string) =>
  request<{ properties: Property[] }>("/properties", {
    query: { user_id: userId },
  }).then((data) => data.properties);

export const getProperty = (propertyId: string, userId: string) =>
  request<{ property: Property; valuations: PropertyValuation[] }>(
    `/properties/${propertyId}`,
    { query: { user_id: userId } },
  );

export const createProperty = (userId: string, payload: Record<string, unknown>) =>
  request<{ property: Property; account: MageAccount }>("/properties", {
    ...json({ user_id: userId, ...payload }),
  });

export const updateProperty = (
  propertyId: string,
  userId: string,
  payload: Record<string, unknown>,
) =>
  request<{ property: Property }>(`/properties/${propertyId}`, {
    method: "PATCH",
    body: JSON.stringify({ user_id: userId, ...payload }),
  }).then((data) => data.property);

export const deleteProperty = (propertyId: string, userId: string) =>
  request<{ deleted: boolean }>(`/properties/${propertyId}`, {
    method: "DELETE",
    query: { user_id: userId },
  });

export const geocodeProperty = (propertyId: string, userId: string) =>
  request<{ property: Property }>(`/properties/${propertyId}/geocode`, {
    ...json({ user_id: userId }),
  }).then((data) => data.property);

export const valuateProperty = (
  propertyId: string,
  userId: string,
  mode: "auto" | "manual" = "auto",
  value?: number,
) =>
  request<{
    status: string;
    message?: string;
    property?: Property;
    valuation?: PropertyValuation;
    reindexed?: boolean;
  }>(`/properties/${propertyId}/valuate`, {
    ...json({ user_id: userId, mode, value }),
  });

export const getValuations = (propertyId: string, userId: string) =>
  request<{ valuations: PropertyValuation[] }>(
    `/properties/${propertyId}/valuations`,
    { query: { user_id: userId } },
  ).then((data) => data.valuations);

// ─── Prêts ──────────────────────────────────────────────────────────────────

export const getLoans = (userId: string) =>
  request<{ loans: Loan[] }>("/loans", {
    query: { user_id: userId },
  }).then((data) => data.loans);

export const createLoan = (userId: string, payload: Record<string, unknown>) =>
  request<{ loan: Loan; account: MageAccount; summary: unknown }>("/loans", {
    ...json({ user_id: userId, ...payload }),
  });

export const updateLoan = (
  loanId: string,
  userId: string,
  payload: Record<string, unknown>,
) =>
  request<{ loan: Loan }>(`/loans/${loanId}`, {
    method: "PATCH",
    body: JSON.stringify({ user_id: userId, ...payload }),
  }).then((data) => data.loan);

export const deleteLoan = (loanId: string, userId: string) =>
  request<{ deleted: boolean }>(`/loans/${loanId}`, {
    method: "DELETE",
    query: { user_id: userId },
  });

export const getLoanSchedule = (
  loanId: string,
  userId: string,
  asOf?: string,
) =>
  request<LoanSchedule>(`/loans/${loanId}/schedule`, {
    query: { user_id: userId, as_of: asOf },
  });

// ─── Marché ─────────────────────────────────────────────────────────────────

export const getMarketIndices = (tickers?: string[], force = false) =>
  request<{ quotes: Quote[] }>("/market/indices", {
    query: {
      tickers: tickers && tickers.length > 0 ? tickers.join(",") : undefined,
      force: force ? 1 : undefined,
    },
  }).then((data) => data.quotes);

export const getQuote = (ticker: string, force = false) =>
  request<{ quote: Quote }>("/market/quote", {
    query: { ticker, force: force ? 1 : undefined },
  }).then((data) => data.quote);

export const searchSymbols = (query: string) =>
  request<{ results: Array<{ ticker: string; name: string; exchange: string | null }> }>(
    "/market/search",
    { query: { q: query } },
  ).then((data) => data.results);

export const resolveIsin = (isin: string) =>
  request<{ security: Security }>("/market/resolve-isin", {
    query: { isin },
  }).then((data) => data.security);

export const refreshPrices = (userId: string, force = true, accountId?: string) =>
  request<{
    updated: number;
    failed: Array<{ ticker: string; error: string }>;
    accounts: number;
  }>("/market/refresh", {
    ...json({ user_id: userId, force, account_id: accountId }),
  });

export const getEtfBreakdown = (userId: string) =>
  request<MageEtfBreakdown>("/market/etf-breakdown", {
    query: { user_id: userId },
  });

export const getEtfCatalog = () =>
  request<{ catalog: EtfProfile[] }>("/market/etf-catalog").then(
    (data) => data.catalog,
  );

export const getEtfProfile = (query: string) =>
  request<{ profile: EtfProfile }>("/market/etf-profile", {
    query: { query },
  }).then((data) => data.profile);

// ─── Crypto ─────────────────────────────────────────────────────────────────

export const getCryptoAccounts = (userId: string) =>
  request<{ accounts: MageAccount[] }>("/crypto/accounts", {
    query: { user_id: userId },
  }).then((data) => data.accounts);

export const createCryptoAccount = (
  userId: string,
  payload: {
    name: string;
    provider: "binance" | "evm" | "bitcoin" | "solana" | "manual";
    address?: string;
    apiKey?: string;
    apiSecret?: string;
    color?: string;
    holdings?: Array<{ ticker: string; name?: string; quantity: number; price?: number }>;
  },
) =>
  request<{ account: MageAccount; holdings: Holding[] }>("/crypto/accounts", {
    ...json({ user_id: userId, ...payload }),
  });

export const syncCryptoAccount = (accountId: string, userId: string) =>
  request<{ account: MageAccount; holdings: Holding[] }>(
    `/crypto/sync/${accountId}`,
    json({ user_id: userId }),
  );

export const syncAllCryptoAccounts = (userId: string) =>
  request<{
    total: number;
    synced: number;
    results: Array<{ accountId: string; success: boolean; balance?: number; error?: string }>;
  }>("/crypto/sync-all", json({ user_id: userId }));

// ─── Synchronisation de compte individuel ───────────────────────────────────

export const syncAccount = (accountId: string, userId: string) =>
  request<{ result: unknown; account: MageAccount }>(`/accounts/${accountId}/sync`, {
    ...json({ user_id: userId }),
  });

// ─── Sidecar BoursoBank ─────────────────────────────────────────────────────

export interface SidecarError {
  account?: string;
  accountId?: string;
  name?: string;
  step?: string;
  error: string;
  code?: string;
}

export interface SidecarSyncResult {
  status: string;
  accountsSynced: number;
  transactionsImported: number;
  holdingsSynced?: number;
  archivedAccounts?: number;
  connection: Connection;
  errors?: SidecarError[];
  message?: string;
}

export interface BoursoSidecarStatus {
  available: boolean;
  configured: boolean;
  customerIdSaved: boolean;
  passwordRequired: boolean;
}

export interface BoursoJob {
  jobId: string;
  status:
    | "PENDING"
    | "running"
    | "mfa_required"
    | "success"
    | "error"
    | "cancelled";
  message?: string | null;
  result?: SidecarSyncResult | null;
  error?: string | null;
  code?: string | null;
  qrCode?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export const getBoursoSidecarStatus = () =>
  request<BoursoSidecarStatus>("/sidecar/bourso/status");

export const connectBoursoSidecar = (
  userId: string,
  payload: {
    connectionId?: string;
    customerId?: string;
    password?: string;
    saveCustomerId?: boolean;
    pages?: number;
  },
) =>
  request<BoursoJob>("/sidecar/bourso/connect", {
    ...json({ user_id: userId, ...payload }),
  });

export const syncBoursoSidecar = (
  userId: string,
  payload?: {
    connectionId?: string;
    customerId?: string;
    password?: string;
    saveCustomerId?: boolean;
    pages?: number;
  },
) =>
  request<BoursoJob>("/sidecar/bourso/sync", {
    ...json({ user_id: userId, ...(payload || {}) }),
  });

export const getBoursoSidecarJob = (jobId: string) =>
  request<BoursoJob>(`/sidecar/bourso/jobs/${encodeURIComponent(jobId)}`);

export const cancelBoursoSidecarJob = (jobId: string) =>
  request<{ accepted: boolean; cancelled: boolean }>(
    `/sidecar/bourso/jobs/${encodeURIComponent(jobId)}`,
    { method: "DELETE" },
  );

export const deleteBoursoSidecarCredentials = () =>
  request<{ deleted: boolean }>("/sidecar/bourso/credentials", {
    method: "DELETE",
  });

// ─── Sidecar BNP Paribas ────────────────────────────────────────────────────

export interface BnpSidecarStatus {
  available: boolean;
  configured: boolean;
  customerIdSaved: boolean;
  passwordRequired: boolean;
  mfa: string;
  positionsSupported?: boolean;
}

export interface BnpMfaAction {
  index: number;
  label: string;
  kind: string;
}

export interface BnpMfaChallenge {
  kind: string;
  page: { host: string; path: string; queryKeys: string[] };
  codeRequired: boolean;
  actions: BnpMfaAction[];
}

export interface BnpSidecarJob {
  id: string;
  status: "running" | "mfa_required" | "success" | "error";
  createdAt: string;
  updatedAt: string;
  challenge: BnpMfaChallenge | null;
  result: SidecarSyncResult | null;
  error: string | null;
  code: string | null;
}

export const getBnpSidecarStatus = () =>
  request<BnpSidecarStatus>("/sidecar/bnp/status");

export const startBnpSidecarSync = (
  userId: string,
  payload: {
    connectionId?: string;
    customerId?: string;
    password: string;
    saveCustomerId?: boolean;
    since?: string;
  },
) =>
  request<{ jobId: string; status: string }>("/sidecar/bnp/connect", {
    ...json({ user_id: userId, ...payload }),
  });

export const getBnpSidecarJob = (jobId: string) =>
  request<BnpSidecarJob>(`/sidecar/bnp/jobs/${encodeURIComponent(jobId)}`);

export const submitBnpSidecarMfa = (
  jobId: string,
  payload: { code?: string; action?: number; cancel?: boolean },
) =>
  request<{ accepted: boolean; cancelled?: boolean; jobId: string }>(
    `/sidecar/bnp/jobs/${encodeURIComponent(jobId)}/mfa`,
    { ...json(payload) },
  );

export const cancelBnpSidecarJob = (jobId: string) =>
  request<{ cancelled: boolean; status?: string }>(
    `/sidecar/bnp/jobs/${encodeURIComponent(jobId)}`,
    { method: "DELETE" },
  );

export const deleteBnpSidecarCredentials = () =>
  request<{ deleted: boolean }>("/sidecar/bnp/credentials", {
    method: "DELETE",
  });

// ─── Sidecar Fortuneo ───────────────────────────────────────────────────────

export interface FortuneoSidecarStatus {
  available: boolean;
  configured: boolean;
  loginSaved: boolean;
  passwordRequired: boolean;
  otpSupported: boolean;
  otp?: string;
}

export interface FortuneoOtpChallenge {
  kind: string;
  label: string;
  codeRequired: boolean;
}

export interface FortuneoSidecarJob {
  id: string;
  status: "running" | "otp_required" | "success" | "error";
  createdAt: string;
  updatedAt: string;
  challenge: FortuneoOtpChallenge | null;
  result: SidecarSyncResult | null;
  error: string | null;
  code: string | null;
}

export const getFortuneoSidecarStatus = () =>
  request<FortuneoSidecarStatus>("/sidecar/fortuneo/status");

export const startFortuneoSidecarSync = (
  userId: string,
  payload: {
    connectionId?: string;
    login?: string;
    password: string;
    saveLogin?: boolean;
    since?: string;
  },
) =>
  request<{ jobId: string; status: string }>("/sidecar/fortuneo/connect", {
    ...json({ user_id: userId, ...payload }),
  });

export const getFortuneoSidecarJob = (jobId: string) =>
  request<FortuneoSidecarJob>(
    `/sidecar/fortuneo/jobs/${encodeURIComponent(jobId)}`,
  );

export const submitFortuneoSidecarOtp = (
  jobId: string,
  payload: { code?: string; cancel?: boolean },
) =>
  request<{ accepted: boolean; cancelled?: boolean; jobId: string }>(
    `/sidecar/fortuneo/jobs/${encodeURIComponent(jobId)}/otp`,
    { ...json(payload) },
  );

export const cancelFortuneoSidecarJob = (jobId: string) =>
  request<{ cancelled: boolean; status?: string }>(
    `/sidecar/fortuneo/jobs/${encodeURIComponent(jobId)}`,
    { method: "DELETE" },
  );

export const deleteFortuneoSidecarCredentials = () =>
  request<{ deleted: boolean }>("/sidecar/fortuneo/credentials", {
    method: "DELETE",
  });

export const importAccountCsv = (
  userId: string,
  payload: {
    accountId?: string;
    newAccount?: {
      name: string;
      type: string;
      currency?: string;
      color?: string;
      logo?: string;
    };
    mode: "HOLDINGS" | "TRANSACTIONS";
    items: unknown[];
  },
) =>
  request<{
    success: boolean;
    mode: "HOLDINGS" | "TRANSACTIONS";
    accountId: string;
    account: MageAccount;
    importedCount: number;
    totalValue: number;
  }>("/accounts/import-csv", {
    ...json({ user_id: userId, ...payload }),
  });

// ─── Authentification & Sécurité des profils ────────────────────────────────

const rootRequest = async <T>(
  path: string,
  options: RequestInit = {},
): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: "include",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
    });
  } catch (error) {
    throw new MageApiError(
      "Impossible de joindre le serveur.",
      0,
      "NETWORK_ERROR",
      error,
    );
  }
  const text = await response.text();
  let payload: any = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new MageApiError(
      payload?.error || `Erreur serveur (HTTP ${response.status})`,
      response.status,
      payload?.code,
      payload?.details,
    );
  }
  return payload as T;
};

export interface SetupStatus {
  needsSetup: boolean;
  setupCodeRequired: boolean;
}

export const getSetupStatus = () =>
  request<SetupStatus>("/setup/status");

export const setupAdmin = (payload: {
  displayName: string;
  username: string;
  password: string;
  setupCode?: string;
}) =>
  request<{
    success: boolean;
    username: string;
    displayName: string;
    role: "admin" | "member";
  }>("/setup/admin", json(payload));

export interface AccountSummary {
  username: string;
  displayName: string;
  role: "admin" | "member";
}

export const getAuthAccounts = () =>
  request<{ accounts: AccountSummary[] }>("/auth/accounts").then((data) =>
    Array.isArray(data?.accounts) ? data.accounts : [],
  );

export const getAuthStatus = (username: string) =>
  request<{
    hasPassword: boolean;
    setup: { enabled: boolean; tokenRequired: boolean };
  }>("/auth/status", {
    query: { username },
  });

export type VerifyPasswordResult =
  | { success: true; username: string }
  | { mfaRequired: true; challenge: string };

export const verifyPassword = (
  username: string,
  password: string,
  rememberMe = false,
) =>
  request<VerifyPasswordResult>("/auth/verify", {
    ...json({ username, password, rememberMe }),
  });

export const verifyMfa = (
  challenge: string,
  code: string,
  rememberMe = false,
) =>
  request<{ success: boolean; username: string; method: string }>(
    "/auth/mfa/verify",
    { ...json({ challenge, code, rememberMe }) },
  );

export const changePassword = (
  username: string,
  currentPassword: string,
  newPassword: string,
) =>
  request<{ success: boolean; message: string }>("/auth/change-password", {
    ...json({ username, currentPassword, newPassword }),
  });

export const getSession = () =>
  request<{ authenticated: boolean; username: string | null }>("/auth/me");

export const logoutSession = () =>
  request<{ success: boolean }>("/auth/logout", { method: "POST" });

export const getOidcStatus = () =>
  rootRequest<{ enabled: boolean }>("/oidc/status");

export interface TotpStatus {
  enabled: boolean;
  pending: boolean;
  recoveryCodesRemaining: number;
}
export const getTotpStatus = () => request<TotpStatus>("/auth/2fa/status");
export const setupTotp = () =>
  request<{ secret: string; otpauthUrl: string }>("/auth/2fa/setup", {
    method: "POST",
    body: "{}",
  });
export const enableTotp = (code: string) =>
  request<{ success: boolean; recoveryCodes: string[] }>("/auth/2fa/enable", {
    ...json({ code }),
  });
export const disableTotp = (password: string, code: string) =>
  request<{ success: boolean }>("/auth/2fa/disable", {
    ...json({ password, code }),
  });

export interface UserSession {
  id: string;
  current: boolean;
  remember: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string | null;
  userAgent: string | null;
}
export const getSessions = () =>
  request<{ sessions: UserSession[] }>("/auth/sessions");
export const revokeSession = (sessionId: string) =>
  request<{ success: boolean; current: boolean }>(
    `/auth/sessions/${encodeURIComponent(sessionId)}`,
    { method: "DELETE" },
  );
export const revokeOtherSessions = () =>
  request<{ success: boolean; revoked: number }>(
    "/auth/sessions/revoke-others",
    { method: "POST", body: "{}" },
  );
export const revokeAllSessions = () =>
  request<{ success: boolean }>("/auth/sessions/revoke-all", {
    method: "POST",
    body: "{}",
  });

export interface AuditEvent {
  id: string;
  action: string;
  status: string;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}
export const getAuditLog = (limit = 100) =>
  request<{ events: AuditEvent[] }>("/auth/audit", { query: { limit } });

export interface ApiTokenInfo {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
}
export const getApiTokens = () =>
  rootRequest<{ tokens: ApiTokenInfo[]; scopes: string[] }>("/tokens");
export const createApiToken = (name: string, scopes: string[]) =>
  rootRequest<{ token: string; apiToken: ApiTokenInfo }>("/tokens", {
    method: "POST",
    body: JSON.stringify({ name, scopes }),
  });
export const revokeApiToken = (id: string) =>
  rootRequest<{ success: boolean }>(`/tokens/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

export const deleteUserProfile = (username: string, password: string) =>
  request<{ success: boolean; username: string; diskFiles: number }>(
    `/users/${encodeURIComponent(username)}`,
    { ...json({ password }), method: "DELETE" },
  );

export interface SecretStatus {
  configured: boolean;
  updatedAt: string | null;
  label: string;
}

export const getSecretsStatus = () =>
  request<{
    secrets: Record<string, SecretStatus>;
    keys: Record<string, string>;
  }>("/secrets");

export const saveSecret = (key: string, value: string) =>
  request<{ success: boolean; key: string; configured: boolean }>(
    `/secrets/${encodeURIComponent(key)}`,
    { ...json({ value }), method: "PUT" },
  );

export const deleteSecret = (key: string) =>
  request<{ success: boolean; key: string; deleted: boolean }>(
    `/secrets/${encodeURIComponent(key)}`,
    { method: "DELETE" },
  );

// ─── Administration des comptes (étape 2) ──────────────────────────────────

export interface AdminAccount {
  username: string;
  displayName: string;
  role: "admin" | "member";
  status: "active" | "invited" | "disabled";
  createdAt: string | null;
  updatedAt: string | null;
  createdBy: string | null;
  twoFactorEnabled?: boolean;
}

export const getAdminAccounts = () =>
  request<{ accounts: AdminAccount[] }>("/admin/accounts").then((data) =>
    Array.isArray(data?.accounts) ? data.accounts : [],
  );

export const createAdminAccount = (payload: {
  username: string;
  displayName?: string;
  mode: "invite" | "password";
  password?: string;
}) =>
  request<{
    account: AdminAccount;
    activationPath: string | null;
    expiresAt?: string;
  }>("/admin/accounts", json(payload));

export const updateAdminAccountRole = (
  username: string,
  role: "admin" | "member",
) =>
  request<{ account: AdminAccount }>(
    `/admin/accounts/${encodeURIComponent(username)}/role`,
    { method: "PATCH", body: JSON.stringify({ role }) },
  ).then((data) => data.account);

export const updateAdminAccountStatus = (
  username: string,
  status: "active" | "disabled",
) =>
  request<{ account: AdminAccount }>(
    `/admin/accounts/${encodeURIComponent(username)}/status`,
    { method: "PATCH", body: JSON.stringify({ status }) },
  ).then((data) => data.account);

export const resetAdminAccount = (username: string) =>
  request<{
    success: boolean;
    activationPath: string;
    expiresAt: string;
    purpose: string;
  }>(`/admin/accounts/${encodeURIComponent(username)}/reset`, {
    method: "POST",
    body: "{}",
  });

export const deleteAdminAccount = (username: string) =>
  request<{ success: boolean; username: string; diskFiles: number }>(
    `/admin/accounts/${encodeURIComponent(username)}`,
    {
      method: "DELETE",
      body: JSON.stringify({ confirmUsername: username }),
    },
  );

export interface AccountTokenInfo {
  valid: boolean;
  username?: string;
  displayName?: string;
  purpose?: "activation" | "password_reset";
}

export const getAccountTokenInfo = (token: string) =>
  request<AccountTokenInfo>(
    `/auth/account-token/${encodeURIComponent(token)}`,
  );

export const activateAccount = (token: string, password: string) =>
  request<{
    success: boolean;
    username: string;
    displayName: string;
    purpose: string;
  }>("/auth/activate", json({ token, password }));

// ─── Partage explicite et foyer (étape 3) ──────────────────────────────────

export interface AccountShare {
  accountId: string;
  memberUsername: string;
  permission: string;
  createdAt: string;
  createdBy: string;
}

export interface HouseholdAccount {
  id: string;
  name: string;
  type: string;
  balance: number;
  currency: string;
  ownerId: string;
  ownerName: string;
  access: "owner" | "shared";
  shareCount: number;
}

export interface HouseholdOverview {
  scope: string;
  accounts: HouseholdAccount[];
  totals: {
    count: number;
    sharedCount: number;
    byCurrency: Array<{ currency: string; balance: number }>;
  };
}

export const getHouseholdOverview = () =>
  request<HouseholdOverview>("/household/overview");

export const getAccountShares = (accountId: string) =>
  request<{
    shares: AccountShare[];
    members: Array<{ username: string; displayName: string; role: string }>;
  }>(`/accounts/${encodeURIComponent(accountId)}/shares`);

export const setAccountShares = (accountId: string, members: string[]) =>
  request<{ shares: AccountShare[] }>(
    `/accounts/${encodeURIComponent(accountId)}/shares`,
    { method: "PUT", body: JSON.stringify({ members }) },
  ).then((data) => data.shares);

// ─── Tricount multi-membres (étape 4) ──────────────────────────────────────

export type TricountSplitMode = "equal" | "proportional" | "fixed" | "full";

export interface TricountMember {
  groupId: string;
  username: string;
  displayName: string;
  role: "owner" | "member";
  status: string;
  invitedBy: string | null;
  createdAt: string;
  joinedAt: string | null;
}

export interface TricountBalance {
  username: string;
  balanceCents: number;
  balance: number;
}

export interface TricountSettlementSuggestion {
  from: string;
  to: string;
  amount: number;
  amountCents: number;
}

export interface TricountExpense {
  id: string;
  groupId: string;
  month: string;
  date: string;
  label: string;
  amount: number;
  amountCents: number;
  payerUsername: string;
  splitMode: TricountSplitMode;
  shares: Array<{ username: string; amount: number; amountCents: number }>;
  pocketId: string;
  pocketName: string | null;
  nature: string;
  source: string;
  notes: string | null;
  createdBy: string;
  createdAt: string;
}

export interface TricountIncome {
  id: string;
  groupId: string;
  month: string;
  date: string;
  label: string;
  amount: number;
  amountCents: number;
  beneficiaryUsername: string;
  source: string;
  createdBy: string;
  createdAt: string;
}

export interface TricountInvitation {
  id: string;
  groupId: string;
  groupName?: string;
  username: string;
  invitedBy: string;
  inviterName?: string;
  status: string;
  createdAt: string;
}

export interface TricountGroupDetail {
  group: {
    id: string;
    name: string;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
  };
  members: TricountMember[];
  invitations: TricountInvitation[];
  balances: TricountBalance[];
  settlements: TricountSettlementSuggestion[];
  myRole?: "owner" | "member";
  memberCount?: number;
}

export interface TricountLegacyMigration {
  id: string;
  requester: string;
  partner: string;
  groupName: string;
  status: "pending" | "accepted" | "declined";
  createdAt: string;
  respondedAt: string | null;
  groupId: string | null;
}

export const getTricountGroups = () =>
  request<{ groups: TricountGroupDetail[] }>("/tricount/groups").then(
    (data) => data.groups || [],
  );

export const createTricountGroup = (payload: {
  name: string;
  members?: string[];
}) =>
  request<TricountGroupDetail>("/tricount/groups", json(payload));

export const getTricountGroup = (groupId: string) =>
  request<TricountGroupDetail>(
    `/tricount/groups/${encodeURIComponent(groupId)}`,
  );

export const deleteTricountGroup = (groupId: string) =>
  request<{ success: boolean }>(
    `/tricount/groups/${encodeURIComponent(groupId)}`,
    { method: "DELETE" },
  );

export const getTricountExpenses = (groupId: string, month?: string) =>
  request<{ expenses: TricountExpense[] }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/expenses`,
    { query: { month } },
  ).then((data) => data.expenses || []);

export const addTricountExpense = (
  groupId: string,
  payload: {
    label: string;
    amount: number;
    date: string;
    payerUsername: string;
    splitMode: TricountSplitMode;
    shares?: Array<{ username: string; amount?: number; weight?: number }>;
    notes?: string;
  },
) =>
  request<{ expense: TricountExpense }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/expenses`,
    json(payload),
  ).then((data) => data.expense);

export const addTricountSettlement = (
  groupId: string,
  payload: {
    fromUsername: string;
    toUsername: string;
    amount: number;
    date: string;
    notes?: string;
  },
) =>
  request<{ expense: TricountExpense; detail: TricountGroupDetail }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/settlements`,
    json(payload),
  );

export const getTricountIncomes = (groupId: string, month?: string) =>
  request<{ incomes: TricountIncome[] }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/incomes`,
    { query: { month } },
  ).then((data) => data.incomes || []);

export const addTricountIncome = (
  groupId: string,
  payload: {
    label: string;
    amount: number;
    date: string;
    beneficiaryUsername: string;
  },
) =>
  request<{ income: TricountIncome }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/incomes`,
    json(payload),
  ).then((data) => data.income);

export const inviteTricountMember = (groupId: string, username: string) =>
  request<{ invitation: TricountInvitation }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/invitations`,
    json({ username }),
  ).then((data) => data.invitation);

export const removeTricountMember = (groupId: string, username: string) =>
  request<{ success: boolean }>(
    `/tricount/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(username)}`,
    { method: "DELETE" },
  );

export const getTricountInvitations = () =>
  request<{ invitations: TricountInvitation[] }>("/tricount/invitations").then(
    (data) => data.invitations || [],
  );

export const acceptTricountInvitation = (invitationId: string) =>
  request<{ invitation: TricountInvitation }>(
    `/tricount/invitations/${encodeURIComponent(invitationId)}/accept`,
    { method: "POST", body: "{}" },
  ).then((data) => data.invitation);

export const declineTricountInvitation = (invitationId: string) =>
  request<{ invitation: TricountInvitation }>(
    `/tricount/invitations/${encodeURIComponent(invitationId)}/decline`,
    { method: "POST", body: "{}" },
  ).then((data) => data.invitation);

export const getTricountLegacyMigrations = () =>
  request<{ migrations: TricountLegacyMigration[] }>(
    "/tricount/legacy-migration",
  ).then((data) => data.migrations || []);

export const requestTricountLegacyMigration = (partner: string, groupName = "Foyer") =>
  request<{ migration: TricountLegacyMigration }>(
    "/tricount/legacy-migration",
    json({ partner, groupName }),
  ).then((data) => data.migration);

export const respondTricountLegacyMigration = (
  migrationId: string,
  accept: boolean,
) =>
  request<{ migration: TricountLegacyMigration }>(
    `/tricount/legacy-migration/${encodeURIComponent(migrationId)}/respond`,
    json({ accept }),
  ).then((data) => data.migration);
