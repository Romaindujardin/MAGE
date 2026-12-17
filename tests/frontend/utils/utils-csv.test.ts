import { describe, expect, it } from "vitest";
import { parseCsv, stringifyCsv } from "../../../src/utils/csv";

describe("csv", () => {
  it("retourne un résultat vide pour une entrée vide", () => {
    expect(parseCsv("")).toEqual({ headers: [], rows: [], delimiter: ";" });
    expect(parseCsv("\n  \n")).toEqual({ headers: [], rows: [], delimiter: ";" });
    expect(parseCsv(undefined as unknown as string)).toEqual({
      headers: [],
      rows: [],
      delimiter: ";",
    });
  });

  it("retire le BOM et détecte le point-virgule", () => {
    const result = parseCsv("\uFEFFDate;Libellé;Montant\n01/01/2025;Salaire;2 500,00");
    expect(result.delimiter).toBe(";");
    expect(result.headers).toEqual(["Date", "Libellé", "Montant"]);
    expect(result.rows).toEqual([
      { Date: "01/01/2025", Libellé: "Salaire", Montant: "2 500,00" },
    ]);
  });

  it("détecte la virgule, la tabulation et la barre verticale", () => {
    expect(parseCsv("a,b,c\n1,2,3").delimiter).toBe(",");
    expect(parseCsv("a\tb\tc\n1\t2\t3").delimiter).toBe("\t");
    expect(parseCsv("a|b|c\n1|2|3").delimiter).toBe("|");
  });

  it("gère les guillemets, les séparateurs inclus et les guillemets échappés", () => {
    const csv =
      'Nom;Description;Montant\n"Dupont; Jean";"Il a dit ""bonjour""";12,50\n"Ligne multi";simple;3';
    const result = parseCsv(csv);
    expect(result.delimiter).toBe(";");
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toEqual({
      Nom: "Dupont; Jean",
      Description: 'Il a dit "bonjour"',
      Montant: "12,50",
    });
    expect(result.rows[1]).toEqual({
      Nom: "Ligne multi",
      Description: "simple",
      Montant: "3",
    });
  });

  it("normalise les en-têtes vides et conserve les colonnes supplémentaires", () => {
    const result = parseCsv("Nom;;Ville\nAlice;x;Paris;extra1;extra2");
    expect(result.headers).toEqual(["Nom", "col_2", "Ville", "extra_4", "extra_5"]);
    expect(result.rows[0]).toEqual({
      Nom: "Alice",
      col_2: "x",
      Ville: "Paris",
      extra_4: "extra1",
      extra_5: "extra2",
    });
  });

  it("complète les cellules manquantes par des chaînes vides", () => {
    const result = parseCsv("A;B;C\n1;2");
    expect(result.rows[0]).toEqual({ A: "1", B: "2", C: "" });
  });

  it("ignore les lignes vides et trim les valeurs", () => {
    const result = parseCsv("A;B\n 1 ; 2 \n\n 3 ; 4 ");
    expect(result.rows).toEqual([
      { A: "1", B: "2" },
      { A: "3", B: "4" },
    ]);
  });

  it("sérialise un CSV avec échappement des guillemets, délimiteurs et retours ligne", () => {
    const output = stringifyCsv({
      headers: ["Nom", "Note", "Adresse"],
      rows: [
        { Nom: "Alice", Note: "Dit \"ok\"", Adresse: "1; rue\nParis" },
        { Nom: "Bob", Note: "Simple", Adresse: "Lyon" },
      ],
      delimiter: ";",
    });
    expect(output).toBe(
      'Nom;Note;Adresse\nAlice;"Dit ""ok""";"1; rue\nParis"\nBob;Simple;Lyon',
    );
  });

  it("convertit le délimiteur 'mix' en point-virgule et gère cellules absentes", () => {
    const output = stringifyCsv({
      headers: ["A", "B"],
      rows: [{ A: "1" }, {}],
      delimiter: "mix",
    });
    expect(output).toBe("A;B\n1;\n;");
  });

  it("sérialise un en-tête même sans lignes", () => {
    expect(
      stringifyCsv({ headers: ["A", "B"], rows: [], delimiter: "," }),
    ).toBe("A,B");
  });
});
