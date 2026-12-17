import { describe, expect, it } from "vitest";
import {
  API_BASE,
  API_ORIGIN,
  apiUrl,
  getBackendOrigin,
  getDefaultEnableBankingCallbackUrl,
} from "../../../src/utils/apiBase";

describe("apiBase", () => {
  it("construit une URL d'API avec ou sans slash initial", () => {
    expect(apiUrl("/mage/health")).toBe(`${API_BASE}/mage/health`);
    expect(apiUrl("mage/health")).toBe(`${API_BASE}/mage/health`);
  });

  it("expose une base cohérente entre origine et préfixe /api", () => {
    expect(API_BASE).toBe(`${API_ORIGIN}/api`);
  });

  it("déduit l'origine du backend depuis la fenêtre en environnement navigateur", () => {
    // En jsdom sans VITE_API_URL, l'origine courante est utilisée.
    if (!API_ORIGIN) {
      expect(getBackendOrigin()).toBe(window.location.origin);
    } else {
      expect(getBackendOrigin()).toBe(API_ORIGIN);
    }
  });

  it("construit l'URL de retour Enable Banking par défaut", () => {
    expect(getDefaultEnableBankingCallbackUrl()).toBe(
      `${getBackendOrigin()}/api/mage/connections/enable-banking/callback`,
    );
  });

  it("ne double pas le slash de base dans l'URL de callback", () => {
    expect(getDefaultEnableBankingCallbackUrl()).not.toContain("//api/");
  });
});
