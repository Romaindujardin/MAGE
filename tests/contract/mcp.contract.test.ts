// Contrat HTTP du serveur MCP Streamable HTTP : méthodes, erreurs JSON-RPC,
// portées et métadonnées `WWW-Authenticate`.
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "../shims";
import {
  expectGolden,
  jsonRequest,
  loadGolden,
  readJson,
} from "./helpers";

const base = TEST_SERVER.baseUrl;
// Les métadonnées MCP utilisent APP_URL (valeur par défaut en test).
const appOrigin = (process.env.APP_URL || "https://localhost:5173").replace(
  /\/+$/,
  "",
);
const goldens = loadGolden("mcp");
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const createToken = async (username: string): Promise<string> => {
  const cookie = await ensureTestSession(username);
  const response = await jsonRequest(`${base}/api/tokens`, {
    body: { name: "Contrat MCP", scopes: ["read:profile"] },
    headers: { Cookie: cookie },
  });
  expect(response.status).toBe(201);
  const body = await readJson<{ token: string }>(response);
  return body.token;
};

const callMcp = (token: string, body: unknown): Promise<Response> =>
  jsonRequest(`${base}/api/mcp`, {
    body,
    headers: { Authorization: `Bearer ${token}` },
  });

describe("contrat MCP", () => {
  it("répond 405 en GET avec l'en-tête Allow", async () => {
    const response = await fetch(`${base}/api/mcp`);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expectGolden(await readJson(response), goldens.methodNotAllowed);
  });

  it("refuse les requêtes sans jeton ou avec un jeton invalide", async () => {
    const anonymous = await jsonRequest(`${base}/api/mcp`, {
      body: { jsonrpc: "2.0", id: 1, method: "initialize" },
    });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${appOrigin}/.well-known/oauth-protected-resource"`,
    );
    expect(anonymous.headers.get("cache-control")).toBe("no-store");
    expectGolden(await readJson(anonymous), goldens.unauthorized);

    const invalid = await callMcp("jeton-invalide", {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
    });
    expect(invalid.status).toBe(401);
    expectGolden(await readJson(invalid), goldens.unauthorized);
  });

  it("initialise, répond au ping et liste uniquement les outils autorisés", async () => {
    const username = `ContratMcp_${runId}`;
    const token = await createToken(username);

    const init = await callMcp(token, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect(init.status).toBe(200);
    expectGolden(await readJson(init), goldens.initialize);

    const ping = await callMcp(token, { jsonrpc: "2.0", id: 2, method: "ping" });
    expect(ping.status).toBe(200);
    expectGolden(await readJson(ping), goldens.ping);

    const tools = await callMcp(token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/list",
    });
    expect(tools.status).toBe(200);
    expectGolden(await readJson(tools), goldens.toolsListProfile);

    const profile = await callMcp(token, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_profile", arguments: {} },
    });
    expect(profile.status).toBe(200);
    expectGolden(await readJson(profile), goldens.toolsCallProfile, {
      username,
    });
  });

  it("accepte les notifications sans corps et renvoie 202", async () => {
    const token = await createToken(`ContratMcpNotif_${runId}`);
    const response = await callMcp(token, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
    expect(response.headers.get("content-length")).toBe("0");
  });

  it("renvoie les erreurs JSON-RPC stables pour méthode, requête et outil invalides", async () => {
    const token = await createToken(`ContratMcpErr_${runId}`);

    const unknownMethod = await callMcp(token, {
      jsonrpc: "2.0",
      id: 5,
      method: "inconnu",
    });
    expect(unknownMethod.status).toBe(200);
    expectGolden(await readJson(unknownMethod), goldens.unknownMethod);

    const invalid = await callMcp(token, { jsonrpc: "1.0", method: "ping" });
    expect(invalid.status).toBe(200);
    expectGolden(await readJson(invalid), goldens.invalidRequest);

    const unknownTool = await callMcp(token, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "outil_inconnu" },
    });
    expect(unknownTool.status).toBe(200);
    expectGolden(await readJson(unknownTool), goldens.unknownTool);

    const denied = await callMcp(token, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "get_net_worth" },
    });
    expect(denied.status).toBe(200);
    expectGolden(await readJson(denied), goldens.scopeDenied);
  });

  it("refuse un corps trop volumineux en 413 avec l'enveloppe JSON", async () => {
    const token = await createToken(`ContratMcpBig_${runId}`);
    const response = await callMcp(token, {
      jsonrpc: "2.0",
      id: 8,
      method: "ping",
      padding: "x".repeat(70 * 1024),
    });
    expect(response.status).toBe(413);
    expect(await readJson(response)).toEqual({
      error: "Corps de requête trop volumineux",
    });
  });
});
