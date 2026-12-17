import { describe, expect, it, vi } from "vitest";
import {
  convertMappedRows,
  detectCsvDialect,
  detectCsvMode,
  detectDateFormat,
  detectDecimalStyle,
  detectDelimiter,
  parseCsvLine,
  parseDateValue,
  parseNumericValue,
  parseRawCsv,
  suggestColumnMapping,
} from "../../../src/utils/csvParserOptimized";

describe("csvParserOptimized", () => {
  it("découpe une ligne RFC-4180 avec guillemets et échappements", () => {
    expect(parseCsvLine('a;"b;c";"d""e";', ";")).toEqual(["a", "b;c", 'd"e', ""]);
    expect(parseCsvLine("", ";")).toEqual([""]);
    expect(parseCsvLine("  a  ;  b  ", ";")).toEqual(["a", "b"]);
  });

  it("découpe un contenu brut avec BOM et lignes vides", () => {
    expect(parseRawCsv("\uFEFFa;b\n\n1;2\n", ";")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseRawCsv("", ";")).toEqual([]);
  });

  it("détecte le délimiteur et retombe sur le point-virgule", () => {
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
    expect(detectDelimiter("a|b|c\n1|2|3")).toBe("|");
    expect(detectDelimiter("")).toBe(";");
    expect(detectDelimiter("une seule colonne")).toBe(";");
  });

  it("détecte le style décimal virgule ou point", () => {
    expect(detectDecimalStyle([["1 234,56", "12,5"], ["0,75", "100"]])).toBe("COMMA");
    expect(detectDecimalStyle([["1,234.56", "12.5"], ["0.75", "100"]])).toBe("DOT");
    expect(detectDecimalStyle([["12,5"], ["13.5"]])).toBe("COMMA");
    expect(detectDecimalStyle([["12.5"], ["13.75"]])).toBe("DOT");
    expect(detectDecimalStyle([["abc"]])).toBe("COMMA");
  });

  it("détecte le format de date prédominant", () => {
    expect(detectDateFormat([["01/02/2025", "03/04/2025"]])).toBe("DD/MM/YYYY");
    expect(detectDateFormat([["2025-02-01", "2025-04-03"]])).toBe("YYYY-MM-DD");
    expect(detectDateFormat([["01-02-2025", "03-04-2025"]])).toBe("DD-MM-YYYY");
    expect(detectDateFormat([["01.02.2025", "03.04.2025"]])).toBe("DD.MM.YYYY");
    expect(detectDateFormat([["2025/02/01", "2025/04/03"]])).toBe("YYYY/MM/DD");
    expect(detectDateFormat([["pas une date"]])).toBe("DD/MM/YYYY");
  });

  it("détecte le dialecte complet", () => {
    const dialect = detectCsvDialect("Date;Montant\n2025-01-02;1 234,56");
    expect(dialect).toEqual({
      delimiter: ";",
      decimalStyle: "COMMA",
      dateFormat: "YYYY-MM-DD",
      hasHeader: true,
    });
    expect(detectCsvDialect("").hasHeader).toBe(false);
  });

  it("nettoie les nombres : virgule, point, devises, pourcentages et parenthèses", () => {
    expect(parseNumericValue("1 234,56", "COMMA")).toBe(1234.56);
    expect(parseNumericValue("1.234,56 €", "COMMA")).toBe(1234.56);
    expect(parseNumericValue("1,234.56", "DOT")).toBe(1234.56);
    expect(parseNumericValue("$1,234.56", "DOT")).toBe(1234.56);
    expect(parseNumericValue("(100.00)", "DOT")).toBe(-100);
    expect(parseNumericValue("-50,25 %", "COMMA")).toBe(-50.25);
    expect(parseNumericValue("", "COMMA")).toBe(0);
    expect(parseNumericValue(null, "COMMA")).toBe(0);
    expect(parseNumericValue(undefined, "COMMA")).toBe(0);
    expect(parseNumericValue("n/a", "COMMA")).toBe(0);
  });

  it("convertit les dates selon le format détecté", () => {
    expect(parseDateValue("01/02/2025", "DD/MM/YYYY")).toBe("2025-02-01");
    expect(parseDateValue("1/2/25", "DD/MM/YYYY")).toBe("2025-02-01");
    expect(parseDateValue("01-02-2025", "DD-MM-YYYY")).toBe("2025-02-01");
    expect(parseDateValue("01.02.2025", "DD.MM.YYYY")).toBe("2025-02-01");
    expect(parseDateValue("02/01/2025", "MM/DD/YYYY")).toBe("2025-02-01");
    expect(parseDateValue("2025-02-01", "DD/MM/YYYY")).toBe("2025-02-01");
  });

  it("retombe sur la date du jour pour une date invalide ou absente", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2025-06-15T10:00:00Z"));
    expect(parseDateValue(undefined)).toBe("2025-06-15");
    expect(parseDateValue("date invalide", "DD/MM/YYYY")).toBe("2025-06-15");
    expect(parseDateValue("2025-06-01T12:00:00Z", "YYYY-MM-DD")).toBe(
      "2025-06-01",
    );
    vi.useRealTimers();
  });

  it("détermine le mode holdings ou transactions à partir des en-têtes", () => {
    expect(
      detectCsvMode(["Nom du support", "ISIN", "Quantité", "Valeur actuelle"]),
    ).toBe("HOLDINGS");
    expect(detectCsvMode(["Date", "Libellé", "Débit", "Crédit"])).toBe(
      "TRANSACTIONS",
    );
    expect(detectCsvMode([])).toBe("TRANSACTIONS");
  });

  it("suggère un mapping holdings sans faux positifs", () => {
    const headers = [
      "Libellé du support",
      "Code ISIN",
      "Nombre de parts",
      "Valeur actuelle",
      "Encours",
      "Prix de revient",
    ];
    expect(suggestColumnMapping(headers, "HOLDINGS")).toEqual({
      name: "Libellé du support",
      isin: "Code ISIN",
      quantity: "Nombre de parts",
      price: "Valeur actuelle",
      amount: "Encours",
      costBasis: "Prix de revient",
    });
  });

  it("suggère un mapping transactions", () => {
    const headers = ["Date opération", "Libellé", "Débit", "Crédit", "Catégorie"];
    expect(suggestColumnMapping(headers, "TRANSACTIONS")).toEqual({
      date: "Date opération",
      label: "Libellé",
      debit: "Débit",
      credit: "Crédit",
      category: "Catégorie",
    });
  });

  it("convertit des lignes holdings avec quantité/prix, encours seul ou mixte", () => {
    const headers = ["Nom", "ISIN", "Parts", "VL", "Encours", "PRU"];
    const rows = [
      ["ETF Monde", "fr0014003i18", "10", "100,50", "", "90"],
      ["Fonds euros", "", "", "", "5 000,00", ""],
      ["Assurance vie", "FR0000123456", "20", "", "2 000", ""],
      ["Fonds prix", "FR0000999999", "", "50", "1 000", ""],
      ["", "", "5", "10", "", ""],
      ["Ligne vide", "", "", "", "", ""],
    ];
    const mapping = {
      name: "Nom",
      isin: "ISIN",
      quantity: "Parts",
      price: "VL",
      amount: "Encours",
      costBasis: "PRU",
    };
    const dialect = {
      delimiter: ";",
      decimalStyle: "COMMA" as const,
      dateFormat: "DD/MM/YYYY",
      hasHeader: true,
    };
    expect(convertMappedRows(rows, headers, mapping, dialect, "HOLDINGS")).toEqual([
      {
        name: "ETF Monde",
        isin: "FR0014003I18",
        ticker: "FR0014003I18",
        quantity: 10,
        price: 100.5,
        value: 1005,
        costBasis: 90,
      },
      {
        name: "Fonds euros",
        isin: null,
        ticker: null,
        quantity: 1,
        price: 5000,
        value: 5000,
        costBasis: null,
      },
      {
        name: "Assurance vie",
        isin: "FR0000123456",
        ticker: "FR0000123456",
        quantity: 20,
        price: 100,
        value: 2000,
        costBasis: null,
      },
      {
        name: "Fonds prix",
        isin: "FR0000999999",
        ticker: "FR0000999999",
        quantity: 20,
        price: 50,
        value: 1000,
        costBasis: null,
      },
    ]);
  });

  it("convertit des lignes transactions avec débit/crédit ou montant signé", () => {
    const headers = ["Date", "Libellé", "Montant", "Débit", "Crédit", "Catégorie"];
    const rows = [
      ["01/02/2025", "Salaire", "", "", "2 500,00", "Revenu"],
      ["02/02/2025", "Courses", "", "50,25", "", "Alimentation"],
      ["03/02/2025", "Remboursement", "-12,50", "", "", ""],
      ["", "", "", "", "", ""],
    ];
    const mapping = {
      date: "Date",
      label: "Libellé",
      amount: "Montant",
      debit: "Débit",
      credit: "Crédit",
      category: "Catégorie",
    };
    const dialect = {
      delimiter: ";",
      decimalStyle: "COMMA" as const,
      dateFormat: "DD/MM/YYYY",
      hasHeader: true,
    };
    expect(convertMappedRows(rows, headers, mapping, dialect, "TRANSACTIONS")).toEqual([
      {
        date: "2025-02-01",
        label: "Salaire",
        amount: 2500,
        category: "Revenu",
      },
      {
        date: "2025-02-02",
        label: "Courses",
        amount: -50.25,
        category: "Alimentation",
      },
      {
        date: "2025-02-03",
        label: "Remboursement",
        amount: -12.5,
        category: null,
      },
    ]);
  });

  it("utilise des valeurs par défaut pour une transaction sans libellé et gère lignes sans nom", () => {
    const rows = [["2025-01-01", "", "10", "", "", ""]];
    const dialect = {
      delimiter: ";",
      decimalStyle: "DOT" as const,
      dateFormat: "YYYY-MM-DD",
      hasHeader: true,
    };
    expect(
      convertMappedRows(
        rows,
        ["Date", "Libellé", "Montant", "Débit", "Crédit", "Catégorie"],
        { date: "Date", label: "Libellé", amount: "Montant", category: "Catégorie" },
        dialect,
        "TRANSACTIONS",
      ),
    ).toEqual([
      { date: "2025-01-01", label: "Opération", amount: 10, category: null },
    ]);
    expect(
      convertMappedRows(
        [["", "", "", "", ""]],
        ["Nom", "ISIN", "Parts", "VL", "Encours"],
        { name: "Nom", isin: "ISIN", quantity: "Parts", price: "VL", amount: "Encours" },
        dialect,
        "HOLDINGS",
      ),
    ).toEqual([]);
  });
});
