// Contrat des conversions partagées par les sidecars bancaires
// (server/services/sidecarFormat.js).
import { describe, expect, it } from "vitest";
import {
  decodeHtmlEntities,
  finiteNumber,
  isEmployeeSavingsLabel,
  isoDate,
  mapAssetClass,
  nullableNumber,
} from "../../server/services/sidecarFormat.js";

describe("sidecarFormat — decodeHtmlEntities", () => {
  it("retourne une chaîne vide pour null et undefined", () => {
    expect(decodeHtmlEntities(null)).toBe("");
    expect(decodeHtmlEntities(undefined)).toBe("");
  });

  it("décode les entités HTML usuelles et les espaces insécables", () => {
    expect(
      decodeHtmlEntities(
        "  L&#039;épargne &amp; &quot;plus&quot; &apos;simple&apos; &lt;1&gt; &nbsp;ok\u00a0 ",
      ),
    ).toBe("L'épargne & \"plus\" 'simple' <1>  ok");
  });

  it("convertit les nombres et supprime les espaces de bord", () => {
    expect(decodeHtmlEntities(1234)).toBe("1234");
    expect(decodeHtmlEntities("  texte  ")).toBe("texte");
  });
});

describe("sidecarFormat — nombres", () => {
  it("finiteNumber accepte les nombres et chaînes numériques", () => {
    expect(finiteNumber("12.5")).toBe(12.5);
    expect(finiteNumber(-3)).toBe(-3);
    expect(finiteNumber(0)).toBe(0);
    expect(finiteNumber("")).toBe(0);
    expect(finiteNumber(" 42 ")).toBe(42);
  });

  it("finiteNumber retombe sur le fallback pour NaN, Infinity ou texte", () => {
    expect(finiteNumber("abc")).toBe(0);
    expect(finiteNumber(undefined, 7)).toBe(7);
    expect(finiteNumber(null, 9)).toBe(0);
    expect(finiteNumber(Infinity, 5)).toBe(5);
    expect(finiteNumber(-Infinity, 5)).toBe(5);
    expect(finiteNumber("abc", -1)).toBe(-1);
  });

  it("nullableNumber conserve null pour les valeurs absentes ou invalides", () => {
    expect(nullableNumber(null)).toBeNull();
    expect(nullableNumber(undefined)).toBeNull();
    expect(nullableNumber("")).toBeNull();
    expect(nullableNumber("abc")).toBeNull();
    expect(nullableNumber(Infinity)).toBeNull();
  });

  it("nullableNumber conserve zéro et les nombres négatifs", () => {
    expect(nullableNumber(0)).toBe(0);
    expect(nullableNumber("0")).toBe(0);
    expect(nullableNumber("-12.75")).toBe(-12.75);
    expect(nullableNumber("1500")).toBe(1500);
  });
});

describe("sidecarFormat — épargne salariale", () => {
  it("détecte PEE, PERCO, PERCOL et l'intéressement", () => {
    expect(isEmployeeSavingsLabel("PEE")).toBe(true);
    expect(isEmployeeSavingsLabel("Mon PEE entreprise")).toBe(true);
    expect(isEmployeeSavingsLabel("PERCO")).toBe(true);
    expect(isEmployeeSavingsLabel("percol")).toBe(true);
    expect(isEmployeeSavingsLabel("Épargne salariale")).toBe(true);
    expect(isEmployeeSavingsLabel("EPARGNE SALARIALE")).toBe(true);
    expect(isEmployeeSavingsLabel("Plan d'épargne entreprise")).toBe(true);
    expect(isEmployeeSavingsLabel("Intéressement 2026")).toBe(true);
  });

  it("ne confond pas les autres libellés avec l'épargne salariale", () => {
    expect(isEmployeeSavingsLabel("PEA")).toBe(false);
    expect(isEmployeeSavingsLabel("Compte courant")).toBe(false);
    expect(isEmployeeSavingsLabel("PER")).toBe(false);
    expect(isEmployeeSavingsLabel(null)).toBe(false);
    expect(isEmployeeSavingsLabel(undefined)).toBe(false);
  });
});

describe("sidecarFormat — dates et classes d'actifs", () => {
  it("isoDate extrait la date AAAA-MM-JJ d'un horodatage", () => {
    expect(isoDate("2026-02-01")).toBe("2026-02-01");
    expect(isoDate("2026-02-01T10:20:30Z")).toBe("2026-02-01");
    expect(isoDate("  2026-12-31  ")).toBe("2026-12-31");
  });

  it("isoDate retourne null pour les formats non ISO ou vides", () => {
    expect(isoDate(null)).toBeNull();
    expect(isoDate("")).toBeNull();
    expect(isoDate("   ")).toBeNull();
    expect(isoDate("01/02/2026")).toBeNull();
    expect(isoDate("2026-2-1")).toBeNull();
  });

  it("mapAssetClass normalise les classes connues et applique le fallback", () => {
    expect(mapAssetClass("action")).toBe("EQUITY");
    expect(mapAssetClass("Actions")).toBe("EQUITY");
    expect(mapAssetClass(" ETF ")).toBe("ETF");
    expect(mapAssetClass("fonds")).toBe("FUND");
    expect(mapAssetClass("OPCVM")).toBe("FUND");
    expect(mapAssetClass("obligation")).toBe("BOND");
    expect(mapAssetClass("obligations")).toBe("BOND");
    expect(mapAssetClass("immobilier")).toBe("REAL_ESTATE");
    expect(mapAssetClass("real estate")).toBe("REAL_ESTATE");
    expect(mapAssetClass("monetaire")).toBe("CASH");
    expect(mapAssetClass("monétaire")).toBe("CASH");
  });

  it("mapAssetClass utilise le fallback pour une valeur absente ou inconnue", () => {
    expect(mapAssetClass(null)).toBe("EQUITY");
    expect(mapAssetClass(undefined, "CASH")).toBe("CASH");
    expect(mapAssetClass("crypto", "FUND")).toBe("FUND");
    expect(mapAssetClass("", "OTHER")).toBe("OTHER");
  });
});
