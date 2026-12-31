// Tests de non-régression SEC-06 : exemptions ciblées de l'authentification
// HTTP Basic (santé, OAuth2/MCP, OIDC, callback bancaire, ressources PWA
// publiques) et protection du reste de l'application.
import "./shims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isBasicAuthExempt } from "../server/lib/basicAuth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const BASIC_USER = "mage-basic";
const BASIC_PASSWORD = "Basic-Test-Password-123!";

const isExempt = (method: string, pathname: string) =>
  isBasicAuthExempt({ method, path: pathname });

describe("exemptions Basic Auth (SEC-06)", () => {
  it("exempte uniquement les routes publiques prévues", () => {
    expect(isExempt("GET", "/api/health")).toBe(true);
    expect(isExempt("GET", "/api/HEALTH")).toBe(true);
    expect(isExempt("HEAD", "/healthz")).toBe(true);
    expect(isExempt("POST", "/api/csp-report")).toBe(true);
    expect(isExempt("POST", "/api/mcp")).toBe(true);
    expect(isExempt("GET", "/.well-known/oauth-authorization-server")).toBe(
      true,
    );
    expect(isExempt("GET", "/.well-known/openid-configuration")).toBe(true);
    expect(isExempt("POST", "/api/oauth2/token")).toBe(true);
    expect(isExempt("GET", "/api/oidc/login")).toBe(true);
    expect(isExempt("GET", "/api/oidc/callback")).toBe(true);
    expect(isExempt("GET", "/api/oidc/link")).toBe(true);
    expect(isExempt("GET", "/api/mage/auth/oidc/login")).toBe(true);
    expect(
      isExempt("GET", "/api/mage/connections/enable-banking/callback"),
    ).toBe(true);
    expect(isExempt("OPTIONS", "/api/test")).toBe(true);

    // Manifeste, icônes et favicons PWA téléchargés sans identifiants par iOS.
    for (const pathname of [
      "/manifest.webmanifest",
      "/apple-touch-icon.png",
      "/apple-touch-icon-precomposed.png",
      "/favicon.ico",
      "/favicon.png",
      "/favicon.svg",
      "/icon-192.png",
      "/icon-512.png",
      "/icon-maskable-512.png",
    ]) {
      expect(isExempt("GET", pathname), pathname).toBe(true);
      expect(isExempt("HEAD", pathname), pathname).toBe(true);
      expect(isExempt("POST", pathname), pathname).toBe(false);
    }

    // Tout le reste reste protégé.
    expect(isExempt("GET", "/api/test")).toBe(false);
    expect(isExempt("GET", "/api/healthz")).toBe(false);
    expect(isExempt("GET", "/api/mcp/extra")).toBe(false);
    expect(isExempt("GET", "/api/oidcx")).toBe(false);
    expect(isExempt("POST", "/api/mage/connections/enable-banking/callback")).toBe(
      false,
    );
    expect(isExempt("GET", "/api/other")).toBe(false);
    expect(isExempt("GET", "/")).toBe(false);
    expect(isExempt("GET", "")).toBe(false);
    expect(isExempt("GET", "/apple-touch-icon.png/extra")).toBe(false);
    expect(isExempt("GET", "/assets/icon-192.png")).toBe(false);
    expect(isExempt("GET", "/manifest.webmanifest/extra")).toBe(false);
  });

  it("exempte toutes les icônes déclarées par le manifeste et les balises Apple", () => {
    const publicDir = path.join(REPO_ROOT, "public");
    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, "manifest.webmanifest"), "utf8"),
    ) as { icons: { src: string }[] };
    const html = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");
    const applePaths = (html.match(/<link\b[^>]*>/g) || [])
      .filter((tag) => /rel="apple-touch-icon(?:-precomposed)?"/.test(tag))
      .map((tag) => new URL(tag.match(/href="([^"]+)"/)?.[1] || "", "https://mage.test").pathname);

    const declared = [
      ...manifest.icons.map(
        (icon) => new URL(icon.src, "https://mage.test").pathname,
      ),
      ...applePaths,
    ];
    expect(declared.length).toBeGreaterThanOrEqual(3);
    for (const pathname of declared) {
      expect(isExempt("GET", pathname), pathname).toBe(true);
      expect(
        fs.existsSync(path.join(publicDir, pathname.replace(/^\//, ""))),
        pathname,
      ).toBe(true);
    }
  });
});

const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Port libre introuvable"));
        return;
      }
      const port = address.port;
      server.close(() => resolve(port));
    });
  });

describe("serveur derrière Basic Auth (SEC-06)", () => {
  let child: ChildProcess | null = null;
  let baseUrl = "";
  let tmpDir = "";
  let logPath = "";

  const assertNotBasicChallenge = (response: Response) => {
    const challenge = response.headers.get("www-authenticate") || "";
    expect(challenge.toLowerCase().startsWith("basic")).toBe(false);
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-basic-auth-"));
    logPath = path.join(tmpDir, "server.log");
    const dist = path.join(tmpDir, "dist");
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>MAGE</title>");
    for (const file of [
      "manifest.webmanifest",
      "apple-touch-icon.png",
      "apple-touch-icon-precomposed.png",
      "favicon.ico",
      "favicon.png",
      "favicon.svg",
      "icon-192.png",
      "icon-512.png",
      "icon-maskable-512.png",
    ]) {
      fs.writeFileSync(path.join(dist, file), file.endsWith(".png") ? "png" : "public");
    }
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const logFd = fs.openSync(logPath, "a");
    child = spawn(process.execPath, [path.join(REPO_ROOT, "server.js")], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        NODE_ENV: "test",
        DATABASE_PATH: path.join(tmpDir, "mage-basic.db"),
        SERVE_STATIC: "true",
        REQUIRE_AUTH: "true",
        BASIC_AUTH_USER: BASIC_USER,
        BASIC_AUTH_PASSWORD: BASIC_PASSWORD,
        BASIC_AUTH_MAX_FAILURES: "3",
        BASIC_AUTH_FAILURE_WINDOW_MS: "60000",
        AUTH_SETUP_TOKEN: "test-setup-token-0123456789abcdef",
      },
      stdio: ["ignore", logFd, logFd],
    });
    child.on("error", () => {});
    const start = Date.now();
    while (Date.now() - start < 30000) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) break;
      } catch {
        // Démarrage en cours.
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    try {
      const health = await fetch(`${baseUrl}/api/health`);
      expect(health.status).toBe(200);
      // Terminer la première initialisation pour tester les routes
      // applicatives derrière Basic Auth.
      const setup = await fetch(`${baseUrl}/api/mage/setup/admin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Setup-Token": "test-setup-token-0123456789abcdef",
          Authorization: `Basic ${Buffer.from(`${BASIC_USER}:${BASIC_PASSWORD}`).toString("base64")}`,
        },
        body: JSON.stringify({
          displayName: "Admin Basic",
          username: "admin",
          password: "Basic-Admin-Password-123!",
        }),
      });
      expect(setup.status).toBe(201);
    } catch (error) {
      const log = fs.existsSync(logPath)
        ? fs.readFileSync(logPath, "utf8").slice(-2000)
        : "";
      throw new Error(`${String(error)}\n${log}`);
    }
  }, 40000);

  afterAll(async () => {
    if (child && !child.killed) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child?.kill("SIGKILL");
          resolve();
        }, 3000);
        child!.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("laisse passer santé, métadonnées, OAuth2, OIDC et callback bancaire GET", async () => {
    for (const pathname of [
      "/api/health",
      "/healthz",
      "/api/oidc/status",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-protected-resource",
    ]) {
      const response = await fetch(`${baseUrl}${pathname}`);
      expect(response.status, pathname).toBe(200);
      assertNotBasicChallenge(response);
    }

    const csp = await fetch(`${baseUrl}/api/csp-report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ "csp-report": { "violated-directive": "script-src" } }),
    });
    expect(csp.status).toBe(204);
    assertNotBasicChallenge(csp);

    const register = await fetch(`${baseUrl}/api/oauth2/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(register.status).toBe(400);
    assertNotBasicChallenge(register);
    expect((await register.json()).error).toBe("invalid_client_metadata");

    const mcpGet = await fetch(`${baseUrl}/api/mcp`);
    expect(mcpGet.status).toBe(405);
    assertNotBasicChallenge(mcpGet);

    const mcpPost = await fetch(`${baseUrl}/api/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(mcpPost.status).toBe(401);
    assertNotBasicChallenge(mcpPost);

    const oidcLogin = await fetch(`${baseUrl}/api/oidc/login`, {
      redirect: "manual",
    });
    expect(oidcLogin.status).not.toBe(401);
    assertNotBasicChallenge(oidcLogin);

    const bankCallback = await fetch(
      `${baseUrl}/api/mage/connections/enable-banking/callback?state=test&code=test`,
      { redirect: "manual" },
    );
    expect(bankCallback.status).not.toBe(401);
    assertNotBasicChallenge(bankCallback);
  });

  it("sert le manifeste et les icônes PWA sans Basic Auth", async () => {
    for (const pathname of [
      "/manifest.webmanifest",
      "/apple-touch-icon.png",
      "/apple-touch-icon-precomposed.png",
      "/favicon.ico",
      "/favicon.png",
      "/favicon.svg",
      "/icon-192.png",
      "/icon-512.png",
      "/icon-maskable-512.png",
    ]) {
      const response = await fetch(`${baseUrl}${pathname}`);
      expect(response.status, pathname).toBe(200);
      assertNotBasicChallenge(response);
    }
    for (const [pathname, contentType] of [
      ["/manifest.webmanifest", "application/manifest+json"],
      ["/apple-touch-icon.png", "image/png"],
      ["/icon-192.png", "image/png"],
    ]) {
      const response = await fetch(`${baseUrl}${pathname}`);
      expect(response.headers.get("content-type") || "", pathname).toContain(
        contentType,
      );
    }
  });

  it("exige Basic Auth sur les routes applicatives et le callback bancaire POST", async () => {
    const apiTest = await fetch(`${baseUrl}/api/test`);
    expect(apiTest.status).toBe(401);
    expect(apiTest.headers.get("www-authenticate")).toMatch(/^Basic /i);

    const root = await fetch(`${baseUrl}/`);
    expect(root.status).toBe(401);
    expect(root.headers.get("www-authenticate")).toMatch(/^Basic /i);

    const bankCallbackPost = await fetch(
      `${baseUrl}/api/mage/connections/enable-banking/callback`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    expect(bankCallbackPost.status).toBe(401);
    expect(bankCallbackPost.headers.get("www-authenticate")).toMatch(/^Basic /i);

    const wrongBasic = await fetch(`${baseUrl}/api/test`, {
      headers: {
        Authorization: `Basic ${Buffer.from("mage-basic:wrong-password").toString("base64")}`,
      },
    });
    expect(wrongBasic.status).toBe(401);
    expect(wrongBasic.headers.get("www-authenticate")).toMatch(/^Basic /i);

    // Les bons identifiants Basic passent la couche Basic : une route hors
    // /api n'est plus refusée par le challenge Basic.
    const goodBasic = await fetch(`${baseUrl}/`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${BASIC_USER}:${BASIC_PASSWORD}`).toString("base64")}`,
      },
    });
    expect(goodBasic.status).not.toBe(401);
    assertNotBasicChallenge(goodBasic);
  });

  it("bride les échecs Basic par IP avec 429 et Retry-After", async () => {
    const wrong = `Basic ${Buffer.from(`${BASIC_USER}:wrong-password`).toString("base64")}`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const failed = await fetch(`${baseUrl}/api/test`, {
        headers: { Authorization: wrong },
      });
      expect(failed.status).toBe(401);
    }
    const blocked = await fetch(`${baseUrl}/api/test`, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${BASIC_USER}:${BASIC_PASSWORD}`).toString("base64")}`,
      },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(blocked.headers.get("www-authenticate")).toBeNull();
    // Les routes exemptées restent joignables malgré le blocage Basic.
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
  });
});
