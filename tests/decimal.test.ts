import "./shims";
import { describe, expect, it } from "vitest";
import {
  allocateCents,
  compareCents,
  formatCents,
  fromCents,
  mulRatioCents,
  percentOfCents,
  roundDivide,
  roundToCents,
  sumCents,
  toCents,
} from "../src/utils/decimal";
import * as ServerDecimal from "../server/lib/decimal.js";

describe("décimal exact (frontend)", () => {
  it("convertit les euros en centimes entiers sans flottants", () => {
    expect(toCents("0.1")).toBe(10n);
    expect(toCents("0.2")).toBe(20n);
    expect(toCents(0.1) + toCents(0.2)).toBe(toCents("0.3"));
    expect(fromCents(30n)).toBe(0.3);
    expect(toCents("1234.56")).toBe(123456n);
  });

  it("arrondit explicitement au centime", () => {
    expect(roundToCents(33.333)).toBe(33.33);
    expect(roundToCents(33.336)).toBe(33.34);
    expect(roundToCents(1.005)).toBe(1.01);
    expect(roundToCents("2.675")).toBe(2.68);
    expect(roundToCents(-1.005)).toBe(-1.01);
    expect(roundToCents(0)).toBe(0);
  });

  it("refuse les montants invalides", () => {
    expect(() => toCents(Number.NaN)).toThrow();
    expect(() => toCents(Infinity)).toThrow();
    expect(() => toCents("")).toThrow();
    expect(() => toCents("abc")).toThrow();
  });

  it("additionne de longues listes sans dérive", () => {
    const values = Array.from({ length: 1000 }, () => 0.01);
    expect(sumCents(values)).toBe(1000n);
    expect(fromCents(sumCents(values))).toBe(10);
    expect(sumCents(["19.99", "0.01", "-5.50"])).toBe(1450n);
  });

  it("applique pourcentages et ratios avec arrondi demi-centime", () => {
    expect(percentOfCents(10000n, 15)).toBe(1500n);
    expect(percentOfCents(toCents("232.00"), "33.333")).toBe(7733n);
    expect(mulRatioCents(toCents("160.00"), 3000n, 4000n)).toBe(12000n);
    expect(mulRatioCents(toCents("0.05"), 1n, 2n)).toBe(3n);
    expect(mulRatioCents(toCents("-0.05"), 1n, 2n)).toBe(-3n);
    expect(roundDivide(1n, 2n)).toBe(1n);
  });

  it("répartit au prorata sans perdre de centime", () => {
    const parts = allocateCents(10000n, [3333n, 3333n, 3334n]);
    expect(parts.reduce((sum, part) => sum + part, 0n)).toBe(10000n);
    expect(parts).toEqual([3333n, 3333n, 3334n]);

    const incomeSplit = allocateCents(1000n, [3000, 1000]);
    expect(incomeSplit).toEqual([750n, 250n]);
    expect(incomeSplit.reduce((sum, part) => sum + part, 0n)).toBe(1000n);

    const thirds = allocateCents(100n, [1, 1, 1]);
    expect(thirds.reduce((sum, part) => sum + part, 0n)).toBe(100n);
    expect(thirds).toEqual([34n, 33n, 33n]);

    const negative = allocateCents(-100n, [1, 1, 1]);
    expect(negative.reduce((sum, part) => sum + part, 0n)).toBe(-100n);
    expect(() => allocateCents(100n, [-1, 2])).toThrow();
  });

  it("compare et formate les montants", () => {
    expect(compareCents(100n, 200n)).toBe(-1);
    expect(compareCents(200n, 200n)).toBe(0);
    expect(formatCents(123456n)).toContain("1");
    expect(formatCents(123456n)).toContain("€");
  });
});

describe("décimal exact (serveur)", () => {
  it("retrouve exactement les mêmes conversions et répartitions", () => {
    expect(ServerDecimal.toCents("0.1") + ServerDecimal.toCents("0.2")).toBe(
      ServerDecimal.toCents("0.3"),
    );
    expect(ServerDecimal.roundToCents(33.336)).toBe(33.34);
    expect(ServerDecimal.roundToCents(33.333)).toBe(33.33);
    expect(ServerDecimal.allocateCents(100n, [1, 1, 1])).toEqual([
      34n,
      33n,
      33n,
    ]);
    expect(ServerDecimal.sumCents(["0.1", "0.2"])).toBe(30n);
    expect(ServerDecimal.percentOfCents(10000n, "12.5")).toBe(1250n);
    expect(() => ServerDecimal.toCents(Number.NaN)).toThrow();
  });
});
