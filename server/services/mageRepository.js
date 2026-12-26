// Dépôt SQLite du patrimoine connecté.
// Toutes les écritures passent par better-sqlite3 (synchrone), avec des
// transactions pour les imports de transactions et les valorisations.

import fs from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";
import { nowIso, round2 } from "../lib/validate.js";
import { normalizeCurrencyCode } from "./marketData.js";
import { distributeValue } from "./ownership.js";

const parseJson = (value, fallback = null) => {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const toJson = (value) => (value == null ? null : JSON.stringify(value));

const mapAccount = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    externalId: row.external_id,
    connectionId: row.connection_id,
    name: row.name,
    type: row.type,
    currency: row.currency,
    balance: Number(row.balance) || 0,
    cashBalance: row.cash_balance == null ? null : Number(row.cash_balance),
    availableBalance:
      row.available_balance == null ? null : Number(row.available_balance),
    iban: row.iban,
    isManual: Boolean(row.is_manual),
    isArchived: Boolean(row.is_archived),
    color: row.color,
    metadata: parseJson(row.metadata_json, {}),
    lastSyncAt: row.last_sync_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapConnector = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    label: row.label,
    status: row.status,
    sessionId: row.session_id,
    validUntil: row.valid_until,
    aspspName: row.aspsp_name,
    aspspCountry: row.aspsp_country,
    psuType: row.psu_type,
    lastSyncAt: row.last_sync_at,
    lastError: row.last_error,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapTransaction = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    provider: row.provider,
    externalId: row.external_id,
    dedupKey: row.dedup_key,
    date: row.date,
    valueDate: row.value_date,
    amount: Number(row.amount) || 0,
    currency: row.currency,
    label: row.label,
    counterparty: row.counterparty,
    category: row.category,
    subcategory: row.subcategory,
    pending: Boolean(row.pending),
    isTransfer: Boolean(row.is_transfer),
    notes: row.notes,
    createdAt: row.created_at,
  };
};

const mapHolding = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    isin: row.isin,
    ticker: row.ticker,
    name: row.name,
    quantity: Number(row.quantity) || 0,
    costBasis: row.cost_basis == null ? null : Number(row.cost_basis),
    price: row.price == null ? null : Number(row.price),
    currency: row.currency,
    lastPriceAt: row.last_price_at,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapProperty = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    name: row.name,
    address: row.address,
    postalCode: row.postal_code,
    city: row.city,
    country: row.country,
    inseeCode: row.insee_code,
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    banId: row.ban_id,
    geocodeScore: row.geocode_score == null ? null : Number(row.geocode_score),
    propertyType: row.property_type,
    surfaceM2: row.surface_m2 == null ? null : Number(row.surface_m2),
    landM2: row.land_m2 == null ? null : Number(row.land_m2),
    rooms: row.rooms,
    bedrooms: row.bedrooms,
    bathrooms: row.bathrooms,
    floorNumber: row.floor_number,
    floorsTotal: row.floors_total,
    hasElevator: Boolean(row.has_elevator),
    hasGarden: Boolean(row.has_garden),
    hasTerrace: Boolean(row.has_terrace),
    hasBalcony: Boolean(row.has_balcony),
    garageCount: row.garage_count || 0,
    parkingCount: row.parking_count || 0,
    constructionYear: row.construction_year,
    energyClass: row.energy_class,
    purchasePrice: row.purchase_price == null ? null : Number(row.purchase_price),
    purchaseDate: row.purchase_date,
    agencyFees: row.agency_fees == null ? null : Number(row.agency_fees),
    notaryFees: row.notary_fees == null ? null : Number(row.notary_fees),
    worksCost: row.works_cost == null ? null : Number(row.works_cost),
    rentalIncome: row.rental_income == null ? 0 : Number(row.rental_income),
    valuationMode: row.valuation_mode,
    currentValue: row.current_value == null ? null : Number(row.current_value),
    lastValuedAt: row.last_valued_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapValuation = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    propertyId: row.property_id,
    valuedAt: row.valued_at,
    estimatedValue: Number(row.estimated_value) || 0,
    lowValue: row.low_value == null ? null : Number(row.low_value),
    highValue: row.high_value == null ? null : Number(row.high_value),
    pricePerSqm: row.price_per_sqm == null ? null : Number(row.price_per_sqm),
    provider: row.provider,
    confidence: row.confidence,
    sampleSize: row.sample_size,
    sourceYear: row.source_year,
    detail: parseJson(row.method_detail, {}),
    createdAt: row.created_at,
  };
};

const mapLoan = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    propertyId: row.property_id,
    name: row.name,
    lender: row.lender,
    principal: Number(row.principal) || 0,
    annualRate: Number(row.annual_rate) || 0,
    startDate: row.start_date,
    endDate: row.end_date,
    termMonths: row.term_months,
    monthlyPayment:
      row.monthly_payment == null ? null : Number(row.monthly_payment),
    insuranceMonthly: Number(row.insurance_monthly) || 0,
    fileFees: Number(row.file_fees) || 0,
    metadata: parseJson(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapOwnership = (row) => ({
  id: row.id,
  accountId: row.account_id,
  ownerName: row.owner_name,
  sharePercent: Number(row.share_percent) || 0,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class MageRepository {
  constructor(db) {
    this.db = db;
  }

  // ─── Comptes ───────────────────────────────────────────────────────────────

  listAccounts(userId, { includeArchived = false } = {}) {
    const sql = includeArchived
      ? `SELECT DISTINCT a.* FROM accounts a
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE a.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
            OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?)
         ORDER BY a.type, a.name`
      : `SELECT DISTINCT a.* FROM accounts a
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE (a.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
            OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?)) AND a.is_archived = 0
         ORDER BY a.type, a.name`;
    return this.db.prepare(sql).all(userId, userId, userId).map(mapAccount);
  }

  getAccount(id, userId) {
    const row = this.db
      .prepare(
        `SELECT DISTINCT a.* FROM accounts a
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE a.id = ? AND (a.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?))`,
      )
      .get(id, userId, userId, userId);
    return mapAccount(row);
  }

  /** Compte dont userId est le propriétaire direct (pas un simple co-propriétaire). */
  getOwnedAccount(id, userId) {
    const row = this.db
      .prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?")
      .get(id, userId);
    return mapAccount(row);
  }

  findAccountByExternalId(provider, externalId, userId) {
    if (!externalId) return null;
    const row = this.db
      .prepare(
        "SELECT * FROM accounts WHERE provider = ? AND external_id = ? AND user_id = ?",
      )
      .get(provider, externalId, userId);
    return mapAccount(row);
  }

  createAccount(userId, data) {
    const id = data.id || uuidv4();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO accounts (
          id, user_id, provider, external_id, connection_id, name, type, currency,
          balance, cash_balance, available_balance, iban, is_manual, is_archived,
          color, metadata_json, last_sync_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.provider || "manual",
        data.externalId || null,
        data.connectionId || null,
        data.name || "Compte",
        data.type || "OTHER",
        data.currency || "EUR",
        round2(data.balance || 0),
        data.cashBalance == null ? null : round2(data.cashBalance),
        data.availableBalance == null ? null : round2(data.availableBalance),
        data.iban || null,
        data.isManual === false ? 0 : 1,
        data.color || null,
        toJson(data.metadata || {}),
        data.lastSyncAt || null,
        now,
        now,
      );
    return this.getAccount(id, userId);
  }

  updateAccount(id, userId, patch) {
    const allowed = {
      name: "name",
      type: "type",
      currency: "currency",
      balance: "balance",
      cashBalance: "cash_balance",
      availableBalance: "available_balance",
      iban: "iban",
      isArchived: "is_archived",
      color: "color",
      connectionId: "connection_id",
      lastSyncAt: "last_sync_at",
      metadata: "metadata_json",
      externalId: "external_id",
    };
    const fields = [];
    const values = [];
    for (const [key, column] of Object.entries(allowed)) {
      if (patch[key] === undefined) continue;
      fields.push(`${column} = ?`);
      if (key === "metadata") values.push(toJson(patch[key]));
      else if (key === "isArchived") values.push(patch[key] ? 1 : 0);
      else if (["balance", "cashBalance", "availableBalance"].includes(key)) {
        values.push(patch[key] == null ? null : round2(patch[key]));
      } else values.push(patch[key] ?? null);
    }
    if (fields.length === 0) return this.getOwnedAccount(id, userId);
    fields.push("updated_at = ?");
    values.push(nowIso(), id, userId);
    this.db
      .prepare(
        `UPDATE accounts SET ${fields.join(", ")}
         WHERE id = ? AND user_id = ?`,
      )
      .run(...values);
    return this.getOwnedAccount(id, userId);
  }

  upsertSyncedAccount(userId, data) {
    const existing = this.findAccountByExternalId(
      data.provider,
      data.externalId,
      userId,
    );
    if (existing) {
      return this.updateAccount(existing.id, userId, {
        name: data.name || existing.name,
        type: data.type || existing.type,
        currency: data.currency || existing.currency,
        balance: data.balance,
        cashBalance: data.cashBalance,
        availableBalance: data.availableBalance,
        iban: data.iban || existing.iban,
        connectionId: data.connectionId || existing.connectionId,
        isArchived: false,
        lastSyncAt: data.lastSyncAt || nowIso(),
        metadata: { ...existing.metadata, ...(data.metadata || {}) },
      });
    }
    return this.createAccount(userId, { ...data, isManual: false });
  }

  deleteAccount(id, userId) {
    return (
      this.db
        .prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?")
        .run(id, userId).changes > 0
    );
  }

  // ─── Transactions ─────────────────────────────────────────────────────────

  listTransactions(accountId, userId, { from, to, limit = 500 } = {}) {
    const clauses = [
      "t.account_id = ?",
      "(t.user_id = ? OR EXISTS (SELECT 1 FROM account_ownerships o WHERE o.account_id = t.account_id AND o.owner_name = ? AND o.share_percent > 0) OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = t.account_id AND s.member_username = ?))",
    ];
    const values = [accountId, userId, userId, userId];
    if (from) {
      clauses.push("t.date >= ?");
      values.push(from);
    }
    if (to) {
      clauses.push("t.date <= ?");
      values.push(to);
    }
    values.push(Math.min(Math.max(Number(limit) || 500, 1), 20000));
    return this.db
      .prepare(
        `SELECT DISTINCT t.* FROM transactions t WHERE ${clauses.join(" AND ")}
         ORDER BY t.date DESC, t.created_at DESC LIMIT ?`,
      )
      .all(...values)
      .map(mapTransaction);
  }

  listAllTransactions(userId, { from, to, limit = 2000 } = {}) {
    const clauses = [
      "(t.user_id = ? OR EXISTS (SELECT 1 FROM account_ownerships o WHERE o.account_id = t.account_id AND o.owner_name = ? AND o.share_percent > 0) OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = t.account_id AND s.member_username = ?))",
    ];
    const values = [userId, userId, userId];
    if (from) {
      clauses.push("t.date >= ?");
      values.push(from);
    }
    if (to) {
      clauses.push("t.date <= ?");
      values.push(to);
    }
    values.push(Math.min(Math.max(Number(limit) || 2000, 1), 10000));
    return this.db
      .prepare(
        `SELECT DISTINCT t.* FROM transactions t WHERE ${clauses.join(" AND ")}
         ORDER BY t.date DESC, t.created_at DESC LIMIT ?`,
      )
      .all(...values)
      .map(mapTransaction);
  }

  getLatestTransactionDate(accountId) {
    const row = this.db
      .prepare("SELECT MAX(date) AS latest FROM transactions WHERE account_id = ?")
      .get(accountId);
    return row?.latest || null;
  }

  listTransactionDedupKeys(accountId) {
    return this.db
      .prepare("SELECT dedup_key FROM transactions WHERE account_id = ?")
      .all(accountId)
      .map((row) => row.dedup_key);
  }

  archiveAccountsByConnection(connectionId, userId) {
    return this.db
      .prepare(
        `UPDATE accounts SET is_archived = 1, connection_id = NULL, updated_at = ?
         WHERE connection_id = ? AND user_id = ?`,
      )
      .run(nowIso(), connectionId, userId).changes;
  }

  detachAccountsFromConnection(connectionId, userId) {
    return this.db
      .prepare(
        `UPDATE accounts SET connection_id = NULL, updated_at = ?
         WHERE connection_id = ? AND user_id = ?`,
      )
      .run(nowIso(), connectionId, userId).changes;
  }

  countTransactions(accountId) {
    return (
      this.db
        .prepare("SELECT COUNT(*) AS count FROM transactions WHERE account_id = ?")
        .get(accountId)?.count || 0
    );
  }

  /**
   * Insère les transactions nouvelles. Le dédoublonnage est fait en amont par
   * selectNewTransactions(), mais la contrainte UNIQUE(account_id, dedup_key)
   * sert de filet de sécurité (INSERT OR IGNORE).
   */
  insertTransactions(userId, accountId, provider, items) {
    if (!items.length) return 0;
    const now = nowIso();
    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO transactions (
        id, user_id, account_id, provider, external_id, dedup_key, date,
        value_date, amount, currency, label, counterparty, category,
        subcategory, pending, is_transfer, notes, raw_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    let inserted = 0;
    const insertMany = this.db.transaction((rows) => {
      for (const item of rows) {
        const result = stmt.run(
          uuidv4(),
          userId,
          accountId,
          provider,
          item.externalId || null,
          item.dedupKey,
          item.date,
          item.valueDate || null,
          round2(item.amount),
          item.currency || "EUR",
          item.label || "",
          item.counterparty || null,
          item.category || null,
          item.subcategory || null,
          item.pending ? 1 : 0,
          item.isTransfer ? 1 : 0,
          item.notes || null,
          toJson(item.raw || null),
          now,
        );
        if (result.changes > 0) inserted += 1;
      }
    });
    insertMany(items);
    return inserted;
  }

  /** Supprime une transaction d'un compte dont le profil est propriétaire. */
  deleteTransaction(id, userId) {
    return (
      this.db
        .prepare(
          `DELETE FROM transactions
            WHERE id = ?
              AND EXISTS (
                SELECT 1 FROM accounts a
                 WHERE a.id = transactions.account_id AND a.user_id = ?
              )`,
        )
        .run(String(id || ""), String(userId || "")).changes > 0
    );
  }

  /**
   * Purge les doublons de transactions générés par BoursoBank :
   * 1. Les autorisations de paiement CB temporaires ("Autorisation paiement en cours...")
   *    remplacées par les débits réels confirmés (même montant, dates proches <= 14j, libellé correspondant).
   * 2. Les transactions temporaires avec référence Base64 ("bourso:eyJ...") remplacées par
   *    les transactions définitives catégorisées (ObjectId "bourso:6ae...").
   * Transfère automatiquement les liens Tricount (dépenses et revenus) vers la transaction définitive.
   */
  cleanAuthorizationDuplicates(accountId, userId) {
    const isAuthorization = (r) => {
      const cat = `${r.category || ""} ${r.subcategory || ""}`.toLowerCase();
      const label = (r.label || "").toLowerCase();
      return (
        cat.includes("autorisation") ||
        cat.includes("authorization") ||
        label.includes("autorisation") ||
        label.includes("authorization") ||
        Boolean(r.pending)
      );
    };

    const isBase64Temp = (r) => {
      return Boolean(
        (r.external_id && r.external_id.startsWith("eyJ")) ||
        (r.dedup_key && r.dedup_key.startsWith("bourso:eyJ"))
      );
    };

    const isCandidate = (r) => isAuthorization(r) || isBase64Temp(r);

    const extractSignificantTokens = (label) => {
      return (label || "")
        .toLowerCase()
        .replace(/(?:carte|retrait|avoir)\s+\d{2}\/\d{2}\/\d{2,4}/gi, " ")
        .replace(/cb\*\d+/gi, " ")
        .split(/[\s\-_/.,;:!?'"()]+/)
        .filter((w) => w.length >= 3)
        .filter(
          (w) =>
            ![
              "les",
              "des",
              "une",
              "par",
              "pour",
              "sur",
              "dans",
              "eur",
              "avec",
              "cedex",
              "france",
            ].includes(w),
        );
    };

    const allTx = this.db
      .prepare(
        `SELECT id, date, amount, label, category, subcategory, pending, external_id, dedup_key 
         FROM transactions 
         WHERE account_id = ? AND user_id = ?`,
      )
      .all(accountId, userId);

    const candidateRows = allTx.filter(isCandidate);
    if (!candidateRows.length) return 0;

    const settledRows = allTx.filter((r) => !isCandidate(r));
    const idsToDelete = [];
    const reassignments = [];

    for (const cand of candidateRows) {
      const candAmount = Math.abs(Number(cand.amount) || 0);
      const candDate = Date.parse(cand.date) || 0;
      const candTokens = extractSignificantTokens(cand.label);
      const candIsIncome = Number(cand.amount) > 0;
      const candLabel = (cand.label || "").toLowerCase();

      // Trier les transactions définitives par proximité temporelle avec la candidate
      const sortedSettled = [...settledRows].sort((a, b) => {
        const da = Math.abs((Date.parse(a.date) || 0) - candDate);
        const db = Math.abs((Date.parse(b.date) || 0) - candDate);
        return da - db;
      });

      for (const settled of sortedSettled) {
        const settledAmount = Math.abs(Number(settled.amount) || 0);
        if (Math.abs(candAmount - settledAmount) > 0.01) continue;
        if ((Number(settled.amount) > 0) !== candIsIncome) continue;

        const settledDate = Date.parse(settled.date) || 0;
        if (candDate && settledDate) {
          const diffDays = Math.abs(settledDate - candDate) / (1000 * 3600 * 24);
          if (diffDays > 14) continue;
        }

        const settledTokens = extractSignificantTokens(settled.label);
        const hasCommonToken = candTokens.some((t) =>
          settledTokens.some((st) => st.includes(t) || t.includes(st)),
        );

        const compactCand = candLabel.replace(/[^a-z0-9]/g, "");
        const compactSettled = (settled.label || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const stringMatch = Boolean(
          compactCand &&
            compactSettled &&
            (compactCand.includes(compactSettled) || compactSettled.includes(compactCand)),
        );

        const specialMatch =
          (candLabel.includes("tgtg") && compactSettled.includes("toogoodtogo")) ||
          (compactCand.includes("toogoodtogo") && settled.label.toLowerCase().includes("tgtg")) ||
          (candLabel.includes("travail") && settled.label.toLowerCase().includes("travail")) ||
          (isBase64Temp(cand) && Math.abs(settledDate - candDate) <= 86400000 * 2);

        if (hasCommonToken || stringMatch || specialMatch) {
          idsToDelete.push(cand.id);
          reassignments.push({
            oldId: cand.id,
            oldRef: cand.external_id || cand.dedup_key,
            newId: settled.id,
            newRef: settled.external_id || settled.dedup_key,
            newLabel: settled.label,
          });
          break;
        }
      }
    }

    if (idsToDelete.length === 0) return 0;

    const deleteTx = this.db.transaction(() => {
      for (const { oldId, oldRef, newId, newRef } of reassignments) {
        try {
          // Le lien Tricount appartient au profil propriétaire de la
          // transaction. Sans ce filtre, un identifiant de ligne bancaire
          // pouvait réécrire la dépense d'un autre profil.
          this.db
            .prepare(
              `UPDATE tricount_expenses 
               SET bank_row_id = ?, bank_reference = ? 
               WHERE user_id = ?
                 AND (bank_row_id = ? OR (bank_reference IS NOT NULL AND ? IS NOT NULL AND bank_reference = ?))`,
            )
            .run(newId, newRef, userId, oldId, oldRef, oldRef);
        } catch (_) {}

        try {
          this.db
            .prepare(
              `UPDATE tricount_incomes 
               SET bank_row_id = ?, bank_reference = ? 
               WHERE user_id = ?
                 AND (bank_row_id = ? OR (bank_reference IS NOT NULL AND ? IS NOT NULL AND bank_reference = ?))`,
            )
            .run(newId, newRef, userId, oldId, oldRef, oldRef);
        } catch (_) {}
      }
      const deleteStmt = this.db.prepare(
        `DELETE FROM transactions WHERE id = ? AND account_id = ? AND user_id = ?`,
      );
      for (const id of idsToDelete) {
        deleteStmt.run(id, accountId, userId);
      }
    });

    deleteTx();

    try {
      this.syncDiskBackupsAfterReassignment(userId, reassignments);
    } catch (_) {}

    return idsToDelete.length;
  }

  syncDiskBackupsAfterReassignment(userId, reassignments) {
    if (!reassignments || reassignments.length === 0 || !userId) return;
    const reassignMap = new Map();
    for (const r of reassignments) {
      if (r.oldId) reassignMap.set(r.oldId, r);
      if (r.oldRef) reassignMap.set(r.oldRef, r);
    }

    // Même périmètre que la mise à jour SQL : uniquement le miroir du profil
    // propriétaire de la transaction nettoyée.
    const backupPath = path.resolve(process.cwd(), `data/tricount_${userId}.json`);
    if (!fs.existsSync(backupPath)) return;
    try {
      const content = JSON.parse(fs.readFileSync(backupPath, "utf8"));
      let dirty = false;
      if (Array.isArray(content.expenses)) {
        for (const exp of content.expenses) {
          const r =
            reassignMap.get(exp.bankRowId) ||
            reassignMap.get(exp.bankReference);
          if (r) {
            exp.bankRowId = r.newId;
            exp.bankReference = r.newRef;
            dirty = true;
          }
        }
      }
      if (Array.isArray(content.incomes)) {
        for (const inc of content.incomes) {
          const r =
            reassignMap.get(inc.bankRowId) ||
            reassignMap.get(inc.bankReference);
          if (r) {
            inc.bankRowId = r.newId;
            inc.bankReference = r.newRef;
            dirty = true;
          }
        }
      }
      if (dirty) {
        fs.writeFileSync(backupPath, JSON.stringify(content, null, 2), "utf8");
      }
    } catch (_) {}
  }

  cleanAllAuthorizationDuplicates(userId) {
    const accounts = this.listAccounts(userId);
    let total = 0;
    for (const acc of accounts) {
      total += this.cleanAuthorizationDuplicates(acc.id, userId);
    }
    return total;
  }

  // ─── Snapshots ────────────────────────────────────────────────────────────

  saveSnapshot(userId, accountId, date, balance, currency = "EUR", source = "sync") {
    // Défense en profondeur : un simple lecteur partagé n'écrit jamais de
    // snapshot sur le compte d'autrui.
    if (!this.getOwnedAccount(accountId, userId)) return;
    this.db
      .prepare(
        `INSERT INTO balance_snapshots (
          id, user_id, account_id, date, balance, currency, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id, date) DO UPDATE SET
          balance = excluded.balance,
          currency = excluded.currency,
          source = excluded.source`,
      )
      .run(uuidv4(), userId, accountId, date, round2(balance), currency, source, nowIso());
  }

  listSnapshots(accountId, userId, { from, to } = {}) {
    // Lecture complète pour le propriétaire, un co-owner ou un membre avec
    // partage explicite ; rien pour un compte étranger.
    if (!this.getAccount(accountId, userId)) return [];
    const clauses = ["account_id = ?"];
    const values = [accountId];
    if (from) {
      clauses.push("date >= ?");
      values.push(from);
    }
    if (to) {
      clauses.push("date <= ?");
      values.push(to);
    }
    return this.db
      .prepare(
        `SELECT * FROM balance_snapshots WHERE ${clauses.join(" AND ")}
         ORDER BY date ASC`,
      )
      .all(...values)
      .map((row) => ({
        id: row.id,
        accountId: row.account_id,
        date: row.date,
        balance: Number(row.balance),
        currency: row.currency,
        source: row.source,
      }));
  }

  // ─── Holdings ─────────────────────────────────────────────────────────────

  listHoldings(accountId, userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT h.* FROM holdings h
         JOIN accounts a ON a.id = h.account_id
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE h.account_id = ? AND (h.user_id = ? OR a.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?))
         ORDER BY h.name`,
      )
      .all(accountId, userId, userId, userId, userId)
      .map(mapHolding);
  }

  listAllHoldings(userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT h.* FROM holdings h
         JOIN accounts a ON a.id = h.account_id
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE h.user_id = ? OR a.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?)
         ORDER BY h.account_id, h.name`,
      )
      .all(userId, userId, userId, userId)
      .map(mapHolding);
  }

  upsertHolding(userId, accountId, data) {
    // Seul le propriétaire du compte peut écrire des positions.
    if (!this.getOwnedAccount(accountId, userId)) return null;
    let existing = null;
    if (data.ticker) {
      existing = this.db
        .prepare(
          "SELECT * FROM holdings WHERE account_id = ? AND ticker = ?",
        )
        .get(accountId, data.ticker);
    }
    if (!existing && data.isin) {
      existing = this.db
        .prepare(
          "SELECT * FROM holdings WHERE account_id = ? AND isin = ?",
        )
        .get(accountId, data.isin);
    }
    if (!existing && data.name) {
      existing = this.db
        .prepare(
          "SELECT * FROM holdings WHERE account_id = ? AND name = ?",
        )
        .get(accountId, data.name);
    }
    const now = nowIso();
    if (existing) {
      this.db
        .prepare(
          `UPDATE holdings SET isin = ?, ticker = ?, name = ?, quantity = ?, cost_basis = ?,
           price = ?, currency = ?, last_price_at = ?, metadata_json = ?, updated_at = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM accounts a WHERE a.id = holdings.account_id AND a.user_id = ?
           )`,
        )
        .run(
          data.isin || existing.isin,
          data.ticker || existing.ticker,
          data.name || existing.name,
          Number(data.quantity ?? existing.quantity) || 0,
          data.costBasis == null ? existing.cost_basis : Number(data.costBasis),
          data.price == null ? existing.price : Number(data.price),
          data.currency || existing.currency,
          data.lastPriceAt || existing.last_price_at,
          toJson(data.metadata || parseJson(existing.metadata_json, {})),
          now,
          existing.id,
          userId,
        );
      return mapHolding(
        this.db.prepare("SELECT * FROM holdings WHERE id = ?").get(existing.id),
      );
    }

    const id = uuidv4();
    this.db
      .prepare(
        `INSERT INTO holdings (
          id, user_id, account_id, isin, ticker, name, quantity, cost_basis,
          price, currency, last_price_at, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        accountId,
        data.isin || null,
        data.ticker || null,
        data.name || null,
        Number(data.quantity) || 0,
        data.costBasis == null ? null : Number(data.costBasis),
        data.price == null ? null : Number(data.price),
        data.currency || "EUR",
        data.lastPriceAt || null,
        toJson(data.metadata || {}),
        now,
        now,
      );
    return mapHolding(this.db.prepare("SELECT * FROM holdings WHERE id = ?").get(id));
  }

  deleteHolding(id, accountId, userId) {
    return (
      this.db
        .prepare(
          `DELETE FROM holdings
            WHERE id = ? AND account_id = ?
              AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = holdings.account_id AND a.user_id = ?)`,
        )
        .run(id, accountId, userId).changes > 0
    );
  }

  updateHolding(id, data, userId) {
    if (!userId) throw new Error("user_id requis pour modifier une position");
    const fields = [];
    const values = [];
    if ("ticker" in data) { fields.push("ticker = ?"); values.push(data.ticker); }
    if ("isin" in data) { fields.push("isin = ?"); values.push(data.isin); }
    if ("name" in data) { fields.push("name = ?"); values.push(data.name); }
    if ("price" in data) { fields.push("price = ?"); values.push(data.price); }
    if ("lastPriceAt" in data) { fields.push("last_price_at = ?"); values.push(data.lastPriceAt); }
    if ("metadata" in data) { fields.push("metadata_json = ?"); values.push(toJson(data.metadata)); }
    if (fields.length === 0) return;
    fields.push("updated_at = ?");
    values.push(nowIso(), id, userId);
    this.db
      .prepare(
        `UPDATE holdings SET ${fields.join(", ")}
         WHERE id = ? AND EXISTS (
           SELECT 1 FROM accounts a WHERE a.id = holdings.account_id AND a.user_id = ?
         )`,
      )
      .run(...values);
  }

  updateHoldingPrice(id, price, lastPriceAt, metadata = null, userId) {
    if (!userId) throw new Error("user_id requis pour modifier une position");
    if (metadata) {
      this.db
        .prepare(
          `UPDATE holdings SET price = ?, last_price_at = ?, metadata_json = ?, updated_at = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM accounts a WHERE a.id = holdings.account_id AND a.user_id = ?
           )`,
        )
        .run(price, lastPriceAt, toJson(metadata), nowIso(), id, userId);
    } else {
      this.db
        .prepare(
          `UPDATE holdings SET price = ?, last_price_at = ?, updated_at = ?
           WHERE id = ? AND EXISTS (
             SELECT 1 FROM accounts a WHERE a.id = holdings.account_id AND a.user_id = ?
           )`,
        )
        .run(price, lastPriceAt, nowIso(), id, userId);
    }
  }

  // ─── Connecteurs ──────────────────────────────────────────────────────────

  listConnectors(userId) {
    return this.db
      .prepare("SELECT * FROM connectors WHERE user_id = ? ORDER BY created_at DESC")
      .all(userId)
      .map(mapConnector);
  }

  getConnector(id, userId) {
    return mapConnector(
      this.db
        .prepare("SELECT * FROM connectors WHERE id = ? AND user_id = ?")
        .get(id, userId),
    );
  }

  findPendingConnectorByState(state, userId) {
    const rows = this.db
      .prepare(
        "SELECT * FROM connectors WHERE user_id = ? AND provider = 'enable-banking' AND status = 'pending' ORDER BY created_at DESC",
      )
      .all(userId);
    return (
      rows
        .map(mapConnector)
        .find((connector) => connector.metadata?.state === state) || null
    );
  }

  createConnector(userId, data) {
    const id = uuidv4();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO connectors (
          id, user_id, provider, label, status, session_id, valid_until,
          aspsp_name, aspsp_country, psu_type, last_sync_at, last_error,
          metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.provider || "enable-banking",
        data.label || "Connexion bancaire",
        data.status || "pending",
        data.sessionId || null,
        data.validUntil || null,
        data.aspspName || null,
        data.aspspCountry || null,
        data.psuType || "personal",
        data.lastSyncAt || null,
        data.lastError || null,
        toJson(data.metadata || {}),
        now,
        now,
      );
    return this.getConnector(id, userId);
  }

  updateConnector(id, userId, patch) {
    const allowed = {
      label: "label",
      status: "status",
      sessionId: "session_id",
      validUntil: "valid_until",
      aspspName: "aspsp_name",
      aspspCountry: "aspsp_country",
      psuType: "psu_type",
      lastSyncAt: "last_sync_at",
      lastError: "last_error",
      metadata: "metadata_json",
    };
    const fields = [];
    const values = [];
    for (const [key, column] of Object.entries(allowed)) {
      if (patch[key] === undefined) continue;
      fields.push(`${column} = ?`);
      values.push(key === "metadata" ? toJson(patch[key]) : patch[key] ?? null);
    }
    if (fields.length === 0) return this.getConnector(id, userId);
    fields.push("updated_at = ?");
    values.push(nowIso(), id, userId);
    this.db
      .prepare(`UPDATE connectors SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`)
      .run(...values);
    return this.getConnector(id, userId);
  }

  deleteConnector(id, userId) {
    return (
      this.db
        .prepare("DELETE FROM connectors WHERE id = ? AND user_id = ?")
        .run(id, userId).changes > 0
    );
  }

  // ─── Réglages d'intégration chiffrés ──────────────────────────────────────

  getEncryptedIntegration(provider) {
    return this.db
      .prepare("SELECT * FROM integration_settings WHERE provider = ?")
      .get(provider);
  }

  saveEncryptedIntegration(provider, encryptedJson) {
    this.db
      .prepare(
        `INSERT INTO integration_settings (provider, encrypted_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           encrypted_json = excluded.encrypted_json,
           updated_at = excluded.updated_at`,
      )
      .run(provider, encryptedJson, nowIso());
  }

  deleteIntegration(provider) {
    return (
      this.db
        .prepare("DELETE FROM integration_settings WHERE provider = ?")
        .run(provider).changes > 0
    );
  }

  // ─── Journal de sync ──────────────────────────────────────────────────────

  startSyncRun(userId, connectionId, provider) {
    const id = uuidv4();
    this.db
      .prepare(
        `INSERT INTO sync_runs (id, user_id, connection_id, provider, status, started_at)
         VALUES (?, ?, ?, ?, 'running', ?)`,
      )
      .run(id, userId, connectionId || null, provider, nowIso());
    return id;
  }

  finishSyncRun(
    id,
    {
      status,
      accountsSynced = 0,
      transactionsImported = 0,
      error = null,
      errors = null,
    },
  ) {
    // `error` reste accepté pour un message unique ; `errors` reçoit la liste
    // structurée des échecs par compte (anciennement sérialisée à la main).
    let serializedError = error == null ? null : String(error);
    if (Array.isArray(errors) && errors.length > 0) {
      serializedError = JSON.stringify(
        errors.map((entry) =>
          typeof entry === "string"
            ? entry
            : entry?.error || entry?.message || String(entry),
        ),
      );
    } else if (errors && !Array.isArray(errors) && typeof errors === "object") {
      serializedError = JSON.stringify(errors);
    }
    this.db
      .prepare(
        `UPDATE sync_runs SET status = ?, finished_at = ?, accounts_synced = ?,
         transactions_imported = ?, error = ? WHERE id = ?`,
      )
      .run(
        status,
        nowIso(),
        accountsSynced,
        transactionsImported,
        serializedError,
        id,
      );
  }

  listSyncRuns(userId, { connectionId, limit = 20 } = {}) {
    const sql = connectionId
      ? "SELECT * FROM sync_runs WHERE user_id = ? AND connection_id = ? ORDER BY started_at DESC LIMIT ?"
      : "SELECT * FROM sync_runs WHERE user_id = ? ORDER BY started_at DESC LIMIT ?";
    const params = connectionId
      ? [userId, connectionId, Math.min(limit, 100)]
      : [userId, Math.min(limit, 100)];
    return this.db.prepare(sql).all(...params);
  }

  // ─── Immobilier ───────────────────────────────────────────────────────────

  listProperties(userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT p.* FROM properties p
         LEFT JOIN accounts a ON a.id = p.account_id
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE p.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = p.account_id AND s.member_username = ?)
         ORDER BY p.created_at DESC`,
      )
      .all(userId, userId, userId)
      .map(mapProperty);
  }

  getProperty(id, userId) {
    return mapProperty(
      this.db
        .prepare(
          `SELECT DISTINCT p.* FROM properties p
           LEFT JOIN accounts a ON a.id = p.account_id
           LEFT JOIN account_ownerships o ON o.account_id = a.id
           WHERE p.id = ? AND (p.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
             OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = p.account_id AND s.member_username = ?))`,
        )
        .get(id, userId, userId, userId),
    );
  }

  /** Bien dont userId est le propriétaire direct (écriture uniquement). */
  getOwnedProperty(id, userId) {
    const row = this.db
      .prepare("SELECT * FROM properties WHERE id = ? AND user_id = ?")
      .get(id, userId);
    return mapProperty(row);
  }

  saveProperty(userId, data) {
    const now = nowIso();
    if (data.id) {
      const allowed = [
        "name",
        "address",
        "postal_code",
        "city",
        "country",
        "insee_code",
        "latitude",
        "longitude",
        "ban_id",
        "geocode_score",
        "property_type",
        "surface_m2",
        "land_m2",
        "rooms",
        "bedrooms",
        "bathrooms",
        "floor_number",
        "floors_total",
        "has_elevator",
        "has_garden",
        "has_terrace",
        "has_balcony",
        "garage_count",
        "parking_count",
        "construction_year",
        "energy_class",
        "purchase_price",
        "purchase_date",
        "agency_fees",
        "notary_fees",
        "works_cost",
        "rental_income",
        "valuation_mode",
        "current_value",
        "last_valued_at",
        "account_id",
      ];
      const fields = [];
      const values = [];
      for (const column of allowed) {
        if (data[column] === undefined) continue;
        fields.push(`${column} = ?`);
        values.push(data[column]);
      }
      if (fields.length > 0) {
        fields.push("updated_at = ?");
        values.push(now, data.id, userId);
        this.db
          .prepare(
            `UPDATE properties SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`,
          )
          .run(...values);
      }
      return this.getProperty(data.id, userId);
    }

    const id = uuidv4();
    this.db
      .prepare(
        `INSERT INTO properties (
          id, user_id, account_id, name, address, postal_code, city, country,
          insee_code, latitude, longitude, ban_id, geocode_score, property_type,
          surface_m2, land_m2, rooms, bedrooms, bathrooms, floor_number, floors_total,
          has_elevator, has_garden, has_terrace, has_balcony, garage_count,
          parking_count, construction_year, energy_class, purchase_price,
          purchase_date, agency_fees, notary_fees, works_cost, rental_income,
          valuation_mode, current_value, last_valued_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.account_id || null,
        data.name || "Bien immobilier",
        data.address || null,
        data.postal_code || null,
        data.city || null,
        data.country || "FR",
        data.insee_code || null,
        data.latitude ?? null,
        data.longitude ?? null,
        data.ban_id || null,
        data.geocode_score ?? null,
        data.property_type || "APARTMENT",
        data.surface_m2 ?? null,
        data.land_m2 ?? null,
        data.rooms ?? null,
        data.bedrooms ?? null,
        data.bathrooms ?? null,
        data.floor_number ?? null,
        data.floors_total ?? null,
        data.has_elevator ? 1 : 0,
        data.has_garden ? 1 : 0,
        data.has_terrace ? 1 : 0,
        data.has_balcony ? 1 : 0,
        data.garage_count || 0,
        data.parking_count || 0,
        data.construction_year ?? null,
        data.energy_class || null,
        data.purchase_price ?? null,
        data.purchase_date || null,
        data.agency_fees ?? null,
        data.notary_fees ?? null,
        data.works_cost ?? null,
        data.rental_income ?? 0,
        data.valuation_mode || "ESTIMATED",
        data.current_value ?? null,
        data.last_valued_at || null,
        now,
        now,
      );
    return this.getProperty(id, userId);
  }

  updatePropertyValue(id, userId, value, valuedAt) {
    this.db
      .prepare(
        `UPDATE properties SET current_value = ?, last_valued_at = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      )
      .run(round2(value), valuedAt, nowIso(), id, userId);
  }

  deleteProperty(id, userId) {
    const property = this.getOwnedProperty(id, userId);
    if (!property) return false;
    const result = this.db
      .prepare("DELETE FROM properties WHERE id = ? AND user_id = ?")
      .run(id, userId);
    if (property.accountId) {
      this.db
        .prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?")
        .run(property.accountId, userId);
    }
    return result.changes > 0;
  }

  saveValuation(userId, propertyId, data) {
    // Seul le propriétaire direct du bien peut créer ou écraser une valorisation.
    if (!this.getOwnedProperty(propertyId, userId)) return null;
    this.db
      .prepare(
        `INSERT INTO property_valuations (
          id, property_id, valued_at, estimated_value, low_value, high_value,
          price_per_sqm, provider, confidence, sample_size, source_year,
          method_detail, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(property_id, valued_at) DO UPDATE SET
          estimated_value = excluded.estimated_value,
          low_value = excluded.low_value,
          high_value = excluded.high_value,
          price_per_sqm = excluded.price_per_sqm,
          provider = excluded.provider,
          confidence = excluded.confidence,
          sample_size = excluded.sample_size,
          source_year = excluded.source_year,
          method_detail = excluded.method_detail`,
      )
      .run(
        uuidv4(),
        propertyId,
        data.valuedAt,
        round2(data.estimatedValue),
        data.lowValue == null ? null : round2(data.lowValue),
        data.highValue == null ? null : round2(data.highValue),
        data.pricePerSqm == null ? null : round2(data.pricePerSqm),
        data.provider || "MANUAL",
        data.confidence || null,
        data.sampleSize ?? null,
        data.sourceYear ?? null,
        toJson(data.detail || {}),
        nowIso(),
      );
    return this.listValuations(propertyId, userId).find(
      (valuation) => valuation.valuedAt === data.valuedAt,
    );
  }

  listValuations(propertyId, userId) {
    // Un bien partagé en lecture donne accès à tout son historique de
    // valorisations ; un bien étranger reste invisible.
    if (!this.getProperty(propertyId, userId)) return [];
    return this.db
      .prepare(
        `SELECT v.* FROM property_valuations v
         WHERE v.property_id = ?
         ORDER BY v.valued_at DESC`,
      )
      .all(propertyId)
      .map(mapValuation);
  }

  // ─── Prêts ────────────────────────────────────────────────────────────────

  listLoans(userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT l.* FROM loans l
         LEFT JOIN accounts a ON a.id = l.account_id
         LEFT JOIN account_ownerships o ON o.account_id = a.id
         WHERE l.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = l.account_id AND s.member_username = ?)
         ORDER BY l.created_at DESC`,
      )
      .all(userId, userId, userId)
      .map(mapLoan);
  }

  getLoan(id, userId) {
    return mapLoan(
      this.db
        .prepare(
          `SELECT DISTINCT l.* FROM loans l
           LEFT JOIN accounts a ON a.id = l.account_id
           LEFT JOIN account_ownerships o ON o.account_id = a.id
           WHERE l.id = ? AND (l.user_id = ? OR (o.owner_name = ? AND o.share_percent > 0)
             OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = l.account_id AND s.member_username = ?))`,
        )
        .get(id, userId, userId, userId),
    );
  }

  /** Prêt dont userId est le propriétaire direct (écriture uniquement). */
  getOwnedLoan(id, userId) {
    const row = this.db
      .prepare("SELECT * FROM loans WHERE id = ? AND user_id = ?")
      .get(id, userId);
    return mapLoan(row);
  }

  saveLoan(userId, data) {
    const now = nowIso();
    if (data.id) {
      const allowed = [
        "account_id",
        "property_id",
        "name",
        "lender",
        "principal",
        "annual_rate",
        "start_date",
        "end_date",
        "term_months",
        "monthly_payment",
        "insurance_monthly",
        "file_fees",
        "metadata_json",
      ];
      const fields = [];
      const values = [];
      for (const column of allowed) {
        if (data[column] === undefined) continue;
        fields.push(`${column} = ?`);
        values.push(data[column]);
      }
      if (fields.length > 0) {
        fields.push("updated_at = ?");
        values.push(now, data.id, userId);
        this.db
          .prepare(`UPDATE loans SET ${fields.join(", ")} WHERE id = ? AND user_id = ?`)
          .run(...values);
      }
      return this.getLoan(data.id, userId);
    }

    const id = uuidv4();
    this.db
      .prepare(
        `INSERT INTO loans (
          id, user_id, account_id, property_id, name, lender, principal,
          annual_rate, start_date, end_date, term_months, monthly_payment,
          insurance_monthly, file_fees, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        userId,
        data.account_id || null,
        data.property_id || null,
        data.name || "Prêt",
        data.lender || null,
        round2(data.principal || 0),
        Number(data.annual_rate) || 0,
        data.start_date || null,
        data.end_date || null,
        data.term_months ?? null,
        data.monthly_payment == null ? null : round2(data.monthly_payment),
        round2(data.insurance_monthly || 0),
        round2(data.file_fees || 0),
        toJson(data.metadata || {}),
        now,
        now,
      );
    return this.getLoan(id, userId);
  }

  deleteLoan(id, userId) {
    const loan = this.getOwnedLoan(id, userId);
    if (!loan) return false;
    const result = this.db
      .prepare("DELETE FROM loans WHERE id = ? AND user_id = ?")
      .run(id, userId);
    if (loan.accountId) {
      this.db
        .prepare("DELETE FROM accounts WHERE id = ? AND user_id = ?")
        .run(loan.accountId, userId);
    }
    return result.changes > 0;
  }

  // ─── Parts de propriété ───────────────────────────────────────────────────

  listOwnerships(accountId, userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT o.* FROM account_ownerships o
         JOIN accounts a ON a.id = o.account_id
         LEFT JOIN account_ownerships o2 ON o2.account_id = a.id
         WHERE o.account_id = ? AND (a.user_id = ? OR (o2.owner_name = ? AND o2.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?))
         ORDER BY o.share_percent DESC`,
      )
      .all(accountId, userId, userId, userId)
      .map(mapOwnership);
  }

  listAllOwnerships(userId) {
    return this.db
      .prepare(
        `SELECT DISTINCT o.* FROM account_ownerships o
         JOIN accounts a ON a.id = o.account_id
         LEFT JOIN account_ownerships o2 ON o2.account_id = a.id
         WHERE a.user_id = ? OR (o2.owner_name = ? AND o2.share_percent > 0)
           OR EXISTS (SELECT 1 FROM account_shares s WHERE s.account_id = a.id AND s.member_username = ?)`,
      )
      .all(userId, userId, userId)
      .map(mapOwnership);
  }

  replaceOwnerships(accountId, userId, shares) {
    const account = this.getOwnedAccount(accountId, userId);
    if (!account) return null;
    const replace = this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM account_ownerships WHERE account_id = ?")
        .run(accountId);
      const stmt = this.db.prepare(
        `INSERT INTO account_ownerships (
          id, account_id, owner_name, share_percent, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const share of shares) {
        stmt.run(
          uuidv4(),
          accountId,
          share.ownerName,
          Number(share.sharePercent),
          nowIso(),
          nowIso(),
        );
      }
    });
    replace();
    return this.listOwnerships(accountId, userId);
  }

  // ─── Prix ─────────────────────────────────────────────────────────────────

  getCachedPrice(ticker) {
    const row = this.db
      .prepare("SELECT * FROM price_cache WHERE ticker = ?")
      .get(ticker);
    if (!row) return null;
    return {
      ticker: row.ticker,
      price: Number(row.price),
      currency: row.currency,
      source: row.source,
      fetchedAt: row.fetched_at,
      metadata: parseJson(row.metadata_json, {}),
    };
  }

  saveCachedPrice(ticker, data) {
    this.db
      .prepare(
        `INSERT INTO price_cache (ticker, price, currency, source, fetched_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(ticker) DO UPDATE SET
           price = excluded.price,
           currency = excluded.currency,
           source = excluded.source,
           fetched_at = excluded.fetched_at,
           metadata_json = excluded.metadata_json`,
      )
      .run(
        ticker,
        Number(data.price),
        data.currency || "EUR",
        data.source || "yahoo",
        data.fetchedAt || nowIso(),
        toJson(data.metadata || {}),
      );
  }

  getSecurity(isin) {
    const row = this.db
      .prepare("SELECT * FROM security_master WHERE isin = ?")
      .get(isin);
    if (!row) return null;
    return {
      isin: row.isin,
      ticker: row.ticker,
      name: row.name,
      exchange: row.exchange,
      currency: row.currency,
      updatedAt: row.updated_at,
    };
  }

  saveSecurity(isin, data) {
    this.db
      .prepare(
        `INSERT INTO security_master (isin, ticker, name, exchange, currency, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(isin) DO UPDATE SET
           ticker = excluded.ticker,
           name = excluded.name,
           exchange = excluded.exchange,
           currency = excluded.currency,
           updated_at = excluded.updated_at`,
      )
      .run(
        isin,
        data.ticker || null,
        data.name || null,
        data.exchange || null,
        data.currency || null,
        nowIso(),
      );
  }

  // ─── Vue d'ensemble ───────────────────────────────────────────────────────

  /**
   * Calcule la vue d'ensemble. Les holdings sont déjà valorisés par le service
   * de marché ; on ajoute leur valeur au solde du compte d'investissement.
   * Le solde d'un compte REAL_ESTATE / LOAN est déjà la valeur (ou la dette)
   * à jour : pas de double comptage.
   *
   * Toutes les valeurs sont agrégées en EUR. `fxRates` est une map
   * { DEVISE: taux } préchargée de façon asynchrone par la route. Les taux
   * effectivement utilisés sont renvoyés dans `fx.rates` ; une devise absente
   * est convertie en 1:1 et signalée dans `fx.missing`.
   */
  getOverview(userId, { fxRates = {} } = {}) {
    const rawFxRates =
      fxRates instanceof Map ? Object.fromEntries(fxRates.entries()) : fxRates || {};
    const normalizedFxRates = { EUR: 1 };
    for (const [currency, value] of Object.entries(rawFxRates)) {
      const code = normalizeCurrencyCode(currency);
      const rate = Number(value);
      if (code && Number.isFinite(rate) && rate > 0) {
        normalizedFxRates[code] = rate;
      }
    }

    const missingFx = new Set();
    const getRate = (currency) => {
      const code = normalizeCurrencyCode(currency);
      if (code === "EUR") return 1;
      const rate = Number(normalizedFxRates[code]);
      if (Number.isFinite(rate) && rate > 0) return rate;
      missingFx.add(code);
      return 1;
    };

    const accounts = this.listAccounts(userId);
    const ownerships = this.listAllOwnerships(userId);
    const ownershipByAccount = new Map();
    for (const ownership of ownerships) {
      const list = ownershipByAccount.get(ownership.accountId) || [];
      list.push(ownership);
      ownershipByAccount.set(ownership.accountId, list);
    }

    const holdingsByAccount = new Map();
    for (const holding of this.listAllHoldings(userId)) {
      const list = holdingsByAccount.get(holding.accountId) || [];
      list.push(holding);
      holdingsByAccount.set(holding.accountId, list);
    }

    let assets = 0;
    let debts = 0;
    const byType = {};
    // Le profil demandeur figure toujours, même à 0 (compte partagé en lecture
    // seule sans quote-part), pour que sa part ne retombe pas sur le total.
    const perOwner = { [userId]: 0 };

    for (const account of accounts) {
      const accountRate = getRate(account.currency);
      const holdings = holdingsByAccount.get(account.id) || [];
      const holdingsValue = holdings.reduce(
        (sum, holding) =>
          sum +
          (holding.quantity || 0) *
            (holding.price || 0) *
            getRate(holding.currency || account.currency),
        0,
      );
      const isInvestment = ["PEA", "SECURITIES", "CRYPTO", "EMPLOYEE_SAVINGS"].includes(
        account.type,
      );
      // Pour un compte d'investissement, le cash est la poche de liquidités
      // réelle. Elle compte même quand aucune position n'est présente : le
      // solde bancaire inclut déjà les positions et ne doit pas la remplacer.
      const value =
        isInvestment && account.cashBalance != null
          ? account.cashBalance * accountRate + holdingsValue
          : account.balance * accountRate;

      if (account.type === "LOAN" || value < 0) debts += Math.abs(value);
      else assets += value;

      byType[account.type] = (byType[account.type] || 0) + value;

      // Sans quote-part, ou pour le reliquat, la valeur revient au titulaire
      // du compte (account.userId), jamais au lecteur qui consulte l'overview.
      const shares = ownershipByAccount.get(account.id) || [];
      const accountOwner = account.userId || userId;
      const distribution = distributeValue(value, shares, accountOwner);
      for (const [ownerName, ownerValue] of Object.entries(distribution)) {
        perOwner[ownerName] = (perOwner[ownerName] || 0) + ownerValue;
      }
    }

    const properties = this.listProperties(userId);
    const loans = this.listLoans(userId);

    return {
      userId,
      totals: {
        assets: round2(assets),
        debts: round2(debts),
        netWorth: round2(assets - debts),
      },
      byType: Object.fromEntries(
        Object.entries(byType).map(([type, val]) => [type, round2(val)]),
      ),
      perOwner: Object.fromEntries(
        Object.entries(perOwner).map(([name, value]) => [name, round2(value)]),
      ),
      fx: {
        base: "EUR",
        rates: normalizedFxRates,
        missing: [...missingFx].sort(),
      },
      accounts: accounts.map((account) => ({
        ...account,
        holdings: holdingsByAccount.get(account.id) || [],
        ownerships: ownershipByAccount.get(account.id) || [],
      })),
      properties,
      loans,
      counts: {
        accounts: accounts.length,
        properties: properties.length,
        loans: loans.length,
        holdings: accounts.reduce(
          (sum, account) => sum + (holdingsByAccount.get(account.id)?.length || 0),
          0,
        ),
      },
    };
  }
}

export default MageRepository;
