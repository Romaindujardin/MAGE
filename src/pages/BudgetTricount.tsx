import React, { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  Plus,
  Trash2,
  Edit2,
  Calendar,
  Search,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Sliders,
  User,
  Users,
  Archive,
} from "lucide-react";
import {
  TricountExpense,
  TricountIncome,
  TricountBeneficiary,
  MonthlyTricountConfig,
  TricountSplitMethod,
  TricountPayer,
  SavingsStrategy,
} from "../types";
import {
  getAvailableMonths,
  getCurrentMonthKey,
  formatMonthLabel,
  getExpensesForMonth,
  addOrUpdateExpense,
  deleteExpense,
  getIncomesForMonth,
  addOrUpdateIncome,
  deleteIncome,
  getMonthlyConfig,
  saveMonthlyConfig,
  calculateMonthlyBudgetSummary,
  isPlacementPocket,
  isSettlementPocket,
  syncTricountWithDatabase,
  buildSettlementExpense,
} from "../utils/tricountStorage";
import {
  getSavingsStrategyForMonth,
  DEFAULT_SAVINGS_STRATEGY,
  getTotalMonthlyIncome,
} from "../utils/savingsStorage";
import { useUser } from "../contexts/UserContext";
import { useCurrency, formatMoney } from "../contexts/CurrencyContext";
import { getPersonTheme, getUserAccentColor } from "../utils/theme";
import { getHouseholdMembersList, getSplitTarget } from "../utils/household";
import { getReadableTextColor } from "../utils/colorContrast";
import BudgetBackupsModal from "../components/BudgetBackupsModal";
import Modal from "../components/Modal";
import ScrollableTabs from "../components/ScrollableTabs";
import { BUDGET_HOUSEHOLD_UPDATED_EVENT } from "../utils/budgetHousehold";

const formatEur = (val: number | null | undefined): string => {
  return formatMoney(val, { fallback: "0,00 €" });
};

// En-tête de carte de poche : passe à la ligne sur mobile sans déborder.
const POCKET_HEADER_CLASS =
  "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 cursor-pointer select-none";
const POCKET_AMOUNTS_CLASS =
  "ml-auto flex min-w-0 max-w-full items-center gap-2.5";

export const getBankBadgeInfo = (
  bankAccount?: string,
  payerOrBeneficiary?: string,
): { label: string; className: string } => {
  const b = (bankAccount || "").toLowerCase();
  const isBnp =
    b.includes("bnp") ||
    b.includes("delporte") ||
    (payerOrBeneficiary === "person2" && !b.includes("bourso"));

  if (isBnp) {
    return {
      label: "BNP Paribas",
      className:
        "text-[9px] px-1.5 py-0.5 rounded font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 border border-emerald-500/20",
    };
  }

  return {
    label: "BoursoBank",
    className:
      "text-[9px] px-1.5 py-0.5 rounded font-medium bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-500/20",
  };
};

const BudgetTricount: React.FC = () => {
  const { currentUser, availableUsers } = useUser();
  useCurrency();
  const navigate = useNavigate();
  const [selectedMonth, setSelectedMonth] =
    useState<string>(getCurrentMonthKey);
  const [strategy, setStrategy] = useState<SavingsStrategy>(() => {
    try {
      return getSavingsStrategyForMonth(getCurrentMonthKey(), currentUser);
    } catch {
      return DEFAULT_SAVINGS_STRATEGY;
    }
  });

  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [expenses, setExpenses] = useState<TricountExpense[]>([]);
  const [incomes, setIncomes] = useState<TricountIncome[]>([]);
  const [monthlyConfig, setMonthlyConfig] =
    useState<MonthlyTricountConfig | null>(null);

  // Filtres et tri
  const [searchTerm, setSearchTerm] = useState("");
  const [payerFilter, setPayerFilter] = useState<string>("all");
  const [expandedPockets, setExpandedPockets] = useState<
    Record<string, boolean>
  >({});

  // Modales
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<TricountExpense | null>(
    null,
  );
  const [isIncomeItemModalOpen, setIsIncomeItemModalOpen] = useState(false);
  const [editingIncome, setEditingIncome] = useState<TricountIncome | null>(
    null,
  );
  const [isIncomeModalOpen, setIsIncomeModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [isBackupsOpen, setIsBackupsOpen] = useState(false);
  const addMenuButtonRef = useRef<HTMLButtonElement>(null);

  // Fermer le menu Ajouter avec Échap et rendre le focus au bouton.
  useEffect(() => {
    if (!showAddMenu) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowAddMenu(false);
        addMenuButtonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showAddMenu]);

  // Modale de règlement de l'équilibre (dépense d'équilibrage)
  const [isSettleModalOpen, setIsSettleModalOpen] = useState(false);
  const [settleDebtor, setSettleDebtor] = useState<string>("");
  const [settleCreditor, setSettleCreditor] = useState<string>("");
  const [settleAmount, setSettleAmount] = useState<number>(0);
  const [settlePocketId, setSettlePocketId] = useState<string>("unallocated");
  const [settleSubPocketId, setSettleSubPocketId] = useState<string>("");
  const [settleLabel, setSettleLabel] = useState<string>("");
  const settleSubmittingRef = useRef(false);

  // Formulaire de dépense / placement
  const [formDate, setFormDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [formLabel, setFormLabel] = useState("");
  const [formAmount, setFormAmount] = useState<number | "">("");
  const [formPayer, setFormPayer] = useState<TricountPayer>("person1");
  const [formPocketId, setFormPocketId] = useState<string>("unallocated");
  const [formSubPocketId, setFormSubPocketId] = useState<string>("");
  const [formSubPocketName, setFormSubPocketName] = useState<string>("");
  const [formNature, setFormNature] = useState<"expense" | "placement">(
    "expense",
  );
  const [formSplitMethod, setFormSplitMethod] =
    useState<TricountSplitMethod>("50_50");
  const [formSplitAmounts, setFormSplitAmounts] = useState<
    Record<string, string>
  >({});
  const [formNotes, setFormNotes] = useState("");

  // Formulaire d'ajout/édition de revenu détaillé
  const [incomeFormDate, setIncomeFormDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [incomeFormLabel, setIncomeFormLabel] = useState("");
  const [incomeFormAmount, setIncomeFormAmount] = useState<number | "">("");
  const [incomeFormBeneficiary, setIncomeFormBeneficiary] =
    useState<TricountBeneficiary>("person1");
  const [incomeFormNotes, setIncomeFormNotes] = useState("");

  // Formulaire de revenus globaux
  const [formMemberIncomes, setFormMemberIncomes] = useState<
    Record<string, number | "">
  >({});

  // Mode Solo / Couple / Famille : membres actifs du foyer
  const isSoloMode =
    strategy.household?.enabled === false ||
    strategy.household?.mode === "solo" ||
    (!strategy.household?.mode && availableUsers.length < 2);
  const baseP1Name = strategy.household?.person1?.name || currentUser || "Romain";
  const baseP2Name =
    strategy.household?.person2?.name ||
    availableUsers.find(
      (u) => u.toLowerCase() !== baseP1Name.toLowerCase(),
    ) ||
    "Sophie";
  const householdMembers: any[] = useMemo(() => {
    const list = getHouseholdMembersList(strategy.household);
    if (isSoloMode) {
      const primary = list[0];
      return [
        primary
          ? { ...primary, name: primary.name || baseP1Name }
          : { id: "person1", name: baseP1Name, displayName: baseP1Name },
      ];
    }
    if (list.length >= 2) return list;
    return [
      { id: "person1", name: baseP1Name, displayName: baseP1Name },
      { id: "person2", name: baseP2Name, displayName: baseP2Name },
    ];
  }, [strategy.household, isSoloMode, baseP1Name, baseP2Name]);
  const p1Name = householdMembers[0]?.name || baseP1Name;
  const p2Name = householdMembers[1]?.name || baseP2Name;
  const p1Id = householdMembers[0]?.id || "person1";
  const p2Id = householdMembers[1]?.id || p1Id;
  const p1Color = getUserAccentColor(p1Name);
  const p2Color = getUserAccentColor(p2Name);
  const p1Theme = useMemo(
    () => getPersonTheme(p1Color, p1Name),
    [p1Color, p1Name],
  );
  const p2Theme = useMemo(
    () => getPersonTheme(p2Color, p2Name),
    [p2Color, p2Name],
  );
  const memberThemes = useMemo(() => {
    const map: Record<string, ReturnType<typeof getPersonTheme>> = {};
    for (const member of householdMembers) {
      map[member.id] = getPersonTheme(
        member.color || getUserAccentColor(member.name),
        member.name,
      );
    }
    return map;
  }, [householdMembers]);
  const themeForMember = (personId: string) =>
    memberThemes[personId] || (personId === p2Id ? p2Theme : p1Theme);
  const memberName = (personId?: string): string => {
    if (!personId) return "—";
    if (personId === "shared") return "Commun";
    return (
      householdMembers.find((member) => member.id === personId)?.name ||
      (personId === "person1"
        ? p1Name
        : personId === "person2"
          ? p2Name
          : personId)
    );
  };
  const defaultMemberId =
    householdMembers.find(
      (member) =>
        member.name.toLowerCase() === currentUser.toLowerCase() ||
        (member.displayName || "").toLowerCase() ===
          currentUser.toLowerCase(),
    )?.id || p1Id;
  const getBeneficiaryLabel = (personId?: string): string =>
    personId === "shared" ? "Commun / Foyer" : memberName(personId || p1Id);
  const getBeneficiaryTheme = (personId?: string) =>
    personId === "shared"
      ? undefined
      : themeForMember(personId || p1Id);
  const resolveSplitMethodForPocket = (
    pocket: any,
    subItem?: any,
  ): TricountSplitMethod => {
    if (isSoloMode) return `100_${p1Id}`;
    const direct =
      subItem?.personId ||
      (pocket?.ownership &&
      pocket.ownership !== "shared" &&
      pocket.ownership !== "dossier"
        ? pocket.ownership
        : undefined);
    if (direct) return `100_${direct}`;
    if (pocket?.splitMethod) return pocket.splitMethod;
    return "50_50";
  };
  const initSplitAmountsForPocket = (pocket: any) => {
    const next: Record<string, string> = {};
    if (pocket?.splitMethod === "custom" && pocket.memberAmounts) {
      for (const member of householdMembers) {
        const amount = pocket.memberAmounts[member.id];
        next[member.id] = amount != null ? String(amount) : "";
      }
    }
    setFormSplitAmounts(next);
  };
  const getSplitLabel = (exp: {
    splitMethod?: string;
    splitAmounts?: Record<string, number>;
  }): { label: string; style?: React.CSSProperties } => {
    if (isSoloMode) {
      return { label: `100% ${p1Name}`, style: p1Theme.badgeStyle };
    }
    const method = exp.splitMethod || "50_50";
    const target = getSplitTarget(method, householdMembers);
    if (target) {
      return {
        label: `100% ${memberName(target)}`,
        style: themeForMember(target).badgeStyle,
      };
    }
    if (method === "proportional") {
      return { label: "Prorata", style: p1Theme.badgeStyle };
    }
    if (
      method === "custom" ||
      (exp.splitAmounts && Object.keys(exp.splitAmounts).length > 0)
    ) {
      return { label: "Montants fixes", style: p1Theme.badgeStyle };
    }
    return { label: "50/50", style: p1Theme.badgeStyle };
  };

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const loadData = () => {
    const months = getAvailableMonths(currentUser);
    setAvailableMonths(months);

    let activeMonth = selectedMonth;
    if (months.length > 0 && !months.includes(selectedMonth)) {
      activeMonth = months[0];
      setSelectedMonth(activeMonth);
    }

    const strat = getSavingsStrategyForMonth(activeMonth, currentUser);
    setStrategy(strat);

    const exps = getExpensesForMonth(activeMonth, currentUser);
    setExpenses(exps);
    const incs = getIncomesForMonth(activeMonth, currentUser);
    setIncomes(incs);
    const conf = getMonthlyConfig(activeMonth, currentUser, strat);
    setMonthlyConfig(conf);
  };

  useEffect(() => {
    syncTricountWithDatabase(currentUser).then(() => {
      loadData();
    });
    loadData();
    const handleUpdate = () => loadData();
    window.addEventListener("tricount_data_updated", handleUpdate);
    window.addEventListener("savings_strategy_updated", handleUpdate);
    window.addEventListener(BUDGET_HOUSEHOLD_UPDATED_EVENT, handleUpdate);
    return () => {
      window.removeEventListener("tricount_data_updated", handleUpdate);
      window.removeEventListener("savings_strategy_updated", handleUpdate);
      window.removeEventListener(BUDGET_HOUSEHOLD_UPDATED_EVENT, handleUpdate);
    };
  }, [selectedMonth, currentUser]);

  // Résumé et calculs budgétaires
  const summary = useMemo(() => {
    return calculateMonthlyBudgetSummary(selectedMonth, strategy, currentUser);
  }, [selectedMonth, expenses, incomes, monthlyConfig, strategy, currentUser]);

  // Règlements de l'équilibre : un ou plusieurs virements selon les membres
  const settlementList: Array<{
    debtor: string;
    creditor: string;
    amount: number;
  }> = useMemo(() => {
    const list = summary.balance.settlements;
    if (Array.isArray(list) && list.length > 0) {
      return list.map((item) => ({
        debtor: item.from,
        creditor: item.to,
        amount: item.amount,
      }));
    }
    if (
      !isSoloMode &&
      summary.balance.debtor !== "none" &&
      summary.balance.creditor !== "none" &&
      summary.balance.transferAmount > 0
    ) {
      return [
        {
          debtor: summary.balance.debtor,
          creditor: summary.balance.creditor,
          amount: summary.balance.transferAmount,
        },
      ];
    }
    return [];
  }, [summary.balance, isSoloMode]);
  const canSettle = settlementList.length > 0;

  // Date du règlement : aujourd'hui si le mois est en cours, sinon le dernier jour du mois
  const settlementDate = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    if (today.startsWith(selectedMonth)) return today;
    const [year, month] = selectedMonth.split("-").map(Number);
    if (!year || !month) return `${selectedMonth}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    return `${selectedMonth}-${String(lastDay).padStart(2, "0")}`;
  }, [selectedMonth]);

  // Répartition prorata dynamique basée sur les revenus du mois
  const totalMonthlyIncome = Object.values(summary.memberIncomes || {}).reduce(
    (sum, value) => sum + (Number(value) || 0),
    0,
  ) || (summary.p1Income || 0) + (summary.p2Income || 0);
  const p1Ratio =
    totalMonthlyIncome > 0
      ? Math.round(((summary.p1Income || 0) / totalMonthlyIncome) * 100)
      : 50;
  const p2Ratio = totalMonthlyIncome > 0 ? 100 - p1Ratio : 50;

  // Revenus prévus et gestion du déroulement des poches
  const plannedIncome = useMemo(() => {
    const fromStrategy = getTotalMonthlyIncome(strategy.incomes || []);
    if (fromStrategy > 0) return fromStrategy;
    const p1 = Number(monthlyConfig?.p1Income) || 0;
    const p2 = Number(monthlyConfig?.p2Income) || 0;
    if (p1 + p2 > 0) return p1 + p2;
    return summary.totalIncome;
  }, [strategy.incomes, monthlyConfig, summary.totalIncome]);

  const togglePocket = (pocketId: string, defaultExpanded: boolean = false) => {
    setExpandedPockets((prev) => {
      const current = prev[pocketId] !== undefined ? prev[pocketId] : defaultExpanded;
      return {
        ...prev,
        [pocketId]: !current,
      };
    });
  };

  const allPocketIds = useMemo(() => {
    const ids: string[] = ["incomes"];
    summary.expenseComparisons.forEach((c) => ids.push(c.pocketId));
    summary.placementComparisons.forEach((c) => ids.push(c.pocketId));
    return ids;
  }, [summary]);

  const areAllExpanded =
    allPocketIds.length > 0 && allPocketIds.every((id) => expandedPockets[id] === true);

  const toggleAllPockets = () => {
    if (areAllExpanded) {
      const next: Record<string, boolean> = {};
      allPocketIds.forEach((id) => {
        next[id] = false;
      });
      setExpandedPockets(next);
    } else {
      const next: Record<string, boolean> = {};
      allPocketIds.forEach((id) => {
        next[id] = true;
      });
      setExpandedPockets(next);
    }
  };

  // Ouvrir modale ajout opération (avec poche et nature optionnelles)
  const handleOpenAddExpense = (
    defaultPocketId?: string,
    defaultSubPocketId?: string,
    defaultNature?: "expense" | "placement",
    suggestedAmount?: number,
    defaultPayer?: TricountPayer,
  ) => {
    setEditingExpense(null);
    const defaultDate = `${selectedMonth}-01`;
    const today = new Date().toISOString().slice(0, 10);
    setFormDate(today.startsWith(selectedMonth) ? today : defaultDate);
    setFormLabel("");
    setFormAmount(
      suggestedAmount && suggestedAmount > 0 ? suggestedAmount : "",
    );
    const initialPayer: TricountPayer = defaultPayer || defaultMemberId;
    setFormPayer(initialPayer);

    const pocketId = defaultPocketId || "unallocated";
    setFormPocketId(pocketId);
    setFormSubPocketId(defaultSubPocketId || "");

    const pocket = strategy.pockets.find((p) => p.id === pocketId);
    const subItem = pocket?.subItems?.find((s) => s.id === defaultSubPocketId);
    setFormSubPocketName(subItem ? subItem.name : "");

    const isPlac = isPlacementPocket(pocket) || defaultNature === "placement";
    setFormNature(isPlac ? "placement" : "expense");

    const directMember =
      defaultPayer ||
      subItem?.personId ||
      (pocket?.ownership &&
      pocket.ownership !== "shared" &&
      pocket.ownership !== "dossier"
        ? pocket.ownership
        : undefined);
    if (isSoloMode) {
      setFormSplitMethod(`100_${p1Id}`);
      setFormPayer(p1Id);
    } else if (directMember) {
      setFormSplitMethod(`100_${directMember}`);
      setFormPayer(directMember);
    } else if (pocket?.splitMethod) {
      setFormSplitMethod(pocket.splitMethod);
    } else {
      setFormSplitMethod("50_50");
    }
    const initialAmounts: Record<string, string> = {};
    if (pocket?.splitMethod === "custom" && pocket.memberAmounts) {
      for (const member of householdMembers) {
        const amount = pocket.memberAmounts[member.id];
        initialAmounts[member.id] = amount != null ? String(amount) : "";
      }
    }
    setFormSplitAmounts(initialAmounts);
    setFormNotes("");
    setIsExpenseModalOpen(true);
  };

  // Ouvrir modale édition opération
  const handleOpenEditExpense = (exp: TricountExpense) => {
    setEditingExpense(exp);
    setFormDate(exp.date);
    setFormLabel(exp.label);
    setFormAmount(exp.amount);
    setFormPayer(isSoloMode ? p1Id : exp.payerPersonId || defaultMemberId);
    setFormPocketId(exp.pocketId || "unallocated");
    setFormSubPocketId(exp.subPocketId || "");
    setFormSubPocketName(exp.subPocketName || "");
    setFormSplitMethod(
      isSoloMode ? `100_${p1Id}` : exp.splitMethod || "50_50",
    );
    const editAmounts: Record<string, string> = {};
    for (const member of householdMembers) {
      const amount = exp.splitAmounts?.[member.id];
      editAmounts[member.id] = amount != null ? String(amount) : "";
    }
    setFormSplitAmounts(editAmounts);
    setFormNotes(exp.notes || "");
    const pocket = strategy.pockets.find((p) => p.id === exp.pocketId);
    setFormNature(
      exp.nature || (isPlacementPocket(pocket) ? "placement" : "expense"),
    );
    setIsExpenseModalOpen(true);
  };

  // Sauvegarder l'opération (dépense ou placement)
  const handleSaveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formLabel.trim() || formAmount === "" || Number(formAmount) <= 0) {
      alert("Veuillez saisir un libellé et un montant valide.");
      return;
    }

    const pocket = strategy.pockets.find((p) => p.id === formPocketId);
    const pocketName = pocket
      ? pocket.name
      : formPocketId === "unallocated"
        ? "Autre / Non classé"
        : "";
    const subItem = pocket?.subItems?.find((s) => s.id === formSubPocketId);
    const subPocketName = subItem
      ? subItem.name
      : formSubPocketName || undefined;

    const expenseMonth = formDate.slice(0, 7) || selectedMonth;
    const expenseAmount = Math.round(Number(formAmount) * 100) / 100;
    let splitAmounts: Record<string, number> | undefined;
    if (formSplitMethod === "custom") {
      splitAmounts = {};
      let totalShares = 0;
      for (const member of householdMembers) {
        const share =
          parseFloat(
            String(formSplitAmounts[member.id] ?? "").replace(",", "."),
          ) || 0;
        splitAmounts[member.id] = Math.round(share * 100) / 100;
        totalShares += share;
      }
      if (Math.abs(totalShares - Number(formAmount)) > 0.01) {
        alert(
          "La somme des montants fixes doit être égale au montant de l'opération.",
        );
        return;
      }
    }

    const newExpense: TricountExpense = {
      id: editingExpense
        ? editingExpense.id
        : `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      month: expenseMonth,
      date: formDate,
      label: formLabel.trim(),
      amount: expenseAmount,
      payerPersonId: formPayer,
      pocketId: formPocketId,
      pocketName,
      subPocketId: formSubPocketId || undefined,
      subPocketName,
      nature: formNature,
      splitMethod: formSplitMethod,
      splitAmounts,
      source: editingExpense?.source || "manual",
      bankAccount: editingExpense?.bankAccount,
      bankReference: editingExpense?.bankReference,
      bankRowId: editingExpense?.bankRowId,
      notes: formNotes.trim(),
      createdAt: editingExpense?.createdAt || Date.now(),
    };

    addOrUpdateExpense(newExpense, currentUser);
    setIsExpenseModalOpen(false);

    if (expenseMonth !== selectedMonth) {
      setSelectedMonth(expenseMonth);
    }
    if (newExpense.pocketId) {
      setExpandedPockets((prev) => ({ ...prev, [newExpense.pocketId]: true }));
    }

    showToast(
      editingExpense
        ? "Opération mise à jour !"
        : formNature === "placement"
          ? `Placement ajouté avec succès (${formatMonthLabel(expenseMonth)}) !`
          : `Dépense ajoutée avec succès (${formatMonthLabel(expenseMonth)}) !`,
    );
  };

  // Ouvrir le popup de règlement de l'équilibre (un virement précis)
  const handleOpenSettlement = (settlement?: {
    debtor: string;
    creditor: string;
    amount: number;
  }) => {
    const target = settlement || settlementList[0];
    if (!target || isSoloMode) return;
    settleSubmittingRef.current = false;
    setSettleDebtor(target.debtor);
    setSettleCreditor(target.creditor);
    setSettleAmount(target.amount);
    setSettlePocketId("unallocated");
    setSettleSubPocketId("");
    setSettleLabel(
      `Règlement du solde — ${memberName(target.debtor)} → ${memberName(target.creditor)}`,
    );
    setIsSettleModalOpen(true);
  };

  // Enregistrer la dépense d'équilibrage dans la poche choisie
  const handleConfirmSettlement = (e: React.FormEvent) => {
    e.preventDefault();
    // Verrou anti double-soumission : une seule écriture par ouverture.
    if (settleSubmittingRef.current) return;
    settleSubmittingRef.current = true;
    const debtor = settleDebtor;
    const creditor = settleCreditor;
    const amount = settleAmount;
    if (!debtor || !creditor || amount <= 0) {
      setIsSettleModalOpen(false);
      settleSubmittingRef.current = false;
      return;
    }

    const pocket = strategy.pockets.find((p) => p.id === settlePocketId);
    const subItem = pocket?.subItems?.find((s) => s.id === settleSubPocketId);
    const debtorName = memberName(debtor);
    const creditorName = memberName(creditor);

    const settlement = buildSettlementExpense({
      amount,
      debtor,
      creditor,
      month: selectedMonth,
      date: settlementDate,
      pocketId: settlePocketId,
      pocketName: pocket
        ? pocket.name
        : settlePocketId === "unallocated"
          ? "Autre / Non classé"
          : "",
      subPocketId: subItem ? subItem.id : undefined,
      subPocketName: subItem ? subItem.name : undefined,
      label: settleLabel,
      notes: `Équilibre Tricount ${formatMonthLabel(selectedMonth)} — ${debtorName} → ${creditorName}`,
    });

    if (!settlement) {
      settleSubmittingRef.current = false;
      showToast("Impossible d'enregistrer le règlement : montant invalide.");
      return;
    }

    addOrUpdateExpense(settlement, currentUser);
    setIsSettleModalOpen(false);
    setExpandedPockets((prev) => ({ ...prev, [settlement.pocketId]: true }));
    showToast(
      `Règlement de ${formatEur(amount)} enregistré — ${debtorName} → ${creditorName}`,
    );
  };

  const handleDeleteExpense = (id: string, label: string) => {
    if (window.confirm(`Supprimer la dépense "${label}" ?`)) {
      void deleteExpense(id, currentUser);
      showToast("Dépense supprimée.");
    }
  };

  // ===== Handlers Revenus détaillés =====
  const handleOpenAddIncome = () => {
    setEditingIncome(null);
    const defaultDate = `${selectedMonth}-01`;
    const today = new Date().toISOString().slice(0, 10);
    setIncomeFormDate(today.startsWith(selectedMonth) ? today : defaultDate);
    setIncomeFormLabel("");
    setIncomeFormAmount("");
    setIncomeFormBeneficiary(isSoloMode ? p1Id : defaultMemberId);
    setIncomeFormNotes("");
    setIsIncomeItemModalOpen(true);
  };

  const handleOpenEditIncome = (inc: TricountIncome) => {
    setEditingIncome(inc);
    setIncomeFormDate(inc.date);
    setIncomeFormLabel(inc.label);
    setIncomeFormAmount(inc.amount);
    setIncomeFormBeneficiary(
      isSoloMode
        ? p1Id
        : inc.beneficiaryPersonId || defaultMemberId,
    );
    setIncomeFormNotes(inc.notes || "");
    setIsIncomeItemModalOpen(true);
  };

  const handleSaveIncomeItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !incomeFormLabel.trim() ||
      incomeFormAmount === "" ||
      Number(incomeFormAmount) <= 0
    ) {
      alert("Veuillez saisir un libellé et un montant de revenu valide.");
      return;
    }

    const incomeMonth = incomeFormDate.slice(0, 7) || selectedMonth;

    const newIncome: TricountIncome = {
      id:
        editingIncome?.id ||
        `inc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      month: incomeMonth,
      date: incomeFormDate,
      label: incomeFormLabel.trim(),
      amount: Math.round(Number(incomeFormAmount) * 100) / 100,
      beneficiaryPersonId: isSoloMode ? p1Id : incomeFormBeneficiary,
      source: editingIncome?.source || "manual",
      bankAccount: editingIncome?.bankAccount,
      bankReference: editingIncome?.bankReference,
      bankRowId: editingIncome?.bankRowId,
      notes: incomeFormNotes.trim() || undefined,
      createdAt: editingIncome?.createdAt || Date.now(),
    };

    addOrUpdateIncome(newIncome, currentUser);
    setIsIncomeItemModalOpen(false);

    if (incomeMonth !== selectedMonth) {
      setSelectedMonth(incomeMonth);
    }
    setExpandedPockets((prev) => ({ ...prev, incomes: true }));

    showToast(
      editingIncome
        ? "Revenu mis à jour !"
        : `Revenu ajouté avec succès (${formatMonthLabel(incomeMonth)}) !`,
    );
  };

  const handleDeleteIncome = (id: string, label: string) => {
    if (window.confirm(`Supprimer le revenu "${label}" ?`)) {
      void deleteIncome(id, currentUser);
      showToast("Revenu supprimé.");
    }
  };

  // Ouvrir modale d'édition globale des revenus du mois
  const handleOpenIncomeModal = () => {
    const initial: Record<string, number | ""> = {};
    for (const member of householdMembers) {
      initial[member.id] =
        isSoloMode && member.id !== p1Id
          ? 0
          : summary.memberIncomes?.[member.id] ??
            (member.id === p1Id
              ? summary.p1Income || 0
              : member.id === p2Id
                ? summary.p2Income || 0
                : 0);
    }
    setFormMemberIncomes(initial);
    setIsIncomeModalOpen(true);
  };

  const handleSaveIncomes = (e: React.FormEvent) => {
    e.preventDefault();
    const members = isSoloMode ? [householdMembers[0]] : householdMembers;
    const values: Record<string, number> = {};
    for (const member of members) {
      const rawValue = formMemberIncomes[member.id];
      if (rawValue === "" || rawValue === undefined) return;
      values[member.id] = Number(rawValue) || 0;
    }
    const p1Val = values[p1Id] || 0;
    const p2Val = p2Id !== p1Id ? values[p2Id] || 0 : 0;

    saveMonthlyConfig(
      {
        month: selectedMonth,
        p1Income: p1Val,
        p2Income: p2Val,
        ...(householdMembers.length > 2 ? { memberIncomes: values } : {}),
        isStrategyApplied: monthlyConfig?.isStrategyApplied ?? false,
        targetSavingsRate: monthlyConfig?.targetSavingsRate,
      },
      currentUser,
    );

    // Synchroniser les opérations de revenus pour chaque membre
    const currentMonthIncomes = getIncomesForMonth(selectedMonth, currentUser);
    let offset = 0;
    for (const member of members) {
      const memberVal = values[member.id] || 0;
      const existing = currentMonthIncomes.find(
        (income) =>
          (income.beneficiaryPersonId || p1Id) === member.id,
      );
      if (memberVal > 0) {
        if (existing) {
          addOrUpdateIncome({ ...existing, amount: memberVal }, currentUser);
        } else {
          addOrUpdateIncome(
            {
              id: `inc_${Date.now()}_${member.id}`,
              month: selectedMonth,
              date: `${selectedMonth}-01`,
              label: `Salaire / Revenu net ${member.name}`,
              amount: memberVal,
              beneficiaryPersonId: member.id,
              source: "manual",
              createdAt: Date.now() + offset,
            },
            currentUser,
          );
          offset += 1;
        }
      }
    }

    loadData();
    setIsIncomeModalOpen(false);
    showToast("Revenus du mois enregistrés !");
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="app-toast flex items-center justify-center gap-2 rounded-xl bg-[#0a0a0a] px-4 py-2.5 text-center text-sm font-medium text-white shadow-xl animate-fade-in dark:bg-[#111111] dark:text-[#f5f5f5]"
        >
          <CheckCircle2
            size={16}
            className="shrink-0 text-emerald-400 dark:text-emerald-600"
          />
          {toastMessage}
        </div>
      )}

      {/* En-tête Principal */}
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <h1 className="text-2xl md:text-3xl font-bold text-[#f5f5f5]">
              Budget
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-[rgba(200,165,94,0.12)] text-[#c8a55e] border border-[rgba(200,165,94,0.25)]">
              {isSoloMode ? (
                <User className="w-3.5 h-3.5" />
              ) : (
                <Users className="w-3.5 h-3.5" />
              )}{" "}
              {isSoloMode ? "Espace Solo" : "Espace Foyer"}
            </span>
          </div>
          <p className="mt-1 hidden text-sm text-[#8a8a8a] sm:block">
            Confrontation entre vos revenus, vos dépenses réelles et les
            objectifs de votre stratégie d'épargne.
          </p>
        </div>
      </div>

      {/* Volets des Mois */}
      <div className="flex flex-col justify-between gap-2 border-b border-[rgba(255,255,255,0.06)] sm:flex-row sm:items-center sm:gap-3">
        <ScrollableTabs
          ariaLabel="Onglets des mois"
          className="flex items-center space-x-2 sm:space-x-6 py-0.5"
        >
          {availableMonths.map((m) => {
            const isActive = m === selectedMonth;
            return (
              <button
                key={m}
                type="button"
                onClick={() => setSelectedMonth(m)}
                className={`flex min-h-[44px] items-center gap-2 whitespace-nowrap border-b-2 pb-2.5 text-sm font-bold transition-all ${
                  isActive
                    ? "border-[#c8a55e] text-[#c8a55e] text-[#c8a55e]"
                    : "border-transparent text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5]"
                }`}
              >
                <Calendar
                  size={15}
                  className={isActive ? "text-[#c8a55e]" : "text-[#555555]"}
                />
                <span>{formatMonthLabel(m)}</span>
              </button>
            );
          })}
        </ScrollableTabs>

        {/* Barre d'action : boutons (passent à la ligne sur très petit écran) */}
        <div className="budget-actions flex flex-wrap items-center justify-end gap-2 pb-1 sm:pb-2">
          {/* Bouton Sauvegardes */}
          <button
            type="button"
            onClick={() => setIsBackupsOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#111111] text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)] transition shadow-xs"
            title="Enregistrer ou restaurer une sauvegarde du budget"
          >
            <Archive size={13} className="text-[#c8a55e]" />
            <span className="hidden sm:inline">Sauvegardes</span>
            <span className="sm:hidden">Sauver</span>
          </button>

          {/* Bouton Voir la Stratégie */}
          <button
            type="button"
            onClick={() => navigate(`/strategy?mois=${selectedMonth}`)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#111111] text-[#f5f5f5] hover:bg-[rgba(255,255,255,0.04)] transition shadow-xs"
            title={`Ouvrir la stratégie d'épargne de ${formatMonthLabel(selectedMonth)}`}
          >
            <Sliders size={13} className="text-primary-500" />
            <span className="hidden sm:inline">Voir la stratégie</span>
            <span className="sm:hidden">Stratégie</span>
          </button>

          {/* Bouton Unique + Regroupant les 3 Actions */}
          <div className="relative">
            <button
              ref={addMenuButtonRef}
              type="button"
              onClick={() => setShowAddMenu((prev) => !prev)}
              aria-expanded={showAddMenu}
              aria-controls="budget-add-menu"
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-[#c8a55e] hover:bg-[#d4b06a] text-[#0a0a0a] transition shadow-xs"
            >
              <Plus size={15} />
              <span>Ajouter</span>
              <ChevronDown
                size={13}
                className={`transition-transform duration-200 ${showAddMenu ? "rotate-180" : ""}`}
              />
            </button>

            {showAddMenu && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowAddMenu(false)}
                />
                <div
                  id="budget-add-menu"
                  role="group"
                  aria-label="Options d'ajout"
                  className="absolute right-0 mt-1.5 w-64 max-w-[calc(100vw-2rem)] bg-[#111111] dark:bg-[#1a1a1a] border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] rounded-xl shadow-xl z-50 py-1.5 text-xs font-medium animate-fade-in"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddMenu(false);
                      handleOpenAddIncome();
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-between transition-colors"
                  >
                    <span className="shrink-0 font-semibold whitespace-nowrap">
                      Nouveau revenu
                    </span>
                    <span className="hidden min-w-0 truncate text-[10px] text-[#555555] sm:inline-block">
                      Salaire, rente...
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddMenu(false);
                      handleOpenAddExpense();
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[rgba(255,255,255,0.04)] text-[#f5f5f5]  flex items-center justify-between transition-colors border-t border-[rgba(255,255,255,0.06)]"
                  >
                    <span className="shrink-0 font-semibold whitespace-nowrap">
                      Nouvelle dépense fixe
                    </span>
                    <span className="hidden min-w-0 truncate text-[10px] text-[#555555] sm:inline-block">
                      Loyer, courses...
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddMenu(false);
                      handleOpenAddExpense(undefined, undefined, "placement");
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 flex items-center justify-between transition-colors border-t border-[rgba(255,255,255,0.06)]"
                  >
                    <span className="shrink-0 font-semibold whitespace-nowrap">
                      Nouveau placement
                    </span>
                    <span className="hidden min-w-0 truncate text-[10px] text-[#555555] sm:inline-block">
                      PEA, livret...
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* 4 Cartes Métriques Clés du Mois */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-2 lg:grid-cols-4">
        {/* 1. Revenus Réels */}
        <div className="budget-kpi card relative flex flex-col items-start justify-center text-left group sm:items-center sm:text-center">
          <div className="budget-income-head flex w-full flex-wrap items-center justify-between gap-1 sm:w-auto sm:justify-center sm:pr-0">
            <span className="text-xs font-medium text-[#8a8a8a] sm:text-sm">
              Revenus Réels ({formatMonthLabel(selectedMonth).split(" ")[0]})
            </span>
            <button
              type="button"
              onClick={handleOpenIncomeModal}
              className="budget-income-edit text-[#555555] hover:text-[#c8a55e] dark:hover:text-primary-400 transition p-1"
              title="Ajuster les revenus réels"
            >
              <Edit2 size={13} />
            </button>
          </div>
          <div className="mt-1">
            <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400 sm:text-2xl">
              {formatEur(summary.totalIncome)}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 mt-1.5 text-[10px] leading-tight text-[#555555] sm:mt-2 sm:text-xs">
              {householdMembers.map((member, index) => {
                const income =
                  summary.memberIncomes?.[member.id] ??
                  (member.id === p1Id
                    ? summary.p1Income
                    : member.id === p2Id
                      ? summary.p2Income
                      : 0);
                return (
                  <span
                    key={member.id}
                    style={themeForMember(member.id).textStyle}
                    className="font-semibold"
                  >
                    {index > 0 && " • "}
                    {member.name}: {formatEur(income)}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* 2. Dépenses Fixes & Courantes */}
        <div className="budget-kpi card flex flex-col items-start justify-center text-left sm:items-center sm:text-center">
          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <span className="text-xs font-medium text-[#8a8a8a] sm:text-sm">
              Dépenses Fixes
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              Charges & vie
            </span>
          </div>
          <div className="mt-1">
            <div className="text-lg font-bold text-[#f5f5f5] sm:text-2xl">
              {formatEur(summary.totalExpenses)}
            </div>
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 mt-1.5 text-[10px] leading-tight text-[#555555] sm:mt-2 sm:text-xs">
              {householdMembers.map((member, index) => {
                const paid =
                  summary.memberBudgetPaid?.[member.id] ??
                  (member.id === p1Id
                    ? summary.p1BudgetPaid ?? summary.balance.totalP1Paid
                    : member.id === p2Id
                      ? summary.p2BudgetPaid ?? summary.balance.totalP2Paid
                      : 0);
                return (
                  <span
                    key={member.id}
                    style={themeForMember(member.id).textStyle}
                    className="font-medium"
                  >
                    {index > 0 && " • "}
                    {member.name}: {formatEur(paid)}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* 3. Capacité d'Épargne Réelle */}
        <div className="budget-kpi card flex flex-col items-start justify-center text-left sm:items-center sm:text-center">
          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            <span className="text-xs font-medium text-[#8a8a8a] sm:text-sm">
              Capacité d'Épargne
            </span>
            <span
              className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                summary.realSavingsAmount >= 0
                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                  : "bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300"
              }`}
            >
              {summary.realSavingsRate.toFixed(1)}%
            </span>
          </div>
          <div className="mt-1">
            <div
              className={`text-lg font-bold sm:text-2xl ${
                summary.realSavingsAmount >= 0
                  ? "text-indigo-600 dark:text-indigo-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {formatEur(summary.realSavingsAmount)}
            </div>
            <div
              className="flex items-center justify-center gap-2 mt-1.5 text-[10px] leading-tight text-[#555555] sm:mt-2 sm:text-xs"
              title={`Total placé : ${formatEur(summary.totalPlacements)} • Libre : ${formatEur(summary.unplacedSavings)}`}
            >
              {householdMembers.map((member, index) => {
                const amount =
                  summary.memberSavingsAmount?.[member.id] ??
                  (member.id === p1Id
                    ? summary.p1SavingsAmount ?? summary.realSavingsAmount
                    : member.id === p2Id
                      ? summary.p2SavingsAmount ?? 0
                      : 0);
                return (
                  <span
                    key={member.id}
                    style={themeForMember(member.id).textStyle}
                    className="font-semibold"
                  >
                    {index > 0 && " • "}
                    {member.name}: {formatEur(amount)}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        {/* 4. Équilibrage Tricount */}
        <div
          className={`budget-kpi card flex flex-col items-start justify-center text-left transition sm:items-center sm:text-center ${
            canSettle ? "cursor-pointer hover:border-[#c8a55e]/40" : ""
          }`}
          onClick={canSettle ? () => handleOpenSettlement() : undefined}
          onKeyDown={
            canSettle
              ? (e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleOpenSettlement();
                  }
                }
              : undefined
          }
          role={canSettle ? "button" : undefined}
          tabIndex={canSettle ? 0 : undefined}
          aria-label={
            canSettle
              ? `Ajouter une dépense de ${formatEur(settlementList[0]?.amount ?? 0)} pour équilibrer les comptes`
              : undefined
          }
        >
          <span className="text-xs font-medium text-[#8a8a8a] sm:text-sm">
            Équilibre Tricount
          </span>
          <div className="mt-1">
            {isSoloMode ? (
              <div>
                <div className="text-lg font-bold text-[#c8a55e] text-[#c8a55e]">
                  Mode Solo
                </div>
                <p className="text-xs text-[#555555] mt-1">
                  Gestion individuelle — 100% alloué à {p1Name}
                </p>
              </div>
            ) : settlementList.length === 0 ? (
              <div>
                <div className="text-lg font-bold text-emerald-600 dark:text-emerald-400">
                  Comptes équilibrés
                </div>
                <p className="text-xs text-[#555555] mt-1">
                  Chacun a payé sa part exacte (
                  {summary.balance.sharedExpensesCount} dépenses partagées)
                </p>
              </div>
            ) : settlementList.length === 1 ? (
              <div>
                <div className="text-lg font-bold text-[#f5f5f5]">
                  <span
                    style={
                      themeForMember(settlementList[0].debtor).textStyle
                    }
                  >
                    {memberName(settlementList[0].debtor)}
                  </span>{" "}
                  doit{" "}
                  <span className="text-[#c8a55e] font-extrabold">
                    {formatEur(settlementList[0].amount)}
                  </span>
                </div>
                <p className="text-xs text-[#555555] mt-1">
                  À rembourser à{" "}
                  <strong
                    style={
                      themeForMember(settlementList[0].creditor).textStyle
                    }
                  >
                    {memberName(settlementList[0].creditor)}
                  </strong>{" "}
                  pour clore {formatMonthLabel(selectedMonth).split(" ")[0]}
                </p>
              </div>
            ) : (
              <div className="w-full space-y-1">
                <div className="text-sm font-bold text-[#f5f5f5]">
                  {settlementList.length} règlements à faire
                </div>
                {settlementList.map((settlement, index) => (
                  <button
                    key={`${settlement.debtor}-${settlement.creditor}-${index}`}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleOpenSettlement(settlement);
                    }}
                    className="w-full text-[11px] px-2 py-1 rounded-lg border border-[rgba(255,255,255,0.08)] hover:bg-[rgba(255,255,255,0.04)] flex items-center justify-between gap-2"
                  >
                    <span>
                      {memberName(settlement.debtor)} →{" "}
                      {memberName(settlement.creditor)}
                    </span>
                    <strong className="text-[#c8a55e]">
                      {formatEur(settlement.amount)}
                    </strong>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Budget réel découpé en trois sections indépendantes */}
      <div className="space-y-4">
        {/* En-tête sobre du panneau */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-[#f5f5f5]">
              Budget Réel du mois ({formatMonthLabel(selectedMonth)})
            </h3>
            <p className="text-xs text-[#555555] mt-0.5">
              Revenus perçus, dépenses fixes et affectation de l'épargne réelle.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Barre de recherche */}
            <div className="relative">
              <Search
                size={14}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#555555]"
              />
              <input
                type="text"
                placeholder="Rechercher une opération..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="input-field pl-8 pr-2 py-1 text-xs w-36 sm:w-48"
              />
            </div>

            {/* Filtre Payeur (si couple) */}
            {!isSoloMode && (
              <select
                value={payerFilter}
                onChange={(e) => setPayerFilter(e.target.value as any)}
                className="input-field py-1 px-2 text-xs w-auto cursor-pointer"
              >
                <option value="all">Tous les membres</option>
                {householdMembers.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
            )}

            {/* Bouton Tout déplier / Tout replier */}
            <button
              type="button"
              onClick={toggleAllPockets}
              className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#141414] px-2.5 py-2 text-xs text-[#a0a0a0] transition hover:border-[rgba(255,255,255,0.15)] hover:text-[#f5f5f5]"
            >
              {areAllExpanded ? "Tout replier" : "Tout déplier"}
            </button>
          </div>
        </div>

        {/* Liste des Sections : 1. Revenus, 2. Dépenses fixes, 3. Épargne & Placements */}
        <div className="space-y-3.5">
          <div className="card p-4 sm:p-5 space-y-4">
            {/* ===== 1. POCHE REVENUS DU MOIS ===== */}
            {(() => {
              const defaultIncomeExpanded =
                searchTerm.trim().length > 0 &&
                incomes.some(
                  (i) =>
                    (i.label || "")
                      .toLowerCase()
                      .includes(searchTerm.toLowerCase()) ||
                    (i.notes || "")
                      .toLowerCase()
                      .includes(searchTerm.toLowerCase()),
                );
              const isIncomeExpanded =
                expandedPockets["incomes"] !== undefined
                  ? !!expandedPockets["incomes"]
                  : defaultIncomeExpanded;

              const percentIncomeReceived =
                plannedIncome > 0
                  ? Math.round((summary.totalIncome / plannedIncome) * 100)
                  : summary.totalIncome > 0
                    ? 100
                    : 0;
              const isIncomeTargetMet =
                summary.totalIncome >= plannedIncome && summary.totalIncome > 0;
              const incomeDiff = summary.totalIncome - plannedIncome;

              const displayedIncomes = incomes
                .filter((i) => {
                  if (payerFilter !== "all") {
                    const ben = i.beneficiaryPersonId || p1Id;
                    if (ben !== "shared" && ben !== payerFilter) return false;
                  }
                  if (searchTerm.trim()) {
                    const s = searchTerm.toLowerCase();
                    const matchLabel = (i.label || "")
                      .toLowerCase()
                      .includes(s);
                    const matchNotes = (i.notes || "")
                      .toLowerCase()
                      .includes(s);
                    if (!matchLabel && !matchNotes) return false;
                  }
                  return true;
                })
                .sort((a, b) => (b.date || "").localeCompare(a.date || ""));

              return (
                <div className="p-3.5 rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#161616] space-y-2 transition-all hover:border-[rgba(255,255,255,0.08)] dark:hover:border-[rgba(255,255,255,0.06)]">
                  {/* Ligne d'en-tête cliquable */}
                  <div
                    className="flex items-center justify-between cursor-pointer select-none"
                    onClick={() => togglePocket("incomes", defaultIncomeExpanded)}
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 bg-emerald-500" />
                      <h4 className="font-bold text-sm text-[#f5f5f5] flex items-center gap-1.5">
                        <span>Revenus perçus</span>
                        <span className="text-xs font-normal text-[#555555]">
                          ({incomes.length})
                        </span>
                      </h4>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="text-right">
                        <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                          {formatEur(summary.totalIncome)}
                        </span>
                        <span className="text-xs text-[#555555]">
                          {" "}
                          / {formatEur(plannedIncome)} prévus
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePocket("incomes", defaultIncomeExpanded);
                        }}
                        className="p-1 rounded-lg text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5] hover:bg-[#1a1a1a]/60 hover:bg-[rgba(255,255,255,0.04)] transition"
                        aria-label={
                          isIncomeExpanded
                            ? "Replier les revenus"
                            : "Dérouler les revenus"
                        }
                      >
                        {isIncomeExpanded ? (
                          <ChevronUp size={16} />
                        ) : (
                          <ChevronDown size={16} />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Barre de perception */}
                  <div className="w-full bg-[#2d2d2d] h-1.5 rounded-full overflow-hidden">
                    <div
                      className="h-full transition-all duration-300 bg-emerald-500"
                      style={{
                        width: `${Math.min(100, percentIncomeReceived)}%`,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#555555]">
                      {percentIncomeReceived}% perçu
                    </span>
                    <span
                      className={`font-semibold ${
                        isIncomeTargetMet
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-amber-600 dark:text-amber-400"
                      }`}
                    >
                      {isIncomeTargetMet
                        ? `Objectif atteint (+${formatEur(incomeDiff)})`
                        : summary.totalIncome > 0
                          ? `Reste ${formatEur(Math.abs(incomeDiff))} à percevoir`
                          : plannedIncome > 0
                            ? `Aucun revenu perçu (${formatEur(plannedIncome)} prévus)`
                            : "Aucun revenu enregistré"}
                    </span>
                  </div>

                  {/* Contenu Déroulable : Tableau des Revenus */}
                  {isIncomeExpanded && (
                    <div className="mt-3 pt-3 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] space-y-2.5 animate-fade-in">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#8a8a8a]">
                          Détail des revenus ({displayedIncomes.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenIncomeModal();
                            }}
                            className="text-[#555555] hover:text-[#8a8a8a] text-[#555555] hover:text-[#f5f5f5] text-xs hover:underline"
                          >
                            Ajuster totaux
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenAddIncome();
                            }}
                            className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline font-semibold"
                          >
                            <Plus size={13} />
                            <span>Ajouter un revenu</span>
                          </button>
                        </div>
                      </div>

                      {displayedIncomes.length === 0 ? (
                        <div className="py-4 text-center text-xs text-[#555555] bg-white/50 dark:bg-[#0a0a0a]/20 rounded-lg border border-dashed border-[rgba(255,255,255,0.06)]">
                          Aucun revenu enregistré pour ce mois.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] bg-[#111111] dark:bg-[#121212] table-cards-wrap">
                          <table className="min-w-full text-xs table-cards">
                            <thead className="bg-[#0a0a0a] dark:bg-[#181818] border-b border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-[#555555]">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Date
                                </th>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Libellé
                                </th>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Bénéficiaire
                                </th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  Montant
                                </th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  Actions
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                              {displayedIncomes.map((inc) => {
                                const ben = inc.beneficiaryPersonId || p1Id;
                                const isShared = ben === "shared";
                                const benName = getBeneficiaryLabel(ben);
                                const benTheme =
                                  getBeneficiaryTheme(ben) || p1Theme;

                                return (
                                  <tr
                                    key={inc.id}
                                    className="hover:bg-[#0a0a0a]/80 dark:hover:bg-[#1e1e1e] transition-colors"
                                  >
                                    <td data-card-primary="" data-label="Date" className="px-3 py-2 text-[#555555] whitespace-nowrap">
                                      {inc.date}
                                    </td>
                                    <td data-label="Libellé" className="px-3 py-2 font-medium text-[#f5f5f5]">
                                      <div className="flex items-center gap-1.5">
                                        <span>{inc.label}</span>
                                        {inc.source === "bank_import" && (() => {
                                          const badge = getBankBadgeInfo(inc.bankAccount, inc.beneficiaryPersonId);
                                          return (
                                            <span className={badge.className}>
                                              {badge.label}
                                            </span>
                                          );
                                        })()}
                                      </div>
                                      {inc.notes && (
                                        <div className="text-[10px] text-[#555555] truncate max-w-xs">
                                          {inc.notes}
                                        </div>
                                      )}
                                    </td>
                                    <td data-label="Bénéficiaire" className="px-3 py-2 whitespace-nowrap">
                                      <span
                                        style={
                                          isShared
                                            ? undefined
                                            : benTheme.badgeStyle
                                        }
                                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                          isShared
                                            ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300"
                                            : ""
                                        }`}
                                      >
                                        {benName}
                                      </span>
                                    </td>
                                    <td data-label="Montant" className="px-3 py-2 text-right whitespace-nowrap font-bold text-emerald-600 dark:text-emerald-400">
                                      +{formatEur(inc.amount)}
                                    </td>
                                    <td data-label="Actions" className="px-3 py-2 text-right whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-1">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleOpenEditIncome(inc)
                                          }
                                          className="p-1 text-[#555555] hover:text-emerald-600 dark:hover:text-emerald-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                          title="Modifier"
                                        >
                                          <Edit2 size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDeleteIncome(
                                              inc.id,
                                              inc.label,
                                            )
                                          }
                                          className="p-1 text-[#555555] hover:text-rose-600 dark:hover:text-rose-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                          title="Supprimer"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* ===== SECTION 2 : DÉPENSES FIXES ===== */}
          <div className="card p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between pb-1.5 border-b border-[rgba(255,255,255,0.06)]">
              <div>
                <h4 className="font-bold text-xs uppercase tracking-wider text-[#8a8a8a]">
                  2. Dépenses fixes ({summary.expenseComparisons.length} poches)
                </h4>
                <p className="text-[11px] text-[#555555]">
                  Loyer, alimentation, abonnements, charges fixes... Déduites en
                  priorité de vos revenus perçus.
                </p>
              </div>
              <div className="text-right">
                <span className="text-xs font-bold text-rose-600 dark:text-rose-400">
                  {formatEur(summary.totalExpenses)}
                </span>
                <span className="text-xs text-[#555555]">
                  {" "}
                  /{" "}
                  {formatEur(
                    summary.expenseComparisons.reduce(
                      (s, c) => s + c.plannedAmount,
                      0,
                    ),
                  )}{" "}
                  prévus
                </span>
              </div>
            </div>

            {summary.expenseComparisons.map((comp) => {
              const pocketExpenses = expenses
                .filter((e) => {
                  if (comp.pocketId === "unallocated") {
                    const exists = strategy.pockets.some(
                      (p) => p.id === e.pocketId,
                    );
                    if (e.pocketId && e.pocketId !== "unallocated" && exists) {
                      return false;
                    }
                  } else {
                    const pId = e.pocketId || "unallocated";
                    if (pId !== comp.pocketId) return false;
                  }
                  if (payerFilter !== "all" && e.payerPersonId !== payerFilter)
                    return false;
                  if (searchTerm.trim()) {
                    const s = searchTerm.toLowerCase();
                    const matchLabel = (e.label || "")
                      .toLowerCase()
                      .includes(s);
                    const matchNotes = (e.notes || "")
                      .toLowerCase()
                      .includes(s);
                    if (!matchLabel && !matchNotes) return false;
                  }
                  return true;
                })
                .sort((a, b) => (b.date || "").localeCompare(a.date || ""));

              const defaultExpanded =
                searchTerm.trim().length > 0 && pocketExpenses.length > 0;
              const isExpanded =
                expandedPockets[comp.pocketId] !== undefined
                  ? !!expandedPockets[comp.pocketId]
                  : defaultExpanded;

              const percentConsumed =
                comp.plannedAmount > 0
                  ? Math.round((comp.realSpent / comp.plannedAmount) * 100)
                  : comp.realSpent > 0
                    ? 100
                    : 0;

              const isOverBudget = comp.difference < 0;
              const pocketObj = strategy.pockets.find(
                (p) => p.id === comp.pocketId,
              );

              return (
                <div
                  key={comp.pocketId}
                  className="p-3.5 rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#161616] space-y-2 transition-all hover:border-[rgba(255,255,255,0.08)] dark:hover:border-[rgba(255,255,255,0.06)]"
                >
                  {/* Ligne d'en-tête cliquable */}
                  <div
                    className={POCKET_HEADER_CLASS}
                    onClick={() => togglePocket(comp.pocketId, defaultExpanded)}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full flex-shrink-0"
                        style={{ backgroundColor: comp.color }}
                      />
                      <h4 className="min-w-0 font-bold text-sm text-[#f5f5f5] flex flex-wrap items-center gap-1.5">
                        <span className="break-words">{comp.pocketName}</span>
                        <span className="text-xs font-normal text-[#555555]">
                          ({pocketExpenses.length})
                        </span>
                      </h4>
                      {comp.ownership && (
                        <span
                          style={
                            comp.ownership === "dossier"
                              ? undefined
                              : comp.ownership === "shared"
                                ? getSplitLabel({
                                    splitMethod: pocketObj?.splitMethod,
                                  }).style
                                : themeForMember(comp.ownership).badgeStyle
                          }
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold max-w-full break-words ${
                            comp.ownership === "dossier"
                              ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                              : ""
                          }`}
                        >
                          {comp.ownership === "dossier"
                            ? "Dossier"
                            : comp.ownership === "shared"
                              ? getSplitLabel({
                                  splitMethod: pocketObj?.splitMethod,
                                }).label
                              : memberName(comp.ownership)}
                        </span>
                      )}
                    </div>

                    <div className={POCKET_AMOUNTS_CLASS}>
                      <div className="min-w-0 text-right">
                        <span className="text-sm font-bold text-[#f5f5f5]">
                          {formatEur(comp.realSpent)}
                        </span>
                        <span className="text-xs text-[#555555] break-words">
                          {" "}
                          / {formatEur(comp.plannedAmount)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          togglePocket(comp.pocketId, defaultExpanded);
                        }}
                        className="p-1 shrink-0 rounded-lg text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5] hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                        aria-label={
                          isExpanded ? "Replier la poche" : "Dérouler la poche"
                        }
                      >
                        {isExpanded ? (
                          <ChevronUp size={16} />
                        ) : (
                          <ChevronDown size={16} />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Barre de consommation du budget */}
                  <div className="w-full bg-[#2d2d2d] h-2.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isOverBudget
                          ? "bg-rose-500"
                          : percentConsumed > 80
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                      }`}
                      style={{
                        width: `${Math.min(100, percentConsumed)}%`,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#555555]">
                      {percentConsumed}% consommé
                    </span>
                    <span
                      className={`font-semibold ${
                        isOverBudget
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      {isOverBudget
                        ? `Dépassement de +${formatEur(Math.abs(comp.difference))}`
                        : `Reste ${formatEur(comp.difference)} disponible`}
                    </span>
                  </div>

                  {/* Contenu Déroulable : Tableau des Dépenses de la poche */}
                  {isExpanded && (
                    <div className="mt-3 pt-3 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] space-y-2.5 animate-fade-in">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#8a8a8a]">
                          Détail des dépenses ({pocketExpenses.length})
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenAddExpense(
                              comp.pocketId,
                              undefined,
                              "expense",
                            );
                          }}
                          className="flex items-center gap-1 text-[#c8a55e] text-[#c8a55e] hover:underline font-semibold"
                        >
                          <Plus size={13} />
                          <span>Ajouter une dépense</span>
                        </button>
                      </div>

                      {/* Synthèse par sous-poche si la poche en a */}
                      {pocketObj?.subItems && pocketObj.subItems.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 py-1">
                          {pocketObj.subItems.map((sub) => {
                            const subSpent = pocketExpenses
                              .filter(
                                (e) =>
                                  e.subPocketId === sub.id ||
                                  (e.subPocketName &&
                                    e.subPocketName.toLowerCase() ===
                                      sub.name.toLowerCase()),
                              )
                              .reduce((sum, e) => sum + (e.amount || 0), 0);
                            return (
                              <div
                                key={sub.id}
                                className="text-[11px] px-2 py-0.5 rounded-md bg-[#161616] border border-[rgba(255,255,255,0.06)] flex items-center gap-1.5"
                              >
                                <span className="font-medium text-[#8a8a8a]">
                                  {sub.name}:
                                </span>
                                <span className="font-bold text-[#f5f5f5]">
                                  {formatEur(subSpent)}
                                </span>
                                {sub.amount > 0 && (
                                  <span className="text-[#555555]">
                                    / {formatEur(sub.amount)}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {pocketExpenses.length === 0 ? (
                        <div className="py-4 text-center text-xs text-[#555555] bg-white/50 dark:bg-[#0a0a0a]/20 rounded-lg border border-dashed border-[rgba(255,255,255,0.06)]">
                          Aucune dépense enregistrée dans cette poche pour ce
                          mois.
                        </div>
                      ) : (
                        <div className="overflow-x-auto rounded-lg border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] bg-[#111111] dark:bg-[#121212] table-cards-wrap">
                          <table className="min-w-full text-xs table-cards">
                            <thead className="bg-[#0a0a0a] dark:bg-[#181818] border-b border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-[#555555]">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Date
                                </th>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Libellé
                                </th>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Payé par
                                </th>
                                <th className="px-3 py-2 text-left font-semibold">
                                  Répartition
                                </th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  Montant
                                </th>
                                <th className="px-3 py-2 text-right font-semibold">
                                  Actions
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                              {pocketExpenses.map((exp) => {
                                const payerName = memberName(
                                  exp.payerPersonId || p1Id,
                                );
                                const payerTheme = themeForMember(
                                  exp.payerPersonId || p1Id,
                                );
                                const splitBadge = getSplitLabel(exp);

                                return (
                                  <tr
                                    key={exp.id}
                                    className="hover:bg-[#0a0a0a]/80 dark:hover:bg-[#1e1e1e] transition-colors"
                                  >
                                    <td data-card-primary="" data-label="Date" className="px-3 py-2 text-[#555555] whitespace-nowrap">
                                      {exp.date}
                                    </td>
                                    <td data-label="Libellé" className="px-3 py-2 font-medium text-[#f5f5f5]">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span>{exp.label}</span>
                                        {exp.subPocketName && (
                                          <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-[#161616] text-[#8a8a8a] border border-[rgba(255,255,255,0.06)] inline-flex items-center gap-1">
                                            ↳ {exp.subPocketName}
                                          </span>
                                        )}
                                        {exp.source === "settlement" && (
                                          <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-[#c8a55e]/15 text-[#c8a55e] border border-[#c8a55e]/30">
                                            Règlement
                                          </span>
                                        )}
                                        {exp.source === "bank_import" && (() => {
                                          const badge = getBankBadgeInfo(exp.bankAccount, exp.payerPersonId);
                                          return (
                                            <span className={badge.className}>
                                              {badge.label}
                                            </span>
                                          );
                                        })()}
                                      </div>
                                      {exp.notes && (
                                        <div className="text-[10px] text-[#555555] truncate max-w-xs">
                                          {exp.notes}
                                        </div>
                                      )}
                                    </td>
                                    <td data-label="Payé par" className="px-3 py-2 whitespace-nowrap">
                                      <span
                                        style={payerTheme.badgeStyle}
                                        className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
                                      >
                                        {payerName}
                                      </span>
                                    </td>
                                    <td data-label="Répartition" className="px-3 py-2 whitespace-nowrap">
                                      <span
                                        style={splitBadge.style}
                                        className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                                      >
                                        {splitBadge.label}
                                      </span>
                                    </td>
                                    <td data-label="Montant" className="px-3 py-2 text-right whitespace-nowrap font-bold text-[#f5f5f5]">
                                      {formatEur(exp.amount)}
                                    </td>
                                    <td data-label="Actions" className="px-3 py-2 text-right whitespace-nowrap">
                                      <div className="flex items-center justify-end gap-1">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleOpenEditExpense(exp)
                                          }
                                          className="p-1 text-[#555555] hover:text-[#c8a55e] dark:hover:text-primary-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                          title="Modifier"
                                        >
                                          <Edit2 size={13} />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDeleteExpense(
                                              exp.id,
                                              exp.label,
                                            )
                                          }
                                          className="p-1 text-[#555555] hover:text-rose-600 dark:hover:text-rose-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                          title="Supprimer"
                                        >
                                          <Trash2 size={13} />
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* ===== SECTION 3 : ÉPARGNE & AUTRES POCHES (BASÉE SUR LE RÉEL) ===== */}
          <div className="card p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[rgba(255,255,255,0.06)]">
              <div>
                <h4 className="font-bold text-xs uppercase tracking-wider text-[#8a8a8a]">
                  3. Épargne, Plaisir perso & Projets (
                  {summary.placementComparisons.length} poches)
                </h4>
                <p className="text-[11px] text-[#555555]">
                  Voyage, plaisir perso, précaution, PEA...
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-indigo-600 dark:text-indigo-400">
                  Placé : {formatEur(summary.totalPlacements)}
                </span>
                <span className="text-[#555555]">•</span>
                <span className="font-medium text-[#8a8a8a]">
                  Reste libre : {formatEur(summary.unplacedSavings)}
                </span>
              </div>
            </div>

            {summary.placementComparisons.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-center text-xs text-[#555555]">
                Aucune poche d'épargne, projet ou loisir configurée dans votre
                Stratégie.
              </div>
            ) : (
              summary.placementComparisons.map((comp) => {
                const placementOps = expenses
                  .filter((e) => {
                    if (comp.pocketId === "unallocated_placement") {
                      const exists = strategy.pockets.some(
                        (p) => p.id === e.pocketId,
                      );
                      if (e.pocketId && e.pocketId !== "unallocated" && exists) {
                        return false;
                      }
                    } else {
                      const pId = e.pocketId || "unallocated";
                      if (pId !== comp.pocketId) return false;
                    }
                    if (
                      payerFilter !== "all" &&
                      e.payerPersonId !== payerFilter
                    )
                      return false;
                    if (searchTerm.trim()) {
                      const s = searchTerm.toLowerCase();
                      const matchLabel = (e.label || "")
                        .toLowerCase()
                        .includes(s);
                      const matchNotes = (e.notes || "")
                        .toLowerCase()
                        .includes(s);
                      if (!matchLabel && !matchNotes) return false;
                    }
                    return true;
                  })
                  .sort((a, b) => (b.date || "").localeCompare(a.date || ""));

                const defaultExpanded =
                  searchTerm.trim().length > 0 && placementOps.length > 0;
                const isExpanded =
                  expandedPockets[comp.pocketId] !== undefined
                    ? !!expandedPockets[comp.pocketId]
                    : defaultExpanded;

                const allocatedFromReal = comp.allocatedFromReal ?? 0;
                const percentPlaced =
                  allocatedFromReal > 0
                    ? Math.round((comp.realSpent / allocatedFromReal) * 100)
                    : comp.realSpent > 0
                      ? 100
                      : 0;

                return (
                  <div
                    key={comp.pocketId}
                    className="p-3.5 rounded-xl border border-[rgba(255,255,255,0.06)] bg-[#161616] space-y-2 transition-all hover:border-[rgba(255,255,255,0.08)] dark:hover:border-[rgba(255,255,255,0.06)]"
                  >
                    {/* Ligne d'en-tête cliquable */}
                    <div
                      className={POCKET_HEADER_CLASS}
                      onClick={() => togglePocket(comp.pocketId, defaultExpanded)}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span
                          className="w-3 h-3 rounded-full flex-shrink-0"
                          style={{ backgroundColor: comp.color || "#6366f1" }}
                        />
                        <h4 className="min-w-0 font-bold text-sm text-[#f5f5f5] flex flex-wrap items-center gap-1.5">
                          <span className="break-words">{comp.pocketName}</span>
                          <span className="text-xs font-normal text-[#555555]">
                            ({placementOps.length})
                          </span>
                        </h4>
                        <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-300">
                          {comp.category === "leisure"
                            ? "Plaisir perso"
                            : comp.category === "savings_goal"
                              ? "Projet"
                              : comp.category === "emergency"
                                ? "Précaution"
                                : comp.category === "investment"
                                  ? "Investissement"
                                  : "Épargne"}
                        </span>
                        {comp.splitRuleLabel && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-[#1a1a1a] bg-[#161616] text-[#8a8a8a]">
                            {comp.splitRuleLabel}
                          </span>
                        )}
                      </div>

                      <div className={POCKET_AMOUNTS_CLASS}>
                        <div className="min-w-0 text-right">
                          <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400">
                            {formatEur(comp.realSpent)}
                          </span>
                          <span className="text-xs text-[#555555] break-words">
                            {" "}
                            / {formatEur(comp.allocatedFromReal)} allouable
                          </span>
                          {comp.plannedAmount > 0 && (
                            <span className="text-[10px] text-[#555555] block">
                              (Cible : {formatEur(comp.plannedAmount)})
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePocket(comp.pocketId, defaultExpanded);
                          }}
                          className="p-1 shrink-0 rounded-lg text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5] hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                          aria-label={
                            isExpanded
                              ? "Replier la poche"
                              : "Dérouler la poche"
                          }
                        >
                          {isExpanded ? (
                            <ChevronUp size={16} />
                          ) : (
                            <ChevronDown size={16} />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Barre de progression du placement */}
                    <div className="w-full bg-[#2d2d2d] h-2.5 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          (comp.remainingToPlace ?? 0) === 0 &&
                          (comp.allocatedFromReal ?? 0) > 0
                            ? "bg-emerald-500"
                            : "bg-indigo-500"
                        }`}
                        style={{
                          width: `${Math.min(100, percentPlaced)}%`,
                        }}
                      />
                    </div>

                    <div className="text-xs text-[#555555]">
                      {percentPlaced}% placé
                    </div>

                    {/* Détail par membre pour cette poche (si foyer) */}
                    {!isSoloMode && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1 pb-1">
                        {householdMembers.map((member) => {
                          const id = member.id;
                          const theme = themeForMember(id);
                          const allocated =
                            comp.memberAllocated?.[id] ??
                            (id === p1Id
                              ? comp.p1Allocated
                              : id === p2Id
                                ? comp.p2Allocated
                                : 0) ??
                            0;
                          const placed =
                            comp.memberPlaced?.[id] ??
                            (id === p1Id
                              ? comp.p1Placed
                              : id === p2Id
                                ? comp.p2Placed
                                : 0) ??
                            0;
                          const planned =
                            comp.memberPlanned?.[id] ??
                            (id === p1Id
                              ? comp.p1Planned
                              : id === p2Id
                                ? comp.p2Planned
                                : undefined);
                          const remaining =
                            comp.memberRemaining?.[id] ??
                            (id === p1Id
                              ? comp.p1Remaining
                              : id === p2Id
                                ? comp.p2Remaining
                                : 0) ??
                            0;
                          return (
                            <div
                              key={id}
                              className="p-2 rounded-lg bg-white/70 dark:bg-[#0a0a0a]/30 border border-[rgba(255,255,255,0.06)] flex items-center justify-between text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className="font-bold px-1.5 py-0.5 rounded text-[11px]"
                                  style={theme.badgeStyle}
                                >
                                  {member.name}
                                </span>
                                <div className="flex flex-col">
                                  <span className="text-[#f5f5f5] font-semibold">
                                    {formatEur(allocated)}{" "}
                                    <span className="text-[10px] font-normal text-[#555555]">
                                      à placer
                                    </span>
                                  </span>
                                  <span className="text-[10px] text-[#555555]">
                                    Déjà placé : {formatEur(placed)}
                                    {planned !== undefined &&
                                      planned !== allocated && (
                                        <span className="text-[#555555]">
                                          {" "}
                                          (Plan : {formatEur(planned)})
                                        </span>
                                      )}
                                  </span>
                                </div>
                              </div>
                              <div>
                                {remaining > 0 ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenAddExpense(
                                        comp.pocketId === "unallocated_placement"
                                          ? "unallocated"
                                          : comp.pocketId,
                                        undefined,
                                        "placement",
                                        remaining,
                                        id,
                                      );
                                    }}
                                    className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md transition hover:opacity-90 shadow-2xs"
                                    style={{
                                      backgroundColor: theme.hex,
                                      color: getReadableTextColor(theme.hex),
                                    }}
                                  >
                                    <Plus size={11} />
                                    <span>Reste {formatEur(remaining)}</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 flex items-center gap-1 px-2 py-1">
                                    ✓ Placé
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Contenu Déroulable : Tableau des Placements de la poche */}
                    {isExpanded && (
                      <div className="mt-3 pt-3 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] space-y-2.5 animate-fade-in">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#8a8a8a]">
                            Détail des placements & virements (
                            {placementOps.length})
                          </span>
                          <div className="flex items-center gap-2">
                            {!isSoloMode &&
                              householdMembers.map((member) => {
                                const remaining =
                                  comp.memberRemaining?.[member.id] ??
                                  (member.id === p1Id
                                    ? comp.p1Remaining
                                    : member.id === p2Id
                                      ? comp.p2Remaining
                                      : 0) ??
                                  0;
                                if (remaining <= 0) return null;
                                return (
                                  <button
                                    key={member.id}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenAddExpense(
                                        comp.pocketId === "unallocated_placement"
                                          ? "unallocated"
                                          : comp.pocketId,
                                        undefined,
                                        "placement",
                                        remaining,
                                        member.id,
                                      );
                                    }}
                                    className="flex items-center gap-1 text-xs font-semibold hover:underline"
                                    style={{
                                      color: themeForMember(member.id).hex,
                                    }}
                                  >
                                    <Plus size={12} />
                                    <span>+ {member.name}</span>
                                  </button>
                                );
                              })}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenAddExpense(
                                  comp.pocketId === "unallocated_placement"
                                    ? "unallocated"
                                    : comp.pocketId,
                                  undefined,
                                  "placement",
                                  (comp.remainingToPlace ?? 0) > 0
                                    ? comp.remainingToPlace
                                    : undefined,
                                );
                              }}
                              className="flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-semibold"
                            >
                              <Plus size={13} />
                              <span>Ajouter un placement</span>
                            </button>
                          </div>
                        </div>

                        {placementOps.length === 0 ? (
                          <div className="py-4 text-center text-xs text-[#555555] bg-white/50 dark:bg-[#0a0a0a]/20 rounded-lg border border-dashed border-[rgba(255,255,255,0.06)]">
                            Aucun virement ou placement enregistré dans cette
                            poche pour ce mois.
                          </div>
                        ) : (
                          <div className="overflow-x-auto rounded-lg border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] bg-[#111111] dark:bg-[#121212] table-cards-wrap">
                            <table className="min-w-full text-xs table-cards">
                              <thead className="bg-[#0a0a0a] dark:bg-[#181818] border-b border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-[#555555]">
                                <tr>
                                  <th className="px-3 py-2 text-left font-semibold">
                                    Date
                                  </th>
                                  <th className="px-3 py-2 text-left font-semibold">
                                    Libellé
                                  </th>
                                  <th className="px-3 py-2 text-left font-semibold">
                                    Payé par
                                  </th>
                                  <th className="px-3 py-2 text-left font-semibold">
                                    Répartition
                                  </th>
                                  <th className="px-3 py-2 text-right font-semibold">
                                    Montant
                                  </th>
                                  <th className="px-3 py-2 text-right font-semibold">
                                    Actions
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                {placementOps.map((exp) => {
                                  const payerName = memberName(
                                    exp.payerPersonId || p1Id,
                                  );
                                  const payerTheme = themeForMember(
                                    exp.payerPersonId || p1Id,
                                  );
                                  const splitBadge = getSplitLabel(exp);

                                  return (
                                    <tr
                                      key={exp.id}
                                      className="hover:bg-[#0a0a0a]/80 dark:hover:bg-[#1e1e1e] transition-colors"
                                    >
                                      <td data-card-primary="" data-label="Date" className="px-3 py-2 text-[#555555] whitespace-nowrap">
                                        {exp.date}
                                      </td>
                                      <td data-label="Libellé" className="px-3 py-2 font-medium text-[#f5f5f5]">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span>{exp.label}</span>
                                          <span className="text-[9px] px-1.5 py-0.2 rounded font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300">
                                            {comp.category === "leisure"
                                              ? "Loisir"
                                              : comp.category === "savings_goal"
                                                ? "Projet"
                                                : comp.category === "emergency"
                                                  ? "Précaution"
                                                  : comp.category ===
                                                      "investment"
                                                    ? "Investissement"
                                                    : "Épargne"}
                                          </span>
                                          {exp.source === "settlement" && (
                                            <span className="text-[9px] px-1.5 py-0.5 rounded font-semibold bg-[#c8a55e]/15 text-[#c8a55e] border border-[#c8a55e]/30">
                                              Règlement
                                            </span>
                                          )}
                                          {exp.source === "bank_import" && (() => {
                                            const badge = getBankBadgeInfo(exp.bankAccount, exp.payerPersonId);
                                            return (
                                              <span className={badge.className}>
                                                {badge.label}
                                              </span>
                                            );
                                          })()}
                                        </div>
                                        {exp.notes && (
                                          <div className="text-[10px] text-[#555555] truncate max-w-xs">
                                            {exp.notes}
                                          </div>
                                        )}
                                      </td>
                                      <td data-label="Payé par" className="px-3 py-2 whitespace-nowrap">
                                        <span
                                          style={payerTheme.badgeStyle}
                                          className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
                                        >
                                          {payerName}
                                        </span>
                                      </td>
                                      <td data-label="Répartition" className="px-3 py-2 whitespace-nowrap">
                                        <span
                                          style={splitBadge.style}
                                          className="text-[10px] font-semibold px-2 py-0.5 rounded-full"
                                        >
                                          {splitBadge.label}
                                        </span>
                                      </td>
                                      <td data-label="Montant" className="px-3 py-2 text-right whitespace-nowrap font-bold text-indigo-600 dark:text-indigo-400">
                                        {formatEur(exp.amount)}
                                      </td>
                                      <td data-label="Actions" className="px-3 py-2 text-right whitespace-nowrap">
                                        <div className="flex items-center justify-end gap-1">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleOpenEditExpense(exp)
                                            }
                                            className="p-1 text-[#555555] hover:text-indigo-600 dark:hover:text-indigo-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                            title="Modifier"
                                          >
                                            <Edit2 size={13} />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleDeleteExpense(
                                                exp.id,
                                                exp.label,
                                              )
                                            }
                                            className="p-1 text-[#555555] hover:text-rose-600 dark:hover:text-rose-400 rounded hover:bg-[#1a1a1a] hover:bg-[rgba(255,255,255,0.04)] transition"
                                            title="Supprimer"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* MODALE : AJOUTER / MODIFIER UNE DÉPENSE */}
      {isExpenseModalOpen && (
        <Modal
          title={
            editingExpense
              ? formNature === "placement"
                ? "Modifier le placement"
                : "Modifier la dépense"
              : formNature === "placement"
                ? "Nouveau placement / virement"
                : "Nouvelle dépense"
          }
          maxWidth="max-w-lg"
          onClose={() => setIsExpenseModalOpen(false)}
        >
          <div className="space-y-4">
            {/* Toggle Dépense de vie vs Placement / Épargne */}
            <div className="grid grid-cols-2 p-1 rounded-xl bg-[#1a1a1a] bg-[#161616]">
              <button
                type="button"
                onClick={() => setFormNature("expense")}
                className={`py-1.5 rounded-lg font-bold text-xs transition flex items-center justify-center gap-1.5 ${
                  formNature === "expense"
                    ? "bg-[#111111] text-rose-600 dark:text-rose-400 shadow-xs"
                    : "text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5]"
                }`}
              >
                <span>Dépense de vie</span>
              </button>
              <button
                type="button"
                onClick={() => setFormNature("placement")}
                className={`py-1.5 rounded-lg font-bold text-xs transition flex items-center justify-center gap-1.5 ${
                  formNature === "placement"
                    ? "bg-[#111111] text-indigo-600 dark:text-indigo-400 shadow-xs"
                    : "text-[#555555] hover:text-[#f5f5f5] hover:text-[#f5f5f5]"
                }`}
              >
                <span>Placement / Épargne</span>
              </button>
            </div>

            <form onSubmit={handleSaveExpense} className="space-y-4 text-xs">
              {/* Date & Montant */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="input-field w-full py-2"
                  />
                </div>

                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Montant (€) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="Ex: 45.50"
                    value={formAmount}
                    onChange={(e) =>
                      setFormAmount(
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="input-field w-full py-2 font-bold"
                  />
                </div>
              </div>

              {/* Libellé */}
              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Libellé / Fournisseur *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Courses Carrefour, Loyer, Restaurant..."
                  value={formLabel}
                  onChange={(e) => setFormLabel(e.target.value)}
                  className="input-field w-full py-2"
                />
              </div>

              {/* Qui a payé */}
              {!isSoloMode && (
                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Payé par *
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {householdMembers.map((member) => {
                      const theme = themeForMember(member.id);
                      const active = formPayer === member.id;
                      return (
                        <button
                          key={member.id}
                          type="button"
                          onClick={() => setFormPayer(member.id)}
                          style={active ? theme.cardStyle : undefined}
                          className={`p-2.5 rounded-xl border text-center font-bold transition flex items-center justify-center gap-2 ${
                            active
                              ? "border-current"
                              : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.04)]"
                          }`}
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={theme.dotStyle}
                          />
                          <span style={active ? theme.textStyle : undefined}>
                            {member.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Poche de Stratégie associée */}
              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Associer à une Poche de la Stratégie
                </label>
                <select
                  value={formPocketId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setFormPocketId(pid);
                    setFormSubPocketId("");
                    setFormSubPocketName("");
                    const found = strategy.pockets.find((p) => p.id === pid);
                    if (found) {
                      setFormNature(
                        isPlacementPocket(found) ? "placement" : "expense",
                      );
                      // Le payeur reste un choix explicite de l'utilisateur :
                      // changer de poche ne modifie pas qui a payé.
                      setFormSplitMethod(resolveSplitMethodForPocket(found));
                      initSplitAmountsForPocket(found);
                    } else {
                      if (!isSoloMode) setFormSplitMethod("50_50");
                      setFormSplitAmounts({});
                    }
                  }}
                  className="input-field w-full py-2"
                >
                  <option value="unallocated">Autres / Non classé</option>
                  {strategy.pockets.filter((p) => !isPlacementPocket(p))
                    .length > 0 && (
                    <optgroup label="Dépenses de vie courante & charges">
                      {strategy.pockets
                        .filter((p) => !isPlacementPocket(p))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.allocationValue}{" "}
                            {p.allocationType === "percent" ? "%" : "€"})
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {strategy.pockets.filter((p) => isPlacementPocket(p)).length >
                    0 && (
                    <optgroup label="Épargne & Placements / Investissements">
                      {strategy.pockets
                        .filter((p) => isPlacementPocket(p))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.allocationValue}{" "}
                            {p.allocationType === "percent" ? "%" : "€"})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {/* Sous-poche associée (si la poche en possède) */}
              {(() => {
                const curPocket = strategy.pockets.find(
                  (p) => p.id === formPocketId,
                );
                if (
                  !curPocket ||
                  !curPocket.subItems ||
                  curPocket.subItems.length === 0
                )
                  return null;
                return (
                  <div>
                    <label className="block font-bold text-[#8a8a8a] mb-1">
                      Sous-poche de "{curPocket.name}" (Optionnel)
                    </label>
                    <select
                      value={formSubPocketId}
                      onChange={(e) => {
                        const subId = e.target.value;
                        setFormSubPocketId(subId);
                        const subItem = curPocket.subItems?.find(
                          (s) => s.id === subId,
                        );
                        setFormSubPocketName(subItem ? subItem.name : "");
                        // Le payeur reste un choix explicite de l'utilisateur :
                        // choisir une sous-poche ne modifie pas qui a payé.
                        setFormSplitMethod(
                          resolveSplitMethodForPocket(curPocket, subItem),
                        );
                      }}
                      className="input-field w-full py-2"
                    >
                      <option value="">
                        -- Aucune sous-poche (Dépense globale) --
                      </option>
                      {curPocket.subItems.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          {sub.name}{" "}
                          {sub.amount > 0 ? `(${formatEur(sub.amount)}/m)` : ""}
                          {sub.personId ? ` · ${memberName(sub.personId)}` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}

              {/* Mode de Répartition Tricount */}
              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Répartition de la dépense *
                </label>
                {!isSoloMode ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setFormSplitMethod("50_50");
                          setFormSplitAmounts({});
                        }}
                        className={`p-2 rounded-lg border text-center font-bold transition ${
                          formSplitMethod === "50_50"
                            ? "bg-[#c8a55e] text-[#0a0a0a] border-primary-600"
                            : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[#1a1a1a]"
                        }`}
                      >
                        50 / 50
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setFormSplitMethod("proportional");
                          setFormSplitAmounts({});
                        }}
                        className={`p-2 rounded-lg border text-center font-bold transition ${
                          formSplitMethod === "proportional"
                            ? "bg-[#c8a55e] text-[#0a0a0a] border-primary-600"
                            : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[#1a1a1a]"
                        }`}
                      >
                        Prorata
                        {householdMembers.length === 2
                          ? ` (${p1Ratio}% / ${p2Ratio}%)`
                          : ""}
                      </button>

                      {householdMembers.map((member) => (
                        <button
                          key={member.id}
                          type="button"
                          onClick={() => {
                            setFormSplitMethod(`100_${member.id}`);
                            setFormSplitAmounts({});
                          }}
                          className={`p-2 rounded-lg border text-center font-bold transition ${
                            formSplitMethod === `100_${member.id}`
                              ? "bg-[#c8a55e] text-[#0a0a0a] border-primary-600"
                              : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[#1a1a1a]"
                          }`}
                        >
                          100% {member.name}
                        </button>
                      ))}

                      <button
                        type="button"
                        onClick={() => {
                          setFormSplitMethod("custom");
                          const amount = Number(formAmount) || 0;
                          const count = householdMembers.length || 1;
                          const init: Record<string, string> = {};
                          let allocated = 0;
                          householdMembers.forEach((member, index) => {
                            const share =
                              amount > 0
                                ? Math.round((amount / count) * 100) / 100
                                : 0;
                            const value =
                              index === count - 1 && amount > 0
                                ? Math.round((amount - allocated) * 100) / 100
                                : share;
                            allocated += value;
                            init[member.id] = String(value);
                          });
                          setFormSplitAmounts(init);
                        }}
                        className={`p-2 rounded-lg border text-center font-bold transition ${
                          formSplitMethod === "custom"
                            ? "bg-[#c8a55e] text-[#0a0a0a] border-primary-600"
                            : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[#1a1a1a]"
                        }`}
                      >
                        Montants fixes
                      </button>
                    </div>

                    {formSplitMethod === "custom" && (
                      <div className="p-2.5 rounded-lg border border-[rgba(255,255,255,0.08)] bg-[#0a0a0a] space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {householdMembers.map((member) => (
                            <div key={member.id}>
                              <label className="block text-[10px] font-bold text-[#8a8a8a] mb-1">
                                {member.name} (€)
                              </label>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.01"
                                min="0"
                                value={formSplitAmounts[member.id] ?? ""}
                                onChange={(e) =>
                                  setFormSplitAmounts((prev) => ({
                                    ...prev,
                                    [member.id]: e.target.value,
                                  }))
                                }
                                className="input-field w-full py-1.5"
                              />
                            </div>
                          ))}
                        </div>
                        <p className="text-[10px] text-[#8a8a8a]">
                          Somme :{" "}
                          {formatEur(
                            householdMembers.reduce(
                              (sum, member) =>
                                sum +
                                (parseFloat(
                                  String(
                                    formSplitAmounts[member.id] ?? "",
                                  ).replace(",", "."),
                                ) || 0),
                              0,
                            ),
                          )}{" "}
                          / {formatEur(Number(formAmount) || 0)}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-2.5 rounded-xl bg-[#0a0a0a] dark:bg-[#222222] border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-xs text-[#8a8a8a] font-medium">
                    Mode Solo : dépense 100% allouée à {p1Name}
                  </div>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Notes / Détails (optionnel)
                </label>
                <input
                  type="text"
                  placeholder="Commentaire ou précision..."
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="input-field w-full py-1.5"
                />
              </div>

              {/* Boutons d'action */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)]">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="btn-secondary py-2"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className={`btn-primary py-2 px-5 font-bold ${
                    formNature === "placement"
                      ? "bg-indigo-600 hover:bg-indigo-700 text-white"
                      : ""
                  }`}
                >
                  {editingExpense
                    ? "Enregistrer"
                    : formNature === "placement"
                      ? "Confirmer le placement"
                      : "Ajouter la dépense"}
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}

      {/* MODALE : RÉGLER L'ÉQUILIBRE EN UNE DÉPENSE */}
      {isSettleModalOpen && canSettle && (
        <Modal
          title="Régler l'équilibre du mois"
          maxWidth="max-w-md"
          onClose={() => setIsSettleModalOpen(false)}
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#c8a55e]/25 bg-[#161616] p-3.5 space-y-1.5">
              <p className="text-sm font-bold text-[#f5f5f5]">
                <span style={themeForMember(settleDebtor).textStyle}>
                  {memberName(settleDebtor)}
                </span>{" "}
                doit{" "}
                <span className="text-[#c8a55e] font-extrabold text-base">
                  {formatEur(settleAmount)}
                </span>{" "}
                à{" "}
                <span style={themeForMember(settleCreditor).textStyle}>
                  {memberName(settleCreditor)}
                </span>
              </p>
              <p className="text-[11px] leading-relaxed text-[#8a8a8a]">
                Une dépense de {formatEur(settleAmount)} sera ajoutée, payée par{" "}
                <strong className="text-[#f5f5f5]">
                  {memberName(settleDebtor)}
                </strong>{" "}
                et imputée à 100 % à{" "}
                <strong className="text-[#f5f5f5]">
                  {memberName(settleCreditor)}
                </strong>
                . La dette est soldée et le budget du mois reste inchangé.
              </p>
            </div>

            <form onSubmit={handleConfirmSettlement} className="space-y-4">
              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Poche de la dépense
                </label>
                <select
                  value={settlePocketId}
                  onChange={(e) => {
                    setSettlePocketId(e.target.value);
                    setSettleSubPocketId("");
                  }}
                  className="input-field w-full py-2"
                >
                  <option value="unallocated">Autres / Non classé</option>
                  {strategy.pockets.filter((p) => isSettlementPocket(p)).length >
                    0 && (
                    <optgroup label="Charges fixes, dépenses de vie & loisirs">
                      {strategy.pockets
                        .filter((p) => isSettlementPocket(p))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.allocationValue}{" "}
                            {p.allocationType === "percent" ? "%" : "€"})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              {(() => {
                const curPocket = strategy.pockets.find(
                  (p) => p.id === settlePocketId,
                );
                if (
                  !curPocket ||
                  !curPocket.subItems ||
                  curPocket.subItems.length === 0
                )
                  return null;
                return (
                  <div>
                    <label className="block font-bold text-[#8a8a8a] mb-1">
                      Sous-poche de "{curPocket.name}" (Optionnel)
                    </label>
                    <select
                      value={settleSubPocketId}
                      onChange={(e) => setSettleSubPocketId(e.target.value)}
                      className="input-field w-full py-2"
                    >
                      <option value="">
                        -- Aucune sous-poche (Dépense globale) --
                      </option>
                      {curPocket.subItems.map((sub) => (
                        <option key={sub.id} value={sub.id}>
                          {sub.name}
                          {sub.amount > 0 ? ` (${formatEur(sub.amount)}/m)` : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })()}

              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Libellé de la dépense
                </label>
                <input
                  type="text"
                  value={settleLabel}
                  onChange={(e) => setSettleLabel(e.target.value)}
                  placeholder="Règlement du solde..."
                  className="input-field w-full py-2"
                />
              </div>

              <p className="text-[10px] text-[#555555] leading-relaxed">
                Datée du {settlementDate}. Le règlement reste visible dans la
                poche choisie mais n'entre pas dans les dépenses réelles du mois.
              </p>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[rgba(255,255,255,0.06)]">
                <button
                  type="button"
                  onClick={() => setIsSettleModalOpen(false)}
                  className="btn-secondary py-2"
                >
                  Annuler
                </button>
                <button type="submit" className="btn-primary py-2 px-5 font-bold">
                  Équilibrer les comptes
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}

      {/* MODALE : AJOUTER / MODIFIER UN REVENU DÉTAILLÉ */}
      {isIncomeItemModalOpen && (
        <Modal
          title={editingIncome ? "Modifier le revenu" : "Nouveau revenu"}
          maxWidth="max-w-md"
          onClose={() => setIsIncomeItemModalOpen(false)}
        >
            <form onSubmit={handleSaveIncomeItem} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Date de perception *
                  </label>
                  <input
                    type="date"
                    required
                    value={incomeFormDate}
                    onChange={(e) => setIncomeFormDate(e.target.value)}
                    className="input-field w-full py-1.5"
                  />
                </div>

                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Montant net perçu (€) *
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="Ex: 2400.00"
                    value={incomeFormAmount}
                    onChange={(e) =>
                      setIncomeFormAmount(
                        e.target.value === "" ? "" : Number(e.target.value),
                      )
                    }
                    className="input-field w-full py-1.5 font-bold text-emerald-600 dark:text-emerald-400"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Libellé du revenu *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Salaire, Prime, Vente, Remboursement..."
                  value={incomeFormLabel}
                  onChange={(e) => setIncomeFormLabel(e.target.value)}
                  className="input-field w-full py-1.5"
                />
              </div>

              {!isSoloMode ? (
                <div>
                  <label className="block font-bold text-[#8a8a8a] mb-1">
                    Bénéficiaire du revenu *
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {householdMembers.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => setIncomeFormBeneficiary(member.id)}
                        className={`p-2 rounded-xl border text-center font-bold transition ${
                          incomeFormBeneficiary === member.id
                            ? "bg-primary-50 text-[#c8a55e] border-[#c8a55e] dark:bg-primary-950/40"
                            : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.04)]"
                        }`}
                      >
                        {member.name}
                      </button>
                    ))}

                    <button
                      type="button"
                      onClick={() => setIncomeFormBeneficiary("shared")}
                      className={`p-2 rounded-xl border text-center font-bold transition ${
                        incomeFormBeneficiary === "shared"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "border-[rgba(255,255,255,0.06)] text-[#8a8a8a] hover:bg-[rgba(255,255,255,0.04)]"
                      }`}
                    >
                      Commun (réparti)
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-2.5 rounded-xl bg-[#0a0a0a] dark:bg-[#222222] border border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)] text-xs text-[#8a8a8a] font-medium">
                  Mode Solo : revenu 100% alloué à {p1Name}
                </div>
              )}

              <div>
                <label className="block font-bold text-[#8a8a8a] mb-1">
                  Notes / Détails (optionnel)
                </label>
                <input
                  type="text"
                  placeholder="Commentaire ou précision..."
                  value={incomeFormNotes}
                  onChange={(e) => setIncomeFormNotes(e.target.value)}
                  className="input-field w-full py-1.5"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)]">
                <button
                  type="button"
                  onClick={() => setIsIncomeItemModalOpen(false)}
                  className="btn-secondary py-1.5"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="btn-primary py-1.5 px-4 font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {editingIncome ? "Enregistrer" : "Ajouter le revenu"}
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* MODALE : AJUSTER LES REVENUS RÉELS DU MOIS */}
      {isIncomeModalOpen && (
        <Modal
          title={`Revenus Réels de ${formatMonthLabel(selectedMonth)}`}
          maxWidth="max-w-md"
          onClose={() => setIsIncomeModalOpen(false)}
        >
            <form onSubmit={handleSaveIncomes} className="space-y-4 text-xs">
              <p className="text-[#555555]">
                Indiquez les revenus nets réellement perçus pour ce mois
                (salaires, primes, dividendes...) pour calculer le vrai taux
                d'épargne.
              </p>

              {(isSoloMode
                ? householdMembers.slice(0, 1)
                : householdMembers
              ).map((member) => (
                <div key={member.id}>
                  <label className="block font-bold text-[#8a8a8a] mb-1 flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={themeForMember(member.id).dotStyle}
                    />
                    Revenu net réel de {member.name} (€)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    required
                    value={formMemberIncomes[member.id] ?? ""}
                    onChange={(e) =>
                      setFormMemberIncomes((prev) => ({
                        ...prev,
                        [member.id]:
                          e.target.value === ""
                            ? ""
                            : Number(e.target.value),
                      }))
                    }
                    className="input-field w-full py-2 font-bold"
                  />
                </div>
              ))}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[rgba(255,255,255,0.06)] border-[rgba(255,255,255,0.06)]">
                <button
                  type="button"
                  onClick={() => setIsIncomeModalOpen(false)}
                  className="btn-secondary py-2"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="btn-primary py-2 px-5 font-bold"
                >
                  Enregistrer
                </button>
              </div>
            </form>
        </Modal>
      )}

      <BudgetBackupsModal
        open={isBackupsOpen}
        onClose={() => setIsBackupsOpen(false)}
      />
    </div>
  );
};

export default BudgetTricount;
