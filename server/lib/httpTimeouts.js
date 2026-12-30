// Délais HTTP explicites du serveur Node. Ils complètent ceux de Caddy :
// Caddy coupe les en-têtes lents avant Node (read_header 10s < 15s) et ferme
// les connexions inactives avant son keepAliveTimeout (idle 60s < 65s), ce qui
// évite qu'une connexion keep-alive réutilisée par le proxy soit fermée par
// Node pendant l'envoi d'une requête.
export const HTTP_TIMEOUTS = Object.freeze({
  headersTimeoutMs: 15_000,
  requestTimeoutMs: 30_000,
  keepAliveTimeoutMs: 65_000,
});

export const applyHttpTimeouts = (server, timeouts = HTTP_TIMEOUTS) => {
  server.headersTimeout = timeouts.headersTimeoutMs;
  server.requestTimeout = timeouts.requestTimeoutMs;
  server.keepAliveTimeout = timeouts.keepAliveTimeoutMs;
  return server;
};
