// 007 — Foyers Budget & Stratégie : foyer unique par compte, membres et
// invitations entre comptes réels. Les données du foyer sont stockées dans un
// espace dédié (préfixe hh_) pour préserver les données solo de chacun.
module.exports = {
  version: 7,
  name: "budget_households",
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_households (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        mode       TEXT NOT NULL DEFAULT 'couple',
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS budget_household_members (
        household_id TEXT NOT NULL,
        username     TEXT NOT NULL UNIQUE,
        role         TEXT NOT NULL DEFAULT 'member',
        slot_id      TEXT NOT NULL,
        joined_at    TEXT NOT NULL,
        PRIMARY KEY (household_id, username),
        UNIQUE (household_id, slot_id),
        FOREIGN KEY (household_id) REFERENCES budget_households(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_budget_household_members_household
        ON budget_household_members (household_id);

      CREATE TABLE IF NOT EXISTS budget_household_invitations (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL,
        username     TEXT NOT NULL,
        invited_by   TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'pending',
        created_at   TEXT NOT NULL,
        responded_at TEXT,
        FOREIGN KEY (household_id) REFERENCES budget_households(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_budget_household_invitations_user
        ON budget_household_invitations (username, status);
      CREATE INDEX IF NOT EXISTS idx_budget_household_invitations_household
        ON budget_household_invitations (household_id, status);
    `);
  },
};
