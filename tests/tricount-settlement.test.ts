// Tests du règlement d'équilibre Tricount : la dépense générée doit solder
// exactement la dette du mois, dans les deux sens et quel que soit le mode de
// répartition des dépenses existantes.
import "./shims";
import { describe, it, expect } from "vitest";
import {
  addOrUpdateExpense,
  buildSettlementExpense,
  calculateMonthlyBudgetSummary,
  calculateTricountBalance,
  getExpensesForMonth,
  isPlacementExpense,
  isSettlementPocket,
  type TricountSettlementInput,
} from "../src/utils/tricountStorage";
import { DEFAULT_SAVINGS_STRATEGY } from "../src/utils/savingsStorage";
import { buildBudgetContext } from "../src/utils/aiContext";
import type { TricountExpense, TricountPayer } from "../src/types";

const HOUSEHOLD = { enabled: true } as any;
const USER = "TestSettleUser";

const expense = (
  id: string,
  amount: number,
  payer: TricountPayer,
  splitMethod: TricountExpense["splitMethod"] = "50_50",
): TricountExpense =>
  ({
    id,
    month: "2031-04",
    date: "2031-04-10",
    label: id,
    amount,
    payerPersonId: payer,
    pocketId: "unallocated",
    splitMethod,
    createdAt: 0,
  }) as TricountExpense;

const settle = (
  debtor: TricountPayer,
  creditor: TricountPayer,
  amount: number,
  over: Partial<TricountSettlementInput> = {},
) =>
  buildSettlementExpense({
    month: "2031-04",
    debtor,
    creditor,
    amount,
    ...over,
  });

describe("buildSettlementExpense", () => {
  it("crée une dépense payée par le débiteur et imputée au créancier", () => {
    const settlement = settle("person1", "person2", 116, {
      date: "2031-04-30",
      pocketId: "poc-vie",
      pocketName: "Vie courante",
      subPocketId: "sub-courses",
      subPocketName: "Courses",
      label: "Règlement du solde",
      notes: "Équilibre du mois",
    });

    expect(settlement).not.toBeNull();
    expect(settlement).toMatchObject({
      month: "2031-04",
      date: "2031-04-30",
      amount: 116,
      payerPersonId: "person1",
      splitMethod: "100_person2",
      nature: "expense",
      source: "settlement",
      pocketId: "poc-vie",
      pocketName: "Vie courante",
      subPocketId: "sub-courses",
      subPocketName: "Courses",
      label: "Règlement du solde",
      notes: "Équilibre du mois",
    });
    expect(settlement!.id).toMatch(/^exp-settle-/);
  });

  it("inverse la répartition quand le créancier est la personne 1", () => {
    const settlement = settle("person2", "person1", 42.5);
    expect(settlement!.payerPersonId).toBe("person2");
    expect(settlement!.splitMethod).toBe("100_person1");
    expect(settlement!.amount).toBe(42.5);
  });

  it("applique les valeurs par défaut (date, poche, libellé)", () => {
    const settlement = settle("person1", "person2", 10);
    expect(settlement!.date).toBe("2031-04-01");
    expect(settlement!.pocketId).toBe("unallocated");
    expect(settlement!.pocketName).toBe("Autre / Non classé");
    expect(settlement!.label).toBe("Règlement de l'équilibre Tricount");
    expect(settlement!.subPocketId).toBeUndefined();
  });

  it("arrondit le montant au centime", () => {
    expect(settle("person1", "person2", 33.333)!.amount).toBe(33.33);
    expect(settle("person1", "person2", 33.336)!.amount).toBe(33.34);
  });

  it("refuse les montants invalides, le même débiteur/créancier et un mois vide", () => {
    expect(settle("person1", "person2", 0)).toBeNull();
    expect(settle("person1", "person2", -5)).toBeNull();
    expect(settle("person1", "person2", Number.NaN)).toBeNull();
    expect(settle("person1", "person2", Number.POSITIVE_INFINITY)).toBeNull();
    expect(settle("person1", "person1", 10)).toBeNull();
    expect(settle("person1", "person2", 10, { month: "   " })).toBeNull();
  });
});

describe("isSettlementPocket", () => {
  it("accepte les poches de dépenses de vie et de loisirs", () => {
    expect(isSettlementPocket({ category: "fixed_expense" })).toBe(true);
    expect(isSettlementPocket({ category: "leisure" })).toBe(true);
    expect(
      isSettlementPocket({ category: "investment", pocketType: "expense" }),
    ).toBe(true);
  });

  it("refuse l'épargne, les placements et une poche absente", () => {
    expect(isSettlementPocket({ category: "investment" })).toBe(false);
    expect(isSettlementPocket({ category: "savings_goal" })).toBe(false);
    expect(isSettlementPocket({ category: "emergency" })).toBe(false);
    expect(
      isSettlementPocket({ category: "fixed_expense", pocketType: "placement" }),
    ).toBe(false);
    expect(isSettlementPocket(null)).toBe(false);
  });
});

describe("soldes après règlement", () => {
  it("solde la dette quand Sophie a trop payé (Romain doit)", () => {
    const expenses = [expense("sophie-1", 232, "person2")];
    const before = calculateTricountBalance(expenses, 2000, 2000, HOUSEHOLD);
    expect(before.debtor).toBe("person1");
    expect(before.creditor).toBe("person2");
    expect(before.transferAmount).toBe(116);

    const settlement = settle(
      "person1",
      "person2",
      before.transferAmount,
    ) as TricountExpense;
    const after = calculateTricountBalance(
      [...expenses, settlement],
      2000,
      2000,
      HOUSEHOLD,
    );

    expect(after.debtor).toBe("none");
    expect(after.creditor).toBe("none");
    expect(after.transferAmount).toBe(0);
    expect(after.totalSpent).toBe(348);
    expect(after.p2PersonalSpent).toBe(116);
  });

  it("solde la dette quand Romain a trop payé (Sophie doit)", () => {
    const expenses = [expense("romain-1", 232, "person1")];
    const before = calculateTricountBalance(expenses, 2000, 2000, HOUSEHOLD);
    expect(before.debtor).toBe("person2");
    expect(before.creditor).toBe("person1");
    expect(before.transferAmount).toBe(116);

    const settlement = settle(
      "person2",
      "person1",
      before.transferAmount,
    ) as TricountExpense;
    const after = calculateTricountBalance(
      [...expenses, settlement],
      2000,
      2000,
      HOUSEHOLD,
    );

    expect(after.debtor).toBe("none");
    expect(after.transferAmount).toBe(0);
    expect(after.p1PersonalSpent).toBe(116);
  });

  it("fonctionne aussi en répartition proportionnelle", () => {
    const expenses = [expense("p-1", 160, "person2", "proportional")];
    const before = calculateTricountBalance(expenses, 3000, 1000, HOUSEHOLD);
    expect(before.debtor).toBe("person1");
    expect(before.transferAmount).toBe(120);

    const settlement = settle(
      "person1",
      "person2",
      before.transferAmount,
    ) as TricountExpense;
    const after = calculateTricountBalance(
      [...expenses, settlement],
      3000,
      1000,
      HOUSEHOLD,
    );

    expect(after.transferAmount).toBe(0);
    expect(after.debtor).toBe("none");
  });

  it("ne modifie pas les dépenses personnelles de l'autre personne", () => {
    const expenses = [expense("e-1", 90, "person2")];
    const before = calculateTricountBalance(expenses, 1000, 1000, HOUSEHOLD);
    const settlement = settle(
      before.debtor as TricountPayer,
      before.creditor as TricountPayer,
      before.transferAmount,
    ) as TricountExpense;
    const after = calculateTricountBalance(
      [...expenses, settlement],
      1000,
      1000,
      HOUSEHOLD,
    );
    expect(after.transferAmount).toBe(0);
    expect(after.p1PersonalSpent).toBe(0);
    expect(after.p2PersonalSpent).toBe(45);
  });
});

describe("isPlacementExpense", () => {
  it("reconnaît un versement d'épargne", () => {
    expect(isPlacementExpense({ nature: "placement" }, null)).toBe(true);
    expect(
      isPlacementExpense({ nature: "expense" }, { category: "investment" }),
    ).toBe(true);
  });

  it("n'assimile jamais un règlement à un versement, même en poche loisir", () => {
    expect(
      isPlacementExpense(
        { nature: "expense", source: "settlement" },
        { category: "leisure" },
      ),
    ).toBe(false);
  });

  it("laisse une dépense de vie hors des placements", () => {
    expect(
      isPlacementExpense({ nature: "expense" }, { category: "fixed_expense" }),
    ).toBe(false);
    expect(isPlacementExpense({ nature: "expense" }, null)).toBe(false);
    expect(isPlacementExpense(null, { category: "leisure" })).toBe(false);
  });
});

describe("neutralité budgétaire du règlement", () => {
  it("solde la dette sans gonfler les dépenses ni baisser la capacité d'épargne", () => {
    const month = "2031-09";
    const strategy = {
      ...DEFAULT_SAVINGS_STRATEGY,
      household: {
        enabled: true,
        person1: { id: "person1", name: "Romain" },
        person2: { id: "person2", name: "Sophie" },
        splitMode: "50_50",
      },
    } as any;

    addOrUpdateExpense(
      {
        ...expense("sep-1", 232, "person2"),
        month,
        date: `${month}-10`,
      },
      USER,
    );
    const before = calculateMonthlyBudgetSummary(month, strategy, USER);
    expect(before.totalExpenses).toBe(232);
    expect(before.balance.transferAmount).toBe(116);

    const settlement = settle("person1", "person2", 116, {
      month,
      date: `${month}-30`,
      pocketId: "poc-1",
      pocketName: "Loyer & charges fixes",
    }) as TricountExpense;
    addOrUpdateExpense(settlement, USER);

    const after = calculateMonthlyBudgetSummary(month, strategy, USER);
    expect(after.totalExpenses).toBe(232);
    expect(after.realSavingsAmount).toBe(before.realSavingsAmount);
    expect(after.p1SavingsAmount).toBe(before.p1SavingsAmount);
    expect(after.p2SavingsAmount).toBe(before.p2SavingsAmount);
    // Les totaux « Payé » restent ceux du budget, sans le règlement.
    expect(after.p1BudgetPaid).toBe(0);
    expect(after.p2BudgetPaid).toBe(232);
    expect(after.balance.transferAmount).toBe(0);
    // Le règlement reste une ligne visible du mois et de sa poche.
    expect(getExpensesForMonth(month, USER)).toHaveLength(2);
  });
});

describe("contexte IA", () => {
  it("ne présente pas un mois composé d'un seul règlement comme un mois dépensier", () => {
    const month = "2031-10";
    addOrUpdateExpense(
      settle("person1", "person2", 60, {
        month,
        date: `${month}-31`,
        label: "Règlement du solde — Romain → Sophie",
      }) as TricountExpense,
      USER,
    );

    const context = buildBudgetContext("TestSettleUser", month);
    expect(context.count).toBe(0);
    expect(context.text).toContain("Aucune dépense ni revenu");
  });

  it("exclut le règlement du compteur et des principales dépenses", () => {
    const month = "2031-11";
    addOrUpdateExpense(
      {
        ...expense("nov-1", 80, "person2"),
        month,
        date: `${month}-05`,
        label: "Courses",
      },
      USER,
    );
    addOrUpdateExpense(
      settle("person1", "person2", 40, {
        month,
        date: `${month}-30`,
        label: "Règlement du solde — Romain → Sophie",
      }) as TricountExpense,
      USER,
    );

    const context = buildBudgetContext("TestSettleUser", month);
    expect(context.count).toBe(1);
    expect(context.text).toContain("Courses");
    expect(context.text).not.toContain("Règlement du solde");
  });
});

describe("enregistrement du règlement", () => {
  it("ajoute la dépense au mois et la retrouve dans la liste", () => {
    const settlement = settle("person1", "person2", 75, {
      month: "2031-07",
      pocketId: "poc-vie",
      pocketName: "Vie courante",
    }) as TricountExpense;

    addOrUpdateExpense(settlement, USER);

    const stored = getExpensesForMonth("2031-07", USER);
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe(settlement.id);
    expect(stored[0].amount).toBe(75);
    expect(stored[0].payerPersonId).toBe("person1");
    expect(stored[0].splitMethod).toBe("100_person2");
  });

  it("ne touche pas aux dépenses des autres mois", () => {
    addOrUpdateExpense(
      {
        ...expense("juin-1", 40, "person1"),
        month: "2031-06",
        date: "2031-06-12",
      },
      USER,
    );

    const settlement = settle("person1", "person2", 75, {
      month: "2031-07",
    }) as TricountExpense;
    addOrUpdateExpense(settlement, USER);

    const june = getExpensesForMonth("2031-06", USER);
    expect(june).toHaveLength(1);
    expect(june[0].id).toBe("juin-1");
    expect(june[0].amount).toBe(40);
  });
});
