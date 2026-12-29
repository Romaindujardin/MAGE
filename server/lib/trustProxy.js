// Résolution de la confiance accordée aux en-têtes X-Forwarded-*.
//
// `TRUST_PROXY` accepte :
//   - une adresse IP ou un sous-réseau précis (recommandé) : « 172.30.252.2 »
//     pour le Caddy du réseau dédié, « 127.0.0.1 » pour un proxy sur l'hôte ;
//   - une liste séparée par des virgules, comprise par Express ;
//   - « loopback » pour les seules boucles locales ;
//   - un nombre de sauts (« 1 ») ou « true », à éviter sur un réseau partagé ;
//   - « false » (ou « 0 ») pour désactiver toute confiance.
//
// Sans valeur explicite, la production ne fait confiance qu'à la boucle locale
// (proxy sur l'hôte, Tailscale Serve) au lieu de trust proxy = 1.

export const parseTrustProxy = (raw) => {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  const lower = value.toLowerCase();
  if (["false", "0", "off", "no"].includes(lower)) return false;
  if (["true", "on", "yes"].includes(lower)) return 1;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
};

export const resolveTrustProxy = (env = process.env) => {
  const parsed = parseTrustProxy(env.TRUST_PROXY);
  if (parsed !== null) return parsed;
  return env.NODE_ENV === "production" ? "loopback" : false;
};

export default resolveTrustProxy;
