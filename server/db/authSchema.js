// Schéma additif de sécurité : sessions serveur, « Remember Me » rotatif,
// second facteur TOTP, codes de secours, journal d'audit et jetons d'API.
// Toutes les tables sont créées avec IF NOT EXISTS pour rester compatibles
// avec les bases existantes.

export function initializeAuthSchema(db) {
  db.exec(`
    -- Sessions serveur révocables. Le cookie ne porte qu'un identifiant de
    -- session signé ; la ligne en base décide si la session est encore active.
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id                 TEXT PRIMARY KEY,
      username           TEXT NOT NULL,
      session_version    INTEGER NOT NULL,
      remember_family_id TEXT,
      created_at         TEXT NOT NULL,
      last_seen_at       TEXT NOT NULL,
      expires_at         TEXT NOT NULL,
      revoked_at         TEXT,
      ip                 TEXT,
      user_agent         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_user
      ON auth_sessions (username, revoked_at);

    -- Jetons « Remember Me » : un seul jeton actif par famille. Un jeton déjà
    -- utilisé qui revient est traité comme un vol et révoque toute la famille.
    CREATE TABLE IF NOT EXISTS remember_tokens (
      id              TEXT PRIMARY KEY,
      family_id       TEXT NOT NULL,
      username        TEXT NOT NULL,
      session_version INTEGER NOT NULL,
      secret_hash     TEXT NOT NULL,
      created_at      TEXT NOT NULL,
      expires_at      TEXT NOT NULL,
      used_at         TEXT,
      revoked_at      TEXT,
      replaced_by     TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_remember_family
      ON remember_tokens (family_id);
    CREATE INDEX IF NOT EXISTS idx_remember_user
      ON remember_tokens (username, revoked_at);

    -- Secret TOTP chiffré au repos (AES-256-GCM via le coffre local).
    CREATE TABLE IF NOT EXISTS user_totp (
      username           TEXT PRIMARY KEY,
      secret_encrypted   TEXT NOT NULL,
      enabled            INTEGER NOT NULL DEFAULT 0,
      last_used_counter  INTEGER,
      created_at         TEXT NOT NULL,
      confirmed_at       TEXT,
      updated_at         TEXT NOT NULL
    );

    -- Codes de secours à usage unique (hachés, jamais renvoyés ensuite).
    CREATE TABLE IF NOT EXISTS user_recovery_codes (
      id         TEXT PRIMARY KEY,
      username   TEXT NOT NULL,
      code_hash  TEXT NOT NULL,
      salt       TEXT NOT NULL,
      used_at    TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_recovery_user
      ON user_recovery_codes (username, used_at);

    -- Journal d'audit chaîné par hash pour les événements sensibles.
    CREATE TABLE IF NOT EXISTS audit_log (
      id            TEXT PRIMARY KEY,
      username      TEXT,
      action        TEXT NOT NULL,
      status        TEXT NOT NULL DEFAULT 'success',
      ip            TEXT,
      user_agent    TEXT,
      metadata_json TEXT,
      previous_hash TEXT,
      entry_hash    TEXT NOT NULL,
      created_at    TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_user
      ON audit_log (username, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_action
      ON audit_log (action, created_at DESC);

    -- Jetons d'API personnels avec portées, pour MCP et automatisations.
    CREATE TABLE IF NOT EXISTS api_tokens (
      id           TEXT PRIMARY KEY,
      username     TEXT NOT NULL,
      name         TEXT NOT NULL,
      token_prefix TEXT NOT NULL,
      token_hash   TEXT NOT NULL UNIQUE,
      scopes       TEXT NOT NULL,
      created_at   TEXT NOT NULL,
      last_used_at TEXT,
      expires_at   TEXT,
      revoked_at   TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_api_tokens_user
      ON api_tokens (username, revoked_at);

    -- Clients OAuth2, codes d'autorisation et jetons d'accès (MCP/OAuth2).
    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id      TEXT PRIMARY KEY,
      name           TEXT NOT NULL,
      secret_hash    TEXT,
      redirect_uris  TEXT NOT NULL,
      scopes         TEXT NOT NULL,
      created_at     TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_authorization_codes (
      code_hash             TEXT PRIMARY KEY,
      client_id             TEXT NOT NULL,
      username              TEXT NOT NULL,
      redirect_uri          TEXT NOT NULL,
      scopes                TEXT NOT NULL,
      code_challenge        TEXT,
      code_challenge_method TEXT,
      expires_at            TEXT NOT NULL,
      used_at               TEXT,
      created_at            TEXT NOT NULL,
      FOREIGN KEY (client_id) REFERENCES oauth_clients (client_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS oauth_access_tokens (
      token_hash TEXT PRIMARY KEY,
      client_id  TEXT NOT NULL,
      username   TEXT NOT NULL,
      scopes     TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY (client_id) REFERENCES oauth_clients (client_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user
      ON oauth_access_tokens (username, revoked_at);

    -- Liaison des identités SSO OIDC aux profils locaux.
    CREATE TABLE IF NOT EXISTS oidc_identities (
      issuer        TEXT NOT NULL,
      subject       TEXT NOT NULL,
      username      TEXT NOT NULL,
      email         TEXT,
      created_at    TEXT NOT NULL,
      last_login_at TEXT,
      PRIMARY KEY (issuer, subject)
    );
  `);
}

export default initializeAuthSchema;
