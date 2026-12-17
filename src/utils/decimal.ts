// Arithmétique décimale exacte pour les montants en euros.
//
// Les montants sont convertis en centimes entiers (BigInt) avant tout calcul.
// Aucune multiplication/division flottante n'intervient dans les additions, les
// pourcentages ou les répartitions : l'arrondi est explicite au centime.

export type MoneyInput = number | string;

const pow10 = (exponent: number): bigint => 10n ** BigInt(exponent);

const parseDecimal = (
  value: MoneyInput,
): { sign: bigint; digits: bigint; scaleShift: number } => {
  let raw: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("Montant invalide");
    }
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
  const digits = BigInt(`${intPart}${fracPart}` || "0");
  return {
    sign: match[1] === "-" ? -1n : 1n,
    digits,
    scaleShift: exponent - fracPart.length,
  };
};

const scaledToBigInt = (value: MoneyInput, decimals: number): bigint => {
  const { sign, digits, scaleShift } = parseDecimal(value);
  const shift = scaleShift + decimals;
  if (shift >= 0) {
    return sign * digits * pow10(shift);
  }
  const divisor = pow10(-shift);
  let quotient = digits / divisor;
  const remainder = digits % divisor;
  if (remainder * 2n >= divisor) quotient += 1n;
  return sign * quotient;
};

/** Convertit un montant en euros en centimes entiers, arrondi au centime. */
export const toCents = (value: MoneyInput): bigint =>
  scaledToBigInt(value, 2);

/** Convertit des centimes entiers en nombre d'euros (pour l'API/JSON). */
export const fromCents = (cents: bigint | number): number => {
  const value = BigInt(cents);
  if (value === 0n) return 0;
  return Number(value) / 100;
};

/** Arrondit un montant au centime le plus proche. */
export const roundToCents = (value: MoneyInput): number =>
  fromCents(toCents(value));

export const sumCents = (values: MoneyInput[]): bigint =>
  values.reduce((total, value) => total + toCents(value), 0n);

/** Division entière arrondie au plus proche, demi-centime vers l'extérieur. */
export const roundDivide = (numerator: bigint, denominator: bigint): bigint => {
  if (denominator === 0n) {
    throw new Error("Division par zéro");
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const absNumerator = numerator < 0n ? -numerator : numerator;
  const absDenominator = denominator < 0n ? -denominator : denominator;
  const quotient = absNumerator / absDenominator;
  const remainder = absNumerator % absDenominator;
  const rounded = remainder * 2n >= absDenominator ? quotient + 1n : quotient;
  if (rounded === 0n) return 0n;
  return negative ? -rounded : rounded;
};

/** Applique un ratio exact (numérateur / dénominateur) à des centimes. */
export const mulRatioCents = (
  cents: bigint,
  numerator: bigint,
  denominator: bigint,
): bigint => roundDivide(cents * numerator, denominator);

/** Applique un pourcentage décimal (ex. 15.5 pour 15,5 %) à des centimes. */
export const percentOfCents = (cents: bigint, percent: MoneyInput): bigint => {
  const hundredthsOfPercent = toCents(percent);
  return roundDivide(cents * hundredthsOfPercent, 10000n);
};

/**
 * Répartit un montant en centimes selon des poids positifs. Les centimes
 * restants après division entière sont attribués aux plus grands restes
 * (méthode des plus forts restes), sans jamais perdre ni inventer un centime.
 */
export const allocateCents = (
  totalCents: bigint,
  weights: Array<MoneyInput | bigint>,
): bigint[] => {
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
  const shares: bigint[] = [];
  const remainders: Array<{ index: number; remainder: bigint }> = [];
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

export const addCents = (left: bigint, right: bigint): bigint => left + right;
export const subCents = (left: bigint, right: bigint): bigint => left - right;
export const compareCents = (left: bigint, right: bigint): number =>
  left === right ? 0 : left < right ? -1 : 1;

export const formatCents = (
  cents: bigint,
  { locale = "fr-FR", currency = "EUR" }: { locale?: string; currency?: string } = {},
): string =>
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
