// En-têtes de sécurité HTTP communs à Express et au reverse proxy.
//
// La CSP est bloquante par défaut en production (`Content-Security-Policy`).
// CSP_MODE=report-only permet de revenir temporairement à la collecte seule
// sur /api/csp-report. En développement et en test, le mode reste Report-Only
// pour laisser fonctionner le rechargement à chaud de Vite.
//
// Le thème initial est chargé par `/theme-init.js` : aucun script inline n'est
// nécessaire, donc `script-src` se limite à `'self'`. Les polices sont
// auto-hébergées sous `/fonts` : aucune origine Google Fonts n'est autorisée.
// Les appels navigateur sortants sont limités aux origines externes réellement
// utilisées : marchés (CoinGecko, Binance), taux Frankfurter et logos bancaires
// Enable Banking. Les RPC blockchain, OpenSea, Gemini et Enable Banking passent
// par l'API locale (`'self'`).

export const CSP_REPORT_PATH = "/api/csp-report";

export const CSP_DIRECTIVES = {
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "object-src": ["'none'"],
  "frame-ancestors": ["'none'"],
  "form-action": ["'self'"],
  "script-src": ["'self'"],
  "style-src": ["'self'", "'unsafe-inline'"],
  "font-src": ["'self'", "data:"],
  "img-src": [
    "'self'",
    "data:",
    "blob:",
    "https://assets.coingecko.com",
    "https://coin-images.coingecko.com",
    "https://enablebanking.com",
    "https://i.seadn.io",
  ],
  "connect-src": [
    "'self'",
    "https://api.coingecko.com",
    "https://api.binance.com",
    "https://api.frankfurter.app",
  ],
  "report-uri": [CSP_REPORT_PATH],
  "report-to": ["csp-endpoint"],
};

export const buildContentSecurityPolicy = (directives = CSP_DIRECTIVES) =>
  Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");

/**
 * CSP d'une page de consentement OAuth2. `form-action 'self'` seul bloque la
 * redirection qui suit l'envoi du formulaire vers le client OAuth2 (les
 * navigateurs vérifient la cible de redirection). On autorise donc
 * explicitement l'origine déjà validée du `redirect_uri` du client.
 */
export const buildConsentContentSecurityPolicy = (redirectUri) => {
  let origin = null;
  try {
    const parsed = new URL(String(redirectUri));
    if (parsed.origin && parsed.origin !== "null") origin = parsed.origin;
  } catch {
    origin = null;
  }
  if (!origin) return buildContentSecurityPolicy();
  return buildContentSecurityPolicy({
    ...CSP_DIRECTIVES,
    "form-action": ["'self'", origin],
  });
};

/** Remplace la CSP de la réponse courante par la CSP de consentement. */
export const setConsentContentSecurityPolicy = (res, redirectUri) => {
  const enforced = res.getHeader("Content-Security-Policy") != null;
  const header = enforced
    ? "Content-Security-Policy"
    : "Content-Security-Policy-Report-Only";
  res.setHeader(header, buildConsentContentSecurityPolicy(redirectUri));
};

export const resolveCspMode = (env = process.env) => {
  const explicit = String(env.CSP_MODE || "").trim().toLowerCase();
  if (explicit === "enforce") return "enforce";
  if (explicit === "report-only" || explicit === "report_only") {
    return "report-only";
  }
  return env.NODE_ENV === "production" ? "enforce" : "report-only";
};

export const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "camera=()",
  "geolocation=()",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  "payment=()",
  "usb=()",
].join(", ");

export const isHstsEnabled = (env = process.env) =>
  ["true", "1", "yes", "on"].includes(
    String(env.HSTS_ENABLED ?? "").trim().toLowerCase(),
  );

/**
 * Middleware Express. `env` est injectable pour les tests.
 *
 * HSTS est désactivé par défaut : en mode CA interne, un HSTS mémorisé par le
 * navigateur empêche de contourner l'avertissement si la CA change ou est
 * retirée. Le Caddyfile public l'ajoute lui-même ; HSTS_ENABLED=true sert aux
 * déploiements HTTPS sans Caddy public (Funnel, Cloudflare Tunnel, proxy
 * personnel) et n'est émis que sur une requête HTTPS.
 */
export const createSecurityHeaders = ({ env = process.env } = {}) => {
  const hstsEnabled = isHstsEnabled(env);
  const cspMode = resolveCspMode(env);
  const cspHeader =
    cspMode === "enforce"
      ? "Content-Security-Policy"
      : "Content-Security-Policy-Report-Only";
  const csp = buildContentSecurityPolicy();

  return (req, res, next) => {
    res.setHeader(cspHeader, csp);
    if (String(req.path || "").toLowerCase().startsWith("/api/")) {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Pragma", "no-cache");
    }
    res.setHeader("Reporting-Endpoints", `csp-endpoint="${CSP_REPORT_PATH}"`);
    res.setHeader("Permissions-Policy", PERMISSIONS_POLICY);
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Origin-Agent-Cluster", "?1");
    if (hstsEnabled && req.secure) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
    }
    next();
  };
};

export default createSecurityHeaders;
