import { describe, expect, it } from "vitest";
import { ownerShareRatio } from "../src/utils/ownershipShare";

describe("ownerShareRatio", () => {
  it("attribue 100 % au propriétaire sans répartition", () => {
    expect(ownerShareRatio(undefined, "Sophie", "Sophie")).toBe(1);
    expect(ownerShareRatio([], "Sophie", "Sophie")).toBe(1);
    expect(ownerShareRatio([], "Sophie", "Romain")).toBe(0);
  });

  it("lit une répartition explicite", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: 50 },
      { ownerName: "Sophie", sharePercent: 50 },
    ];
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBe(0.5);
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBe(0.5);
  });

  it("rend le reliquat au propriétaire du compte", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: 30 },
      { ownerName: "Sophie", sharePercent: 20 },
    ];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBe(0.8);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBe(0.2);
  });

  it("borne les répartitions incohérentes", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: 120 },
      { ownerName: "Sophie", sharePercent: -20 },
    ];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBe(1);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBe(0);
  });
});
