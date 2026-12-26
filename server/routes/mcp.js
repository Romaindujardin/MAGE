// Routeur des fonctionnalités d'intégration : jetons d'API avec portées,
// serveur OAuth2 minimal pour MCP, endpoint MCP Streamable HTTP (lecture et
// écriture selon les portées du jeton) et SSO OIDC. Monté à la racine de
// l'application.

import express from "express";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import {
  createApiToken,
  listApiTokens,
  revokeApiToken,
  verifyBearerToken,
  SUPPORTED_SCOPES,
} from "../services/apiTokenService.js";
import {
  OAuthError,
  registerOAuthClient,
  validateAuthorizeRequest,
  createAuthorizationCode,
  exchangeAuthorizationCode,
  revokeOAuthAccessToken,
} from "../services/oauth2Service.js";
import {
  resolveOidcConfig,
  createOidcService,
  OidcError,
} from "../services/oidcService.js";
import { establishSession } from "../services/sessionService.js";
import { isActiveAccount } from "../services/accountService.js";
import { hasEnabledTotp } from "../services/twoFactorService.js";
import { getCookieValue } from "../lib/session.js";
import { setConsentContentSecurityPolicy } from "../lib/securityHeaders.js";
import { buildMcpTools, McpToolError } from "../services/mcpTools.js";

const OIDC_STATE_COOKIE = "mage_oidc_state";
const OIDC_LINK_COOKIE = "mage_oidc_link";
const OIDC_STATE_COOKIE_MAX_AGE = 10 * 60 * 1000;
const oidcStateCookieOptions = (req) => ({
  httpOnly: true,
  sameSite: "lax",
  secure: Boolean(req.secure) || process.env.NODE_ENV === "production",
  path: "/api/oidc",
});

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const jsonRpcError = (res, id, code, message) =>
  res.json({
    jsonrpc: "2.0",
    id: id === undefined ? null : id,
    error: { code, message },
  });

const mcpUnauthorized = (res, baseUrl) => {
  res.set(
    "WWW-Authenticate",
    `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
  );
  return res.status(401).json({
    error: "Jeton Bearer requis",
    code: "MCP_UNAUTHORIZED",
  });
};

export function createMcpRouter({
  db,
  env = process.env,
  appUrl = null,
  fetchImpl = null,
  enableBankingBaseUrl = null,
  onBudgetRestored = null,
} = {}) {
  if (!db) throw new Error("Base de données requise pour le routeur MCP");
  const router = express.Router();
  router.use(express.json({ limit: "64kb" }));
  router.use(express.urlencoded({ extended: false, limit: "64kb" }));

  const baseUrlFor = (req) => {
    const configured = String(
      appUrl || env.APP_URL || "",
    ).trim().replace(/\/+$/, "");
    if (configured) return configured;
    const host = req.get("host") || "localhost";
    return `${req.protocol || "http"}://${host}`;
  };

  const resolveSessionUser = (req, res) => {
    if (!req.sessionUser) {
      res.status(401).json({
        error: "Authentification requise",
        code: "AUTH_REQUIRED",
      });
      return null;
    }
    return req.sessionUser;
  };

  const tokenCreateLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 20,
    keyPrefix: "api-tokens-create",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.sessionUser || ""}`,
  });
  const tokensLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "api-tokens",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.sessionUser || ""}`,
  });
  const oauthLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "oauth2",
  });
  const oauthRegisterLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    max: 30,
    keyPrefix: "oauth2-register",
  });
  const oidcLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    keyPrefix: "oidc",
  });
  const mcpIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 300,
    keyPrefix: "mcp-ip",
  });
  const mcpTokenLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "mcp-token",
    keyGenerator: (req) =>
      req.mcpAuth?.tokenHash ||
      req.ip ||
      req.socket?.remoteAddress ||
      "unknown",
  });

  // ─── Jetons d'API personnels ───────────────────────────────────────────────

  router.get("/api/tokens", tokensLimiter, (req, res) => {
    const username = resolveSessionUser(req, res);
    if (!username) return undefined;
    return res.json({
      tokens: listApiTokens(db, username),
      scopes: SUPPORTED_SCOPES,
    });
  });

  router.post("/api/tokens", tokenCreateLimiter, (req, res) => {
    const username = resolveSessionUser(req, res);
    if (!username) return undefined;
    try {
      const result = createApiToken(db, username, req.body || {});
      logAudit(db, {
        req,
        username,
        action: "auth.api_token_created",
        status: "success",
        metadata: {
          tokenId: result.apiToken.id,
          scopes: result.apiToken.scopes,
          name: result.apiToken.name,
        },
      });
      return res.status(201).json(result);
    } catch (error) {
      return res.status(error.status || 400).json({
        error: error.message,
        code: error.code || "INVALID_TOKEN_REQUEST",
      });
    }
  });

  router.delete("/api/tokens/:id", tokensLimiter, (req, res) => {
    const username = resolveSessionUser(req, res);
    if (!username) return undefined;
    const tokenId = String(req.params.id || "");
    const changes = revokeApiToken(db, username, tokenId);
    if (changes === 0) {
      return res.status(404).json({
        error: "Jeton introuvable",
        code: "TOKEN_NOT_FOUND",
      });
    }
    logAudit(db, {
      req,
      username,
      action: "auth.api_token_revoked",
      status: "success",
      metadata: { tokenId },
    });
    return res.json({ success: true });
  });

  // ─── Métadonnées OAuth2 / MCP ──────────────────────────────────────────────

  const authorizationServerMetadata = (req) => {
    const base = baseUrlFor(req);
    return {
      issuer: base,
      authorization_endpoint: `${base}/api/oauth2/authorize`,
      token_endpoint: `${base}/api/oauth2/token`,
      registration_endpoint: `${base}/api/oauth2/register`,
      revocation_endpoint: `${base}/api/oauth2/revoke`,
      scopes_supported: SUPPORTED_SCOPES,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    };
  };
  const protectedResourceMetadata = (req) => {
    const base = baseUrlFor(req);
    return {
      resource: `${base}/api/mcp`,
      authorization_servers: [base],
      scopes_supported: SUPPORTED_SCOPES,
      bearer_methods_supported: ["header"],
    };
  };

  router.get("/.well-known/oauth-authorization-server", (req, res) => {
    res.json(authorizationServerMetadata(req));
  });
  router.get("/.well-known/oauth-protected-resource", (req, res) => {
    res.json(protectedResourceMetadata(req));
  });
  router.get("/.well-known/oauth-protected-resource/api/mcp", (req, res) => {
    res.json(protectedResourceMetadata(req));
  });

  // ─── Enregistrement dynamique d'un client OAuth2 public ───────────────────

  router.post("/api/oauth2/register", oauthRegisterLimiter, (req, res) => {
    try {
      const registration = registerOAuthClient(db, {
        clientName: req.body?.client_name,
        redirectUris: req.body?.redirect_uris,
        scopes: req.body?.scope ?? null,
      });
      res.status(201).json(registration);
    } catch (error) {
      const status = error instanceof OAuthError ? error.status : 400;
      res.status(status).json({
        error:
          error instanceof OAuthError ? error.code : "invalid_client_metadata",
        error_description: error.message,
      });
    }
  });

  // ─── Autorisation OAuth2 (session cookie requise) ──────────────────────────

  const authorizeHandler = (req, res) => {
    const username = resolveSessionUser(req, res);
    if (!username) return undefined;
    const params = {
      ...(req.query || {}),
      ...(req.method === "POST" ? req.body || {} : {}),
    };
    const getParam = (key) => {
      const value = params[key];
      return Array.isArray(value) ? value[0] : value;
    };
    let validated;
    try {
      validated = validateAuthorizeRequest(db, {
        clientId: getParam("client_id"),
        redirectUri: getParam("redirect_uri"),
        responseType: getParam("response_type"),
        codeChallenge: getParam("code_challenge"),
        codeChallengeMethod: getParam("code_challenge_method"),
        scope: getParam("scope") ?? null,
      });
    } catch (error) {
      return res.status(error.status || 400).json({
        error: error instanceof OAuthError ? error.code : "invalid_request",
        error_description: error.message,
      });
    }
    const state = getParam("state");
    if (req.method === "GET") {
      if (String(req.headers.accept || "").includes("text/html")) {
        const hidden = {
          client_id: validated.client.clientId,
          redirect_uri: validated.redirectUri,
          response_type: "code",
          code_challenge: String(getParam("code_challenge") || ""),
          code_challenge_method: "S256",
          scope: validated.scopes.join(" "),
          state: state != null ? String(state) : "",
        };
        const fields = Object.entries(hidden)
          .map(
            ([name, value]) =>
              `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
          )
          .join("");
        // form-action doit inclure l'origine du client OAuth2 : sinon le
        // navigateur bloque la redirection qui suit l'envoi du formulaire.
        setConsentContentSecurityPolicy(res, validated.redirectUri);
        return res.type("html").send(`<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autoriser ${escapeHtml(validated.client.name)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;color:#111">
<h1>Autoriser ${escapeHtml(validated.client.name)}</h1>
<p>Le client demande un accès à votre compte MAGE (${escapeHtml(username)}), selon les portées ci-dessous.</p>
<p><strong>Portées :</strong> ${escapeHtml(validated.scopes.join(", "))}</p>
<form method="post" action="/api/oauth2/authorize">${fields}
<p><button type="submit" name="decision" value="approve" style="padding:.6rem 1rem">Autoriser</button>
<button type="submit" name="decision" value="deny" style="padding:.6rem 1rem;margin-left:.5rem">Refuser</button></p>
</form></body></html>`);
      }
      return res.json({
        consentRequired: true,
        client: {
          clientId: validated.client.clientId,
          name: validated.client.name,
        },
        redirectUri: validated.redirectUri,
        scopes: validated.scopes,
        state: state != null ? String(state) : null,
      });
    }
    const decision = String(getParam("decision") || "").toLowerCase();
    const redirect = new URL(validated.redirectUri);
    if (state != null) redirect.searchParams.set("state", String(state));
    if (decision === "approve" || decision === "allow") {
      const code = createAuthorizationCode(db, {
        clientId: validated.client.clientId,
        username,
        redirectUri: validated.redirectUri,
        scopes: validated.scopes,
        codeChallenge: String(getParam("code_challenge") || ""),
      });
      redirect.searchParams.set("code", code);
      logAudit(db, {
        req,
        username,
        action: "oauth.authorize",
        status: "success",
        metadata: {
          clientId: validated.client.clientId,
          scopes: validated.scopes,
        },
      });
      setConsentContentSecurityPolicy(res, validated.redirectUri);
      return res.redirect(302, redirect.toString());
    }
    if (decision === "deny" || decision === "reject") {
      redirect.searchParams.set("error", "access_denied");
      logAudit(db, {
        req,
        username,
        action: "oauth.authorize",
        status: "denied",
        metadata: { clientId: validated.client.clientId },
      });
      setConsentContentSecurityPolicy(res, validated.redirectUri);
      return res.redirect(302, redirect.toString());
    }
    return res.status(400).json({
      error: "invalid_request",
      error_description: "decision requise (approve ou deny)",
    });
  };

  router.get("/api/oauth2/authorize", oauthLimiter, authorizeHandler);
  router.post("/api/oauth2/authorize", oauthLimiter, authorizeHandler);

  router.post("/api/oauth2/token", oauthLimiter, (req, res) => {
    if (String(req.body?.grant_type || "") !== "authorization_code") {
      return res.status(400).json({
        error: "unsupported_grant_type",
        error_description: "grant_type authorization_code requis",
      });
    }
    try {
      const result = exchangeAuthorizationCode(db, {
        code: req.body?.code,
        clientId: req.body?.client_id,
        redirectUri: req.body?.redirect_uri,
        codeVerifier: req.body?.code_verifier,
      });
      logAudit(db, {
        req,
        username: result.username,
        action: "oauth.token_issued",
        status: "success",
        metadata: {
          clientId: result.clientId,
          scopes: result.scopes,
        },
      });
      return res.json(result.tokenResponse);
    } catch (error) {
      return res.status(error.status || 400).json({
        error: error instanceof OAuthError ? error.code : "invalid_grant",
        error_description: error.message,
      });
    }
  });

  router.post("/api/oauth2/revoke", oauthLimiter, (req, res) => {
    const result = revokeOAuthAccessToken(db, {
      token: req.body?.token,
      clientId: req.body?.client_id || null,
    });
    if (result.revoked && result.username) {
      logAudit(db, {
        req,
        username: result.username,
        action: "oauth.token_revoked",
        status: "success",
      });
    }
    // RFC 7009 : succès même si le jeton est inconnu ou déjà révoqué.
    return res.json({ success: true });
  });

  // ─── MCP Streamable HTTP (lecture et écriture selon les portées) ──────────

  const tools = buildMcpTools({
    db,
    enableBankingBaseUrl:
      enableBankingBaseUrl ||
      env.ENABLE_BANKING_BASE_URL ||
      env.ENABLEBANKING_BASE_URL ||
      null,
    onBudgetRestored,
  });
  const authorizeMcp = (req, res, next) => {
    const header = String(req.headers.authorization || "");
    const match = /^Bearer\s+(.+)$/i.exec(header);
    if (!match) return mcpUnauthorized(res, baseUrlFor(req));
    const auth = verifyBearerToken(db, match[1]);
    if (!auth) return mcpUnauthorized(res, baseUrlFor(req));
    req.mcpAuth = auth;
    return next();
  };

  router.get("/api/mcp", (req, res) => {
    res.set("Allow", "POST");
    res.status(405).json({ error: "Method not allowed", code: "METHOD_NOT_ALLOWED" });
  });

  router.post("/api/mcp", mcpIpLimiter, authorizeMcp, mcpTokenLimiter, async (req, res) => {
    const auth = req.mcpAuth;
    const username = auth.username;
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonRpcError(res, null, -32600, "Requête JSON-RPC invalide");
    }
    if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
      return jsonRpcError(res, body.id, -32600, "Requête JSON-RPC invalide");
    }
    const hasId = Object.prototype.hasOwnProperty.call(body, "id");
    const id = hasId ? body.id : undefined;
    if (!hasId) {
      // Notification (ex. notifications/initialized) : aucune réponse JSON-RPC.
      return res.status(202).end();
    }
    const params = body.params && typeof body.params === "object" ? body.params : {};
    if (body.method === "initialize") {
      const requested =
        typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion =
        requested === "2024-11-05" ? requested : "2024-11-05";
      return res.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "mage", version: "1.0.0" },
        },
      });
    }
    if (body.method === "ping") {
      return res.json({ jsonrpc: "2.0", id, result: {} });
    }
    if (body.method === "tools/list") {
      const visible = tools
        .filter((tool) => auth.scopes.includes(tool.scope))
        .map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        }));
      return res.json({ jsonrpc: "2.0", id, result: { tools: visible } });
    }
    if (body.method === "tools/call") {
      if (params === null || typeof params !== "object" || typeof params.name !== "string") {
        return jsonRpcError(res, id, -32602, "Paramètres tools/call invalides");
      }
      const tool = tools.find((entry) => entry.name === params.name);
      if (!tool) {
        return jsonRpcError(res, id, -32602, `Outil inconnu : ${params.name}`);
      }
      if (!auth.scopes.includes(tool.scope)) {
        return jsonRpcError(
          res,
          id,
          -32001,
          `Portée insuffisante : ${tool.scope}`,
        );
      }
      const args =
        params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? params.arguments
          : {};
      try {
        const result = await tool.handler({ db, username, args, repository: null, req });
        return res.json({
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            isError: false,
          },
        });
      } catch (error) {
        if (error instanceof McpToolError) {
          return jsonRpcError(res, id, error.code, error.message);
        }
        console.error("[mcp] erreur outil:", error.message);
        return jsonRpcError(res, id, -32603, "Erreur interne de l'outil");
      }
    }
    return jsonRpcError(res, id, -32601, `Méthode inconnue : ${body.method}`);
  });

  // ─── SSO OIDC ──────────────────────────────────────────────────────────────

  const getOidcConfig = () => resolveOidcConfig(env, { appUrl: appUrl || null });
  const oidcService = createOidcService({
    getConfig: getOidcConfig,
    ...(fetchImpl ? { fetchImpl } : {}),
  });

  router.get("/api/oidc/status", (req, res) => {
    const config = getOidcConfig();
    res.json({ enabled: config.enabled });
  });

  const sendOidcError = (req, res, config, error) => {
    const code =
      error instanceof OidcError ? error.code : "oidc_error";
    const status =
      error instanceof OidcError ? error.status : 500;
    if (String(req.headers.accept || "").includes("application/json")) {
      return res.status(status).json({
        error: code,
        error_description: error.message,
      });
    }
    const target = new URL(config.appUrl || "http://localhost");
    target.searchParams.set("oidc_error", code);
    return res.redirect(302, target.toString());
  };

  router.get("/api/oidc/login", oidcLimiter, async (req, res) => {
    const config = getOidcConfig();
    try {
      const { url, stateBinding } = await oidcService.createLoginRedirect(config);
      res.cookie(OIDC_STATE_COOKIE, stateBinding, {
        ...oidcStateCookieOptions(req),
        maxAge: OIDC_STATE_COOKIE_MAX_AGE,
      });
      res.redirect(302, url);
    } catch (error) {
      sendOidcError(req, res, config, error);
    }
  });

  // Liaison explicite : l'utilisateur déjà connecté par mot de passe prouve
  // la possession de l'identité OIDC, puis celle-ci est liée à son profil.
  // Une connexion OIDC ne crée plus aucune liaison automatiquement.
  router.get("/api/oidc/link", oidcLimiter, async (req, res) => {
    const config = getOidcConfig();
    if (!req.sessionUser) {
      return res.status(401).json({
        error: "Authentification requise",
        code: "AUTH_REQUIRED",
      });
    }
    try {
      const { url, stateBinding } = await oidcService.createLoginRedirect(config);
      res.cookie(OIDC_STATE_COOKIE, stateBinding, {
        ...oidcStateCookieOptions(req),
        maxAge: OIDC_STATE_COOKIE_MAX_AGE,
      });
      res.cookie(OIDC_LINK_COOKIE, req.sessionUser, {
        ...oidcStateCookieOptions(req),
        maxAge: OIDC_STATE_COOKIE_MAX_AGE,
      });
      return res.redirect(302, url);
    } catch (error) {
      return sendOidcError(req, res, config, error);
    }
  });

  router.get("/api/oidc/callback", oidcLimiter, async (req, res) => {
    const config = getOidcConfig();
    try {
      const stateBinding = getCookieValue(req, OIDC_STATE_COOKIE) || "";
      const linkTarget = getCookieValue(req, OIDC_LINK_COOKIE) || "";
      res.clearCookie(OIDC_STATE_COOKIE, oidcStateCookieOptions(req));
      res.clearCookie(OIDC_LINK_COOKIE, oidcStateCookieOptions(req));
      const result = await oidcService.completeCallback(
        db,
        config,
        req.query || {},
        { stateBinding },
      );
      if (linkTarget) {
        if (!req.sessionUser || req.sessionUser !== linkTarget) {
          throw new OidcError("Session requise pour lier cette identité OIDC", {
            status: 401,
            code: "link_session_required",
          });
        }
        if (result.username !== req.sessionUser) {
          throw new OidcError(
            "Le claim OIDC ne correspond pas au profil connecté",
            { status: 403, code: "identity_mismatch" },
          );
        }
        oidcService.linkIdentity(db, config, {
          subject: result.subject,
          username: result.username,
          email: result.email,
        });
        logAudit(db, {
          req,
          username: result.username,
          action: "auth.oidc_linked",
          status: "success",
          metadata: { issuer: result.issuer, subject: result.subject },
        });
        const target = new URL(config.appUrl || "http://localhost");
        return res.redirect(302, target.toString());
      }
      // Aucune liaison automatique par claim : seule une identité déjà liée
      // explicitement peut ouvrir une session.
      if (!result.linked) {
        throw new OidcError(
          "Identité OIDC non liée à un profil MAGE. Connectez-vous avec votre mot de passe puis liez votre compte SSO.",
          { status: 403, code: "identity_not_linked" },
        );
      }
      // Un compte désactivé ne peut pas ouvrir de session, même via SSO.
      if (!isActiveAccount(db, result.username)) {
        throw new OidcError("Ce compte est désactivé.", {
          status: 403,
          code: "account_disabled",
        });
      }
      // Ne jamais contourner le second facteur : un profil qui a activé la 2FA
      // doit passer par la connexion mot de passe + code TOTP. Aucune écriture
      // (liaison, last_login_at) n'a eu lieu avant ce contrôle.
      if (hasEnabledTotp(db, result.username)) {
        logAudit(db, {
          req,
          username: result.username,
          action: "auth.oidc_login",
          status: "failure",
          metadata: { code: "mfa_required" },
        });
        const target = new URL(config.appUrl || "http://localhost");
        target.searchParams.set("oidc_error", "mfa_required");
        return res.redirect(302, target.toString());
      }
      oidcService.recordLogin(db, config, {
        subject: result.subject,
        email: result.email,
      });
      establishSession(db, req, res, {
        username: result.username,
        sessionVersion: result.sessionVersion,
        rememberMe: false,
      });
      logAudit(db, {
        req,
        username: result.username,
        action: "auth.oidc_login",
        status: "success",
        metadata: { issuer: result.issuer, subject: result.subject },
      });
      const target = new URL(config.appUrl || "http://localhost");
      return res.redirect(302, target.toString());
    } catch (error) {
      logAudit(db, {
        req,
        username: null,
        action: "auth.oidc_login",
        status: "failure",
        metadata: {
          code: error instanceof OidcError ? error.code : "oidc_error",
        },
      });
      return sendOidcError(req, res, config, error);
    }
  });

  return router;
}

export default createMcpRouter;
