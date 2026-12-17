// Contrat du mapping BNP Paribas : typage des comptes, transactions et
// validation des exports avant toute écriture.
import { describe, expect, it } from "vitest";
import {
  applyBnpExport,
  mapBnpAccountType,
  mapBnpTransaction,
} from "../../server/services/bnpSidecarService.js";

describe("BNP — mapBnpAccountType", () => {
  it("classe les kinds explicites et le PEA", () => {
    expect(mapBnpAccountType({ kind: "loan", name: "Prêt" })).toBe("LOAN");
    expect(mapBnpAccountType({ kind: "trading", name: "PEA BNP" })).toBe("PEA");
    expect(mapBnpAccountType({ kind: "trading", name: "Compte titres" })).toBe(
      "SECURITIES",
    );
    expect(mapBnpAccountType({ kind: "securities", name: "CTO" })).toBe(
      "SECURITIES",
    );
    expect(mapBnpAccountType({ kind: "insurance", name: "Assurance vie" })).toBe(
      "SECURITIES",
    );
    expect(mapBnpAccountType({ kind: "life_insurance", name: "PER" })).toBe(
      "SECURITIES",
    );
    expect(mapBnpAccountType({ kind: "savings", name: "Livret A" })).toBe(
      "SAVINGS",
    );
    expect(mapBnpAccountType({ kind: "deposit", name: "PEA" })).toBe("PEA");
    expect(mapBnpAccountType({ kind: "banking", name: "Compte courant" })).toBe(
      "CHECKING",
    );
    expect(mapBnpAccountType({ type: "checking", name: "Compte" })).toBe(
      "CHECKING",
    );
  });

  it("un prêt reste un prêt même avec un libellé ambigu", () => {
    expect(
      mapBnpAccountType({
        kind: "loan",
        name: "Prêt participation PEE",
        product: "PERCO",
      }),
    ).toBe("LOAN");
  });

  it("détecte l'épargne salariale par le libellé ou le produit", () => {
    expect(
      mapBnpAccountType({ kind: "savings", name: "PEE", product: "BNP" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(
      mapBnpAccountType({ kind: "trading", name: "Épargne salariale" }),
    ).toBe("EMPLOYEE_SAVINGS");
    expect(mapBnpAccountType({ product: "PERCOL" })).toBe("EMPLOYEE_SAVINGS");
    expect(mapBnpAccountType({ name: "Intéressement" })).toBe(
      "EMPLOYEE_SAVINGS",
    );
  });

  it("classe par libellé en l'absence de kind puis retombe sur OTHER", () => {
    expect(mapBnpAccountType({ name: "PEA BNP" })).toBe("PEA");
    expect(mapBnpAccountType({ name: "Livret A" })).toBe("SAVINGS");
    expect(mapBnpAccountType({ name: "LDDS" })).toBe("SAVINGS");
    expect(mapBnpAccountType({ name: "Assurance vie" })).toBe("SECURITIES");
    expect(mapBnpAccountType({ name: "Compte titres" })).toBe("SECURITIES");
    expect(mapBnpAccountType({ name: "Crédit auto" })).toBe("LOAN");
    expect(mapBnpAccountType({ name: "Compte courant" })).toBe("OTHER");
    expect(mapBnpAccountType({ name: "Banque inconnue" })).toBe("OTHER");
    expect(mapBnpAccountType({})).toBe("OTHER");
    expect(mapBnpAccountType()).toBe("OTHER");
  });
});

describe("BNP — mapBnpTransaction", () => {
  it("mappe une transaction complète avec dates, libellé et contrepartie", () => {
    const mapped = mapBnpTransaction(
      {
        id: "tx-1",
        bookingDate: "2026-02-01T08:00:00Z",
        valueDate: "2026-02-02",
        amount: "-12.5",
        currency: "EUR",
        description: "Carte &amp; courses",
        counterparty: { name: "Boulangerie" },
        category: "Alimentation",
        status: "PDNG",
      },
      "acc-key",
    );
    expect(mapped).toEqual({
      externalId: "tx-1",
      dedupKey: "bnp:acc-key:tx-1",
      date: "2026-02-01",
      valueDate: "2026-02-02",
      amount: -12.5,
      currency: "EUR",
      label: "Carte & courses",
      counterparty: "Boulangerie",
      category: "Alimentation",
      pending: true,
    });
  });

  it("gère les dates de repli, les lignes de description et les champs absents", () => {
    const mapped = mapBnpTransaction(
      {
        entryReference: "REF-9",
        transactionDate: "2026-03-10",
        descriptionLines: ["Virement", "reçu"],
        amount: "abc",
        status: "BOOK",
      },
      "acc",
    );
    expect(mapped.externalId).toBe("REF-9");
    expect(mapped.date).toBe("2026-03-10");
    expect(mapped.valueDate).toBeNull();
    expect(mapped.label).toBe("Virement reçu");
    expect(mapped.amount).toBe(0);
    expect(mapped.currency).toBe("EUR");
    expect(mapped.pending).toBe(false);
    expect(mapped.counterparty).toBeNull();
    expect(mapped.category).toBeNull();
  });

  it("utilise transactionId, valueDate seule, et les valeurs par défaut", () => {
    const withRef = mapBnpTransaction(
      { transactionId: "TXID", valueDate: "2026-04-01", counterparty: "Paul" },
      "acc",
    );
    expect(withRef.externalId).toBe("TXID");
    expect(withRef.date).toBe("2026-04-01");
    expect(withRef.label).toBe("Transaction BNP");
    expect(withRef.counterparty).toBe("Paul");

    const withoutId = mapBnpTransaction(
      { bookingDate: "2026-04-02", amount: 50, description: "Chèque" },
      "acc-2",
    );
    expect(withoutId.externalId).toBeNull();
    expect(withoutId.dedupKey).toBe("bnp:acc-2:2026-04-02:50:Chèque");
  });

  it("respecte un dedupKey explicite et un statut PDNG en minuscules", () => {
    const mapped = mapBnpTransaction({
      dedupKey: "personnalise",
      status: "pdng",
    });
    expect(mapped.dedupKey).toBe("personnalise");
    expect(mapped.pending).toBe(true);
    expect(mapped.date).toBeNull();
    expect(mapped.valueDate).toBeNull();
  });
});

describe("BNP — validation des exports", () => {
  const callApply = (payload: unknown) =>
    applyBnpExport({
      repository: {},
      userId: "u1",
      connection: { id: "conn" },
      payload,
    });

  it("refuse un export sans liste de comptes", () => {
    expect(() => callApply(null)).toThrow(/liste de comptes absente/);
    try {
      callApply({});
    } catch (error: any) {
      expect(error.code).toBe("BNP_INVALID_PAYLOAD");
      expect(error.status).toBe(502);
    }
  });

  it("refuse un schéma inconnu ou un export vide", () => {
    try {
      callApply({ schema: "autre/v9", accounts: [] });
      expect.unreachable();
    } catch (error: any) {
      expect(error.code).toBe("BNP_INVALID_SCHEMA");
      expect(error.status).toBe(502);
      expect(error.message).toContain("autre/v9");
    }

    try {
      callApply({ schema: "bnp-sidecar/export/v1", accounts: [] });
      expect.unreachable();
    } catch (error: any) {
      expect(error.code).toBe("BNP_NO_ACCOUNTS");
      expect(error.status).toBe(502);
    }
  });
});
