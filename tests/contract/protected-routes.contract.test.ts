// Contrat HTTP des routes protégées : refus sans session, casse des chemins,
// validation des entrées et route API inconnue.
import { describe, expect, it } from "vitest";
import { TEST_SERVER, ensureTestSession } from "../shims";
import {
  expectGolden,
  jsonRequest,
  loadGolden,
  readJson,
} from "./helpers";

const base = TEST_SERVER.baseUrl;
const goldens = loadGolden("routes");
const runId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

describe("contrat des routes protégées", () => {
  it("refuse toutes les routes /api non publiques sans session", async () => {
    const cases: Array<[string, RequestInit?]> = [
      ["/api/mage/auth/sessions"],
      ["/api/tokens"],
      ["/api/database/wallets?user_id=ContratRoutes"],
      [
        "/api/database/wallets",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Sans session" }),
        },
      ],
      ["/api/database/wallets/id-inconnu", { method: "DELETE" }],
      ["/api/mage/sidecar/bnp/status"],
      ["/api/route-inconnue"],
    ];
    for (const [pathname, init] of cases) {
      const response = await fetch(`${base}${pathname}`, {
        ...init,
        headers: { ...(init?.headers || {}), Cookie: "" },
      });
      expect(response.status, pathname).toBe(401);
      expect(response.headers.get("cache-control"), pathname).toBe("no-store");
      expectGolden(await readJson(response), goldens.authRequired);
    }
  });

  it("protège aussi les variantes de casse /API et /Api", async () => {
    for (const prefix of ["/API", "/Api", "/aPi"]) {
      const response = await fetch(
        `${base}${prefix}/database/wallets?user_id=ContratRoutes`,
        { headers: { Cookie: "" } },
      );
      expect(response.status, prefix).toBe(401);
      expectGolden(await readJson(response), goldens.authRequired);
    }
  });

  it("renvoie une 404 JSON pour une route API inconnue avec session", async () => {
    const cookie = await ensureTestSession(`Contrat404_${runId}`);
    for (const method of ["GET", "POST", "DELETE"]) {
      const response = await fetch(`${base}/api/route-inconnue`, {
        method,
        headers: { Cookie: cookie },
      });
      expect(response.status, method).toBe(404);
      expectGolden(await readJson(response), goldens.apiNotFound);
    }
  });

  it("valide user_id sur les routes protégées avec session", async () => {
    const cookie = await ensureTestSession(`ContratUserId_${runId}`);
    const invalid = await fetch(
      `${base}/api/database/wallets?user_id=${encodeURIComponent("../traversal")}`,
      { headers: { Cookie: cookie } },
    );
    expect(invalid.status).toBe(400);
    expectGolden(await readJson(invalid), goldens.invalidUserId);

    const settings = await fetch(
      `${base}/api/database/user-settings?user_id=${encodeURIComponent("../traversal")}`,
      { headers: { Cookie: cookie } },
    );
    expect(settings.status).toBe(400);
    expectGolden(await readJson(settings), goldens.invalidUserId);
  });

  it("renvoie une liste vide pour un nouveau profil et des erreurs JSON propres", async () => {
    const username = `ContratVide_${runId}`;
    const cookie = await ensureTestSession(username);
    const wallets = await fetch(`${base}/api/database/wallets`, {
      headers: { Cookie: cookie },
    });
    expect(wallets.status).toBe(200);
    expectGolden(await readJson(wallets), goldens.emptyWallets);

    const malformed = await jsonRequest(`${base}/api/database/wallets`, {
      body: "{pas-du-json",
      headers: { Cookie: cookie },
    });
    expect(malformed.status).toBe(400);
    expectGolden(await readJson(malformed), goldens.invalidJson);
  });
});
