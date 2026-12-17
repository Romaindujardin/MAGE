import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADVISOR_MODEL,
  ADVISOR_MODELS,
  askGeminiAdvisor,
  buildAdvisorSystemPrompt,
  getAdvisorApiUrl,
} from "../../../src/utils/geminiAI";

const jsonResponse = (body: unknown, ok = true, status = 200) =>
  ({
    ok,
    status,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: { get: () => null },
  }) as unknown as Response;

const textResponse = (text: string, extra: Record<string, any> = {}) =>
  jsonResponse({
    candidates: [
      {
        content: { parts: [{ text }] },
        ...extra,
      },
    ],
  });

const baseParams = {
  username: "Romain",
  contextText: "Contexte test",
  history: [],
  question: "Comment épargner ?",
};

describe("geminiAI", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("construit l'URL proxy et les modèles de la cascade", () => {
    expect(getAdvisorApiUrl("Romain")).toBe(
      `/api/mage/ai/gemini?model=${encodeURIComponent(ADVISOR_MODEL)}`,
    );
    expect(getAdvisorApiUrl("Romain", "gemini-2.0-flash")).toBe(
      "/api/mage/ai/gemini?model=gemini-2.0-flash",
    );
    expect(ADVISOR_MODELS).toEqual([
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.0-flash",
    ]);
  });

  it("construit le prompt système avec le contexte utilisateur", () => {
    const prompt = buildAdvisorSystemPrompt("DONNÉES TEST");
    expect(prompt).toContain("DONNÉES TEST");
    expect(prompt).toContain("=== DONNÉES DE L'UTILISATEUR ===");
    expect(prompt).toContain("=== FIN DES DONNÉES ===");
    expect(prompt).toContain("conseiller en gestion de patrimoine français");
    expect(prompt).toContain("outils");
  });

  it("rejette une question vide sans appeler l'API", async () => {
    await expect(
      askGeminiAdvisor({ ...baseParams, question: "   " }),
    ).rejects.toThrow("Votre question est vide.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("envoie l'historique, le contexte et les outils puis retourne la réponse texte", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        candidates: [
          {
            content: {
              parts: [
                { text: "réflexion interne", thought: true },
                { text: "Voici " },
                { text: "ma réponse." },
              ],
            },
          },
        ],
      }),
    );

    const answer = await askGeminiAdvisor({
      ...baseParams,
      history: [
        { role: "user", text: "Question précédente" },
        { role: "assistant", text: "Réponse précédente" },
        { role: "user", text: "   " },
      ],
    });

    expect(answer).toBe("Voici ma réponse.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      `/api/mage/ai/gemini?model=${encodeURIComponent(ADVISOR_MODEL)}`,
    );
    expect(init).toMatchObject({
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
    });
    const body = JSON.parse(init.body);
    expect(body.model).toBe(ADVISOR_MODEL);
    expect(body.payload.systemInstruction.parts[0].text).toContain(
      "Contexte test",
    );
    expect(body.payload.contents).toEqual([
      { role: "user", parts: [{ text: "Question précédente" }] },
      { role: "model", parts: [{ text: "Réponse précédente" }] },
      { role: "user", parts: [{ text: "Comment épargner ?" }] },
    ]);
    expect(body.payload.tools[0].functionDeclarations.length).toBe(6);
    expect(body.payload.generationConfig).toMatchObject({
      temperature: 0.7,
      maxOutputTokens: 8192,
    });
  });

  it("omet les outils quand enableTools vaut false", async () => {
    fetchMock.mockResolvedValueOnce(textResponse("Réponse"));
    await askGeminiAdvisor(baseParams, { enableTools: false });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.payload.tools).toBeUndefined();
  });

  it("ajoute un avertissement quand la réponse est tronquée par MAX_TOKENS", async () => {
    fetchMock.mockResolvedValueOnce(textResponse("Début", { finishReason: "MAX_TOKENS" }));
    const answer = await askGeminiAdvisor(baseParams);
    expect(answer).toContain("Début");
    expect(answer).toContain("Réponse tronquée");
    expect(answer).toContain("continue");
  });

  it("explique un blocage de sécurité ou une réponse vide", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        candidates: [{ finishReason: "SAFETY", content: { parts: [] } }],
      }),
    );
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "bloquée par les filtres de sécurité",
    );

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ promptFeedback: { blockReason: "OTHER" }, candidates: [] }),
    );
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "bloquée par les filtres de sécurité",
    );

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ candidates: [{ content: { parts: [{ text: "   " }] } }] }),
    );
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "aucune réponse exploitable",
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "aucune réponse exploitable",
    );
  });

  it("exécute une boucle d'appel d'outil avant la réponse finale", async () => {
    const onToolCall = vi.fn();
    const onToolResult = vi.fn();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: {
                      name: "simulate_compound_interest",
                      args: {
                        initialCapital: 1000,
                        monthlyContribution: 100,
                        annualReturnPercent: 0,
                        years: 1,
                      },
                    },
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(textResponse("Résultat final"));

    const answer = await askGeminiAdvisor(baseParams, {
      onToolCall,
      onToolResult,
    });

    expect(answer).toBe("Résultat final");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(onToolCall).toHaveBeenCalledWith({
      name: "simulate_compound_interest",
      args: {
        initialCapital: 1000,
        monthlyContribution: 100,
        annualReturnPercent: 0,
        years: 1,
      },
    });
    expect(onToolResult).toHaveBeenCalledTimes(1);
    const toolResult = onToolResult.mock.calls[0][0];
    expect(toolResult.name).toBe("simulate_compound_interest");
    expect(toolResult.result.finalCapital).toBe(2200);

    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondBody.payload.contents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "model",
          parts: [
            expect.objectContaining({
              functionCall: expect.objectContaining({
                name: "simulate_compound_interest",
              }),
            }),
          ],
        }),
        expect.objectContaining({
          role: "user",
          parts: [
            {
              functionResponse: {
                name: "simulate_compound_interest",
                response: {
                  name: "simulate_compound_interest",
                  content: expect.objectContaining({ finalCapital: 2200 }),
                },
              },
            },
          ],
        }),
      ]),
    );
  });

  it("limite les itérations d'outils à 5", async () => {
    const functionCall = {
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: {
                  name: "outil_inconnu",
                  args: {},
                },
              },
            ],
          },
        },
      ],
    };
    fetchMock.mockResolvedValue(jsonResponse(functionCall));
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "Limite d'itérations d'outils atteinte sans réponse finale.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("retourne l'erreur d'un outil sans casser la conversation", async () => {
    const onToolResult = vi.fn();
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: {
                      name: "outil_inconnu",
                      args: {},
                    },
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(textResponse("Ok"));
    const answer = await askGeminiAdvisor(baseParams, { onToolResult });
    expect(answer).toBe("Ok");
    expect(onToolResult.mock.calls[0][0].result).toEqual({
      error: "Outil inconnu : outil_inconnu",
    });
  });

  it("gère les erreurs HTTP avec message serveur ou bibliothèque de messages", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: "Quota dépassé" } }, false, 403),
    );
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow("Quota dépassé");

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Accès refusé" }, false, 401));
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow("Accès refusé");

    fetchMock.mockResolvedValueOnce(jsonResponse("Détail brut", false, 400));
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "Erreur Gemini (400) : requête refusée par Gemini, vérifiez votre clé API et réessayez.",
    );

    fetchMock.mockResolvedValueOnce(jsonResponse("Détail brut", false, 418));
    await expect(askGeminiAdvisor(baseParams)).rejects.toThrow(
      "Erreur Gemini (418) : Détail brut",
    );
  });

  it("saute un modèle introuvable (404) sans réessayer", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse("absent", false, 404))
      .mockResolvedValueOnce(textResponse("Réponse du repli"));
    const answer = await askGeminiAdvisor(baseParams, {
      models: ["modele-absent", "modele-repli"],
      retryDelaysMs: [0],
    });
    expect(answer).toBe("Réponse du repli");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain("model=modele-absent");
    expect(fetchMock.mock.calls[1][0]).toContain("model=modele-repli");
  });

  it("réessaie un statut transitoire puis bascule sur le modèle suivant", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse("surcharge", false, 503))
      .mockResolvedValueOnce(jsonResponse("surcharge", false, 503))
      .mockResolvedValueOnce(textResponse("Réponse du repli"));
    const answer = await askGeminiAdvisor(baseParams, {
      models: ["modele-1", "modele-2"],
      retryDelaysMs: [0],
    });
    expect(answer).toBe("Réponse du repli");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain("model=modele-1");
    expect(fetchMock.mock.calls[1][0]).toContain("model=modele-1");
    expect(fetchMock.mock.calls[2][0]).toContain("model=modele-2");
  });

  it("échoue sans réessayer sur une erreur non transitoire ou réseau", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse("refus", false, 400));
    await expect(askGeminiAdvisor(baseParams, { retryDelaysMs: [0] })).rejects.toThrow(
      "Erreur Gemini (400)",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new Error("Réseau coupé"));
    await expect(
      askGeminiAdvisor(baseParams, { retryDelaysMs: [0] }),
    ).rejects.toThrow("Réseau coupé");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retourne la dernière erreur quand tous les modèles échouent", async () => {
    fetchMock.mockResolvedValue(jsonResponse("surcharge", false, 503));
    await expect(
      askGeminiAdvisor(baseParams, {
        models: ["m1", "m2"],
        retryDelaysMs: [],
      }),
    ).rejects.toThrow("Erreur Gemini (503)");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
