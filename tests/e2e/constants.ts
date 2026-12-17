// Constantes partagées par la configuration Playwright, le serveur e2e et les
// helpers de test : un seul endroit définit le port, l'hôte et le jeton.
export const E2E_HOST = "127.0.0.1";
export const E2E_PORT = 4317;
export const BASE_URL = `http://${E2E_HOST}:${E2E_PORT}`;
export const E2E_SETUP_TOKEN =
  "e2e-setup-token-0123456789abcdef0123456789abcdef";
export const E2E_ADMIN_USER = "Romain";
export const E2E_DEFAULT_PASSWORD = "E2e-Password-123!";
