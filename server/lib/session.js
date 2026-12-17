// Sessions serveur signées (HMAC-SHA256) pour l'authentification par profil.
//
// Le cookie de session est HttpOnly + SameSite=Lax. Le jeton contient
// l'identifiant de session (`sid`) : la présence de la session en base et son
// état (révoquée, expirée) fait foi. Un cookie « Remember Me » séparé porte
// un jeton rotatif à usage unique, stocké haché en base.
//
// La clé de signature est stockée dans data/.mage-session-secret (0600) ou
// fournie via MAGE_SESSION_SECRET.

import crypto from "crypto";
import fs from "fs";
import path from "path";

const COOKIE_NAME = "mage_session";
const REMEMBER_COOKIE_NAME = "mage_remember";
const SESSION_TTL_MS =
  Number(process.env.SESSION_TTL_MS) > 0
    ? Number(process.env.SESSION_TTL_MS)
    : 12 * 60 * 60 * 1000;
const REMEMBER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const USERNAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_FILE = path.join(process.cwd(), "data", ".mage-session-secret");

let cachedKey = null;

const deriveKey = (raw) => crypto.createHash("sha256").update(String(raw)).digest();

const loadKey = () => {
  if (cachedKey) return cachedKey;
  if (process.env.MAGE_SESSION_SECRET) {
    cachedKey = deriveKey(process.env.MAGE_SESSION_SECRET);
    return cachedKey;
  }
  try {
    if (fs.existsSync(KEY_FILE)) {
      const stored = fs.readFileSync(KEY_FILE, "utf8").trim();
      if (stored) {
        try {
          fs.chmodSync(KEY_FILE, 0o600);
        } catch {}
        cachedKey = deriveKey(stored);
        return cachedKey;
      }
    }
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true, mode: 0o700 });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(KEY_FILE, generated, { mode: 0o600 });
    try {
      fs.chmodSync(KEY_FILE, 0o600);
    } catch {}
    cachedKey = deriveKey(generated);
    return cachedKey;
  } catch (error) {
    throw new Error(
      `Impossible de charger la clé de session (${error.message}). ` +
        "Définissez MAGE_SESSION_SECRET.",
    );
  }
};

const base64url = (value) => Buffer.from(value).toString("base64url");

const sign = (body) =>
  crypto.createHmac("sha256", loadKey()).update(body).digest("base64url");

const createSignedToken = (payload) => {
  const body = base64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
};

const verifySignedToken = (token) => {
  if (typeof token !== "string") return null;
  const separator = token.lastIndexOf(".");
  if (separator <= 0) return null;
  const body = token.slice(0, separator);
  const signature = token.slice(separator + 1);
  if (!body || !signature) return null;

  let expected;
  try {
    expected = sign(body);
  } catch {
    return null;
  }
  const providedBuf = Buffer.from(signature);
  const expectedBuf = Buffer.from(expected);
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (
      !payload ||
      payload.v !== 1 ||
      !USERNAME_RE.test(String(payload.u || "")) ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
};

export const createSessionToken = (
  username,
  sessionVersion = 1,
  ttlMs = SESSION_TTL_MS,
  sessionId = null,
) => {
  const clean = String(username || "").trim();
  if (!USERNAME_RE.test(clean)) throw new Error("Nom d'utilisateur invalide");
  if (!sessionId || typeof sessionId !== "string") {
    throw new Error("Identifiant de session requis");
  }
  const now = Date.now();
  const payload = {
    v: 1,
    typ: "session",
    u: clean,
    sv: Math.max(1, Number(sessionVersion) || 1),
    sid: sessionId,
    iat: now,
    exp: now + Math.max(60_000, Number(ttlMs) || SESSION_TTL_MS),
  };
  return createSignedToken(payload);
};

export const verifySessionToken = (token) => {
  const payload = verifySignedToken(token);
  if (!payload || payload.typ !== "session") return null;
  if (typeof payload.sid !== "string" || !payload.sid) return null;
  return payload;
};

export const createMfaChallengeToken = (username, ttlMs = MFA_CHALLENGE_TTL_MS) => {
  const clean = String(username || "").trim();
  if (!USERNAME_RE.test(clean)) throw new Error("Nom d'utilisateur invalide");
  const now = Date.now();
  return createSignedToken({
    v: 1,
    typ: "mfa",
    u: clean,
    iat: now,
    exp: now + Math.max(30_000, Number(ttlMs) || MFA_CHALLENGE_TTL_MS),
  });
};

export const verifyMfaChallengeToken = (token) => {
  const payload = verifySignedToken(token);
  if (!payload || payload.typ !== "mfa") return null;
  return payload;
};

export const parseCookies = (header) => {
  const cookies = {};
  for (const part of String(header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {
      cookies[key] = part.slice(index + 1).trim();
    }
  }
  return cookies;
};

export const getCookieValue = (req, name) =>
  parseCookies(req?.headers?.cookie)[name] || null;

export const getSessionPayload = (req) => {
  try {
    const token = getCookieValue(req, COOKIE_NAME);
    return verifySessionToken(token);
  } catch {
    return null;
  }
};

export const getSessionUser = (req) => {
  try {
    const payload = getSessionPayload(req);
    if (!payload?.u) return null;
    return {
      username: payload.u,
      sessionVersion: Math.max(1, Number(payload.sv) || 1),
      sessionId: payload.sid,
    };
  } catch {
    return null;
  }
};

const isSecureRequest = (req) =>
  process.env.NODE_ENV === "production" || Boolean(req?.secure);

export const setSessionCookie = (
  req,
  res,
  username,
  sessionVersion = 1,
  { sessionId = null, ttlMs = SESSION_TTL_MS } = {},
) => {
  const effectiveTtl = Math.max(60_000, Number(ttlMs) || SESSION_TTL_MS);
  const token = createSessionToken(
    username,
    sessionVersion,
    effectiveTtl,
    sessionId,
  );
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    maxAge: effectiveTtl,
    path: "/",
  });
};

export const clearSessionCookie = (req, res) => {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    path: "/",
  });
};

export const getRememberCookieValue = (req) =>
  getCookieValue(req, REMEMBER_COOKIE_NAME);

export const setRememberCookie = (req, res, value, expiresAt) => {
  const expiresMs = new Date(expiresAt).getTime();
  const maxAge = Math.max(0, expiresMs - Date.now());
  res.cookie(REMEMBER_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    maxAge,
    path: "/",
  });
};

export const clearRememberCookie = (req, res) => {
  res.clearCookie(REMEMBER_COOKIE_NAME, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(req),
    path: "/",
  });
};

export const clearAuthCookies = (req, res) => {
  clearSessionCookie(req, res);
  clearRememberCookie(req, res);
};

export const requireSession = (req, res, next) => {
  // Le middleware amont peut avoir invalidé la session (profil supprimé) en
  // positionnant explicitement req.sessionUser à null.
  const session = Object.prototype.hasOwnProperty.call(req, "sessionUser")
    ? { username: req.sessionUser }
    : getSessionUser(req);
  const username = session?.username;
  if (!username) {
    return res.status(401).json({
      error: "Authentification requise",
      code: "AUTH_REQUIRED",
    });
  }
  req.sessionUser = username;
  return next();
};

const requestedUserIds = (req) =>
  [
    req.query?.user_id,
    req.query?.userId,
    req.body?.user_id,
    req.body?.userId,
  ].filter((value) => value != null && String(value).trim() !== "");

const requestedUserId = (req) => requestedUserIds(req)[0];

/**
 * Refuse toute requête qui tente d'agir sur un autre profil que celui de la
 * session. C'est une défense en profondeur : les routes utilisent ensuite
 * req.sessionUser comme source de vérité.
 */
export const rejectUserMismatch = (req, res, next) => {
  if (!req.sessionUser) return next();
  for (const requested of requestedUserIds(req)) {
    const candidate = String(requested).trim();
    // Une valeur syntaxiquement invalide doit produire un 400 métier, pas un
    // 403 : elle ne peut de toute façon désigner aucun profil existant.
    if (!USERNAME_RE.test(candidate)) continue;
    if (candidate !== req.sessionUser) {
      return res.status(403).json({
        error: "Accès interdit à ce profil",
        code: "USER_MISMATCH",
      });
    }
  }
  return next();
};

/**
 * Résout l'utilisateur effectif d'une requête en mode fail-closed : sans
 * session authentifiée, retourne toujours null, même si un user_id client
 * valide est fourni. Avec une session, la valeur client doit être absente ou
 * identique au profil de la session (le middleware ci-dessus renvoie déjà 403
 * en cas de divergence).
 */
export const resolveRequestUserId = (req, value) => {
  const sessionUser = req?.sessionUser;
  if (typeof sessionUser !== "string" || !USERNAME_RE.test(sessionUser)) {
    return null;
  }
  const raw = value ?? requestedUserId(req);
  if (raw == null || String(raw).trim() === "") return sessionUser;
  const candidate = String(raw).trim();
  if (!USERNAME_RE.test(candidate) || candidate !== sessionUser) return null;
  return sessionUser;
};

export const sessionCookieName = COOKIE_NAME;
export const rememberCookieName = REMEMBER_COOKIE_NAME;
export const SESSION_TTL = SESSION_TTL_MS;
export const REMEMBER_TTL = REMEMBER_TTL_MS;
export const MFA_CHALLENGE_TTL = MFA_CHALLENGE_TTL_MS;
