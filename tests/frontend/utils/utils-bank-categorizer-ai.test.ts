import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categorizeBankRowsBatch } from "../../../src/utils/bankCategorizerAI";

const jsonResponse = (body: unknown, ok = true, status = 200, headers: Record<string, string> = {}) =>
  ({
    ok,
    status,
    json: async () => body,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  }) as unknown as Response;

const schema = [
  { category: "Alimentation", subcategories: ["Courses", "Restaurants"] },
  { category: "Autres", subcategories: ["Non catégorisé"] },
];

const rows = [
  {
    dateOp: "2025-01-02",
    label: "CARREFOUR MARKET",
    supplierFound: "Carrefour",
    amount: "-42,10",
    comment: "",
    category: "",
    categoryParent: "",
    accountLabel: "Compte courant",
  },
  { label: "Virement inconnu", amount: "+100,00" },
];

const geminiPayload = (text: string) =>
  jsonResponse({ candidates: [{ content: { parts: [{ text }] } }] });

describe("bankCategorizerAI", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("retourne immédiatement un tableau vide sans transactions", async () => {
    expect(
      await categorizeBankRowsBatch({ rows: [], schema, username: "Romain" }),
    ).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejette un schéma de catégories vide", async () => {
    await expect(
      categorizeBankRowsBatch({ rows, schema: [], username: "Romain" }),
    ).rejects.toThrow("Schéma de catégories vide");
  });

  it("envoie le prompt et le schéma au proxy Gemini puis mappe la réponse", async () => {
    fetchMock.mockResolvedValueOnce(
      geminiPayload(
        JSON.stringify([
          { index: 0, aiCategory: "Alimentation", aiSubCategory: "Courses" },
          { index: 1, aiCategory: "Autres", aiSubCategory: "Non catégorisé" },
        ]),
      ),
    );
    const result = await categorizeBankRowsBatch({
      rows,
      schema,
      username: "Romain",
    });
    expect(result).toEqual([
      { aiCategory: "Alimentation", aiSubCategory: "Courses" },
      { aiCategory: "Autres", aiSubCategory: "Non catégorisé" },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/mage/ai/gemini");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    const body = JSON.parse(init.body);
    expect(body.model).toBe("gemini-2.5-flash");
    expect(body.payload.generationConfig.responseMimeType).toBe("application/json");
    const prompt = body.payload.contents[0].parts[0].text;
    expect(prompt).toContain("- Alimentation: Courses, Restaurants");
    expect(prompt).toContain("CARREFOUR MARKET");
    expect(prompt).toContain("0:");
    expect(prompt).toContain("1:");
  });

  it("extrait le JSON d'une réponse entourée de texte ou de balises markdown", async () => {
    fetchMock
      .mockResolvedValueOnce(
        geminiPayload(
          'Voici le résultat :\n```json\n[{"index":0,"aiCategory":"Alimentation","aiSubCategory":"Courses"}]\n```',
        ),
      );
    const result = await categorizeBankRowsBatch({
      rows: [rows[0]],
      schema,
      username: "Romain",
    });
    expect(result).toEqual([
      { aiCategory: "Alimentation", aiSubCategory: "Courses" },
    ]);

    fetchMock.mockResolvedValueOnce(
      geminiPayload(
        'Texte avant [{"index":0,"aiCategory":"Autres","aiSubCategory":"Non catégorisé"}] texte après',
      ),
    );
    const result2 = await categorizeBankRowsBatch({
      rows: [rows[0]],
      schema,
      username: "Romain",
    });
    expect(result2[0].aiCategory).toBe("Autres");
  });

  it("gère les index manquants ou hors limites avec des catégories vides", async () => {
    fetchMock.mockResolvedValueOnce(
      geminiPayload(
        JSON.stringify([
          { index: 5, aiCategory: "Alimentation", aiSubCategory: "Courses" },
          { index: -1, aiCategory: "Autres", aiSubCategory: "X" },
          { index: 1, aiCategory: null, aiSubCategory: undefined },
          { aiCategory: "Sans index", aiSubCategory: "X" },
        ]),
      ),
    );
    const result = await categorizeBankRowsBatch({
      rows,
      schema,
      username: "Romain",
    });
    expect(result).toEqual([
      { aiCategory: "", aiSubCategory: "" },
      { aiCategory: "", aiSubCategory: "" },
    ]);
  });

  it("tente une réparation JSON quand la réponse est mal formée", async () => {
    fetchMock
      .mockResolvedValueOnce(geminiPayload("pas de json du tout"))
      .mockResolvedValueOnce(
        geminiPayload(
          JSON.stringify([
            { index: 0, aiCategory: "Alimentation", aiSubCategory: "Courses" },
            { index: 1, aiCategory: "Autres", aiSubCategory: "Non catégorisé" },
          ]),
        ),
      );
    const result = await categorizeBankRowsBatch({
      rows,
      schema,
      username: "Romain",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const repairPrompt = JSON.parse(fetchMock.mock.calls[1][1].body).payload
      .contents[0].parts[0].text;
    expect(repairPrompt).toContain("Répare en JSON strict");
    expect(repairPrompt).toContain("pas de json du tout");
    expect(result[0].aiCategory).toBe("Alimentation");
  });

  it("échoue si la réponse initiale ou réparée est vide", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ candidates: [{ content: { parts: [] } }] }),
    );
    await expect(
      categorizeBankRowsBatch({ rows, schema, username: "Romain" }),
    ).rejects.toThrow("Réponse IA invalide");

    fetchMock
      .mockResolvedValueOnce(geminiPayload("pas de json"))
      .mockResolvedValueOnce(
        jsonResponse({ candidates: [{ content: { parts: [] } }] }),
      );
    await expect(
      categorizeBankRowsBatch({ rows, schema, username: "Romain" }),
    ).rejects.toThrow("Réponse IA invalide (JSON) et réparation vide");
  });

  it("échoue proprement si le JSON réparé reste invalide", async () => {
    fetchMock
      .mockResolvedValueOnce(geminiPayload("pas de json"))
      .mockResolvedValueOnce(geminiPayload("toujours invalide"));
    await expect(
      categorizeBankRowsBatch({ rows, schema, username: "Romain" }),
    ).rejects.toThrow();
  });

  it("réessaie sur les statuts transitoires 429 et 5xx", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse("RESOURCE_EXHAUSTED", false, 429, { "retry-after": "0" }))
      .mockResolvedValueOnce(jsonResponse("Erreur serveur", false, 503, { "retry-after": "0" }))
      .mockResolvedValueOnce(geminiPayload(JSON.stringify([{ index: 0, aiCategory: "Autres", aiSubCategory: "Non catégorisé" }])));

    const result = await categorizeBankRowsBatch({
      rows: [rows[0]],
      schema,
      username: "Romain",
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result[0]).toEqual({
      aiCategory: "Autres",
      aiSubCategory: "Non catégorisé",
    });
  });

  it("réessaie aussi quand le corps mentionne RESOURCE_EXHAUSTED", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse("Too Many Requests", false, 400, { "retry-after": "0" }))
      .mockResolvedValueOnce(geminiPayload(JSON.stringify([{ index: 0, aiCategory: "Autres", aiSubCategory: "Non catégorisé" }])));
    const result = await categorizeBankRowsBatch({
      rows: [rows[0]],
      schema,
      username: "Romain",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result[0].aiCategory).toBe("Autres");
  });

  it("ne réessaie pas une erreur non transitoire", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse("Erreur clé API", false, 400));
    await expect(
      categorizeBankRowsBatch({ rows, schema, username: "Romain" }),
    ).rejects.toThrow("Erreur API Gemini: 400 - Erreur clé API");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("abandonne après le nombre maximal de tentatives", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse("Too Many Requests", false, 429, { "retry-after": "0" }),
    );
    await expect(
      categorizeBankRowsBatch({ rows, schema, username: "Romain" }),
    ).rejects.toThrow("Erreur API Gemini: 429 - Too Many Requests");
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
