// Vérifications unitaires des correctifs réseau/PWA de l'audit du 29/12 :
// - HSTS désactivé par défaut, émis seulement si HSTS_ENABLED et requête HTTPS ;
// - résolution ciblée de TRUST_PROXY (IP exacte, loopback, désactivation) ;
// - CORS localhost limité au développement ;
// - CSP sans origine Google Fonts et restreinte aux origines externes utiles.
import "./shims";
import { describe, expect, it } from "vitest";
import {
  CSP_DIRECTIVES,
  createSecurityHeaders,
  isHstsEnabled,
} from "../server/lib/securityHeaders.js";
import {
  isInContainer,
  isLoopbackOnlyTrustProxy,
  parseTrustProxy,
  resolveTrustProxy,
} from "../server/lib/trustProxy.js";
import { createCorsOriginChecker } from "../server/lib/corsOrigins.js";
import {
  applyHttpTimeouts,
  HTTP_TIMEOUTS,
} from "../server/lib/httpTimeouts.js";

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

  it("restreint connect-src et img-src aux origines externes réellement utilisées", () => {
    expect(CSP_DIRECTIVES["connect-src"]).toEqual([
      "'self'",
      "https://api.coingecko.com",
      "https://api.binance.com",
      "https://api.frankfurter.app",
    ]);
    expect(CSP_DIRECTIVES["img-src"]).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://assets.coingecko.com",
      "https://coin-images.coingecko.com",
      "https://enablebanking.com",
      "https://i.seadn.io",
    ]);
    expect(CSP_DIRECTIVES["connect-src"]).not.toContain("https:");
    expect(CSP_DIRECTIVES["img-src"]).not.toContain("https:");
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

  it("détecte une confiance limitée à la boucle locale dans un conteneur Docker", () => {
    for (const value of [
      "loopback",
      "127.0.0.1",
      "::1",
      "127.0.0.1, ::1",
      " loopback , 127.0.0.1 ",
    ]) {
      expect(isLoopbackOnlyTrustProxy(value), value).toBe(true);
    }
    for (const value of [
      "172.30.252.4",
      "172.30.252.2",
      "127.0.0.1, 172.30.252.4",
      "loopback, 10.0.0.2",
      1,
      false,
      null,
      "",
    ]) {
      expect(isLoopbackOnlyTrustProxy(value), String(value)).toBe(false);
    }
    expect(isInContainer((path) => path === "/.dockerenv")).toBe(true);
    expect(isInContainer((path) => path === "/run/.containerenv")).toBe(true);
    expect(isInContainer(() => false)).toBe(false);
  });
});

describe("Timeouts HTTP explicites", () => {
  it("applique des délais bornés et alignés sur Caddy", () => {
    expect(HTTP_TIMEOUTS).toEqual({
      headersTimeoutMs: 15_000,
      requestTimeoutMs: 30_000,
      keepAliveTimeoutMs: 65_000,
    });
    expect(HTTP_TIMEOUTS.headersTimeoutMs).toBeLessThanOrEqual(
      HTTP_TIMEOUTS.requestTimeoutMs,
    );
    // Caddy ferme les connexions inactives à 60 s : Node doit garder les
    // siennes ouvertes plus longtemps pour éviter une course keep-alive.
    expect(HTTP_TIMEOUTS.keepAliveTimeoutMs).toBeGreaterThan(60_000);

    const target: Record<string, number> = {};
    const returned = applyHttpTimeouts(target as never);
    expect(returned).toBe(target);
    expect(target).toEqual({
      headersTimeout: 15_000,
      requestTimeout: 30_000,
      keepAliveTimeout: 65_000,
    });
  });
});

describe("CORS limité au développement", () => {
  it("autorise localhost et 127.0.0.1 hors production", () => {
    const isAllowed = createCorsOriginChecker({ NODE_ENV: "development" });
    expect(isAllowed("http://localhost:5173")).toBe(true);
    expect(isAllowed("http://localhost:4173")).toBe(true);
    expect(isAllowed("http://127.0.0.1:3001")).toBe(true);
    expect(isAllowed("https://localhost:5173")).toBe(true);
    expect(isAllowed("https://evil.example")).toBe(false);
  });

  it("refuse localhost en production sans origine explicitement configurée", () => {
    const isAllowed = createCorsOriginChecker({ NODE_ENV: "production" });
    expect(isAllowed("http://localhost:5173")).toBe(false);
    expect(isAllowed("https://localhost:5173")).toBe(false);
    expect(isAllowed("http://127.0.0.1:3001")).toBe(false);
  });

  it("accepte APP_URL et CORS_ORIGINS explicites en production", () => {
    const isAllowed = createCorsOriginChecker({
      NODE_ENV: "production",
      APP_URL: "https://mage.example.com/",
      CORS_ORIGINS: "https://front.example.com, https://other.example.com/",
    });
    expect(isAllowed("https://mage.example.com")).toBe(true);
    expect(isAllowed("https://front.example.com")).toBe(true);
    expect(isAllowed("https://other.example.com")).toBe(true);
    expect(isAllowed("http://localhost:5173")).toBe(false);
    expect(isAllowed("https://evil.example")).toBe(false);
  });

  it("laisse passer les requêtes sans en-tête Origin", () => {
    const isAllowed = createCorsOriginChecker({ NODE_ENV: "production" });
    expect(isAllowed(undefined)).toBe(true);
    expect(isAllowed("")).toBe(true);
  });
});
