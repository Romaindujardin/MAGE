import "./shims";
import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import {
  setUserPassword,
  verifyUserPassword,
  changeUserPassword,
  hasUserPassword,
  hashPassword,
  generateSalt,
  compareTimingSafe,
} from "../server/services/authService.js";
import {
  resolveSetupAuth,
  setupTokenMatches,
  SETUP_TOKEN_MIN_LENGTH,
} from "../server/lib/setupAuth.js";
import { apiJson, postJson } from "./helpers";
import { TEST_SERVER } from "./shims";

const setupHeaders = { "X-Setup-Token": TEST_SERVER.setupToken };

describe("authService — sécurité des mots de passe", () => {
  it("génère des sels uniques et des hashs scrypt reproductibles avec le même sel", () => {
    const salt1 = generateSalt();
    const salt2 = generateSalt();
    expect(salt1).not.toBe(salt2);

    const hashA = hashPassword("secret123", salt1);
    const hashB = hashPassword("secret123", salt1);
    const hashC = hashPassword("secret123", salt2);

    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(hashC);
    expect(compareTimingSafe(hashA, hashB)).toBe(true);
    expect(compareTimingSafe(hashA, hashC)).toBe(false);
  });

  it("gère le cycle de vie complet en base SQLite (setup, verify, change-password)", () => {
    const db = new Database(":memory:");
    initializeMageSchema(db);

    const user = "RomainTest";
    expect(hasUserPassword(db, user)).toBe(false);

    // Tentative de vérification sur utilisateur sans mot de passe -> faux (timing equalized)
    expect(verifyUserPassword(db, user, "anypassword")).toBe(false);

    // Rejet des mots de passe trop courts
    expect(() => setUserPassword(db, user, "123")).toThrow();

    // Définition du mot de passe initial
    const setupResult = setUserPassword(db, user, "monSuperMotDePasse123!");
    expect(setupResult.success).toBe(true);
    expect(hasUserPassword(db, user)).toBe(true);

    // Interdiction d'écraser via setup (doit utiliser changeUserPassword)
    expect(() => setUserPassword(db, user, "nouveauMdp")).toThrow();

    // Vérification réussie et échouée
    expect(verifyUserPassword(db, user, "monSuperMotDePasse123!")).toBe(true);
    expect(verifyUserPassword(db, user, "mauvaisMdp")).toBe(false);
    // Une entrée démesurée est rejetée sans tenter de scrypt sur des Mo de données.
    expect(verifyUserPassword(db, user, "x".repeat(100_000))).toBe(false);

    // Changement de mot de passe avec mauvais mot de passe actuel -> échec
    expect(() =>
      changeUserPassword(db, user, "mauvaisActuel", "nouveauSecret456!"),
    ).toThrow(/incorrect/i);

    // Changement de mot de passe réussi
    const changeResult = changeUserPassword(
      db,
      user,
      "monSuperMotDePasse123!",
      "nouveauSecret456!",
    );
    expect(changeResult.success).toBe(true);

    // L'ancien ne marche plus, le nouveau marche
    expect(verifyUserPassword(db, user, "monSuperMotDePasse123!")).toBe(false);
    expect(verifyUserPassword(db, user, "nouveauSecret456!")).toBe(true);
  });
});

describe("protection de l'initialisation", () => {
  const token = "un-jeton-de-test-suffisamment-long";

  it("génère un code d'installation quand AUTH_SETUP_TOKEN n'est pas défini", () => {
    const config = resolveSetupAuth({ NODE_ENV: "production" });
    expect(config.enabled).toBe(true);
    expect(config.required).toBe(true);
    expect(config.configured).toBe(false);
    expect(config.valid).toBe(true);
    expect(config.source).toBe("generated");
    expect(config.token.length).toBeGreaterThanOrEqual(12);
  });

  it("génère un code différent à chaque démarrage", () => {
    const first = resolveSetupAuth({ NODE_ENV: "development" });
    const second = resolveSetupAuth({ NODE_ENV: "development" });
    expect(first.token).not.toBe(second.token);
  });

  it("utilise AUTH_SETUP_TOKEN quand il est assez long", () => {
    const config = resolveSetupAuth({
      NODE_ENV: "production",
      AUTH_SETUP_TOKEN: token,
    });
    expect(config.enabled).toBe(true);
    expect(config.required).toBe(true);
    expect(config.valid).toBe(true);
    expect(config.configured).toBe(true);
    expect(config.source).toBe("env");
    expect(config.token).toBe(token);
  });

  it("signale un jeton trop court et génère un code temporaire", () => {
    const config = resolveSetupAuth({
      NODE_ENV: "production",
      AUTH_SETUP_TOKEN: "court",
    });
    expect(config.valid).toBe(false);
    expect(config.configured).toBe(true);
    expect(config.warning).toBeTruthy();
    expect(config.token.length).toBeGreaterThanOrEqual(12);
    expect(SETUP_TOKEN_MIN_LENGTH).toBeGreaterThan(8);
  });

  it("compare les jetons en temps constant, y compris de longueurs différentes", () => {
    expect(setupTokenMatches(token, token)).toBe(true);
    expect(setupTokenMatches("mauvais-jeton", token)).toBe(false);
    expect(setupTokenMatches("", token)).toBe(false);
    expect(setupTokenMatches(token, "")).toBe(false);
    expect(() => setupTokenMatches("x", token)).not.toThrow();
  });
});

describe("API HTTP /api/mage/auth", () => {
  const testUser = `AuthUser_${Date.now()}`;

  it("gère /auth/status, /auth/setup, /auth/verify et /auth/change-password", async () => {
    // 1. Status avant setup
    const statusBefore = await apiJson<{ username: string; hasPassword: boolean }>(
      `/mage/auth/status?username=${testUser}`,
    );
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.hasPassword).toBe(false);

    // 2. Setup mot de passe
    const setupRes = await postJson(
      "/mage/auth/setup",
      {
        username: testUser,
        password: "InitialPassword123!",
      },
      setupHeaders,
    );
    expect(setupRes.status).toBe(201);

    // 3. Status après setup
    const statusAfter = await apiJson<{ username: string; hasPassword: boolean }>(
      `/mage/auth/status?username=${testUser}`,
    );
    expect(statusAfter.status).toBe(200);
    expect(statusAfter.body.hasPassword).toBe(true);

    // 4. Verify avec mot de passe incorrect (401)
    const verifyWrong = await postJson("/mage/auth/verify", {
      username: testUser,
      password: "WrongPassword",
    });
    expect(verifyWrong.status).toBe(401);

    // 5. Verify avec bon mot de passe (200)
    const verifyOk = await postJson("/mage/auth/verify", {
      username: testUser,
      password: "InitialPassword123!",
    });
    expect(verifyOk.status).toBe(200);

    // 6. Change-password avec mauvais mot de passe actuel (401)
    const changeWrong = await postJson("/mage/auth/change-password", {
      username: testUser,
      currentPassword: "FauxPassword",
      newPassword: "BrandNewPassword789!",
    });
    expect(changeWrong.status).toBe(401);

    // 7. Change-password réussi (200)
    const changeOk = await postJson("/mage/auth/change-password", {
      username: testUser,
      currentPassword: "InitialPassword123!",
      newPassword: "BrandNewPassword789!",
    });
    expect(changeOk.status).toBe(200);

    // 8. Nouveau mot de passe vérifié
    const verifyNew = await postJson("/mage/auth/verify", {
      username: testUser,
      password: "BrandNewPassword789!",
    });
    expect(verifyNew.status).toBe(200);
  });

  it("garantit un cloisonnement strict : le mot de passe d'un utilisateur ne déverrouille jamais un autre utilisateur", async () => {
    const userA = `UserA_${Date.now()}`;
    const userB = `UserB_${Date.now()}`;

    // Créer userA avec mot de passe A
    await postJson(
      "/mage/auth/setup",
      {
        username: userA,
        password: "PasswordUserA123!",
      },
      setupHeaders,
    );

    // Créer userB avec mot de passe B
    await postJson(
      "/mage/auth/setup",
      {
        username: userB,
        password: "PasswordUserB456!",
      },
      setupHeaders,
    );

    // Tenter de déverrouiller userB avec le mot de passe de userA -> doit être rejeté (401)
    const crossVerify = await postJson("/mage/auth/verify", {
      username: userB,
      password: "PasswordUserA123!",
    });
    expect(crossVerify.status).toBe(401);

    // Déverrouiller userB avec le bon mot de passe -> 200
    const correctVerify = await postJson("/mage/auth/verify", {
      username: userB,
      password: "PasswordUserB456!",
    });
    expect(correctVerify.status).toBe(200);
    const body = await correctVerify.json();
    expect(body.success).toBe(true);
    expect(body.username).toBe(userB);
  });
});
