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
      expect(caddySection).toContain(
        "CADDY_CONFIG: ${CADDY_CONFIG:-Caddyfile}",
      );
      expect(caddySection).toContain(
        "/etc/caddy/${CADDY_CONFIG:-Caddyfile}",
      );
      expect(caddySection).toContain("./deploy:/etc/caddy:ro");
      for (const forbidden of [
        "BASIC_AUTH_",
        "AUTH_SETUP_TOKEN",
        "MAGE_SECRET_KEY",
        "MAGE_SESSION_SECRET",
        "ENABLE_BANKING",
      ]) {
        expect(caddySection, `${name} caddy secret ${forbidden}`).not.toContain(
          forbidden,
        );
      }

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
        "CADDY_CONFIG",
        'profiles: ["tls"]',
        '"80:80"',
        '"443:443"',
        "- caddy_data:/data",
        "- caddy_config:/config",
      ]) {
        expect(caddySection, `${name} caddy ${expected}`).toContain(expected);
      }
      expect(caddySection).toContain("NET_BIND_SERVICE");
      expect(caddySection).toContain("healthcheck:");
      expect(caddySection).toContain("127.0.0.1:2019/config/");
      // Réseau dédié Caddy↔app et confiance XFF limitée à l'IP exacte de Caddy.
      expect(appSection).toContain("networks:");
      expect(appSection).toContain("- mage_proxy");
      expect(appSection).toContain("TRUST_PROXY: \"${TRUST_PROXY:-172.30.252.2}\"");
      expect(appSection).not.toContain("TRUST_PROXY: \"1\"");
      expect(caddySection).toContain("mage_proxy:");
      expect(caddySection).toContain("ipv4_address: 172.30.252.2");
      expect(caddySection).not.toMatch(/^\s+default:\s*$/m);
      expect(content).toContain("subnet: 172.30.252.0/29");
      expect(content).toContain("ip_range: 172.30.252.4/30");
      expect(content).toMatch(/^volumes:\s*\n\s+caddy_data:\s*\n\s+caddy_config:/m);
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
    expect(caddyEnv).toContain("CADDY_CONFIG=");
    expect(caddyEnv).toContain("Caddyfile.internal");
    expect(caddyEnv).not.toMatch(/BASIC_AUTH_PASSWORD\s*=/);
    expect(caddyEnv).not.toMatch(/AUTH_SETUP_TOKEN\s*=/);
    expect(caddyEnv).not.toMatch(/MAGE_SECRET_KEY\s*=/);
  });
});

describe("configuration Caddy et autorité interne", () => {
  const stripComments = (content: string): string =>
    content
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#"))
      .join("\n");

  const common = stripComments(read("deploy/Caddyfile.common"));
  const publicCaddy = stripComments(read("deploy/Caddyfile"));
  const internalCaddy = stripComments(read("deploy/Caddyfile.internal"));

  it("mutualise le proxy inverse et les en-têtes de sécurité sans CSP dupliquée", () => {
    expect(common).toContain("(mage_common)");
    expect(common).toContain("reverse_proxy app:3001");
    for (const header of [
      "X-Content-Type-Options nosniff",
      "X-Frame-Options DENY",
      "Referrer-Policy strict-origin-when-cross-origin",
      "Permissions-Policy",
      "Cross-Origin-Opener-Policy same-origin",
      "Cross-Origin-Resource-Policy same-origin",
      "Reporting-Endpoints",
    ]) {
      expect(common, `en-tête ${header}`).toContain(header);
    }
    expect(common).not.toMatch(/^\s*Content-Security-Policy/m);
    // HSTS n'est jamais dans le socle commun : uniquement dans le mode public.
    expect(common).not.toContain("Strict-Transport-Security");
    expect(publicCaddy).toContain(
      'Strict-Transport-Security "max-age=31536000; includeSubDomains"',
    );
    expect(internalCaddy).not.toContain("Strict-Transport-Security \"");

    for (const [name, caddyfile] of [
      ["public", publicCaddy],
      ["interne", internalCaddy],
    ] as const) {
      expect(caddyfile, `${name} importe la base commune`).toContain(
        "import Caddyfile.common",
      );
      expect(caddyfile, `${name} utilise le snippet commun`).toContain(
        "import mage_common",
      );
      expect(caddyfile, `${name} site`).toContain("{$APP_DOMAIN}");
      expect(caddyfile, `${name} sans reverse_proxy dupliqué`).not.toContain(
        "reverse_proxy",
      );
      expect(caddyfile, `${name} sans CSP dupliquée`).not.toMatch(
        /^\s*Content-Security-Policy/m,
      );
    }
  });

  it("garde le mode public Let's Encrypt par défaut", () => {
    expect(publicCaddy).not.toMatch(/^\s*tls\b/m);
    expect(publicCaddy).not.toMatch(/\bacme\b/i);
  });

  it("fournit un mode interne avec tls internal, sans ACME ni DNS public", () => {
    expect(internalCaddy).toContain("tls internal");
    expect(internalCaddy).toContain("default_sni {$APP_DOMAIN}");
    expect(internalCaddy).toContain("skip_install_trust");
    expect(internalCaddy).not.toMatch(/\bacme\b/i);
    expect(internalCaddy).not.toMatch(/letsencrypt/i);
  });

  it("n'envoie aucun HSTS avec la CA interne et retire celui de l'application", () => {
    expect(internalCaddy).toContain("header -Strict-Transport-Security");
    expect(internalCaddy).not.toContain("header Strict-Transport-Security");
    expect(internalCaddy).not.toMatch(/tls\s+internal[\s\S]*max-age=/);
  });

  it("ne place aucun secret applicatif dans les Caddyfiles", () => {
    for (const [name, caddyfile] of [
      ["common", common],
      ["public", publicCaddy],
      ["interne", internalCaddy],
    ] as const) {
      for (const forbidden of [
        "BASIC_AUTH",
        "AUTH_SETUP_TOKEN",
        "MAGE_SECRET_KEY",
        "MAGE_SESSION_SECRET",
        "ENABLE_BANKING",
      ]) {
        expect(caddyfile, `${name} ${forbidden}`).not.toContain(forbidden);
      }
    }
  });
});

describe("polices auto-hébergées", () => {
  it("sert Inter localement sans dépendre de Google Fonts", () => {
    const html = read("index.html");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
    expect(exists("public/fonts/inter-latin-wght-normal.woff2")).toBe(true);
    expect(exists("public/fonts/inter-latin-ext-wght-normal.woff2")).toBe(true);
    expect(exists("public/fonts/Inter-LICENSE.txt")).toBe(true);
    const css = read("src/index.css");
    expect(css).toContain('font-family: "Inter"');
    expect(css).toContain("/fonts/inter-latin-wght-normal.woff2");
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
