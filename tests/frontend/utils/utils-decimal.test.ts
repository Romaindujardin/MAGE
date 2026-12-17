import { describe, expect, it } from "vitest";
import {
  addCents,
  allocateCents,
  compareCents,
  formatCents,
  fromCents,
  mulRatioCents,
  percentOfCents,
  roundDivide,
  roundToCents,
  subCents,
  sumCents,
  toCents,
} from "../../../src/utils/decimal";

describe("decimal", () => {
  it("convertit les euros en centimes sans erreur flottante", () => {
    expect(toCents(19.99)).toBe(1999n);
    expect(toCents("19.99")).toBe(1999n);
    expect(toCents("0.005")).toBe(1n);
    expect(toCents("0.004")).toBe(0n);
    expect(toCents("1e3")).toBe(100000n);
    expect(toCents("-12.345")).toBe(-1235n);
    expect(toCents(-0)).toBe(0n);
    expect(toCents("+3.2")).toBe(320n);
    expect(toCents(".5")).toBe(50n);
    expect(toCents("12.")).toBe(1200n);
  });

  it("rejette les montants invalides et hors limites", () => {
    expect(() => toCents("")).toThrow("Montant invalide");
    expect(() => toCents("abc")).toThrow("Montant invalide");
    expect(() => toCents(Number.NaN)).toThrow("Montant invalide");
    expect(() => toCents(Number.POSITIVE_INFINITY)).toThrow("Montant invalide");
    expect(() => toCents("1e1001")).toThrow("Montant hors limites");
    expect(() => toCents(null as unknown as number)).toThrow("Montant invalide");
  });

  it("retourne des euros depuis des centimes", () => {
    expect(fromCents(0n)).toBe(0);
    expect(fromCents(1234n)).toBe(12.34);
    expect(fromCents(-50)).toBe(-0.5);
    expect(fromCents("999" as unknown as number)).toBe(9.99);
  });

  it("arrondit au centime le plus proche", () => {
    expect(roundToCents("10.005")).toBe(10.01);
    expect(roundToCents("10.004")).toBe(10);
    expect(roundToCents("-10.005")).toBe(-10.01);
  });

  it("additionne des montants en centimes", () => {
    expect(sumCents([0.1, 0.2, "0.3"])).toBe(60n);
    expect(sumCents([])).toBe(0n);
  });

  it("effectue des divisions entières arrondies au plus proche", () => {
    expect(roundDivide(10n, 4n)).toBe(3n);
    expect(roundDivide(10n, 3n)).toBe(3n);
    expect(roundDivide(11n, 4n)).toBe(3n);
    expect(roundDivide(-10n, 4n)).toBe(-3n);
    expect(roundDivide(10n, -4n)).toBe(-3n);
    expect(roundDivide(3n, 4n)).toBe(1n);
    expect(roundDivide(-0n, 5n)).toBe(0n);
    expect(() => roundDivide(1n, 0n)).toThrow("Division par zéro");
  });

  it("applique un ratio exact aux centimes", () => {
    expect(mulRatioCents(1000n, 1n, 3n)).toBe(333n);
    expect(mulRatioCents(1000n, 2n, 3n)).toBe(667n);
    expect(mulRatioCents(-1000n, 1n, 3n)).toBe(-333n);
  });

  it("calcule un pourcentage décimal exact", () => {
    expect(percentOfCents(10000n, 15.5)).toBe(1550n);
    expect(percentOfCents(333n, 50)).toBe(167n);
    expect(percentOfCents(0n, 20)).toBe(0n);
    expect(percentOfCents(1000n, "2.5")).toBe(25n);
  });

  it("répartit un montant sans perdre ni inventer de centime", () => {
    expect(allocateCents(100n, [1, 1, 1])).toEqual([34n, 33n, 33n]);
    expect(allocateCents(101n, ["40", "30", "30"])).toEqual([41n, 30n, 30n]);
    expect(allocateCents(0n, [1, 2])).toEqual([0n, 0n]);
    expect(allocateCents(10n, [])).toEqual([]);
  });

  it("répartit également quand tous les poids sont nuls", () => {
    expect(allocateCents(5n, [0, 0])).toEqual([3n, 2n]);
    expect(allocateCents(10n, [0n, 0n, 0n])).toEqual([4n, 3n, 3n]);
  });

  it("répartit les montants négatifs en conservant la somme", () => {
    const parts = allocateCents(-100n, [1, 1, 1]);
    expect(parts).toEqual([-34n, -33n, -33n]);
    expect(parts.reduce((s, p) => s + p, 0n)).toBe(-100n);
  });

  it("refuse les poids négatifs", () => {
    expect(() => allocateCents(100n, [1, -1])).toThrow("Poids négatif interdit");
  });

  it("fournit les opérations d'addition, soustraction et comparaison", () => {
    expect(addCents(100n, 50n)).toBe(150n);
    expect(subCents(100n, 150n)).toBe(-50n);
    expect(compareCents(1n, 1n)).toBe(0);
    expect(compareCents(1n, 2n)).toBe(-1);
    expect(compareCents(3n, 2n)).toBe(1);
  });

  it("formate les centimes en devise", () => {
    const formatted = formatCents(123456n);
    expect(formatted).toContain("1");
    expect(formatted).toContain("234");
    expect(formatted).toContain("€");
    expect(formatCents(0n, { locale: "en-US", currency: "USD" })).toContain("$");
  });
});
