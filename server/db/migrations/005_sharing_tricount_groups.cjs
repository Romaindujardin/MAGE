// 005 — Partage explicite entre membres et Tricount multi-membres.
//
// - account_shares : partage en lecture d'un compte avec des membres choisis.
//   Le propriétaire du compte reste seul à pouvoir écrire.
// - tricount_groups / members / invitations / expenses / settlements : groupes
//   de budget à 1, 2, 3… membres avec soldes généralisés.
// - tricount_legacy_migrations : consentement des deux profils avant de
//   convertir les anciennes données de couple en groupe partagé.

module.exports = {
  version: 5,
  name: "sharing_and_tricount_groups",
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS account_shares (
        account_id      TEXT NOT NULL,
        member_username TEXT NOT NULL,
        permission      TEXT NOT NULL DEFAULT 'read' CHECK (permission IN ('read')),
        created_at      TEXT NOT NULL,
        created_by      TEXT NOT NULL,
        PRIMARY KEY (account_id, member_username)
      );
      CREATE INDEX IF NOT EXISTS idx_account_shares_member
        ON account_shares (member_username);

      CREATE TABLE IF NOT EXISTS tricount_groups (
        id         TEXT PRIMARY KEY,
        name       TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_groups_creator
        ON tricount_groups (created_by);

      CREATE TABLE IF NOT EXISTS tricount_group_members (
        group_id   TEXT NOT NULL,
        username   TEXT NOT NULL,
        role       TEXT NOT NULL DEFAULT 'member',
        status     TEXT NOT NULL DEFAULT 'active',
        invited_by TEXT,
        created_at TEXT NOT NULL,
        joined_at  TEXT,
        PRIMARY KEY (group_id, username),
        FOREIGN KEY (group_id) REFERENCES tricount_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_members_user
        ON tricount_group_members (username, status);

      CREATE TABLE IF NOT EXISTS tricount_group_invitations (
        id           TEXT PRIMARY KEY,
        group_id     TEXT NOT NULL,
        username     TEXT NOT NULL,
        invited_by   TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'pending',
        created_at   TEXT NOT NULL,
        responded_at TEXT,
        FOREIGN KEY (group_id) REFERENCES tricount_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_invitations_user
        ON tricount_group_invitations (username, status);

      CREATE TABLE IF NOT EXISTS tricount_group_expenses (
        id             TEXT PRIMARY KEY,
        group_id       TEXT NOT NULL,
        month          TEXT NOT NULL,
        date           TEXT NOT NULL,
        label          TEXT NOT NULL,
        amount_cents   INTEGER NOT NULL,
        payer_username TEXT NOT NULL,
        split_mode     TEXT NOT NULL DEFAULT 'equal',
        shares_json    TEXT NOT NULL DEFAULT '[]',
        pocket_id      TEXT NOT NULL DEFAULT 'unallocated',
        pocket_name    TEXT,
        nature         TEXT NOT NULL DEFAULT 'expense',
        source         TEXT NOT NULL DEFAULT 'manual',
        notes          TEXT,
        created_by     TEXT NOT NULL,
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        FOREIGN KEY (group_id) REFERENCES tricount_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_expenses_group_month
        ON tricount_group_expenses (group_id, month);

      CREATE TABLE IF NOT EXISTS tricount_group_incomes (
        id                 TEXT PRIMARY KEY,
        group_id           TEXT NOT NULL,
        month              TEXT NOT NULL,
        date               TEXT NOT NULL,
        label              TEXT NOT NULL,
        amount_cents       INTEGER NOT NULL,
        beneficiary_username TEXT NOT NULL,
        source             TEXT NOT NULL DEFAULT 'manual',
        created_by         TEXT NOT NULL,
        created_at         TEXT NOT NULL,
        FOREIGN KEY (group_id) REFERENCES tricount_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_incomes_group_month
        ON tricount_group_incomes (group_id, month);

      CREATE TABLE IF NOT EXISTS tricount_legacy_migrations (
        id           TEXT PRIMARY KEY,
        requester    TEXT NOT NULL,
        partner      TEXT NOT NULL,
        group_name   TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'pending',
        created_at   TEXT NOT NULL,
        responded_at TEXT,
        group_id     TEXT,
        UNIQUE (requester, partner)
      );
      CREATE INDEX IF NOT EXISTS idx_tricount_legacy_partner
        ON tricount_legacy_migrations (partner, status);
    `);
  },
};
