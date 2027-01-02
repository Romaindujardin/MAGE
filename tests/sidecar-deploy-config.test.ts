import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relativePath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

const composeSection = (content: string, service: string) => {
  const start = content.indexOf(`  ${service}:`);
  if (start < 0) return "";
  const rest = content.slice(start);
  const next = rest.slice(1).search(/\n(?: {2})?[a-z0-9-]+:/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

describe("configuration de déploiement des sidecars", () => {
  it("déclare les trois services sidecars isolés dans Compose", () => {
    const compose = read("docker-compose.yml");
    for (const bank of ["bnp", "fortuneo", "bourso"]) {
      const service = composeSection(compose, `sidecar-${bank}`);
      expect(service, `service sidecar-${bank}`).toContain(
        `dockerfile: sidecars/${bank}/Dockerfile`,
      );
      expect(service).toContain(`profiles: ["sidecar-${bank}"]`);
      expect(service).toContain(`SIDECAR_BANK: ${bank}`);
      expect(service).toContain(
        `SIDECAR_API_KEY: \${${bank.toUpperCase()}_SIDECAR_API_KEY:-}`,
      );
      expect(service).toContain("read_only: true");
      expect(service).toContain("- /tmp");
      expect(service).toContain("security_opt:\n      - no-new-privileges:true");
      expect(service).toContain("cap_drop:\n      - ALL");
      expect(service).toContain("mem_limit:");
      expect(service).toContain("cpus:");
      expect(service).toContain("pids_limit:");
      expect(service).toContain(`- sidecar_${bank}`);
      expect(service).toContain("/health");
      expect(service).not.toMatch(/^\s+ports:/m);
      expect(service).not.toContain("mage_proxy");
    }
    const app = composeSection(compose, "app");
    expect(app).toContain("- mage_proxy");
    expect(app).toContain(
      '- "127.0.0.1:${MAGE_HOST_PORT:-3001}:3001"',
    );
    for (const bank of ["bnp", "fortuneo", "bourso"]) {
      expect(app).toContain(`- sidecar_${bank}`);
      expect(compose).toContain(`  sidecar_${bank}:\n    driver: bridge`);
    }
  });

  it("publie des images GHCR surchargeables en production", () => {
    const prod = read("docker-compose.prod.yml");
    expect(prod).toContain('- "127.0.0.1:${MAGE_HOST_PORT:-3001}:3001"');
    for (const bank of ["bnp", "fortuneo", "bourso"]) {
      const service = composeSection(prod, `sidecar-${bank}`);
      expect(service).toContain(
        `image: \${MAGE_SIDECAR_${bank.toUpperCase()}_IMAGE:-ghcr.io/romaindujardin/mage-sidecar-${bank}:latest}`,
      );
      expect(service).toContain(`profiles: ["sidecar-${bank}"]`);
      expect(service).toContain(
        `SIDECAR_API_KEY: \${${bank.toUpperCase()}_SIDECAR_API_KEY:-}`,
      );
      expect(service).not.toMatch(/^\s+ports:/m);
      expect(service).not.toContain("mage_proxy");
    }
  });

  it("épingle les bases et les CLI dans des images non-root avec healthcheck", () => {
    const expected = {
      bnp: [
        "git+https://github.com/Romaindujardin/bnp-cli.git@7917206a6ffcb35725fede9f74aafee596cb4d86",
        "pipx inject bnp-cli curl-cffi",
      ],
      fortuneo: [
        "fortuneo-sidecar",
        "git+https://github.com/Romaindujardin/fortuneo-cli.git@60180b7f5a6a3f9245228aed1400a3a28d3af086",
      ],
      bourso: ["80c3dfc7a1b1688b32fc526d939fd2413f92072a", "bourso-api.git"],
    } as const;
    for (const bank of ["bnp", "fortuneo", "bourso"] as const) {
      const dockerfile = read(`deploy/sidecars/${bank}/Dockerfile`);
      expect(dockerfile).toContain(
        "python:3.12-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76",
      );
      expect(dockerfile).toContain("USER 10001:10001");
      expect(dockerfile).toContain("HEALTHCHECK");
      expect(dockerfile).toContain("/health");
      expect(dockerfile).toContain("tini");
      expect(dockerfile).not.toContain("SIDECAR_API_KEY=");
      for (const needle of expected[bank]) {
        expect(dockerfile).toContain(needle);
      }
    }
    const bourso = read("deploy/sidecars/bourso/Dockerfile");
    expect(bourso).toContain(
      "rust:1-bookworm@sha256:2c873f08f668851095c2df73442a1a3097ba696d5a3ad46b05b52b69cf6b2e19",
    );
  });

  it("vérifie le pont HTTP : clé comparée en temps constant et absence de clé par défaut", () => {
    const bridge = read("deploy/sidecars/bridge/server.py");
    expect(bridge).toContain("hmac.compare_digest");
    expect(bridge).toContain("SIDECAR_API_KEY");
    expect(bridge).toContain("au moins 32 caractères");
    expect(bridge).toContain("def redact_value");
    expect(bridge).toContain("MAX_CONCURRENT_JOBS");
    expect(bridge).toContain("QR code");
    expect(bridge).not.toContain("SIDECAR_API_KEY=");
  });

  it("documente les variables, profils et modes dans les exemples et la documentation", () => {
    const envExample = read(".env.example");
    const envProdExample = read(".env.production.example");
    const deployment = read("docs/deployment.md");
    const configuration = read("docs/configuration.md");
    const security = read("docs/security.md");
    for (const bank of ["BNP", "FORTUNEO", "BOURSO"]) {
      for (const source of [envExample, envProdExample, deployment, configuration]) {
        expect(source).toContain(`${bank}_SIDECAR_URL`);
        expect(source).toContain(`${bank}_SIDECAR_API_KEY`);
      }
    }
    for (const bank of ["bnp", "fortuneo", "bourso"]) {
      expect(deployment).toContain(`sidecar-${bank}`);
      expect(security).toContain(`sidecar_${bank}`);
    }
    expect(deployment).toContain("pipx inject bnp-cli curl-cffi");
    expect(security).toContain("no-new-privileges");
    expect(configuration).toContain("Une URL définie sans clé");
  });

  it("construit, teste et publie les trois images sidecars en CI", () => {
    const ci = read(".github/workflows/ci.yml");
    for (const bank of ["bnp", "fortuneo", "bourso"]) {
      expect(ci).toContain(`file: deploy/sidecars/${bank}/Dockerfile`);
      expect(ci).toContain(`tags: mage-sidecar-${bank}:ci`);
    }
    expect(ci).toContain("Smoke tests des sidecars");
    expect(ci).toContain('test "$status" = "401"');
    const publish = read(".github/workflows/docker-publish.yml");
    expect(publish).toContain("publish-sidecars:");
    expect(publish).toContain("bank: [bnp, fortuneo, bourso]");
    expect(publish).toContain("mage-sidecar-${{ matrix.bank }}");
    expect(publish).toContain("platforms: linux/amd64,linux/arm64");
  });
});
