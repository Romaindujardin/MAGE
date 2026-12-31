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
      const caddySection = sectionBetween(
        content,
        "  caddy:",
        "\n  data-permissions:",
      );
      const dataPermissions = sectionBetween(
        content,
        "\n  data-permissions:",
        "\n  backup:",
      );
      const backupSection = sectionBetween(
        content,
        "\n  backup:",
        "\nvolumes:",
      );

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
      // Service one-shot : data/ et secrets/ appartiennent à l'UID 1000 avant app.
      expect(appSection).toContain("depends_on:");
      expect(appSection).toContain("condition: service_completed_successfully");
      expect(dataPermissions).toContain('user: "0:0"');
      expect(dataPermissions).toContain("SKIP_DATA_PERMISSIONS");
      expect(dataPermissions).toContain(
        "chown -R 1000:1000 /app/data /app/secrets",
      );
      expect(dataPermissions).toContain("chmod 700 /app/data /app/secrets");
      expect(dataPermissions).toContain("chmod 600");
      expect(dataPermissions).toContain('restart: "no"');
      // One-shot sans port : healthcheck HTTP hérité de l'image désactivé.
      expect(dataPermissions).toMatch(/healthcheck:\s*\n\s+disable: true/);
      expect(dataPermissions).toContain('network_mode: "none"');
      expect(dataPermissions).toContain("- ./data:/app/data");
      expect(dataPermissions).toContain("- ./secrets:/app/secrets");
      expect(dataPermissions).not.toContain("/app/secrets:ro");
      expect(dataPermissions).toContain("cap_drop:");
      expect(dataPermissions).toContain("- CHOWN");
      expect(dataPermissions).toContain("- DAC_OVERRIDE");
      expect(dataPermissions).toContain("- FOWNER");
      // Sauvegarde planifiée : image applicative, sans réseau, rétention incluse.
      expect(backupSection).toContain('network_mode: "none"');
      expect(backupSection).toContain(
        'command: ["node", "scripts/backup-scheduler.js"]',
      );
      // Le HEALTHCHECK HTTP de l'image applicative ne s'applique pas à ce
      // service sans port : il doit être désactivé explicitement.
      expect(backupSection).toMatch(/healthcheck:\s*\n\s+disable: true/);
      expect(backupSection).toContain("app:");
      expect(backupSection).toContain("condition: service_healthy");
      expect(backupSection).toContain("DATABASE_PATH: /app/data/mage.db");
      expect(backupSection).toContain("BACKUP_DIR: /app/data/backups");
      expect(backupSection).toContain(
        "BACKUP_RETENTION_DAYS: ${BACKUP_RETENTION_DAYS:-30}",
      );
      expect(backupSection).toContain(
        "BACKUP_INTERVAL_HOURS: ${BACKUP_INTERVAL_HOURS:-24}",
      );
      expect(backupSection).toContain(
        "BACKUP_RETRY_MINUTES: ${BACKUP_RETRY_MINUTES:-15}",
      );
      expect(backupSection).toContain("- ./data:/app/data");
      expect(backupSection).not.toContain(".env.production");
      expect(backupSection).not.toContain("ports:");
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
        expect(backupSection, `${name} backup ${expected}`).toContain(expected);
      }
      // Caddy local : image construite avec le module rate_limit. Production :
      // image dérivée publiée sur GHCR, sans build local.
      if (name === "docker-compose.yml") {
        expect(caddySection).toContain("dockerfile: deploy/caddy.Dockerfile");
        expect(caddySection).toContain(
          "image: ${MAGE_CADDY_IMAGE:-mage-caddy:2.10-ratelimit}",
        );
      } else {
        expect(caddySection).not.toContain("build:");
        expect(caddySection).toContain(
          "image: ${MAGE_CADDY_IMAGE:-ghcr.io/romaindujardin/mage-caddy:2.10-ratelimit}",
        );
      }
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
    const prodImage =
      "ghcr.io/romaindujardin/mage@sha256:7e8aa73b65b01dc721b75618b7117670c8ba388dba0be4a5e0593005bcb54f11";
    expect(appSection).toContain(prodImage);
    expect(appSection).not.toContain(":-latest}");
    expect(appSection).not.toContain("MAGE_IMAGE_TAG:-");
    const prodPermissions = sectionBetween(
      prodCompose,
      "\n  data-permissions:",
      "\n  backup:",
    );
    expect(prodPermissions).toContain(prodImage);
    const prodBackup = sectionBetween(
      prodCompose,
      "\n  backup:",
      "\nvolumes:",
    );
    expect(prodBackup).toContain(prodImage);
    expect(prodBackup).not.toContain("build:");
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

  it("applique un rate limit par IP global et API dans le socle commun", () => {
    expect(common).toContain("rate_limit {");
    expect(common).toContain("key {remote_host}");
    expect(common).toContain("window 1m");
    expect(common).toContain("events 600");
    expect(common).toContain("events 120");
    expect(common).toContain("path /api/*");
    expect(common).toContain("reverse_proxy app:3001");
  });

  it("borne les timeouts serveur dans les Caddyfiles public et interne", () => {
    for (const [name, caddyfile] of [
      ["public", publicCaddy],
      ["interne", internalCaddy],
    ] as const) {
      expect(caddyfile, `${name} serveurs`).toMatch(/\bservers\s*\{/);
      expect(caddyfile, `${name} timeouts`).toMatch(/\btimeouts\s*\{/);
      for (const directive of [
        "read_header 10s",
        "read_body 30s",
        "write 120s",
        "idle 60s",
      ]) {
        expect(caddyfile, `${name} ${directive}`).toContain(directive);
      }
    }
  });

  it("construit une image Caddy dédiée avec le module rate_limit épinglé", () => {
    const dockerfile = read("deploy/caddy.Dockerfile");
    expect(dockerfile).toContain(
      "FROM caddy:2.10-builder-alpine@sha256:4cff3ae272ea05842adb4546e35961e4947aeea65f80fa1eb62a35b960e84971 AS builder",
    );
    expect(dockerfile).toContain(
      "FROM caddy:2.10-alpine@sha256:4c6e91c6ed0e2fa03efd5b44747b625fec79bc9cd06ac5235a779726618e530d",
    );
    expect(dockerfile).toContain("xcaddy build v2.10.0");
    expect(dockerfile).toContain("github.com/mholt/caddy-ratelimit@v0.1.0");
    expect(dockerfile).toContain(
      "COPY --from=builder /usr/bin/caddy /usr/bin/caddy",
    );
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
    const fromLines = dockerfile
      .split("\n")
      .filter((line) => line.startsWith("FROM "));
    expect(fromLines).toHaveLength(2);
    for (const line of fromLines) {
      expect(line).toMatch(/^FROM node:22-bookworm-slim@sha256:[a-f0-9]{64}/);
    }
    expect(dockerfile).not.toContain("# syntax=docker/dockerfile:1");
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
      "helm lint charts/mage --strict",
      "grep -q \"kind: CronJob\" /tmp/mage-default.yaml",
      "grep -q \"@sha256:\" /tmp/mage-default.yaml",
      "grep -q \"name: APP_URL\" /tmp/mage-ingress.yaml",
      "replicaCount=2",
      "docker compose -f docker-compose.yml config",
      "docker compose -f docker-compose.prod.yml config",
      "push: false",
      "deploy/caddy.Dockerfile",
      "http.handlers.rate_limit",
      "caddy validate --config /etc/caddy/Caddyfile",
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
      "mage-caddy",
      "deploy/caddy.Dockerfile",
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
      "backup-pre-upgrade.yaml",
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
      'digest: "sha256:7e8aa73b65b01dc721b75618b7117670c8ba388dba0be4a5e0593005bcb54f11"',
      'appUrl: ""',
      "backupDir: /app/data/backups",
      "readOnlyRootFilesystem: true",
      "allowPrivilegeEscalation: false",
      "runAsNonRoot: true",
      "- ALL",
      "path: /api/health",
      "networkPolicy:",
      "backup:",
      'trustProxy: ""',
    ]) {
      expect(values).toContain(expected);
    }
    expect(values).not.toContain('trustProxy: "1"');
    expect(values).toContain("ingress.enabled=true");

    const backupSection = sectionBetween(
      values,
      "backup:",
      "\nextraVolumes:",
    );
    expect(backupSection).toContain("enabled: true");
    expect(values).toContain("httpsEgressExcept:");
    for (const cidr of [
      "10.0.0.0/8",
      "172.16.0.0/12",
      "192.168.0.0/16",
      "127.0.0.0/8",
      "169.254.0.0/16",
      "100.64.0.0/10",
    ]) {
      expect(values).toContain(cidr);
    }

    const deployment = read("charts/mage/templates/deployment.yaml");
    expect(deployment).toContain("gt (int .Values.replicaCount) 1");
    expect(deployment).toContain("fail");
    for (const expected of [
      "kind: Deployment",
      "name: APP_URL",
      "config.appUrl",
      'include "mage.image"',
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
    expect(deployment).toContain(
      'value: {{ include "mage.trustProxy" . | quote }}',
    );
    expect(deployment).not.toContain(
      "value: {{ .Values.config.trustProxy | quote }}",
    );
    expect(deployment).not.toContain(
      'ternary "1" "0" .Values.config.trustProxy',
    );

    const helpers = read("charts/mage/templates/_helpers.tpl");
    expect(helpers).toContain('define "mage.image"');
    expect(helpers).toContain("image.digest");
    expect(helpers).toContain('define "mage.trustProxy"');
    expect(helpers).toContain("ingress.enabled");
    expect(helpers).toContain("regexMatch");
    expect(helpers).toContain("config.trustProxy est obligatoire");
    expect(helpers).toContain("config.trustProxy invalide");
    expect(helpers).toContain('default "loopback" $value');

    // Le Service ne sélectionne que l'application, jamais les Jobs de
    // sauvegarde (CronJob ou hook pre-upgrade) qui partagent les autres labels.
    const service = read("charts/mage/templates/service.yaml");
    expect(service).toContain('include "mage.selectorLabels"');
    expect(service).toContain("app.kubernetes.io/component: app");
    expect(deployment).toContain("app.kubernetes.io/component: app");

    const networkPolicy = read("charts/mage/templates/networkpolicy.yaml");
    expect(networkPolicy).toContain("kind: NetworkPolicy");
    expect(networkPolicy).toContain("policyTypes:");
    expect(networkPolicy).toContain("Egress");
    expect(networkPolicy).toContain("httpsEgressExcept");
    expect(networkPolicy).toContain("except:");

    const cronjob = read("charts/mage/templates/cronjob.yaml");
    expect(cronjob).toContain("kind: CronJob");
    expect(cronjob).toContain('include "mage.image"');
    expect(cronjob).toContain("scripts/backup-database.js");
    expect(cronjob).toContain("persistentVolumeClaim:");

    const secret = read("charts/mage/templates/secret.yaml");
    expect(secret).toContain("BASIC_AUTH_PASSWORD");
    expect(secret).toContain("AUTH_SETUP_TOKEN");
  });

  it("exige l'IP ou le CIDR exact du contrôleur Ingress pour trustProxy", () => {
    const values = read("charts/mage/values.yaml");
    const helpers = read("charts/mage/templates/_helpers.tpl");
    const ci = read(".github/workflows/ci.yml");
    const deployment = read("docs/deployment.md");

    expect(values).toContain('trustProxy: ""');
    expect(values).not.toContain('trustProxy: "1"');
    expect(values).toContain("Obligatoire avec ingress.enabled=true");
    expect(helpers).toContain('define "mage.trustProxy"');
    expect(helpers).toContain("fail");
    expect(helpers).toContain("regexMatch");
    expect(helpers).toContain("config.trustProxy est obligatoire");
    expect(helpers).toContain("config.trustProxy invalide");
    expect(helpers).toContain("0.0.0.0/0");
    expect(helpers).toContain("::/0");
    expect(helpers).toContain('default "loopback" $value');
    expect(ci).toContain(
      "ingress.enabled=true sans config.trustProxy doit échouer",
    );
    expect(ci).toContain("config.trustProxy=$invalid doit échouer");
    expect(ci).toContain("0.0.0.0/0 ::/0");
    expect(ci).toContain("config.trustProxy=10.0.0.0/24");
    expect(ci).toContain("config.trustProxy=fd00::/64");
    expect(deployment).toContain("`config.trustProxy` est vide par défaut");
    expect(deployment).toContain("Avec `ingress.enabled=true`, le rendu du chart échoue");
    expect(deployment).toContain("seules les IP et les CIDR exacts");
    expect(deployment).toContain("0.0.0.0/0");
    expect(deployment).toContain("::/0");
    expect(deployment).not.toContain('`config.trustProxy` vaut `"1"` par défaut');
  });
});

describe("sauvegarde planifiée et documentation P2", () => {
  it("fournit un planificateur de sauvegarde robuste pour Compose", () => {
    const scheduler = read("scripts/backup-scheduler.js");
    expect(scheduler).toContain('path.join(__dirname, "backup-database.js")');
    expect(scheduler).toContain("BACKUP_INTERVAL_HOURS");
    expect(scheduler).toContain("BACKUP_RETRY_MINUTES");
    expect(scheduler).toContain("SIGTERM");
    expect(scheduler).toContain("SIGINT");
  });

  it("aligne docs/installation.md sur les fichiers d'environnement Compose", () => {
    const doc = read("docs/installation.md");
    expect(doc).toContain("cp .env.caddy.example .env.caddy");
    expect(doc).toContain("chmod 600 .env.production .env.caddy");
    expect(doc).toContain(
      "docker compose --env-file .env.production --env-file .env.caddy --profile tls up -d --build",
    );
    expect(doc).toContain("CADDY_CONFIG=Caddyfile.internal");
    expect(doc).not.toContain("docker compose --profile tls up -d --build");
  });

  it("documente la CSP, le rate limiting, la checklist publique et TRUST_PROXY", () => {
    const security = read("docs/security.md");
    for (const expected of [
      "https://api.coingecko.com",
      "https://api.binance.com",
      "https://api.frankfurter.app",
      "https://assets.coingecko.com",
      "https://coin-images.coingecko.com",
      "https://enablebanking.com",
      "https://i.seadn.io",
      "BASIC_AUTH_MAX_FAILURES",
      "caddy-ratelimit",
    ]) {
      expect(security, `docs/security.md ${expected}`).toContain(expected);
    }

    const deployment = read("docs/deployment.md");
    for (const expected of [
      "Check-list avant exposition publique",
      "config.trustProxy",
      "app.kubernetes.io/component=controller",
      "status.podIP",
      "- [ ]",
      "BACKUP_INTERVAL_HOURS",
      "mage-caddy:2.10-ratelimit",
    ]) {
      expect(deployment, `docs/deployment.md ${expected}`).toContain(expected);
    }

    const configuration = read("docs/configuration.md");
    for (const expected of [
      "BASIC_AUTH_MAX_FAILURES",
      "BASIC_AUTH_FAILURE_WINDOW_MS",
      "BACKUP_INTERVAL_HOURS",
      "BACKUP_RETRY_MINUTES",
    ]) {
      expect(configuration, `docs/configuration.md ${expected}`).toContain(
        expected,
      );
    }

    const operations = read("docs/operations.md");
    expect(operations).toContain("service `backup`");
    expect(operations).toContain("backup-scheduler.js");
  });
});

describe("documentation TRUST_PROXY hôte et conteneur Docker", () => {
  it("distingue le mode hôte du mode conteneur, donne la passerelle et la vérification", () => {
    const deployment = read("docs/deployment.md");
    const configuration = read("docs/configuration.md");
    const security = read("docs/security.md");
    const troubleshooting = read("docs/troubleshooting.md");
    const compose = read("docker-compose.yml");
    const composeProd = read("docker-compose.prod.yml");

    for (const expected of [
      "Proxy sur l'hôte : mode hôte ou mode conteneur",
      "docker inspect -f",
      "NetworkSettings.Networks",
      "mage_proxy",
      "se termine par `mage_proxy`",
      "172.30.252.4",
      "ip_range: 172.30.252.4/30",
      "passerelle du réseau Docker",
      "pas `127.0.0.1`",
      "Journal d'audit",
      "strict-transport-security",
      "avertissement au démarrage",
    ]) {
      expect(deployment, `docs/deployment.md ${expected}`).toContain(expected);
    }
    expect(deployment).not.toContain("TRUST_PROXY=172.30.252.1");
    for (const obsolete of [
      "TRUST_PROXY=127.0.0.1` dans `.env.production` : Funnel joint",
      "TRUST_PROXY=127.0.0.1` (le tunnel joint",
      "TRUST_PROXY=127.0.0.1` (seul le proxy local",
      "et `TRUST_PROXY=127.0.0.1` indique que seul le",
    ]) {
      expect(deployment, `docs/deployment.md ne doit plus contenir ${obsolete}`)
        .not.toContain(obsolete);
    }

    for (const expected of [
      "Proxy sur l'hôte, avec ou sans Docker",
      "docker inspect -f",
      "se termine par `mage_proxy`",
      "172.30.252.4",
      "passerelle du réseau Docker",
      "pas `127.0.0.1`",
      "Journal d'audit",
      "strict-transport-security",
    ]) {
      expect(configuration, `docs/configuration.md ${expected}`).toContain(
        expected,
      );
    }
    expect(configuration).not.toContain("TRUST_PROXY=172.30.252.1");
    expect(configuration).not.toContain(
      "`TRUST_PROXY=127.0.0.1`\ndans `.env.production`",
    );
    expect(security).toContain("passerelle du réseau Docker");
    expect(security).not.toContain("(ou `127.0.0.1` s'il tourne sur l'hôte)");
    expect(troubleshooting).toContain("passerelle du réseau Docker");

    for (const [name, composeFile] of [
      ["docker-compose.yml", compose],
      ["docker-compose.prod.yml", composeProd],
    ]) {
      expect(composeFile, `${name} commentaire TRUST_PROXY`).toContain(
        "passerelle Docker",
      );
      expect(composeFile, `${name} commentaire obsolète`).not.toContain(
        "proxy tourne sur l'hôte (127.0.0.1)",
      );
    }
  });
});

describe("override Compose PWA iPhone sur Tailscale privé", () => {
  it("fournit un exemple qui retire HTTP Basic tout en gardant la connexion MAGE", () => {
    const override = read("docker-compose.override.example.yml");
    expect(override).toContain('REQUIRE_AUTH: "false"');
    expect(override).toContain('BASIC_AUTH_USER: ""');
    expect(override).toContain('BASIC_AUTH_PASSWORD: ""');
    expect(override).toContain("Tailscale Serve privé");
    expect(override).toContain("Funnel");
    const deployment = read("docs/deployment.md");
    expect(deployment).toContain("docker-compose.override.example.yml");
  });
});

describe("durcissement HTTP et documentation P3", () => {
  it("applique les timeouts Node et la politique de cache statique dans server.js", () => {
    const server = read("server.js");
    expect(server).toContain(
      'import { applyHttpTimeouts } from "./server/lib/httpTimeouts.js"',
    );
    expect(server).toContain("applyHttpTimeouts(server)");
    expect(server).toContain(
      'import { staticCacheControl } from "./server/lib/staticCache.js"',
    );
    expect(server).toContain('staticCacheControl("index.html"');
    expect(server).toContain("cacheControl: false");
  });

  it("documente toutes les exemptions Basic, la rotation des logs et les timeouts", () => {
    const security = read("docs/security.md");
    for (const expected of [
      "/api/mcp",
      "/api/oauth2/*",
      "/api/oidc/*",
      "/api/mage/auth/oidc/*",
      "/.well-known/*",
      "/api/mage/connections/enable-banking/callback",
      "OPTIONS",
      "Bearer",
      "PKCE",
      "mage_oidc_state",
      "read_header",
      "keepAliveTimeout",
      "immutable",
    ]) {
      expect(security, `docs/security.md ${expected}`).toContain(expected);
    }

    const operations = read("docs/operations.md");
    expect(operations).toContain("json-file");
    expect(operations).toContain("max-size: 10m");
    expect(operations).not.toContain(
      "configurez la rotation Docker si nécessaire",
    );

    const deployment = read("docs/deployment.md");
    expect(deployment).toContain("Cache-Control: no-cache");
    expect(deployment).toContain("immutable");
  });
});

describe("sauvegarde avant mise à jour (DOCK-07)", () => {
  it("automatise la sauvegarde avant mise à jour Compose", () => {
    const scriptPath = "scripts/compose-update.sh";
    expect(exists(scriptPath)).toBe(true);
    const script = read(scriptPath);
    for (const expected of [
      "set -euo pipefail",
      "--build",
      "--no-pull",
      "run --rm --no-deps -T backup",
      "node scripts/backup-database.js",
      "if [ ! -f \"$DATABASE_PATH\" ]",
      "Base absente ($DATABASE_PATH) : sauvegarde pré-upgrade ignorée.",
      "find \"$BACKUP_DIR\" -maxdepth 1 -type f -name \"mage-backup-*.db\" -mmin -60 -size +0c -print -quit",
      "Aucune sauvegarde récente et non vide dans $BACKUP_DIR",
      "Échec de la sauvegarde : mise à jour annulée.",
      "up_args=(up -d)",
      "up_args+=(--build)",
    ]) {
      expect(script, `scripts/compose-update.sh ${expected}`).toContain(expected);
    }
    const backupIndex = script.indexOf("compose run --rm --no-deps -T backup");
    const pullIndex = script.indexOf("\n  compose pull\n");
    const upIndex = script.indexOf('compose "${up_args[@]}"');
    expect(backupIndex).toBeGreaterThanOrEqual(0);
    expect(pullIndex).toBeGreaterThan(backupIndex);
    expect(upIndex).toBeGreaterThan(pullIndex);

    const pkg = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["db:check-backup"]).toBe(
      "node scripts/check-backup-freshness.js",
    );
    const freshness = read("scripts/check-backup-freshness.js");
    for (const expected of [
      "BACKUP_MAX_AGE_HOURS",
      "--max-age-hours",
      "mage-backup-*.db",
      "Sauvegarde trop ancienne",
      "Aucune sauvegarde trouvée",
      "Dernière sauvegarde vide",
    ]) {
      expect(freshness, `check-backup-freshness.js ${expected}`).toContain(
        expected,
      );
    }

    for (const [name, composeFile] of [
      ["docker-compose.yml", read("docker-compose.yml")],
      ["docker-compose.prod.yml", read("docker-compose.prod.yml")],
    ] as const) {
      expect(composeFile, `${name} commentaire mise à jour`).toContain(
        "scripts/compose-update.sh",
      );
      expect(composeFile).toContain("contrôle de");
    }
  });

  it("ajoute un hook Helm pre-upgrade de sauvegarde avec contrôle de fraîcheur", () => {
    const templatePath = "charts/mage/templates/backup-pre-upgrade.yaml";
    expect(exists(templatePath)).toBe(true);
    const hook = read(templatePath);
    for (const expected of [
      "backup.preUpgrade.enabled",
      "persistence.enabled",
      "kind: Job",
      '"helm.sh/hook": pre-upgrade',
      '"helm.sh/hook-delete-policy": before-hook-creation,hook-succeeded',
      'include "mage.image"',
      "node scripts/backup-database.js",
      "if [ ! -f \"$DATABASE_PATH\" ]",
      "Base absente",
      "mage-backup-*.db' -mmin -60 -size +0c -print -quit",
      "Aucune sauvegarde récente et non vide dans $BACKUP_DIR",
      "persistentVolumeClaim:",
      "automountServiceAccountToken: false",
      "podSecurityContext",
      "securityContext",
      "backup.resources",
      "app.kubernetes.io/component: backup-pre-upgrade",
    ]) {
      expect(hook, `hook ${expected}`).toContain(expected);
    }
    expect(hook).not.toContain("pre-install");

    const values = read("charts/mage/values.yaml");
    const backupSection = sectionBetween(values, "backup:", "\nextraVolumes:");
    expect(backupSection).toContain("preUpgrade:");
    expect(backupSection).toContain("enabled: true");
    expect(backupSection).toContain("activeDeadlineSeconds: 600");

    const ci = read(".github/workflows/ci.yml");
    for (const expected of [
      "Sauvegarde pré-upgrade Helm",
      "-mmin -60 -size +0c",
      "backup.preUpgrade.enabled=false",
      "persistence.enabled=false",
    ]) {
      expect(ci, `ci.yml ${expected}`).toContain(expected);
    }
  });

  it("documente les sauvegardes avant mise à jour en Compose et en Helm", () => {
    const operations = read("docs/operations.md");
    for (const expected of [
      "scripts/compose-update.sh --build",
      "scripts/compose-update.sh -f docker-compose.prod.yml",
      "find /app/data/backups -maxdepth 1 -type f -name 'mage-backup-*.db' -mmin -60 -size +0c",
      "Un `docker compose up -d` direct ne lance pas de sauvegarde",
      "hook `pre-upgrade`",
      "backup.preUpgrade.enabled=false",
      "Sauvegarde pré-upgrade opérationnelle",
    ]) {
      expect(operations, `docs/operations.md ${expected}`).toContain(expected);
    }

    const deployment = read("docs/deployment.md");
    for (const expected of [
      "scripts/compose-update.sh --build",
      "scripts/compose-update.sh -f docker-compose.prod.yml",
      "Un `docker compose up -d` direct ne lance pas de sauvegarde",
      "hook `pre-upgrade`",
      "fichier `mage-backup-*.db` non vide de moins d'une heure",
      "backup.preUpgrade.enabled=true",
      "backup.preUpgrade.enabled=false",
      "npm run db:check-backup",
    ]) {
      expect(deployment, `docs/deployment.md ${expected}`).toContain(expected);
    }

    const installation = read("docs/installation.md");
    expect(installation).toContain("scripts/compose-update.sh --build");
    expect(installation).toContain("npm run db:backup");

    const database = read("docs/database.md");
    expect(database).toContain("### Contrôle de fraîcheur");
    expect(database).toContain("npm run db:check-backup");
    expect(database).toContain("BACKUP_MAX_AGE_HOURS");

    const configuration = read("docs/configuration.md");
    expect(configuration).toContain("`BACKUP_MAX_AGE_HOURS`");

    const troubleshooting = read("docs/troubleshooting.md");
    expect(troubleshooting).toContain("La sauvegarde avant mise à jour échoue");
    expect(troubleshooting).toContain("<release>-backup-pre-upgrade");

    const readme = read("README.md");
    expect(readme).toContain("scripts/compose-update.sh");
    expect(readme).toContain("db:check-backup");
  });
});
