import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MageApiError,
  createAccount,
  createApiToken,
  createCryptoAccount,
  createHolding,
  createTransaction,
  deleteAccount,
  deleteBnpSidecarCredentials,
  deleteBoursoSidecarCredentials,
  deleteFortuneoSidecarCredentials,
  deleteHolding,
  deleteSecret,
  deleteUserProfile,
  disableTotp,
  enableTotp,
  getAccounts,
  getAllHoldings,
  getAllTransactions,
  getApiTokens,
  getAuditLog,
  getAuthAccounts,
  getAuthStatus,
  getBnpSidecarJob,
  getBnpSidecarStatus,
  getBoursoSidecarJob,
  getBoursoSidecarStatus,
  getCryptoAccounts,
  getFortuneoSidecarJob,
  getFortuneoSidecarStatus,
  getMarketIndices,
  getOidcStatus,
  getOverview,
  getOwnership,
  getQuote,
  getSecretsStatus,
  getSession,
  getSetupStatus,
  getSessions,
  getTotpStatus,
  getTransactions,
  logoutSession,
  refreshPrices,
  resolveIsin,
  revokeAllSessions,
  revokeApiToken,
  revokeOtherSessions,
  revokeSession,
  saveSecret,
  searchSymbols,
  setOwnership,
  setupAdmin,
  setupTotp,
  syncAllCryptoAccounts,
  syncCryptoAccount,
  updateAccount,
  startBnpSidecarSync,
  startFortuneoSidecarSync,
  submitBnpSidecarMfa,
  submitFortuneoSidecarOtp,
  cancelBnpSidecarJob,
  cancelBoursoSidecarJob,
  cancelFortuneoSidecarJob,
  changePassword,
  connectBoursoSidecar,
  verifyMfa,
  verifyPassword,
} from "../../../src/services/mageApi";
import {
  bodyAsJson,
  callInit,
  callUrl,
  jsonResponse,
  setupFetch,
  emptyResponse,
  textResponse,
  type FetchMock,
} from "./apiTestUtils";

let fetchMock: FetchMock;

beforeEach(() => {
  fetchMock = setupFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mageApi — requêtes patrimoine", () => {
  it("appelle /api/mage/overview avec le profil et les credentials", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ totals: {} }));
    const result = await getOverview("Romain");
    expect(result).toEqual({ totals: {} });
    const url = callUrl(fetchMock);
    expect(url.pathname).toBe("/api/mage/overview");
    expect(url.searchParams.get("user_id")).toBe("Romain");
    const init = callInit(fetchMock);
    expect(init.credentials).toBe("include");
    expect(init.headers["Content-Type"]).toBe("application/json");
  });

  it("omet include_archived par défaut et l'ajoute sur demande", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ accounts: [{ id: "a1" }] }))
      .mockResolvedValueOnce(jsonResponse({ accounts: [{ id: "a2" }] }));
    const active = await getAccounts("Romain");
    expect(active).toEqual([{ id: "a1" }]);
    expect(callUrl(fetchMock, 0).searchParams.has("include_archived")).toBe(
      false,
    );
    const archived = await getAccounts("Romain", true);
    expect(archived).toEqual([{ id: "a2" }]);
    expect(callUrl(fetchMock, 1).searchParams.get("include_archived")).toBe("1");
  });

  it("crée, modifie et supprime un compte avec les bonnes méthodes", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ account: { id: "a1" } }))
      .mockResolvedValueOnce(jsonResponse({ account: { id: "a1", name: "B" } }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }));

    const account = await createAccount("Romain", {
      name: "Livret A",
      type: "SAVINGS",
      balance: 1200,
    });
    expect(account).toEqual({ id: "a1" });
    expect(callInit(fetchMock, 0).method).toBe("POST");
    expect(bodyAsJson(fetchMock, 0)).toMatchObject({
      user_id: "Romain",
      name: "Livret A",
      type: "SAVINGS",
      balance: 1200,
    });

    await updateAccount("acc 1", "Romain", { name: "B", is_archived: true });
    expect(callUrl(fetchMock, 1).pathname).toBe("/api/mage/accounts/acc%201");
    expect(callInit(fetchMock, 1).method).toBe("PATCH");
    expect(bodyAsJson(fetchMock, 1)).toMatchObject({
      user_id: "Romain",
      name: "B",
      is_archived: true,
    });

    await deleteAccount("a1", "Romain");
    expect(callInit(fetchMock, 2).method).toBe("DELETE");
    expect(callUrl(fetchMock, 2).searchParams.get("user_id")).toBe("Romain");
  });

  it("transmet les filtres de transactions sans les champs vides", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ transactions: [{ id: "t1" }] }));
    const txs = await getTransactions("a1", "Romain", {
      from: "2026-01-01",
      limit: 20,
    });
    expect(txs).toEqual([{ id: "t1" }]);
    const url = callUrl(fetchMock);
    expect(url.pathname).toBe("/api/mage/accounts/a1/transactions");
    expect(url.searchParams.get("from")).toBe("2026-01-01");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.has("to")).toBe(false);
  });

  it("mappe accountId vers account_id dans getAllTransactions", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ transactions: [] }));
    await getAllTransactions("Romain", { accountId: "a1", limit: 50 });
    const url = callUrl(fetchMock);
    expect(url.pathname).toBe("/api/mage/transactions");
    expect(url.searchParams.get("account_id")).toBe("a1");
    expect(url.searchParams.get("limit")).toBe("50");
  });

  it("crée une transaction et des lignes de portefeuille", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ transaction: { id: "t1" } }))
      .mockResolvedValueOnce(jsonResponse({ holding: { id: "h1" }, account: {} }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }))
      .mockResolvedValueOnce(jsonResponse({ holdings: [{ id: "h1" }] }));

    await createTransaction("a1", "Romain", {
      date: "2026-02-01",
      amount: -42,
      label: "Courses",
      category: "food",
    });
    expect(callInit(fetchMock, 0).method).toBe("POST");
    expect(bodyAsJson(fetchMock, 0)).toMatchObject({
      user_id: "Romain",
      amount: -42,
      label: "Courses",
    });

    await createHolding("a1", "Romain", { ticker: "CW8", quantity: 2 });
    expect(callInit(fetchMock, 1).method).toBe("POST");
    expect(callUrl(fetchMock, 1).pathname).toBe("/api/mage/accounts/a1/holdings");

    await deleteHolding("a1", "h1", "Romain");
    expect(callInit(fetchMock, 2).method).toBe("DELETE");
    expect(callUrl(fetchMock, 2).pathname).toBe(
      "/api/mage/accounts/a1/holdings/h1",
    );

    const all = await getAllHoldings("Romain");
    expect(all).toEqual([{ id: "h1" }]);
    expect(callUrl(fetchMock, 3).pathname).toBe("/api/mage/market/holdings");
  });

  it("lit et remplace les parts de propriété", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ ownerships: [{ ownerName: "Romain" }] }))
      .mockResolvedValueOnce(
        jsonResponse({
          ownerships: [
            { ownerName: "Romain", sharePercent: 60 },
            { ownerName: "Sophie", sharePercent: 40 },
          ],
        }),
      );
    const current = await getOwnership("a1", "Romain");
    expect(current).toHaveLength(1);
    const updated = await setOwnership("a1", "Romain", [
      { ownerName: "Romain", sharePercent: 60 },
      { ownerName: "Sophie", sharePercent: 40 },
    ]);
    expect(updated).toHaveLength(2);
    expect(callInit(fetchMock, 1).method).toBe("PUT");
    expect(bodyAsJson(fetchMock, 1).shares[0]).toEqual({
      ownerName: "Romain",
      sharePercent: 60,
    });
  });

  it("gère les comptes crypto et leur synchronisation", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ accounts: [{ id: "c1" }] }))
      .mockResolvedValueOnce(
        jsonResponse({ account: { id: "c1" }, holdings: [] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ account: { id: "c1" }, holdings: [] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ total: 1, synced: 1, results: [] }),
      );

    expect(await getCryptoAccounts("Romain")).toEqual([{ id: "c1" }]);
    await createCryptoAccount("Romain", {
      name: "Ledger",
      provider: "evm",
      address: "0xabc",
    });
    expect(bodyAsJson(fetchMock, 1)).toMatchObject({
      user_id: "Romain",
      provider: "evm",
      address: "0xabc",
    });
    await syncCryptoAccount("c1", "Romain");
    expect(callUrl(fetchMock, 2).pathname).toBe("/api/mage/crypto/sync/c1");
    const syncResult = await syncAllCryptoAccounts("Romain");
    expect(syncResult.synced).toBe(1);
    expect(callInit(fetchMock, 3).method).toBe("POST");
  });
});

describe("mageApi — marché et sidecars", () => {
  it("construit les requêtes marché (indices, devises, ETF, refresh)", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ quotes: [{ ticker: "^FCHI" }] }))
      .mockResolvedValueOnce(jsonResponse({ quote: { ticker: "CW8.PA" } }))
      .mockResolvedValueOnce(
        jsonResponse({ results: [{ ticker: "CW8.PA", name: "World" }] }),
      )
      .mockResolvedValueOnce(jsonResponse({ security: { isin: "FR001" } }))
      .mockResolvedValueOnce(
        jsonResponse({ updated: 2, failed: [], accounts: 1 }),
      );

    expect(await getMarketIndices(["^FCHI", "CW8.PA"], true)).toEqual([
      { ticker: "^FCHI" },
    ]);
    expect(callUrl(fetchMock, 0).searchParams.get("tickers")).toBe(
      "^FCHI,CW8.PA",
    );
    expect(callUrl(fetchMock, 0).searchParams.get("force")).toBe("1");

    expect(await getQuote("cw8.pa", true)).toEqual({ ticker: "CW8.PA" });
    expect(callUrl(fetchMock, 1).searchParams.get("ticker")).toBe("cw8.pa");
    expect(callUrl(fetchMock, 1).searchParams.get("force")).toBe("1");

    await searchSymbols("world");
    expect(callUrl(fetchMock, 2).pathname).toBe("/api/mage/market/search");
    expect(callUrl(fetchMock, 2).searchParams.get("q")).toBe("world");

    await resolveIsin("FR001");
    expect(callUrl(fetchMock, 3).searchParams.get("isin")).toBe("FR001");

    const refreshed = await refreshPrices("Romain", true, "a1");
    expect(refreshed.updated).toBe(2);
    expect(bodyAsJson(fetchMock, 4)).toEqual({
      user_id: "Romain",
      force: true,
      account_id: "a1",
    });
  });

  it("gère le cycle de vie des jobs sidecar BoursoBank", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          available: true,
          configured: false,
          customerIdSaved: false,
          passwordRequired: true,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ jobId: "job/1", status: "PENDING" }))
      .mockResolvedValueOnce(jsonResponse({ jobId: "job/1", status: "running" }))
      .mockResolvedValueOnce(jsonResponse({ jobId: "job/1", status: "success" }))
      .mockResolvedValueOnce(jsonResponse({ accepted: true, cancelled: true }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }));

    const status = await getBoursoSidecarStatus();
    expect(status.available).toBe(true);
    expect(callUrl(fetchMock, 0).pathname).toBe(
      "/api/mage/sidecar/bourso/status",
    );

    await connectBoursoSidecar("Romain", {
      customerId: "123",
      password: "secret",
      saveCustomerId: true,
    });
    expect(bodyAsJson(fetchMock, 1)).toMatchObject({
      user_id: "Romain",
      customerId: "123",
      saveCustomerId: true,
    });

    await getBoursoSidecarJob("job/1");
    expect(callUrl(fetchMock, 2).pathname).toBe(
      "/api/mage/sidecar/bourso/jobs/job%2F1",
    );

    await cancelBoursoSidecarJob("job/1");
    expect(callInit(fetchMock, 3).method).toBe("DELETE");
    expect(callUrl(fetchMock, 3).pathname).toBe(
      "/api/mage/sidecar/bourso/jobs/job%2F1",
    );

    await deleteBoursoSidecarCredentials();
    expect(callInit(fetchMock, 4).method).toBe("DELETE");
  });

  it("gère les jobs sidecar BNP et Fortuneo, y compris MFA/OTP", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          available: true,
          configured: true,
          customerIdSaved: true,
          passwordRequired: false,
          mfa: "code",
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ jobId: "b1", status: "running" }))
      .mockResolvedValueOnce(jsonResponse({ id: "b1", status: "mfa_required" }))
      .mockResolvedValueOnce(
        jsonResponse({ accepted: true, jobId: "b1" }),
      )
      .mockResolvedValueOnce(jsonResponse({ cancelled: true }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }));

    expect((await getBnpSidecarStatus()).mfa).toBe("code");
    await startBnpSidecarSync("Romain", {
      customerId: "c1",
      password: "pw",
      since: "2026-01-01",
    });
    expect(bodyAsJson(fetchMock, 1)).toMatchObject({
      user_id: "Romain",
      customerId: "c1",
      password: "pw",
    });
    await getBnpSidecarJob("b 1");
    expect(callUrl(fetchMock, 2).pathname).toBe(
      "/api/mage/sidecar/bnp/jobs/b%201",
    );
    await submitBnpSidecarMfa("b 1", { code: "123456" });
    expect(callUrl(fetchMock, 3).pathname).toBe(
      "/api/mage/sidecar/bnp/jobs/b%201/mfa",
    );
    await cancelBnpSidecarJob("b1");
    expect(callInit(fetchMock, 4).method).toBe("DELETE");
    await deleteBnpSidecarCredentials();
    expect(callInit(fetchMock, 5).method).toBe("DELETE");

    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          available: false,
          configured: false,
          loginSaved: false,
          passwordRequired: true,
          otpSupported: true,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ jobId: "f1", status: "running" }))
      .mockResolvedValueOnce(jsonResponse({ id: "f1", status: "otp_required" }))
      .mockResolvedValueOnce(jsonResponse({ accepted: true, jobId: "f1" }))
      .mockResolvedValueOnce(jsonResponse({ cancelled: true }))
      .mockResolvedValueOnce(jsonResponse({ deleted: true }));

    expect((await getFortuneoSidecarStatus()).otpSupported).toBe(true);
    await startFortuneoSidecarSync("Romain", {
      login: "me",
      password: "pw",
      saveLogin: true,
    });
    expect(bodyAsJson(fetchMock, 7)).toMatchObject({
      user_id: "Romain",
      login: "me",
      saveLogin: true,
    });
    await getFortuneoSidecarJob("f1");
    await submitFortuneoSidecarOtp("f1", { code: "654321" });
    expect(callUrl(fetchMock, 9).pathname).toBe(
      "/api/mage/sidecar/fortuneo/jobs/f1/otp",
    );
    await cancelFortuneoSidecarJob("f1");
    await deleteFortuneoSidecarCredentials();
  });
});

describe("mageApi — authentification, sécurité et erreurs", () => {
  it("gère le statut, l'initialisation, les comptes et la vérification du mot de passe", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ needsSetup: true, setupCodeRequired: true }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          username: "Camille",
          displayName: "Camille Martin",
          role: "admin",
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          accounts: [
            { username: "Camille", displayName: "Camille Martin", role: "admin" },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({
          hasPassword: true,
          setup: { enabled: true, tokenRequired: true },
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ mfaRequired: true, challenge: "chal" }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, username: "Romain", method: "totp" }),
      );

    const setupStatus = await getSetupStatus();
    expect(setupStatus.needsSetup).toBe(true);
    expect(callUrl(fetchMock, 0).pathname).toBe("/api/mage/setup/status");

    const created = await setupAdmin({
      displayName: "Camille Martin",
      username: "Camille",
      password: "password123",
      setupCode: "code-installation",
    });
    expect(created.role).toBe("admin");
    expect(callUrl(fetchMock, 1).pathname).toBe("/api/mage/setup/admin");
    expect(bodyAsJson(fetchMock, 1)).toEqual({
      displayName: "Camille Martin",
      username: "Camille",
      password: "password123",
      setupCode: "code-installation",
    });

    const accounts = await getAuthAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].username).toBe("Camille");
    expect(callUrl(fetchMock, 2).pathname).toBe("/api/mage/auth/accounts");

    const status = await getAuthStatus("Romain");
    expect(status.hasPassword).toBe(true);
    expect(callUrl(fetchMock, 3).pathname).toBe("/api/mage/auth/status");
    expect(callUrl(fetchMock, 3).searchParams.get("username")).toBe("Romain");

    const verify = await verifyPassword("Romain", "password123");
    expect(verify).toEqual({ mfaRequired: true, challenge: "chal" });

    const mfa = await verifyMfa("chal", "123456", true);
    expect(mfa.method).toBe("totp");
    expect(bodyAsJson(fetchMock, 5)).toEqual({
      challenge: "chal",
      code: "123456",
      rememberMe: true,
    });
  });

  it("retourne une liste vide si /auth/accounts ne renvoie pas de tableau", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}));
    expect(await getAuthAccounts()).toEqual([]);
  });

  it("gère session, changement de mot de passe, TOTP et sessions révocables", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ authenticated: true, username: "Romain" }))
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(jsonResponse({ success: true, message: "ok" }))
      .mockResolvedValueOnce(
        jsonResponse({ enabled: false, pending: true, recoveryCodesRemaining: 0 }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ secret: "ABC", otpauthUrl: "otpauth://x" }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, recoveryCodes: ["a", "b"] }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse({
          sessions: [{ id: "s1", current: true, remember: false }],
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true, current: true }))
      .mockResolvedValueOnce(jsonResponse({ success: true, revoked: 2 }))
      .mockResolvedValueOnce(jsonResponse({ success: true }));

    expect(await getSession()).toEqual({
      authenticated: true,
      username: "Romain",
    });
    expect(callUrl(fetchMock, 0).pathname).toBe("/api/mage/auth/me");

    await logoutSession();
    expect(callInit(fetchMock, 1).method).toBe("POST");
    expect(callInit(fetchMock, 1).body).toBeUndefined();

    await changePassword("Romain", "old", "new-password");
    expect(bodyAsJson(fetchMock, 2)).toEqual({
      username: "Romain",
      currentPassword: "old",
      newPassword: "new-password",
    });

    const totpStatus = await getTotpStatus();
    expect(totpStatus.pending).toBe(true);
    const totpSetup = await setupTotp();
    expect(totpSetup.secret).toBe("ABC");
    expect(callInit(fetchMock, 4).method).toBe("POST");
    expect(callInit(fetchMock, 4).body).toBe("{}");

    const enabled = await enableTotp("123456");
    expect(enabled.recoveryCodes).toEqual(["a", "b"]);
    await disableTotp("pw", "654321");
    expect(bodyAsJson(fetchMock, 6)).toEqual({ password: "pw", code: "654321" });

    const sessions = await getSessions();
    expect(sessions.sessions).toHaveLength(1);
    await revokeSession("s/1");
    expect(callUrl(fetchMock, 8).pathname).toBe("/api/mage/auth/sessions/s%2F1");
    expect(callInit(fetchMock, 8).method).toBe("DELETE");
    expect((await revokeOtherSessions()).revoked).toBe(2);
    expect((await revokeAllSessions()).success).toBe(true);
  });

  it("lit le journal d'audit, les jetons API et les secrets", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ events: [{ id: "e1" }] }))
      .mockResolvedValueOnce(
        jsonResponse({ tokens: [{ id: "tok1" }], scopes: ["read"] }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ token: "secret-token", apiToken: { id: "tok2" } }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true }))
      .mockResolvedValueOnce(
        jsonResponse({ secrets: { geminiApiKey: { configured: true } }, keys: {} }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, key: "geminiApiKey", configured: true }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, key: "geminiApiKey", deleted: true }),
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, username: "Romain", diskFiles: 3 }),
      )
      .mockResolvedValueOnce(jsonResponse({ enabled: true }));

    const audit = await getAuditLog(25);
    expect(audit.events).toHaveLength(1);
    expect(callUrl(fetchMock, 0).pathname).toBe("/api/mage/auth/audit");
    expect(callUrl(fetchMock, 0).searchParams.get("limit")).toBe("25");

    const tokens = await getApiTokens();
    expect(tokens.scopes).toEqual(["read"]);
    expect(callUrl(fetchMock, 1).pathname).toBe("/api/tokens");
    expect(callInit(fetchMock, 1).headers["Content-Type"]).toBeUndefined();

    const created = await createApiToken("MCP", ["read", "write"]);
    expect(created.token).toBe("secret-token");
    expect(callInit(fetchMock, 2).method).toBe("POST");
    expect(bodyAsJson(fetchMock, 2)).toEqual({
      name: "MCP",
      scopes: ["read", "write"],
    });
    expect(callInit(fetchMock, 2).headers["Content-Type"]).toBe(
      "application/json",
    );

    await revokeApiToken("tok/2");
    expect(callUrl(fetchMock, 3).pathname).toBe("/api/tokens/tok%2F2");
    expect(callInit(fetchMock, 3).method).toBe("DELETE");

    const secrets = await getSecretsStatus();
    expect(secrets.secrets.geminiApiKey.configured).toBe(true);
    expect(callUrl(fetchMock, 4).pathname).toBe("/api/mage/secrets");

    await saveSecret("geminiApiKey", "value");
    expect(callInit(fetchMock, 5).method).toBe("PUT");
    expect(bodyAsJson(fetchMock, 5)).toEqual({ value: "value" });

    const deleted = await deleteSecret("geminiApiKey");
    expect(deleted.deleted).toBe(true);
    expect(callInit(fetchMock, 6).method).toBe("DELETE");

    const profile = await deleteUserProfile("Romain D", "Secret-123!");
    expect(profile.diskFiles).toBe(3);
    expect(callUrl(fetchMock, 7).pathname).toBe("/api/mage/users/Romain%20D");
    expect(callInit(fetchMock, 7).method).toBe("DELETE");
    expect(bodyAsJson(fetchMock, 7)).toEqual({ password: "Secret-123!" });

    expect((await getOidcStatus()).enabled).toBe(true);
    expect(callUrl(fetchMock, 8).pathname).toBe("/api/oidc/status");
  });

  it("enveloppe les erreurs réseau dans MageApiError", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(getOverview("Romain")).rejects.toMatchObject({
      name: "MageApiError",
      status: 0,
      code: "NETWORK_ERROR",
    });
  });

  it("relaie le message, le code et les détails d'une erreur HTTP JSON", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { error: "Accès refusé", code: "FORBIDDEN", details: { reason: "owner" } },
        403,
      ),
    );
    try {
      await deleteAccount("a1", "Sophie");
      throw new Error("aurait dû échouer");
    } catch (error) {
      expect(error).toBeInstanceOf(MageApiError);
      const apiError = error as MageApiError;
      expect(apiError.status).toBe(403);
      expect(apiError.message).toBe("Accès refusé");
      expect(apiError.code).toBe("FORBIDDEN");
      expect(apiError.details).toEqual({ reason: "owner" });
    }
  });

  it("utilise un message générique si la réponse d'erreur n'est pas du JSON", async () => {
    fetchMock.mockResolvedValueOnce(textResponse("Bad Gateway", 502));
    await expect(getOverview("Romain")).rejects.toMatchObject({
      status: 502,
      message: "Erreur serveur (HTTP 502)",
    });
  });

  it("renvoie null pour une réponse vide et gère rootRequest en erreur", async () => {
    fetchMock
      .mockResolvedValueOnce(emptyResponse(204))
      .mockResolvedValueOnce(textResponse("nope", 500));

    await expect(logoutSession()).resolves.toBeNull();
    await expect(getOidcStatus()).rejects.toMatchObject({
      status: 500,
      message: "Erreur serveur (HTTP 500)",
    });
  });
});
