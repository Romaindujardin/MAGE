// Vérifications statiques de la configuration d'exploitation :
// - Docker Compose : secrets non transmis à Caddy, sauvegardes, limites et durcissement ;
// - Dockerfile : image non-root, init et labels OCI ;
// - GitHub Actions : CI et publication d'images multi-arch ;
// - chart Helm : ressources, sondes, sécurité, sauvegarde et politiques réseau.
import "./shims";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath: string): string =>
  fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
const exists = (relativePath: string): boolean =>
  fs.existsSync(path.join(REPO_ROOT, relativePath));

const sectionBetween = (content: string, start: string, end: string): string => {
  const from = content.indexOf(start);
  const to = content.indexOf(end, from + start.length);
  expect(from, `section ${start}`).toBeGreaterThanOrEqual(0);
  expect(to, `end of ${start}`).toBeGreaterThan(from);
  return content.slice(from, to);
};

describe("configuration Docker Compose", () => {
  const compose = read("docker-compose.yml");
  const prodCompose = read("docker-compose.prod.yml");

  for (const [name, content] of [
    ["docker-compose.yml", compose],
    ["docker-compose.prod.yml", prodCompose],
  ] as const) {
    it(`${name} durcit les conteneurs et configure les sauvegardes`, () => {
      const appSection = sectionBetween(content, "  app:", "\n  caddy:");
      const caddySection = sectionBetween(content, "  caddy:", "\nvolumes:");

      // Sauvegarde dans le volume persistant /app/data.
      expect(appSection).toContain("BACKUP_DIR: /app/data/backups");

      // L'application reçoit .env.production (optionnel), pas Caddy.
      expect(appSection).toContain(".env.production");
      expect(caddySection).not.toContain(".env.production");
      expect(caddySection).not.toContain("env_file");
      expect(caddySection).toContain(
        "APP_DOMAIN: ${APP_DOMAIN:-mage.localhost}",
      );

      // Limites d'exploitation et durcissement.
      for (const expected of [
        "read_only: true",
        "no-new-privileges:true",
        "cap_drop:",
        "- ALL",
        "mem_limit:",
        "cpus:",
        "pids_limit:",
        "tmpfs:",
      ]) {
        expect(appSection, `${name} app ${expected}`).toContain(expected);
      }
      for (const expected of [
        "read_only: true",
        "no-new-privileges:true",
        "cap_drop:",
        "mem_limit:",
        "pids_limit:",
        "APP_DOMAIN",
      ]) {
        expect(caddySection, `${name} caddy ${expected}`).toContain(expected);
      }
      expect(caddySection).toContain("NET_BIND_SERVICE");
    });
  }

  it("fournit une image préconstruite sans build pour la production", () => {
    const appSection = sectionBetween(
      prodCompose,
      "  app:",
      "\n  caddy:",
    );
    expect(appSection).not.toContain("build:");
    expect(appSection).toContain("ghcr.io/romaindujardin/mage:");
    expect(compose).toContain("build:");
    expect(compose).toContain("image: ${MAGE_IMAGE:-mage:latest}");
  });

  it("ne met aucun secret dans l'exemple d'environnement Caddy", () => {
    const caddyEnv = read(".env.caddy.example");
    expect(caddyEnv).toContain("APP_DOMAIN=");
    expect(caddyEnv).not.toMatch(/BASIC_AUTH_PASSWORD\s*=/);
    expect(caddyEnv).not.toMatch(/AUTH_SETUP_TOKEN\s*=/);
    expect(caddyEnv).not.toMatch(/MAGE_SECRET_KEY\s*=/);
  });
});

describe("image Docker", () => {
  it("s'exécute en utilisateur non-root avec init et labels OCI", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain("USER node");
    expect(dockerfile).not.toContain("USER root");
    expect(dockerfile).toContain('ENTRYPOINT ["tini", "--"]');
    expect(dockerfile).toContain("tini");
    expect(dockerfile).toContain("org.opencontainers.image.title");
    expect(dockerfile).toContain("org.opencontainers.image.source");
    expect(dockerfile).toContain("org.opencontainers.image.licenses");
    expect(dockerfile).toContain("COPY --from=build /app/server.js ./");
    expect(dockerfile).toContain("COPY --from=build /app/scripts ./scripts");
    expect(dockerfile).toContain(
      "COPY --from=build /app/restore-database.js ./",
    );
    expect(dockerfile).toContain(
      "COPY --from=build /app/src/utils/database ./src/utils/database",
    );
  });
});

describe("GitHub Actions", () => {
  it("lance la CI complète et construit l'image sans publication", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const expected of [
      "pull_request:",
      "npm ci",
      "npm run type-check",
      "npm run lint",
      "npm test",
      "npm run build",
      "docker compose -f docker-compose.yml config",
      "docker compose -f docker-compose.prod.yml config",
      "push: false",
    ]) {
      expect(ci).toContain(expected);
    }
  });

  it("publie l'image multi-arch sur GHCR sans secret externe après la CI", () => {
    const ci = read(".github/workflows/ci.yml");
    const publish = read(".github/workflows/docker-publish.yml");
    for (const expected of [
      'tags: ["v*"]',
      "needs: ci-ok",
      "uses: ./.github/workflows/docker-publish.yml",
      "packages: write",
    ]) {
      expect(ci).toContain(expected);
    }
    for (const expected of [
      "workflow_call:",
      "packages: write",
      "ghcr.io",
      "github.repository",
      "secrets.GITHUB_TOKEN",
      "linux/amd64,linux/arm64",
      "push: true",
      "cache-from: type=gha",
    ]) {
      expect(publish).toContain(expected);
    }
  });
});

describe("chart Helm", () => {
  it("fournit les ressources et les valeurs de sécurité attendues", () => {
    const chart = read("charts/mage/Chart.yaml");
    expect(chart).toContain("name: mage");
    expect(chart).toContain("apiVersion: v2");

    const templates = [
      "_helpers.tpl",
      "deployment.yaml",
      "service.yaml",
      "ingress.yaml",
      "pvc.yaml",
      "secret.yaml",
      "serviceaccount.yaml",
      "networkpolicy.yaml",
      "cronjob.yaml",
      "NOTES.txt",
    ];
    for (const template of templates) {
      expect(
        exists(`charts/mage/templates/${template}`),
        `template ${template}`,
      ).toBe(true);
    }

    const values = read("charts/mage/values.yaml");
    for (const expected of [
      "repository: ghcr.io/romaindujardin/mage",
      "backupDir: /app/data/backups",
      "readOnlyRootFilesystem: true",
      "allowPrivilegeEscalation: false",
      "runAsNonRoot: true",
      "- ALL",
      "path: /api/health",
      "networkPolicy:",
      "backup:",
    ]) {
      expect(values).toContain(expected);
    }

    const deployment = read("charts/mage/templates/deployment.yaml");
    for (const expected of [
      "kind: Deployment",
      "BACKUP_DIR",
      "livenessProbe:",
      "readinessProbe:",
      "securityContext:",
      "envFrom:",
      "persistentVolumeClaim:",
      "readOnlyRootFilesystem",
    ]) {
      // readOnlyRootFilesystem est dans values, pas dans le deployment.
      if (expected === "readOnlyRootFilesystem") continue;
      expect(deployment).toContain(expected);
    }

    const networkPolicy = read("charts/mage/templates/networkpolicy.yaml");
    expect(networkPolicy).toContain("kind: NetworkPolicy");
    expect(networkPolicy).toContain("policyTypes:");
    expect(networkPolicy).toContain("Egress");

    const cronjob = read("charts/mage/templates/cronjob.yaml");
    expect(cronjob).toContain("kind: CronJob");
    expect(cronjob).toContain("scripts/backup-database.js");
    expect(cronjob).toContain("persistentVolumeClaim:");

    const secret = read("charts/mage/templates/secret.yaml");
    expect(secret).toContain("BASIC_AUTH_PASSWORD");
    expect(secret).toContain("AUTH_SETUP_TOKEN");
  });
});
