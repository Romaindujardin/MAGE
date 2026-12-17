// 002 — Index de lecture par profil pour les écrans de synthèse, le budget et
// les historiques. Sans ces index, les requêtes par user_id balaient les
// tables patrimoine à chaque ouverture de page.

module.exports = {
  version: 2,
  name: "profile_query_indexes",
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_transactions_user_date
        ON transactions (user_id, date DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_user_category
        ON transactions (user_id, category);
      CREATE INDEX IF NOT EXISTS idx_transactions_user_account
        ON transactions (user_id, account_id);

      CREATE INDEX IF NOT EXISTS idx_holdings_user
        ON holdings (user_id);
      CREATE INDEX IF NOT EXISTS idx_holdings_user_account
        ON holdings (user_id, account_id);

      CREATE INDEX IF NOT EXISTS idx_snapshots_user_date
        ON balance_snapshots (user_id, date DESC);
      CREATE INDEX IF NOT EXISTS idx_snapshots_account_date_desc
        ON balance_snapshots (account_id, date DESC);

      CREATE INDEX IF NOT EXISTS idx_sync_runs_user_started
        ON sync_runs (user_id, started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_sync_runs_status
        ON sync_runs (status, started_at DESC);

      CREATE INDEX IF NOT EXISTS idx_connectors_user_status
        ON connectors (user_id, status);

      CREATE INDEX IF NOT EXISTS idx_properties_user_account
        ON properties (user_id, account_id);
      CREATE INDEX IF NOT EXISTS idx_loans_user_account
        ON loans (user_id, account_id);
    `);
  },
};
