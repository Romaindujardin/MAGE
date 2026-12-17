// Implémentation TOTP (RFC 6238) et codes de secours, sans dépendance externe.
// Secret base32, HMAC-SHA1, période de 30 s, 6 chiffres, fenêtre ±1 pas.
// La protection contre le rejeu est assurée par le compteur `counter` stocké
// côté serveur : un code déjà accepté ne peut pas servir une seconde fois.

import crypto from "crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const BASE32_LOOKUP = new Map(
  [...BASE32_ALPHABET].map((char, index) => [char, index]),
);

export const base32Encode = (buffer) => {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of Buffer.from(buffer)) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
};

export const base32Decode = (input) => {
  const clean = String(input || "")
    .toUpperCase()
    .replace(/[\s=-]/g, "");
  if (!clean || /[^A-Z2-7]/.test(clean)) {
    throw new Error("Secret base32 invalide");
  }
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of clean) {
    const index = BASE32_LOOKUP.get(char);
    if (index === undefined) throw new Error("Secret base32 invalide");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

export const generateTotpSecret = (bytes = 20) =>
  base32Encode(crypto.randomBytes(bytes));

const counterBuffer = (counter) => {
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  return buf;
};

export const hotp = (
  secret,
  counter,
  { digits = 6, algorithm = "sha1" } = {},
) => {
  const key = typeof secret === "string" ? base32Decode(secret) : secret;
  const hmac = crypto
    .createHmac(algorithm, key)
    .update(counterBuffer(Number(counter)))
    .digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, "0");
};

export const totp = (
  secret,
  { now = Date.now(), step = 30, digits = 6 } = {},
) => hotp(secret, Math.floor(now / 1000 / step), { digits });

export const verifyTotp = (
  secret,
  token,
  { now = Date.now(), step = 30, window = 1, lastUsedCounter = null } = {},
) => {
  const normalized = String(token ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(normalized)) return { valid: false, counter: null };
  const current = Math.floor(now / 1000 / step);
  let key;
  try {
    key = base32Decode(secret);
  } catch {
    return { valid: false, counter: null };
  }
  for (let delta = -window; delta <= window; delta += 1) {
    const counter = current + delta;
    if (counter < 0) continue;
    if (lastUsedCounter != null && counter <= Number(lastUsedCounter)) {
      continue;
    }
    const expected = hotp(key, counter);
    const a = Buffer.from(normalized);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { valid: true, counter };
    }
  }
  return { valid: false, counter: null };
};

export const buildOtpAuthUrl = ({
  username,
  secret,
  issuer = "MAGE",
  digits = 6,
  period = 30,
}) => {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(username)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
};

export const normalizeRecoveryCode = (code) =>
  String(code || "")
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, "");

export const hashRecoveryCode = (code, salt) =>
  crypto
    .createHash("sha256")
    .update(`${salt}:${normalizeRecoveryCode(code)}`)
    .digest("hex");

export const generateRecoveryCodes = (count = 10) => {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = base32Encode(crypto.randomBytes(7)).slice(0, 10);
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
};

export const timingSafeHashEqual = (leftHex, rightHex) => {
  if (!leftHex || !rightHex) return false;
  const left = Buffer.from(String(leftHex), "hex");
  const right = Buffer.from(String(rightHex), "hex");
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

export default {
  base32Encode,
  base32Decode,
  generateTotpSecret,
  hotp,
  totp,
  verifyTotp,
  buildOtpAuthUrl,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  hashRecoveryCode,
  timingSafeHashEqual,
};
