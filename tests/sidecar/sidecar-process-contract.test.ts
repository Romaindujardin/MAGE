// Contrat de l'exécution contrôlée des CLI sidecars : environnement filtré,
// résolution d'exécutables, rédaction des secrets, timeout, limite de sortie
// et répertoires temporaires privés.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildSidecarEnv,
  createPrivateTempDir,
  findOnPath,
  redactSecrets,
  removePrivateDir,
  resolveExecutable,
  runSidecarProcess,
} from "../../server/services/sidecarProcess.js";

const runNode = (script: string, options = {}) =>
  runSidecarProcess({
    command: process.execPath,
    args: ["-e", script],
    env: { PATH: process.env.PATH },
    timeoutMs: 10_000,
    ...options,
  });

const withEnv = async (
  updates: Record<string, string | undefined>,
  fn: () => void | Promise<void>,
) => {
  const previous: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(updates)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const makeExecutable = (dir: string, name: string, mode = 0o755): string => {
  const filepath = path.join(dir, name);
  fs.writeFileSync(filepath, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(filepath, mode);
  return filepath;
};

// sidecarProcess.js est un module JS sans types : on décrit localement les
// signatures réellement utilisées par les tests (extraEnv, allowPrefixes et
// envHint), que TypeScript infère trop étroitement depuis les valeurs par défaut.
const buildEnv = buildSidecarEnv as unknown as (options?: {
  extraEnv?: Record<string, string>;
  home?: string | null;
  allowPrefixes?: string[];
}) => Record<string, string | undefined>;

const resolveCli = resolveExecutable as unknown as (
  candidates: Array<string | null | undefined>,
  label: string,
  envHint?: string | null,
) => string;

describe("buildSidecarEnv", () => {
  it("ne transmet que la liste blanche et les préfixes autorisés", async () => {
    await withEnv(
      {
        MAGE_SECRET_KEY: "secret-interdit",
        BASIC_AUTH_PASSWORD: "mot-de-passe-interdit",
        OPENAI_API_KEY: "cle-interdite",
        BOURSO_CLI_PATH: "/opt/bourso-cli",
        BNP_CLI_PATH: "/opt/bnp-cli",
        LC_ALL: "fr_FR.UTF-8",
      },
      () => {
        const env = buildEnv({ allowPrefixes: ["BOURSO_"] });
        expect(env.PATH).toBe(process.env.PATH);
        expect(env.LC_ALL).toBe("fr_FR.UTF-8");
        expect(env.BOURSO_CLI_PATH).toBe("/opt/bourso-cli");
        expect(env).not.toHaveProperty("MAGE_SECRET_KEY");
        expect(env).not.toHaveProperty("BASIC_AUTH_PASSWORD");
        expect(env).not.toHaveProperty("OPENAI_API_KEY");
        expect(env).not.toHaveProperty("BNP_CLI_PATH");
      },
    );
  });

  it("ajoute extraEnv et force HOME sur le répertoire fourni", () => {
    const env = buildEnv({
      extraEnv: { BNP_EXTRA: "1" },
      home: "/tmp/home-sidecar-prive",
    });
    expect(env.BNP_EXTRA).toBe("1");
    expect(env.HOME).toBe("/tmp/home-sidecar-prive");
  });

  it("retombe sur HOME ambiant ou le répertoire temporaire système", async () => {
    await withEnv({ HOME: "/tmp/home-ambiant" }, () => {
      expect(buildEnv().HOME).toBe("/tmp/home-ambiant");
    });
    await withEnv({ HOME: undefined }, () => {
      expect(buildEnv().HOME).toBe(os.tmpdir());
    });
  });
});

describe("findOnPath et resolveExecutable", () => {
  it("trouve un exécutable dans PATH et retourne null sinon", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-path-"));
    try {
      const executable = makeExecutable(dir, "outil-sidecar");
      await withEnv({ PATH: dir }, () => {
        expect(findOnPath("outil-sidecar")).toBe(executable);
        expect(findOnPath("outil-absent")).toBeNull();
      });
      await withEnv({ PATH: "" }, () => {
        expect(findOnPath("outil-sidecar")).toBeNull();
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolveExecutable retourne le premier candidat exécutable existant", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-exec-"));
    try {
      const executable = makeExecutable(dir, "cli-ok");
      expect(
        resolveCli(
          [path.join(dir, "absent"), null, executable, executable],
          "CLI test",
        ),
      ).toBe(executable);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolveExecutable indique les permissions ou le nom de variable attendu", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mage-exec-err-"));
    try {
      const nonExecutable = makeExecutable(dir, "cli-non-exec", 0o644);
      expect(() =>
        resolveCli([nonExecutable], "CLI test"),
      ).toThrow(/non exécutable/);
      expect(() =>
        resolveCli(
          [path.join(dir, "absent")],
          "CLI test",
          "MON_CLI_PATH",
        ),
      ).toThrow(/CLI test introuvable.*MON_CLI_PATH/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("redactSecrets", () => {
  it("remplace tous les secrets en commençant par les plus longs", () => {
    expect(redactSecrets("12345678 et 123456", ["123456", "12345678"])).toBe(
      "*** et ***",
    );
    expect(redactSecrets("a-b-a", ["a", ""])).toBe("***-b-***");
  });

  it("gère les textes nuls ou sans secret", () => {
    expect(redactSecrets(null, ["x"])).toBe("");
    expect(redactSecrets(undefined, ["x"])).toBe("");
    expect(redactSecrets("inchangé", [])).toBe("inchangé");
    expect(redactSecrets("inchangé", [null, undefined, ""])).toBe("inchangé");
  });
});

describe("runSidecarProcess", () => {
  it("résout avec le code, les sorties et le signal des processus", async () => {
    const result = await runNode(
      `process.stdout.write("sortie"); process.stderr.write("alerte"); process.exit(3);`,
    );
    expect(result.code).toBe(3);
    expect(result.stdout).toBe("sortie");
    expect(result.stderr).toBe("alerte");
    expect(result.signal).toBeNull();
  });

  it("transmet l'entrée sur stdin sans la mettre dans argv", async () => {
    const result = await runNode(
      `let data=""; process.stdin.on("data", (c) => data += c); process.stdin.on("end", () => process.stdout.write(data.toUpperCase()));`,
      { input: "code-secret-1234" },
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("CODE-SECRET-1234");
  });

  it("rédige stderr toujours, stdout seulement si demandé", async () => {
    const script = `process.stdout.write("client 12345678"); process.stderr.write("erreur 12345678"); process.exit(2);`;
    const normal = await runNode(script, { redact: ["12345678"] });
    expect(normal.stdout).toBe("client 12345678");
    expect(normal.stderr).toContain("erreur ***");

    const redactedStdout = await runNode(script, {
      redact: ["12345678"],
      redactStdout: true,
    });
    expect(redactedStdout.stdout).toBe("client ***");
    expect(redactedStdout.stderr).toContain("erreur ***");
  });

  it("rejette avec SIDECAR_TIMEOUT quand le CLI dépasse le délai", async () => {
    await expect(
      runNode("setTimeout(() => {}, 5000);", { timeoutMs: 80 }),
    ).rejects.toMatchObject({
      code: "SIDECAR_TIMEOUT",
      message: expect.stringContaining("80 ms"),
    });
  });

  it("rejette avec SIDECAR_OUTPUT_LIMIT sur stdout ou stderr trop volumineux", async () => {
    await expect(
      runNode("process.stdout.write('x'.repeat(2048));", {
        maxOutputBytes: 100,
      }),
    ).rejects.toMatchObject({
      code: "SIDECAR_OUTPUT_LIMIT",
      message: expect.stringContaining("100 octets"),
    });

    await expect(
      runNode("process.stderr.write('y'.repeat(2048));", {
        maxOutputBytes: 100,
      }),
    ).rejects.toMatchObject({ code: "SIDECAR_OUTPUT_LIMIT" });
  });

  it("rejette avec SIDECAR_SPAWN_ERROR si la commande est introuvable", async () => {
    await expect(
      runSidecarProcess({
        command: "/chemin/absolument/introuvable/cli",
        args: [],
        env: { PATH: process.env.PATH },
      }),
    ).rejects.toMatchObject({
      code: "SIDECAR_SPAWN_ERROR",
      message: expect.stringContaining("Impossible de lancer le sidecar"),
    });
  });

  it("expose le processus enfant via onSpawn et résout code -1 sur signal", async () => {
    let spawnedPid: number | undefined;
    const result = await runNode(
      "process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 1000);",
      {
        onSpawn: (child: { pid?: number }) => {
          spawnedPid = child.pid;
        },
      },
    );
    expect(spawnedPid).toBeGreaterThan(0);
    expect(result.code).toBe(-1);
    expect(result.signal).toBe("SIGTERM");
  });
});

describe("createPrivateTempDir et removePrivateDir", () => {
  it("crée un dossier 0700 et le supprime sans erreur", () => {
    const dir = createPrivateTempDir("mage-sidecar-test-");
    try {
      expect(fs.existsSync(dir)).toBe(true);
      expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    } finally {
      removePrivateDir(dir);
    }
    expect(fs.existsSync(dir)).toBe(false);
    expect(() => removePrivateDir(null)).not.toThrow();
    expect(() => removePrivateDir("")).not.toThrow();
  });
});
