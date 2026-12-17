// Protection de l'initialisation (premier compte administrateur) et de la
// création de comptes par l'opérateur (`/auth/setup`).
//
// Un code d'installation est toujours exigé :
//   - `AUTH_SETUP_TOKEN` s'il est défini et assez long (16 caractères min.) ;
//   - sinon un code aléatoire est généré au démarrage et affiché dans les
//     journaux du serveur. Il n'est jamais renvoyé par l'API.
//
// Le code est comparé en temps constant, même lorsque les chaînes n'ont pas
// la même longueur.

import crypto from "crypto";

export const SETUP_TOKEN_MIN_LENGTH = 16;

const normalizeToken = (value) => String(value || "").trim();

export const generateInstallationCode = () =>
  crypto.randomBytes(12).toString("base64url");

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ generate?: boolean }} options
 */
export function resolveSetupAuth(env = process.env, { generate = true } = {}) {
  const configuredToken = normalizeToken(env.AUTH_SETUP_TOKEN);
  const configured = configuredToken.length > 0;
  const valid = !configured || configuredToken.length >= SETUP_TOKEN_MIN_LENGTH;

  if (valid && configured) {
    return {
      token: configuredToken,
      configured: true,
      valid: true,
      source: "env",
      required: true,
      enabled: true,
      warning: null,
    };
  }

  const generated = generate ? generateInstallationCode() : "";
  if (configured && !valid) {
    return {
      token: generated,
      configured: true,
      valid: false,
      source: "generated",
      required: true,
      enabled: Boolean(generated),
      warning: `AUTH_SETUP_TOKEN doit comporter au moins ${SETUP_TOKEN_MIN_LENGTH} caractères : un code d'installation temporaire a été généré.`,
    };
  }

  return {
    token: generated,
    configured: false,
    valid: true,
    source: "generated",
    required: true,
    enabled: Boolean(generated),
    warning: null,
  };
}

/**
 * Compare le code fourni au code attendu en temps constant, même lorsque
 * les deux chaînes n'ont pas la même longueur.
 */
export function setupTokenMatches(provided, expected) {
  const expectedToken = normalizeToken(expected);
  if (!expectedToken) return false;
  const providedToken = normalizeToken(provided);
  const providedHash = crypto
    .createHash("sha256")
    .update(providedToken)
    .digest();
  const expectedHash = crypto
    .createHash("sha256")
    .update(expectedToken)
    .digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}
