// Contrat CLI de scripts/prepare-docker-data.js : copie cohérente de la base
// locale vers data/mage.db pour Docker, contrôles d'intégrité et protection
// contre l'écrasement d'une base existante.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  createMageDatabase,
  fileMode,
  makeTempDir,
  readMarker,
  runCli,
} from "./helpers";

const SCRIPT = "scripts/prepare-docker-data.js";

const countAccounts = (dbPath: string): number => {
  const db = new Database(dbPath, { readonly: true });
  try {
    return (db.prepare("SELECT COUNT(*) AS n FROM accounts").get() as { n: number }).n;
  } finally {
    db.close();
  }
};

describe("CLI prepare-docker-data", () => {
  it("copie la base locale avec contrôles d'intégrité et permissions privées", () => {
    const dir = makeTempDir("docker-ok");
    const source = path.join(dir, "mage.db");
    const destination = path.join(dir, "data", "mage.db");
    createMageDatabase(source, { marker: "docker-source", withAccount: true });
    const sourceBytes = fs.readFileSync(source);

    const result = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Copie vérifiée");
    expect(result.stdout).toContain("accounts: 1");
    expect(result.stdout).toContain("Base Docker prête");
    expect(result.stdout).toContain("data/.mage-secret");
    expect(fs.existsSync(destination)).toBe(true);
    expect(fileMode(destination)).toBe(0o600);
    expect(fileMode(path.dirname(destination))).toBe(0o700);
    expect(countAccounts(destination)).toBe(1);
    expect(readMarker(destination)).toBe("docker-source");
    expect(fs.existsSync(`${destination}-wal`)).toBe(false);
    expect(fs.existsSync(`${destination}-shm`)).toBe(false);
    // La source n'est jamais modifiée.
    expect(fs.readFileSync(source).equals(sourceBytes)).toBe(true);
  });

  it("refuse une source absente, vide ou identique à la destination", () => {
    const dir = makeTempDir("docker-source-errors");
    const destination = path.join(dir, "data", "mage.db");
    const missing = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: path.join(dir, "absent.db"),
      DOCKER_DATABASE_PATH: destination,
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Base source introuvable");

    const empty = path.join(dir, "vide.db");
    fs.writeFileSync(empty, "");
    const emptyResult = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: empty,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(emptyResult.status).toBe(1);
    expect(emptyResult.stderr).toContain("La base source est vide");

    createMageDatabase(empty, { marker: "meme-chemin" });
    const same = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: empty,
      DOCKER_DATABASE_PATH: empty,
    });
    expect(same.status).toBe(1);
    expect(same.stderr).toContain("identiques");
  });

  it("refuse d'écraser une base Docker non vide sans --force", () => {
    const dir = makeTempDir("docker-existing");
    const source = path.join(dir, "mage.db");
    const destination = path.join(dir, "data", "mage.db");
    createMageDatabase(source, { marker: "nouvelle-source", withAccount: true });
    createMageDatabase(destination, { marker: "ancienne-docker" });

    const refused = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("existe déjà");
    expect(refused.stderr).toContain("--force");
    expect(readMarker(destination)).toBe("ancienne-docker");

    const forced = runCli(SCRIPT, ["--force"], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(forced.status).toBe(0);
    expect(readMarker(destination)).toBe("nouvelle-source");
    expect(countAccounts(destination)).toBe(1);
  });

  it("accepte d'écraser une destination vide et nettoie les anciens -wal/-shm", () => {
    const dir = makeTempDir("docker-empty-dest");
    const source = path.join(dir, "mage.db");
    const destination = path.join(dir, "data", "mage.db");
    createMageDatabase(source, { marker: "source-vide-dest" });
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, "");

    const result = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(result.status).toBe(0);
    expect(readMarker(destination)).toBe("source-vide-dest");

    // Une destination vide (0 octet) avec des annexes WAL/SHM doit être
    // refusée sans --force, car un serveur utilise probablement la base.
    fs.writeFileSync(destination, "");
    const wal = `${destination}-wal`;
    const shm = `${destination}-shm`;
    fs.writeFileSync(wal, "wal");
    fs.writeFileSync(shm, "shm");
    const refused = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("fichiers -wal/-shm");
    const forced = runCli(SCRIPT, ["--force"], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(forced.status).toBe(0);
    expect(fs.existsSync(wal)).toBe(false);
    expect(fs.existsSync(shm)).toBe(false);
  });

  it("refuse une source SQLite sans les tables MAGE requises", () => {
    const dir = makeTempDir("docker-invalid");
    const source = path.join(dir, "invalide.db");
    const destination = path.join(dir, "data", "mage.db");
    const db = new Database(source);
    try {
      db.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY)");
    } finally {
      db.close();
    }
    const result = runCli(SCRIPT, [], {
      SOURCE_DATABASE_PATH: source,
      DOCKER_DATABASE_PATH: destination,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("ne contient pas la table");
  });
});
