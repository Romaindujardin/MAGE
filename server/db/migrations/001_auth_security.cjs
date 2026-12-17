// 001 — Tables de sécurité : sessions serveur, Remember Me rotatif, TOTP,
// codes de secours, audit chaîné, jetons d'API, OAuth2 et identités OIDC.
// Le SQL reprend le schéma additif de authSchema.js pour rester exécutable de
// façon synchrone par le migrateur ; toutes les créations sont idempotentes.

module.exports = {
  version: 1,
  name: "auth_security_tables",
  up(db) {
    db.exec(`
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

      CREATE TABLE IF NOT EXISTS user_totp (
        username           TEXT PRIMARY KEY,
        secret_encrypted   TEXT NOT NULL,
        enabled            INTEGER NOT NULL DEFAULT 0,
        last_used_counter  INTEGER,
        created_at         TEXT NOT NULL,
        confirmed_at       TEXT,
        updated_at         TEXT NOT NULL
      );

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
  },
};
