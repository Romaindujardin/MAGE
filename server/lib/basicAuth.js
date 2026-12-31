// Exemptions de l'authentification HTTP Basic.
//
// Basic protège par défaut l'application entière (fichiers statiques et API).
// Certaines routes doivent néanmoins rester joignables sans identifiants Basic :
// - santé et rapports CSP ;
// - métadonnées OAuth2/MCP et endpoint MCP (authentifiés par Bearer/PKCE) ;
// - autorisation OAuth2 (session applicative) et consentement ;
// - flux OIDC (redirections navigateur vers/depuis le fournisseur d'identité) ;
// - retour de banque Enable Banking (redirection navigateur, protégée par state) ;
// - manifeste, icônes et favicons PWA : WebKit les télécharge sans identifiants
//   lors de l'ajout à l'écran d'accueil iOS (sinon 401 et icône par défaut).
//
// Les chemins sont comparés en minuscules car Express route sans tenir compte
// de la casse.

const EXEMPT_EXACT_PATHS = new Set([
  "/api/health",
  "/healthz",
  "/api/csp-report",
  "/api/mcp",
]);

const PUBLIC_PWA_PATHS = new Set([
  "/manifest.webmanifest",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
  "/favicon.ico",
  "/favicon.png",
  "/favicon.svg",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
]);

export const isBasicAuthExempt = (req) => {
  if (req?.method === "OPTIONS") return true;
  const pathname = String(req?.path || "").toLowerCase();
  if (!pathname) return false;
  if (EXEMPT_EXACT_PATHS.has(pathname)) return true;
  if (
    (req?.method === "GET" || req?.method === "HEAD") &&
    PUBLIC_PWA_PATHS.has(pathname)
  ) {
    return true;
  }
  if (pathname.startsWith("/.well-known/")) return true;
  if (pathname.startsWith("/api/oauth2/")) return true;
  if (pathname.startsWith("/api/oidc/")) return true;
  if (pathname.startsWith("/api/mage/auth/oidc/")) return true;
  if (
    req?.method === "GET" &&
    pathname === "/api/mage/connections/enable-banking/callback"
  ) {
    return true;
  }
  return false;
};

export default isBasicAuthExempt;
