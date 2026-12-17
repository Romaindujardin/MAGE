// Contrat HTTP : santé, en-têtes de sécurité et comportement CORS.
import { describe, expect, it } from "vitest";
import { TEST_SERVER } from "../shims";
import {
  expectGolden,
  jsonRequest,
  loadGolden,
  readJson,
} from "./helpers";

const base = TEST_SERVER.baseUrl;
const goldens = loadGolden("health");

const pickHeaders = (response: Response): Record<string, string | null> => {
  const names = Object.keys(goldens.apiHeaders);
  return Object.fromEntries(
    names.map((name) => [name, response.headers.get(name)]),
  );
};

describe("contrat santé et en-têtes de sécurité", () => {
  it("GET /api/health renvoie le corps et les en-têtes de sécurité attendus", async () => {
    const response = await fetch(`${base}/api/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await readJson(response);
    expectGolden(body, goldens.health);
    expect(pickHeaders(response)).toEqual(goldens.apiHeaders);
    // En environnement de test, la CSP reste en Report-Only, sans bloquante.
    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("strict-transport-security")).toBeNull();
  });

  it("applique aussi les en-têtes no-store aux autres routes /api", async () => {
    const response = await fetch(
      `${base}/api/mage/auth/status?username=ContratHeaders`,
    );
    expect(response.status).toBe(200);
    expect(pickHeaders(response)).toEqual(goldens.apiHeaders);
  });

  it("sert /healthz sans session", async () => {
    const response = await fetch(`${base}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("ok");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("accepte les rapports CSP publics en 204 sans corps", async () => {
    const response = await jsonRequest(`${base}/api/csp-report`, {
      headers: { "Content-Type": "application/csp-report" },
      body: {
        "csp-report": {
          "document-uri": "https://mage.example.test/",
          "violated-directive": "img-src",
        },
      },
    });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("autorise uniquement les origines CORS configurées et locales", async () => {
    const allowed = await fetch(`${base}/api/health`, {
      headers: { Origin: "http://localhost:5173" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5173",
    );
    expect(allowed.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );

    const denied = await fetch(`${base}/api/health`, {
      headers: { Origin: "https://attaquant.example" },
    });
    expect(denied.status).toBe(200);
    expect(denied.headers.get("access-control-allow-origin")).toBeNull();

    const preflight = await fetch(`${base}/api/mage/auth/me`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Content-Type",
      },
    });
    expect(preflight.status).toBeLessThan(300);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:5173",
    );
    expect(preflight.headers.get("access-control-allow-methods")).toContain(
      "POST",
    );
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "X-Setup-Token",
    );
  });
});
