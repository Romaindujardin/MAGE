// 003 — Index de sécurité : purge des sessions expirées, recherche des jetons
// Remember Me par famille, codes OAuth2 arrivant à expiration, identités OIDC
// par profil et parts de propriété par propriétaire.

module.exports = {
  version: 3,
  name: "auth_and_ownership_lookup_indexes",
  up(db) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires
        ON auth_sessions (expires_at);
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_expires
        ON auth_sessions (username, expires_at);
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_remember_family
        ON auth_sessions (remember_family_id);

      CREATE INDEX IF NOT EXISTS idx_remember_family_active
        ON remember_tokens (family_id, revoked_at, used_at);
      CREATE INDEX IF NOT EXISTS idx_remember_tokens_expires
        ON remember_tokens (expires_at);

      CREATE INDEX IF NOT EXISTS idx_api_tokens_prefix
        ON api_tokens (token_prefix);
      CREATE INDEX IF NOT EXISTS idx_api_tokens_expires
        ON api_tokens (expires_at);

      CREATE INDEX IF NOT EXISTS idx_oauth_codes_client_expires
        ON oauth_authorization_codes (client_id, expires_at);
      CREATE INDEX IF NOT EXISTS idx_oauth_tokens_client
        ON oauth_access_tokens (client_id, expires_at);

      CREATE INDEX IF NOT EXISTS idx_oidc_identities_user
        ON oidc_identities (username);

      CREATE INDEX IF NOT EXISTS idx_ownership_owner
        ON account_ownerships (owner_name);
      CREATE INDEX IF NOT EXISTS idx_audit_created_at
        ON audit_log (created_at DESC);
    `);
  },
};
