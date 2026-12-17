// Contrat HTTP : métadonnées OAuth2 pour MCP, révocation et SSO OIDC.
import { describe, expect, it } from "vitest";
import { TEST_SERVER } from "../shims";
import {
  expectGolden,
  jsonRequest,
  loadGolden,
  readJson,
} from "./helpers";

const base = TEST_SERVER.baseUrl;
// Le serveur de test utilise l'APP_URL par défaut (https://localhost:5173)
// pour les métadonnées OAuth2, indépendamment du port d'écoute HTTP.
const origin = (process.env.APP_URL || "https://localhost:5173").replace(
  /\/+$/,
  "",
);
const goldens = loadGolden("oauth");

describe("contrat OAuth2 et OIDC", () => {
  it("publie les métadonnées de serveur d'autorisation OAuth2", async () => {
    const response = await fetch(
      `${base}/.well-known/oauth-authorization-server`,
    );
    expect(response.status).toBe(200);
    expectGolden(await readJson(response), goldens.authorizationServer, {
      origin,
    });
  });

  it("publie les métadonnées de ressource protégée pour /api/mcp", async () => {
    const root = await fetch(`${base}/.well-known/oauth-protected-resource`);
    expect(root.status).toBe(200);
    expectGolden(await readJson(root), goldens.protectedResource, { origin });

    const nested = await fetch(
      `${base}/.well-known/oauth-protected-resource/api/mcp`,
    );
    expect(nested.status).toBe(200);
    expectGolden(await readJson(nested), goldens.protectedResource, {
      origin,
    });
  });

  it("expose le statut OIDC désactivé et une erreur JSON si non configuré", async () => {
    const status = await fetch(`${base}/api/oidc/status`);
    expect(status.status).toBe(200);
    expectGolden(await readJson(status), goldens.oidcStatus);

    const login = await fetch(`${base}/api/oidc/login`, {
      headers: { Accept: "application/json" },
    });
    expect(login.status).toBe(503);
    expect(login.headers.get("cache-control")).toBe("no-store");
    expectGolden(await readJson(login), goldens.oidcLoginNotConfigured);
  });

  it("refuse un enregistrement de client incomplet avec l'erreur OAuth normalisée", async () => {
    const response = await jsonRequest(`${base}/api/oauth2/register`, {
      body: {},
    });
    expect(response.status).toBe(400);
    expectGolden(await readJson(response), goldens.registerEmpty);
  });

  it("refuse un type de grant non supporté sur /token", async () => {
    const response = await jsonRequest(`${base}/api/oauth2/token`, {
      body: {},
    });
    expect(response.status).toBe(400);
    expectGolden(await readJson(response), goldens.tokenUnsupportedGrant);
  });

  it("répond succès à /revoke même pour un jeton inconnu (RFC 7009)", async () => {
    const response = await jsonRequest(`${base}/api/oauth2/revoke`, {
      body: { token: "jeton-inconnu" },
    });
    expect(response.status).toBe(200);
    expectGolden(await readJson(response), goldens.revokeUnknown);
  });

  it("sert les métadonnées sans session avec les en-têtes de sécurité", async () => {
    const response = await fetch(
      `${base}/.well-known/oauth-authorization-server`,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });
});
