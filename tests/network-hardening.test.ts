// Vérifications unitaires des correctifs réseau/PWA de l'audit du 29/12 :
// - HSTS désactivé par défaut, émis seulement si HSTS_ENABLED et requête HTTPS ;
// - résolution ciblée de TRUST_PROXY (IP exacte, loopback, désactivation) ;
// - CSP sans origine Google Fonts.
import "./shims";
import { describe, expect, it } from "vitest";
import {
  CSP_DIRECTIVES,
  createSecurityHeaders,
  isHstsEnabled,
} from "../server/lib/securityHeaders.js";
import { parseTrustProxy, resolveTrustProxy } from "../server/lib/trustProxy.js";

const applyHeaders = (
  env: Record<string, string>,
  { secure, path = "/" }: { secure: boolean; path?: string },
): Record<string, string> => {
  const headers: Record<string, string> = {};
  const middleware = createSecurityHeaders({ env });
  let nextCalled = false;
  middleware(
    { secure, path } as never,
    {
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
    } as never,
    () => {
      nextCalled = true;
    },
  );
  expect(nextCalled).toBe(true);
  return headers;
};

describe("HSTS conditionnel", () => {
  it("reste désactivé par défaut en production", () => {
    const headers = applyHeaders(
      { NODE_ENV: "production" },
      { secure: true },
    );
    expect(headers["strict-transport-security"]).toBeUndefined();
  });

  it("n'est jamais émis sur une requête HTTP même si HSTS_ENABLED=true", () => {
    const headers = applyHeaders(
      { NODE_ENV: "production", HSTS_ENABLED: "true" },
      { secure: false },
    );
    expect(headers["strict-transport-security"]).toBeUndefined();
  });

  it("est émis sur HTTPS avec HSTS_ENABLED=true ou 1", () => {
    for (const value of ["true", "1", "TRUE", "on"]) {
      expect(isHstsEnabled({ HSTS_ENABLED: value })).toBe(true);
      const headers = applyHeaders(
        { NODE_ENV: "production", HSTS_ENABLED: value },
        { secure: true },
      );
      expect(headers["strict-transport-security"]).toBe(
        "max-age=31536000; includeSubDomains",
      );
    }
    for (const value of ["", "false", "0", "off", undefined]) {
      expect(isHstsEnabled({ HSTS_ENABLED: value })).toBe(false);
    }
  });
});

describe("CSP sans Google Fonts", () => {
  it("limite les polices à l'origine et retire les domaines Google", () => {
    expect(CSP_DIRECTIVES["font-src"]).toEqual(["'self'", "data:"]);
    expect(CSP_DIRECTIVES["style-src"]).toEqual(["'self'", "'unsafe-inline'"]);
    expect(JSON.stringify(CSP_DIRECTIVES)).not.toContain("fonts.googleapis");
    expect(JSON.stringify(CSP_DIRECTIVES)).not.toContain("fonts.gstatic");
  });
});

describe("TRUST_PROXY ciblé", () => {
  it("ne fait confiance qu'à la boucle locale par défaut en production", () => {
    expect(resolveTrustProxy({ NODE_ENV: "production" })).toBe("loopback");
    expect(resolveTrustProxy({ NODE_ENV: "development" })).toBe(false);
    expect(resolveTrustProxy({})).toBe(false);
  });

  it("accepte une IP exacte, une liste ou une désactivation explicite", () => {
    expect(resolveTrustProxy({ TRUST_PROXY: "172.30.252.2" })).toBe(
      "172.30.252.2",
    );
    expect(resolveTrustProxy({ TRUST_PROXY: "127.0.0.1" })).toBe("127.0.0.1");
    expect(
      resolveTrustProxy({ TRUST_PROXY: "127.0.0.1, 10.0.0.2" }),
    ).toBe("127.0.0.1, 10.0.0.2");
    expect(resolveTrustProxy({ TRUST_PROXY: "loopback" })).toBe("loopback");
    expect(resolveTrustProxy({ TRUST_PROXY: "false" })).toBe(false);
    expect(resolveTrustProxy({ TRUST_PROXY: "0" })).toBe(false);
    expect(resolveTrustProxy({ NODE_ENV: "production", TRUST_PROXY: "1" })).toBe(
      1,
    );
    expect(
      resolveTrustProxy({ NODE_ENV: "production", TRUST_PROXY: "true" }),
    ).toBe(1);
  });

  it("refuse les valeurs vides ou absentes sans saut par défaut", () => {
    expect(parseTrustProxy(undefined)).toBeNull();
    expect(parseTrustProxy("   ")).toBeNull();
    expect(resolveTrustProxy({ TRUST_PROXY: "  " })).toBe(false);
  });
});
