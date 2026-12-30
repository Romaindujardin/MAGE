// Politique de Cache-Control des fichiers statiques du build Vite.
// - /assets/* : noms hashés par Vite, cache long et immuable ;
// - index.html et manifest.webmanifest : revalidation à chaque visite pour
//   servir immédiatement une nouvelle version après déploiement ;
// - icônes, polices, favicons et autres fichiers publics : cache court avec
//   revalidation ;
// - hors production : aucun cache (max-age=0).
export const STATIC_CACHE_IMMUTABLE = "public, max-age=31536000, immutable";
export const STATIC_CACHE_REVALIDATE = "public, max-age=3600, must-revalidate";
export const STATIC_CACHE_NO_CACHE = "no-cache";
export const STATIC_CACHE_DEV = "public, max-age=0";

export const staticCacheControl = (
  relativePath,
  { production = true } = {},
) => {
  if (!production) return STATIC_CACHE_DEV;
  const normalized = String(relativePath || "")
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .toLowerCase();
  if (normalized === "index.html" || normalized === "manifest.webmanifest") {
    return STATIC_CACHE_NO_CACHE;
  }
  if (normalized.startsWith("assets/")) return STATIC_CACHE_IMMUTABLE;
  return STATIC_CACHE_REVALIDATE;
};
