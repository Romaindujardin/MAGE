// Test de bout en bout du serveur MCP avec le SDK MCP officiel.
// Une instance MAGE jetable (port libre, base SQLite et dossier de travail
// temporaires) et une fausse banque Enable Banking locale sont démarrées.
// Le parcours couvre l'OAuth PKCE (lecture seule puis écriture), le handshake
// MCP, tools/list, tools/call, la synchronisation bancaire simulée, l'ajout
// des opérations sur le Tricount et le règlement du mois. Aucune donnée
// réelle n'est lue ni modifiée.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const SETUP_TOKEN = "test-setup-token-0123456789abcdef";
const ADMIN = { username: "Romain", password: "Test-Romain-Password-123!" };
const MEMBER = { username: "Camille", password: "Test-Camille-Password-123!" };
const MONTH = "2026-03";

type FakeBankState = {
  transactions: Record<string, unknown>[];
  authRedirectUrl: string | null;
  jwtVerified: number;
  sessionGets: number;
  txGets: number;
};

const check = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(`Vérification échouée : ${message}`);
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        reject(new Error("Impossible d'obtenir un port libre"));
        return;
      }
      const { port } = address;
      srv.close(() => resolve(port));
    });
  });

const extractCookie = (response: Response): string => {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const list =
    typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  const raw = list.length
    ? list
    : [headers.get("set-cookie")].filter((value): value is string =>
        Boolean(value),
      );
  return raw
    .map((cookie) => String(cookie).split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
};

const fromBase64Url = (value: string): Buffer => {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, "base64");
};

const readJsonBody = async (req: IncomingMessage): Promise<any> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
};

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => resolve());
    (
      server as Server & { closeAllConnections?: () => void }
    ).closeAllConnections?.();
  });

// ─── Fausse banque Enable Banking locale ────────────────────────────────────

async function startFakeBank(publicKey: string): Promise<{
  server: Server;
  state: FakeBankState;
  baseUrl: string;
}> {
  const state: FakeBankState = {
    transactions: [],
    authRedirectUrl: null,
    jwtVerified: 0,
    sessionGets: 0,
    txGets: 0,
  };
  const sessionPayload = {
    session_id: "session-1",
    status: "AUTHORIZED",
    access: { valid_until: "2027-06-30T00:00:00Z" },
    aspsp: { name: "Banque Simulee", country: "FR" },
    accounts: [{ uid: "acc-checking-1", identification_hash: "hash-checking-1" }],
    accounts_data: [
      { uid: "acc-checking-1", identification_hash: "hash-checking-1" },
    ],
  };
  const verifyJwt = (authHeader: string | undefined): boolean => {
    const match = /^Bearer\s+(.+)$/i.exec(String(authHeader || ""));
    if (!match) return false;
    const parts = match[1].split(".");
    if (parts.length !== 3) return false;
    try {
      const header = JSON.parse(
        fromBase64Url(parts[0]).toString("utf8"),
      ) as { alg?: string; kid?: string };
      const payload = JSON.parse(
        fromBase64Url(parts[1]).toString("utf8"),
      ) as { iss?: string; aud?: string };
      const valid = crypto.verify(
        "RSA-SHA256",
        Buffer.from(`${parts[0]}.${parts[1]}`),
        publicKey,
        fromBase64Url(parts[2]),
      );
      if (
        valid &&
        header.alg === "RS256" &&
        header.kid === "mage-e2e-app" &&
        payload.iss === "enablebanking.com" &&
        payload.aud === "api.enablebanking.com"
      ) {
        state.jwtVerified += 1;
        return true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const server = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url || "/", "http://localhost");
      const send = (
        status: number,
        payload: unknown,
        headers: Record<string, string> = {},
      ) => {
        res.writeHead(status, { "Content-Type": "application/json", ...headers });
        res.end(payload === undefined ? "" : JSON.stringify(payload));
      };
      try {
        if (url.pathname === "/bank/authorize") {
          // Page d'autorisation de la banque : redirige vers le callback MAGE.
          const target = new URL(state.authRedirectUrl || "http://localhost/");
          target.searchParams.set("code", "code-bancaire-simule-1");
          target.searchParams.set("state", url.searchParams.get("state") || "");
          res.writeHead(302, { Location: target.toString() });
          res.end();
          return;
        }
        if (!verifyJwt(req.headers.authorization)) {
          send(401, { message: "JWT Enable Banking invalide", code: "UNAUTHORIZED" });
          return;
        }
        if (req.method === "GET" && url.pathname === "/application") {
          send(200, { countries: ["FR"] });
          return;
        }
        if (req.method === "GET" && url.pathname === "/aspsps") {
          send(200, {
            aspsps: [
              {
                name: "Banque Simulee",
                country: "FR",
                bic: "SIMUFRPP",
                psu_types: ["personal"],
                maximum_consent_validity: 15552000,
              },
            ],
          });
          return;
        }
        if (req.method === "POST" && url.pathname === "/auth") {
          const body = await readJsonBody(req);
          state.authRedirectUrl =
            typeof body.redirect_url === "string" ? body.redirect_url : null;
          const address = server.address() as AddressInfo | null;
          const port = address?.port || 0;
          const authState = typeof body.state === "string" ? body.state : "";
          send(200, {
            url: `http://127.0.0.1:${port}/bank/authorize?state=${encodeURIComponent(authState)}`,
            authorization_id: "authorization-simulee-1",
          });
          return;
        }
        if (req.method === "POST" && url.pathname === "/sessions") {
          const body = await readJsonBody(req);
          if (body.code !== "code-bancaire-simule-1") {
            send(400, { message: "Code d'autorisation refusé" });
            return;
          }
          send(200, sessionPayload);
          return;
        }
        if (req.method === "GET" && url.pathname === "/sessions/session-1") {
          state.sessionGets += 1;
          send(200, sessionPayload);
          return;
        }
        if (req.method === "DELETE" && url.pathname === "/sessions/session-1") {
          send(200, {});
          return;
        }
        if (
          req.method === "GET" &&
          url.pathname === "/accounts/acc-checking-1/details"
        ) {
          send(200, {
            name: "Compte courant joint",
            product: "Compte de dépôt",
            currency: "EUR",
            identification_hash: "hash-checking-1",
            cash_account_type: "CACC",
            account_id: { iban: "FR7630006000011234567890189" },
          });
          return;
        }
        if (
          req.method === "GET" &&
          url.pathname === "/accounts/acc-checking-1/balances"
        ) {
          send(200, {
            balances: [
              {
                balance_type: "CLBD",
                balance_amount: { amount: "5432.10", currency: "EUR" },
              },
            ],
          });
          return;
        }
        if (
          req.method === "GET" &&
          url.pathname === "/accounts/acc-checking-1/transactions"
        ) {
          state.txGets += 1;
          send(200, { transactions: state.transactions, continuation_key: null });
          return;
        }
        send(404, {
          message: `Route factice inconnue: ${req.method} ${url.pathname}`,
        });
      } catch (error) {
        send(500, {
          message: error instanceof Error ? error.message : "Erreur",
        });
      }
    },
  );

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return { server, state, baseUrl: `http://127.0.0.1:${address.port}` };
}

const ebTransaction = ({
  reference,
  date,
  amount,
  indicator,
  remittance,
  party,
}: {
  reference: string;
  date: string;
  amount: string;
  indicator: "DBIT" | "CRDT";
  remittance: string;
  party: string;
}): Record<string, unknown> => ({
  status: reference === "bank-pending-1" ? "PDNG" : "BOOK",
  entry_reference: reference,
  booking_date: date,
  transaction_amount: { amount, currency: "EUR" },
  credit_debit_indicator: indicator,
  remittance_information: [remittance],
  ...(indicator === "DBIT"
    ? { creditor: { name: party } }
    : { debtor: { name: party } }),
});

// ─── Serveur MAGE jetable ───────────────────────────────────────────────────

async function waitForHealth(
  baseUrl: string,
  proc: ChildProcess,
  timeoutMs = 30000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(
        `Le serveur MAGE s'est arrêté (code ${proc.exitCode}, signal ${proc.signalCode})`,
      );
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // pas encore prêt
    }
    await sleep(150);
  }
  throw new Error("Le serveur MAGE n'a pas démarré dans le délai imparti");
}

// ─── Client MCP officiel ────────────────────────────────────────────────────

async function openMcpClient(
  baseUrl: string,
  token: string,
  label: string,
): Promise<{
  client: Client;
  serverInfo: { name?: string; version?: string } | undefined;
  capabilities: Record<string, unknown> | undefined;
}> {
  const client = new Client(
    { name: `mage-e2e-${label}`, version: "1.0.0" },
    { capabilities: {} },
  );
  const transport = new StreamableHTTPClientTransport(
    new URL(`${baseUrl}/api/mcp`),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } },
  );
  await client.connect(transport);
  return {
    client,
    serverInfo: client.getServerVersion() as
      | { name?: string; version?: string }
      | undefined,
    capabilities: client.getServerCapabilities() as
      | Record<string, unknown>
      | undefined,
  };
}

async function listToolNames(client: Client): Promise<string[]> {
  const { tools } = await client.listTools();
  return tools.map((tool) => tool.name);
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<any> {
  const result = (await client.callTool({ name, arguments: args })) as any;
  const text = result?.content?.find(
    (entry: { type?: string }) => entry.type === "text",
  )?.text;
  if (result?.isError) throw new Error(`Outil ${name} en erreur : ${text}`);
  if (text === undefined) return result;
  return JSON.parse(text);
}

async function expectRpcError(
  action: () => Promise<unknown>,
  expectedCode: number,
  label: string,
): Promise<void> {
  let caught: unknown = null;
  try {
    await action();
  } catch (error) {
    caught = error;
  }
  if (!caught) {
    throw new Error(`${label} : erreur JSON-RPC ${expectedCode} attendue`);
  }
  const code = (caught as { code?: number }).code;
  if (code !== expectedCode) {
    throw new Error(
      `${label} : code JSON-RPC ${String(code)} au lieu de ${expectedCode} (${(caught as Error).message})`,
    );
  }
}

// ─── Flux OAuth2 PKCE réel ──────────────────────────────────────────────────

async function obtainOAuthToken(
  baseUrl: string,
  cookie: string,
  { clientName, scopes }: { clientName: string; scopes: string[] },
): Promise<{
  token: string;
  tokenType: string | undefined;
  expiresIn: number | undefined;
  scopes: string[];
  consentScopes: string[];
}> {
  const redirectUri = "http://127.0.0.1:9999/callback";
  const registration = await fetch(`${baseUrl}/api/oauth2/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [redirectUri],
      scope: scopes.join(" "),
    }),
  });
  if (registration.status !== 201) {
    throw new Error(
      `Enregistrement OAuth refusé: HTTP ${registration.status} ${await registration.text()}`,
    );
  }
  const oauthClient = (await registration.json()) as { client_id: string };
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const state = crypto.randomBytes(16).toString("base64url");
  const params = {
    client_id: oauthClient.client_id,
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: scopes.join(" "),
    state,
  };
  const authorizeUrl = new URL(`${baseUrl}/api/oauth2/authorize`);
  for (const [key, value] of Object.entries(params)) {
    authorizeUrl.searchParams.set(key, value);
  }
  const consent = await fetch(authorizeUrl, {
    headers: { Cookie: cookie, Accept: "application/json" },
  });
  const consentBody = (await consent.json()) as {
    consentRequired?: boolean;
    scopes?: string[];
  };
  if (consent.status !== 200 || !consentBody.consentRequired) {
    throw new Error(
      `Consentement OAuth attendu: HTTP ${consent.status} ${JSON.stringify(consentBody)}`,
    );
  }
  const approve = await fetch(`${baseUrl}/api/oauth2/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ ...params, decision: "approve" }),
    redirect: "manual",
  });
  if (approve.status !== 302) {
    throw new Error(
      `Approbation OAuth refusée: HTTP ${approve.status} ${await approve.text()}`,
    );
  }
  const location = approve.headers.get("location") || "";
  const redirected = new URL(location);
  if (redirected.origin + redirected.pathname !== redirectUri) {
    throw new Error(`Redirection OAuth inattendue: ${location}`);
  }
  if (redirected.searchParams.get("state") !== state) {
    throw new Error("State OAuth altéré");
  }
  const code = redirected.searchParams.get("code");
  if (!code) throw new Error("Code d'autorisation absent");
  const tokenResponse = await fetch(`${baseUrl}/api/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: oauthClient.client_id,
      code_verifier: verifier,
    }).toString(),
  });
  const tokenBody = (await tokenResponse.json()) as {
    access_token?: string;
    token_type?: string;
    expires_in?: number;
    scope?: string;
  };
  if (tokenResponse.status !== 200 || !tokenBody.access_token) {
    throw new Error(
      `Échange du code OAuth refusé: HTTP ${tokenResponse.status} ${JSON.stringify(tokenBody)}`,
    );
  }
  return {
    token: tokenBody.access_token,
    tokenType: tokenBody.token_type,
    expiresIn: tokenBody.expires_in,
    scopes: String(tokenBody.scope || "")
      .split(/\s+/)
      .filter(Boolean),
    consentScopes: consentBody.scopes || [],
  };
}

describe("MCP de bout en bout avec le SDK client officiel et une banque simulée", () => {
  it(
    "enchaîne OAuth lecture seule, OAuth écriture, synchronisation bancaire, Tricount et règlement",
    async () => {
      const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: { type: "spki", format: "pem" },
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
      });
      const bank = await startFakeBank(publicKey);
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-mcp-e2e-"));
      const dbPath = path.join(tmpDir, "mage-test.db");
      const logPath = path.join(tmpDir, "server.log");
      const port = await getFreePort();
      const baseUrl = `http://127.0.0.1:${port}`;
      const clients: Client[] = [];
      let mageProc: ChildProcess | null = null;

      const openClient = async (token: string, label: string) => {
        const session = await openMcpClient(baseUrl, token, label);
        clients.push(session.client);
        return session;
      };

      try {
        const env: NodeJS.ProcessEnv = { ...process.env };
        for (const key of Object.keys(env)) {
          if (
            /^(ENABLE_BANKING|ENABLEBANKING|BASIC_AUTH|REQUIRE_AUTH|AUTH_SETUP|DATABASE_PATH|APP_URL|HOST|PORT|NODE_ENV|SERVE_STATIC|CORS_ORIGINS|TRUST_PROXY)/.test(
              key,
            )
          ) {
            delete env[key];
          }
        }
        Object.assign(env, {
          NODE_ENV: "test",
          HOST: "127.0.0.1",
          PORT: String(port),
          APP_URL: baseUrl,
          DATABASE_PATH: dbPath,
          AUTH_SETUP_TOKEN: SETUP_TOKEN,
          ENABLE_BANKING_APP_ID: "mage-e2e-app",
          ENABLE_BANKING_PRIVATE_KEY: privateKey,
          ENABLE_BANKING_REDIRECT_URI: `${baseUrl}/api/mage/connections/enable-banking/callback`,
          ENABLE_BANKING_BASE_URL: bank.baseUrl,
        });
        const logFd = fs.openSync(logPath, "a");
        mageProc = spawn(process.execPath, [path.join(REPO_ROOT, "server.js")], {
          cwd: tmpDir,
          env,
          stdio: ["ignore", logFd, logFd],
        });
        fs.closeSync(logFd);
        try {
          await waitForHealth(baseUrl, mageProc);
        } catch (error) {
          const logTail = fs.existsSync(logPath)
            ? fs
                .readFileSync(logPath, "utf8")
                .trim()
                .split("\n")
                .slice(-20)
                .join("\n")
            : "";
          throw new Error(
            `${(error as Error).message}\n${logTail}`,
          );
        }
        check(
          fs.existsSync(dbPath),
          "base SQLite de test créée dans le dossier temporaire",
        );

        // ── Initialisation des profils de test ─────────────────────────────
        const setupHeaders = {
          "Content-Type": "application/json",
          "X-Setup-Token": SETUP_TOKEN,
        };
        const adminRes = await fetch(`${baseUrl}/api/mage/setup/admin`, {
          method: "POST",
          headers: setupHeaders,
          body: JSON.stringify({
            username: ADMIN.username,
            displayName: "Romain",
            password: ADMIN.password,
          }),
        });
        check(adminRes.status === 201, "profil administrateur de test créé");
        const adminCookie = extractCookie(adminRes);
        check(adminCookie.length > 0, "session administrateur obtenue");
        const memberRes = await fetch(`${baseUrl}/api/mage/auth/setup`, {
          method: "POST",
          headers: setupHeaders,
          body: JSON.stringify({
            username: MEMBER.username,
            displayName: "Camille",
            password: MEMBER.password,
          }),
        });
        check(memberRes.status === 201, "second profil de test créé");
        const memberCookie = extractCookie(memberRes);

        // ── 1. OAuth lecture seule et handshake MCP ────────────────────────
        const readScopes = [
          "read:profile",
          "read:accounts",
          "read:transactions",
          "read:budget",
          "read:savings",
          "read:connections",
        ];
        const readAuth = await obtainOAuthToken(baseUrl, adminCookie, {
          clientName: "Client MCP E2E lecture",
          scopes: readScopes,
        });
        check(readAuth.tokenType === "Bearer", "jeton OAuth de type Bearer");
        check(
          readAuth.token.startsWith("mage_oa_"),
          "jeton OAuth émis (préfixe mage_oa_)",
        );
        check(readAuth.expiresIn === 3600, "validité du jeton OAuth = 3600 s");
        check(
          JSON.stringify([...readAuth.scopes].sort()) ===
            JSON.stringify([...readScopes].sort()),
          "portées du jeton lecture seule conformes",
        );
        check(
          JSON.stringify([...readAuth.consentScopes].sort()) ===
            JSON.stringify([...readScopes].sort()),
          "consentement OAuth limité aux portées demandées",
        );

        const readMcp = await openClient(readAuth.token, "lecture");
        check(
          readMcp.serverInfo?.name === "mage" &&
            readMcp.serverInfo?.version === "1.0.0",
          "handshake MCP : serveur mage 1.0.0",
        );
        check(
          Boolean(readMcp.capabilities?.tools),
          "handshake MCP : capacité tools annoncée",
        );
        const readTools = await listToolNames(readMcp.client);
        for (const name of [
          "get_profile",
          "list_accounts",
          "list_transactions",
          "get_budget_month",
          "get_savings_strategy",
          "get_sync_status",
        ]) {
          check(readTools.includes(name), `tools/list lecture : ${name} présent`);
        }
        for (const name of [
          "add_budget_expense",
          "add_budget_income",
          "settle_budget_month",
          "create_budget_household",
          "create_savings_pocket",
          "trigger_bank_sync",
          "create_account",
        ]) {
          check(readTools.includes(name) === false, `tools/list lecture : ${name} absent`);
        }

        const profile = await callTool(readMcp.client, "get_profile");
        check(profile.username === ADMIN.username, "tools/call get_profile");
        const netWorth = await callTool(readMcp.client, "get_net_worth");
        check(
          netWorth.baseCurrency === "EUR" &&
            typeof netWorth.totals?.netWorth === "number",
          "tools/call get_net_worth",
        );
        const accountsBefore = await callTool(readMcp.client, "list_accounts");
        check(
          Array.isArray(accountsBefore) && accountsBefore.length === 0,
          "tools/call list_accounts : aucun compte avant synchro",
        );
        const soloMonth = await callTool(readMcp.client, "get_budget_month", {
          month: MONTH,
        });
        check(
          soloMonth.household?.enabled === false &&
            soloMonth.household?.mode === "solo",
          "get_budget_month : profil solo avant foyer",
        );
        const syncStatusBefore = await callTool(
          readMcp.client,
          "get_sync_status",
        );
        check(
          syncStatusBefore.connections?.length === 0,
          "get_sync_status : aucune connexion avant synchro",
        );
        check(
          syncStatusBefore.enableBanking?.configured === true,
          "get_sync_status : Enable Banking configuré",
        );
        await expectRpcError(
          () =>
            callTool(readMcp.client, "add_budget_expense", {
              label: "Interdit",
              amount: 10,
              month: MONTH,
            }),
          -32001,
          "lecture seule : add_budget_expense refusé",
        );
        await expectRpcError(
          () => callTool(readMcp.client, "trigger_bank_sync", {}),
          -32001,
          "lecture seule : trigger_bank_sync refusé",
        );
        await expectRpcError(
          () =>
            callTool(readMcp.client, "create_savings_pocket", {
              name: "Interdit",
              allocationValue: 10,
            }),
          -32001,
          "lecture seule : create_savings_pocket refusé",
        );

        // ── 2. OAuth écriture ──────────────────────────────────────────────
        const writeScopes = [
          ...readScopes,
          "write:budget",
          "write:savings",
          "sync:trigger",
        ];
        const writeAuth = await obtainOAuthToken(baseUrl, adminCookie, {
          clientName: "Client MCP E2E écriture",
          scopes: writeScopes,
        });
        check(
          writeAuth.token.startsWith("mage_oa_"),
          "jeton OAuth écriture émis",
        );
        check(
          JSON.stringify([...writeAuth.scopes].sort()) ===
            JSON.stringify([...writeScopes].sort()),
          "portées du jeton écriture conformes",
        );
        const writeMcp = await openClient(writeAuth.token, "ecriture");
        check(
          writeMcp.serverInfo?.name === "mage",
          "handshake MCP du client écriture",
        );
        const writeTools = await listToolNames(writeMcp.client);
        for (const name of [
          "add_budget_expense",
          "add_budget_income",
          "settle_budget_month",
          "create_budget_household",
          "create_savings_pocket",
          "trigger_bank_sync",
          "get_sync_status",
          "list_transactions",
        ]) {
          check(writeTools.includes(name), `tools/list écriture : ${name} présent`);
        }
        check(
          writeTools.includes("create_account") === false,
          "tools/list écriture : create_account absent",
        );
        check(
          writeTools.includes("update_user_settings") === false,
          "tools/list écriture : update_user_settings absent",
        );
        check(
          readTools.every((name) => writeTools.includes(name)),
          "tools/list écriture : outils de lecture seule toujours visibles",
        );
        await expectRpcError(
          () =>
            callTool(writeMcp.client, "create_account", {
              name: "Interdit",
              type: "CHECKING",
            }),
          -32001,
          "écriture limitée : create_account refusé",
        );

        // ── 3. Foyer explicite et stratégie d'épargne ──────────────────────
        const householdCreated = await callTool(
          writeMcp.client,
          "create_budget_household",
          {
            mode: "couple",
            invite: [MEMBER.username],
            name: "Foyer E2E MCP",
          },
        );
        check(
          householdCreated.household?.mode === "couple" &&
            householdCreated.household?.members?.length === 1,
          "create_budget_household : foyer couple créé",
        );
        const invitation = householdCreated.household.invitations?.find(
          (entry: { username?: string }) => entry.username === MEMBER.username,
        );
        check(Boolean(invitation?.id), "invitation du foyer créée");

        const patRes = await fetch(`${baseUrl}/api/tokens`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: memberCookie },
          body: JSON.stringify({
            name: "Camille E2E",
            scopes: ["read:budget", "write:budget"],
          }),
        });
        check(patRes.status === 201, "jeton d'API de test créé pour Camille");
        const patBody = (await patRes.json()) as { token: string };
        const memberMcp = await openClient(patBody.token, "camille");
        const accepted = await callTool(
          memberMcp.client,
          "respond_budget_household_invitation",
          { invitationId: invitation.id, accept: true },
        );
        check(
          accepted.household?.members?.length === 2,
          "respond_budget_household_invitation : 2 membres",
        );

        const householdState = await callTool(
          writeMcp.client,
          "get_budget_household",
        );
        check(
          householdState.household?.members?.length === 2 &&
            householdState.household.members[0].username === ADMIN.username &&
            householdState.household.members[1].username === MEMBER.username,
          "get_budget_household : Romain et Camille membres",
        );

        await callTool(writeMcp.client, "set_savings_strategy", {
          strategy: {
            incomes: [
              { label: "Salaire Romain", amount: 3000, frequency: "monthly" },
              { label: "Salaire Camille", amount: 1500, frequency: "monthly" },
            ],
            pockets: [],
            horizonYears: 10,
          },
        });
        const courses = await callTool(
          writeMcp.client,
          "create_savings_pocket",
          {
            name: "Courses",
            category: "fixed_expense",
            allocationType: "fixed",
            allocationValue: 400,
          },
        );
        check(
          courses.pocket?.pocketType === "expense",
          "create_savings_pocket : poche de dépenses Courses",
        );
        const holidays = await callTool(
          writeMcp.client,
          "create_savings_pocket",
          {
            name: "Vacances",
            category: "savings_goal",
            allocationType: "percent",
            allocationValue: 10,
            currentAmount: 0,
            targetAmount: 1500,
            expectedReturnRate: 2,
          },
        );
        check(
          holidays.pocket?.pocketType === "placement",
          "create_savings_pocket : poche de placement Vacances",
        );

        // ── 4. Connexion Enable Banking simulée ────────────────────────────
        const institutionsRes = await fetch(
          `${baseUrl}/api/mage/connections/institutions?country=FR&query=Banque`,
          { headers: { Cookie: adminCookie } },
        );
        check(
          institutionsRes.status === 200,
          "catalogue des établissements interrogé",
        );
        const institutions = ((await institutionsRes.json()) as any)
          .institutions as Array<{ id: string; name: string }>;
        check(
          institutions.length === 1 && institutions[0].name === "Banque Simulee",
          "établissement simulé découvert",
        );
        const startRes = await fetch(
          `${baseUrl}/api/mage/connections/enable-banking/start`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: adminCookie,
            },
            body: JSON.stringify({
              user_id: ADMIN.username,
              institution_id: institutions[0].id,
              label: "Banque Simulee",
            }),
          },
        );
        check(startRes.status === 201, "démarrage OAuth Enable Banking accepté");
        const started = (await startRes.json()) as {
          url: string;
          state: string;
        };
        check(
          typeof started.url === "string" &&
            started.url.startsWith(bank.baseUrl),
          "URL d'autorisation fournie par la banque simulée",
        );
        check(
          bank.state.jwtVerified > 0,
          "JWT RS256 du connecteur Enable Banking vérifié",
        );
        const bankAuthorize = await fetch(started.url, { redirect: "manual" });
        check(
          bankAuthorize.status === 302,
          "page d'autorisation bancaire simulée : redirection",
        );
        const callbackLocation = bankAuthorize.headers.get("location") || "";
        check(
          callbackLocation.startsWith(
            `${baseUrl}/api/mage/connections/enable-banking/callback`,
          ),
          "redirection vers le callback MAGE",
        );
        const callbackRes = await fetch(
          `${callbackLocation}${callbackLocation.includes("?") ? "&" : "?"}format=json`,
          { headers: { Accept: "application/json" } },
        );
        const callbackBody = (await callbackRes.json()) as any;
        check(
          callbackRes.status === 200 && callbackBody.sync?.status === "OK",
          "callback MAGE accepté et synchro initiale OK",
        );
        check(
          callbackBody.sync?.accountsSynced === 1 &&
            callbackBody.sync?.transactionsImported === 0,
          "finalisation de connexion : 1 compte, aucun mouvement initial",
        );
        const connectionId = callbackBody.connection?.id as string | undefined;
        check(Boolean(connectionId), "connexion bancaire créée");

        // ── 5. Synchronisation bancaire simulée via MCP ────────────────────
        bank.state.transactions = [
          ebTransaction({
            reference: "bank-salaire-romain-2026-03",
            date: "2026-03-01",
            amount: "3000.00",
            indicator: "CRDT",
            remittance: "VIR SALAIRE ROMAIN",
            party: "Employeur Test",
          }),
          ebTransaction({
            reference: "bank-salaire-camille-2026-03",
            date: "2026-03-01",
            amount: "1500.00",
            indicator: "CRDT",
            remittance: "VIR SALAIRE CAMILLE",
            party: "Employeur Test",
          }),
          ebTransaction({
            reference: "bank-courses-2026-03-05",
            date: "2026-03-05",
            amount: "120.00",
            indicator: "DBIT",
            remittance: "CARTE SUPERMARCHE",
            party: "Supermarche Test",
          }),
          ebTransaction({
            reference: "bank-restaurant-2026-03-08",
            date: "2026-03-08",
            amount: "60.00",
            indicator: "DBIT",
            remittance: "RESTAURANT LE BISTROT",
            party: "Restaurant Test",
          }),
          ebTransaction({
            reference: "bank-pending-1",
            date: "2026-03-20",
            amount: "25.00",
            indicator: "DBIT",
            remittance: "ACHAT EN ATTENTE",
            party: "Boutique Test",
          }),
        ];
        const sync = await callTool(writeMcp.client, "trigger_bank_sync", {});
        check(
          Array.isArray(sync.results) && sync.results.length === 1,
          "trigger_bank_sync : une connexion synchronisée",
        );
        const syncResult = sync.results[0];
        check(
          syncResult.connectionId === connectionId &&
            syncResult.status === "OK" &&
            syncResult.accountsSynced === 1 &&
            syncResult.transactionsImported === 4 &&
            Array.isArray(syncResult.errors) &&
            syncResult.errors.length === 0,
          "trigger_bank_sync : 1 compte et 4 transactions importées sans erreur",
        );
        check(
          Boolean(
            sync.sidecars?.bourso &&
              sync.sidecars?.bnp &&
              sync.sidecars?.fortuneo,
          ),
          "trigger_bank_sync : statut des sidecars présent",
        );
        check(
          bank.state.sessionGets >= 1 && bank.state.txGets >= 2,
          "trigger_bank_sync : session et mouvements relus auprès de la banque",
        );

        const syncStatus = await callTool(
          writeMcp.client,
          "get_sync_status",
        );
        const lastRun = syncStatus.recentRuns?.[0] || {};
        check(
          syncStatus.connections?.length === 1 &&
            syncStatus.connections[0].id === connectionId &&
            syncStatus.connections[0].status === "active" &&
            syncStatus.connections[0].accountCount === 1,
          "get_sync_status : connexion active avec 1 compte",
        );
        check(
          lastRun.status === "success" &&
            lastRun.transactionsImported === 4 &&
            lastRun.accountsSynced === 1 &&
            lastRun.connectionId === connectionId &&
            typeof lastRun.startedAt === "string" &&
            lastRun.transactions_imported === undefined &&
            lastRun.accounts_synced === undefined,
          "get_sync_status : dernier run réussi en camelCase (1 compte, 4 transactions)",
        );
        check(
          !/"(password|privateKey|sessionId|apiKey|customerId|login)":/i.test(
            JSON.stringify(syncStatus),
          ),
          "get_sync_status : aucun secret exposé",
        );

        const accounts = (await callTool(
          writeMcp.client,
          "list_accounts",
        )) as any[];
        const checking = accounts.find(
          (entry) => entry.name === "Compte courant joint",
        );
        check(
          Boolean(checking) &&
            checking.provider === "enable-banking" &&
            checking.isManual === false &&
            checking.balance === 5432.1,
          "list_accounts : compte bancaire synchronisé à 5432,10 €",
        );
        const accountId = checking.id as string;

        const transactions = (await callTool(
          writeMcp.client,
          "list_transactions",
          { accountId, from: "2026-03-01", limit: 100 },
        )) as any[];
        check(
          Array.isArray(transactions) && transactions.length === 4,
          "list_transactions : 4 mouvements comptabilisés (attente ignorée)",
        );
        const byLabel = Object.fromEntries(
          transactions.map((tx) => [tx.label, tx]),
        );
        check(
          byLabel["ACHAT EN ATTENTE"] === undefined,
          "list_transactions : mouvement en attente absent",
        );
        for (const [label, expectedAmount] of [
          ["VIR SALAIRE ROMAIN", 3000],
          ["VIR SALAIRE CAMILLE", 1500],
          ["CARTE SUPERMARCHE", -120],
          ["RESTAURANT LE BISTROT", -60],
        ] as const) {
          const tx = byLabel[label];
          check(
            Boolean(tx) &&
              tx.amount === expectedAmount &&
              tx.pending === false &&
              tx.isTransfer === false,
            `list_transactions : ${label} = ${expectedAmount} €`,
          );
        }

        // ── 6. Ajout des opérations sur le Tricount via MCP ────────────────
        const expenseRules: Record<
          string,
          { payerPersonId: string; pocketId?: string; pocketName?: string }
        > = {
          "CARTE SUPERMARCHE": {
            payerPersonId: "person1",
            pocketId: courses.pocket.id,
            pocketName: "Courses",
          },
          "RESTAURANT LE BISTROT": { payerPersonId: "person2" },
        };
        const incomeRules: Record<string, string> = {
          "VIR SALAIRE ROMAIN": "person1",
          "VIR SALAIRE CAMILLE": "person2",
        };
        const expenseImportArgs: Record<string, unknown>[] = [];
        const importedExpenses: Array<{ expenseId: string; label: string }> = [];
        for (const tx of transactions.filter(
          (entry) => !entry.pending && !entry.isTransfer && entry.amount < 0,
        )) {
          const rule = expenseRules[tx.label];
          if (!rule) throw new Error(`Dépense sans règle : ${tx.label}`);
          const args = {
            label: tx.label,
            amount: Math.abs(tx.amount),
            date: tx.date,
            month: MONTH,
            payerPersonId: rule.payerPersonId,
            ...(rule.pocketId ? { pocketId: rule.pocketId } : {}),
            splitMethod: "50_50",
            source: "bank_import",
            bankRowId: tx.id,
          };
          expenseImportArgs.push(args);
          const result = await callTool(
            writeMcp.client,
            "add_budget_expense",
            args,
          );
          check(
            result.created === true &&
              result.expense?.label === tx.label &&
              result.expense?.amount === Math.abs(tx.amount) &&
              (!rule.pocketName ||
                result.expense?.pocketName === rule.pocketName),
            `add_budget_expense : ${tx.label} créée`,
          );
          importedExpenses.push({
            expenseId: result.expense.id,
            label: tx.label,
          });
        }
        check(importedExpenses.length === 2, "2 dépenses classées sur le Tricount");

        const incomeImportArgs: Record<string, unknown>[] = [];
        const importedIncomes: Array<{ incomeId: string; label: string }> = [];
        for (const tx of transactions.filter(
          (entry) => !entry.pending && !entry.isTransfer && entry.amount > 0,
        )) {
          const beneficiary = incomeRules[tx.label];
          if (!beneficiary) throw new Error(`Revenu sans bénéficiaire : ${tx.label}`);
          const args = {
            label: tx.label,
            amount: tx.amount,
            date: tx.date,
            month: MONTH,
            beneficiaryPersonId: beneficiary,
            source: "bank_import",
            bankRowId: tx.id,
          };
          incomeImportArgs.push(args);
          const result = await callTool(
            writeMcp.client,
            "add_budget_income",
            args,
          );
          check(
            result.created === true &&
              result.income?.label === tx.label &&
              result.income?.beneficiaryPersonId === beneficiary,
            `add_budget_income : ${tx.label} affecté à ${beneficiary}`,
          );
          importedIncomes.push({ incomeId: result.income.id, label: tx.label });
        }
        check(importedIncomes.length === 2, "2 revenus enregistrés sur le Tricount");

        const replayExpense = await callTool(
          writeMcp.client,
          "add_budget_expense",
          expenseImportArgs[0],
        );
        check(
          replayExpense.created === false &&
            replayExpense.expense?.id === importedExpenses[0].expenseId,
          "rejeu add_budget_expense : idempotent",
        );
        const replayIncome = await callTool(
          writeMcp.client,
          "add_budget_income",
          incomeImportArgs[0],
        );
        check(
          replayIncome.created === false &&
            replayIncome.income?.id === importedIncomes[0].incomeId,
          "rejeu add_budget_income : idempotent",
        );

        const expenseList = (await callTool(
          writeMcp.client,
          "list_budget_expenses",
          { month: MONTH },
        )) as any[];
        const incomeList = (await callTool(
          writeMcp.client,
          "list_budget_incomes",
          { month: MONTH },
        )) as any[];
        check(
          expenseList.length === 2 && incomeList.length === 2,
          "listes du mois : 2 dépenses et 2 revenus",
        );

        // ── 7. Contrôle du budget avant règlement ──────────────────────────
        const summaryBefore = await callTool(
          writeMcp.client,
          "get_budget_summary",
          { month: MONTH },
        );
        check(
          summaryBefore.expenses?.count === 2 &&
            summaryBefore.expenses?.total === 180 &&
            summaryBefore.incomes?.count === 2 &&
            summaryBefore.incomes?.total === 4500 &&
            summaryBefore.settlements?.count === 0 &&
            summaryBefore.balance === 4320,
          "get_budget_summary : 180 € de dépenses, 4500 € de revenus, solde 4320 €",
        );

        const monthBefore = await callTool(
          writeMcp.client,
          "get_budget_month",
          { month: MONTH },
        );
        check(
          monthBefore.household?.enabled === true &&
            monthBefore.household?.mode === "couple" &&
            monthBefore.household?.members?.length === 2 &&
            monthBefore.household.members[0].id === "person1" &&
            monthBefore.household.members[0].username === ADMIN.username &&
            monthBefore.household.members[1].id === "person2" &&
            monthBefore.household.members[1].username === MEMBER.username,
          "get_budget_month : foyer couple Romain (person1) et Camille (person2)",
        );
        check(
          monthBefore.totals?.expensesTotal === 180 &&
            monthBefore.totals?.incomesTotal === 4500 &&
            monthBefore.realSavingsAmount === 4320 &&
            monthBefore.realSavingsRate === 96 &&
            monthBefore.unplacedSavings === 4320 &&
            monthBefore.totals?.balance === 4320,
          "get_budget_month : épargne réelle 4320 € / 96 %, non placée 4320 €",
        );
        check(
          monthBefore.balance?.debtor === "person2" &&
            monthBefore.balance?.creditor === "person1" &&
            monthBefore.balance?.transferAmount === 30 &&
            monthBefore.balance?.settlements?.length === 1 &&
            monthBefore.balance.settlements[0].from === "person2" &&
            monthBefore.balance.settlements[0].to === "person1" &&
            monthBefore.balance.settlements[0].amount === 30,
          "get_budget_month : virement Camille → Romain de 30 €",
        );
        const coursesComparison = monthBefore.pocketComparisons?.find(
          (entry: any) => entry.pocketId === courses.pocket.id,
        );
        const holidaysComparison = monthBefore.placementComparisons?.find(
          (entry: any) => entry.pocketId === holidays.pocket.id,
        );
        const unallocatedComparison = monthBefore.expenseComparisons?.find(
          (entry: any) => entry.pocketId === "unallocated",
        );
        check(
          coursesComparison?.plannedAmount === 400 &&
            coursesComparison?.realSpent === 120 &&
            coursesComparison?.status === "under_budget",
          "get_budget_month : poche Courses 120 € / 400 €",
        );
        check(
          holidaysComparison?.plannedAmount === 450 &&
            holidaysComparison?.realSpent === 0 &&
            holidaysComparison?.remainingToPlace === 450,
          "get_budget_month : poche Vacances planifiée 450 €",
        );
        check(
          unallocatedComparison?.realSpent === 60,
          "get_budget_month : Restaurant non classé 60 €",
        );

        // ── 8. Règlement du mois via MCP ───────────────────────────────────
        const settlement = await callTool(
          writeMcp.client,
          "settle_budget_month",
          { month: MONTH },
        );
        check(
          settlement.settled === true &&
            settlement.settlements?.length === 1 &&
            settlement.settlements[0].from === "person2" &&
            settlement.settlements[0].to === "person1" &&
            settlement.settlements[0].amount === 30,
          "settle_budget_month : virement Camille → Romain de 30 €",
        );
        check(
          settlement.expenses?.length === 1 &&
            settlement.expense?.source === "settlement" &&
            settlement.expense?.splitMethod === "100_person1" &&
            settlement.expense?.payerPersonId === "person2" &&
            settlement.expense?.amount === 30 &&
            settlement.expense?.month === MONTH,
          "settle_budget_month : dépense de règlement 100 % Romain payée par Camille",
        );
        check(
          settlement.balanceBefore?.transferAmount === 30 &&
            settlement.balanceAfter?.transferAmount === 0,
          "settle_budget_month : équilibre 30 € → 0 €",
        );
        const settlementExpenseId = settlement.expense?.id as string | undefined;

        const monthAfter = await callTool(
          writeMcp.client,
          "get_budget_month",
          { month: MONTH },
        );
        check(
          monthAfter.balance?.transferAmount === 0 &&
            monthAfter.balance?.settlements?.length === 0 &&
            monthAfter.totals?.settlementsCount === 1 &&
            monthAfter.totals?.settlementsTotal === 30,
          "get_budget_month après règlement : équilibre à zéro, 1 règlement de 30 €",
        );
        check(
          monthAfter.totals?.expensesCount === 2 &&
            monthAfter.totals?.expensesTotal === 180 &&
            monthAfter.realSavingsAmount === 4320 &&
            monthAfter.unplacedSavings === 4320 &&
            monthAfter.totals?.balance === 4320 &&
            monthAfter.expenses?.length === 3,
          "get_budget_month après règlement : dépenses et épargne inchangées",
        );

        const summaryAfter = await callTool(
          writeMcp.client,
          "get_budget_summary",
          { month: MONTH },
        );
        check(
          summaryAfter.expenses?.count === 2 &&
            summaryAfter.expenses?.total === 180 &&
            summaryAfter.settlements?.count === 1 &&
            summaryAfter.settlements?.total === 30 &&
            summaryAfter.balance === 4320,
          "get_budget_summary après règlement : dépenses 180 €, règlements 30 €, solde 4320 €",
        );

        const secondSettlement = await callTool(
          writeMcp.client,
          "settle_budget_month",
          { month: MONTH },
        );
        const finalExpenses = (await callTool(
          writeMcp.client,
          "list_budget_expenses",
          { month: MONTH },
        )) as any[];
        check(
          secondSettlement.settled === false &&
            secondSettlement.settlements?.length === 0 &&
            finalExpenses.length === 3 &&
            finalExpenses.some(
              (entry) =>
                entry.id === settlementExpenseId &&
                entry.source === "settlement",
            ),
          "second settle_budget_month : aucun doublon de règlement",
        );

        // ── 9. Relecture finale avec le jeton lecture seule ────────────────
        const readFinal = await openClient(readAuth.token, "lecture-finale");
        const finalMonth = await callTool(
          readFinal.client,
          "get_budget_month",
          { month: MONTH },
        );
        const finalList = (await callTool(
          readFinal.client,
          "list_budget_expenses",
          { month: MONTH },
        )) as any[];
        check(
          finalMonth.balance?.transferAmount === 0 &&
            finalMonth.totals?.settlementsTotal === 30 &&
            finalList.length === 3,
          "lecture seule : mois réglé visible avec 3 lignes",
        );
        await expectRpcError(
          () =>
            callTool(readFinal.client, "settle_budget_month", {
              month: MONTH,
            }),
          -32001,
          "lecture seule après workflow : settle_budget_month refusé",
        );
      } finally {
        for (const client of clients) {
          try {
            await client.close();
          } catch {
            // Fermeture best-effort.
          }
        }
        if (mageProc && mageProc.exitCode === null && mageProc.signalCode === null) {
          mageProc.kill("SIGTERM");
          await Promise.race([
            new Promise<void>((resolve) => {
              mageProc?.once("exit", () => resolve());
            }),
            sleep(3000),
          ]);
          if (mageProc.exitCode === null && mageProc.signalCode === null) {
            mageProc.kill("SIGKILL");
          }
        }
        await closeServer(bank.server);
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    60000,
  );
});
