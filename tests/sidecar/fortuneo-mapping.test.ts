// Contrat du mapping Fortuneo : typage des comptes, transactions, positions
// (y compris liquidités et tickers entre parenthèses) et validation d'export.
import { describe, expect, it } from "vitest";
import {
  applyFortuneoExport,
  isFortuneoLiquidityPosition,
  mapFortuneoAccountType,
  mapFortuneoPosition,
  mapFortuneoTransaction,
} from "../../server/services/fortuneoSidecarService.js";

describe("Fortuneo — mapFortuneoAccountType", () => {
  it("classe les kinds explicites", () => {
    expect(mapFortuneoAccountType({ kind: "loan", label: "Prêt" })).toBe("LOAN");
    expect(
      mapFortuneoAccountType({ kind: "trading", label: "PEA Fortuneo" }),
    ).toBe("PEA");
    expect(
      mapFortuneoAccountType({ kind: "trading", label: "Compte titres" }),
    ).toBe("SECURITIES");
    expect(
      mapFortuneoAccountType({ kind: "insurance", label: "Assurance vie" }),
    ).toBe("SECURITIES");
    expect(mapFortuneoAccountType({ kind: "savings", label: "Livret A" })).toBe(
      "SAVINGS",
    );
    expect(mapFortuneoAccountType({ kind: "deposit", label: "PEA" })).toBe(
      "PEA",
    );
    expect(
      mapFortuneoAccountType({ kind: "banking", label: "Compte courant" }),
    ).toBe("CHECKING");
    expect(mapFortuneoAccountType({ type: "checking", label: "Compte" })).toBe(
      "CHECKING",
    );
  });

  it("détecte l'épargne salariale avant les autres catégories", () => {
    expect(
      mapFortuneoAccountType({ kind: "trading", label: "PEE" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapFortuneoAccountType({ kind: "savings", label: "PERCO" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapFortuneoAccountType({ label: "Intéressement" }),
    ).toBe("EMPLOYEE_SAVINGS");
  });

  it("classe par libellé et typeLabel puis retombe sur OTHER", () => {
    expect(mapFortuneoAccountType({ label: "PEA" })).toBe("PEA");
    expect(mapFortuneoAccountType({ label: "Livret A" })).toBe("SAVINGS");
    expect(mapFortuneoAccountType({ label: "LDDS" })).toBe("SAVINGS");
    expect(mapFortuneoAccountType({ typeLabel: "Assurance vie" })).toBe(
      "SECURITIES",
    );
    expect(mapFortuneoAccountType({ label: "Compte titres" })).toBe(
      "SECURITIES",
    );
    expect(mapFortuneoAccountType({ label: "Prêt immobilier" })).toBe("LOAN");
    expect(mapFortuneoAccountType({ label: "Crédit conso" })).toBe("LOAN");
    expect(mapFortuneoAccountType({ label: "Compte courant" })).toBe("OTHER");
    expect(mapFortuneoAccountType({ label: "Banque X" })).toBe("OTHER");
    expect(mapFortuneoAccountType({})).toBe("OTHER");
    expect(mapFortuneoAccountType()).toBe("OTHER");
  });
});

describe("Fortuneo — mapFortuneoTransaction", () => {
  it("mappe une transaction avec identifiant et dates de repli", () => {
    const mapped = mapFortuneoTransaction(
      {
        id: "tx-1",
        rdate: "2026-02-01T10:00:00Z",
        vdate: "2026-02-02",
        amount: "-42.10",
        currency: "EUR",
        label: "Achat &amp; divers",
        counterparty: "Marchand",
        category: "Loisirs",
        coming: true,
      },
      "acc-1",
    );
    expect(mapped).toEqual({
      externalId: "tx-1",
      dedupKey: "fortuneo:acc-1:tx-1",
      date: "2026-02-01",
      valueDate: "2026-02-02",
      amount: -42.1,
      currency: "EUR",
      label: "Achat & divers",
      counterparty: "Marchand",
      category: "Loisirs",
      pending: true,
    });
  });

  it("gère les champs absents et les valeurs par défaut", () => {
    const mapped = mapFortuneoTransaction({}, "acc-2");
    expect(mapped.externalId).toBeNull();
    expect(mapped.date).toBeNull();
    expect(mapped.valueDate).toBeNull();
    expect(mapped.amount).toBe(0);
    expect(mapped.currency).toBe("EUR");
    expect(mapped.label).toBe("Transaction Fortuneo");
    expect(mapped.counterparty).toBeNull();
    expect(mapped.category).toBeNull();
    expect(mapped.pending).toBe(false);
    expect(mapped.dedupKey).toBe("fortuneo:acc-2:null:0:Transaction Fortuneo");
  });

  it("utilise raw en repli du libellé, bdate en dernier repli et ignore l'id 0", () => {
    const mapped = mapFortuneoTransaction(
      { id: 0, bdate: "2026-03-03", raw: "Libellé brut", amount: "15" },
      "acc",
    );
    expect(mapped.externalId).toBeNull();
    expect(mapped.date).toBe("2026-03-03");
    expect(mapped.valueDate).toBeNull();
    expect(mapped.label).toBe("Libellé brut");
    expect(mapped.dedupKey).toBe("fortuneo:acc:2026-03-03:15:Libellé brut");
  });

  it("respecte dedupKey explicite et le champ coming booléen", () => {
    const mapped = mapFortuneoTransaction({
      dedupKey: "cle-perso",
      coming: 0,
      date: "2026-04-01",
    });
    expect(mapped.dedupKey).toBe("cle-perso");
    expect(mapped.pending).toBe(false);
  });
});

describe("Fortuneo — positions et liquidités", () => {
  it("identifie la ligne Liquidités par code ou libellé normalisé", () => {
    expect(isFortuneoLiquidityPosition({ code: "XX-liquidity" })).toBe(true);
    expect(isFortuneoLiquidityPosition({ code: "XX-LIQUIDITY" })).toBe(true);
    expect(isFortuneoLiquidityPosition({ label: "Liquidités" })).toBe(true);
    expect(isFortuneoLiquidityPosition({ label: "Liquidites" })).toBe(true);
    expect(isFortuneoLiquidityPosition({ description: "&nbsp;LIQUIDITÉS&nbsp;" })).toBe(
      true,
    );
    expect(isFortuneoLiquidityPosition({ code: "cw8", label: "Liquidités" })).toBe(
      false,
    );
    expect(isFortuneoLiquidityPosition({ label: "Liquidités PEA" })).toBe(false);
    expect(isFortuneoLiquidityPosition({})).toBe(false);
    expect(isFortuneoLiquidityPosition()).toBe(false);
  });

  it("mappe une position avec ISIN, quantité, prix et valeur", () => {
    const mapped = mapFortuneoPosition(
      {
        code: "FR0000120271",
        codeType: "ISIN",
        label: "TotalEnergies &amp; Cie",
        quantity: 10,
        unitPrice: 55.5,
        unitValue: 58.25,
        valuation: 582.5,
        currency: "EUR",
        assetCategory: "action",
        stockMarket: "Euronext Paris",
      },
      { currency: "USD" },
    );
    expect(mapped).toEqual({
      isin: "FR0000120271",
      ticker: null,
      name: "TotalEnergies & Cie",
      quantity: 10,
      costBasis: 555,
      price: 58.25,
      value: 582.5,
      currency: "EUR",
      assetClass: "EQUITY",
      metadata: {
        fortuneoCode: "FR0000120271",
        codeType: "ISIN",
        stockMarket: "Euronext Paris",
      },
    });
  });

  it("extrait le ticker entre parenthèses et calcule la valeur sans valuation", () => {
    const mapped = mapFortuneoPosition(
      {
        code: "CW8",
        codeType: "TICKER",
        description: "Amundi MSCI World (CW8)",
        quantity: 3,
        unitValue: 500.123,
      },
      { currency: "EUR" },
    );
    expect(mapped.isin).toBeNull();
    expect(mapped.ticker).toBe("CW8");
    expect(mapped.name).toBe("Amundi MSCI World (CW8)");
    expect(mapped.value).toBe(1500.37);
    expect(mapped.price).toBe(500.123);
    expect(mapped.costBasis).toBeNull();
    expect(mapped.assetClass).toBe("EQUITY");
    expect(mapped.currency).toBe("EUR");
  });

  it("déduit le ticker du libellé et retombe sur les valeurs par défaut", () => {
    const mapped = mapFortuneoPosition(
      {
        label: "ETF Monde (CW8)",
        quantity: "2.5",
        unitPrice: "10",
        assetCategory: "obligation",
      },
      { currency: "CHF" },
    );
    expect(mapped.isin).toBeNull();
    expect(mapped.ticker).toBe("CW8");
    expect(mapped.name).toBe("ETF Monde (CW8)");
    expect(mapped.quantity).toBe(2.5);
    expect(mapped.price).toBe(10);
    expect(mapped.value).toBe(25);
    expect(mapped.costBasis).toBe(25);
    expect(mapped.currency).toBe("CHF");
    expect(mapped.assetClass).toBe("BOND");
    expect(mapped.metadata).toEqual({
      fortuneoCode: null,
      codeType: null,
      stockMarket: null,
    });
  });

  it("normalise un code ISIN minuscule et gère les valeurs invalides", () => {
    const mapped = mapFortuneoPosition(
      {
        code: "fr0000120271",
        codeType: "OTHER",
        quantity: "abc",
        unitPrice: "abc",
        valuation: null,
      },
      {},
    );
    expect(mapped.isin).toBe("FR0000120271");
    expect(mapped.ticker).toBe("fr0000120271");
    expect(mapped.quantity).toBe(0);
    expect(mapped.value).toBeNull();
    expect(mapped.costBasis).toBeNull();
    expect(mapped.currency).toBe("EUR");
    expect(mapped.name).toBe("fr0000120271");
  });

  it("utilise stockSymbol comme ticker et détecte un ISIN dans stockSymbol", () => {
    const mapped = mapFortuneoPosition({
      code: "XX",
      stockSymbol: "FR0000131104",
      label: "BNP Paribas",
    });
    expect(mapped.isin).toBe("FR0000131104");
    expect(mapped.ticker).toBe("FR0000131104");
    expect(mapped.name).toBe("BNP Paribas");
    expect(mapped.assetClass).toBe("EQUITY");
  });
});

describe("Fortuneo — validation des exports", () => {
  const callApply = (payload: unknown) =>
    applyFortuneoExport({
      repository: {},
      userId: "u1",
      connection: { id: "conn" },
      payload,
    });

  it("refuse un export sans liste de comptes", () => {
    try {
      callApply(null);
      expect.unreachable();
    } catch (error: any) {
      expect(error.code).toBe("FORTUNEO_INVALID_PAYLOAD");
      expect(error.status).toBe(502);
      expect(error.message).toContain("liste de comptes absente");
    }
  });

  it("refuse un schéma inconnu ou un export vide", () => {
    try {
      callApply({ schema: "fortuneo/v0", accounts: [] });
      expect.unreachable();
    } catch (error: any) {
      expect(error.code).toBe("FORTUNEO_INVALID_SCHEMA");
      expect(error.status).toBe(502);
      expect(error.message).toContain("fortuneo/v0");
    }

    try {
      callApply({ schema: "fortuneo-sidecar/export/v1", accounts: [] });
      expect.unreachable();
    } catch (error: any) {
      expect(error.code).toBe("FORTUNEO_NO_ACCOUNTS");
      expect(error.status).toBe(502);
      expect(error.message).toContain("Aucun compte Fortuneo");
    }
  });
});
