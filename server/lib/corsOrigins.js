// Origines autorisées par le middleware CORS et le contrôle CSRF.
//
// Hors production (développement, tests), les origines locales
// (`localhost` / `127.0.0.1`, quel que soit le port) sont autorisées pour
// faciliter le serveur Vite et les tests. En production, seules `APP_URL`
// (s'il est défini explicitement) et les origines de `CORS_ORIGINS` le sont.
// Une requête sans en-tête `Origin` (curl, client natif) reste autorisée.

export const LOCAL_ORIGIN_PATTERN =
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
export const DEFAULT_DEV_APP_URL = "https://localhost:5173";

const normalizeOrigin = (value) =>
  String(value || "").trim().replace(/\/+$/, "");

export const resolveConfiguredOrigins = (env = process.env) => {
  const origins = new Set();
  const appUrl = normalizeOrigin(env.APP_URL);
  if (appUrl) {
    origins.add(appUrl);
  } else if (env.NODE_ENV !== "production") {
    origins.add(DEFAULT_DEV_APP_URL);
  }
  for (const entry of String(env.CORS_ORIGINS || "").split(",")) {
    const origin = normalizeOrigin(entry);
    if (origin) origins.add(origin);
  }
  return origins;
};

export const resolveCorsPolicy = (env = process.env) => {
  const origins = resolveConfiguredOrigins(env);
  const allowLocalhost = env.NODE_ENV !== "production";
  const isAllowedOrigin = (origin) => {
    if (!origin) return true;
    const candidate = String(origin).trim();
    if (!candidate) return true;
    return (
      origins.has(candidate) ||
      (allowLocalhost && LOCAL_ORIGIN_PATTERN.test(candidate))
    );
  };
  return { origins, isAllowedOrigin };
};

export const createCorsOriginChecker = (env = process.env) =>
  resolveCorsPolicy(env).isAllowedOrigin;
