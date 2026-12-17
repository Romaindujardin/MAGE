// Arithmétique décimale exacte côté serveur (montants en centimes entiers).
// Même contrat que src/utils/decimal.ts, sans dépendance externe.

const pow10 = (exponent) => 10n ** BigInt(exponent);

const parseDecimal = (value) => {
  let raw;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Montant invalide");
    raw = Object.is(value, -0) ? "0" : value.toString();
  } else if (typeof value === "string") {
    raw = value.trim();
    if (!raw) throw new Error("Montant invalide");
  } else {
    throw new Error("Montant invalide");
  }
  const match =
    /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw);
  if (!match) throw new Error("Montant invalide");
  const intPart = match[2] || "";
  const fracPart = match[3] ?? match[4] ?? "";
  const exponent = match[5] ? Number(match[5]) : 0;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 1000) {
    throw new Error("Montant hors limites");
  }
  return {
    sign: match[1] === "-" ? -1n : 1n,
    digits: BigInt(`${intPart}${fracPart}` || "0"),
    scaleShift: exponent - fracPart.length,
  };
};

const scaledToBigInt = (value, decimals) => {
  const { sign, digits, scaleShift } = parseDecimal(value);
  const shift = scaleShift + decimals;
  if (shift >= 0) return sign * digits * pow10(shift);
  const divisor = pow10(-shift);
  let quotient = digits / divisor;
  const remainder = digits % divisor;
  if (remainder * 2n >= divisor) quotient += 1n;
  return sign * quotient;
};

export const toCents = (value) => scaledToBigInt(value, 2);

export const fromCents = (cents) => {
  const value = BigInt(cents);
  if (value === 0n) return 0;
  return Number(value) / 100;
};

export const roundToCents = (value) => fromCents(toCents(value));

export const sumCents = (values) =>
  values.reduce((total, value) => total + toCents(value), 0n);

export const roundDivide = (numerator, denominator) => {
  if (denominator === 0n) throw new Error("Division par zéro");
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNumerator = numerator < 0n ? -numerator : numerator;
  const absDenominator = denominator < 0n ? -denominator : denominator;
  const quotient = absNumerator / absDenominator;
  const remainder = absNumerator % absDenominator;
  const rounded = remainder * 2n >= absDenominator ? quotient + 1n : quotient;
  if (rounded === 0n) return 0n;
  return negative ? -rounded : rounded;
};

export const mulRatioCents = (cents, numerator, denominator) =>
  roundDivide(cents * numerator, denominator);

export const percentOfCents = (cents, percent) => {
  const hundredthsOfPercent = toCents(percent);
  return roundDivide(cents * hundredthsOfPercent, 10000n);
};

export const allocateCents = (totalCents, weights) => {
  if (weights.length === 0) return [];
  const normalized = weights.map((weight) => {
    const value = typeof weight === "bigint" ? weight : toCents(weight);
    if (value < 0n) throw new Error("Poids négatif interdit");
    return value;
  });
  let sumWeights = normalized.reduce((sum, weight) => sum + weight, 0n);
  let effective = normalized;
  if (sumWeights === 0n) {
    effective = normalized.map(() => 1n);
    sumWeights = BigInt(effective.length);
  }
  const negative = totalCents < 0n;
  const absoluteTotal = negative ? -totalCents : totalCents;
  const shares = [];
  const remainders = [];
  let distributed = 0n;
  for (let index = 0; index < effective.length; index += 1) {
    const weight = effective[index];
    const product = absoluteTotal * weight;
    const base = product / sumWeights;
    shares.push(base);
    remainders.push({ index, remainder: product % sumWeights });
    distributed += base;
  }
  let remaining = absoluteTotal - distributed;
  remainders.sort((a, b) => {
    if (a.remainder === b.remainder) return a.index - b.index;
    return a.remainder > b.remainder ? -1 : 1;
  });
  let cursor = 0;
  while (remaining > 0n) {
    const target = remainders[cursor % remainders.length];
    shares[target.index] += 1n;
    remaining -= 1n;
    cursor += 1;
  }
  return negative ? shares.map((share) => -share) : shares;
};

export const addCents = (left, right) => left + right;
export const subCents = (left, right) => left - right;
export const compareCents = (left, right) =>
  left === right ? 0 : left < right ? -1 : 1;

export const formatCents = (cents, { locale = "fr-FR", currency = "EUR" } = {}) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    fromCents(cents),
  );

export default {
  toCents,
  fromCents,
  roundToCents,
  sumCents,
  roundDivide,
  mulRatioCents,
  percentOfCents,
  allocateCents,
  addCents,
  subCents,
  compareCents,
  formatCents,
};
