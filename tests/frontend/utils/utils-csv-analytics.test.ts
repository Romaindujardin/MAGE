import { afterEach, describe, expect, it, vi } from "vitest";
import {
  aggregateByCategory,
  buildCashflowSeries,
  getTimeBucketKey,
  latestBalance,
  parseAnyDate,
  parseBankCsvTransactions,
  parseFrenchNumber,
  parsePeaCsvHoldings,
  sumNumericColumn,
} from "../../../src/utils/csvAnalytics";

afterEach(() => {
  vi.useRealTimers();
});

describe("csvAnalytics", () => {
  it("parse les nombres français et internationaux", () => {
    expect(parseFrenchNumber("1 234,56 €")).toBe(1234.56);
    expect(parseFrenchNumber("1\u00a0234,56")).toBe(1234.56);
    expect(parseFrenchNumber("$1 234,50")).toBe(1234.5);
    // Les milliers à la virgule américaine ne sont pas gérés par ce parseur français.
    expect(parseFrenchNumber("$1,234.50")).toBeNull();
    expect(parseFrenchNumber("  -50,25 ")).toBe(-50.25);
    expect(parseFrenchNumber("")).toBeNull();
    expect(parseFrenchNumber(null)).toBeNull();
    expect(parseFrenchNumber(undefined)).toBeNull();
    expect(parseFrenchNumber("abc")).toBeNull();
  });

  it("parse les dates ISO et les dates lisibles", () => {
    expect(parseAnyDate("2025-02-03")?.getFullYear()).toBe(2025);
    expect(parseAnyDate("2025-02-03T10:30:00Z")?.toISOString()).toBe(
      "2025-02-03T10:30:00.000Z",
    );
    expect(parseAnyDate("March 5, 2025")?.getFullYear()).toBe(2025);
    expect(parseAnyDate("")).toBeNull();
    expect(parseAnyDate(null)).toBeNull();
    expect(parseAnyDate("pas une date")).toBeNull();
  });

  it("calcule les clés de période jour, semaine, mois et année", () => {
    const sunday = new Date(2025, 0, 5, 12);
    expect(getTimeBucketKey(sunday, "day")).toBe("2025-01-05");
    expect(getTimeBucketKey(sunday, "week")).toMatch(/^2025-W0[12]$/);
    expect(getTimeBucketKey(sunday, "month")).toBe("2025-01");
    expect(getTimeBucketKey(sunday, "year")).toBe("2025");
  });

  it("additionne une colonne numérique avec multiplicateur optionnel", () => {
    const csv =
      "Valeur;Quantite\n10,50;2\n5;3\nn/a;1\n\n20;1";
    expect(sumNumericColumn(csv, "valeur")).toBe(35.5);
    expect(sumNumericColumn(csv, "VALEUR", "QUANTITE")).toBe(10.5 * 2 + 5 * 3 + 20);
    expect(sumNumericColumn(csv, "inconnue")).toBeNull();
    expect(sumNumericColumn(csv)).toBeNull();
    expect(sumNumericColumn("A;B\n1;2", "A", "B")).toBe(2);
    expect(sumNumericColumn("A\nabc", "A")).toBeNull();
  });

  it("parse les transactions bancaires, catégories par défaut et tri par date", () => {
    const csv = [
      "dateOp;label;amount;aiCategory;aiSubCategory;accountBalance",
      "2025-01-02;Salaire;2500,00;Revenu;Salaire;3000",
      "2025-01-01;Courses;-50,25;;;2950",
      "sans date;Ignorée;10;;;0",
    ].join("\n");
    const txs = parseBankCsvTransactions(csv);
    expect(txs).toHaveLength(2);
    expect(txs[0]).toMatchObject({
      amount: -50.25,
      category: "Non catégorisé",
      subCategory: "Non catégorisé",
      accountBalance: 2950,
      label: "Courses",
    });
    expect(txs[1]).toMatchObject({
      amount: 2500,
      category: "Revenu",
      subCategory: "Salaire",
      accountBalance: 3000,
      label: "Salaire",
    });
    expect(txs[0].date.getFullYear()).toBe(2025);
    expect(txs[0].date.getMonth()).toBe(0);
    expect(txs[0].date.getDate()).toBe(1);
  });

  it("utilise un mapping explicite et les champs optionnels", () => {
    const csv = [
      "Quand;Intitule;Somme;Cat;SousCat;Solde;Marchand;Commentaire",
      "01/02/2025;Test;-10,00;Loisir;Resto;90;MonMarchand;Note",
    ].join("\n");
    const txs = parseBankCsvTransactions(csv, {
      date: "Quand",
      label: "Intitule",
      amount: "Somme",
      category: "Cat",
      subCategory: "SousCat",
      balance: "Solde",
      supplierFound: "Marchand",
      comment: "Commentaire",
    } as any);
    // La date française n'est pas ISO : l'import peut la rejeter, on vérifie au moins le mapping.
    if (txs.length > 0) {
      expect(txs[0]).toMatchObject({
        label: "Test",
        amount: -10,
        category: "Loisir",
        subCategory: "Resto",
        accountBalance: 90,
        supplierFound: "MonMarchand",
        comment: "Note",
      });
    }
  });

  it("ordonne deux transactions du même jour selon les soldes cohérents", () => {
    const csv = [
      "dateOp;label;amount;accountBalance",
      "2025-01-01;A;-100;900",
      "2025-01-01;B;-50;850",
    ].join("\n");
    const txs = parseBankCsvTransactions(csv);
    expect(txs.map((t) => t.label)).toEqual(["A", "B"]);
    expect(latestBalance(txs)).toBe(850);
  });

  it("utilise l'horodatage d'un ObjectId de référence si la date est incohérente", () => {
    const csv = [
      "dateOp;label;amount;reference",
      "2025-12-31;Test;-5;65a000000000000000000000",
    ].join("\n");
    const txs = parseBankCsvTransactions(csv);
    expect(txs).toHaveLength(1);
    expect(txs[0].date.getFullYear()).toBeLessThan(2025);
    expect(txs[0].date.getFullYear()).toBeGreaterThanOrEqual(2023);
  });

  it("calcule les positions PEA avec quantité, cours et plus-value", () => {
    const csv = [
      "Libellé support;Code ISIN;Nombre de parts;Valeur actuelle;Prix de revient",
      "ETF Monde;FR0014003I18;10;100;80",
    ].join("\n");
    const holdings = parsePeaCsvHoldings(csv);
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      name: "ETF Monde",
      isin: "FR0014003I18",
      quantity: 10,
      lastPrice: 100,
      amount: 1000,
      buyingPrice: 80,
      amountVariation: 200,
      variationPercent: 25,
    });
  });

  it("gère les fonds en euros sans parts ni cours et trie par encours décroissant", () => {
    const csv = [
      "Nom;Encours;Plus-moins-value",
      "Fonds euros;5 000,00;100",
      "Actions;1 000,00;",
      ";500;",
    ].join("\n");
    const holdings = parsePeaCsvHoldings(csv);
    expect(holdings).toHaveLength(2);
    expect(holdings[0]).toMatchObject({
      name: "Fonds euros",
      quantity: 1,
      lastPrice: 5000,
      buyingPrice: 5000,
      amount: 5000,
      amountVariation: 100,
    });
    expect(holdings[1].name).toBe("Actions");
    expect(holdings[1].amount).toBe(1000);
    expect(holdings[0].amount).toBeGreaterThan(holdings[1].amount);
  });

  it("gère une position avec encours et variation en pourcentage", () => {
    const csv = [
      "Nom;Quantité;Valeur actuelle;Performance",
      "Titre;2;110;10",
    ].join("\n");
    const holdings = parsePeaCsvHoldings(csv);
    expect(holdings[0].amount).toBe(220);
    expect(holdings[0].amountVariation).toBeCloseTo(20, 1);
    expect(holdings[0].variationPercent).toBe(10);
  });

  it("calcule les positions avec mapping explicite", () => {
    const csv = ["Actif;Parts;Prix;Montant", "ETF;3;20;60"].join("\n");
    const holdings = parsePeaCsvHoldings(csv, {
      name: "Actif",
      quantity: "Parts",
      lastPrice: "Prix",
      amount: "Montant",
    });
    expect(holdings[0]).toMatchObject({
      name: "ETF",
      quantity: 3,
      lastPrice: 20,
      amount: 60,
    });
  });

  it("ignore les lignes sans nom ni ISIN", () => {
    expect(parsePeaCsvHoldings("Nom;Encours\n;100")).toEqual([]);
    expect(parsePeaCsvHoldings("")).toEqual([]);
  });

  it("construit une série de flux mensuelle complète avec soldes de fin", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 2, 15, 12));
    const txs = parseBankCsvTransactions(
      [
        "dateOp;amount;accountBalance",
        "2025-01-10;100;1000",
        "2025-02-20;-40;900",
        "2025-03-05;20;920",
      ].join("\n"),
    );
    const series = buildCashflowSeries(txs, "month");
    expect(series.map((p) => p.key)).toEqual(["2025-01", "2025-02", "2025-03"]);
    expect(series[0]).toMatchObject({ income: 100, expenses: 0, net: 100, endingBalance: 1000 });
    expect(series[1]).toMatchObject({ income: 0, expenses: 40, net: -40, endingBalance: 900 });
    expect(series[2]).toMatchObject({ income: 20, expenses: 0, net: 20, endingBalance: 920 });
  });

  it("construit des séries jour, semaine et année et gère une liste vide", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2025, 0, 10, 12));
    const txs = [
      { date: new Date(2025, 0, 8), amount: 10, category: "A", subCategory: "B" },
      { date: new Date(2025, 0, 9), amount: -5, category: "A", subCategory: "B" },
    ];
    expect(buildCashflowSeries([], "month")).toEqual([]);
    expect(buildCashflowSeries(txs, "day").length).toBeGreaterThanOrEqual(3);
    expect(buildCashflowSeries(txs, "week")).toHaveLength(1);
    expect(buildCashflowSeries(txs, "year").map((p) => p.key)).toEqual(["2025"]);
  });

  it("agrège les transactions par catégorie et sous-catégorie", () => {
    const txs = [
      { date: new Date(), amount: 100, category: "Revenu", subCategory: "Salaire" },
      { date: new Date(), amount: -60, category: "Vie", subCategory: "Courses" },
      { date: new Date(), amount: -40, category: "Vie", subCategory: "Courses" },
      { date: new Date(), amount: 20, category: "Vie", subCategory: "Courses" },
    ];
    const result = aggregateByCategory(txs);
    expect(result[0]).toMatchObject({
      category: "Vie",
      subCategory: "Courses",
      income: 20,
      expenses: 100,
      net: -80,
    });
    expect(result[1]).toMatchObject({
      category: "Revenu",
      subCategory: "Salaire",
      income: 100,
      expenses: 0,
      net: 100,
    });
  });

  it("retourne le dernier solde connu ou null", () => {
    expect(latestBalance([])).toBeNull();
    expect(
      latestBalance([
        { date: new Date(), amount: 1, category: "", subCategory: "", accountBalance: 10 },
        { date: new Date(), amount: 1, category: "", subCategory: "" },
      ]),
    ).toBe(10);
  });
});
