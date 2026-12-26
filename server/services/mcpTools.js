// Catalogue d'outils MCP de MAGE.
//
// Chaque outil est filtré par portée dans le routeur MCP. Les outils lisent et
// écrivent uniquement les données du profil propriétaire du jeton, via le
// dépôt patrimoine et les services Budget/Stratégie. Les secrets, mots de
// passe, sessions, 2FA, jetons et administration ne sont jamais exposés.

import crypto from "crypto";
import { MageRepository } from "./mageRepository.js";
import { EnableBankingConnector } from "../connectors/enableBanking.js";
import { SyncService } from "./syncService.js";
import {
  MarketDataError,
  MarketDataService,
  isIsin,
  normalizeTicker,
} from "./marketData.js";
import { RealEstateService, ValuationError } from "./realEstate.js";
import {
  LoanError,
  buildAmortizationSchedule,
  syncLoanAccount,
} from "./loans.js";
import { OwnershipError, normalizeShares } from "./ownership.js";
import { transactionDedupKey } from "./transactions.js";
import {
  ACCOUNT_TYPES,
  ConnectorError,
  INVESTMENT_TYPES,
  PROVIDERS,
} from "../connectors/types.js";
import {
  CryptoFetchError,
  syncAllCryptoAccounts,
  syncCryptoAccount,
} from "./cryptoService.js";
import { getBoursoStatus } from "./boursoSidecarService.js";
import { getBnpStatus } from "./bnpSidecarService.js";
import { getFortuneoStatus } from "./fortuneoSidecarService.js";
import { hasUserPassword } from "./authService.js";
import {
  BudgetHouseholdError,
  cancelBudgetHouseholdInvitation,
  createBudgetHousehold,
  getBudgetHouseholdState,
  inviteToBudgetHousehold,
  leaveBudgetHousehold,
  removeBudgetHouseholdMember,
  respondToBudgetHouseholdInvitation,
  updateBudgetHouseholdMode,
} from "./budgetHouseholdService.js";
import {
  BudgetBackupError,
  createBudgetBackup,
  deleteBudgetBackup,
  listBudgetBackups,
  restoreBudgetBackup,
} from "./budgetBackupService.js";
import {
  SharingError,
  getHouseholdOverview,
  listAccountShares,
  replaceAccountShares,
} from "./sharingService.js";
import { listPublicAccounts } from "./accountService.js";
import { logAudit } from "./auditService.js";
import { sanitizeUserSettings } from "./userSecretsService.js";
import { computeMageEtfBreakdown } from "./etfService.js";
import { round2, todayIso } from "../lib/validate.js";
import { resolveBudgetScopeId, tableExists } from "./budgetScopeService.js";
import * as tricount from "./tricountService.js";
import * as savings from "./savingsStrategyService.js";

export class McpToolError extends Error {
  constructor(message, { code = -32602 } = {}) {
    super(message);
    this.name = "McpToolError";
    this.code = code;
  }
}

const inputError = (message) => new McpToolError(message, { code: -32602 });
const operationError = (message) =>
  new McpToolError(message, { code: -32002 });

const DOMAIN_ERRORS = [
  ConnectorError,
  ValuationError,
  LoanError,
  OwnershipError,
  CryptoFetchError,
  MarketDataError,
  BudgetHouseholdError,
  BudgetBackupError,
  SharingError,
];

// ─── Schémas et lecture des arguments ──────────────────────────────────────

const objectSchema = (properties = {}, required = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required } : {}),
  additionalProperties: false,
});

const str = (description, extra = {}) => ({
  type: "string",
  description,
  ...extra,
});
const num = (description, extra = {}) => ({
  type: "number",
  description,
  ...extra,
});
const int = (description, extra = {}) => ({
  type: "integer",
  description,
  ...extra,
});
const bool = (description, extra = {}) => ({
  type: "boolean",
  description,
  ...extra,
});
const obj = (description, extra = {}) => ({
  type: "object",
  description,
  additionalProperties: true,
  ...extra,
});
const arr = (description, items, extra = {}) => ({
  type: "array",
  description,
  items,
  ...extra,
});

const pick = (args, ...keys) => {
  for (const key of keys) {
    if (args && args[key] !== undefined) return args[key];
  }
  return undefined;
};

const readString = (
  value,
  name,
  { required = false, max = 500, fallback = null } = {},
) => {
  if (value === undefined || value === null) {
    if (required) throw inputError(`Paramètre requis : ${name}`);
    return fallback;
  }
  if (typeof value !== "string") {
    throw inputError(`Paramètre ${name} : texte attendu`);
  }
  const clean = value.trim();
  if (!clean) {
    if (required) throw inputError(`Paramètre requis : ${name}`);
    return fallback;
  }
  if (clean.length > max) {
    throw inputError(`Paramètre ${name} : ${max} caractères maximum`);
  }
  return clean;
};

const readNumber = (
  value,
  name,
  { required = false, min = -Infinity, max = Infinity, integer = false } = {},
) => {
  if (value === undefined || value === null || value === "") {
    if (required) throw inputError(`Paramètre requis : ${name}`);
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw inputError(`Paramètre ${name} : nombre attendu`);
  }
  if (numeric < min || numeric > max) {
    throw inputError(
      `Paramètre ${name} hors limites (${min === -Infinity ? "-∞" : min} à ${max === Infinity ? "+∞" : max})`,
    );
  }
  return integer ? Math.round(numeric) : numeric;
};

const readBool = (value, name, fallback = false) => {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "boolean") {
    throw inputError(`Paramètre ${name} : booléen attendu`);
  }
  return value;
};

const readEnum = (value, name, allowed, fallback) => {
  if (value === undefined || value === null || value === "") return fallback;
  const clean = String(value);
  if (!allowed.includes(clean)) {
    throw inputError(
      `Paramètre ${name} invalide (valeurs acceptées : ${allowed.join(", ")})`,
    );
  }
  return clean;
};

const readPlainObject = (value, name, { required = false } = {}) => {
  if (value === undefined || value === null) {
    if (required) throw inputError(`Paramètre requis : ${name}`);
    return null;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw inputError(`Paramètre ${name} : objet attendu`);
  }
  return value;
};

const readDate = (value, name, { required = false } = {}) => {
  const clean = readString(value, name, { required, max: 10 });
  if (clean == null) return null;
  if (!tricount.isValidDate(clean)) {
    throw inputError(`Paramètre ${name} : date AAAA-MM-JJ attendue`);
  }
  return clean;
};

const readMonth = (value, name, { required = false } = {}) => {
  const clean = readString(value, name, { required, max: 7 });
  if (clean == null) return null;
  if (!tricount.isValidMonth(clean)) {
    throw inputError(`Paramètre ${name} : mois AAAA-MM attendu`);
  }
  return clean;
};

const readCurrency = (value, name, fallback = null) => {
  const clean = readString(value, name, { max: 3, fallback });
  if (clean == null) return null;
  const upper = clean.toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) {
    throw inputError(`Paramètre ${name} : code devise sur 3 lettres attendu`);
  }
  return upper;
};

const readColor = (value, name) => {
  const clean = readString(value, name, { max: 20 });
  if (clean == null) return null;
  if (!/^#[0-9a-fA-F]{3,8}$/.test(clean) && !/^[a-zA-Z-]{1,20}$/.test(clean)) {
    throw inputError(`Paramètre ${name} : couleur invalide`);
  }
  return clean;
};

// ─── Assainissement des sorties ────────────────────────────────────────────

const SENSITIVE_KEYS = new Set([
  "password",
  "apikey",
  "apisecret",
  "privatekey",
  "credentialsencrypted",
  "sessionid",
  "accesstoken",
  "refreshtoken",
  "customerid",
  "bnpcustomerid",
  "fortuneologin",
  "login",
  "apikeymasked",
  "binanceapikey",
  "binancesecretkey",
  "secret",
  "token",
  "tokenhash",
  "totpsecret",
  "encryptedjson",
  "authorizationid",
  "state",
]);

export const sanitizeOutput = (value, seen = new WeakSet()) => {
  if (value === null || value === undefined) return value;
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeOutput(entry, seen));
  }
  const clean = {};
  for (const [key, entry] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) continue;
    clean[key] = sanitizeOutput(entry, seen);
  }
  return clean;
};

const sanitizeMetadata = (metadata) =>
  sanitizeOutput(
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata
      : {},
  );

const accountView = (account) => {
  if (!account) return null;
  return {
    id: account.id,
    name: account.name,
    type: account.type,
    provider: account.provider,
    connectionId: account.connectionId || null,
    currency: account.currency,
    balance: account.balance,
    cashBalance: account.cashBalance,
    availableBalance: account.availableBalance,
    isManual: account.isManual,
    isArchived: account.isArchived,
    color: account.color || null,
    metadata: sanitizeMetadata(account.metadata),
    lastSyncAt: account.lastSyncAt || null,
    createdAt: account.createdAt || null,
    updatedAt: account.updatedAt || null,
  };
};

const holdingView = (holding) => ({
  id: holding.id,
  accountId: holding.accountId,
  isin: holding.isin,
  ticker: holding.ticker,
  name: holding.name,
  quantity: holding.quantity,
  costBasis: holding.costBasis,
  price: holding.price,
  currency: holding.currency,
  lastPriceAt: holding.lastPriceAt,
  value: round2((Number(holding.quantity) || 0) * (Number(holding.price) || 0)),
});

const transactionView = (transaction) => ({
  id: transaction.id,
  accountId: transaction.accountId,
  date: transaction.date,
  valueDate: transaction.valueDate,
  amount: transaction.amount,
  currency: transaction.currency,
  label: transaction.label,
  counterparty: transaction.counterparty,
  category: transaction.category,
  subcategory: transaction.subcategory,
  pending: Boolean(transaction.pending),
  isTransfer: Boolean(transaction.isTransfer),
  notes: transaction.notes || null,
});

// ─── Construction des outils ───────────────────────────────────────────────

export function buildMcpTools({
  db,
  repository = null,
  enableBankingBaseUrl = null,
  syncCooldownMs = 30_000,
  onBudgetRestored = null,
} = {}) {
  if (!db) throw new Error("Base de données requise pour les outils MCP");
  const repo = repository || new MageRepository(db);
  const connector = new EnableBankingConnector({
    repository: repo,
    baseUrl: enableBankingBaseUrl,
  });
  const syncService = new SyncService({ repository: repo, connector });
  const market = new MarketDataService({ repository: repo });
  const realEstate = new RealEstateService({ repository: repo });

  const triggerTimes = new Map();

  const enforceCooldown = (kind, username) => {
    if (syncCooldownMs <= 0) return;
    const key = `${kind}:${username}`;
    const now = Date.now();
    const last = triggerTimes.get(key) || 0;
    const remaining = syncCooldownMs - (now - last);
    if (remaining > 0) {
      throw operationError(
        `Synchronisation déjà déclenchée récemment. Réessayez dans ${Math.ceil(remaining / 1000)} s.`,
      );
    }
    triggerTimes.set(key, now);
  };

  const requireAccount = (username, accountId, { owned = false } = {}) => {
    const id = readString(accountId, "accountId", { required: true, max: 100 });
    const account = owned
      ? repo.getOwnedAccount(id, username)
      : repo.getAccount(id, username);
    if (!account) {
      if (owned) {
        const visible = repo.getAccount(id, username);
        if (visible) {
          throw operationError(
            "Seul le propriétaire du compte peut effectuer cette action.",
          );
        }
      }
      throw operationError("Compte introuvable");
    }
    return account;
  };

  const requirePropertyOwner = (username, propertyId) => {
    const id = readString(propertyId, "propertyId", { required: true, max: 64 });
    const property = repo.getProperty(id, username);
    if (!property) throw operationError("Bien introuvable");
    if (!repo.getOwnedProperty(id, username)) {
      throw operationError(
        "Seul le propriétaire du bien peut effectuer cette action.",
      );
    }
    return property;
  };

  const requireLoanOwner = (username, loanId) => {
    const id = readString(loanId, "loanId", { required: true, max: 64 });
    const loan = repo.getLoan(id, username);
    if (!loan) throw operationError("Prêt introuvable");
    if (!repo.getOwnedLoan(id, username)) {
      throw operationError(
        "Seul le propriétaire du prêt peut effectuer cette action.",
      );
    }
    return loan;
  };

  const managedAccountSource = (username, account) => {
    if (account.type === "REAL_ESTATE") {
      return repo
        .listProperties(username)
        .some((property) => property.accountId === account.id)
        ? "Immobilier"
        : null;
    }
    if (account.type === "LOAN") {
      return repo
        .listLoans(username)
        .some((loan) => loan.accountId === account.id)
        ? "Prêts"
        : null;
    }
    return null;
  };

  const loadFxRates = async (username) => {
    const currencies = new Set();
    for (const account of repo.listAccounts(username)) {
      if (account.currency) currencies.add(account.currency);
    }
    for (const holding of repo.listAllHoldings(username)) {
      if (holding.currency) currencies.add(holding.currency);
    }
    try {
      return await market.preloadFxRates([...currencies]);
    } catch {
      return { EUR: 1 };
    }
  };

  const scopeFor = (username) => resolveBudgetScopeId(db, username);

  const requireBackupId = (args) =>
    readString(pick(args, "backupId", "backup_id"), "backupId", {
      required: true,
      max: 100,
    });

  const strategyForMonth = (username, month) => {
    const scopeId = scopeFor(username);
    const resolved = savings.getStrategyForMonth(db, scopeId, month);
    return {
      scopeId,
      strategy: resolved.strategy,
      isCustom: resolved.isCustom,
      inheritedFrom: resolved.inheritedFrom || null,
    };
  };

  const buildEmptyStrategy = (username) => {
    const household = tricount.resolveHousehold(db, username, null);
    return {
      household: {
        enabled: household.enabled,
        mode: household.mode,
        members: household.members.map((member) => ({
          id: member.id,
          name: member.name,
          displayName: member.name,
        })),
        person1: household.members[0] || { id: "person1", name: username },
        person2: household.members[1] || { id: "person2", name: "Personne 2" },
        splitMode: "proportional",
      },
      incomes: [],
      pockets: [],
      horizonYears: 10,
    };
  };

  const findPocket = (strategy, pocketId) => {
    if (!pocketId || !strategy || !Array.isArray(strategy.pockets)) return null;
    return strategy.pockets.find((pocket) => pocket && pocket.id === pocketId) || null;
  };

  const findSubPocket = (pocket, subPocketId) => {
    if (!pocket || !subPocketId || !Array.isArray(pocket.subItems)) return null;
    return (
      pocket.subItems.find((item) => item && item.id === subPocketId) || null
    );
  };

  const listBudgetStrategyForMonth = (username, month) => {
    const { strategy } = strategyForMonth(username, month);
    return strategy;
  };

  const parseExpenseFields = (
    raw,
    { username, existing = null, requireCore = true } = {},
  ) => {
    const date = readDate(pick(raw, "date"), "date", { required: false });
    const monthArg = readMonth(pick(raw, "month"), "month", { required: false });
    let resolvedDate = date || (existing ? existing.date : null);
    let resolvedMonth = monthArg || (existing ? existing.month : null);
    // Changement de mois seul : on conserve le quantième existant.
    if (!date && monthArg && existing) {
      const day = String(existing.date || "").slice(8, 10) || "01";
      resolvedDate = `${monthArg}-${day}`;
      if (!tricount.isValidDate(resolvedDate)) resolvedDate = `${monthArg}-01`;
    }
    // Changement de date seul : le mois suit la nouvelle date.
    if (date && !monthArg) resolvedMonth = date.slice(0, 7);
    if (!resolvedDate && resolvedMonth) resolvedDate = `${resolvedMonth}-01`;
    if (requireCore && !resolvedDate) {
      throw inputError("Paramètre requis : date (AAAA-MM-JJ) ou month (AAAA-MM)");
    }
    if (resolvedDate) {
      if (!resolvedMonth) resolvedMonth = resolvedDate.slice(0, 7);
      if (resolvedMonth !== resolvedDate.slice(0, 7)) {
        throw inputError("month ne correspond pas à la date");
      }
    }

    const labelRaw = pick(raw, "label");
    let label = existing ? existing.label : null;
    if (labelRaw !== undefined) {
      label = readString(labelRaw, "label", { required: true, max: 255 });
    } else if (requireCore) {
      throw inputError("Paramètre requis : label");
    }

    const amountRaw = pick(raw, "amount");
    let amount = existing ? existing.amount : null;
    if (amountRaw !== undefined) {
      amount = readNumber(amountRaw, "amount", {
        required: true,
        min: 0.01,
        max: 1e9,
      });
      amount = round2(amount);
    } else if (requireCore) {
      throw inputError("Paramètre requis : amount");
    }

    const strategy = resolvedMonth
      ? listBudgetStrategyForMonth(username, resolvedMonth)
      : null;

    const pocketIdRaw = pick(raw, "pocketId", "pocket_id");
    let pocketId = existing ? existing.pocketId : "unallocated";
    if (pocketIdRaw !== undefined) {
      pocketId =
        readString(pocketIdRaw, "pocketId", { max: 120, fallback: "unallocated" }) ||
        "unallocated";
    }
    const pocket = findPocket(strategy, pocketId);

    const pocketNameRaw = pick(raw, "pocketName", "pocket_name");
    let pocketName = existing ? existing.pocketName : null;
    if (pocketNameRaw !== undefined) {
      pocketName = readString(pocketNameRaw, "pocketName", {
        max: 160,
        fallback: null,
      });
    } else if (pocket) {
      pocketName = pocket.name;
    } else if (pocketId === "unallocated" && !existing) {
      pocketName = "Autre / Non classé";
    }

    const subPocketIdRaw = pick(raw, "subPocketId", "sub_pocket_id");
    let subPocketId = existing ? existing.subPocketId : null;
    if (subPocketIdRaw !== undefined) {
      subPocketId = readString(subPocketIdRaw, "subPocketId", {
        max: 120,
        fallback: null,
      });
    }
    const subPocket = findSubPocket(pocket, subPocketId);
    const subPocketNameRaw = pick(raw, "subPocketName", "sub_pocket_name");
    let subPocketName = existing ? existing.subPocketName : null;
    if (subPocketNameRaw !== undefined) {
      subPocketName = readString(subPocketNameRaw, "subPocketName", {
        max: 160,
        fallback: null,
      });
    } else if (subPocket) {
      subPocketName = subPocket.name;
    }

    const payerRaw = pick(raw, "payerPersonId", "payer_person_id");
    let payerPersonId = existing ? existing.payerPersonId : "person1";
    if (payerRaw !== undefined) {
      payerPersonId = readString(payerRaw, "payerPersonId", {
        required: true,
        max: 60,
      });
    }

    const splitMethodRaw = pick(raw, "splitMethod", "split_method");
    let splitMethod = existing ? existing.splitMethod : "50_50";
    if (splitMethodRaw !== undefined) {
      splitMethod = readString(splitMethodRaw, "splitMethod", {
        required: true,
        max: 80,
      });
      if (
        !["50_50", "proportional", "custom", "fixed"].includes(splitMethod) &&
        !/^100_[A-Za-z0-9_-]{1,60}$/.test(splitMethod)
      ) {
        throw inputError(
          "splitMethod invalide (50_50, proportional, custom, fixed ou 100_<personne>)",
        );
      }
    }

    const splitAmountsRaw = pick(raw, "splitAmounts", "split_amounts");
    let splitAmounts = existing ? existing.splitAmounts || null : null;
    if (splitAmountsRaw !== undefined && splitAmountsRaw !== null) {
      const entries = readPlainObject(splitAmountsRaw, "splitAmounts");
      const clean = {};
      for (const [key, value] of Object.entries(entries)) {
        const keyName = readString(key, "splitAmounts (clé)", {
          required: true,
          max: 60,
        });
        const amountValue = readNumber(value, `splitAmounts.${keyName}`, {
          min: 0,
          max: 1e9,
        });
        clean[keyName] = round2(amountValue ?? 0);
      }
      splitAmounts = clean;
    }

    const nature = readEnum(
      pick(raw, "nature"),
      "nature",
      ["expense", "placement"],
      existing ? existing.nature || "expense" : "expense",
    );

    const source = readEnum(
      pick(raw, "source"),
      "source",
      ["manual", "bank_import"],
      existing ? existing.source || "manual" : "manual",
    );

    const notesRaw = pick(raw, "notes");
    let notes = existing ? existing.notes : null;
    if (notesRaw !== undefined) {
      notes = readString(notesRaw, "notes", { max: 2000, fallback: null });
    }
    const bankAccountRaw = pick(raw, "bankAccount", "bank_account");
    let bankAccount = existing ? existing.bankAccount : null;
    if (bankAccountRaw !== undefined) {
      bankAccount = readString(bankAccountRaw, "bankAccount", {
        max: 160,
        fallback: null,
      });
    }
    const bankReferenceRaw = pick(raw, "bankReference", "bank_reference");
    let bankReference = existing ? existing.bankReference : null;
    if (bankReferenceRaw !== undefined) {
      bankReference = readString(bankReferenceRaw, "bankReference", {
        max: 255,
        fallback: null,
      });
    }
    const bankRowIdRaw = pick(raw, "bankRowId", "bank_row_id");
    let bankRowId = existing ? existing.bankRowId : null;
    if (bankRowIdRaw !== undefined) {
      bankRowId = readString(bankRowIdRaw, "bankRowId", {
        max: 255,
        fallback: null,
      });
    }

    return {
      date: resolvedDate,
      month: resolvedMonth,
      label,
      amount,
      payerPersonId,
      pocketId,
      pocketName,
      subPocketId,
      subPocketName,
      splitMethod,
      splitAmounts,
      nature,
      source,
      notes,
      bankAccount,
      bankReference,
      bankRowId,
    };
  };

  const parseIncomeFields = (
    raw,
    { existing = null, requireCore = true } = {},
  ) => {
    const date = readDate(pick(raw, "date"), "date", { required: false });
    const monthArg = readMonth(pick(raw, "month"), "month", { required: false });
    let resolvedDate = date || (existing ? existing.date : null);
    let resolvedMonth = monthArg || (existing ? existing.month : null);
    // Changement de mois seul : on conserve le quantième existant.
    if (!date && monthArg && existing) {
      const day = String(existing.date || "").slice(8, 10) || "01";
      resolvedDate = `${monthArg}-${day}`;
      if (!tricount.isValidDate(resolvedDate)) resolvedDate = `${monthArg}-01`;
    }
    // Changement de date seul : le mois suit la nouvelle date.
    if (date && !monthArg) resolvedMonth = date.slice(0, 7);
    if (!resolvedDate && resolvedMonth) resolvedDate = `${resolvedMonth}-01`;
    if (requireCore && !resolvedDate) {
      throw inputError("Paramètre requis : date (AAAA-MM-JJ) ou month (AAAA-MM)");
    }
    if (resolvedDate) {
      if (!resolvedMonth) resolvedMonth = resolvedDate.slice(0, 7);
      if (resolvedMonth !== resolvedDate.slice(0, 7)) {
        throw inputError("month ne correspond pas à la date");
      }
    }

    const labelRaw = pick(raw, "label");
    let label = existing ? existing.label : null;
    if (labelRaw !== undefined) {
      label = readString(labelRaw, "label", { required: true, max: 255 });
    } else if (requireCore) {
      throw inputError("Paramètre requis : label");
    }

    const amountRaw = pick(raw, "amount");
    let amount = existing ? existing.amount : null;
    if (amountRaw !== undefined) {
      amount = round2(
        readNumber(amountRaw, "amount", { required: true, min: 0.01, max: 1e9 }),
      );
    } else if (requireCore) {
      throw inputError("Paramètre requis : amount");
    }

    const beneficiaryRaw = pick(
      raw,
      "beneficiaryPersonId",
      "beneficiary_person_id",
    );
    let beneficiaryPersonId = existing ? existing.beneficiaryPersonId : "person1";
    if (beneficiaryRaw !== undefined) {
      beneficiaryPersonId = readString(beneficiaryRaw, "beneficiaryPersonId", {
        required: true,
        max: 60,
      });
    }

    const source = readEnum(
      pick(raw, "source"),
      "source",
      ["manual", "bank_import"],
      existing ? existing.source || "manual" : "manual",
    );

    const notes = readString(pick(raw, "notes"), "notes", {
      max: 2000,
      fallback: existing ? existing.notes : null,
    });
    const bankAccount = readString(
      pick(raw, "bankAccount", "bank_account"),
      "bankAccount",
      { max: 160, fallback: existing ? existing.bankAccount : null },
    );
    const bankReference = readString(
      pick(raw, "bankReference", "bank_reference"),
      "bankReference",
      { max: 255, fallback: existing ? existing.bankReference : null },
    );
    const bankRowId = readString(
      pick(raw, "bankRowId", "bank_row_id"),
      "bankRowId",
      { max: 255, fallback: existing ? existing.bankRowId : null },
    );

    return {
      date: resolvedDate,
      month: resolvedMonth,
      label,
      amount,
      beneficiaryPersonId,
      source,
      notes,
      bankAccount,
      bankReference,
      bankRowId,
    };
  };

  const findIdempotentExpense = (scopeId, fields) => {
    if (!fields.bankRowId && !fields.bankReference) return null;
    const data = tricount.readTricountData(db, scopeId, { month: fields.month });
    const existing =
      data.expenses.find(
        (expense) =>
          (fields.bankRowId && expense.bankRowId === fields.bankRowId) ||
          (fields.bankReference &&
            expense.bankReference === fields.bankReference),
      ) || null;
    if (existing) return { existing };
    if (
      tricount.isTricountOperationTombstoned(
        db,
        scopeId,
        "expense",
        fields,
      )
    ) {
      return { tombstoned: true };
    }
    return null;
  };

  const findIdempotentIncome = (scopeId, fields) => {
    if (!fields.bankRowId && !fields.bankReference) return null;
    const data = tricount.readTricountData(db, scopeId, { month: fields.month });
    const existing =
      data.incomes.find(
        (income) =>
          (fields.bankRowId && income.bankRowId === fields.bankRowId) ||
          (fields.bankReference &&
            income.bankReference === fields.bankReference),
      ) || null;
    if (existing) return { existing };
    if (
      tricount.isTricountOperationTombstoned(db, scopeId, "income", fields)
    ) {
      return { tombstoned: true };
    }
    return null;
  };

  const TOMBSTONE_REASON =
    "Opération supprimée précédemment : la référence bancaire est bloquée pour éviter sa recréation.";

  const pocketSubItemsInput = (value) => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value)) {
      throw inputError("Paramètre subItems : tableau attendu");
    }
    return value.map((raw, index) => {
      const item = readPlainObject(raw, `subItems[${index}]`, { required: true });
      const name = readString(pick(item, "name"), `subItems[${index}].name`, {
        required: true,
        max: 120,
      });
      const amount = readNumber(pick(item, "amount"), `subItems[${index}].amount`, {
        min: 0,
        max: 1e9,
      });
      const personId = readString(
        pick(item, "personId", "person_id"),
        `subItems[${index}].personId`,
        { max: 60, fallback: null },
      );
      const currentAmount = readNumber(
        pick(item, "currentAmount", "current_amount"),
        `subItems[${index}].currentAmount`,
        { min: 0, max: 1e12 },
      );
      const targetAmount = readNumber(
        pick(item, "targetAmount", "target_amount"),
        `subItems[${index}].targetAmount`,
        { min: 0, max: 1e12 },
      );
      const expectedReturnRate = readNumber(
        pick(item, "expectedReturnRate", "expected_return_rate"),
        `subItems[${index}].expectedReturnRate`,
        { min: -100, max: 100 },
      );
      return {
        id: readString(pick(item, "id"), `subItems[${index}].id`, {
          max: 120,
          fallback: `sub-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        }),
        name,
        amount: round2(amount ?? 0),
        ...(personId ? { personId } : {}),
        ...(currentAmount != null ? { currentAmount: round2(currentAmount) } : {}),
        ...(targetAmount != null ? { targetAmount: round2(targetAmount) } : {}),
        ...(expectedReturnRate != null
          ? { expectedReturnRate }
          : {}),
      };
    });
  };

  const parsePocketFields = (raw, { existing = null, pocketCount = 0 } = {}) => {
    const nameValue = pick(raw, "name");
    let name = existing ? existing.name : null;
    if (nameValue !== undefined) {
      name = readString(nameValue, "name", { required: true, max: 120 });
    } else if (!existing) {
      throw inputError("Paramètre requis : name");
    }

    const categories = [
      "fixed_expense",
      "savings_goal",
      "investment",
      "emergency",
      "leisure",
    ];
    const category = readEnum(
      pick(raw, "category"),
      "category",
      categories,
      existing ? existing.category : "savings_goal",
    );
    const allocationType = readEnum(
      pick(raw, "allocationType", "allocation_type"),
      "allocationType",
      ["fixed", "percent"],
      existing ? existing.allocationType : "fixed",
    );
    const allocationValueRaw = pick(raw, "allocationValue", "allocation_value");
    let allocationValue = existing ? Number(existing.allocationValue) || 0 : 0;
    if (allocationValueRaw !== undefined) {
      allocationValue = readNumber(allocationValueRaw, "allocationValue", {
        required: true,
        min: 0,
        max: 1e9,
      });
    }
    if (allocationType === "percent" && allocationValue > 100) {
      throw inputError("allocationValue en pourcentage doit rester <= 100");
    }

    const currentRaw = pick(raw, "currentAmount", "current_amount");
    let currentAmount = existing ? Number(existing.currentAmount) || 0 : 0;
    if (currentRaw !== undefined) {
      currentAmount = readNumber(currentRaw, "currentAmount", {
        min: 0,
        max: 1e12,
      });
    }
    const targetRaw = pick(raw, "targetAmount", "target_amount");
    let targetAmount =
      existing && existing.targetAmount != null
        ? Number(existing.targetAmount)
        : undefined;
    if (targetRaw !== undefined && targetRaw !== null) {
      targetAmount = readNumber(targetRaw, "targetAmount", {
        min: 0,
        max: 1e12,
      });
    }
    const rateRaw = pick(raw, "expectedReturnRate", "expected_return_rate");
    let expectedReturnRate = existing
      ? Number(existing.expectedReturnRate) || 0
      : 0;
    if (rateRaw !== undefined) {
      expectedReturnRate = readNumber(rateRaw, "expectedReturnRate", {
        min: -100,
        max: 100,
      });
    }

    const palette = [
      "#6366f1",
      "#06b6d4",
      "#10b981",
      "#f59e0b",
      "#8b5cf6",
      "#ec4899",
      "#f43f5e",
      "#84cc16",
    ];
    let color = existing ? existing.color : undefined;
    const colorRaw = pick(raw, "color");
    if (colorRaw !== undefined) {
      color = readColor(colorRaw, "color");
    }
    if (!color) {
      color = palette[(existing ? 0 : pocketCount) % palette.length];
    }

    const ownership = readString(
      pick(raw, "ownership"),
      "ownership",
      { max: 60, fallback: existing ? existing.ownership || "shared" : "shared" },
    );
    const splitMethodRaw = pick(raw, "splitMethod", "split_method");
    let splitMethod = existing ? existing.splitMethod : "50_50";
    if (splitMethodRaw !== undefined) {
      splitMethod = readString(splitMethodRaw, "splitMethod", {
        required: true,
        max: 60,
      });
      if (
        !["50_50", "proportional", "custom", "fixed"].includes(splitMethod) &&
        !/^100_[A-Za-z0-9_-]{1,50}$/.test(splitMethod)
      ) {
        throw inputError("splitMethod de poche invalide");
      }
    }
    const pocketTypeRaw = pick(raw, "pocketType", "pocket_type");
    let pocketType =
      existing && existing.pocketType ? existing.pocketType : undefined;
    if (pocketTypeRaw !== undefined) {
      pocketType = readEnum(pocketTypeRaw, "pocketType", ["expense", "placement"], undefined);
    }
    if (pocketType === undefined) {
      pocketType = category === "fixed_expense" ? "expense" : "placement";
    }

    const notes = readString(pick(raw, "notes"), "notes", {
      max: 2000,
      fallback: existing ? existing.notes ?? "" : "",
    });

    const subItemsRaw = pick(raw, "subItems", "sub_items");
    const subItems =
      subItemsRaw !== undefined
        ? pocketSubItemsInput(subItemsRaw)
        : existing && Array.isArray(existing.subItems)
          ? existing.subItems
          : undefined;

    const optionalMoney = (keys, name) => {
      const value = pick(raw, ...keys);
      if (value === undefined) return existing ? existing[name] : undefined;
      if (value === null) return undefined;
      return round2(readNumber(value, name, { min: 0, max: 1e12 }));
    };
    const readNumberRecord = (keys, name) => {
      const value = pick(raw, ...keys);
      if (value === undefined) return existing ? existing[name] : undefined;
      if (value === null) return undefined;
      const record = readPlainObject(value, name, { required: true });
      const clean = {};
      for (const [key, entry] of Object.entries(record)) {
        clean[key] = round2(
          readNumber(entry, `${name}.${key}`, { min: 0, max: 1e12 }) ?? 0,
        );
      }
      return clean;
    };

    const pocket = {
      id: existing ? existing.id : `poc-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
      name,
      category,
      allocationType,
      allocationValue: round2(allocationValue),
      currentAmount: round2(currentAmount),
      ...(targetAmount !== undefined ? { targetAmount: round2(targetAmount) } : {}),
      expectedReturnRate,
      color,
      notes,
      ...(subItems !== undefined ? { subItems } : {}),
      ownership,
      splitMethod,
      pocketType,
    };
    const optionals = {
      person1Amount: optionalMoney(["person1Amount", "person1_amount"], "person1Amount"),
      person2Amount: optionalMoney(["person2Amount", "person2_amount"], "person2Amount"),
      person1Current: optionalMoney(["person1Current", "person1_current"], "person1Current"),
      person2Current: optionalMoney(["person2Current", "person2_current"], "person2Current"),
      person1Target: optionalMoney(["person1Target", "person1_target"], "person1Target"),
      person2Target: optionalMoney(["person2Target", "person2_target"], "person2Target"),
      memberAmounts: readNumberRecord(["memberAmounts", "member_amounts"], "memberAmounts"),
      memberCurrent: readNumberRecord(["memberCurrent", "member_current"], "memberCurrent"),
      memberTarget: readNumberRecord(["memberTarget", "member_target"], "memberTarget"),
    };
    for (const [key, value] of Object.entries(optionals)) {
      if (value !== undefined) pocket[key] = value;
    }
    return pocket;
  };

  const readSettingsRow = (username) => {
    if (!tableExists(db, "user_settings")) return null;
    const row = db
      .prepare("SELECT settings_json FROM user_settings WHERE user_id = ?")
      .get(String(username));
    if (!row?.settings_json) return null;
    try {
      const parsed = JSON.parse(row.settings_json);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch {
      return null;
    }
  };

  // ─── Définition d'outil ──────────────────────────────────────────────────

  const tool = (definition) => {
    const handler = definition.handler;
    return {
      ...definition,
      handler: async (ctx) => {
        try {
          return await handler({ ...ctx, db, repository: repo });
        } catch (error) {
          if (error instanceof McpToolError) throw error;
          if (DOMAIN_ERRORS.some((Cls) => error instanceof Cls)) {
            throw new McpToolError(error.message || "Opération refusée", {
              code: -32002,
            });
          }
          throw error;
        }
      },
    };
  };

  const tools = [];

  // ─── Profil ───────────────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "get_profile",
      description: "Retourne le nom du profil MAGE authentifié.",
      scope: "read:profile",
      inputSchema: objectSchema({}),
      handler: ({ username }) => ({ username }),
    }),
  );

  // ─── Synthèse et comptes ──────────────────────────────────────────────────

  tools.push(
    tool({
      name: "get_net_worth",
      description:
        "Calcule la valeur nette du patrimoine en EUR : actifs, dettes, répartition par type et par propriétaire, compteurs et devises manquantes.",
      scope: "read:accounts",
      inputSchema: objectSchema({}),
      handler: async ({ username }) => {
        for (const loan of repo.listLoans(username)) {
          try {
            syncLoanAccount(repo, loan, username);
          } catch {
            // Un prêt incomplet ne bloque pas la synthèse.
          }
        }
        const overview = repo.getOverview(username, {
          fxRates: await loadFxRates(username),
        });
        return {
          baseCurrency: "EUR",
          totals: overview.totals,
          byType: overview.byType,
          perOwner: overview.perOwner,
          counts: overview.counts,
          fx: overview.fx,
        };
      },
    }),
    tool({
      name: "list_accounts",
      description:
        "Liste les comptes du profil (compte courant, épargne, investissement, crypto, immobilier, prêt) avec leurs parts de propriété. Le paramètre includeArchived inclut les comptes archivés.",
      scope: "read:accounts",
      inputSchema: objectSchema({
        includeArchived: bool("Inclure les comptes archivés (false par défaut)."),
      }),
      handler: ({ username, args }) => {
        const includeArchived = readBool(args.includeArchived, "includeArchived", false);
        return repo
          .listAccounts(username, { includeArchived })
          .map((account) => ({
            ...accountView(account),
            ownerships: repo.listOwnerships(account.id, username),
          }));
      },
    }),
    tool({
      name: "get_account",
      description:
        "Retourne le détail d'un compte : soldes, positions, parts de propriété et derniers relevés de solde.",
      scope: "read:accounts",
      inputSchema: objectSchema(
        { accountId: str("Identifiant du compte.") },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId);
        return {
          account: accountView(account),
          holdings: repo.listHoldings(account.id, username).map(holdingView),
          ownerships: repo.listOwnerships(account.id, username),
          snapshots: repo.listSnapshots(account.id, username).slice(-365),
        };
      },
    }),
    tool({
      name: "get_account_balance_history",
      description: "Liste les relevés de solde quotidiens d'un compte.",
      scope: "read:accounts",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          from: str("Date de début AAAA-MM-JJ (optionnelle)."),
          to: str("Date de fin AAAA-MM-JJ (optionnelle)."),
        },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId);
        const from = readDate(args.from, "from");
        const to = readDate(args.to, "to");
        return {
          accountId: account.id,
          snapshots: repo.listSnapshots(account.id, username, { from, to }),
        };
      },
    }),
    tool({
      name: "get_account_ownership",
      description: "Retourne les parts de propriété d'un compte.",
      scope: "read:accounts",
      inputSchema: objectSchema(
        { accountId: str("Identifiant du compte.") },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId);
        return {
          accountId: account.id,
          ownerships: repo.listOwnerships(account.id, username),
        };
      },
    }),
    tool({
      name: "get_household_overview",
      description:
        "Retourne la vue foyer : comptes possédés et comptes partagés en lecture avec le profil, avec totaux par devise. Les comptes privés des autres membres sont exclus.",
      scope: "read:accounts",
      inputSchema: objectSchema({}),
      handler: ({ username }) =>
        sanitizeOutput(getHouseholdOverview(db, username)),
    }),
    tool({
      name: "get_account_shares",
      description:
        "Retourne les partages en lecture d'un compte possédé et la liste des membres actifs disponibles pour un partage.",
      scope: "read:accounts",
      inputSchema: objectSchema(
        { accountId: str("Identifiant du compte.") },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        return sanitizeOutput({
          accountId: account.id,
          shares: listAccountShares(db, account.id),
          members: listPublicAccounts(db)
            .filter((member) => member.username !== username)
            .map((member) => ({
              username: member.username,
              displayName: member.displayName,
            })),
        });
      },
    }),
    tool({
      name: "set_account_shares",
      description:
        "Remplace la liste des membres autorisés à lire un compte possédé (partage en lecture seule). Une liste vide retire tous les partages. Les écritures restent réservées au propriétaire.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          members: arr(
            "Identifiants des membres autorisés en lecture (liste vide pour retirer tous les partages).",
            str("Identifiant du membre."),
          ),
        },
        ["accountId", "members"],
      ),
      handler: ({ username, args, req }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        if (!Array.isArray(args.members)) {
          throw inputError("Paramètre members : tableau attendu");
        }
        const members = args.members.map((entry, index) => {
          if (typeof entry !== "string") {
            throw inputError(`Paramètre members[${index}] : texte attendu`);
          }
          return entry;
        });
        const shares = replaceAccountShares(db, {
          accountId: account.id,
          ownerId: username,
          members,
          actor: username,
        });
        logAudit(db, {
          req,
          username,
          action: "account.shares_updated",
          status: "success",
          metadata: {
            accountId: account.id,
            members: shares.map((share) => share.memberUsername),
          },
        });
        return { accountId: account.id, shares };
      },
    }),
    tool({
      name: "create_account",
      description:
        "Crée un compte manuel (hors immobilier et prêt) et enregistre son relevé de solde du jour.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        {
          name: str("Nom du compte."),
          type: str(
            "Type de compte : CHECKING, SAVINGS, PEA, SECURITIES, CRYPTO, EMPLOYEE_SAVINGS ou OTHER.",
          ),
          currency: str("Devise sur 3 lettres (EUR par défaut)."),
          balance: num("Solde initial (0 par défaut)."),
          cashBalance: num("Liquidités disponibles pour un compte d'investissement."),
          color: str("Couleur d'affichage."),
        },
        ["name"],
      ),
      handler: ({ username, args }) => {
        const name = readString(args.name, "name", { required: true, max: 120 });
        const type = readEnum(
          args.type,
          "type",
          ["CHECKING", "SAVINGS", "PEA", "SECURITIES", "CRYPTO", "EMPLOYEE_SAVINGS", "OTHER"],
          "OTHER",
        );
        const currency = readCurrency(args.currency, "currency", "EUR");
        const balance = round2(
          readNumber(args.balance, "balance", { min: -1e12, max: 1e12 }) ?? 0,
        );
        const cashBalanceRaw = pick(args, "cashBalance", "cash_balance");
        const cashBalance =
          cashBalanceRaw === undefined || cashBalanceRaw === null
            ? null
            : round2(
                readNumber(cashBalanceRaw, "cashBalance", { min: -1e12, max: 1e12 }),
              );
        const account = repo.createAccount(username, {
          provider: PROVIDERS.MANUAL,
          name,
          type,
          currency,
          balance,
          cashBalance,
          color: readColor(args.color, "color"),
          isManual: true,
          metadata: {},
        });
        repo.saveSnapshot(username, account.id, todayIso(), balance, currency, "manual");
        return { account: accountView(account) };
      },
    }),
    tool({
      name: "update_account",
      description:
        "Modifie un compte manuel ou synchronisé (nom, type, devise, solde, liquidités, couleur, archivage). Refusé pour un compte géré par un bien immobilier ou un prêt.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          name: str("Nouveau nom."),
          type: str("Nouveau type (hors REAL_ESTATE et LOAN)."),
          currency: str("Nouvelle devise sur 3 lettres."),
          balance: num("Nouveau solde."),
          cashBalance: num("Nouvelles liquidités."),
          color: str("Nouvelle couleur."),
          isArchived: bool("Archiver ou désarchiver le compte."),
        },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        const source = managedAccountSource(username, account);
        if (source) {
          throw operationError(
            `Ce compte est géré depuis l'onglet ${source}. Modifiez-le depuis sa fiche source.`,
          );
        }
        const patch = {};
        if (args.name !== undefined) {
          patch.name = readString(args.name, "name", { required: true, max: 120 });
        }
        if (args.type !== undefined) {
          const nextType = readEnum(args.type, "type", ACCOUNT_TYPES, account.type);
          if (nextType === "REAL_ESTATE" || nextType === "LOAN") {
            throw inputError(
              "Un compte ne peut pas devenir immobilier ou prêt depuis cet outil.",
            );
          }
          if (
            INVESTMENT_TYPES.has(account.type) &&
            !INVESTMENT_TYPES.has(nextType) &&
            repo.listHoldings(account.id, username).length > 0
          ) {
            throw operationError(
              "Supprimez les positions de ce compte avant de le transformer en compte non investissement.",
            );
          }
          patch.type = nextType;
        }
        if (args.currency !== undefined) {
          patch.currency = readCurrency(args.currency, "currency", account.currency);
        }
        if (args.balance !== undefined) {
          patch.balance = round2(
            readNumber(args.balance, "balance", {
              required: true,
              min: -1e12,
              max: 1e12,
            }),
          );
        }
        const cashRaw = pick(args, "cashBalance", "cash_balance");
        if (cashRaw !== undefined) {
          patch.cashBalance =
            cashRaw === null
              ? null
              : round2(
                  readNumber(cashRaw, "cashBalance", {
                    min: -1e12,
                    max: 1e12,
                  }),
                );
        }
        if (args.color !== undefined) patch.color = readColor(args.color, "color");
        if (args.isArchived !== undefined) {
          patch.isArchived = readBool(args.isArchived, "isArchived", false);
        }
        const updated = repo.updateAccount(account.id, username, patch);
        return { account: accountView(updated) };
      },
    }),
    tool({
      name: "delete_account",
      description:
        "Supprime un compte et ses dépendances. Refusé pour un compte lié à un bien immobilier ou à un prêt.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        { accountId: str("Identifiant du compte.") },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        const source = managedAccountSource(username, account);
        if (source) {
          throw operationError(
            source === "Immobilier"
              ? "Ce compte est lié à un bien immobilier. Supprimez le bien depuis l'outil delete_property."
              : "Ce compte est lié à un prêt. Supprimez le prêt depuis l'outil delete_loan.",
          );
        }
        const deleted = repo.deleteAccount(account.id, username);
        if (!deleted) throw operationError("Compte introuvable");
        return { deleted: true, accountId: account.id };
      },
    }),
    tool({
      name: "set_account_ownership",
      description:
        "Remplace les parts de propriété d'un compte. La somme des parts reste <= 100 % ; le reliquat revient au propriétaire du compte.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          shares: arr(
            "Parts de propriété.",
            objectSchema(
              {
                ownerName: str("Nom du profil propriétaire."),
                sharePercent: num("Part en pourcentage (0 à 100)."),
              },
              ["ownerName", "sharePercent"],
            ),
          ),
        },
        ["accountId", "shares"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        if (!Array.isArray(args.shares)) {
          throw inputError("Paramètre shares : tableau attendu");
        }
        let shares;
        try {
          shares = normalizeShares(
            args.shares.map((share) => ({
              ownerName: pick(share || {}, "ownerName", "owner_name"),
              sharePercent: pick(share || {}, "sharePercent", "share_percent"),
            })),
          );
        } catch (error) {
          if (error instanceof OwnershipError) throw inputError(error.message);
          throw error;
        }
        for (const share of shares) {
          if (!hasUserPassword(db, share.ownerName)) {
            throw operationError(
              `Le profil « ${share.ownerName} » n'existe pas ou n'a pas de mot de passe.`,
            );
          }
        }
        const ownerships = repo.replaceOwnerships(account.id, username, shares);
        if (ownerships == null) throw operationError("Compte introuvable");
        return { accountId: account.id, ownerships };
      },
    }),
    tool({
      name: "add_balance_snapshot",
      description: "Enregistre un relevé de solde manuel pour un compte à une date donnée.",
      scope: "write:accounts",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          balance: num("Solde du compte."),
          date: str("Date AAAA-MM-JJ (aujourd'hui par défaut)."),
          currency: str("Devise sur 3 lettres (celle du compte par défaut)."),
        },
        ["accountId", "balance"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        const balance = round2(
          readNumber(args.balance, "balance", {
            required: true,
            min: -1e12,
            max: 1e12,
          }),
        );
        const date = readDate(args.date, "date") || todayIso();
        const currency = readCurrency(args.currency, "currency", account.currency);
        repo.saveSnapshot(username, account.id, date, balance, currency, "manual");
        return { accountId: account.id, date, balance, currency };
      },
    }),
  );

  // ─── Positions ────────────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "list_holdings",
      description:
        "Liste les positions d'investissement du profil, avec leur valeur calculée (quantité x prix).",
      scope: "read:holdings",
      inputSchema: objectSchema({
        accountId: str("Filtrer sur un compte (optionnel)."),
      }),
      handler: ({ username, args }) => {
        const accountIdRaw = pick(args, "accountId", "account_id");
        let holdings;
        if (accountIdRaw !== undefined && accountIdRaw !== null) {
          const account = requireAccount(username, accountIdRaw);
          holdings = repo.listHoldings(account.id, username);
        } else {
          holdings = repo.listAllHoldings(username);
        }
        return holdings.map(holdingView);
      },
    }),
    tool({
      name: "list_account_holdings",
      description: "Liste les positions d'un compte d'investissement.",
      scope: "read:holdings",
      inputSchema: objectSchema(
        { accountId: str("Identifiant du compte.") },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId);
        return {
          accountId: account.id,
          holdings: repo.listHoldings(account.id, username).map(holdingView),
        };
      },
    }),
    tool({
      name: "upsert_holding",
      description:
        "Crée ou met à jour une position dans un compte d'investissement (PEA, titres, crypto, épargne salariale). Si le prix est absent et le ticker connu, le cours du marché est utilisé.",
      scope: "write:holdings",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte d'investissement."),
          isin: str("Code ISIN (optionnel)."),
          ticker: str("Ticker Yahoo (ex. CW8.PA)."),
          name: str("Nom de l'instrument."),
          quantity: num("Quantité détenue."),
          costBasis: num("Prix de revient unitaire (optionnel)."),
          price: num("Prix actuel unitaire (optionnel)."),
          currency: str("Devise sur 3 lettres (EUR par défaut)."),
        },
        ["accountId", "quantity"],
      ),
      handler: async ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        if (!INVESTMENT_TYPES.has(account.type)) {
          throw operationError(
            "Ajoutez des positions sur un compte PEA, titres, crypto ou épargne salariale.",
          );
        }
        let isin = readString(pick(args, "isin"), "isin", { max: 12 });
        if (isin) isin = isin.toUpperCase();
        if (isin && !isIsin(isin)) throw inputError("ISIN invalide");
        let ticker = readString(pick(args, "ticker"), "ticker", { max: 30 });
        if (ticker) ticker = normalizeTicker(ticker);
        let name = readString(pick(args, "name"), "name", { max: 160 });
        let price = readNumber(pick(args, "price"), "price", { min: 0, max: 1e12 });
        let currency = readCurrency(
          pick(args, "currency"),
          "currency",
          "EUR",
        );
        const quantity = readNumber(pick(args, "quantity"), "quantity", {
          required: true,
          min: 0,
          max: 1e12,
        });
        const costBasis = readNumber(
          pick(args, "costBasis", "cost_basis"),
          "costBasis",
          { min: 0, max: 1e12 },
        );

        if (isin && !ticker) {
          const resolved = await market.resolveIsin(isin);
          if (!resolved?.resolved) {
            throw operationError(
              "ISIN non résolu. Vérifiez l'ISIN ou saisissez directement le ticker Yahoo et un prix.",
            );
          }
          ticker = resolved.ticker;
          name = name || resolved.name;
        }
        if (ticker && price == null) {
          try {
            const quote = await market.getQuote(ticker);
            price = quote.price;
            currency = "EUR";
            name = name || quote.name;
          } catch {
            throw operationError(
              `Cours indisponible pour ${ticker}. Saisissez un prix manuel ou réessayez.`,
            );
          }
        }
        if (!ticker && !isin && !name) {
          throw inputError("Paramètre requis : ticker, isin ou name");
        }
        const holding = repo.upsertHolding(username, account.id, {
          isin,
          ticker,
          name,
          quantity,
          costBasis,
          price,
          currency,
          lastPriceAt: price != null ? new Date().toISOString() : null,
        });
        market.recomputeInvestmentAccount(account.id, username);
        return {
          holding: holdingView(holding),
          account: accountView(repo.getAccount(account.id, username)),
        };
      },
    }),
    tool({
      name: "delete_holding",
      description: "Supprime une position d'un compte d'investissement.",
      scope: "write:holdings",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          holdingId: str("Identifiant de la position."),
        },
        ["accountId", "holdingId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        const holdingId = readString(
          pick(args, "holdingId", "holding_id"),
          "holdingId",
          { required: true, max: 100 },
        );
        const deleted = repo.deleteHolding(holdingId, account.id, username);
        if (!deleted) throw operationError("Position introuvable");
        market.recomputeInvestmentAccount(account.id, username);
        return {
          deleted: true,
          holdingId,
          account: accountView(repo.getAccount(account.id, username)),
        };
      },
    }),
  );

  // ─── Transactions ─────────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "list_transactions",
      description:
        "Liste les transactions bancaires du profil, de la plus récente à la plus ancienne. Filtres optionnels : compte, dates et limite (1000 maximum).",
      scope: "read:transactions",
      inputSchema: objectSchema({
        limit: int("Nombre maximum de transactions (100 par défaut, 1000 maximum).", {
          minimum: 1,
          maximum: 1000,
        }),
        accountId: str("Filtrer sur un compte (optionnel)."),
        from: str("Date de début AAAA-MM-JJ (optionnelle)."),
        to: str("Date de fin AAAA-MM-JJ (optionnelle)."),
      }),
      handler: ({ username, args }) => {
        const limit =
          readNumber(args.limit, "limit", { integer: true, min: 1, max: 1000 }) ?? 100;
        const from = readDate(args.from, "from");
        const to = readDate(args.to, "to");
        const accountIdRaw = pick(args, "accountId", "account_id");
        let transactions;
        if (accountIdRaw !== undefined && accountIdRaw !== null) {
          const account = requireAccount(username, accountIdRaw);
          transactions = repo.listTransactions(account.id, username, {
            from,
            to,
            limit,
          });
        } else {
          transactions = repo.listAllTransactions(username, { from, to, limit });
        }
        return transactions.map(transactionView);
      },
    }),
    tool({
      name: "list_account_transactions",
      description: "Liste les transactions d'un compte avec filtres de date et de limite.",
      scope: "read:transactions",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          from: str("Date de début AAAA-MM-JJ (optionnelle)."),
          to: str("Date de fin AAAA-MM-JJ (optionnelle)."),
          limit: int("Nombre maximum (100 par défaut, 1000 maximum).", {
            minimum: 1,
            maximum: 1000,
          }),
        },
        ["accountId"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId);
        const from = readDate(args.from, "from");
        const to = readDate(args.to, "to");
        const limit =
          readNumber(args.limit, "limit", { integer: true, min: 1, max: 1000 }) ?? 100;
        return {
          accountId: account.id,
          transactions: repo
            .listTransactions(account.id, username, { from, to, limit })
            .map(transactionView),
        };
      },
    }),
    tool({
      name: "add_transaction",
      description:
        "Ajoute une transaction manuelle sur un compte (montant signé : négatif pour une dépense). Le dédoublonnage utilise externalId ou l'empreinte date/montant/libellé.",
      scope: "write:transactions",
      inputSchema: objectSchema(
        {
          accountId: str("Identifiant du compte."),
          date: str("Date AAAA-MM-JJ."),
          amount: num("Montant signé en euros."),
          label: str("Libellé de la transaction."),
          currency: str("Devise sur 3 lettres (celle du compte par défaut)."),
          valueDate: str("Date de valeur AAAA-MM-JJ (optionnelle)."),
          counterparty: str("Contrepartie (optionnelle)."),
          category: str("Catégorie (optionnelle)."),
          subcategory: str("Sous-catégorie (optionnelle)."),
          notes: str("Notes (optionnelles)."),
          externalId: str("Identifiant externe pour le dédoublonnage (optionnel)."),
          pending: bool("Transaction en attente (optionnel)."),
          isTransfer: bool("Virement interne (optionnel)."),
        },
        ["accountId", "date", "amount", "label"],
      ),
      handler: ({ username, args }) => {
        const account = requireAccount(username, args.accountId, { owned: true });
        const date = readDate(args.date, "date", { required: true });
        const amount = readNumber(args.amount, "amount", {
          required: true,
          min: -1e12,
          max: 1e12,
        });
        if (amount === 0) throw inputError("Le montant ne peut pas être nul");
        const label = readString(args.label, "label", { required: true, max: 255 });
        const currency = readCurrency(args.currency, "currency", account.currency);
        const transaction = {
          externalId: readString(
            pick(args, "externalId", "external_id"),
            "externalId",
            { max: 255 },
          ),
          date,
          valueDate: readDate(
            pick(args, "valueDate", "value_date"),
            "valueDate",
          ),
          amount: round2(amount),
          currency,
          label,
          counterparty: readString(args.counterparty, "counterparty", { max: 255 }),
          category: readString(args.category, "category", { max: 120 }),
          subcategory: readString(args.subcategory, "subcategory", { max: 120 }),
          pending: readBool(args.pending, "pending", false),
          isTransfer: readBool(
            pick(args, "isTransfer", "is_transfer"),
            "isTransfer",
            false,
          ),
          notes: readString(args.notes, "notes", { max: 2000 }),
        };
        transaction.dedupKey = transactionDedupKey(transaction);
        const inserted = repo.insertTransactions(
          username,
          account.id,
          PROVIDERS.MANUAL,
          [transaction],
        );
        const persisted = repo
          .listTransactions(account.id, username, {
            from: transaction.date,
            to: transaction.date,
            limit: 500,
          })
          .find((entry) => entry.dedupKey === transaction.dedupKey);
        return {
          created: inserted > 0,
          transaction: persisted ? transactionView(persisted) : null,
        };
      },
    }),
    tool({
      name: "delete_transaction",
      description: "Supprime une transaction d'un compte dont le profil est propriétaire.",
      scope: "write:transactions",
      inputSchema: objectSchema(
        { transactionId: str("Identifiant de la transaction.") },
        ["transactionId"],
      ),
      handler: ({ username, args }) => {
        const transactionId = readString(
          pick(args, "transactionId", "transaction_id"),
          "transactionId",
          { required: true, max: 100 },
        );
        const deleted = repo.deleteTransaction(transactionId, username);
        if (!deleted) throw operationError("Transaction introuvable");
        return { deleted: true, transactionId };
      },
    }),
    tool({
      name: "cleanup_duplicate_transactions",
      description:
        "Nettoie les doublons d'autorisations bancaires (pour un compte ou pour tout le profil).",
      scope: "write:transactions",
      inputSchema: objectSchema({
        accountId: str("Limiter le nettoyage à un compte (optionnel)."),
      }),
      handler: ({ username, args }) => {
        const accountIdRaw = pick(args, "accountId", "account_id");
        let cleaned;
        if (accountIdRaw !== undefined && accountIdRaw !== null) {
          const account = requireAccount(username, accountIdRaw, { owned: true });
          cleaned = repo.cleanAuthorizationDuplicates(account.id, username);
        } else {
          cleaned = repo.cleanAllAuthorizationDuplicates(username);
        }
        return { cleaned };
      },
    }),
  );

  // ─── Budget et Tricount ───────────────────────────────────────────────────

  const budgetMonthSummary = (username, month) => {
    const scopeId = scopeFor(username);
    const strategy = listBudgetStrategyForMonth(username, month);
    return tricount.computeMonthSummary({
      db,
      username,
      scopeId,
      month,
      strategy,
    });
  };

  tools.push(
    tool({
      name: "get_budget_summary",
      description:
        "Retourne le total des dépenses et revenus du mois demandé (format AAAA-MM, mois courant par défaut).",
      scope: "read:budget",
      inputSchema: objectSchema({
        month: str("Mois au format AAAA-MM.", { pattern: "^\\d{4}-\\d{2}$" }),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month") || tricount.currentMonth();
        const scopeId = scopeFor(username);
        const { expenses, incomes } = tricount.readTricountData(db, scopeId, { month });
        // Les règlements sont des virements internes neutres : ils ne
        // dégradent pas le solde du budget mensuel.
        const budgetExpenses = expenses.filter(
          (expense) => expense.source !== "settlement",
        );
        const settlementExpenses = expenses.filter(
          (expense) => expense.source === "settlement",
        );
        const expensesTotal = round2(
          budgetExpenses.reduce(
            (sum, expense) => sum + (Number(expense.amount) || 0),
            0,
          ),
        );
        const settlementsTotal = round2(
          settlementExpenses.reduce(
            (sum, expense) => sum + (Number(expense.amount) || 0),
            0,
          ),
        );
        const incomesTotal = round2(
          incomes.reduce((sum, income) => sum + (Number(income.amount) || 0), 0),
        );
        return {
          month,
          currency: "EUR",
          expenses: { count: budgetExpenses.length, total: expensesTotal },
          settlements: {
            count: settlementExpenses.length,
            total: settlementsTotal,
          },
          incomes: { count: incomes.length, total: incomesTotal },
          balance: round2(incomesTotal - expensesTotal),
        };
      },
    }),
    tool({
      name: "get_budget_month",
      description:
        "Retourne le mois de budget complet : configuration, dépenses, revenus, équilibre du foyer (qui doit quoi), comparaison prévu/réel des poches et règlement proposé.",
      scope: "read:budget",
      inputSchema: objectSchema({
        month: str("Mois AAAA-MM (mois courant par défaut)."),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month") || tricount.currentMonth();
        return budgetMonthSummary(username, month);
      },
    }),
    tool({
      name: "list_budget_expenses",
      description:
        "Liste les dépenses du budget (Tricount) avec filtres optionnels par mois, poche et payeur.",
      scope: "read:budget",
      inputSchema: objectSchema({
        month: str("Mois AAAA-MM (optionnel)."),
        pocketId: str("Filtrer sur une poche (optionnel)."),
        payerPersonId: str("Filtrer sur un payeur (optionnel)."),
        limit: int("Nombre maximum (200 par défaut, 1000 maximum).", {
          minimum: 1,
          maximum: 1000,
        }),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const { expenses } = tricount.readTricountData(db, scopeId, { month });
        const pocketId = readString(
          pick(args, "pocketId", "pocket_id"),
          "pocketId",
          { max: 120 },
        );
        const payer = readString(
          pick(args, "payerPersonId", "payer_person_id"),
          "payerPersonId",
          { max: 60 },
        );
        const limit =
          readNumber(args.limit, "limit", { integer: true, min: 1, max: 1000 }) ?? 200;
        return expenses
          .filter((expense) => !pocketId || expense.pocketId === pocketId)
          .filter((expense) => !payer || expense.payerPersonId === payer)
          .slice(0, limit);
      },
    }),
    tool({
      name: "list_budget_incomes",
      description: "Liste les revenus du budget (Tricount) pour un mois ou tous les mois.",
      scope: "read:budget",
      inputSchema: objectSchema({
        month: str("Mois AAAA-MM (optionnel)."),
        limit: int("Nombre maximum (200 par défaut, 1000 maximum).", {
          minimum: 1,
          maximum: 1000,
        }),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const { incomes } = tricount.readTricountData(db, scopeId, { month });
        const limit =
          readNumber(args.limit, "limit", { integer: true, min: 1, max: 1000 }) ?? 200;
        return incomes.slice(0, limit);
      },
    }),
    tool({
      name: "get_budget_config",
      description:
        "Retourne la configuration mensuelle du budget (revenus déclarés p1/p2, revenus par membre, notes, taux d'épargne cible).",
      scope: "read:budget",
      inputSchema: objectSchema({
        month: str("Mois AAAA-MM (mois courant par défaut)."),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month") || tricount.currentMonth();
        const scopeId = scopeFor(username);
        return {
          month,
          config:
            tricount.getTricountConfig(db, scopeId, month) || {
              month,
              p1Income: 0,
              p2Income: 0,
              isStrategyApplied: false,
            },
        };
      },
    }),
    tool({
      name: "get_budget_household",
      description:
        "Retourne l'état du foyer Budget & Stratégie du profil : membres, invitations et comptes disponibles.",
      scope: "read:budget",
      inputSchema: objectSchema({}),
      handler: ({ username }) => sanitizeOutput(getBudgetHouseholdState(db, username)),
    }),
    tool({
      name: "create_budget_household",
      description:
        "Crée le foyer Budget & Stratégie du profil : mode couple (exactement un invité) ou family (au moins deux invités). Les données budget et épargne du profil sont copiées dans l'espace partagé.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          mode: str("Mode du foyer : couple ou family."),
          invite: arr(
            "Noms des profils invités (ils devront accepter l'invitation).",
            str("Nom de profil."),
          ),
          name: str("Nom du foyer (optionnel)."),
        },
        ["mode"],
      ),
      handler: ({ username, args }) => {
        const mode = readEnum(args.mode, "mode", ["couple", "family"], null);
        if (!mode) throw inputError("Paramètre requis : mode");
        let invite = [];
        if (args.invite !== undefined) {
          if (!Array.isArray(args.invite)) {
            throw inputError("Paramètre invite : tableau attendu");
          }
          invite = args.invite.map((entry, index) =>
            readString(entry, `invite[${index}]`, { required: true, max: 64 }),
          );
        }
        const state = createBudgetHousehold(db, {
          owner: username,
          mode,
          invite,
          name: readString(args.name, "name", { max: 120 }),
        });
        return sanitizeOutput(state);
      },
    }),
    tool({
      name: "update_budget_household_mode",
      description:
        "Change le mode du foyer Budget & Stratégie (couple ou family). Réservé à l'hôte du foyer.",
      scope: "write:budget",
      inputSchema: objectSchema(
        { mode: str("Nouveau mode : couple ou family.") },
        ["mode"],
      ),
      handler: ({ username, args }) => {
        const mode = readEnum(args.mode, "mode", ["couple", "family"], null);
        if (!mode) throw inputError("Paramètre requis : mode");
        return sanitizeOutput(
          updateBudgetHouseholdMode(db, { actor: username, mode }),
        );
      },
    }),
    tool({
      name: "invite_budget_household_member",
      description:
        "Invite un profil à rejoindre le foyer Budget & Stratégie. Réservé à l'hôte du foyer ; le profil invité doit accepter l'invitation.",
      scope: "write:budget",
      inputSchema: objectSchema(
        { username: str("Nom du profil à inviter.") },
        ["username"],
      ),
      handler: ({ username: actor, args }) => {
        const invitee = readString(
          pick(args, "username", "invitee"),
          "username",
          { required: true, max: 64 },
        );
        return sanitizeOutput(
          inviteToBudgetHousehold(db, { actor, username: invitee }),
        );
      },
    }),
    tool({
      name: "respond_budget_household_invitation",
      description:
        "Accepte ou refuse une invitation à rejoindre un foyer Budget & Stratégie (profil invité uniquement).",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          invitationId: str("Identifiant de l'invitation."),
          accept: bool("Accepter (true par défaut) ou refuser (false)."),
        },
        ["invitationId"],
      ),
      handler: ({ username, args }) => {
        const invitationId = readString(
          pick(args, "invitationId", "invitation_id", "id"),
          "invitationId",
          { required: true, max: 100 },
        );
        const accept = readBool(args.accept, "accept", true);
        return sanitizeOutput(
          respondToBudgetHouseholdInvitation(db, {
            invitationId,
            username,
            accept,
          }),
        );
      },
    }),
    tool({
      name: "cancel_budget_household_invitation",
      description:
        "Annule une invitation en attente du foyer Budget & Stratégie (hôte du foyer).",
      scope: "write:budget",
      inputSchema: objectSchema(
        { invitationId: str("Identifiant de l'invitation.") },
        ["invitationId"],
      ),
      handler: ({ username, args }) => {
        const invitationId = readString(
          pick(args, "invitationId", "invitation_id", "id"),
          "invitationId",
          { required: true, max: 100 },
        );
        return sanitizeOutput(
          cancelBudgetHouseholdInvitation(db, {
            actor: username,
            invitationId,
          }),
        );
      },
    }),
    tool({
      name: "remove_budget_household_member",
      description:
        "Retire un membre du foyer Budget & Stratégie (hôte du foyer).",
      scope: "write:budget",
      inputSchema: objectSchema(
        { username: str("Nom du profil à retirer.") },
        ["username"],
      ),
      handler: ({ username: actor, args }) => {
        const member = readString(
          pick(args, "username", "member"),
          "username",
          { required: true, max: 64 },
        );
        return sanitizeOutput(
          removeBudgetHouseholdMember(db, { actor, username: member }),
        );
      },
    }),
    tool({
      name: "leave_budget_household",
      description:
        "Quitte le foyer Budget & Stratégie du profil. Si l'hôte part, la propriété est transférée ou le foyer est dissous.",
      scope: "write:budget",
      inputSchema: objectSchema({}),
      handler: ({ username }) =>
        sanitizeOutput(leaveBudgetHousehold(db, { username })),
    }),
    tool({
      name: "add_budget_expense",
      description:
        "Ajoute une dépense ou un placement au budget (Tricount) du mois. Si bankRowId ou bankReference est fourni et qu'une dépense existe déjà avec cette référence dans le mois, l'ajout est idempotent et renvoie la dépense existante.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          label: str("Libellé de la dépense."),
          amount: num("Montant positif en euros."),
          date: str("Date AAAA-MM-JJ (ou utiliser month)."),
          month: str("Mois AAAA-MM (date = 1er du mois si absente)."),
          payerPersonId: str("Payeur (person1 par défaut)."),
          pocketId: str("Poche de la stratégie (unallocated par défaut)."),
          pocketName: str("Nom de la poche (optionnel)."),
          subPocketId: str("Sous-poche (optionnel)."),
          subPocketName: str("Nom de la sous-poche (optionnel)."),
          splitMethod: str(
            "Répartition : 50_50, proportional, custom, fixed ou 100_<personne>.",
          ),
          splitAmounts: obj("Montants fixes par personne {personId: montant}."),
          nature: str("Nature : expense ou placement."),
          source: str("Source : manual ou bank_import."),
          notes: str("Notes (optionnel)."),
          bankAccount: str("Compte bancaire lié (optionnel)."),
          bankReference: str("Référence bancaire pour l'idempotence (optionnel)."),
          bankRowId: str("Identifiant de ligne bancaire pour l'idempotence (optionnel)."),
        },
        ["label", "amount"],
      ),
      handler: ({ username, args }) => {
        const scopeId = scopeFor(username);
        const fields = parseExpenseFields(args, { username });
        const match = findIdempotentExpense(scopeId, fields);
        if (match?.existing) return { created: false, expense: match.existing };
        if (match?.tombstoned) {
          return {
            created: false,
            skipped: true,
            expense: null,
            reason: TOMBSTONE_REASON,
          };
        }
        const expense = tricount.saveTricountExpense(db, scopeId, {
          id: `exp-${crypto.randomUUID()}`,
          ...fields,
          createdAt: Date.now(),
        });
        return { created: true, expense };
      },
    }),
    tool({
      name: "update_budget_expense",
      description:
        "Modifie une dépense ou un placement existant du budget. Seuls les champs fournis sont changés.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          id: str("Identifiant de la dépense."),
          label: str("Nouveau libellé."),
          amount: num("Nouveau montant positif."),
          date: str("Nouvelle date AAAA-MM-JJ."),
          month: str("Nouveau mois AAAA-MM."),
          payerPersonId: str("Nouveau payeur."),
          pocketId: str("Nouvelle poche."),
          pocketName: str("Nouveau nom de poche."),
          subPocketId: str("Nouvelle sous-poche."),
          subPocketName: str("Nouveau nom de sous-poche."),
          splitMethod: str("Nouvelle répartition."),
          splitAmounts: obj("Montants fixes par personne."),
          nature: str("Nature : expense ou placement."),
          source: str("Source : manual ou bank_import."),
          notes: str("Notes."),
          bankAccount: str("Compte bancaire lié."),
          bankReference: str("Référence bancaire."),
          bankRowId: str("Identifiant de ligne bancaire."),
        },
        ["id"],
      ),
      handler: ({ username, args }) => {
        const id = readString(args.id, "id", { required: true, max: 100 });
        const scopeId = scopeFor(username);
        const existing = tricount.getTricountExpense(db, scopeId, id);
        if (!existing) throw operationError("Dépense introuvable");
        const fields = parseExpenseFields(args, {
          username,
          existing,
          requireCore: false,
        });
        const updated = tricount.saveTricountExpense(db, scopeId, {
          ...existing,
          ...fields,
          id,
          createdAt: existing.createdAt,
        });
        return { expense: updated };
      },
    }),
    tool({
      name: "delete_budget_expense",
      description: "Supprime une dépense ou un placement du budget (Tricount).",
      scope: "write:budget",
      inputSchema: objectSchema(
        { id: str("Identifiant de la dépense.") },
        ["id"],
      ),
      handler: ({ username, args }) => {
        const id = readString(args.id, "id", { required: true, max: 100 });
        const scopeId = scopeFor(username);
        const deleted = tricount.deleteTricountExpense(db, scopeId, id);
        if (!deleted) throw operationError("Dépense introuvable");
        return { deleted: true, id };
      },
    }),
    tool({
      name: "add_budget_income",
      description:
        "Ajoute un revenu au budget (Tricount). Si bankRowId ou bankReference correspond à un revenu existant du mois, l'ajout est idempotent.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          label: str("Libellé du revenu."),
          amount: num("Montant positif en euros."),
          date: str("Date AAAA-MM-JJ (ou utiliser month)."),
          month: str("Mois AAAA-MM."),
          beneficiaryPersonId: str(
            "Bénéficiaire : person1, person2, shared ou identifiant de membre.",
          ),
          source: str("Source : manual ou bank_import."),
          notes: str("Notes (optionnel)."),
          bankAccount: str("Compte bancaire lié (optionnel)."),
          bankReference: str("Référence bancaire (optionnel)."),
          bankRowId: str("Identifiant de ligne bancaire (optionnel)."),
        },
        ["label", "amount"],
      ),
      handler: ({ username, args }) => {
        const scopeId = scopeFor(username);
        const fields = parseIncomeFields(args, { requireCore: true });
        const match = findIdempotentIncome(scopeId, fields);
        if (match?.existing) return { created: false, income: match.existing };
        if (match?.tombstoned) {
          return {
            created: false,
            skipped: true,
            income: null,
            reason: TOMBSTONE_REASON,
          };
        }
        const income = tricount.saveTricountIncome(db, scopeId, {
          id: `inc-${crypto.randomUUID()}`,
          ...fields,
          createdAt: Date.now(),
        });
        return { created: true, income };
      },
    }),
    tool({
      name: "update_budget_income",
      description: "Modifie un revenu existant du budget. Seuls les champs fournis changent.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          id: str("Identifiant du revenu."),
          label: str("Nouveau libellé."),
          amount: num("Nouveau montant positif."),
          date: str("Nouvelle date AAAA-MM-JJ."),
          month: str("Nouveau mois AAAA-MM."),
          beneficiaryPersonId: str("Nouveau bénéficiaire."),
          source: str("Nouvelle source : manual ou bank_import."),
          notes: str("Notes."),
          bankAccount: str("Compte bancaire lié."),
          bankReference: str("Référence bancaire."),
          bankRowId: str("Identifiant de ligne bancaire."),
        },
        ["id"],
      ),
      handler: ({ username, args }) => {
        const id = readString(args.id, "id", { required: true, max: 100 });
        const scopeId = scopeFor(username);
        const existing = tricount.getTricountIncome(db, scopeId, id);
        if (!existing) throw operationError("Revenu introuvable");
        const fields = parseIncomeFields(args, {
          existing,
          requireCore: false,
        });
        const updated = tricount.saveTricountIncome(db, scopeId, {
          ...existing,
          ...fields,
          id,
          createdAt: existing.createdAt,
        });
        return { income: updated };
      },
    }),
    tool({
      name: "delete_budget_income",
      description: "Supprime un revenu du budget (Tricount).",
      scope: "write:budget",
      inputSchema: objectSchema(
        { id: str("Identifiant du revenu.") },
        ["id"],
      ),
      handler: ({ username, args }) => {
        const id = readString(args.id, "id", { required: true, max: 100 });
        const scopeId = scopeFor(username);
        const deleted = tricount.deleteTricountIncome(db, scopeId, id);
        if (!deleted) throw operationError("Revenu introuvable");
        return { deleted: true, id };
      },
    }),
    tool({
      name: "set_budget_config",
      description:
        "Met à jour la configuration mensuelle du budget (revenus p1/p2, revenus par membre, taux d'épargne cible, notes).",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          month: str("Mois AAAA-MM."),
          p1Income: num("Revenu net réel de la personne 1."),
          p2Income: num("Revenu net réel de la personne 2."),
          memberIncomes: obj("Revenus par membre {personId: montant}."),
          isStrategyApplied: bool("Stratégie appliquée à ce mois."),
          targetSavingsRate: num("Taux d'épargne cible en pourcentage."),
          notes: str("Notes du mois."),
        },
        ["month"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month", { required: true });
        const scopeId = scopeFor(username);
        const existing =
          tricount.getTricountConfig(db, scopeId, month) || {
            month,
            p1Income: 0,
            p2Income: 0,
            isStrategyApplied: false,
          };
        const next = { ...existing, month };
        if (args.p1Income !== undefined) {
          next.p1Income = round2(
            readNumber(args.p1Income, "p1Income", { required: true, min: 0, max: 1e12 }),
          );
        }
        if (args.p2Income !== undefined) {
          next.p2Income = round2(
            readNumber(args.p2Income, "p2Income", { required: true, min: 0, max: 1e12 }),
          );
        }
        if (args.memberIncomes !== undefined) {
          if (args.memberIncomes === null) {
            delete next.memberIncomes;
          } else {
            const record = readPlainObject(args.memberIncomes, "memberIncomes", {
              required: true,
            });
            const clean = {};
            for (const [key, value] of Object.entries(record)) {
              clean[key] = round2(
                readNumber(value, `memberIncomes.${key}`, {
                  min: 0,
                  max: 1e12,
                }) ?? 0,
              );
            }
            next.memberIncomes = clean;
          }
        }
        if (args.isStrategyApplied !== undefined) {
          next.isStrategyApplied = readBool(
            args.isStrategyApplied,
            "isStrategyApplied",
            false,
          );
        }
        if (args.targetSavingsRate !== undefined && args.targetSavingsRate !== null) {
          next.targetSavingsRate = readNumber(
            args.targetSavingsRate,
            "targetSavingsRate",
            { min: 0, max: 100 },
          );
        }
        if (args.notes !== undefined) {
          next.notes = readString(args.notes, "notes", {
            max: 2000,
            fallback: null,
          });
        }
        const config = tricount.saveTricountConfig(db, scopeId, next);
        return { config };
      },
    }),
    tool({
      name: "settle_budget_month",
      description:
        "Calcule l'équilibre du mois et enregistre la dépense de règlement qui remet le solde du foyer à zéro (le débiteur paie 100 % au créancier). Renvoie settled=false si aucun virement n'est nécessaire.",
      scope: "write:budget",
      inputSchema: objectSchema(
        {
          month: str("Mois AAAA-MM."),
          date: str("Date du règlement AAAA-MM-JJ (optionnelle)."),
          pocketId: str("Poche d'accueil du règlement (unallocated par défaut)."),
          label: str("Libellé du règlement (optionnel)."),
          notes: str("Notes (optionnel)."),
        },
        ["month"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month", { required: true });
        const summary = budgetMonthSummary(username, month);
        const transfers = Array.isArray(summary.balance.settlements)
          ? summary.balance.settlements.filter(
              (entry) =>
                entry &&
                entry.from &&
                entry.to &&
                entry.from !== entry.to &&
                Number(entry.amount) > 0,
            )
          : [];
        if (transfers.length === 0) {
          return {
            settled: false,
            month,
            balance: summary.balance,
            expense: null,
            expenses: [],
            settlements: [],
          };
        }
        const pocketId =
          readString(pick(args, "pocketId", "pocket_id"), "pocketId", {
            max: 120,
            fallback: "unallocated",
          }) || "unallocated";
        const strategy = listBudgetStrategyForMonth(username, month);
        const pocket = findPocket(strategy, pocketId);
        if (pocket) {
          const isPlacement =
            pocket.pocketType === "placement" ||
            (pocket.pocketType !== "expense" && pocket.category !== "fixed_expense");
          if (isPlacement) {
            throw inputError(
              "Une dépense de règlement doit être rangée dans une poche de dépenses de vie, jamais dans une poche de placement.",
            );
          }
        }
        const date =
          readDate(args.date, "date") ||
          (month === tricount.currentMonth() ? todayIso() : `${month}-01`);
        if (!date.startsWith(`${month}-`)) {
          throw inputError("La date du règlement doit appartenir au mois demandé");
        }
        const label =
          readString(args.label, "label", { max: 255 }) ||
          "Règlement de l'équilibre Tricount";
        const notes = readString(args.notes, "notes", { max: 2000 });
        const pocketName =
          pocket?.name ||
          (pocketId === "unallocated" ? "Autre / Non classé" : pocketId);
        const scopeId = scopeFor(username);
        const savedExpenses = [];
        for (const transfer of transfers) {
          const expense = tricount.buildSettlementExpense({
            month,
            date,
            amount: transfer.amount,
            debtor: transfer.from,
            creditor: transfer.to,
            pocketId,
            pocketName,
            label,
            notes,
          });
          if (!expense) {
            throw operationError("Impossible de construire le règlement");
          }
          savedExpenses.push(
            tricount.saveTricountExpense(db, scopeId, expense),
          );
        }
        const after = budgetMonthSummary(username, month);
        return {
          settled: true,
          month,
          expense: savedExpenses[0],
          expenses: savedExpenses,
          settlements: savedExpenses.map((entry) => ({
            id: entry.id,
            from: entry.payerPersonId,
            to: String(entry.splitMethod || "").replace(/^100_/, ""),
            amount: entry.amount,
          })),
          balanceBefore: summary.balance,
          balanceAfter: after.balance,
        };
      },
    }),
    tool({
      name: "list_budget_backups",
      description:
        "Liste les sauvegardes internes de l'espace Budget actif (budget solo ou foyer) avec leurs métadonnées et leur résumé, sans exposer le contenu complet.",
      scope: "read:budget",
      inputSchema: objectSchema({
        limit: int("Nombre maximum de sauvegardes (50 par défaut et maximum).", {
          minimum: 1,
          maximum: 50,
        }),
      }),
      handler: ({ username, args }) => {
        const limit = readNumber(args.limit, "limit", {
          integer: true,
          min: 1,
          max: 50,
        });
        const backups = listBudgetBackups(db, {
          username,
          limit: limit ?? undefined,
        });
        return { backups: sanitizeOutput(backups) };
      },
    }),
    tool({
      name: "create_budget_backup",
      description:
        "Crée une sauvegarde de l'espace Budget actif : dépenses, revenus, configurations mensuelles et stratégies d'épargne globales et mensuelles. Refuse un espace vide.",
      scope: "write:budget",
      inputSchema: objectSchema({
        label: str("Libellé de la sauvegarde (optionnel, 80 caractères maximum)."),
      }),
      handler: ({ username, args, req }) => {
        const label = readString(args.label, "label", { max: 80 });
        const backup = createBudgetBackup(db, {
          username,
          label,
          reason: "manual",
        });
        logAudit(db, {
          req,
          username,
          action: "budget_backup.created",
          status: "success",
          metadata: {
            backupId: backup.id,
            label: backup.label,
            summary: backup.summary,
          },
        });
        return { backup: sanitizeOutput(backup) };
      },
    }),
    tool({
      name: "restore_budget_backup",
      description:
        "Restaure une sauvegarde de l'espace Budget actif : remplace dépenses, revenus, configurations et stratégies d'épargne par le contenu sauvegardé. L'état courant est d'abord sauvegardé automatiquement (raison pre_restore).",
      scope: "write:budget",
      inputSchema: objectSchema(
        { backupId: str("Identifiant de la sauvegarde.") },
        ["backupId"],
      ),
      handler: ({ username, args, req }) => {
        const backupId = requireBackupId(args);
        const result = restoreBudgetBackup(db, { username, backupId });
        if (typeof onBudgetRestored === "function") {
          try {
            onBudgetRestored(result.scopeId, result.payload);
          } catch (error) {
            console.warn(
              "[mcp] miroir disque non actualisé :",
              error?.message || error,
            );
          }
        }
        logAudit(db, {
          req,
          username,
          action: "budget_backup.restored",
          status: "success",
          metadata: {
            backupId,
            safetyBackupId: result.safetyBackup?.id || null,
          },
        });
        return {
          restored: sanitizeOutput(result.restored),
          safetyBackup: sanitizeOutput(result.safetyBackup),
          summary: sanitizeOutput(result.summary),
        };
      },
    }),
    tool({
      name: "delete_budget_backup",
      description:
        "Supprime définitivement une sauvegarde de l'espace Budget actif.",
      scope: "write:budget",
      inputSchema: objectSchema(
        { backupId: str("Identifiant de la sauvegarde.") },
        ["backupId"],
      ),
      handler: ({ username, args, req }) => {
        const backupId = requireBackupId(args);
        deleteBudgetBackup(db, { username, backupId });
        logAudit(db, {
          req,
          username,
          action: "budget_backup.deleted",
          status: "success",
          metadata: { backupId },
        });
        return { deleted: true, backupId };
      },
    }),
  );

  // ─── Épargne et stratégie ─────────────────────────────────────────────────

  tools.push(
    tool({
      name: "get_savings_summary",
      description:
        "Retourne la stratégie d'épargne enregistrée et le nombre de mois suivis.",
      scope: "read:savings",
      inputSchema: objectSchema({}),
      handler: ({ username }) => {
        const scopeId = scopeFor(username);
        const global = savings.getGlobalStrategy(db, scopeId);
        return {
          hasStrategy: Boolean(global.strategy),
          updatedAt: global.updatedAt,
          monthsTracked: savings.countMonthlyStrategies(db, scopeId),
          strategy: global.strategy,
        };
      },
    }),
    tool({
      name: "get_savings_strategy",
      description:
        "Retourne la stratégie d'épargne globale (foyer, revenus, poches, objectifs, horizon).",
      scope: "read:savings",
      inputSchema: objectSchema({}),
      handler: ({ username }) => {
        const scopeId = scopeFor(username);
        const global = savings.getGlobalStrategy(db, scopeId);
        return {
          scope: scopeId.startsWith("hh_") ? "household" : "personal",
          updatedAt: global.updatedAt,
          strategy: global.strategy,
        };
      },
    }),
    tool({
      name: "list_savings_months",
      description:
        "Liste les stratégies d'épargne mensuelles personnalisées (mois et contenu).",
      scope: "read:savings",
      inputSchema: objectSchema({}),
      handler: ({ username }) => {
        const scopeId = scopeFor(username);
        const strategies = savings.getMonthlyStrategies(db, scopeId);
        return {
          months: Object.keys(strategies).sort(),
          strategies,
        };
      },
    }),
    tool({
      name: "get_savings_month",
      description:
        "Retourne la stratégie d'épargne applicable à un mois : personnalisée si elle existe, sinon stratégie globale reconduite.",
      scope: "read:savings",
      inputSchema: objectSchema(
        { month: str("Mois AAAA-MM.") },
        ["month"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month", { required: true });
        const scopeId = scopeFor(username);
        const resolved = savings.getStrategyForMonth(db, scopeId, month);
        return {
          month,
          isCustom: resolved.isCustom,
          inheritedFrom: resolved.inheritedFrom || null,
          updatedAt: resolved.updatedAt,
          strategy: resolved.strategy,
        };
      },
    }),
    tool({
      name: "set_savings_strategy",
      description:
        "Remplace la stratégie d'épargne globale par l'objet fourni (foyer, revenus, poches, horizon). Utilisez create_savings_pocket pour un ajout ciblé.",
      scope: "write:savings",
      inputSchema: objectSchema(
        {
          strategy: obj(
            "Stratégie complète : { household, incomes, pockets, horizonYears }.",
          ),
        },
        ["strategy"],
      ),
      handler: ({ username, args }) => {
        const strategy = readPlainObject(args.strategy, "strategy", {
          required: true,
        });
        if (strategy.pockets !== undefined && !Array.isArray(strategy.pockets)) {
          throw inputError("strategy.pockets : tableau attendu");
        }
        if (strategy.incomes !== undefined && !Array.isArray(strategy.incomes)) {
          throw inputError("strategy.incomes : tableau attendu");
        }
        if (strategy.horizonYears !== undefined) {
          readNumber(strategy.horizonYears, "strategy.horizonYears", {
            min: 1,
            max: 50,
          });
        }
        const clean = savings.cloneStrategy(strategy);
        const scopeId = scopeFor(username);
        const saved = savings.saveGlobalStrategy(db, scopeId, clean);
        return { strategy: saved.strategy, updatedAt: saved.updatedAt };
      },
    }),
    tool({
      name: "set_savings_month_strategy",
      description:
        "Enregistre une stratégie d'épargne personnalisée pour un mois précis, sans modifier le mois précédent ni la stratégie globale.",
      scope: "write:savings",
      inputSchema: objectSchema(
        {
          month: str("Mois AAAA-MM."),
          strategy: obj("Stratégie complète pour ce mois."),
        },
        ["month", "strategy"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month", { required: true });
        const strategy = readPlainObject(args.strategy, "strategy", {
          required: true,
        });
        if (strategy.pockets !== undefined && !Array.isArray(strategy.pockets)) {
          throw inputError("strategy.pockets : tableau attendu");
        }
        const clean = savings.cloneStrategy(strategy);
        const scopeId = scopeFor(username);
        const saved = savings.saveMonthlyStrategy(db, scopeId, month, clean);
        return {
          month,
          strategy: saved.strategy,
          updatedAt: saved.updatedAt,
        };
      },
    }),
    tool({
      name: "delete_savings_month_strategy",
      description:
        "Supprime la stratégie personnalisée d'un mois : le mois retombe sur la stratégie globale.",
      scope: "write:savings",
      inputSchema: objectSchema(
        { month: str("Mois AAAA-MM.") },
        ["month"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month", { required: true });
        const scopeId = scopeFor(username);
        const deleted = savings.deleteMonthlyStrategy(db, scopeId, month);
        return { deleted, month };
      },
    }),
    tool({
      name: "create_savings_pocket",
      description:
        "Crée une poche d'épargne ou de budget dans la stratégie globale, ou dans la stratégie d'un mois si month est fourni. Une poche peut avoir un montant fixe ou un pourcentage des revenus, un objectif, un rendement et des sous-postes.",
      scope: "write:savings",
      inputSchema: objectSchema(
        {
          name: str("Nom de la poche."),
          month: str("Mois AAAA-MM pour une poche propre au mois (optionnel)."),
          category: str(
            "Catégorie : fixed_expense, savings_goal, investment, emergency ou leisure.",
          ),
          allocationType: str("Allocation : fixed ou percent."),
          allocationValue: num("Montant mensuel ou pourcentage des revenus."),
          currentAmount: num("Capital actuel (0 par défaut)."),
          targetAmount: num("Objectif (optionnel)."),
          expectedReturnRate: num("Rendement annuel attendu en pourcentage."),
          pocketType: str("Type : expense ou placement."),
          color: str("Couleur (optionnelle)."),
          notes: str("Notes (optionnelles)."),
          ownership: str("Propriété : shared, person1, person2 ou dossier."),
          splitMethod: str("Répartition de la poche : 50_50, proportional ou custom."),
          subItems: arr(
            "Sous-postes de la poche.",
            obj("{ name, amount, personId?, currentAmount?, targetAmount?, expectedReturnRate? }"),
          ),
          person1Amount: num("Montant mensuel personne 1 (poche dossier)."),
          person2Amount: num("Montant mensuel personne 2 (poche dossier)."),
          person1Current: num("Capital actuel personne 1."),
          person2Current: num("Capital actuel personne 2."),
          person1Target: num("Objectif personne 1."),
          person2Target: num("Objectif personne 2."),
          memberAmounts: obj("Montants par membre {personId: montant}."),
          memberCurrent: obj("Capitaux par membre {personId: montant}."),
          memberTarget: obj("Objectifs par membre {personId: montant}."),
        },
        ["name"],
      ),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const base = month
          ? savings.getStrategyForMonth(db, scopeId, month).strategy
          : savings.getGlobalStrategy(db, scopeId).strategy;
        const strategy = base || buildEmptyStrategy(username);
        const pocket = parsePocketFields(args, {
          pocketCount: Array.isArray(strategy.pockets) ? strategy.pockets.length : 0,
        });
        const next = savings.addPocket(strategy, pocket);
        if (month) {
          savings.saveMonthlyStrategy(db, scopeId, month, next);
        } else {
          savings.saveGlobalStrategy(db, scopeId, next);
        }
        return { pocket, month: month || null, scope: month ? "month" : "global" };
      },
    }),
    tool({
      name: "update_savings_pocket",
      description:
        "Modifie une poche existante de la stratégie d'épargne (globale ou mensuelle avec month). Seuls les champs fournis changent.",
      scope: "write:savings",
      inputSchema: objectSchema(
        {
          pocketId: str("Identifiant de la poche."),
          month: str("Mois AAAA-MM si la poche vit dans une stratégie mensuelle."),
          name: str("Nom."),
          category: str("Catégorie."),
          allocationType: str("fixed ou percent."),
          allocationValue: num("Montant ou pourcentage."),
          currentAmount: num("Capital actuel."),
          targetAmount: num("Objectif."),
          expectedReturnRate: num("Rendement annuel en pourcentage."),
          pocketType: str("expense ou placement."),
          color: str("Couleur."),
          notes: str("Notes."),
          ownership: str("Propriété."),
          splitMethod: str("Répartition."),
          subItems: arr("Sous-postes.", obj("Sous-poste.")),
          person1Amount: num("Montant mensuel personne 1."),
          person2Amount: num("Montant mensuel personne 2."),
          person1Current: num("Capital actuel personne 1."),
          person2Current: num("Capital actuel personne 2."),
          person1Target: num("Objectif personne 1."),
          person2Target: num("Objectif personne 2."),
          memberAmounts: obj("Montants par membre."),
          memberCurrent: obj("Capitaux par membre."),
          memberTarget: obj("Objectifs par membre."),
        },
        ["pocketId"],
      ),
      handler: ({ username, args }) => {
        const pocketId = readString(
          pick(args, "pocketId", "pocket_id"),
          "pocketId",
          { required: true, max: 120 },
        );
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const base = month
          ? savings.getStrategyForMonth(db, scopeId, month).strategy
          : savings.getGlobalStrategy(db, scopeId).strategy;
        if (!base) throw operationError("Aucune stratégie d'épargne enregistrée");
        const existing = findPocket(base, pocketId);
        if (!existing) throw operationError("Poche introuvable");
        const pocket = parsePocketFields(args, { existing });
        const next = savings.updatePocket(base, pocketId, pocket);
        if (!next) throw operationError("Poche introuvable");
        if (month) {
          savings.saveMonthlyStrategy(db, scopeId, month, next);
        } else {
          savings.saveGlobalStrategy(db, scopeId, next);
        }
        return { pocket, month: month || null };
      },
    }),
    tool({
      name: "delete_savings_pocket",
      description:
        "Supprime une poche de la stratégie d'épargne (globale ou mensuelle avec month). Les dépenses déjà enregistrées dans le budget ne sont pas supprimées.",
      scope: "write:savings",
      inputSchema: objectSchema(
        {
          pocketId: str("Identifiant de la poche."),
          month: str("Mois AAAA-MM si la poche vit dans une stratégie mensuelle."),
        },
        ["pocketId"],
      ),
      handler: ({ username, args }) => {
        const pocketId = readString(
          pick(args, "pocketId", "pocket_id"),
          "pocketId",
          { required: true, max: 120 },
        );
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const base = month
          ? savings.getStrategyForMonth(db, scopeId, month).strategy
          : savings.getGlobalStrategy(db, scopeId).strategy;
        if (!base) throw operationError("Aucune stratégie d'épargne enregistrée");
        const next = savings.deletePocket(base, pocketId);
        if (!next) throw operationError("Poche introuvable");
        if (month) {
          savings.saveMonthlyStrategy(db, scopeId, month, next);
        } else {
          savings.saveGlobalStrategy(db, scopeId, next);
        }
        return { deleted: true, pocketId, month: month || null };
      },
    }),
    tool({
      name: "simulate_savings_projection",
      description:
        "Projette le capital des poches d'épargne avec intérêts composés mensuels (rendement annuel constant, versements constants) et estime la durée jusqu'aux objectifs.",
      scope: "read:savings",
      inputSchema: objectSchema({
        month: str("Mois AAAA-MM dont utiliser la stratégie (optionnel)."),
        horizonYears: int("Horizon de projection en années (1 à 50).", {
          minimum: 1,
          maximum: 50,
        }),
      }),
      handler: ({ username, args }) => {
        const month = readMonth(args.month, "month");
        const scopeId = scopeFor(username);
        const strategy = month
          ? savings.getStrategyForMonth(db, scopeId, month).strategy
          : savings.getGlobalStrategy(db, scopeId).strategy;
        if (!strategy) {
          throw operationError("Aucune stratégie d'épargne enregistrée");
        }
        const horizonYears =
          readNumber(args.horizonYears, "horizonYears", {
            integer: true,
            min: 1,
            max: 50,
          }) ?? (Number(strategy.horizonYears) || 10);
        return {
          month: month || null,
          ...savings.simulateProjection(strategy, { horizonYears }),
        };
      },
    }),
  );

  // ─── Immobilier ───────────────────────────────────────────────────────────

  const propertyFieldsFromArgs = (args, existing = null) => {
    const fields = {};
    const assign = (keys, column, parser) => {
      const value = pick(args, ...keys);
      if (value === undefined) return;
      fields[column] = parser(value);
    };
    if (args.name !== undefined) {
      fields.name = readString(args.name, "name", { required: true, max: 160 });
    }
    assign(["address"], "address", (v) =>
      readString(v, "address", { max: 500 }),
    );
    assign(["postalCode", "postal_code"], "postal_code", (v) =>
      readString(v, "postalCode", { max: 10 }),
    );
    assign(["city"], "city", (v) => readString(v, "city", { max: 120 }));
    assign(["propertyType", "property_type"], "property_type", (v) =>
      readEnum(v, "propertyType", ["HOUSE", "APARTMENT", "OTHER"], existing?.propertyType || "APARTMENT"),
    );
    assign(["surfaceM2", "surface_m2"], "surface_m2", (v) =>
      readNumber(v, "surfaceM2", { min: 0, max: 100000 }),
    );
    assign(["landM2", "land_m2"], "land_m2", (v) =>
      readNumber(v, "landM2", { min: 0, max: 1e7 }),
    );
    assign(["rooms"], "rooms", (v) =>
      readNumber(v, "rooms", { integer: true, min: 0, max: 50 }),
    );
    assign(["bedrooms"], "bedrooms", (v) =>
      readNumber(v, "bedrooms", { integer: true, min: 0, max: 50 }),
    );
    assign(["bathrooms"], "bathrooms", (v) =>
      readNumber(v, "bathrooms", { integer: true, min: 0, max: 20 }),
    );
    assign(["floorNumber", "floor_number"], "floor_number", (v) =>
      readNumber(v, "floorNumber", { integer: true, min: -5, max: 100 }),
    );
    assign(["floorsTotal", "floors_total"], "floors_total", (v) =>
      readNumber(v, "floorsTotal", { integer: true, min: 0, max: 200 }),
    );
    assign(["hasElevator", "has_elevator"], "has_elevator", (v) =>
      readBool(v, "hasElevator", false) ? 1 : 0,
    );
    assign(["hasGarden", "has_garden"], "has_garden", (v) =>
      readBool(v, "hasGarden", false) ? 1 : 0,
    );
    assign(["hasTerrace", "has_terrace"], "has_terrace", (v) =>
      readBool(v, "hasTerrace", false) ? 1 : 0,
    );
    assign(["hasBalcony", "has_balcony"], "has_balcony", (v) =>
      readBool(v, "hasBalcony", false) ? 1 : 0,
    );
    assign(["garageCount", "garage_count"], "garage_count", (v) =>
      readNumber(v, "garageCount", { integer: true, min: 0, max: 20 }) ?? 0,
    );
    assign(["parkingCount", "parking_count"], "parking_count", (v) =>
      readNumber(v, "parkingCount", { integer: true, min: 0, max: 20 }) ?? 0,
    );
    assign(["constructionYear", "construction_year"], "construction_year", (v) =>
      readNumber(v, "constructionYear", { integer: true, min: 1200, max: 2200 }),
    );
    assign(["energyClass", "energy_class"], "energy_class", (v) =>
      readString(v, "energyClass", { max: 1 })?.toUpperCase() || null,
    );
    assign(["purchasePrice", "purchase_price"], "purchase_price", (v) =>
      readNumber(v, "purchasePrice", { min: 0, max: 1e12 }),
    );
    assign(["purchaseDate", "purchase_date"], "purchase_date", (v) =>
      readDate(v, "purchaseDate"),
    );
    assign(["agencyFees", "agency_fees"], "agency_fees", (v) =>
      readNumber(v, "agencyFees", { min: 0, max: 1e12 }),
    );
    assign(["notaryFees", "notary_fees"], "notary_fees", (v) =>
      readNumber(v, "notaryFees", { min: 0, max: 1e12 }),
    );
    assign(["worksCost", "works_cost"], "works_cost", (v) =>
      readNumber(v, "worksCost", { min: 0, max: 1e12 }),
    );
    assign(["rentalIncome", "rental_income"], "rental_income", (v) =>
      readNumber(v, "rentalIncome", { min: 0, max: 1e12 }) ?? 0,
    );
    assign(["currentValue", "current_value"], "current_value", (v) =>
      readNumber(v, "currentValue", { min: 0, max: 1e12 }),
    );
    return fields;
  };

  tools.push(
    tool({
      name: "list_properties",
      description: "Liste les biens immobiliers du profil.",
      scope: "read:properties",
      inputSchema: objectSchema({}),
      handler: ({ username }) =>
        repo.listProperties(username).map((property) => sanitizeOutput(property)),
    }),
    tool({
      name: "get_property",
      description:
        "Retourne le détail d'un bien immobilier et son historique de valorisations.",
      scope: "read:properties",
      inputSchema: objectSchema(
        { propertyId: str("Identifiant du bien.") },
        ["propertyId"],
      ),
      handler: ({ username, args }) => {
        const propertyId = readString(
          pick(args, "propertyId", "property_id"),
          "propertyId",
          { required: true, max: 64 },
        );
        const property = repo.getProperty(propertyId, username);
        if (!property) throw operationError("Bien introuvable");
        return {
          property: sanitizeOutput(property),
          valuations: repo.listValuations(property.id, username),
        };
      },
    }),
    tool({
      name: "create_property",
      description:
        "Crée un bien immobilier et son compte patrimonial associé (type REAL_ESTATE).",
      scope: "write:properties",
      inputSchema: objectSchema(
        {
          name: str("Nom du bien (ou adresse)."),
          address: str("Adresse (optionnelle)."),
          postalCode: str("Code postal (optionnel)."),
          city: str("Ville (optionnelle)."),
          propertyType: str("Type : HOUSE, APARTMENT ou OTHER."),
          surfaceM2: num("Surface en m²."),
          landM2: num("Terrain en m²."),
          rooms: int("Nombre de pièces."),
          bedrooms: int("Nombre de chambres."),
          bathrooms: int("Nombre de salles de bain."),
          floorNumber: int("Étage."),
          floorsTotal: int("Nombre d'étages de l'immeuble."),
          hasElevator: bool("Ascenseur."),
          hasGarden: bool("Jardin."),
          hasTerrace: bool("Terrasse."),
          hasBalcony: bool("Balcon."),
          garageCount: int("Nombre de garages."),
          parkingCount: int("Nombre de places de parking."),
          constructionYear: int("Année de construction."),
          energyClass: str("Classe énergétique (A à G)."),
          purchasePrice: num("Prix d'achat."),
          purchaseDate: str("Date d'achat AAAA-MM-JJ."),
          agencyFees: num("Frais d'agence."),
          notaryFees: num("Frais de notaire."),
          worksCost: num("Travaux."),
          rentalIncome: num("Revenu locatif mensuel."),
          currentValue: num("Valeur actuelle estimée ou manuelle."),
        },
        ["name"],
      ),
      handler: ({ username, args }) => {
        const fields = propertyFieldsFromArgs(args);
        const name = fields.name || readString(args.address, "address", { max: 160 });
        if (!name) throw inputError("Paramètre requis : name");
        const currentValue = fields.current_value ?? fields.purchase_price ?? 0;
        const property = repo.saveProperty(username, {
          ...fields,
          name,
          country: "FR",
          valuation_mode: currentValue > 0 ? "MANUAL" : "ESTIMATED",
          current_value: currentValue,
          last_valued_at: currentValue > 0 ? todayIso() : null,
        });
        const account = repo.createAccount(username, {
          provider: PROVIDERS.MANUAL,
          externalId: `property:${property.id}`,
          name: property.name || property.address || "Bien immobilier",
          type: "REAL_ESTATE",
          currency: "EUR",
          balance: currentValue,
          isManual: true,
          metadata: { propertyId: property.id, kind: "real-estate" },
        });
        const linked = repo.saveProperty(username, {
          id: property.id,
          account_id: account.id,
        });
        repo.saveSnapshot(username, account.id, todayIso(), currentValue, "EUR", "manual");
        return {
          property: sanitizeOutput(linked),
          account: accountView(repo.getAccount(account.id, username)),
        };
      },
    }),
    tool({
      name: "update_property",
      description:
        "Modifie un bien immobilier. Une nouvelle currentValue passe le bien en valorisation MANUELLE et met à jour le compte lié.",
      scope: "write:properties",
      inputSchema: objectSchema(
        {
          propertyId: str("Identifiant du bien."),
          name: str("Nom du bien."),
          address: str("Adresse."),
          postalCode: str("Code postal."),
          city: str("Ville."),
          propertyType: str("Type : HOUSE, APARTMENT ou OTHER."),
          surfaceM2: num("Surface en m²."),
          landM2: num("Terrain en m²."),
          rooms: int("Nombre de pièces."),
          bedrooms: int("Nombre de chambres."),
          bathrooms: int("Nombre de salles de bain."),
          floorNumber: int("Étage."),
          floorsTotal: int("Nombre d'étages."),
          hasElevator: bool("Ascenseur."),
          hasGarden: bool("Jardin."),
          hasTerrace: bool("Terrasse."),
          hasBalcony: bool("Balcon."),
          garageCount: int("Garages."),
          parkingCount: int("Places de parking."),
          constructionYear: int("Année de construction."),
          energyClass: str("Classe énergétique."),
          purchasePrice: num("Prix d'achat."),
          purchaseDate: str("Date d'achat."),
          agencyFees: num("Frais d'agence."),
          notaryFees: num("Frais de notaire."),
          worksCost: num("Travaux."),
          rentalIncome: num("Revenu locatif."),
          currentValue: num("Valeur actuelle."),
        },
        ["propertyId"],
      ),
      handler: ({ username, args }) => {
        const existing = requirePropertyOwner(
          username,
          pick(args, "propertyId", "property_id"),
        );
        if (pick(args, "currentValue", "current_value") === null) {
          throw inputError("Paramètre currentValue : nombre attendu");
        }
        const patch = {
          ...propertyFieldsFromArgs(args, existing),
          id: existing.id,
        };
        // Comme la route HTTP : une adresse modifiée invalide le géocodage.
        if (
          args.address !== undefined ||
          pick(args, "postalCode", "postal_code") !== undefined ||
          args.city !== undefined
        ) {
          Object.assign(patch, {
            insee_code: null,
            latitude: null,
            longitude: null,
            ban_id: null,
            geocode_score: null,
          });
        }
        if (patch.current_value !== undefined) {
          patch.valuation_mode = "MANUAL";
          patch.last_valued_at = todayIso();
        }
        const property = repo.saveProperty(username, patch);
        if (existing.accountId) {
          const accountPatch = {
            name: property.name || property.address || "Bien immobilier",
          };
          if (patch.current_value !== undefined) {
            accountPatch.balance = patch.current_value;
            accountPatch.lastSyncAt = new Date().toISOString();
          }
          repo.updateAccount(existing.accountId, username, accountPatch);
          if (patch.current_value !== undefined) {
            repo.saveSnapshot(
              username,
              existing.accountId,
              todayIso(),
              patch.current_value,
              "EUR",
              "manual",
            );
          }
        }
        return { property: sanitizeOutput(property) };
      },
    }),
    tool({
      name: "delete_property",
      description:
        "Supprime un bien immobilier et son compte patrimonial lié.",
      scope: "write:properties",
      inputSchema: objectSchema(
        { propertyId: str("Identifiant du bien.") },
        ["propertyId"],
      ),
      handler: ({ username, args }) => {
        const property = requirePropertyOwner(
          username,
          pick(args, "propertyId", "property_id"),
        );
        if (!repo.deleteProperty(property.id, username)) {
          throw operationError("Bien introuvable");
        }
        return { deleted: true, propertyId: property.id };
      },
    }),
    tool({
      name: "set_property_value",
      description:
        "Enregistre une valorisation manuelle du bien : met à jour la valeur actuelle, l'historique et le compte lié.",
      scope: "write:properties",
      inputSchema: objectSchema(
        {
          propertyId: str("Identifiant du bien."),
          value: num("Valeur du bien en euros."),
          date: str("Date de valorisation AAAA-MM-JJ (aujourd'hui par défaut)."),
        },
        ["propertyId", "value"],
      ),
      handler: ({ username, args }) => {
        const property = requirePropertyOwner(
          username,
          pick(args, "propertyId", "property_id"),
        );
        const value = readNumber(args.value, "value", {
          required: true,
          min: 0,
          max: 1e12,
        });
        const dateRaw = readDate(args.date, "date");
        const date = dateRaw ? new Date(`${dateRaw}T00:00:00Z`) : new Date();
        const result = realEstate.valuateManually(property.id, username, {
          value,
          date,
        });
        return sanitizeOutput(result);
      },
    }),
    tool({
      name: "estimate_property_value",
      description:
        "Lance l'estimation automatique d'un bien (géocodage IGN et ventes DVF/Cerema). Peut être indisponible selon la commune ou le réseau.",
      scope: "write:properties",
      inputSchema: objectSchema(
        { propertyId: str("Identifiant du bien.") },
        ["propertyId"],
      ),
      handler: async ({ username, args }) => {
        const property = requirePropertyOwner(
          username,
          pick(args, "propertyId", "property_id"),
        );
        const result = await realEstate.valuateProperty(property.id, username);
        return sanitizeOutput(result);
      },
    }),
  );

  // ─── Prêts ────────────────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "list_loans",
      description: "Liste les prêts du profil.",
      scope: "read:loans",
      inputSchema: objectSchema({}),
      handler: ({ username }) =>
        repo.listLoans(username).map((loan) => sanitizeOutput(loan)),
    }),
    tool({
      name: "get_loan_schedule",
      description:
        "Retourne le tableau d'amortissement d'un prêt : mensualité, intérêts totaux, assurance et capital restant dû à la date demandée.",
      scope: "read:loans",
      inputSchema: objectSchema(
        {
          loanId: str("Identifiant du prêt."),
          asOf: str("Date de calcul AAAA-MM-JJ (aujourd'hui par défaut)."),
        },
        ["loanId"],
      ),
      handler: ({ username, args }) => {
        const loanId = readString(
          pick(args, "loanId", "loan_id"),
          "loanId",
          { required: true, max: 64 },
        );
        const loan = repo.getLoan(loanId, username);
        if (!loan) throw operationError("Prêt introuvable");
        const asOf = readDate(args.asOf || args.as_of, "asOf");
        const date = asOf ? new Date(`${asOf}T00:00:00Z`) : new Date();
        return {
          loan: sanitizeOutput(loan),
          ...buildAmortizationSchedule(loan, date),
        };
      },
    }),
    tool({
      name: "create_loan",
      description:
        "Crée un prêt avec son tableau d'amortissement et son compte de dette associé (type LOAN).",
      scope: "write:loans",
      inputSchema: objectSchema(
        {
          name: str("Nom du prêt."),
          lender: str("Prêteur (optionnel)."),
          principal: num("Capital emprunté."),
          annualRate: num("Taux annuel en pourcentage."),
          startDate: str("Date de début AAAA-MM-JJ."),
          endDate: str("Date de fin AAAA-MM-JJ (optionnelle si termMonths est fourni)."),
          termMonths: int("Durée en mois."),
          monthlyPayment: num("Mensualité (optionnelle)."),
          insuranceMonthly: num("Assurance mensuelle."),
          fileFees: num("Frais de dossier."),
          propertyId: str("Bien immobilier associé (optionnel)."),
        },
        ["principal", "startDate"],
      ),
      handler: ({ username, args }) => {
        const principal = readNumber(args.principal, "principal", {
          required: true,
          min: 0.01,
          max: 1e12,
        });
        const startDate = readDate(
          pick(args, "startDate", "start_date"),
          "startDate",
          { required: true },
        );
        const endDate = readDate(
          pick(args, "endDate", "end_date"),
          "endDate",
        );
        const termMonths = readNumber(
          pick(args, "termMonths", "term_months"),
          "termMonths",
          { integer: true, min: 1, max: 600 },
        );
        if (!endDate && !termMonths) {
          throw inputError("Paramètre requis : termMonths ou endDate");
        }
        const loanInput = {
          name: readString(args.name, "name", { max: 160, fallback: "Prêt" }),
          lender: readString(args.lender, "lender", { max: 120 }),
          principal: round2(principal),
          annualRate: readNumber(
            pick(args, "annualRate", "annual_rate"),
            "annualRate",
            { min: 0, max: 30 },
          ) ?? 0,
          startDate,
          endDate,
          termMonths,
          monthlyPayment: readNumber(
            pick(args, "monthlyPayment", "monthly_payment"),
            "monthlyPayment",
            { min: 0, max: 1e9 },
          ),
          insuranceMonthly: readNumber(
            pick(args, "insuranceMonthly", "insurance_monthly"),
            "insuranceMonthly",
            { min: 0, max: 1e9 },
          ) ?? 0,
          fileFees: readNumber(
            pick(args, "fileFees", "file_fees"),
            "fileFees",
            { min: 0, max: 1e9 },
          ) ?? 0,
        };
        const propertyId = readString(
          pick(args, "propertyId", "property_id"),
          "propertyId",
          { max: 64 },
        );
        if (propertyId && !repo.getOwnedProperty(propertyId, username)) {
          throw operationError("Bien immobilier introuvable");
        }
        const { summary } = buildAmortizationSchedule(loanInput);
        let loan = repo.saveLoan(username, {
          name: loanInput.name,
          lender: loanInput.lender,
          principal: loanInput.principal,
          annual_rate: loanInput.annualRate,
          start_date: loanInput.startDate,
          end_date: loanInput.endDate,
          term_months: loanInput.termMonths,
          monthly_payment: loanInput.monthlyPayment,
          insurance_monthly: loanInput.insuranceMonthly,
          file_fees: loanInput.fileFees,
          property_id: propertyId,
          metadata: {},
        });
        const account = repo.createAccount(username, {
          provider: PROVIDERS.MANUAL,
          externalId: `loan:${loan.id}`,
          name: loan.name,
          type: "LOAN",
          currency: "EUR",
          balance: -summary.remainingBalance,
          isManual: true,
          metadata: { loanId: loan.id, kind: "loan" },
        });
        loan = repo.saveLoan(username, { id: loan.id, account_id: account.id });
        repo.saveSnapshot(
          username,
          account.id,
          todayIso(),
          -summary.remainingBalance,
          "EUR",
          "manual",
        );
        return {
          loan: sanitizeOutput(loan),
          account: accountView(repo.getAccount(account.id, username)),
          summary,
        };
      },
    }),
    tool({
      name: "update_loan",
      description:
        "Modifie un prêt et recalcule le capital restant dû de son compte de dette.",
      scope: "write:loans",
      inputSchema: objectSchema(
        {
          loanId: str("Identifiant du prêt."),
          name: str("Nom du prêt."),
          lender: str("Prêteur."),
          principal: num("Capital emprunté."),
          annualRate: num("Taux annuel en pourcentage."),
          startDate: str("Date de début AAAA-MM-JJ."),
          endDate: str("Date de fin AAAA-MM-JJ."),
          termMonths: int("Durée en mois."),
          monthlyPayment: num("Mensualité."),
          insuranceMonthly: num("Assurance mensuelle."),
          fileFees: num("Frais de dossier."),
          propertyId: str("Bien immobilier associé."),
        },
        ["loanId"],
      ),
      handler: ({ username, args }) => {
        const existing = requireLoanOwner(
          username,
          pick(args, "loanId", "loan_id"),
        );
        const patch = { id: existing.id };
        const assignNumber = (keys, column, options = {}) => {
          const raw = pick(args, ...keys);
          if (raw === undefined) return;
          patch[column] = readNumber(raw, keys[0], options);
        };
        assignNumber(["principal"], "principal", { min: 0, max: 1e12 });
        assignNumber(["annualRate", "annual_rate"], "annual_rate", {
          min: 0,
          max: 30,
        });
        assignNumber(["insuranceMonthly", "insurance_monthly"], "insurance_monthly", {
          min: 0,
          max: 1e9,
        });
        assignNumber(["fileFees", "file_fees"], "file_fees", { min: 0, max: 1e9 });
        assignNumber(["monthlyPayment", "monthly_payment"], "monthly_payment", {
          min: 0,
          max: 1e9,
        });
        if (args.name !== undefined) {
          patch.name = readString(args.name, "name", { required: true, max: 160 });
        }
        if (args.lender !== undefined) {
          patch.lender = readString(args.lender, "lender", { max: 120 });
        }
        if (pick(args, "startDate", "start_date") !== undefined) {
          patch.start_date = readDate(
            pick(args, "startDate", "start_date"),
            "startDate",
            { required: true },
          );
        }
        if (pick(args, "endDate", "end_date") !== undefined) {
          patch.end_date = readDate(
            pick(args, "endDate", "end_date"),
            "endDate",
          );
        }
        if (pick(args, "termMonths", "term_months") !== undefined) {
          patch.term_months = readNumber(
            pick(args, "termMonths", "term_months"),
            "termMonths",
            { integer: true, min: 1, max: 600 },
          );
        }
        if (pick(args, "propertyId", "property_id") !== undefined) {
          const propertyId = readString(
            pick(args, "propertyId", "property_id"),
            "propertyId",
            { max: 64 },
          );
          if (propertyId && !repo.getOwnedProperty(propertyId, username)) {
            throw operationError("Bien immobilier introuvable");
          }
          patch.property_id = propertyId;
        }
        let loan = repo.saveLoan(username, patch);
        try {
          syncLoanAccount(repo, loan, username);
          loan = repo.getLoan(loan.id, username);
          if (loan.accountId) {
            repo.updateAccount(loan.accountId, username, { name: loan.name });
          }
        } catch {
          // Les champs incomplets restent signalés par get_loan_schedule.
        }
        return { loan: sanitizeOutput(loan) };
      },
    }),
    tool({
      name: "delete_loan",
      description: "Supprime un prêt et son compte de dette associé.",
      scope: "write:loans",
      inputSchema: objectSchema(
        { loanId: str("Identifiant du prêt.") },
        ["loanId"],
      ),
      handler: ({ username, args }) => {
        const loan = requireLoanOwner(
          username,
          pick(args, "loanId", "loan_id"),
        );
        if (!repo.deleteLoan(loan.id, username)) {
          throw operationError("Prêt introuvable");
        }
        return { deleted: true, loanId: loan.id };
      },
    }),
  );

  // ─── Marché et crypto ─────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "get_market_quote",
      description:
        "Retourne le cours d'un actif (ticker Yahoo), sa devise, sa variation et ses bornes 52 semaines lorsque la source les fournit.",
      scope: "read:market",
      inputSchema: objectSchema(
        {
          ticker: str("Ticker Yahoo (ex. CW8.PA, ^FCHI, BTC-EUR)."),
          force: bool("Forcer le rafraîchissement hors cache."),
        },
        ["ticker"],
      ),
      handler: async ({ args }) => {
        const ticker = readString(args.ticker, "ticker", {
          required: true,
          max: 30,
        });
        const force = readBool(args.force, "force", false);
        const quote = await market.getQuote(ticker, { force });
        return { quote };
      },
    }),
    tool({
      name: "get_market_indices",
      description:
        "Retourne les cours des grands indices, du pétrole, de l'or et du bitcoin (ou des tickers fournis).",
      scope: "read:market",
      inputSchema: objectSchema({
        tickers: arr(
          "Tickers Yahoo à interroger (8 par défaut).",
          str("Ticker Yahoo."),
          { maxItems: 12 },
        ),
        force: bool("Forcer le rafraîchissement hors cache."),
      }),
      handler: async ({ args }) => {
        const defaults = [
          "^FCHI",
          "^GSPC",
          "^IXIC",
          "^STOXX50E",
          "BTC-EUR",
          "ETH-EUR",
          "GC=F",
          "BZ=F",
        ];
        let tickers = defaults;
        if (args.tickers !== undefined) {
          if (!Array.isArray(args.tickers)) {
            throw inputError("Paramètre tickers : tableau attendu");
          }
          tickers = args.tickers.map((entry, index) =>
            readString(entry, `tickers[${index}]`, { required: true, max: 30 }),
          );
          if (tickers.length === 0) tickers = defaults;
        }
        const force = readBool(args.force, "force", false);
        const quotes = await market.getQuotes(tickers, { force, concurrency: 4 });
        return { quotes };
      },
    }),
    tool({
      name: "search_market",
      description:
        "Recherche des actifs (actions, ETF, indices) par nom ou ticker via la source de marché.",
      scope: "read:market",
      inputSchema: objectSchema(
        { query: str("Texte recherché (nom ou ticker).") },
        ["query"],
      ),
      handler: async ({ args }) => {
        const query = readString(args.query, "query", {
          required: true,
          max: 80,
        });
        const results = await market.search(query);
        return { results };
      },
    }),
    tool({
      name: "get_etf_breakdown",
      description:
        "Analyse la composition réelle (look-through) des ETF détenus : exposition par pays, secteur et principales sociétés.",
      scope: "read:market",
      inputSchema: objectSchema({}),
      handler: ({ username }) => {
        const accounts = new Map(
          repo.listAccounts(username).map((account) => [account.id, account]),
        );
        const holdings = repo
          .listAllHoldings(username)
          .filter((holding) => accounts.has(holding.accountId))
          .map((holding) => ({
            ...holding,
            accountName: accounts.get(holding.accountId)?.name || null,
            accountType: accounts.get(holding.accountId)?.type || null,
            value: round2((holding.quantity || 0) * (holding.price || 0)),
          }));
        return sanitizeOutput(computeMageEtfBreakdown(holdings));
      },
    }),
    tool({
      name: "list_crypto_accounts",
      description:
        "Liste les comptes crypto du profil avec leurs positions et leurs parts de propriété.",
      scope: "read:crypto",
      inputSchema: objectSchema({}),
      handler: ({ username }) =>
        repo
          .listAccounts(username)
          .filter((account) => account.type === "CRYPTO")
          .map((account) => ({
            ...accountView(account),
            holdings: repo.listHoldings(account.id, username).map(holdingView),
            ownerships: repo.listOwnerships(account.id, username),
          })),
    }),
  );

  // ─── Connexions et synchronisation ────────────────────────────────────────

  const sidecarStatuses = (username) => ({
    bourso: getBoursoStatus(repo, username),
    bnp: getBnpStatus(repo, username),
    fortuneo: getFortuneoStatus(repo, username),
  });

  tools.push(
    tool({
      name: "get_sync_status",
      description:
        "Retourne l'état des connexions bancaires, des sidecars (BoursoBank, BNP, Fortuneo), la configuration Enable Banking et les derniers journaux de synchronisation.",
      scope: "read:connections",
      inputSchema: objectSchema({}),
      handler: ({ username }) => {
        const connections = repo.listConnectors(username).map((connection) => ({
          ...sanitizeOutput(connection),
          accountCount: repo
            .listAccounts(username)
            .filter((account) => account.connectionId === connection.id).length,
        }));
        return sanitizeOutput({
          connections,
          sidecars: sidecarStatuses(username),
          enableBanking: connector.getStatus(),
          recentRuns: repo.listSyncRuns(username, { limit: 20 }).map((run) => ({
            id: run.id,
            connectionId: run.connection_id || null,
            provider: run.provider,
            status: run.status,
            startedAt: run.started_at,
            finishedAt: run.finished_at || null,
            accountsSynced: run.accounts_synced || 0,
            transactionsImported: run.transactions_imported || 0,
            error: run.error || null,
          })),
        });
      },
    }),
    tool({
      name: "trigger_bank_sync",
      description:
        "Déclenche une synchronisation Enable Banking (une connexion ou toutes). Les comptes liés et les transactions sont mis à jour. Les sidecars (Bourso, BNP, Fortuneo) demandent un mot de passe et une validation dans l'interface : ils ne sont pas déclenchables ici. Limité à une synchronisation par 30 secondes.",
      scope: "sync:trigger",
      inputSchema: objectSchema({
        connectionId: str("Synchroniser une seule connexion (optionnel)."),
        force: bool("Forcer la synchronisation (true par défaut)."),
      }),
      handler: async ({ username, args }) => {
        const force = readBool(args.force, "force", true);
        const connectionId = readString(
          pick(args, "connectionId", "connection_id"),
          "connectionId",
          { max: 120 },
        );
        enforceCooldown("bank", username);
        if (connectionId) {
          const result = await syncService.syncConnection(
            connectionId,
            username,
            { force },
          );
          return sanitizeOutput({
            result,
            sidecars: sidecarStatuses(username),
          });
        }
        const results = await syncService.syncAll(username, { force });
        return sanitizeOutput({
          results,
          sidecars: sidecarStatuses(username),
        });
      },
    }),
    tool({
      name: "trigger_market_refresh",
      description:
        "Rafraîchit les cours des positions d'investissement (hors crypto) et recalcule la valeur des comptes concernés. Limité à un rafraîchissement par 30 secondes.",
      scope: "sync:trigger",
      inputSchema: objectSchema({
        accountId: str("Limiter le rafraîchissement à un compte (optionnel)."),
        force: bool("Forcer le rafraîchissement (true par défaut)."),
      }),
      handler: async ({ username, args }) => {
        const force = readBool(args.force, "force", true);
        const accountIdRaw = pick(args, "accountId", "account_id");
        let accountId = null;
        if (accountIdRaw !== undefined && accountIdRaw !== null) {
          accountId = requireAccount(username, accountIdRaw).id;
        }
        enforceCooldown("market", username);
        const result = await market.refreshHoldings(username, {
          force,
          accountId,
        });
        return sanitizeOutput(result);
      },
    }),
    tool({
      name: "trigger_crypto_sync",
      description:
        "Synchronise les comptes crypto du profil (tous, ou un compte précis) : soldes on-chain, exchange et portefeuilles manuels. Limité à une synchronisation par 30 secondes.",
      scope: "sync:trigger",
      inputSchema: objectSchema({
        accountId: str("Synchroniser un seul compte crypto (optionnel)."),
      }),
      handler: async ({ username, args }) => {
        const accountIdRaw = pick(args, "accountId", "account_id");
        enforceCooldown("crypto", username);
        if (accountIdRaw !== undefined && accountIdRaw !== null) {
          const account = requireAccount(username, accountIdRaw, { owned: true });
          if (account.type !== "CRYPTO") {
            throw inputError("Le compte demandé n'est pas un compte crypto");
          }
          const result = await syncCryptoAccount(repo, account.id, username);
          return sanitizeOutput(result);
        }
        const result = await syncAllCryptoAccounts(repo, username);
        return sanitizeOutput(result);
      },
    }),
  );

  // ─── Paramètres ───────────────────────────────────────────────────────────

  tools.push(
    tool({
      name: "get_user_settings",
      description:
        "Retourne les paramètres d'affichage et d'interface du profil (thème, devise, langue, couleur, sections du tableau de bord). Les secrets n'en font pas partie.",
      scope: "read:settings",
      inputSchema: objectSchema({}),
      handler: ({ username }) => ({
        settings: sanitizeOutput(sanitizeUserSettings(readSettingsRow(username))),
      }),
    }),
    tool({
      name: "update_user_settings",
      description:
        "Met à jour une partie des paramètres du profil : thème, devise d'affichage, langue, couleur d'accent, sections du tableau de bord. Les clés API et secrets sont refusés.",
      scope: "write:settings",
      inputSchema: objectSchema(
        {
          settings: obj(
            "Paramètres à fusionner : theme, currency, language, accentColor, dashboardSections, accountSections.",
          ),
        },
        ["settings"],
      ),
      handler: ({ username, args }) => {
        const incoming = readPlainObject(args.settings, "settings", {
          required: true,
        });
        const forbidden = [
          "binanceApiKey",
          "binanceSecretKey",
          "geminiApiKey",
          "etherscanApiKey",
          "coinGeckoApiKey",
          "openSeaApiKey",
          "boursoClientId",
          "boursoCustomerId",
          "boursoPassword",
          "password",
          "apiKey",
          "apiSecret",
        ];
        for (const key of Object.keys(incoming)) {
          if (
            forbidden.some(
              (forbiddenKey) => forbiddenKey.toLowerCase() === key.toLowerCase(),
            )
          ) {
            throw inputError(
              "Les secrets et clés API ne peuvent pas être modifiés par MCP",
            );
          }
        }
        const allowed = new Set([
          "theme",
          "currency",
          "language",
          "accentColor",
          "dashboardSections",
          "accountSections",
        ]);
        const patch = {};
        for (const [key, value] of Object.entries(incoming)) {
          if (!allowed.has(key)) {
            throw inputError(`Paramètre non modifiable : ${key}`);
          }
          if (key === "theme") {
            patch.theme = readEnum(value, "theme", ["light", "dark", "auto"], "auto");
          } else if (key === "currency") {
            patch.currency = readCurrency(value, "currency", "EUR");
          } else if (key === "language") {
            patch.language = readString(value, "language", {
              required: true,
              max: 10,
            });
          } else if (key === "accentColor") {
            patch.accentColor = readString(value, "accentColor", {
              required: true,
              max: 30,
            });
          } else if (key === "dashboardSections") {
            patch.dashboardSections = readPlainObject(
              value,
              "dashboardSections",
              { required: true },
            );
          } else if (key === "accountSections") {
            if (!Array.isArray(value)) {
              throw inputError("Paramètre accountSections : tableau attendu");
            }
            patch.accountSections = value;
          }
        }
        const current = readSettingsRow(username) || {};
        const merged = {
          ...current,
          ...patch,
          ...(patch.dashboardSections
            ? {
                dashboardSections: {
                  ...(current.dashboardSections || {}),
                  ...patch.dashboardSections,
                },
              }
            : {}),
        };
        const clean = sanitizeUserSettings(merged);
        if (!tableExists(db, "user_settings")) {
          throw operationError("Table des paramètres utilisateur absente");
        }
        db.prepare(
          `INSERT INTO user_settings (user_id, settings_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             settings_json = excluded.settings_json,
             updated_at = excluded.updated_at`,
        ).run(username, JSON.stringify(clean), new Date().toISOString());
        return { settings: sanitizeOutput(clean) };
      },
    }),
  );

  return tools;
}

export default buildMcpTools;
