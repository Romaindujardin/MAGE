// 009 — Sauvegardes internes du budget : instantanés JSON des dépenses,
// revenus, configurations mensuelles et stratégies d'épargne d'un espace
// Budget (compte solo ou foyer hh_<id>). Les sauvegardes restent dans la base
// SQLite et peuvent être restaurées depuis l'application.
module.exports = {
  version: 9,
  name: "budget_backups",
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_backups (
        id           TEXT PRIMARY KEY,
        scope_id     TEXT NOT NULL,
        household_id TEXT,
        label        TEXT,
        reason       TEXT NOT NULL DEFAULT 'manual',
        created_by   TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        summary_json TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_budget_backups_scope
        ON budget_backups (scope_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_budget_backups_household
        ON budget_backups (household_id, created_at DESC);
    `);
  },
};
