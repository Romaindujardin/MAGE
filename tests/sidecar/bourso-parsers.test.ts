// Contrat des parseurs BoursoBank : sortie texte des comptes, CSV, JSON noyé
// dans les logs, QR code de validation et typage des comptes.
import { describe, expect, it } from "vitest";
import {
  extractBoursoQrCode,
  extractCsvFromOutput,
  extractJsonFromOutput,
  mapBoursoAccountType,
  parseAccountsFromOutput,
  parseCsvText,
} from "../../server/services/boursoSidecarService.js";

describe("Bourso — parseAccountsFromOutput", () => {
  it("extrait les comptes, décode le HTML et convertit les centimes entiers", () => {
    const stdout = `
[info] connexion ok
Account {
  id: "acc-1",
  name: "Compte &amp; courant",
  balance: 123456,
  bank_name: "BoursoBank",
  kind: Banking,
}
Account { id: "acc-2", name: "Livret A", balance: 4200.5, bank_name: "Bourso &amp; Cie", kind: Savings }
`;
    expect(parseAccountsFromOutput(stdout)).toEqual([
      {
        id: "acc-1",
        name: "Compte & courant",
        balance: 1234.56,
        bankName: "BoursoBank",
        kind: "Banking",
      },
      {
        id: "acc-2",
        name: "Livret A",
        balance: 4200.5,
        bankName: "Bourso & Cie",
        kind: "Savings",
      },
    ]);
  });

  it("gère les soldes négatifs et les lignes incomplètes", () => {
    const stdout = `
Account { id: "neg", name: "Carte", balance: -5000, bank_name: "Bourso", kind: Banking }
Account { id: "incomplet", name: "Sans solde", bank_name: "Bourso", kind: Banking }
Account { id: "sans-kind", name: "Sans kind", balance: 100, bank_name: "Bourso" }
`;
    expect(parseAccountsFromOutput(stdout)).toEqual([
      {
        id: "neg",
        name: "Carte",
        balance: -50,
        bankName: "Bourso",
        kind: "Banking",
      },
    ]);
  });

  it("retourne un tableau vide pour une sortie vide ou sans compte", () => {
    expect(parseAccountsFromOutput("")).toEqual([]);
    expect(parseAccountsFromOutput(null)).toEqual([]);
    expect(parseAccountsFromOutput("aucun compte ici")).toEqual([]);
  });
});

describe("Bourso — parseCsvText", () => {
  it("détecte le point-virgule, retire le BOM et ignore les lignes vides", () => {
    const csv =
      "\uFEFFdate;libellé;montant\r\n2026-01-01;Courses;−12,50\r\n\r\n2026-01-02;Salaire;1500\r\n";
    const parsed = parseCsvText(csv);
    expect(parsed.delimiter).toBe(";");
    expect(parsed.headers).toEqual(["date", "libellé", "montant"]);
    expect(parsed.rows).toEqual([
      { date: "2026-01-01", libellé: "Courses", montant: "−12,50" },
      { date: "2026-01-02", libellé: "Salaire", montant: "1500" },
    ]);
  });

  it("gère les virgules, les guillemets échappés et les valeurs manquantes", () => {
    const csv =
      'date,libelle,montant\n2026-01-01,"Cafe, ""special""",4.50\n2026-01-02,,';
    const parsed = parseCsvText(csv);
    expect(parsed.delimiter).toBe(",");
    expect(parsed.headers).toEqual(["date", "libelle", "montant"]);
    expect(parsed.rows).toEqual([
      { date: "2026-01-01", libelle: 'Cafe, "special"', montant: "4.50" },
      { date: "2026-01-02", libelle: "", montant: "" },
    ]);
  });

  it("nomme les colonnes vides et gère un CSV vide", () => {
    expect(parseCsvText("")).toEqual({
      headers: [],
      rows: [],
      delimiter: ";",
    });
    expect(parseCsvText(null)).toEqual({
      headers: [],
      rows: [],
      delimiter: ";",
    });
    const parsed = parseCsvText(";montant\nfoo;12");
    expect(parsed.headers).toEqual(["col_0", "montant"]);
    expect(parsed.rows).toEqual([{ col_0: "foo", montant: "12" }]);
  });
});

describe("Bourso — extraction CSV/JSON et QR code", () => {
  it("extrait le CSV à partir de l'en-tête attendu et ignore les logs", () => {
    const stdout = `connexion...\ndate;libelle;montant\n2026-01-01;A;1\n`;
    expect(extractCsvFromOutput(stdout, "date;libelle")).toBe(
      "date;libelle;montant\n2026-01-01;A;1",
    );
    expect(() =>
      extractCsvFromOutput("aucun csv", "date;libelle"),
    ).toThrow(/CSV introuvable.*date;libelle/);
  });

  it("extrait le dernier objet JSON valide parmi les lignes de log", () => {
    const stdout = [
      "log 1",
      '{"progress": 50}',
      "log intermédiaire",
      '{"progress": 100, "accounts": []}',
      "terminé",
    ].join("\n");
    expect(extractJsonFromOutput(stdout)).toEqual({
      progress: 100,
      accounts: [],
    });
  });

  it("ignore les lignes mal formées et échoue sans JSON exploitable", () => {
    const stdout = '{"cassé": \n{"valide": true}\n';
    expect(extractJsonFromOutput(stdout)).toEqual({ valide: true });
    expect(() => extractJsonFromOutput("rien\n{invalide")).toThrow(
      /JSON introuvable/,
    );
    expect(() => extractJsonFromOutput("")).toThrow(/JSON introuvable/);
  });

  it("extrait le QR code Unicode le plus long et complète les lignes", () => {
    const qrLine = "█".repeat(12);
    const shortLine = "█".repeat(12);
    const longLine = "█".repeat(16);
    const stdout = [
      "log",
      ...Array.from({ length: 7 }, () => qrLine),
      "séparateur",
      ...Array.from({ length: 8 }, () => longLine),
      "fin",
    ].join("\n");
    const qr = extractBoursoQrCode(stdout);
    expect(qr).not.toBeNull();
    expect(qr!.split("\n")).toHaveLength(8);
    expect(qr!.split("\n").every((line) => line.length === 16)).toBe(true);

    const padded = extractBoursoQrCode(
      ["█".repeat(12), ...Array.from({ length: 7 }, () => shortLine)].join("\n"),
    );
    expect(padded!.split("\n")).toHaveLength(8);
    expect(padded!.split("\n")[0]).toBe("█".repeat(12));
  });

  it("retourne null si le QR code est absent ou trop court", () => {
    expect(extractBoursoQrCode("")).toBeNull();
    expect(extractBoursoQrCode(null)).toBeNull();
    expect(
      extractBoursoQrCode(Array.from({ length: 7 }, () => "█".repeat(20)).join("\n")),
    ).toBeNull();
    expect(extractBoursoQrCode("▀▄ trop court")).toBeNull();
  });
});

describe("Bourso — mapBoursoAccountType", () => {
  it("classe les comptes bancaires, épargne et prêts", () => {
    expect(mapBoursoAccountType({ kind: "banking", name: "Compte courant" })).toBe(
      "CHECKING",
    );
    expect(mapBoursoAccountType({ kind: "savings", name: "Livret A" })).toBe(
      "SAVINGS",
    );
    expect(mapBoursoAccountType({ kind: "saving", name: "LDDS" })).toBe(
      "SAVINGS",
    );
    expect(mapBoursoAccountType({ kind: "loans", name: "Crédit immobilier" })).toBe(
      "LOAN",
    );
    expect(mapBoursoAccountType({ kind: "loan", name: "Prêt" })).toBe("LOAN");
  });

  it("priorise le libellé d'épargne salariale sur le kind", () => {
    expect(
      mapBoursoAccountType({ kind: "trading", name: "PEE Entreprise" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapBoursoAccountType({ kind: "savings", name: "PERCOL" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapBoursoAccountType({ kind: "trading", name: "Intéressement" }),
    ).toBe("EMPLOYEE_SAVINGS");
  });

  it("distingue PEA, titres et assurance-vie", () => {
    expect(mapBoursoAccountType({ kind: "trading", name: "PEA Zen" })).toBe(
      "PEA",
    );
    expect(mapBoursoAccountType({ kind: "trading", name: "Compte titres" })).toBe(
      "SECURITIES",
    );
    expect(mapBoursoAccountType({ name: "Assurance vie" })).toBe("SECURITIES");
    expect(mapBoursoAccountType({ name: "CTO" })).toBe("SECURITIES");
    expect(mapBoursoAccountType({ name: "PEA" })).toBe("PEA");
  });

  it("reconnaît les livrets par leur nom et retourne CHECKING par défaut", () => {
    expect(mapBoursoAccountType({ name: "Livret Jeune" })).toBe("SAVINGS");
    expect(mapBoursoAccountType({ name: "LDDS" })).toBe("SAVINGS");
    expect(mapBoursoAccountType({ name: "Épargne libre" })).toBe("SAVINGS");
    expect(mapBoursoAccountType({ name: "CSL" })).toBe("SAVINGS");
    expect(mapBoursoAccountType({})).toBe("CHECKING");
    expect(mapBoursoAccountType()).toBe("CHECKING");
    expect(mapBoursoAccountType({ name: "Compte inconnu" })).toBe("CHECKING");
  });
});
