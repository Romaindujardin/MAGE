// Vérifications statiques de la chaîne qualité : CI multi-jobs, tests e2e,
// chart Helm, CodeQL, Dependabot et publication GHCR/Helm.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relativePath: string): string =>
  fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
const exists = (relativePath: string): boolean =>
  fs.existsSync(path.join(REPO_ROOT, relativePath));

describe("workflow CI", () => {
  const ci = read(".github/workflows/ci.yml");

  it("déclenche la CI sur push, tags, pull request et lancement manuel", () => {
    expect(ci).toContain("push:");
    expect(ci).toContain("branches: [main]");
    expect(ci).toContain('tags: ["v*"]');
    expect(ci).toContain("pull_request:");
    expect(ci).toContain("workflow_dispatch:");
    expect(ci).toContain("cancel-in-progress: true");
  });

  it("exécute les vérifications de qualité et tous les tests", () => {
    for (const expected of [
      "npm ci",
      "npm run type-check",
      "npm run type-check:tests",
      "npm run lint",
      "npm test",
      "npm run test:coverage:frontend",
      "npm run build",
      "npm audit --omit=dev",
      "docker compose -f docker-compose.yml config",
      "docker compose -f docker-compose.prod.yml config",
    ]) {
      expect(ci).toContain(expected);
    }
  });

  it("lance les tests e2e Playwright avec Chromium et publie le rapport en cas d'échec", () => {
    for (const expected of [
      "npx playwright install --with-deps chromium",
      "npm run test:e2e",
      "actions/upload-artifact@v4",
      "playwright-report",
      "if: failure()",
    ]) {
      expect(ci).toContain(expected);
    }
  });

  it("vérifie le chart Helm avec lint, template et package", () => {
    for (const expected of [
      "azure/setup-helm@v4",
      "helm lint charts/mage --strict",
      "helm template mage charts/mage",
      "helm package charts/mage",
      "mage-${{ steps.chart.outputs.version }}.tgz",
      "kind: Ingress",
      "kind: CronJob",
      "config.trustProxy",
      "Refus d'un trustProxy absent ou invalide",
      "ingress.enabled=true sans config.trustProxy doit échouer",
      "Sauvegarde pré-upgrade Helm",
      "-mmin -60 -size +0c",
      "backup.preUpgrade.enabled=false",
    ]) {
      expect(ci).toContain(expected);
    }
  });

  it("construit l'image Docker et exécute un smoke test du conteneur", () => {
    for (const expected of [
      "docker/build-push-action@v6",
      "push: false",
      "load: true",
      "tags: mage:ci",
      "docker run -d --name mage-ci",
      "http://127.0.0.1:3001/api/health",
      "docker logs mage-ci",
    ]) {
      expect(ci).toContain(expected);
    }
  });

  it("agrège les jobs dans un statut CI OK", () => {
    expect(ci).toContain("ci-ok:");
    expect(ci).toContain("needs: [quality, e2e, helm, docker]");
    expect(ci).toContain("if: always()");
    expect(ci).toContain("contains(needs.*.result, 'failure')");
  });

  it("ne lance la publication GHCR et Helm qu'après le succès de ci-ok", () => {
    expect(ci).toContain("publish:");
    expect(ci).toContain("needs: ci-ok");
    expect(ci).toContain("uses: ./.github/workflows/docker-publish.yml");
    expect(ci).toContain("packages: write");
  });
});

describe("CodeQL", () => {
  const codeql = read(".github/workflows/codeql.yml");

  it("analyse JavaScript/TypeScript avec les requêtes de sécurité étendues", () => {
    for (const expected of [
      "github/codeql-action/init@v3",
      "github/codeql-action/analyze@v3",
      "languages: javascript-typescript",
      "queries: security-extended",
      "security-events: write",
    ]) {
      expect(codeql).toContain(expected);
    }
  });

  it("s'exécute sur push, pull request, planification et lancement manuel", () => {
    expect(codeql).toContain("push:");
    expect(codeql).toContain("pull_request:");
    expect(codeql).toContain("schedule:");
    expect(codeql).toContain("cron:");
    expect(codeql).toContain("workflow_dispatch:");
  });
});

describe("Dependabot", () => {
  const dependabot = read(".github/dependabot.yml");

  it("surveille npm, GitHub Actions, Docker et Docker Compose", () => {
    expect(dependabot).toContain("version: 2");
    for (const ecosystem of ["npm", "github-actions", "docker", "docker-compose"]) {
      expect(dependabot).toContain(`package-ecosystem: ${ecosystem}`);
    }
    expect(dependabot).toContain("interval: weekly");
    expect(dependabot).toContain("production-dependencies:");
    expect(dependabot).toContain("development-dependencies:");
  });
});

describe("publication GHCR et Helm", () => {
  const ci = read(".github/workflows/ci.yml");
  const publish = read(".github/workflows/docker-publish.yml");

  it("publie l'image multi-arch sur GHCR via un workflow réutilisable", () => {
    expect(ci).toContain("uses: ./.github/workflows/docker-publish.yml");
    expect(ci).toContain("needs: ci-ok");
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

  it("publie le chart Helm sur GHCR OCI pour les tags de version", () => {
    for (const expected of [
      "helm:",
      "if: startsWith(github.ref, 'refs/tags/v')",
      "needs: publish",
      "azure/setup-helm@v4",
      "helm lint charts/mage --strict",
      "helm package charts/mage",
      "helm registry login ghcr.io",
      "helm push dist/helm/mage-*.tgz",
      "oci://ghcr.io/",
    ]) {
      expect(publish).toContain(expected);
    }
    expect(ci).toContain("github.ref == 'refs/heads/main'");
    expect(ci).toContain("startsWith(github.ref, 'refs/tags/v')");
  });
});

describe("scripts et configuration des tests", () => {
  const pkg = JSON.parse(read("package.json")) as {
    scripts: Record<string, string>;
  };

  it("expose des scripts distincts pour unitaires, frontend, e2e et couverture", () => {
    expect(pkg.scripts.test).toBe("npm run test:unit && npm run test:frontend");
    expect(pkg.scripts["test:unit"]).toBe("vitest run");
    expect(pkg.scripts["type-check:tests"]).toBe(
      "tsc --noEmit -p tsconfig.tests.json",
    );
    expect(pkg.scripts["test:frontend"]).toBe(
      "vitest run -c vitest.frontend.config.ts",
    );
    expect(pkg.scripts["test:e2e"]).toBe("playwright test");
    expect(pkg.scripts["test:all"]).toBe("npm run test && npm run test:e2e");
    expect(pkg.scripts["test:coverage:frontend"]).toContain("--coverage");
  });

  it("fournit les configurations Vitest frontend et Playwright", () => {
    const frontend = read("vitest.frontend.config.ts");
    expect(frontend).toContain('environment: "jsdom"');
    expect(frontend).toContain("tests/frontend/**/*.test.{ts,tsx}");
    expect(frontend).toContain("tests/frontend/setup.ts");
    expect(frontend).toContain("all: true");
    expect(exists("tsconfig.tests.json")).toBe(true);
    expect(frontend).toContain("lines: 80");
    expect(frontend).toContain("branches: 75");
    expect(frontend).toContain("functions: 70");

    const playwright = read("playwright.config.ts");
    expect(playwright).toContain('testDir: "./tests/e2e"');
    expect(playwright).toContain("workers: 1");
    expect(playwright).toContain("webServer:");
    expect(playwright).toContain("./tests/e2e/constants");
    expect(playwright).toContain("E2E_PORT");
  });

  it("regroupe les suites de tests par niveau", () => {
    for (const dir of [
      "tests/frontend",
      "tests/e2e",
      "tests/cli",
      "tests/contract",
      "tests/sidecar",
    ]) {
      expect(exists(dir), dir).toBe(true);
    }
    expect(exists("tests/contract/goldens")).toBe(true);
  });
});
