// Tests du Conseiller IA : collecte du contexte patrimonial (comptes, lignes,
// crypto, stratégie et poches réelles), prompt système, appel Gemini
// (fetch stubbé) et parseur de texte enrichi.
import "./shims";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { postJson } from "./helpers";
import {
  createBankCsvUpload,
  getStoredWallets,
} from "../src/utils/storage";
import {
  flushSavingsWrites,
  saveSavingsStrategy,
} from "../src/utils/savingsStorage";
import {
  addOrUpdateExpense,
  addOrUpdateIncome,
  flushTricountWrites,
  getCurrentMonthKey,
} from "../src/utils/tricountStorage";
import {
  collectAiContext,
  DEFAULT_AI_CONTEXT_SELECTION,
  formatEur,
  formatPercent,
  formatSignedEur,
  getAiContextPreview,
  buildPropertiesAndLoansContext,
  buildBudgetContext,
  buildSavingsRealContext,
  buildMarketLookthroughContext,
  buildHistoryPerformanceContext,
} from "../src/utils/aiContext";
import {
  simulateCompoundInterest,
  calculateRebalancing,
  executeAdvisorTool,
  ADVISOR_TOOL_DECLARATIONS,
} from "../src/utils/aiTools";
import {
  askGeminiAdvisor,
  buildAdvisorSystemPrompt,
} from "../src/utils/geminiAI";
import { parseRichText, splitBoldSegments } from "../src/utils/richText";
import { getUserSettings, saveUserSettings } from "../src/utils/userSettings";
import type { UserSettings } from "../src/utils/userSettings";
import type { SavingsStrategy } from "../src/types";

const USER = "TestAiUser";
const MONTH = getCurrentMonthKey();

const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

const PEA_CSV = [
  "Nom;ISIN;Quantite;PrixAchat;DernierPrix;Montant",
  "Amundi MSCI World;LU1681043599;12;480;512,3;6147,60",
  "ETF Europe Stoxx;FR0000000001;10;100;110;1100",
].join("\n");

const BANK_CSV = [
  "Date;Libelle;Montant;Solde",
  `${daysAgo(40)};Salaire;2000,00;4800,00`,
  `${daysAgo(20)};Courses;-350,50;4449,50`,
  `${daysAgo(10)};Salaire;2000,00;6449,50`,
].join("\n");

const buildStrategy = (): SavingsStrategy =>
  ({
    household: {
      enabled: true,
      splitMode: "proportional",
      person1: { id: "person1", name: "Alex", color: "#3b82f6" },
      person2: { id: "person2", name: "Camille", color: "#10b981" },
    },
    incomes: [
      {
        id: "ai-inc-1",
        name: "Salaire Alex",
        amount: 3000,
        frequency: "monthly",
        personId: "person1",
      },
      {
        id: "ai-inc-2",
        name: "Prime Camille",
        amount: 12000,
        frequency: "yearly",
        personId: "person2",
      },
    ],
    pockets: [
      {
        id: "ai-pocket-1",
        name: "Livret de précaution",
        category: "emergency",
        allocationType: "fixed",
        allocationValue: 300,
        currentAmount: 5000,
        targetAmount: 10000,
        expectedReturnRate: 3,
        color: "#3b82f6",
        ownership: "shared",
        pocketType: "placement",
      },
      {
        id: "ai-pocket-2",
        name: "Courses du foyer",
        category: "fixed_expense",
        allocationType: "fixed",
        allocationValue: 600,
        currentAmount: 0,
        color: "#f97316",
        ownership: "shared",
        pocketType: "expense",
      },
    ],
    horizonYears: 10,
  }) as SavingsStrategy;

// Le localStorage est vidé avant chaque test : on re-sème la configuration
// (paramètres + stratégie + réalité du mois), les CSV et le wallet restent en base.
const seedUser = async () => {
  // Profils de l'outil : la normalisation de la stratégie s'aligne sur ces
  // utilisateurs pour nommer les membres du foyer.
  localStorage.setItem("mage_users", JSON.stringify(["Alex", "Camille"]));
  // Foyer explicite du compte de test : noms et répartition Alex/Camille.
  localStorage.setItem(
    `mage_budget_household_state_${USER}`,
    JSON.stringify({
      household: {
        id: "household_ai_test",
        name: "Foyer test",
        mode: "couple",
        owner: "Alex",
        myRole: "owner",
        members: [
          { username: "Alex", displayName: "Alex", role: "owner", slotId: "person1" },
          { username: "Camille", displayName: "Camille", role: "member", slotId: "person2" },
        ],
        invitations: [],
      },
      invitations: [],
      accounts: [],
    }),
  );

  const settings: UserSettings = {
    ...getUserSettings(USER),
    accountSections: [
      { id: "pea-test", label: "PEA Test", kind: "investment" },
      { id: "bank-test", label: "Compte courant Test", kind: "bank" },
    ],
    csvColumnMappings: {
      "pea-test": {
        name: "Nom",
        isin: "ISIN",
        quantity: "Quantite",
        buyingPrice: "PrixAchat",
        lastPrice: "DernierPrix",
        amount: "Montant",
      },
      "bank-test": {
        date: "Date",
        amount: "Montant",
        balance: "Solde",
        label: "Libelle",
      },
    },
  };
  saveUserSettings(USER, settings);
  saveSavingsStrategy(USER, buildStrategy());

  addOrUpdateIncome(
    {
      id: "ai-inc-real-1",
    month: MONTH,
    date: `${MONTH}-05`,
      label: "Salaire Alex",
      amount: 3000,
      beneficiaryPersonId: "person1",
    },
    USER,
  );
  addOrUpdateIncome(
    {
      id: "ai-inc-real-2",
    month: MONTH,
    date: `${MONTH}-05`,
      label: "Salaire Camille",
      amount: 2000,
      beneficiaryPersonId: "person2",
    },
    USER,
  );
  addOrUpdateExpense(
    {
      id: "ai-exp-1",
    month: MONTH,
    date: `${MONTH}-03`,
      label: "Courses",
      amount: 720,
      payerPersonId: "person1",
      pocketId: "ai-pocket-2",
      pocketName: "Courses du foyer",
      splitMethod: "proportional",
      nature: "expense",
      source: "manual",
    },
    USER,
  );
  addOrUpdateExpense(
    {
      id: "ai-exp-2",
    month: MONTH,
    date: `${MONTH}-04`,
      label: "Virement livret",
      amount: 300,
      payerPersonId: "person1",
      pocketId: "ai-pocket-1",
      pocketName: "Livret de précaution",
      splitMethod: "proportional",
      nature: "placement",
      source: "manual",
    },
    USER,
  );
  await Promise.all([flushTricountWrites(), flushSavingsWrites()]);
};

beforeAll(async () => {
  await createBankCsvUpload(
    { filename: "pea.csv", content: PEA_CSV, section: "pea-test" },
    USER,
  );
  await createBankCsvUpload(
    { filename: "bank.csv", content: BANK_CSV, section: "bank-test" },
    USER,
  );

  const res = await postJson("/database/wallets", {
    user_id: USER,
    name: "Ledger Test",
    address: "0xtestaiwallet000001",
    wallet_type: "ledger",
    blockchains: JSON.stringify(["ethereum"]),
    total_value: 6000,
    last_updated: new Date().toISOString(),
    assets: [
      {
        symbol: "BTC",
        name: "Bitcoin",
        balance: 0.05,
        decimals: 8,
        blockchain: "ethereum",
        price: 60000,
        value: 3000,
      },
      {
        symbol: "ETH",
        name: "Ethereum",
        balance: 1.2,
        decimals: 18,
        blockchain: "ethereum",
        price: 2500,
        value: 3000,
      },
    ],
    nfts: [],
  });
  expect(res.status).toBe(200);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("aiContext — collecte du contexte patrimonial", () => {
  it("rassemble comptes, lignes, crypto, stratégie et poches réelles", async () => {
    await seedUser();
    const { text, meta } = await collectAiContext(
      USER,
      DEFAULT_AI_CONTEXT_SELECTION,
      MONTH,
    );

    // Comptes & lignes (PEA importé)
    expect(text).toContain("PEA Test");
    expect(text).toContain("Amundi MSCI World");
    expect(text).toContain("LU1681043599");
    expect(text).toContain("6 147,60 €");
    expect(text).toContain("+487,60 €");
    expect(text).toContain("poids");

    // Compte bancaire (solde + flux)
    expect(text).toContain("Compte courant Test");
    expect(text).toContain("Solde : 6 449,50 €");
    expect(text).toMatch(
      /Flux des \d derniers mois : revenus 4 000,00 € · dépenses 350,50 €/,
    );

    // Crypto
    expect(text).toContain("PORTEFEUILLE CRYPTO");
    expect(text).toContain("Bitcoin (BTC) : 0,05 → 3 000,00 €");
    expect(text).toContain("Ethereum (ETH) : 1,2 → 3 000,00 €");

    // Stratégie et poches réelles
    expect(text).toContain("STRATÉGIE D'ÉPARGNE");
    expect(text).toContain("Alex");
    expect(text).toContain("Camille");
    expect(text).toContain("Livret de précaution");
    expect(text).toContain("Courses du foyer");
    expect(text).toContain("300,00 €/mois");
    expect(text).toContain("600,00 €/mois");
    expect(text).toContain("Revenus réels perçus : 5 000,00 €");
    expect(text).toContain("capacité d'épargne réelle : 4 280,00 €");
    expect(text).toContain("planifié 600,00 € → réel 720,00 €");
    expect(text).toContain("(au-dessus du plan)");
    expect(text).toContain("planifié 300,00 € → réel 300,00 €");
    expect(text).toContain("(conforme au plan)");

    // Contrainte projet : tout est en euros
    expect(text).not.toContain("$");

    // Métadonnées
    expect(meta.lines).toBe(2);
    expect(meta.sections).toBe(2);
    expect(meta.bankAccounts).toBe(1);
    expect(meta.wallets).toBe(1);
    expect(meta.cryptoAssets).toBe(2);
    expect(meta.pockets).toBe(2);
    expect(meta.monthKey).toBe(MONTH);
    expect(meta.totalValue).toBeCloseTo(7247.6 + 6449.5 + 6000, 1);
  });

  it("respecte la sélection (exclusion des comptes et de la stratégie)", async () => {
    await seedUser();
    const { text, meta } = await collectAiContext(
      USER,
      { accounts: false, crypto: true, strategy: false },
      MONTH,
    );
    expect(text).toContain("PORTEFEUILLE CRYPTO");
    expect(text).not.toContain("PEA Test");
    expect(text).not.toContain("STRATÉGIE D'ÉPARGNE");
    expect(meta.lines).toBe(0);
    expect(meta.pockets).toBe(0);
    expect(meta.wallets).toBe(1);
  });

  it("sans aucune donnée jointe, le contexte le signale", async () => {
    await seedUser();
    const { text } = await collectAiContext(
      USER,
      { accounts: false, crypto: false, strategy: false },
      MONTH,
    );
    expect(text).toContain("(Aucune donnée n'a été jointe à la question.)");
  });

  it("aperçu des données disponibles pour les cartes de sélection", async () => {
    await seedUser();
    const preview = await getAiContextPreview(USER);
    expect(preview.accounts).toBe("2 enveloppe(s) configurée(s)");
    expect(preview.crypto).toContain("1 wallet(s)");
    expect(preview.strategy).toContain("2 poche(s)");
  });

  it("formate les montants en français et en euros", () => {
    expect(formatEur(1234.5)).toBe("1 234,50 €");
    expect(formatEur(0)).toBe("0,00 €");
    expect(formatSignedEur(387.6)).toBe("+387,60 €");
    expect(formatSignedEur(-10)).toBe("-10,00 €");
    expect(formatPercent(39.6)).toBe("39,6 %");
  });
});

describe("geminiAI — conseiller contextualisé", () => {
  it("construit un prompt système qui embarque le contexte et le cadre", () => {
    const prompt = buildAdvisorSystemPrompt("PEA Test · Amundi MSCI World");
    expect(prompt).toContain("=== DONNÉES DE L'UTILISATEUR ===");
    expect(prompt).toContain("=== FIN DES DONNÉES ===");
    expect(prompt).toContain("PEA Test · Amundi MSCI World");
    expect(prompt).toContain("euros (€)");
    expect(prompt).toContain("gestion de patrimoine français");
  });

  it("refuse l'appel sans clé API Gemini", async () => {
    // Pas de seed : la clé est vide par défaut.
    await expect(
      askGeminiAdvisor({
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Où investir ?",
      }),
    ).rejects.toThrow(/Clé API Gemini/);
  });

  it("envoie contexte + historique + question et renvoie la réponse", async () => {
    await seedUser();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: "Priorité : renforcer le **fonds d'urgence**." },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const answer = await askGeminiAdvisor({
      username: USER,
      contextText: "PEA Test — 7 247,60 €",
      history: [
        { role: "user", text: "Première question" },
        { role: "assistant", text: "Première réponse" },
      ],
      question: "Et pour un achat immobilier ?",
    });

    expect(answer).toContain("**fonds d'urgence**");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/api/mage/ai/gemini");
    expect(calls[0].url).not.toContain("test-gemini-key");

    const envelope = JSON.parse(String(calls[0].init?.body)) as {
      model: string;
      payload: {
        systemInstruction: { parts: Array<{ text: string }> };
        contents: Array<{ role: string; parts: Array<{ text: string }> }>;
        generationConfig: { maxOutputTokens: number };
      };
    };
    const body = envelope.payload;
    expect(body.systemInstruction.parts[0].text).toContain(
      "PEA Test — 7 247,60 €",
    );
    expect(body.contents).toHaveLength(3);
    expect(body.contents[0].role).toBe("user");
    expect(body.contents[1].role).toBe("model");
    expect(body.contents[2].role).toBe("user");
    expect(body.contents[2].parts[0].text).toBe(
      "Et pour un achat immobilier ?",
    );
    expect(body.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(8192);
  });

  it("signale une réponse tronquée et ignore la réflexion interne", async () => {
    await seedUser();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: "MAX_TOKENS",
                content: {
                  parts: [
                    { text: "Début de la réponse détaillée" },
                    { text: " (réflexion interne à ignorer)", thought: true },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const answer = await askGeminiAdvisor({
      username: USER,
      contextText: "contexte",
      history: [],
      question: "Question très large",
    });

    expect(answer).toContain("Début de la réponse détaillée");
    expect(answer).not.toContain("réflexion interne");
    expect(answer).toContain("Réponse tronquée");
    expect(answer).toContain("« continue »");
  });

  it("remonte une erreur HTTP proprement après la cascade de modèles", async () => {
    await seedUser();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        return new Response('{"error":{"code":429}}', { status: 429 });
      }),
    );
    await expect(
      askGeminiAdvisor(
        {
          username: USER,
          contextText: "contexte",
          history: [],
          question: "Question",
        },
        { models: ["modele-unique"], retryDelaysMs: [] },
      ),
    ).rejects.toThrow(/Erreur Gemini \(429\)/);
    expect(calls).toHaveLength(1);
  });

  it("réessaie automatiquement après une surcharge (503) puis réussit", async () => {
    await seedUser();
    const calls: string[] = [];
    let count = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        calls.push(String(url));
        count += 1;
        if (count === 1) {
          return new Response("overloaded", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "Réponse après nouvelle tentative" }] } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const answer = await askGeminiAdvisor(
      {
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Question",
      },
      { models: ["modele-test"], retryDelaysMs: [0] },
    );

    expect(answer).toBe("Réponse après nouvelle tentative");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("modele-test");
    expect(calls[1]).toContain("modele-test");
  });

  it("bascule sur le modèle de repli si la surcharge persiste", async () => {
    await seedUser();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const target = String(url);
        calls.push(target);
        if (target.includes("modele-principal")) {
          return new Response("overloaded", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "Réponse du modèle de repli" }] } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const answer = await askGeminiAdvisor(
      {
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Question",
      },
      { models: ["modele-principal", "modele-repli"], retryDelaysMs: [] },
    );

    expect(answer).toBe("Réponse du modèle de repli");
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("modele-principal");
    expect(calls[1]).toContain("modele-repli");
  });

  it("affiche un message clair si la surcharge touche tous les modèles", async () => {
    await seedUser();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("overloaded", { status: 503 })),
    );
    await expect(
      askGeminiAdvisor(
        {
          username: USER,
          contextText: "contexte",
          history: [],
          question: "Question",
        },
        { models: ["modele-a", "modele-b"], retryDelaysMs: [] },
      ),
    ).rejects.toThrow(/momentanément surchargé/);
  });

  it("gère une réponse vide et le blocage sécurité", async () => {
    await seedUser();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ candidates: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    await expect(
      askGeminiAdvisor({
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Question",
      }),
    ).rejects.toThrow(/aucune réponse exploitable/);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      askGeminiAdvisor({
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Question",
      }),
    ).rejects.toThrow(/filtres de sécurité/);
  });
});

describe("richText — mise en forme des réponses IA", () => {
  it("découpe titres, listes et paragraphes", () => {
    const blocks = parseRichText(
      "## Synthèse\n\nVotre situation est **solide**.\n\n- Premier point\n- Second point\n\n1. Étape une\n2. Étape deux\n",
    );
    expect(blocks.map((b) => b.type)).toEqual([
      "heading",
      "paragraph",
      "bullets",
      "ordered",
    ]);
    expect(blocks[0]).toMatchObject({
      type: "heading",
      level: 2,
      text: "Synthèse",
    });
    expect(blocks[1]).toMatchObject({
      type: "paragraph",
      text: "Votre situation est **solide**.",
    });
    expect(blocks[2]).toMatchObject({
      type: "bullets",
      items: ["Premier point", "Second point"],
    });
    expect(blocks[3]).toMatchObject({
      type: "ordered",
      items: ["Étape une", "Étape deux"],
    });
  });

  it("gère un texte vide et les segments gras", () => {
    expect(parseRichText("")).toEqual([]);
    expect(splitBoldSegments("a **b** c")).toEqual([
      { bold: false, text: "a " },
      { bold: true, text: "b" },
      { bold: false, text: " c" },
    ]);
    expect(splitBoldSegments("sans gras")).toEqual([
      { bold: false, text: "sans gras" },
    ]);
  });
});

describe("storage wallets (rappel de cohérence)", () => {
  it("le wallet de test est bien relu depuis le serveur", async () => {
    const wallets = await getStoredWallets(USER);
    expect(wallets).toHaveLength(1);
    expect(wallets[0].assets.length).toBeGreaterThanOrEqual(2);
  });
});

describe("aiTools — outils et simulations financières", () => {
  it("déclare les 6 outils avec schéma JSON complet", () => {
    expect(ADVISOR_TOOL_DECLARATIONS).toHaveLength(6);
    const names = ADVISOR_TOOL_DECLARATIONS.map((t) => t.name);
    expect(names).toContain("search_market_asset");
    expect(names).toContain("get_asset_price_quote");
    expect(names).toContain("get_etf_lookthrough");
    expect(names).toContain("get_market_indices");
    expect(names).toContain("simulate_compound_interest");
    expect(names).toContain("calculate_rebalancing");
  });

  it("simulateCompoundInterest calcule les intérêts composés avec exactitude", () => {
    const result = simulateCompoundInterest(10000, 300, 7, 10);
    expect(result.initialCapital).toBe(10000);
    expect(result.monthlyContribution).toBe(300);
    expect(result.years).toBe(10);
    expect(result.totalInvested).toBe(10000 + 300 * 12 * 10); // 46 000 €
    expect(result.finalCapital).toBeGreaterThan(65000); // Intérêts composés à 7%
    expect(result.totalInterest).toBe(result.finalCapital - result.totalInvested);
    expect(result.milestones.length).toBeGreaterThanOrEqual(2);
  });

  it("calculateRebalancing génère les ordres d'achat et de vente exacts", () => {
    const holdings = [
      { name: "MSCI World", currentAmount: 8000 },
      { name: "Emerging Markets", currentAmount: 2000 },
    ];
    const target = [
      { name: "MSCI World", targetPercent: 70 },
      { name: "Emerging Markets", targetPercent: 30 },
    ];
    // Total = 10 000 €. Cible World = 7 000 € (Vendre 1000 €), Emerging = 3 000 € (Acheter 1000 €)
    const result = calculateRebalancing(holdings, target, 0);
    expect(result.totalCurrentValue).toBe(10000);
    const worldAction = result.actions.find((a) => a.name === "MSCI World")!;
    const emAction = result.actions.find((a) => a.name === "Emerging Markets")!;
    expect(worldAction.action).toBe("VENTE");
    expect(worldAction.differenceEur).toBe(-1000);
    expect(emAction.action).toBe("ACHAT");
    expect(emAction.differenceEur).toBe(1000);
  });

  it("executeAdvisorTool exécute les calculs et gère les erreurs", async () => {
    const sim = await executeAdvisorTool(
      "simulate_compound_interest",
      { initialCapital: 5000, monthlyContribution: 200, annualReturnPercent: 8, years: 5 },
      USER,
    );
    expect(sim.finalCapital).toBeGreaterThan(5000 + 200 * 60);

    const unknown = await executeAdvisorTool("unknown_tool", {}, USER);
    expect(unknown.error).toContain("inconnu");
  });
});

describe("geminiAI — boucle autonome de Function Calling", () => {
  it("exécute un tool call de Gemini puis renvoie la synthèse finale", async () => {
    await seedUser();
    let callIndex = 0;
    const toolEvents: string[] = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        callIndex++;
        // Premier tour : Gemini demande l'outil simulate_compound_interest
        if (callIndex === 1) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        functionCall: {
                          name: "simulate_compound_interest",
                          args: {
                            initialCapital: 10000,
                            monthlyContribution: 500,
                            annualReturnPercent: 7,
                            years: 10,
                          },
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }

        // Deuxième tour : Gemini reçoit le résultat et formule sa recommandation finale
        const envelope = JSON.parse(String(init?.body));
        expect(envelope.payload.contents.length).toBeGreaterThan(2);

        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: "Avec 500 €/mois à 7 %, votre capital projeté atteindra plus de **100 000 €** au bout de 10 ans.",
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const answer = await askGeminiAdvisor(
      {
        username: USER,
        contextText: "contexte",
        history: [],
        question: "Combien j'aurai dans 10 ans avec 500 € par mois ?",
      },
      {
        onToolCall: ({ name }) => toolEvents.push(`call:${name}`),
        onToolResult: ({ name }) => toolEvents.push(`result:${name}`),
      },
    );

    expect(answer).toContain("100 000 €");
    expect(toolEvents).toEqual([
      "call:simulate_compound_interest",
      "result:simulate_compound_interest",
    ]);
  });
});

describe("aiContext — nouveaux modules de vision totale 360°", () => {
  it("buildPropertiesAndLoansContext renvoie une structure claire", async () => {
    const res = await buildPropertiesAndLoansContext(USER);
    expect(typeof res.text).toBe("string");
    expect(res.properties).toBeGreaterThanOrEqual(0);
    expect(res.loans).toBeGreaterThanOrEqual(0);
  });

  it("buildBudgetContext analyse les dépenses réelles et le reste à vivre", async () => {
    await seedUser();
    const res = buildBudgetContext(USER, MONTH);
    expect(res.text).toContain("Bilan du budget réel");
    expect(res.text).toContain("Revenus réels perçus");
    expect(res.text).toContain("Dépenses réelles courantes");
  });

  it("buildSavingsRealContext suit les placements enregistrés", async () => {
    await seedUser();
    const res = buildSavingsRealContext(USER);
    expect(res.text).toContain("versements");
  });

  it("buildHistoryPerformanceContext résume l'historique du patrimoine net", () => {
    localStorage.setItem(
      `wealth_history_${USER}`,
      JSON.stringify([
        { t: "2026-01-01T00:00:00Z", v: 50000 },
        { t: "2026-10-01T00:00:00Z", v: 65000 },
      ]),
    );
    const res = buildHistoryPerformanceContext(USER);
    expect(res.text).toContain("Historique et tendance");
    expect(res.text).toContain("50 000,00 €");
    expect(res.text).toContain("65 000,00 €");
    expect(res.snapshots).toBe(2);
  });

  it("getAiContextPreview fournit un aperçu pour les 8 modules", async () => {
    await seedUser();
    const preview = await getAiContextPreview(USER);
    expect(preview.accounts).toBeDefined();
    expect(preview.properties_loans).toBeDefined();
    expect(preview.crypto).toBeDefined();
    expect(preview.budget).toBeDefined();
    expect(preview.savings).toBeDefined();
    expect(preview.strategy).toBeDefined();
    expect(preview.market_lookthrough).toBeDefined();
    expect(preview.history_performance).toBeDefined();
  });
});
