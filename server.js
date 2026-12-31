import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import DatabaseManager from "./src/utils/database/database.js";
import { initializeMageSchema } from "./server/db/mageSchema.js";
import { createMageRouter } from "./server/routes/mage.js";
import { createMcpRouter } from "./server/routes/mcp.js";
import { createAdminAccountsRouter } from "./server/routes/adminAccounts.js";
import { createSharingRouter } from "./server/routes/sharing.js";
import { createBudgetHouseholdRouter } from "./server/routes/budgetHousehold.js";
import { createBudgetBackupsRouter } from "./server/routes/budgetBackups.js";
import {
  createFailureLimiter,
  createRateLimiter,
} from "./server/lib/rateLimit.js";
import { createSecurityHeaders } from "./server/lib/securityHeaders.js";
import { staticCacheControl } from "./server/lib/staticCache.js";
import { applyHttpTimeouts } from "./server/lib/httpTimeouts.js";
import {
  isInContainer,
  isLoopbackOnlyTrustProxy,
  resolveTrustProxy,
} from "./server/lib/trustProxy.js";
import { resolveCorsPolicy } from "./server/lib/corsOrigins.js";
import { isBasicAuthExempt } from "./server/lib/basicAuth.js";
import {
  rejectUserMismatch,
  requireSession,
  resolveRequestUserId,
} from "./server/lib/session.js";
import { resolveRequestAuth } from "./server/services/sessionService.js";
import {
  resolveSetupAuth,
  SETUP_TOKEN_MIN_LENGTH,
} from "./server/lib/setupAuth.js";
import {
  createAccountToken,
  getAccount,
  needsSetup,
  resetAccountSecurity,
} from "./server/services/accountService.js";
import {
  getUserSecret,
  migrateLegacyUserSecrets,
  migrateUserSettingsSecrets,
  sanitizeUserSettings,
} from "./server/services/userSecretsService.js";
import {
  migrateLegacyBoursoCredentials,
  purgeBoursoPasswordSecrets,
  sanitizeBoursoConnectorMetadata,
} from "./server/services/boursoSidecarService.js";

// En local, `.env` est chargé par Vite pour le frontend ; on fait de même pour
// le backend afin que PORT, APP_URL, BASIC_AUTH_* ou DATABASE_PATH soient
// cohérents. En production (`npm run start:prod`), `.env.production` est lu en
// premier et prime sur `.env`, sans écraser une variable déjà définie par le
// shell. Docker injecte déjà les variables via `env_file`.
const loadDotEnvFile = (fileName) => {
  const envFile = path.resolve(process.cwd(), fileName);
  if (typeof process.loadEnvFile === "function" && fs.existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
};
if (process.env.NODE_ENV === "production") loadDotEnvFile(".env.production");
loadDotEnvFile(".env");

const app = express();
const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || "127.0.0.1";
const APP_URL = (process.env.APP_URL || "https://localhost:5173").replace(/\/+$/, "");
const SERVE_STATIC =
  process.env.SERVE_STATIC === "true" || process.env.NODE_ENV === "production";
const DIST_DIR = path.resolve(process.cwd(), "dist");

// Derrière Caddy/Nginx/Traefik, les en-têtes X-Forwarded-* doivent être pris
// en compte uniquement depuis le proxy de confiance. En Docker Compose,
// TRUST_PROXY vaut l'adresse exacte de Caddy sur le réseau dédié ; un proxy
// sur l'hôte utilise 127.0.0.1 (ou loopback) lorsque MAGE tourne sans Docker,
// et l'adresse exacte de la passerelle du réseau Docker (pas 127.0.0.1) dans
// un conteneur. trust proxy = 1 reste accepté pour compatibilité mais ne doit
// pas être utilisé sur un réseau partagé.
const trustProxy = resolveTrustProxy(process.env);
if (
  process.env.NODE_ENV === "production" &&
  isInContainer() &&
  isLoopbackOnlyTrustProxy(trustProxy)
) {
  console.warn(
    "⚠️  TRUST_PROXY fait confiance à la boucle locale alors que MAGE tourne dans un conteneur. " +
      "Un proxy sur l'hôte arrive depuis la passerelle du réseau Docker, pas depuis 127.0.0.1. " +
      "Définissez TRUST_PROXY avec l'adresse exacte de la passerelle (voir docs/deployment.md, « Proxy sur l'hôte »).",
  );
}
if (trustProxy) {
  app.set("trust proxy", trustProxy);
}
app.disable("x-powered-by");

// En-têtes de sécurité appliqués à toutes les réponses (API et statique).
// La CSP est bloquante par défaut en production ; CSP_MODE=report-only permet
// de revenir temporairement à la collecte seule. Les réponses /api sont
// marquées no-store.
app.use(createSecurityHeaders());

// Middleware — CORS et CSRF : origine publique configurée (APP_URL,
// CORS_ORIGINS) et, hors production uniquement, origines locales (serveur
// Vite, tests). Les requêtes sans Origin (curl, clients natifs) restent
// autorisées.
const { isAllowedOrigin, origins: configuredOrigins } = resolveCorsPolicy(
  process.env,
);
app.use(
  cors({
    origin: (origin, callback) => callback(null, isAllowedOrigin(origin)),
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-Setup-Token",
      "X-CSRF-Token",
    ],
    maxAge: 600,
  }),
);

// Authentification HTTP Basic. Elle est obligatoire par défaut en production
// et protège aussi les fichiers statiques et l'API, pas seulement la page
// d'accueil. Exception ciblée : le manifeste et les icônes PWA restent publics
// pour que iOS crée l'icône de l'écran d'accueil (voir server/lib/basicAuth.js).
const BASIC_AUTH_USER = String(process.env.BASIC_AUTH_USER || "");
const BASIC_AUTH_PASSWORD = String(process.env.BASIC_AUTH_PASSWORD || "");
const authEnabled = Boolean(BASIC_AUTH_USER && BASIC_AUTH_PASSWORD);
// En production, l'authentification HTTP Basic est obligatoire par défaut.
// Un déploiement qui délègue explicitement cette protection à un reverse
// proxy authentifiant doit le dire avec REQUIRE_AUTH=false.
const requireAuth =
  process.env.REQUIRE_AUTH === "true" ||
  (process.env.NODE_ENV === "production" &&
    process.env.REQUIRE_AUTH !== "false");
const PLACEHOLDER_PASSWORD = "change-me-with-a-long-random-password";

if (BASIC_AUTH_PASSWORD === PLACEHOLDER_PASSWORD) {
  console.error(
    "❌ BASIC_AUTH_PASSWORD utilise encore la valeur d'exemple. " +
      "Choisissez un mot de passe unique avant de démarrer.",
  );
  process.exit(1);
}

if (requireAuth && !authEnabled) {
  console.error(
    "❌ REQUIRE_AUTH=true mais BASIC_AUTH_USER / BASIC_AUTH_PASSWORD ne sont pas définis.",
  );
  process.exit(1);
}
if (!authEnabled && process.env.NODE_ENV === "production") {
  console.warn(
    "⚠️  REQUIRE_AUTH=false : authentification applicative désactivée. " +
      "Un reverse proxy authentifiant (VPN, SSO, Basic Auth) doit impérativement protéger l'accès.",
  );
}

// Initialisation : un code d'installation est toujours requis pour créer le
// premier compte administrateur et pour la création de comptes par
// l'opérateur. AUTH_SETUP_TOKEN est utilisé s'il est assez long ; sinon un
// code aléatoire est généré et affiché au démarrage dans les journaux.
const SETUP_AUTH = resolveSetupAuth();
if (SETUP_AUTH.configured && !SETUP_AUTH.valid) {
  console.warn(
    `⚠️  AUTH_SETUP_TOKEN doit comporter au moins ${SETUP_TOKEN_MIN_LENGTH} caractères. ` +
      "Un code d'installation temporaire a été généré pour ce démarrage.",
  );
}
if (SETUP_AUTH.warning && (!SETUP_AUTH.configured || SETUP_AUTH.valid)) {
  console.warn(`⚠️  ${SETUP_AUTH.warning}`);
}
if (process.env.NODE_ENV === "production" && !process.env.APP_URL) {
  console.warn(
    "⚠️  APP_URL n'est pas défini : le retour OAuth utilisera https://localhost:5173. " +
      "Définissez APP_URL avec l'origine HTTPS publique.",
  );
}
if (
  process.env.NODE_ENV === "production" &&
  !process.env.ENABLE_BANKING_REDIRECT_URI &&
  !process.env.ENABLEBANKING_REDIRECT_URI
) {
  console.warn(
    "⚠️  ENABLE_BANKING_REDIRECT_URI n'est pas défini : la configuration stockée en base sera utilisée. " +
      "En production, définissez l'URL HTTPS exacte de callback.",
  );
}

const safeEqual = (left, right) => {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const positiveInteger = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};
// Bride les échecs HTTP Basic par IP : 10 échecs par défaut sur 15 minutes,
// puis 429 avec Retry-After jusqu'à la fin de la fenêtre. Les requêtes avec un
// en-tête absent ne sont pas comptées (invite du navigateur), seuls les
// identifiants fournis et invalides le sont.
const basicAuthFailures = createFailureLimiter({
  windowMs: positiveInteger(
    process.env.BASIC_AUTH_FAILURE_WINDOW_MS,
    15 * 60 * 1000,
  ),
  max: positiveInteger(process.env.BASIC_AUTH_MAX_FAILURES, 10),
  keyPrefix: "basic-auth",
});

if (authEnabled) {
  app.use((req, res, next) => {
    if (isBasicAuthExempt(req)) return next();

    const failureState = basicAuthFailures.check(req);
    if (failureState.blocked) {
      res.set("Retry-After", String(failureState.retryAfter));
      return res.status(429).send("Trop de tentatives. Réessayez plus tard.");
    }

    const header = String(req.headers.authorization || "");
    if (!header.startsWith("Basic ")) {
      res.set("WWW-Authenticate", 'Basic realm="MAGE", charset="UTF-8"');
      return res.status(401).send("Authentification requise");
    }

    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    const user = separator >= 0 ? decoded.slice(0, separator) : "";
    const password = separator >= 0 ? decoded.slice(separator + 1) : "";
    if (safeEqual(user, BASIC_AUTH_USER) && safeEqual(password, BASIC_AUTH_PASSWORD)) {
      basicAuthFailures.reset(req);
      return next();
    }

    basicAuthFailures.recordFailure(req);
    res.set("WWW-Authenticate", 'Basic realm="MAGE", charset="UTF-8"');
    return res.status(401).send("Identifiants invalides");
  });
}

// Protection CSRF : les navigateurs envoient Origin, Referer et Sec-Fetch-Site
// sur les requêtes mutantes. Une origine ou un référent inconnu est refusé
// avant même de lire le corps ; un navigateur cross-site est refusé même sans
// Origin. Les clients non navigateurs sans en-tête restent acceptés avec
// SameSite=Lax et le cookie HttpOnly.
app.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") {
    return next();
  }
  // Les points d'entrée OAuth2/MCP utilisent un code PKCE ou un jeton Bearer,
  // jamais le cookie de session : un client externe peut donc les appeler
  // depuis une autre origine sans être bloqué par le contrôle CSRF.
  const pathname = String(req.path || "").toLowerCase();
  if (
    pathname === "/api/mcp" ||
    pathname === "/api/oauth2/token" ||
    pathname === "/api/oauth2/revoke" ||
    pathname === "/api/oauth2/register"
  ) {
    return next();
  }
  if (req.headers["sec-fetch-site"] === "cross-site") {
    return res.status(403).json({
      error: "Origin not allowed",
      code: "CSRF_BLOCKED",
    });
  }
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({
      error: "Origin not allowed",
      code: "CSRF_BLOCKED",
    });
  }
  if (!origin && req.headers.referer) {
    try {
      const refererOrigin = new URL(String(req.headers.referer)).origin;
      if (!isAllowedOrigin(refererOrigin)) {
        return res.status(403).json({
          error: "Origin not allowed",
          code: "CSRF_BLOCKED",
        });
      }
    } catch {
      return res.status(403).json({
        error: "Origin not allowed",
        code: "CSRF_BLOCKED",
      });
    }
  }
  return next();
});

// Initialiser la base de données
const dbManager = DatabaseManager.getInstance();
dbManager.initializeTables();

// Tables additives du patrimoine connecté (connecteurs, immobilier, prêts…).
// Aucune table historique n'est modifiée : la logique CSV/budget/épargne reste
// strictement inchangée.
initializeMageSchema(dbManager.getDatabase());

// Récupération administrateur : si MAGE_ADMIN_RECOVERY_USER est défini, un
// lien de réinitialisation à usage unique est généré au démarrage et écrit
// uniquement dans les journaux du serveur. La 2FA et les sessions du compte
// sont révoquées au passage.
const recoveryUser = String(process.env.MAGE_ADMIN_RECOVERY_USER || "").trim();
if (recoveryUser) {
  const recoveryDb = dbManager.getDatabase();
  const recoveryAccount = getAccount(recoveryDb, recoveryUser);
  if (recoveryAccount) {
    resetAccountSecurity(recoveryDb, recoveryAccount.username);
    const token = createAccountToken(recoveryDb, {
      username: recoveryAccount.username,
      purpose: "password_reset",
      createdBy: "recovery",
    });
    console.warn(
      `[RÉCUPÉRATION ADMIN] Lien de réinitialisation pour ${recoveryAccount.username} : ` +
        `${APP_URL}/activate/${token.token} (valable 24 h, usage unique).`,
    );
  } else {
    console.warn(
      `[RÉCUPÉRATION ADMIN] Compte introuvable : ${recoveryUser}`,
    );
  }
}

// Sessions serveur : toutes les routes /api sont protégées, sauf les routes
// d'authentification, le callback bancaire (navigation OAuth) et la santé.
const PUBLIC_AUTH_PATHS = new Set([
  "/api/mage/auth/status",
  "/api/mage/auth/accounts",
  "/api/mage/auth/setup",
  "/api/mage/auth/activate",
  "/api/mage/auth/verify",
  "/api/mage/auth/mfa/verify",
  "/api/mage/auth/me",
  "/api/mage/auth/logout",
  "/api/mage/setup/status",
  "/api/mage/setup/admin",
  "/api/mage/auth/oidc/login",
  "/api/mage/auth/oidc/callback",
  "/api/oidc/status",
  "/api/oidc/login",
  "/api/oidc/callback",
  "/api/mcp",
  "/api/oauth2/token",
  "/api/oauth2/revoke",
  "/api/oauth2/register",
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/.well-known/openid-configuration",
]);

// Express route les chemins sans tenir compte de la casse : le contrôle de
// session et la liste blanche doivent donc comparer le chemin normalisé.
// `/api/test` n'est pas public et exige une session.
const normalizedRequestPath = (req) => String(req.path || "").toLowerCase();

const SETUP_PUBLIC_PATHS = new Set([
  "/api/mage/setup/status",
  "/api/mage/setup/admin",
]);

const isPublicApiRequest = (req) => {
  const pathname = normalizedRequestPath(req);
  if (pathname === "/api/health" || pathname === "/api/csp-report") return true;
  if (pathname.startsWith("/api/health/") || pathname === "/healthz") return true;
  if (PUBLIC_AUTH_PATHS.has(pathname)) return true;
  if (pathname.startsWith("/api/mage/auth/account-token/")) return true;
  if (pathname.startsWith("/.well-known/")) return true;
  if (
    req.method === "GET" &&
    pathname === "/api/mage/connections/enable-banking/callback"
  ) {
    return true;
  }
  return false;
};

// Avant la création du premier compte, seules les routes d'initialisation et
// de santé répondent. Toute autre route API renvoie 503 SETUP_REQUIRED.
app.use((req, res, next) => {
  if (req.method === "OPTIONS") return next();
  const pathname = normalizedRequestPath(req);
  if (!pathname.startsWith("/api/")) return next();
  if (!needsSetup(dbManager.getDatabase())) return next();
  if (pathname === "/api/health" || pathname === "/api/csp-report") return next();
  if (SETUP_PUBLIC_PATHS.has(pathname)) return next();
  return res.status(503).json({
    error:
      "Première initialisation requise : créez le compte administrateur.",
    code: "SETUP_REQUIRED",
  });
});

app.use((req, res, next) => {
  // Attache la session même sur les routes publiques (/auth/me, logout…).
  // La session serveur et la version d'identifiants font foi : une session
  // révoquée, expirée ou un profil supprimé invalide immédiatement le cookie.
  // Un cookie Remember Me valide recrée une session avec rotation ; un jeton
  // déjà utilisé révoque toute la famille (détection de vol).
  resolveRequestAuth(dbManager.getDatabase(), req, res);
  next();
});

app.use((req, res, next) => {
  if (req.method === "OPTIONS") return next();
  if (!normalizedRequestPath(req).startsWith("/api/")) return next();
  if (isPublicApiRequest(req)) return next();
  return requireSession(req, res, next);
});
// Le corps JSON n'est analysé qu'après le contrôle de session sur les routes
// protégées : une requête non authentifiée ne peut pas faire parser 10 Mo.
//
// Les routes d'authentification et la collecte de rapports CSP n'ont besoin
// que d'un petit corps : on leur applique un parseur limité à 64 Ko avant le
// parseur général. body-parser ignore un corps déjà analysé.
const authBodyParser = express.json({ limit: "64kb" });
app.use("/api/mage/auth", authBodyParser);
const cspReportParser = express.json({
  limit: "64kb",
  type: [
    "application/json",
    "application/csp-report",
    "application/reports+json",
  ],
});
app.use("/api/csp-report", cspReportParser);
// Les routes d'intégration OAuth2/MCP sont publiques (Bearer/PKCE) : borner
// leur corps JSON à 64 Ko avant le parseur général de 10 Mo.
for (const integrationPath of [
  "/api/mcp",
  "/api/oauth2/register",
  "/api/oauth2/token",
  "/api/oauth2/revoke",
]) {
  app.use(integrationPath, authBodyParser);
}
app.use(express.json({ limit: "10mb" }));
app.use(rejectUserMismatch);

// Endpoint de santé pour Docker/Caddy et les vérifications de déploiement.
// Volontairement accessible sans authentification.
app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "mage",
    uptime: Math.round(process.uptime()),
    static: SERVE_STATIC,
  });
});
app.get("/healthz", (req, res) => res.status(200).send("ok"));

// Collecte des violations CSP. Endpoint public : les rapports navigateur ne
// portent pas de cookie. Le corps est borné à 64 Ko et n'est jamais renvoyé.
const cspReportLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: "csp-report",
});
app.post("/api/csp-report", cspReportLimiter, (req, res) => {
  try {
    const payload = req.body?.["csp-report"] ?? req.body;
    const summary = Array.isArray(payload) ? payload[0] : payload;
    if (summary && typeof summary === "object") {
      const line = JSON.stringify(summary).slice(0, 2000);
      console.warn(`[CSP] ${line}`);
    }
  } catch {
    // Un rapport mal formé ne doit jamais faire échouer l'endpoint.
  }
  res.status(204).end();
});

// ===== PERSISTANCE DE SECOURS SUR DISQUE (DOUBLE PROTECTION) =====
const DATA_DIR = path.join(process.cwd(), "data");
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Sécurité : n'accepte que des noms de fichiers simples, confinés dans DATA_DIR.
// Empêche toute traversée de chemin via userId ou nom de fichier.
const DATA_DIR_RESOLVED = path.resolve(DATA_DIR);
const resolveBackupPath = (filename) => {
  if (typeof filename !== "string" || !/^[A-Za-z0-9_.-]+\.json$/.test(filename)) {
    return null;
  }
  const filepath = path.resolve(DATA_DIR_RESOLVED, filename);
  if (!filepath.startsWith(DATA_DIR_RESOLVED + path.sep)) return null;
  return filepath;
};

const writeDiskBackup = (filename, data) => {
  try {
    const filepath = resolveBackupPath(filename);
    if (!filepath) {
      console.warn(`⚠️ Nom de backup disque refusé: ${filename}`);
      return;
    }
    fs.writeFileSync(filepath, JSON.stringify(data, null, 2), {
      encoding: "utf-8",
      mode: 0o600,
    });
    try {
      fs.chmodSync(filepath, 0o600);
    } catch {}
  } catch (err) {
    console.error(`⚠️ Erreur écriture backup disque ${filename}:`, err);
  }
};

const deleteDiskBackup = (filename) => {
  try {
    const filepath = resolveBackupPath(filename);
    if (filepath && fs.existsSync(filepath)) {
      fs.unlinkSync(filepath);
    }
  } catch (err) {
    console.error(`⚠️ Erreur suppression backup disque ${filename}:`, err);
  }
};

const readDiskBackup = (filename) => {
  try {
    const filepath = resolveBackupPath(filename);
    if (filepath && fs.existsSync(filepath)) {
      const content = fs.readFileSync(filepath, "utf-8");
      return JSON.parse(content);
    }
  } catch (err) {
    console.error(`⚠️ Erreur lecture backup disque ${filename}:`, err);
  }
  return null;
};

// Les données personnelles (DB, WAL, miroirs JSON, clés) ne doivent pas être
// lisibles par les autres comptes système de la machine.
const hardenFileMode = (filepath, mode) => {
  try {
    if (fs.existsSync(filepath)) fs.chmodSync(filepath, mode);
  } catch (error) {
    console.warn(`⚠️ Impossible de durcir ${filepath}: ${error.message}`);
  }
};

const hardenDataPermissions = () => {
  hardenFileMode(DATA_DIR, 0o700);
  const dbPath = dbManager.dbPath;
  hardenFileMode(dbPath, 0o600);
  hardenFileMode(`${dbPath}-wal`, 0o600);
  hardenFileMode(`${dbPath}-shm`, 0o600);
  hardenFileMode(`${dbPath}-journal`, 0o600);
  try {
    for (const filename of fs.readdirSync(DATA_DIR)) {
      if (filename.endsWith(".json") || filename.startsWith(".mage")) {
        hardenFileMode(path.join(DATA_DIR, filename), 0o600);
      }
    }
  } catch {}
  const backupsDir = path.join(process.cwd(), "backups");
  try {
    if (fs.existsSync(backupsDir)) {
      hardenFileMode(backupsDir, 0o700);
      for (const filename of fs.readdirSync(backupsDir)) {
        const filepath = path.join(backupsDir, filename);
        try {
          if (fs.statSync(filepath).isFile()) hardenFileMode(filepath, 0o600);
        } catch {}
      }
    }
  } catch {}
};

hardenDataPermissions();
migrateLegacyUserSecrets(dbManager.getDatabase(), DATA_DIR);
const boursoMigrated = migrateLegacyBoursoCredentials(
  dbManager.getDatabase(),
);
const boursoMetadataSanitized = sanitizeBoursoConnectorMetadata(
  dbManager.getDatabase(),
);
const boursoPasswordsPurged = purgeBoursoPasswordSecrets(
  dbManager.getDatabase(),
);
if (boursoMigrated || boursoMetadataSanitized || boursoPasswordsPurged) {
  console.log(
    `🔐 Identifiant BoursoBank conservé, mot de passe supprimé du coffre.`,
  );
}
hardenDataPermissions();

// Routes existantes
app.get("/api/test", (req, res) => {
  res.json({
    message: "MAGE API server is running!",
    timestamp: new Date().toISOString(),
    database: "SQLite initialized",
  });
});

// Proxy Binance API : les clés sont lues dans le coffre chiffré du profil.
app.post("/api/binance/account", async (req, res) => {
  const userId = req.sessionUser;
  const apiKey = getUserSecret(dbManager.getDatabase(), userId, "binanceApiKey");
  const apiSecret = getUserSecret(
    dbManager.getDatabase(),
    userId,
    "binanceSecretKey",
  );
  if (!apiKey || !apiSecret) {
    return res.status(400).json({
      error:
        "Clés Binance non configurées. Enregistrez-les dans les paramètres.",
      code: "BINANCE_KEYS_MISSING",
    });
  }

  const timestamp = Date.now();
  const recvWindow = 5000;
  const queryString = `timestamp=${timestamp}&recvWindow=${recvWindow}`;
  const signature = crypto
    .createHmac("sha256", apiSecret)
    .update(queryString)
    .digest("hex");
  const url = `https://api.binance.com/api/v3/account?${queryString}&signature=${signature}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { "X-MBX-APIKEY": apiKey },
    });
    const data = await response.json();
    if (!response.ok) return res.status(response.status).json(data);
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const getOpenSeaApiKey = (req) =>
  getUserSecret(dbManager.getDatabase(), req.sessionUser, "openSeaApiKey");

const requireOpenSeaApiKey = (req, res) => {
  const apiKey = getOpenSeaApiKey(req);
  if (!apiKey) {
    res.status(400).json({
      error:
        "Clé API OpenSea non configurée. Renseignez-la dans les paramètres.",
      code: "OPENSEA_KEY_MISSING",
    });
    return null;
  }
  return apiKey;
};

// Proxy OpenSea API pour les NFTs
app.get("/api/opensea/nfts/:address", async (req, res) => {
  const { address } = req.params;
  const apiKey = requireOpenSeaApiKey(req, res);
  if (!apiKey) return;

  try {
    console.log(`🔍 [Server] Récupération des NFTs OpenSea pour ${address}...`);

    // Utiliser l'API v2 d'OpenSea
    const url = `https://api.opensea.io/api/v2/chain/ethereum/account/${address}/nfts?limit=50`;

    const response = await fetch(url, {
      headers: {
        "X-API-KEY": apiKey,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(
        `OpenSea API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json();

    console.log(
      `✅ [Server] ${data.nfts?.length || 0} NFTs trouvés pour ${address}`,
    );

    res.json(data);
  } catch (error) {
    console.error(`❌ [Server] Erreur OpenSea pour ${address}:`, error);
    res.status(500).json({ error: error.message });
  }
});

// Proxy OpenSea API pour la valeur d'un NFT spécifique
app.get("/api/opensea/nft/:contract/:tokenId", async (req, res) => {
  const { contract, tokenId } = req.params;
  const apiKey = requireOpenSeaApiKey(req, res);
  if (!apiKey) return;

  try {
    console.log(
      `🔍 [Server] Récupération de la valeur NFT ${contract}/${tokenId}...`,
    );

    // Utiliser l'API v2 d'OpenSea pour un NFT spécifique
    const url = `https://api.opensea.io/api/v2/chain/ethereum/contract/${contract}/nfts/${tokenId}`;

    const response = await fetch(url, {
      headers: {
        "X-API-KEY": apiKey,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(
        `OpenSea API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json();

    console.log(`✅ [Server] Valeur NFT récupérée pour ${contract}/${tokenId}`);

    res.json(data);
  } catch (error) {
    console.error(
      `❌ [Server] Erreur OpenSea pour ${contract}/${tokenId}:`,
      error,
    );
    res.status(500).json({ error: error.message });
  }
});

// Proxy OpenSea API pour le floor price d'une collection
app.get("/api/opensea/collection/:collection/floor", async (req, res) => {
  const { collection } = req.params;
  const apiKey = requireOpenSeaApiKey(req, res);
  if (!apiKey) return;

  try {
    console.log(
      `🔍 [Server] Récupération du floor price pour la collection ${collection}...`,
    );

    // Utiliser l'API v2 d'OpenSea pour les statistiques de collection
    const url = `https://api.opensea.io/api/v2/collections/${collection}/stats`;

    const response = await fetch(url, {
      headers: {
        "X-API-KEY": apiKey,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(
        `OpenSea API error: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json();

    console.log(
      `✅ [Server] Floor price récupéré pour ${collection}: ${
        data.total?.floor_price !== undefined ? data.total.floor_price : "N/A"
      }`,
    );

    res.json(data);
  } catch (error) {
    console.error(
      `❌ [Server] Erreur OpenSea pour la collection ${collection}:`,
      error,
    );
    res.status(500).json({ error: error.message });
  }
});

// ===== NOUVELLES ROUTES POUR LA BASE DE DONNÉES =====

// Statistiques de la base de données
app.get("/api/database/stats", (req, res) => {
  try {
    const stats = dbManager.getDatabaseStats();
    // Ne pas exposer le chemin absolu du fichier SQLite au navigateur.
    res.json({
      ...stats,
      databasePath: path.basename(stats.databasePath || ""),
    });
  } catch (error) {
    console.error("Error getting database stats:", error);
    res.status(500).json({ error: "Failed to get database stats" });
  }
});

// ===== BANQUE / IMPORT CSV =====

// GET /api/database/bank-csv - Lister les CSV uploadés
app.get("/api/database/bank-csv", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const section = req.query.section || null;
    // Ne pas renvoyer le contenu complet dans la liste
    const uploads = dbManager.getAllBankCsvUploadsMeta(userId, section);
    res.json(uploads);
  } catch (error) {
    console.error("Error getting bank csv uploads:", error);
    res.status(500).json({ error: "Failed to get bank csv uploads" });
  }
});

// POST /api/database/bank-csv - Créer un upload CSV
app.post("/api/database/bank-csv", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.body?.user_id ?? req.body?.userId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const id = dbManager.createBankCsvUpload({ ...req.body, user_id: userId });
    res.json({ id, message: "Bank CSV upload created successfully" });
  } catch (error) {
    console.error("Error creating bank csv upload:", error);
    res.status(500).json({ error: "Failed to create bank csv upload" });
  }
});

// GET /api/database/bank-csv/:id - Récupérer un upload CSV
app.get("/api/database/bank-csv/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const upload = dbManager.getBankCsvUploadById(id, userId);
    if (!upload) return res.status(404).json({ error: "Upload not found" });
    res.json(upload);
  } catch (error) {
    console.error("Error getting bank csv upload:", error);
    res.status(500).json({ error: "Failed to get bank csv upload" });
  }
});

// DELETE /api/database/bank-csv/:id - Supprimer un upload CSV
app.delete("/api/database/bank-csv/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const success = dbManager.deleteBankCsvUpload(id, userId);
    if (success) return res.json({ message: "Upload deleted successfully" });
    res.status(404).json({ error: "Upload not found" });
  } catch (error) {
    console.error("Error deleting bank csv upload:", error);
    res.status(500).json({ error: "Failed to delete bank csv upload" });
  }
});

// PUT /api/database/bank-csv/:id - Mettre à jour un upload CSV (content / filename)
app.put("/api/database/bank-csv/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id || req.body.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const { filename, content, size_bytes } = req.body || {};

    const success = dbManager.updateBankCsvUpload(id, userId, {
      filename,
      content,
      size_bytes,
    });

    if (success) return res.json({ message: "Upload updated successfully" });
    res.status(404).json({ error: "Upload not found" });
  } catch (error) {
    console.error("Error updating bank csv upload:", error);
    res.status(500).json({ error: "Failed to update bank csv upload" });
  }
});

// ===== GESTION TRICOUNT / BUDGET =====

// GET /api/database/tricount/data - Récupérer toutes les données Tricount (dépenses, revenus, configs)
app.get("/api/database/tricount/data", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    // Lecture strictement non destructive : une base vide ne doit jamais
    // ressusciter automatiquement des données supprimées depuis un miroir
    // disque. Les sauvegardes restent disponibles pour une restauration
    // manuelle et explicite.
    const expenses = dbManager.getAllTricountExpenses(userId) || [];
    const incomes = dbManager.getAllTricountIncomes(userId) || [];
    const configs = dbManager.getAllTricountConfigs(userId) || {};
    const tombstones = dbManager.getTricountTombstones(userId);
    const revision = dbManager.getBudgetScopeRevision(userId);
    res.json({ expenses, incomes, configs, ...tombstones, revision });
  } catch (error) {
    console.error("Error fetching tricount data:", error);
    res.status(500).json({ error: "Failed to fetch tricount data" });
  }
});

// POST /api/database/tricount/sync - Synchroniser les dépenses, revenus et configs
app.post("/api/database/tricount/sync", (req, res) => {
  try {
    const {
      expenses,
      incomes,
      configs,
      deletedExpenseIds,
      deletedIncomeIds,
      userId: rawUserId,
    } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    let expCount = 0;
    let incCount = 0;
    let confCount = 0;
    let deletedExpenseCount = 0;
    let deletedIncomeCount = 0;

    const cleanExpenses = Array.isArray(expenses) ? expenses : [];

    if (cleanExpenses.length > 0) {
      expCount = dbManager.saveTricountExpensesBatch(cleanExpenses, userId);
    }
    if (Array.isArray(incomes) && incomes.length > 0) {
      incCount = dbManager.saveTricountIncomesBatch(incomes, userId);
    }
    const cleanConfigs = { ...(configs || {}) };

    if (cleanConfigs && typeof cleanConfigs === "object") {
      for (const month of Object.keys(cleanConfigs)) {
        const cfg = cleanConfigs[month];
        if (cfg) {
          dbManager.saveTricountConfig(cfg, userId);
          confCount++;
        }
      }
    }

    // Tombstones : une suppression locale (même hors ligne) gagne toujours
    // contre une résurrection par un autre appareil.
    for (const id of Array.isArray(deletedExpenseIds) ? deletedExpenseIds : []) {
      if (typeof id === "string" && id.trim()) {
        if (dbManager.deleteTricountExpense(id.trim(), userId)) {
          deletedExpenseCount++;
        }
      }
    }
    for (const id of Array.isArray(deletedIncomeIds) ? deletedIncomeIds : []) {
      if (typeof id === "string" && id.trim()) {
        if (dbManager.deleteTricountIncome(id.trim(), userId)) {
          deletedIncomeCount++;
        }
      }
    }

    // Sauvegarde de sécurité miroir immédiate sur disque en JSON pour tous les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: cleanExpenses,
        incomes: incomes || [],
        configs: cleanConfigs,
        updatedAt: new Date().toISOString(),
      });
    }

    res.json({
      success: true,
      message: "Tricount data synced successfully",
      saved: { expenses: expCount, incomes: incCount, configs: confCount },
      deleted: {
        expenses: deletedExpenseCount,
        incomes: deletedIncomeCount,
      },
      stats: { expenses: expCount, incomes: incCount, configs: confCount },
    });
  } catch (error) {
    console.error("Error syncing tricount data:", error);
    res.status(500).json({ error: "Failed to sync tricount data" });
  }
});

// POST /api/database/tricount/expenses - Sauvegarder une dépense
app.post("/api/database/tricount/expenses", (req, res) => {
  try {
    const { expense, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    if (!expense) return res.status(400).json({ error: "Expense data required" });
    const id = dbManager.saveTricountExpense(expense, userId);
    // Rafraîchir backup disque pour les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    const allExpenses = dbManager.getAllTricountExpenses(userId);
    const allIncomes = dbManager.getAllTricountIncomes(userId);
    const configs = dbManager.getAllTricountConfigs(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: allExpenses,
        incomes: allIncomes,
        configs,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ success: true, id });
  } catch (error) {
    console.error("Error saving tricount expense:", error);
    res.status(500).json({ error: "Failed to save tricount expense" });
  }
});

// DELETE /api/database/tricount/expenses/:id - Supprimer une dépense
app.delete("/api/database/tricount/expenses/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    const success = dbManager.deleteTricountExpense(id, userId);
    // Rafraîchir backup disque pour les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    const allExpenses = dbManager.getAllTricountExpenses(userId);
    const allIncomes = dbManager.getAllTricountIncomes(userId);
    const configs = dbManager.getAllTricountConfigs(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: allExpenses,
        incomes: allIncomes,
        configs,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ success });
  } catch (error) {
    console.error("Error deleting tricount expense:", error);
    res.status(500).json({ error: "Failed to delete tricount expense" });
  }
});

// POST /api/database/tricount/incomes - Sauvegarder un revenu
app.post("/api/database/tricount/incomes", (req, res) => {
  try {
    const { income, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    if (!income) return res.status(400).json({ error: "Income data required" });
    const id = dbManager.saveTricountIncome(income, userId);
    // Rafraîchir backup disque pour les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    const allExpenses = dbManager.getAllTricountExpenses(userId);
    const allIncomes = dbManager.getAllTricountIncomes(userId);
    const configs = dbManager.getAllTricountConfigs(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: allExpenses,
        incomes: allIncomes,
        configs,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ success: true, id });
  } catch (error) {
    console.error("Error saving tricount income:", error);
    res.status(500).json({ error: "Failed to save tricount income" });
  }
});

// DELETE /api/database/tricount/incomes/:id - Supprimer un revenu
app.delete("/api/database/tricount/incomes/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    const success = dbManager.deleteTricountIncome(id, userId);
    // Rafraîchir backup disque pour les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    const allExpenses = dbManager.getAllTricountExpenses(userId);
    const allIncomes = dbManager.getAllTricountIncomes(userId);
    const configs = dbManager.getAllTricountConfigs(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: allExpenses,
        incomes: allIncomes,
        configs,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ success });
  } catch (error) {
    console.error("Error deleting tricount income:", error);
    res.status(500).json({ error: "Failed to delete tricount income" });
  }
});

// POST /api/database/tricount/configs - Sauvegarder la config mensuelle
app.post("/api/database/tricount/configs", (req, res) => {
  try {
    const { config, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    if (!config) return res.status(400).json({ error: "Config data required" });
    const id = dbManager.saveTricountConfig(config, userId);
    // Rafraîchir backup disque pour les membres du foyer
    const members = dbManager.getBudgetMirrorIds(userId);
    const allExpenses = dbManager.getAllTricountExpenses(userId);
    const allIncomes = dbManager.getAllTricountIncomes(userId);
    const configs = dbManager.getAllTricountConfigs(userId);
    for (const m of members) {
      writeDiskBackup(`tricount_${m}.json`, {
        expenses: allExpenses,
        incomes: allIncomes,
        configs,
        updatedAt: new Date().toISOString(),
      });
    }
    res.json({ success: true, id });
  } catch (error) {
    console.error("Error saving tricount config:", error);
    res.status(500).json({ error: "Failed to save tricount config" });
  }
});

// ===== GESTION PLAN D'ÉPARGNE & STRATÉGIE (SQLITE + DISQUE) =====

// Refuse une écriture Budget issue d'un client dont la révision connue ne
// correspond plus à celle de l'espace (restauration de sauvegarde effectuée
// ailleurs). Avant toute restauration, la révision est nulle et aucun en-tête
// n'est exigé : les anciens clients et les tests restent compatibles.
const rejectStaleBudgetRevision = (req, res, userId) => {
  let currentRevision = null;
  try {
    currentRevision = dbManager.getBudgetScopeRevision(userId);
  } catch {
    currentRevision = null;
  }
  if (!currentRevision) return false;
  const header = req.get("x-mage-budget-revision");
  const raw =
    header != null
      ? header
      : req.body?.expectedRevision ?? req.body?.baseRevision;
  const expected = raw == null ? "" : String(raw).trim();
  if (expected === currentRevision) return false;
  res.status(409).json({
    error:
      "Le budget a été restauré ou modifié sur un autre appareil. Rechargez les données avant de sauvegarder.",
    code: "BUDGET_REVISION_CONFLICT",
    revision: currentRevision,
  });
  return true;
};

// Vérifie qu'un client qui écrit dans un foyer explicite en est toujours membre.
// Sans en-tête (mode solo ou ancien client), le serveur utilise le scope du compte.
const rejectStaleBudgetHouseholdScope = (req, res, userId) => {
  const raw = req.get("x-mage-budget-household");
  if (raw == null) return false;
  const householdId = String(raw).trim();
  const clean = /^[A-Za-z0-9_-]{1,100}$/.test(householdId) ? householdId : "";
  let membership = null;
  try {
    membership =
      typeof dbManager.getBudgetHouseholdMembership === "function"
        ? dbManager.getBudgetHouseholdMembership(userId)
        : null;
  } catch {
    membership = null;
  }
  if (!clean || !membership || membership.household_id !== clean) {
    res.status(409).json({
      error:
        "Foyer Budget & Stratégie inactif pour ce compte. Rechargez avant de sauvegarder.",
    });
    return true;
  }
  return false;
};

// GET /api/database/savings/strategy - Récupérer la stratégie d'épargne
app.get("/api/database/savings/strategy", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    let strategy = dbManager.getSavingsStrategy(userId);
    if (!strategy) {
      const members = dbManager.getBudgetMirrorIds(userId);
      for (const m of members) {
        strategy = readDiskBackup(`savings_strategy_${m}.json`);
        if (strategy) {
          dbManager.saveSavingsStrategy(userId, strategy);
          break;
        }
      }
    }
    res.json({
      strategy,
      revision: dbManager.getBudgetScopeRevision(userId),
    });
  } catch (error) {
    console.error("Error fetching savings strategy:", error);
    res.status(500).json({ error: "Failed to fetch savings strategy" });
  }
});

// POST /api/database/savings/strategy - Sauvegarder la stratégie d'épargne
app.post("/api/database/savings/strategy", (req, res) => {
  try {
    const { strategy, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (!strategy) return res.status(400).json({ error: "Strategy data required" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    dbManager.saveSavingsStrategy(userId, strategy);
    const members = dbManager.getBudgetMirrorIds(userId);
    for (const m of members) {
      writeDiskBackup(`savings_strategy_${m}.json`, strategy);
    }
    res.json({ success: true, message: "Savings strategy saved successfully" });
  } catch (error) {
    console.error("Error saving savings strategy:", error);
    res.status(500).json({ error: "Failed to save savings strategy" });
  }
});

// GET /api/database/savings/monthly - Récupérer les stratégies mensuelles
app.get("/api/database/savings/monthly", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    let strategies = dbManager.getAllSavingsMonthlyStrategies(userId);
    if (!strategies || Object.keys(strategies).length === 0) {
      const members = dbManager.getBudgetMirrorIds(userId);
      for (const m of members) {
        strategies = readDiskBackup(`savings_monthly_${m}.json`) || {};
        if (Object.keys(strategies).length > 0) {
          dbManager.saveAllSavingsMonthlyStrategies(userId, strategies);
          break;
        }
      }
    }
    res.json({
      strategies,
      revision: dbManager.getBudgetScopeRevision(userId),
    });
  } catch (error) {
    console.error("Error fetching monthly savings strategies:", error);
    res.status(500).json({ error: "Failed to fetch monthly savings strategies" });
  }
});

// POST /api/database/savings/monthly - Sauvegarder la stratégie d'un mois spécifique
app.post("/api/database/savings/monthly", (req, res) => {
  try {
    const { month, strategy, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (!month || !strategy) return res.status(400).json({ error: "Month and strategy required" });
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    dbManager.saveSavingsStrategyForMonth(userId, month, strategy);
    const all = dbManager.getAllSavingsMonthlyStrategies(userId);
    const members = dbManager.getBudgetMirrorIds(userId);
    for (const m of members) {
      writeDiskBackup(`savings_monthly_${m}.json`, all);
    }
    res.json({ success: true, message: `Monthly strategy for ${month} saved successfully` });
  } catch (error) {
    console.error("Error saving monthly strategy:", error);
    res.status(500).json({ error: "Failed to save monthly strategy" });
  }
});

// POST /api/database/savings/monthly/batch - Sauvegarder l'ensemble des stratégies mensuelles
app.post("/api/database/savings/monthly/batch", (req, res) => {
  try {
    const { strategies, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (!strategies || typeof strategies !== "object") {
      return res.status(400).json({ error: "Strategies map required" });
    }
    if (rejectStaleBudgetHouseholdScope(req, res, userId)) return;
    if (rejectStaleBudgetRevision(req, res, userId)) return;
    dbManager.saveAllSavingsMonthlyStrategies(userId, strategies);
    const members = dbManager.getBudgetMirrorIds(userId);
    for (const m of members) {
      writeDiskBackup(`savings_monthly_${m}.json`, strategies);
    }
    res.json({ success: true, message: "Batch monthly strategies saved successfully" });
  } catch (error) {
    console.error("Error saving batch monthly strategies:", error);
    res.status(500).json({ error: "Failed to save batch monthly strategies" });
  }
});

// ===== GESTION DES PARAMÈTRES UTILISATEUR (SQLITE + DISQUE) =====

// GET /api/database/user-settings - Récupérer les paramètres utilisateur
app.get("/api/database/user-settings", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    let settings = dbManager.getUserSettings(userId);
    if (!settings) {
      settings = readDiskBackup(`user_settings_${userId}.json`);
    }
    settings = migrateUserSettingsSecrets(
      dbManager.getDatabase(),
      userId,
      settings,
    );
    if (settings) {
      dbManager.saveUserSettings(userId, settings);
      writeDiskBackup(`user_settings_${userId}.json`, settings);
    }
    res.json({ settings: sanitizeUserSettings(settings) });
  } catch (error) {
    console.error("Error fetching user settings:", error);
    res.status(500).json({ error: "Failed to fetch user settings" });
  }
});

// POST /api/database/user-settings - Sauvegarder les paramètres utilisateur
app.post("/api/database/user-settings", (req, res) => {
  try {
    const { settings, userId: rawUserId } = req.body || {};
    const userId = resolveRequestUserId(req, rawUserId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    if (!settings) return res.status(400).json({ error: "Settings required" });
    const sanitized = migrateUserSettingsSecrets(
      dbManager.getDatabase(),
      userId,
      settings,
    );
    dbManager.saveUserSettings(userId, sanitized);
    writeDiskBackup(`user_settings_${userId}.json`, sanitized);
    res.json({ success: true, message: "User settings saved successfully" });
  } catch (error) {
    console.error("Error saving user settings:", error);
    res.status(500).json({ error: "Failed to save user settings" });
  }
});

// ===== GESTION DES WALLETS =====

// GET /api/database/wallets - Récupérer tous les wallets
app.get("/api/database/wallets", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const wallets = dbManager.getAllWallets(userId);

    // Ajouter les assets et NFTs pour chaque wallet
    const walletsWithAssets = wallets.map((wallet) => {
      const assets = dbManager.getWalletAssets(wallet.id);
      const nfts = dbManager.getWalletNFTs(wallet.id);
      return {
        ...wallet,
        assets,
        nfts,
      };
    });

    res.json(walletsWithAssets);
  } catch (error) {
    console.error("Error getting wallets:", error);
    res.status(500).json({ error: "Failed to get wallets" });
  }
});

// POST /api/database/wallets - Créer un wallet
app.post("/api/database/wallets", (req, res) => {
  try {
    const userId = resolveRequestUserId(req, req.body?.user_id ?? req.body?.userId);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const { assets, nfts, ...walletData } = req.body;
    const walletId = dbManager.createWallet({ ...walletData, user_id: userId });

    // Ajouter les assets du wallet
    if (assets && Array.isArray(assets)) {
      assets.forEach((asset) => {
        dbManager.createWalletAsset({
          ...asset,
          wallet_id: walletId,
        });
      });
    }

    // Ajouter les NFTs du wallet
    if (nfts && Array.isArray(nfts)) {
      nfts.forEach((nft, index) => {
        try {
          dbManager.createWalletNFT({
            ...nft,
            wallet_id: walletId,
          });
        } catch (nftError) {
          console.error(`Erreur NFT ${index + 1}:`, nftError.message);
        }
      });
    }

    res.json({ id: walletId, message: "Wallet created successfully" });
  } catch (error) {
    console.error("❌ Error creating wallet:", error);
    res.status(500).json({ error: "Failed to create wallet" });
  }
});

// PUT /api/database/wallets/:id - Mettre à jour un wallet
app.put("/api/database/wallets/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(
      req,
      req.body?.user_id ?? req.body?.userId ?? req.query.user_id,
    );
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const { assets, nfts, ...walletData } = req.body;

    // Vérification d'appartenance : un 404 évite de révéler l'existence d'un
    // wallet appartenant à un autre profil.
    const existing = dbManager.getWalletById(id);
    if (!existing || existing.user_id !== userId) {
      return res.status(404).json({ error: "Wallet not found" });
    }
    dbManager.updateWallet(id, { ...walletData, user_id: userId }, userId);

    // Supprimer les anciens assets et NFTs
    dbManager.deleteWalletAssets(id, userId);
    dbManager.deleteWalletNFTs(id, userId);

    // Ajouter les nouveaux assets
    if (assets && Array.isArray(assets)) {
      assets.forEach((asset) => {
        dbManager.createWalletAsset({
          ...asset,
          wallet_id: id,
        });
      });
    }

    // Ajouter les nouveaux NFTs
    if (nfts && Array.isArray(nfts)) {
      nfts.forEach((nft) => {
        dbManager.createWalletNFT({
          ...nft,
          wallet_id: id,
        });
      });
    }

    res.json({ message: "Wallet updated successfully" });
  } catch (error) {
    console.error("Error updating wallet:", error);
    res.status(500).json({ error: "Failed to update wallet" });
  }
});

// DELETE /api/database/wallets/:id - Supprimer un wallet
app.delete("/api/database/wallets/:id", (req, res) => {
  try {
    const { id } = req.params;
    const userId = resolveRequestUserId(req, req.query.user_id);
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const existing = dbManager.getWalletById(id);
    if (!existing || existing.user_id !== userId) {
      return res.status(404).json({ error: "Wallet not found" });
    }

    // Supprimer les assets et NFTs du wallet
    dbManager.deleteWalletAssets(id, userId);
    dbManager.deleteWalletNFTs(id, userId);

    // Supprimer le wallet
    const success = dbManager.deleteWallet(id, userId);

    if (success) {
      res.json({ message: "Wallet deleted successfully" });
    } else {
      res.status(404).json({ error: "Wallet not found" });
    }
  } catch (error) {
    console.error("Error deleting wallet:", error);
    res.status(500).json({ error: "Failed to delete wallet" });
  }
});

// PUT /api/database/wallets/:id/assets/:index/visibility - Mettre à jour la visibilité d'un asset
app.put("/api/database/wallets/:id/assets/:index/visibility", (req, res) => {
  try {
    const { id, index } = req.params;
    const { isHidden } = req.body;
    const userId = resolveRequestUserId(
      req,
      req.body?.user_id ?? req.body?.userId ?? req.query.user_id,
    );
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const wallet = dbManager.getWalletById(id);
    if (!wallet || wallet.user_id !== userId) {
      return res.status(404).json({ error: "Wallet not found" });
    }

    const assets = dbManager.getWalletAssets(id);
    if (assets[index]) {
      const success = dbManager.updateWalletAssetVisibility(
        assets[index].id,
        isHidden,
        userId,
      );

      if (success) {
        res.json({ message: "Asset visibility updated successfully" });
      } else {
        res.status(404).json({ error: "Asset not found" });
      }
    } else {
      res.status(404).json({ error: "Asset not found" });
    }
  } catch (error) {
    console.error("Error updating asset visibility:", error);
    res.status(500).json({ error: "Failed to update asset visibility" });
  }
});

// PUT /api/database/wallets/:id/nfts/:index/visibility - Mettre à jour la visibilité d'un NFT
app.put("/api/database/wallets/:id/nfts/:index/visibility", (req, res) => {
  try {
    const { id, index } = req.params;
    const { isHidden } = req.body;
    const userId = resolveRequestUserId(
      req,
      req.body?.user_id ?? req.body?.userId ?? req.query.user_id,
    );
    if (!userId)
      return res.status(400).json({ error: "user_id invalide" });
    const wallet = dbManager.getWalletById(id);
    if (!wallet || wallet.user_id !== userId) {
      return res.status(404).json({ error: "Wallet not found" });
    }

    const nftIndex = Number.parseInt(index, 10);
    const nfts = dbManager.getWalletNFTs(id);
    if (Number.isNaN(nftIndex) || !nfts[nftIndex]) {
      return res.status(404).json({ error: "NFT not found" });
    }

    const success = dbManager.updateWalletNFTVisibility(
      nfts[nftIndex].id,
      isHidden,
      userId,
    );

    if (success) {
      res.json({ message: "NFT visibility updated successfully" });
    } else {
      res.status(404).json({ error: "NFT not found" });
    }
  } catch (error) {
    console.error("Error updating NFT visibility:", error);
    res.status(500).json({ error: "Failed to update NFT visibility" });
  }
});

// Taux de change (FX)
app.get("/api/fx/rates", (req, res) => {
  res.redirect(307, "/api/mage/fx/rates");
});

// ===== PATRIMOINE CONNECTÉ (connecteurs, immobilier, prêts, marché) =====
// Intégrations : jetons d'API avec portées, OAuth2 pour MCP, endpoint MCP
// Streamable HTTP (lecture et écriture selon les portées) et SSO OIDC.

// Rafraîchit les miroirs disque d'un espace Budget après restauration d'une
// sauvegarde interne (les lectures d'épargne retombent sur ces miroirs si la
// base est vide).
const refreshBudgetDiskMirrors = (scopeId, payload) => {
  const cleanScope = String(scopeId || "").trim();
  if (!cleanScope) return;
  writeDiskBackup(`tricount_${cleanScope}.json`, {
    expenses: payload?.expenses || [],
    incomes: payload?.incomes || [],
    configs: payload?.configs || {},
    updatedAt: new Date().toISOString(),
  });
  if (payload?.savingsStrategy) {
    writeDiskBackup(
      `savings_strategy_${cleanScope}.json`,
      payload.savingsStrategy,
    );
  } else {
    deleteDiskBackup(`savings_strategy_${cleanScope}.json`);
  }
  writeDiskBackup(
    `savings_monthly_${cleanScope}.json`,
    payload?.monthlyStrategies || {},
  );
};

app.use(
  createMcpRouter({
    db: dbManager.getDatabase(),
    env: process.env,
    appUrl: APP_URL,
    onBudgetRestored: refreshBudgetDiskMirrors,
  }),
);

app.use(
  "/api/mage/admin",
  createAdminAccountsRouter({ db: dbManager.getDatabase() }),
);

app.use(
  "/api/mage",
  createBudgetHouseholdRouter({ db: dbManager.getDatabase() }),
);

app.use(
  "/api/mage",
  createBudgetBackupsRouter({
    db: dbManager.getDatabase(),
    onRestored: refreshBudgetDiskMirrors,
  }),
);

app.use(
  "/api/mage",
  createSharingRouter({ db: dbManager.getDatabase() }),
);

app.use(
  "/api/mage",
  createMageRouter({
    db: dbManager.getDatabase(),
    enableBankingBaseUrl:
      process.env.ENABLE_BANKING_BASE_URL ||
      process.env.ENABLEBANKING_BASE_URL ||
      null,
    setupAuth: SETUP_AUTH,
    // Les tests créent de nombreux profils éphémères dans un serveur unique :
    // on relève les seuils pour éviter des 429 de bruit, sans toucher aux
    // limites de production.
    authRateLimits:
      process.env.NODE_ENV === "test"
        ? {
            authMax: 10_000,
            authIpMax: 100_000,
            statusMax: 100_000,
          }
        : {},
  }),
);

// Toute route /api non trouvée doit renvoyer du JSON, jamais index.html.
app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found" });
});

// En production, Express sert le build Vite et l'API sur la même origine.
// C'est ce qui permet d'utiliser des URLs relatives côté navigateur et
// d'éviter les problèmes de CORS/mixed-content sur mobile.
const indexHtmlPath = path.join(DIST_DIR, "index.html");
const isProduction = process.env.NODE_ENV === "production";
if (SERVE_STATIC && fs.existsSync(indexHtmlPath)) {
  app.use(
    express.static(DIST_DIR, {
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader(
          "Cache-Control",
          staticCacheControl(path.relative(DIST_DIR, filePath), {
            production: isProduction,
          }),
        );
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path === "/api" || req.path.startsWith("/api/")) return next();
    res.setHeader(
      "Cache-Control",
      staticCacheControl("index.html", { production: isProduction }),
    );
    return res.sendFile(indexHtmlPath, { cacheControl: false });
  });
  console.log(`🖥️  Frontend servi depuis ${DIST_DIR}`);
} else if (SERVE_STATIC) {
  console.warn(
    `⚠️  SERVE_STATIC activé mais ${indexHtmlPath} est absent. Lancez \`npm run build\`.`,
  );
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  // Erreurs du parseur JSON : 413 pour un corps trop volumineux, 400 pour un
  // JSON invalide. Sans cela, le client recevrait une erreur 500 opaque.
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: "Corps de requête trop volumineux" });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: "JSON invalide" });
  }
  console.error("Erreur serveur non gérée:", err);
  return res.status(500).json({ error: "Internal server error" });
});

const server = app.listen(PORT, HOST, () => {
  const displayHost = HOST === "0.0.0.0" ? "localhost" : HOST;
  console.log(`🚀 Server running on http://${displayHost}:${PORT}`);
  console.log(`📊 Database: SQLite initialized`);
  console.log(`🌐 APP_URL: ${APP_URL}`);
  console.log(
    `🔐 Authentification applicative: ${authEnabled ? "activée" : "désactivée"}`,
  );
  if (needsSetup(dbManager.getDatabase())) {
    console.log(
      "🧑 Première initialisation : ouvrez l'application et créez le compte administrateur.",
    );
    if (SETUP_AUTH.source === "env") {
      console.log("🔑 Code d'installation : défini par AUTH_SETUP_TOKEN.");
    } else if (SETUP_AUTH.token) {
      console.log(`🔑 Code d'installation : ${SETUP_AUTH.token}`);
    } else if (!SETUP_AUTH.valid) {
      console.log(
        `❌ Initialisation impossible : AUTH_SETUP_TOKEN doit comporter au moins ${SETUP_TOKEN_MIN_LENGTH} caractères.`,
      );
    }
  } else {
    console.log("🧑 Comptes : initialisation terminée.");
  }
  console.log(
    `🔒 CORS: ${
      process.env.NODE_ENV === "production"
        ? "origines configurées uniquement"
        : "origines locales"
    }${
      configuredOrigins.size
        ? ` + ${Array.from(configuredOrigins).join(", ")}`
        : ""
    }`,
  );
});
applyHttpTimeouts(server);
