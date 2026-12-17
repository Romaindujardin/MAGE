// Premier lancement : serveur neuf, assistant d'initialisation, admin unique,
// verrouillage des routes avant l'initialisation et garde du dernier admin.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SETUP_CODE = "first-launch-setup-code-0123456789";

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

describe("premier lancement MAGE", () => {
  let child: ChildProcess | null = null;
  let baseUrl = "";
  let tmpDir = "";
  let dbPath = "";
  let logPath = "";

  const post = (pathname: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${baseUrl}${pathname}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-first-launch-"));
    dbPath = path.join(tmpDir, "mage-first.db");
    logPath = path.join(tmpDir, "server.log");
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
        DATABASE_PATH: dbPath,
        AUTH_SETUP_TOKEN: SETUP_CODE,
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
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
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

  it("bloque toute l'API applicative tant qu'aucun compte n'existe", async () => {
    const status = await fetch(`${baseUrl}/api/mage/setup/status`);
    expect(status.status).toBe(200);
    const statusBody = (await status.json()) as Record<string, unknown>;
    expect(statusBody).toEqual({ needsSetup: true, setupCodeRequired: true });
    expect(JSON.stringify(statusBody)).not.toContain(SETUP_CODE);

    for (const [pathname, init] of [
      ["/api/mage/accounts?user_id=x", undefined],
      ["/api/mage/overview?user_id=x", undefined],
      ["/api/mage/auth/accounts", undefined],
      ["/api/mage/auth/status?username=x", undefined],
      ["/api/mage/auth/me", undefined],
      ["/api/mage/auth/setup", { method: "POST" }],
      ["/api/test", undefined],
    ] as Array<[string, RequestInit | undefined]>) {
      const response = await fetch(`${baseUrl}${pathname}`, init);
      expect(response.status, pathname).toBe(503);
      const body = await response.json();
      expect(body.code, pathname).toBe("SETUP_REQUIRED");
    }
  });

  it("exige un code valide et crée le premier compte administrateur", async () => {
    const payload = {
      displayName: "Camille Martin",
      username: "camille",
      password: "Sup3r-Solide-123!",
    };
    const missing = await post("/api/mage/setup/admin", payload);
    expect(missing.status).toBe(403);
    expect((await missing.json()).code).toBe("SETUP_CODE_REQUIRED");

    const wrong = await post("/api/mage/setup/admin", payload, {
      "X-Setup-Token": "mauvais-code",
    });
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).code).toBe("SETUP_CODE_INVALID");

    const invalidUsername = await post(
      "/api/mage/setup/admin",
      { ...payload, username: "!" },
      { "X-Setup-Token": SETUP_CODE },
    );
    expect(invalidUsername.status).toBe(400);

    const weakPassword = await post(
      "/api/mage/setup/admin",
      { ...payload, password: "court" },
      { "X-Setup-Token": SETUP_CODE },
    );
    expect(weakPassword.status).toBe(400);

    const created = await post("/api/mage/setup/admin", payload, {
      "X-Setup-Token": SETUP_CODE,
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({
      success: true,
      username: "camille",
      displayName: "Camille Martin",
      role: "admin",
    });
    const cookie = (created.headers.get("set-cookie") || "").split(";")[0];
    expect(cookie).toContain("mage_session=");

    const db = new Database(dbPath);
    try {
      const row = db
        .prepare(
          "SELECT display_name, role, status, created_by FROM user_credentials WHERE username = ?",
        )
        .get("camille") as {
        display_name: string;
        role: string;
        status: string;
        created_by: string;
      };
      expect(row).toEqual({
        display_name: "Camille Martin",
        role: "admin",
        status: "active",
        created_by: "setup",
      });
      const count = db
        .prepare("SELECT COUNT(*) AS count FROM user_credentials")
        .get() as { count: number };
      expect(count.count).toBe(1);
      const audit = db
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE username = ? AND action = 'setup.admin.created'",
        )
        .get("camille") as { count: number };
      expect(audit.count).toBe(1);
    } finally {
      db.close();
    }

    const me = await fetch(`${baseUrl}/api/mage/auth/me`, {
      headers: { Cookie: cookie },
    });
    expect(await me.json()).toEqual({ authenticated: true, username: "camille" });
  });

  it("ferme l'initialisation après le premier admin (410) et liste le compte", async () => {
    const status = await fetch(`${baseUrl}/api/mage/setup/status`);
    expect(await status.json()).toEqual({
      needsSetup: false,
      setupCodeRequired: false,
    });

    const again = await post(
      "/api/mage/setup/admin",
      {
        displayName: "Second Admin",
        username: "second",
        password: "Sup3r-Solide-123!",
      },
      { "X-Setup-Token": SETUP_CODE },
    );
    expect(again.status).toBe(410);
    expect((await again.json()).code).toBe("SETUP_COMPLETE");

    const accounts = await fetch(`${baseUrl}/api/mage/auth/accounts`);
    expect(accounts.status).toBe(200);
    expect(await accounts.json()).toEqual({
      accounts: [
        { username: "camille", displayName: "Camille Martin", role: "admin" },
      ],
    });
  });

  it("protège les autres comptes et refuse de supprimer le dernier admin", async () => {
    // Création d'un second compte par l'opérateur (code d'installation requis).
    const noToken = await post("/api/mage/auth/setup", {
      username: "coloc",
      password: "MotDePasse-123!",
    });
    expect(noToken.status).toBe(403);

    const created = await post(
      "/api/mage/auth/setup",
      { username: "coloc", displayName: "Colocataire", password: "MotDePasse-123!" },
      { "X-Setup-Token": SETUP_CODE },
    );
    expect(created.status).toBe(201);
    const colocCookie = (created.headers.get("set-cookie") || "").split(";")[0];

    // Connexion admin.
    const login = await post("/api/mage/auth/verify", {
      username: "camille",
      password: "Sup3r-Solide-123!",
    });
    expect(login.status).toBe(200);
    const adminCookie = (login.headers.get("set-cookie") || "").split(";")[0];

    // Le dernier admin ne peut pas se supprimer.
    const refused = await fetch(`${baseUrl}/api/mage/users/camille`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ password: "Sup3r-Solide-123!" }),
    });
    expect(refused.status).toBe(403);
    expect((await refused.json()).code).toBe("LAST_ADMIN");

    // Un membre ne peut pas supprimer un autre compte.
    const foreign = await fetch(`${baseUrl}/api/mage/users/camille`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: colocCookie },
      body: JSON.stringify({ password: "MotDePasse-123!" }),
    });
    expect(foreign.status).toBe(403);

    // Un compte désactivé ne peut plus se connecter et sa session tombe.
    const db = new Database(dbPath);
    try {
      db.prepare(
        "UPDATE user_credentials SET status = 'disabled' WHERE username = ?",
      ).run("coloc");
    } finally {
      db.close();
    }
    const disabledLogin = await post("/api/mage/auth/verify", {
      username: "coloc",
      password: "MotDePasse-123!",
    });
    expect(disabledLogin.status).toBe(403);
    expect((await disabledLogin.json()).code).toBe("ACCOUNT_DISABLED");
    const colocMe = await fetch(`${baseUrl}/api/mage/auth/me`, {
      headers: { Cookie: colocCookie },
    });
    expect(await colocMe.json()).toEqual({ authenticated: false, username: null });
  });
});
