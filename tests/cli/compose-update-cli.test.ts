// Contrat de scripts/compose-update.sh : sauvegarde automatique avant pull et
// up -d, options --build/--no-pull, arrêt sans mise à jour si la sauvegarde
// échoue. Docker est remplacé par un faux binaire qui journalise ses appels.
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT, makeTempDir } from "./helpers";

const SCRIPT = path.join(REPO_ROOT, "scripts/compose-update.sh");

const createFakeDocker = (dir: string): { bin: string; log: string } => {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "docker.log");
  fs.mkdirSync(bin, { recursive: true });
  const fake = path.join(bin, "docker");
  fs.writeFileSync(
    fake,
    `#!/usr/bin/env bash
line=$(printf '%s' "$*" | tr '\\n' ' ')
printf '%s\\n' "$line" >> "$DOCKER_LOG"
if [ -n "\${FAKE_DOCKER_FAIL_MATCH:-}" ] && [[ "$line" == *"$FAKE_DOCKER_FAIL_MATCH"* ]]; then
  exit 1
fi
exit 0
`,
  );
  fs.chmodSync(fake, 0o755);
  return { bin, log };
};

const runUpdate = (
  args: string[],
  options: { bin: string; log: string; fail?: string },
) =>
  spawnSync("bash", [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PATH: `${options.bin}${path.delimiter}${process.env.PATH ?? ""}`,
      DOCKER_LOG: options.log,
      FAKE_DOCKER_FAIL_MATCH: options.fail ?? "",
    },
    encoding: "utf8",
  });

const readLog = (log: string): string[] =>
  fs.existsSync(log)
    ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean)
    : [];

describe("script compose-update", () => {
  it("sauvegarde la base avant pull et up -d", () => {
    const dir = makeTempDir("compose-update");
    const { bin, log } = createFakeDocker(dir);
    const result = runUpdate(
      [
        "-f",
        "docker-compose.prod.yml",
        "--env-file",
        ".env.production",
        "--profile",
        "tls",
      ],
      { bin, log },
    );
    expect(result.status).toBe(0);
    const calls = readLog(log);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain(
      "compose -f docker-compose.prod.yml --env-file .env.production --profile tls run --rm --no-deps -T backup",
    );
    expect(calls[0]).toContain("node scripts/backup-database.js");
    expect(calls[0]).toContain("find \"$BACKUP_DIR\" -maxdepth 1 -type f");
    expect(calls[0]).toContain('mage-backup-*.db" -mmin -60 -size +0c -print -quit');
    expect(calls[1]).toBe(
      "compose -f docker-compose.prod.yml --env-file .env.production --profile tls pull",
    );
    expect(calls[2]).toBe(
      "compose -f docker-compose.prod.yml --env-file .env.production --profile tls up -d",
    );
  });

  it("reconstruit sans pull avec --build et saute le pull avec --no-pull", () => {
    const dir = makeTempDir("compose-update-build");
    const { bin, log } = createFakeDocker(dir);
    const buildResult = runUpdate(
      ["--build", "--env-file", ".env.production"],
      { bin, log },
    );
    expect(buildResult.status).toBe(0);
    const buildCalls = readLog(log);
    expect(buildCalls).toHaveLength(2);
    expect(buildCalls[0]).toContain(" run ");
    expect(buildCalls.some((line) => line.includes(" pull"))).toBe(false);
    expect(buildCalls[1]).toBe(
      "compose --env-file .env.production up -d --build",
    );

    const noPullLog = path.join(dir, "docker-nopull.log");
    const noPullResult = runUpdate(
      ["--no-pull", "--env-file", ".env.production"],
      { bin, log: noPullLog },
    );
    expect(noPullResult.status).toBe(0);
    const noPullCalls = readLog(noPullLog);
    expect(noPullCalls).toHaveLength(2);
    expect(noPullCalls[1]).toBe("compose --env-file .env.production up -d");
  });

  it("annule la mise à jour si la sauvegarde échoue", () => {
    const dir = makeTempDir("compose-update-fail");
    const { bin, log } = createFakeDocker(dir);
    const result = runUpdate(["--env-file", ".env.production"], {
      bin,
      log,
      fail: " run ",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("mise à jour annulée");
    const calls = readLog(log);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain(" run --rm --no-deps -T backup");
    expect(calls.some((line) => line.includes(" pull"))).toBe(false);
    expect(calls.some((line) => line.includes(" up -d"))).toBe(false);
  });
});
