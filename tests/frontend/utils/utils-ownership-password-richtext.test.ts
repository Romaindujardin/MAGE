import { describe, expect, it } from "vitest";
import { ownerShareRatio } from "../../../src/utils/ownershipShare";
import { scorePassword } from "../../../src/utils/passwordStrength";
import { parseRichText, splitBoldSegments } from "../../../src/utils/richText";

describe("ownershipShare", () => {
  it("attribue 100 % au propriétaire sans répartition explicite", () => {
    expect(ownerShareRatio(null, "Romain", "Romain")).toBe(1);
    expect(ownerShareRatio(undefined, "Sophie", "Romain")).toBe(0);
    expect(ownerShareRatio([], "Sophie", "Sophie")).toBe(1);
  });

  it("calcule la part explicite de chaque profil", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: 60 },
      { ownerName: "Sophie", sharePercent: 40 },
    ];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBeCloseTo(0.6);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBeCloseTo(0.4);
  });

  it("attribue le reliquat non réparti au propriétaire du compte", () => {
    const shares = [{ ownerName: "Sophie", sharePercent: 30 }];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBeCloseTo(0.7);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBeCloseTo(0.3);
  });

  it("additionne plusieurs lignes du même propriétaire et borne le résultat", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: 40 },
      { ownerName: "Romain", sharePercent: 25 },
      { ownerName: "Sophie", sharePercent: 120 },
      { ownerName: "Inconnu", sharePercent: Number.NaN },
    ];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBeCloseTo(0.65);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBe(1);
  });

  it("borne les pourcentages négatifs à zéro", () => {
    const shares = [
      { ownerName: "Romain", sharePercent: -50 },
      { ownerName: "Sophie", sharePercent: 200 },
    ];
    expect(ownerShareRatio(shares, "Romain", "Romain")).toBe(0);
    expect(ownerShareRatio(shares, "Sophie", "Romain")).toBe(1);
  });
});

describe("passwordStrength", () => {
  it("signale un mot de passe vide", () => {
    expect(scorePassword("")).toEqual({
      score: 0,
      label: "Trop court",
      color: "#6b7280",
      percent: 0,
    });
  });

  it("signale un mot de passe de moins de 8 caractères", () => {
    const result = scorePassword("abc123");
    expect(result.score).toBe(0);
    expect(result.percent).toBe(15);
    expect(result.label).toContain("min. 8");
  });

  it("classe un mot de passe long mais simple comme faible", () => {
    expect(scorePassword("aaaaaaaaaa").score).toBe(2);
    const longOnly = scorePassword("motdepasse");
    expect(longOnly.score).toBe(2);
    expect(scorePassword("abcdefgh").score).toBe(1);
  });

  it("progresse avec la longueur, la casse et la variété", () => {
    expect(scorePassword("Abcdefgh").score).toBe(2);
    expect(scorePassword("Abcdefghij1").score).toBe(3);
    expect(scorePassword("Abcdefghij1!").score).toBe(4);
    expect(scorePassword("Abcdefghij1!").percent).toBe(100);
    expect(scorePassword("Abcdefghij1!").label).toBe("Très sécurisé");
    expect(scorePassword("Abcdefghij1!").color).toBe("#10b981");
  });

  it("couvre les libellés et couleurs des scores intermédiaires", () => {
    expect(scorePassword("abcdefgh")).toMatchObject({
      score: 1,
      label: "Faible",
      color: "#ef4444",
      percent: 25,
    });
    expect(scorePassword("abcdefghij")).toMatchObject({
      score: 2,
      label: "Moyen",
      color: "#f59e0b",
      percent: 50,
    });
    expect(scorePassword("Abcdefghij")).toMatchObject({
      score: 3,
      label: "Bon",
      color: "#3b82f6",
      percent: 75,
    });
  });
});

describe("richText", () => {
  it("découpe les segments en gras et texte normal", () => {
    expect(splitBoldSegments("Bonjour **MAGE** et **vous** !")).toEqual([
      { bold: false, text: "Bonjour " },
      { bold: true, text: "MAGE" },
      { bold: false, text: " et " },
      { bold: true, text: "vous" },
      { bold: false, text: " !" },
    ]);
  });

  it("gère le texte sans gras, vide et les astérisques isolées", () => {
    expect(splitBoldSegments("")).toEqual([{ bold: false, text: "" }]);
    expect(splitBoldSegments("Texte simple")).toEqual([
      { bold: false, text: "Texte simple" },
    ]);
    expect(splitBoldSegments("Un **gras incomplet")).toEqual([
      { bold: false, text: "Un **gras incomplet" },
    ]);
    expect(splitBoldSegments("**Tout en gras**")).toEqual([
      { bold: true, text: "Tout en gras" },
    ]);
  });

  it("parse titres, paragraphes, listes à puces et listes numérotées", () => {
    const text = [
      "## Analyse",
      "Première ligne",
      "deuxième ligne",
      "",
      "- Point A",
      "* Point B",
      "• Point C",
      "",
      "1. Action un",
      "2) Action deux",
      "",
      "Conclusion finale",
    ].join("\n");
    expect(parseRichText(text)).toEqual([
      { type: "heading", level: 2, text: "Analyse" },
      { type: "paragraph", text: "Première ligne deuxième ligne" },
      { type: "bullets", items: ["Point A", "Point B", "Point C"] },
      { type: "ordered", items: ["Action un", "Action deux"] },
      { type: "paragraph", text: "Conclusion finale" },
    ]);
  });

  it("borne le niveau des titres entre 2 et 4", () => {
    expect(parseRichText("# H1\n###### H6\n####### pas un titre")).toEqual([
      { type: "heading", level: 2, text: "H1" },
      { type: "heading", level: 4, text: "H6" },
      { type: "paragraph", text: "####### pas un titre" },
    ]);
  });

  it("gère les retours CRLF, les lignes vides et une entrée vide", () => {
    expect(parseRichText("")).toEqual([]);
    expect(parseRichText("   \n\n")).toEqual([]);
    expect(parseRichText("Ligne 1\r\nLigne 2")).toEqual([
      { type: "paragraph", text: "Ligne 1 Ligne 2" },
    ]);
  });

  it("sépare correctement les listes de types différents et les paragraphes intercalés", () => {
    expect(
      parseRichText("- a\n- b\nTexte\n1. c\n2. d\n- e"),
    ).toEqual([
      { type: "bullets", items: ["a", "b"] },
      { type: "paragraph", text: "Texte" },
      { type: "ordered", items: ["c", "d"] },
      { type: "bullets", items: ["e"] },
    ]);
  });
});
