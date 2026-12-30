// Vérifications du cache statique PWA-01 : politique par type de fichier et
// application réelle par le serveur Express en production.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATIC_CACHE_DEV,
  STATIC_CACHE_IMMUTABLE,
  STATIC_CACHE_NO_CACHE,
  STATIC_CACHE_REVALIDATE,
  staticCacheControl,
} from "../server/lib/staticCache.js";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        reject(new Error("Port libre introuvable"));
        return;
      }
      const port = address.port;
      srv.close(() => resolve(port));
    });
  });

const waitForServer = async (
  baseUrl: string,
  timeoutMs = 15000,
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // pas encore prêt
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Serveur statique de test indisponible (${baseUrl})`);
};

describe("politique de cache statique", () => {
  it("sert les assets hashés en immutable et revalide index/manifeste", () => {
    expect(staticCacheControl("assets/index-71b4be2b.js")).toBe(
      STATIC_CACHE_IMMUTABLE,
    );
    expect(staticCacheControl("assets\\index-180406df.css")).toBe(
      STATIC_CACHE_IMMUTABLE,
    );
    expect(staticCacheControl("index.html")).toBe(STATIC_CACHE_NO_CACHE);
    expect(staticCacheControl("manifest.webmanifest")).toBe(
      STATIC_CACHE_NO_CACHE,
    );
    expect(staticCacheControl("./index.html")).toBe(STATIC_CACHE_NO_CACHE);
  });

  it("applique un cache court aux icônes, polices et autres fichiers publics", () => {
    for (const file of [
      "icon-192.png",
      "icon-maskable-512.png",
      "apple-touch-icon.png",
      "favicon.svg",
      "fonts/inter-latin-wght-normal.woff2",
      "theme-init.js",
      "placeholder-nft.svg",
    ]) {
      expect(staticCacheControl(file), file).toBe(STATIC_CACHE_REVALIDATE);
    }
  });

  it("désactive le cache hors production", () => {
    expect(
      staticCacheControl("assets/index-71b4be2b.js", { production: false }),
    ).toBe(STATIC_CACHE_DEV);
    expect(staticCacheControl("index.html", { production: false })).toBe(
      STATIC_CACHE_DEV,
    );
  });
});

describe("cache statique servi par Express en production", () => {
  let child: ChildProcess | null = null;
  let tmpDir = "";
  let baseUrl = "";

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-static-cache-"));
    const dist = path.join(tmpDir, "dist");
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.mkdirSync(path.join(dist, "fonts"), { recursive: true });
    fs.writeFileSync(
      path.join(dist, "index.html"),
      "<!doctype html><title>MAGE</title>",
    );
    fs.writeFileSync(path.join(dist, "manifest.webmanifest"), "{}");
    fs.writeFileSync(
      path.join(dist, "assets", "index-abc123.js"),
      "console.log('ok');",
    );
    fs.writeFileSync(path.join(dist, "icon-192.png"), "png");
    fs.writeFileSync(path.join(dist, "fonts", "inter.woff2"), "font");

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    let stderr = "";
    child = spawn(process.execPath, [path.join(REPO_ROOT, "server.js")], {
      cwd: tmpDir,
      env: {
        ...process.env,
        PORT: String(port),
        HOST: "127.0.0.1",
        NODE_ENV: "production",
        SERVE_STATIC: "true",
        REQUIRE_AUTH: "false",
        BASIC_AUTH_USER: "",
        BASIC_AUTH_PASSWORD: "",
        APP_URL: "https://mage.test",
        DATABASE_PATH: path.join(tmpDir, "mage.db"),
        AUTH_SETUP_TOKEN: "test-setup-token-0123456789abcdef",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
    });
    try {
      await waitForServer(baseUrl);
    } catch (error) {
      throw new Error(`${(error as Error).message}\n${stderr.slice(-2000)}`);
    }
  });

  afterAll(async () => {
    if (child && !child.killed) {
      child.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (child && !child.killed) child.kill("SIGKILL");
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

  it("applique Cache-Control par type de fichier et no-store sur l'API", async () => {
    const asset = await fetch(`${baseUrl}/assets/index-abc123.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe(STATIC_CACHE_IMMUTABLE);
    expect(asset.headers.get("etag")).toBeTruthy();

    for (const route of ["/", "/settings", "/index.html"]) {
      const index = await fetch(`${baseUrl}${route}`);
      expect(index.status, route).toBe(200);
      expect(index.headers.get("cache-control"), route).toBe(
        STATIC_CACHE_NO_CACHE,
      );
    }

    const manifest = await fetch(`${baseUrl}/manifest.webmanifest`);
    expect(manifest.status).toBe(200);
    expect(manifest.headers.get("cache-control")).toBe(STATIC_CACHE_NO_CACHE);

    const icon = await fetch(`${baseUrl}/icon-192.png`);
    expect(icon.status).toBe(200);
    expect(icon.headers.get("cache-control")).toBe(STATIC_CACHE_REVALIDATE);

    const font = await fetch(`${baseUrl}/fonts/inter.woff2`);
    expect(font.status).toBe(200);
    expect(font.headers.get("cache-control")).toBe(STATIC_CACHE_REVALIDATE);

    const api = await fetch(`${baseUrl}/api/health`);
    expect(api.status).toBe(200);
    expect(api.headers.get("cache-control")).toBe("no-store");
  });
});
