// Utilitaires du harnais de contrat HTTP : chargement des goldens JSON et
// normalisation des seules valeurs volatiles (origine du serveur, uptime,
// identifiants de profil générés par les tests).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GOLDENS_DIR = path.join(HERE, "goldens");

export interface NormalizeOptions {
  origin?: string;
  username?: string;
}

export const normalizeContract = (
  value: unknown,
  { origin, username }: NormalizeOptions = {},
  key = "",
): unknown => {
  if (key === "uptime" && typeof value === "number") {
    return "{{uptime}}";
  }
  if (typeof value === "string") {
    let text = value;
    if (origin) text = text.split(origin).join("{{origin}}");
    if (username) text = text.split(username).join("{{username}}");
    return text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeContract(item, { origin, username }));
  }
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(
      value as Record<string, unknown>,
    )) {
      output[entryKey] = normalizeContract(
        entryValue,
        { origin, username },
        entryKey,
      );
    }
    return output;
  }
  return value;
};

export const loadGolden = <T = any>(name: string): T => {
  const file = path.join(GOLDENS_DIR, `${name}.json`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
};

export const expectGolden = (
  actual: unknown,
  expected: unknown,
  options: NormalizeOptions = {},
): void => {
  expect(normalizeContract(actual, options)).toEqual(expected);
};

export const jsonRequest = (
  url: string,
  {
    method = "POST",
    body,
    headers = {},
  }: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<Response> =>
  fetch(url, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined
      ? { body: typeof body === "string" ? body : JSON.stringify(body) }
      : {}),
  });

export const readJson = async <T = any>(
  response: Response,
): Promise<T> => (await response.json()) as T;
