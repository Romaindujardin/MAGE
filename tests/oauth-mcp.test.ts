// Tests d'intégration des jetons d'API avec portées, du serveur OAuth2 pour
// MCP et de l'endpoint MCP Streamable HTTP (lecture seule).
import "./shims";
import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import Database from "better-sqlite3";
import { TEST_SERVER, ensureTestSession } from "./shims";

const base = TEST_SERVER.baseUrl;
const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const jsonPost = (
  pathname: string,
  payload: unknown,
  cookie = "",
  extraHeaders: Record<string, string> = {},
  redirect: RequestRedirect = "follow",
) =>
  fetch(`${base}${pathname}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: cookie,
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
    redirect,
  });

const callMcp = (
  token: string | null,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
) =>
  fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: "",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  });

const parseToolText = (body: any) =>
  JSON.parse(body.result.content[0].text as string);

describe("jetons d'API et MCP avec portées", () => {
  it("crée, liste et révoque un jeton, puis l'utilise pour MCP avec contrôle des portées", async () => {
    const user = `McpUser_${suffix}`;
    const cookie = await ensureTestSession(user);

    const initial = await fetch(`${base}/api/tokens`, {
      headers: { Cookie: cookie },
    });
    expect(initial.status).toBe(200);
    const initialBody = (await initial.json()) as {
      tokens: unknown[];
      scopes: string[];
    };
    expect(initialBody.tokens).toEqual([]);
    expect(initialBody.scopes).toContain("read:profile");
    expect(initialBody.scopes).toContain("read:accounts");

    const created = await jsonPost(
      "/api/tokens",
      {
        name: "Client MCP test",
        scopes: ["read:profile", "read:accounts"],
      },
      cookie,
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      token: string;
      apiToken: {
        id: string;
        name: string;
        tokenPrefix: string;
        scopes: string[];
      };
    };
    expect(createdBody.token).toMatch(/^mage_pat_/);
    expect(createdBody.apiToken.scopes).toEqual([
      "read:profile",
      "read:accounts",
    ]);
    expect(createdBody.apiToken.tokenPrefix.length).toBeLessThan(
      createdBody.token.length,
    );

    const db = new Database(TEST_SERVER.dbPath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      const row = db
        .prepare(
          "SELECT token_hash, token_prefix FROM api_tokens WHERE id = ?",
        )
        .get(createdBody.apiToken.id) as
        | { token_hash: string; token_prefix: string }
        | undefined;
      expect(row).toBeTruthy();
      expect(row!.token_hash).toMatch(/^[a-f0-9]{64}$/);
      expect(row!.token_hash).not.toBe(createdBody.token);
      expect(row!.token_prefix).not.toBe(createdBody.token);
    } finally {
      db.close();
    }

    const listed = await fetch(`${base}/api/tokens`, {
      headers: { Cookie: cookie },
    });
    const listedBody = (await listed.json()) as {
      tokens: Array<Record<string, unknown>>;
    };
    expect(listedBody.tokens).toHaveLength(1);
    expect(listedBody.tokens[0].id).toBe(createdBody.apiToken.id);
    expect(listedBody.tokens[0]).not.toHaveProperty("token");
    expect(listedBody.tokens[0]).not.toHaveProperty("token_hash");

    const invalidScope = await jsonPost(
      "/api/tokens",
      { name: "Bad scope", scopes: ["read:admin"] },
      cookie,
    );
    expect(invalidScope.status).toBe(400);

    // Sans jeton : 401 avec métadonnées de ressource.
    const noToken = await callMcp(null, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {},
    });
    expect(noToken.status).toBe(401);
    expect(noToken.headers.get("www-authenticate")).toContain(
      "resource_metadata=",
    );

    // Un client externe (autre origine) n'est pas bloqué par le contrôle CSRF
    // des routes à cookie : MCP exige un Bearer et renvoie 401, pas 403.
    const crossOriginMcp = await fetch(`${base}/api/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://assistant.example",
        Cookie: "",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(crossOriginMcp.status).toBe(401);

    // Le corps JSON public est borné à 64 Ko avant le parseur général.
    const oversizedMcp = await fetch(`${base}/api/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://assistant.example",
        Cookie: "",
      },
      body: JSON.stringify({ padding: "x".repeat(70 * 1024) }),
    });
    expect(oversizedMcp.status).toBe(413);

    const token = createdBody.token;
    const init = await callMcp(token, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect(init.status).toBe(200);
    const initBody = (await init.json()) as any;
    expect(initBody.result.serverInfo).toEqual({ name: "mage", version: "1.0.0" });
    expect(initBody.result.capabilities.tools).toBeTruthy();

    const notification = await callMcp(token, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notification.status).toBe(202);

    const list = await callMcp(token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    expect(list.status).toBe(200);
    const toolNames = ((await list.json()) as any).result.tools.map(
      (tool: { name: string }) => tool.name,
    );
    expect(toolNames).toContain("get_profile");
    expect(toolNames).toContain("get_net_worth");
    expect(toolNames).toContain("list_accounts");
    expect(toolNames).not.toContain("list_holdings");
    expect(toolNames).not.toContain("list_transactions");

    const profileCall = await callMcp(token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_profile", arguments: {} },
    });
    expect(profileCall.status).toBe(200);
    const profileBody = (await profileCall.json()) as any;
    expect(parseToolText(profileBody)).toEqual({ username: user });

    const netWorthCall = await callMcp(token, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_net_worth", arguments: {} },
    });
    const netWorth = parseToolText(await netWorthCall.json());
    expect(netWorth.baseCurrency).toBe("EUR");
    expect(netWorth.totals.netWorth).toBeDefined();

    // Portée absente : erreur JSON-RPC -32001.
    const denied = await callMcp(token, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_holdings", arguments: {} },
    });
    expect((await denied.json()).error.code).toBe(-32001);

    const unknownTool = await callMcp(token, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "does_not_exist", arguments: {} },
    });
    expect((await unknownTool.json()).error.code).toBe(-32602);

    const unknownMethod = await callMcp(token, {
      jsonrpc: "2.0",
      id: 7,
      method: "unknown/method",
    });
    expect((await unknownMethod.json()).error.code).toBe(-32601);

    const getMcp = await fetch(`${base}/api/mcp`, {
      headers: { Cookie: "" },
    });
    expect(getMcp.status).toBe(405);
    expect(getMcp.headers.get("allow")).toBe("POST");

    const revoked = await fetch(`${base}/api/tokens/${createdBody.apiToken.id}`, {
      method: "DELETE",
      headers: { Cookie: cookie },
    });
    expect(revoked.status).toBe(200);

    const afterRevoke = await callMcp(token, {
      jsonrpc: "2.0",
      id: 8,
      method: "ping",
    });
    expect(afterRevoke.status).toBe(401);
  });
});

describe("OAuth2 pour MCP", () => {
  it("publie les métadonnées, enregistre un client, autorise avec PKCE et émet un jeton utilisable par MCP", async () => {
    const user = `OAuthUser_${suffix}`;
    const cookie = await ensureTestSession(user);

    const metadata = await fetch(
      `${base}/.well-known/oauth-authorization-server`,
      { headers: { Cookie: "" } },
    );
    expect(metadata.status).toBe(200);
    const metadataBody = (await metadata.json()) as Record<string, unknown>;
    expect(String(metadataBody.authorization_endpoint)).toContain(
      "/api/oauth2/authorize",
    );
    expect(String(metadataBody.token_endpoint)).toContain("/api/oauth2/token");
    expect(metadataBody.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadataBody.scopes_supported).toContain("read:profile");

    const protectedResource = await fetch(
      `${base}/.well-known/oauth-protected-resource`,
      { headers: { Cookie: "" } },
    );
    expect(protectedResource.status).toBe(200);
    expect((await protectedResource.json()).resource).toContain("/api/mcp");

    const crossOriginToken = await fetch(`${base}/api/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://client.example",
        Cookie: "",
      },
      body: JSON.stringify({ grant_type: "authorization_code" }),
    });
    expect(crossOriginToken.status).not.toBe(403);

    const badRedirect = await jsonPost(
      "/api/oauth2/register",
      {
        client_name: "Bad client",
        redirect_uris: ["http://evil.example.com/callback"],
      },
      "",
    );
    expect(badRedirect.status).toBe(400);

    const registration = await jsonPost(
      "/api/oauth2/register",
      {
        client_name: "Client MCP local",
        redirect_uris: ["http://localhost:9999/callback"],
        scope: "read:profile read:accounts",
      },
      "",
    );
    expect(registration.status).toBe(201);
    const client = (await registration.json()) as {
      client_id: string;
      token_endpoint_auth_method: string;
      redirect_uris: string[];
    };
    expect(client.client_id).toMatch(/^mage_client_/);
    expect(client.token_endpoint_auth_method).toBe("none");
    expect(client.redirect_uris).toEqual(["http://localhost:9999/callback"]);

    const redirectUri = "http://localhost:9999/callback";
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url");
    const authorizeParams = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      scope: "read:profile read:accounts",
      state: "state-123",
    });

    // Sans session : refus avant consentement.
    const noSession = await fetch(
      `${base}/api/oauth2/authorize?${authorizeParams.toString()}`,
      {
        headers: { Cookie: "", Accept: "application/json" },
        redirect: "manual",
      },
    );
    expect(noSession.status).toBe(401);

    const consent = await fetch(
      `${base}/api/oauth2/authorize?${authorizeParams.toString()}`,
      {
        headers: { Cookie: cookie, Accept: "application/json" },
        redirect: "manual",
      },
    );
    expect(consent.status).toBe(200);
    const consentBody = (await consent.json()) as {
      consentRequired: boolean;
      scopes: string[];
    };
    expect(consentBody.consentRequired).toBe(true);
    expect(consentBody.scopes).toEqual(["read:profile", "read:accounts"]);

    // Page de consentement HTML : la CSP autorise l'origine du client dans
    // form-action pour ne pas bloquer la redirection après approbation.
    const htmlConsent = await fetch(
      `${base}/api/oauth2/authorize?${authorizeParams.toString()}`,
      {
        headers: { Cookie: cookie, Accept: "text/html" },
        redirect: "manual",
      },
    );
    expect(htmlConsent.status).toBe(200);
    expect(htmlConsent.headers.get("content-type")).toContain("text/html");
    const htmlCsp =
      htmlConsent.headers.get("content-security-policy") ||
      htmlConsent.headers.get("content-security-policy-report-only") ||
      "";
    expect(htmlCsp).toContain("form-action 'self' http://localhost:9999");

    const approve = await jsonPost(
      "/api/oauth2/authorize",
      {
        client_id: client.client_id,
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        scope: "read:profile read:accounts",
        state: "state-123",
        decision: "approve",
      },
      cookie,
      {},
      "manual",
    );
    expect(approve.status).toBe(302);
    const approveCsp =
      approve.headers.get("content-security-policy") ||
      approve.headers.get("content-security-policy-report-only") ||
      "";
    expect(approveCsp).toContain("form-action 'self' http://localhost:9999");
    const location = approve.headers.get("location") || "";
    const redirected = new URL(location);
    expect(redirected.origin + redirected.pathname).toBe(redirectUri);
    expect(redirected.searchParams.get("state")).toBe("state-123");
    const code = redirected.searchParams.get("code") || "";
    expect(code).toBeTruthy();

    // Mauvais code_verifier : refusé (le code n'est pas consommé).
    const wrongVerifier = await fetch(`${base}/api/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: "",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: "x".repeat(43),
      }).toString(),
    });
    expect(wrongVerifier.status).toBe(400);
    expect((await wrongVerifier.json()).error).toBe("invalid_grant");

    // Échange correct en formulaire.
    const tokenResponse = await fetch(`${base}/api/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: "",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: verifier,
      }).toString(),
    });
    expect(tokenResponse.status).toBe(200);
    const tokens = (await tokenResponse.json()) as {
      access_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };
    expect(tokens.access_token).toMatch(/^mage_oa_/);
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.expires_in).toBe(3600);
    expect(tokens.scope).toBe("read:profile read:accounts");

    // Le code est à usage unique.
    const replay = await fetch(`${base}/api/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "",
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: client.client_id,
        code_verifier: verifier,
      }),
    });
    expect(replay.status).toBe(400);

    // Le jeton OAuth2 fonctionne sur MCP.
    const mcpCall = await callMcp(tokens.access_token, {
      jsonrpc: "2.0",
      id: 20,
      method: "tools/call",
      params: { name: "get_profile", arguments: {} },
    });
    expect(mcpCall.status).toBe(200);
    expect(parseToolText(await mcpCall.json())).toEqual({ username: user });

    const revoke = await jsonPost(
      "/api/oauth2/revoke",
      { token: tokens.access_token, client_id: client.client_id },
      "",
    );
    expect(revoke.status).toBe(200);

    const afterRevoke = await callMcp(tokens.access_token, {
      jsonrpc: "2.0",
      id: 21,
      method: "ping",
    });
    expect(afterRevoke.status).toBe(401);
  });
});
