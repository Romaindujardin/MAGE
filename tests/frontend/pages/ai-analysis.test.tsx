import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getSecretsStatus: vi.fn(),
}));
const aiContextMocks = vi.hoisted(() => ({
  collectAiContext: vi.fn(),
  getAiContextPreview: vi.fn(),
}));
const geminiMocks = vi.hoisted(() => ({
  askGeminiAdvisor: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Romain", isUnlocked: true }),
}));
vi.mock("../../../src/contexts/CurrencyContext", async () => {
  const actual = await vi.importActual<
    typeof import("../../../src/contexts/CurrencyContext")
  >("../../../src/contexts/CurrencyContext");
  return {
    ...actual,
    useCurrency: () => ({
      currency: "EUR",
      formatMoney: actual.formatMoney,
    }),
  };
});
vi.mock("../../../src/services/mageApi", () => apiMocks);
vi.mock("../../../src/utils/aiContext", () => ({
  ...aiContextMocks,
  DEFAULT_AI_CONTEXT_SELECTION: {
    accounts: true,
    properties_loans: true,
    crypto: true,
    budget: true,
    savings: true,
    strategy: true,
    market_lookthrough: true,
    history_performance: true,
  },
}));
vi.mock("../../../src/utils/geminiAI", () => geminiMocks);
vi.mock("../../../src/components/RichText", () => ({
  default: ({ text }: { text: string }) => (
    <div data-testid="rich-text">{text}</div>
  ),
}));

import AIAnalysis from "../../../src/pages/AIAnalysis";

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { writeText },
});

const renderPage = async () => {
  const result = render(
    <MemoryRouter>
      <AIAnalysis />
    </MemoryRouter>,
  );
  // Les effets initiaux chargent l'aperçu du contexte et l'état de la clé API :
  // on attend leur résolution dans act() avant de rendre la main au test.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  return result;
};

const withApiKey = () =>
  apiMocks.getSecretsStatus.mockResolvedValue({
    secrets: { geminiApiKey: { configured: true } },
    keys: {},
  });

const askAndAnswer = async (question = "Que faire de mon épargne ?") => {
  const textarea = screen.getByPlaceholderText(/Ex\. : analyse mon portefeuille/);
  fireEvent.change(textarea, { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: /Demander conseil/ }));
  expect(await screen.findByTestId("rich-text")).toBeInTheDocument();
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  apiMocks.getSecretsStatus.mockResolvedValue({ secrets: {}, keys: {} });
  aiContextMocks.getAiContextPreview.mockResolvedValue({
    accounts: "2 comptes",
    properties_loans: "1 bien",
    crypto: "1 wallet",
    budget: "Budget décembre",
    savings: "3 poches",
    strategy: "Stratégie active",
    market_lookthrough: "2 ETF",
    history_performance: "12 mois",
  });
  aiContextMocks.collectAiContext.mockResolvedValue({
    text: "CONTEXTE PATRIMONIAL COMPLET",
    meta: { sections: 2, lines: 5, wallets: 1, pockets: 3, totalValue: 10000 },
  });
  geminiMocks.askGeminiAdvisor.mockResolvedValue("Réponse du conseiller");
});

describe("page AIAnalysis", () => {
  it("affiche l'en-tête, les 8 sources actives et l'alerte de clé absente", async () => {
    await renderPage();
    expect(
      screen.getByRole("heading", { name: "Conseiller IA" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Profil de/)).not.toBeInTheDocument();
    expect(screen.queryByText("Tools intégrés")).not.toBeInTheDocument();
    expect(screen.queryByText("Gemini", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByText("8 / 8 actifs")).toBeInTheDocument();
    expect(
      await screen.findByText("Clé API Gemini non configurée"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(aiContextMocks.getAiContextPreview).toHaveBeenCalledWith("Romain"),
    );
    expect(screen.getByText("2 comptes")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Demander conseil/ }),
    ).toBeDisabled();
  });

  it("active le bouton d'envoi quand une clé API existe et qu'une question est saisie", async () => {
    withApiKey();
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    const submit = screen.getByRole("button", { name: /Demander conseil/ });
    expect(submit).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Simule un versement de 300 €/mois à 7% sur 15 ans avec mon capital actuel.",
      }),
    );
    expect(submit).toBeEnabled();
  });

  it("synchronise la présence de la clé Gemini sur les événements de réglages", async () => {
    apiMocks.getSecretsStatus
      .mockResolvedValueOnce({ secrets: {}, keys: {} })
      .mockResolvedValueOnce({
        secrets: { geminiApiKey: { configured: true } },
        keys: {},
      });
    await renderPage();
    await screen.findByText("Clé API Gemini non configurée");
    act(() => {
      window.dispatchEvent(
        new CustomEvent("userSettingsUpdated", {
          detail: { username: "Romain" },
        }),
      );
    });
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    expect(apiMocks.getSecretsStatus).toHaveBeenCalledTimes(2);
  });

  it("coche et décoche toutes les sources de contexte en les persistant", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Tout décocher" }));
    expect(screen.getByText("0 / 8 actifs")).toBeInTheDocument();
    const cards = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-pressed"));
    expect(cards).toHaveLength(8);
    expect(cards.every((card) => card.getAttribute("aria-pressed") === "false")).toBe(
      true,
    );
    const stored = JSON.parse(
      localStorage.getItem("ai_context_selection_Romain") || "{}",
    );
    expect(stored.accounts).toBe(false);
    expect(stored.history_performance).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Tout cocher" }));
    expect(screen.getByText("8 / 8 actifs")).toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem("ai_context_selection_Romain") || "{}")
        .accounts,
    ).toBe(true);
  });

  it("bascule une source individuelle et enregistre le choix", async () => {
    await renderPage();
    const cards = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-pressed"));
    expect(cards[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(cards[0]);
    expect(cards[0]).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("7 / 8 actifs")).toBeInTheDocument();
    expect(
      JSON.parse(localStorage.getItem("ai_context_selection_Romain") || "{}")
        .accounts,
    ).toBe(false);
  });

  it("envoie une question, joint le contexte, affiche la réponse et la persiste", async () => {
    withApiKey();
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );

    await askAndAnswer("Que faire de mon épargne ?");

    expect(aiContextMocks.collectAiContext).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({ accounts: true }),
    );
    expect(geminiMocks.askGeminiAdvisor).toHaveBeenCalledWith(
      expect.objectContaining({
        username: "Romain",
        contextText: "CONTEXTE PATRIMONIAL COMPLET",
        question: "Que faire de mon épargne ?",
      }),
      expect.objectContaining({
        onToolCall: expect.any(Function),
        onToolResult: expect.any(Function),
      }),
    );
    expect(screen.getByText("Que faire de mon épargne ?")).toBeInTheDocument();
    expect(screen.getByText("Réponse du conseiller")).toBeInTheDocument();
    expect(
      screen.getByText(/Contexte joint : 2 compte\(s\) · 5 ligne\(s\) · 1 wallet\(s\) · 3 poche\(s\)/),
    ).toBeInTheDocument();
    const conversation = JSON.parse(
      localStorage.getItem("ai_advisor_conversation_Romain") || "{}",
    );
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[1]).toEqual({
      role: "assistant",
      text: "Réponse du conseiller",
    });
  });

  it("affiche l'outil en cours d'exécution pendant la réponse", async () => {
    withApiKey();
    let resolveAnswer!: (value: string) => void;
    geminiMocks.askGeminiAdvisor.mockImplementationOnce(
      (_payload: unknown, options: any) =>
        new Promise<string>((resolve) => {
          resolveAnswer = resolve;
          options.onToolCall({
            name: "search_market_asset",
            args: { query: "CW8" },
          });
        }),
    );
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    const textarea = screen.getByPlaceholderText(
      /Ex\. : analyse mon portefeuille/,
    );
    fireEvent.change(textarea, { target: { value: "Cours de CW8 ?" } });
    fireEvent.click(screen.getByRole("button", { name: /Demander conseil/ }));

    const toolStatuses = await screen.findAllByText(
      /Recherche de "CW8" sur les marchés\.\.\./,
    );
    expect(toolStatuses.length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText("Outil en cours d'exécution sur votre application"),
    ).toBeInTheDocument();

    await act(async () => {
      resolveAnswer("Le cours est disponible.");
    });
    expect(
      await screen.findByText("Le cours est disponible."),
    ).toBeInTheDocument();
  });

  it("affiche une erreur si la collecte du contexte échoue", async () => {
    withApiKey();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    aiContextMocks.collectAiContext.mockRejectedValueOnce(
      new Error("base illisible"),
    );
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.change(
      screen.getByPlaceholderText(/Ex\. : analyse mon portefeuille/),
      { target: { value: "Analyse mon budget" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /Demander conseil/ }));

    expect(
      await screen.findByText(
        "Impossible de rassembler vos données patrimoniales. Réessayez.",
      ),
    ).toBeInTheDocument();
    expect(geminiMocks.askGeminiAdvisor).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("affiche l'erreur Gemini et permet de réessayer la dernière question", async () => {
    withApiKey();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    geminiMocks.askGeminiAdvisor
      .mockRejectedValueOnce(new Error("Quota dépassé"))
      .mockResolvedValueOnce("Réponse après nouvel essai");
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.change(
      screen.getByPlaceholderText(/Ex\. : analyse mon portefeuille/),
      { target: { value: "Comment arbitrer ?" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /Demander conseil/ }));

    expect(await screen.findByText("Quota dépassé")).toBeInTheDocument();
    const retry = screen.getByRole("button", { name: /Réessayer/ });
    fireEvent.click(retry);

    expect(
      await screen.findByText("Réponse après nouvel essai"),
    ).toBeInTheDocument();
    expect(geminiMocks.askGeminiAdvisor).toHaveBeenCalledTimes(2);
    const secondCall = geminiMocks.askGeminiAdvisor.mock.calls[1][0];
    expect(secondCall.question).toBe("Comment arbitrer ?");
    expect(secondCall.contextText).toBe("CONTEXTE PATRIMONIAL COMPLET");
    error.mockRestore();
  });

  it("ouvre le texte exact du contexte transmis et le referme", async () => {
    withApiKey();
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    await askAndAnswer("Montre-moi le contexte");
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Voir le texte complet transmis/ }),
      ).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Voir le texte complet transmis/ }),
    );
    expect(
      await screen.findByText("Données transmises au Conseiller IA"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("CONTEXTE PATRIMONIAL COMPLET"),
    ).toBeInTheDocument();
    const closeButtons = screen.getAllByRole("button", { name: "Fermer" });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(
      screen.queryByText("Données transmises au Conseiller IA"),
    ).not.toBeInTheDocument();
  });

  it("copie la réponse de l'assistant dans le presse-papiers", async () => {
    withApiKey();
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    await askAndAnswer("Copie ta réponse");

    fireEvent.click(screen.getByRole("button", { name: /Copier/ }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("Réponse du conseiller"),
    );
    expect(await screen.findByText("Copié")).toBeInTheDocument();
  });

  it("restaure une conversation enregistrée et permet d'en démarrer une nouvelle", async () => {
    withApiKey();
    localStorage.setItem(
      "ai_advisor_conversation_Romain",
      JSON.stringify({
        messages: [
          { role: "user", text: "Ancienne question" },
          { role: "assistant", text: "Ancienne réponse" },
        ],
        selection: {
          accounts: true,
          properties_loans: true,
          crypto: true,
          budget: true,
          savings: true,
          strategy: true,
          market_lookthrough: true,
          history_performance: true,
        },
      }),
    );
    await renderPage();
    expect(await screen.findByText("Ancienne question")).toBeInTheDocument();
    expect(screen.getByText("Ancienne réponse")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Conversation" })).toBeInTheDocument();

    fireEvent.click(
      screen.getAllByRole("button", { name: /Nouvelle conversation/ })[0],
    );
    await waitFor(() =>
      expect(screen.queryByText("Ancienne question")).not.toBeInTheDocument(),
    );
    expect(
      localStorage.getItem("ai_advisor_conversation_Romain"),
    ).toBeNull();
  });

  it("avertit quand les sources changent après le début d'une conversation", async () => {
    withApiKey();
    await renderPage();
    await waitFor(() =>
      expect(
        screen.queryByText("Clé API Gemini non configurée"),
      ).not.toBeInTheDocument(),
    );
    await askAndAnswer("Première question");
    const cards = screen
      .getAllByRole("button")
      .filter((button) => button.hasAttribute("aria-pressed"));
    fireEvent.click(cards[0]);
    expect(
      await screen.findByText(
        /La conversation en cours utilise les données sélectionnées au départ\./,
      ),
    ).toBeInTheDocument();
  });
});
