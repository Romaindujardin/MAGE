// Blocs personnalisables de la page Synthèse (page d'accueil).
// Chaque profil choisit les blocs visibles dans ses paramètres.
// Par défaut, tous les blocs sont affichés.

export type DashboardSectionGroupId = "overview" | "analysis";

export const DASHBOARD_SECTION_GROUPS: {
  id: DashboardSectionGroupId;
  label: string;
  description: string;
}[] = [
  {
    id: "overview",
    label: "En-tête et synthèse",
    description: "Les éléments du haut de la page d'accueil.",
  },
  {
    id: "analysis",
    label: "Analyses et tableaux",
    description: "Les graphiques, classements et tableaux détaillés.",
  },
];

export const DASHBOARD_SECTIONS = [
  {
    id: "marketClock",
    group: "overview",
    label: "Horloge des bourses",
    description: "Heures des principales places financières en haut de la page.",
  },
  {
    id: "netWorth",
    group: "overview",
    label: "Patrimoine net",
    description: "Montant, performance globale et courbe d'évolution.",
  },
  {
    id: "wealthTrackingNote",
    group: "overview",
    label: "Note de suivi du patrimoine",
    description: "Texte « Suivi depuis… » sous la courbe du patrimoine net.",
  },
  {
    id: "allocation",
    group: "overview",
    label: "Allocation",
    description: "Répartition des actifs par catégorie.",
  },
  {
    id: "accountBreakdown",
    group: "overview",
    label: "Répartition par compte",
    description: "Poids et valorisation de chaque compte.",
  },
  {
    id: "metricGainLoss",
    group: "overview",
    label: "Gain / Perte",
    description: "Plus ou moins-value latente du portefeuille.",
  },
  {
    id: "metricReturn",
    group: "overview",
    label: "Rendement",
    description: "Performance globale des investissements.",
  },
  {
    id: "metricActivePortfolios",
    group: "overview",
    label: "Portefeuilles actifs",
    description: "Nombre d'enveloppes suivies.",
  },
  {
    id: "metricInvestmentRate",
    group: "overview",
    label: "Taux d'investissement",
    description: "Part du patrimoine investie, hors liquidités.",
  },
  {
    id: "assetOverview",
    group: "analysis",
    label: "Vue globale des actifs",
    description:
      "Total des actifs, plus forte ligne et répartition par classe d'actifs.",
  },
  {
    id: "portfolioPnl",
    group: "analysis",
    label: "Plus/moins-values par portefeuille",
    description: "Graphique comparatif des gains et pertes par compte.",
  },
  {
    id: "performancePodium",
    group: "analysis",
    label: "Podium des performances",
    description: "Top des gains et pertes latents.",
  },
  {
    id: "podiumTip",
    group: "analysis",
    label: "Conseil de diversification",
    description: "Phrase de conseil sous le podium des performances.",
  },
  {
    id: "envelopeTable",
    group: "analysis",
    label: "Tableau comparatif par enveloppe",
    description: "Synthèse financière consolidée par portefeuille.",
  },
  {
    id: "allPositions",
    group: "analysis",
    label: "Toutes les positions détenues",
    description: "Tableau détaillé des actifs, avec recherche et filtres.",
  },
  {
    id: "envelopeDetails",
    group: "analysis",
    label: "Détails par enveloppe",
    description: "Section repliable avec les onglets PEA, PEE, Banque et Crypto.",
  },
  {
    id: "savingsInfo",
    group: "analysis",
    label: "Fiches d'information Épargne",
    description:
      "Encarts Sécurité totale, Disponibilité immédiate et Exonération fiscale.",
  },
] as const;

export type DashboardSectionId = (typeof DASHBOARD_SECTIONS)[number]["id"];

export const DASHBOARD_SECTION_IDS: DashboardSectionId[] =
  DASHBOARD_SECTIONS.map((section) => section.id);

export type DashboardSectionVisibility = Record<DashboardSectionId, boolean>;

export const DEFAULT_DASHBOARD_VISIBILITY: DashboardSectionVisibility =
  DASHBOARD_SECTION_IDS.reduce((acc, id) => {
    acc[id] = true;
    return acc;
  }, {} as DashboardSectionVisibility);

/**
 * Complète les blocs absents ou invalides avec la valeur par défaut (visible).
 * Un réglage enregistré comme booléen est toujours conservé tel quel.
 */
export const normalizeDashboardVisibility = (
  value: unknown,
): DashboardSectionVisibility => {
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const normalized = {} as DashboardSectionVisibility;
  for (const id of DASHBOARD_SECTION_IDS) {
    normalized[id] = typeof source[id] === "boolean" ? source[id] : true;
  }
  return normalized;
};
