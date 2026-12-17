// 004 — Comptes, rôles et jetons d'action.
//
// Ajoute le nom affiché, le rôle (admin/membre), le statut (actif, désactivé,
// invité) et l'auteur de création aux identifiants existants. Les installations
// déjà en service gardent leur accès : le plus ancien compte devient admin.
// Crée aussi la table des jetons d'activation et de réinitialisation (hachés,
// à usage unique).

module.exports = {
  version: 4,
  name: "accounts_roles_setup",
  up(db) {
    const existing = new Set(
      db.prepare("PRAGMA table_info(user_credentials)").all().map((col) => col.name),
    );
    const addColumn = (name, definition) => {
      if (existing.has(name)) return;
      db.exec(`ALTER TABLE user_credentials ADD COLUMN ${definition}`);
      existing.add(name);
    };

    addColumn("display_name", "display_name TEXT");
    addColumn("role", "role TEXT NOT NULL DEFAULT 'member'");
    addColumn("status", "status TEXT NOT NULL DEFAULT 'active'");
    addColumn("created_by", "created_by TEXT");
    addColumn("activated_at", "activated_at TEXT");
    addColumn("disabled_at", "disabled_at TEXT");

    db.prepare(
      "UPDATE user_credentials SET display_name = username WHERE display_name IS NULL OR TRIM(display_name) = ''",
    ).run();

    const admin = db
      .prepare("SELECT username FROM user_credentials WHERE role = 'admin' LIMIT 1")
      .get();
    if (!admin) {
      const oldest = db
        .prepare(
          `SELECT username FROM user_credentials
            ORDER BY created_at ASC, rowid ASC LIMIT 1`,
        )
        .get();
      if (oldest?.username) {
        db.prepare("UPDATE user_credentials SET role = 'admin' WHERE username = ?").run(
          oldest.username,
        );
      }
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS account_tokens (
        id         TEXT PRIMARY KEY,
        username   TEXT NOT NULL,
        purpose    TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used_at    TEXT,
        created_at TEXT NOT NULL,
        created_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_account_tokens_user
        ON account_tokens (username, purpose, used_at);
      CREATE INDEX IF NOT EXISTS idx_account_tokens_expires
        ON account_tokens (expires_at);
      CREATE INDEX IF NOT EXISTS idx_user_credentials_role_status
        ON user_credentials (role, status);
    `);
  },
};
