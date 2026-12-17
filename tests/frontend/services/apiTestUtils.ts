import { vi } from "vitest";

export type FetchMock = ReturnType<typeof vi.fn>;

export const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export const textResponse = (text: string, status = 200): Response =>
  new Response(text, { status });

export const emptyResponse = (status = 204): Response => new Response(null, { status });

export const setupFetch = (): FetchMock => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

export const callUrl = (fetchMock: FetchMock, index = 0): URL =>
  new URL(String(fetchMock.mock.calls[index][0]), window.location.origin);

export const callInit = (
  fetchMock: FetchMock,
  index = 0,
): RequestInit & { headers: Record<string, string> } =>
  fetchMock.mock.calls[index][1] as RequestInit & {
    headers: Record<string, string>;
  };

export const bodyAsJson = (fetchMock: FetchMock, index = 0): any =>
  JSON.parse(String(callInit(fetchMock, index).body));
