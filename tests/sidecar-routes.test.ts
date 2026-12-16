import "./shims";
import { describe, expect, it } from "vitest";
import { apiJson, apiWithoutSession, postJson } from "./helpers";

describe("Sidecar BNP/Fortuneo routes", () => {
  it("protège les statuts sidecar par une session", async () => {
    const bnp = await apiWithoutSession("/mage/sidecar/bnp/status");
    expect(bnp.status).toBe(401);
    const fortuneo = await apiWithoutSession(
      "/mage/sidecar/fortuneo/status",
    );
    expect(fortuneo.status).toBe(401);
    const bourso = await apiWithoutSession(
      "/mage/sidecar/bourso/status",
    );
    expect(bourso.status).toBe(401);
  });

  it("expose un statut Bourso sans identifiant ni mot de passe", async () => {
    const { status, body } = await apiJson<Record<string, unknown>>(
      "/mage/sidecar/bourso/status",
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({
      passwordRequired: true,
      customerIdSaved: false,
    });
    expect(body).not.toHaveProperty("customerId");
    expect(body).not.toHaveProperty("password");
    expect(JSON.stringify(body)).not.toContain("boursoPassword");
  });

  it("refuse une synchronisation Bourso sans mot de passe", async () => {
    const res = await postJson("/mage/sidecar/bourso/sync", {
      user_id: `BoursoRoute_${Date.now()}`,
      customerId: "12345678",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("PASSWORD_REQUIRED");
  });

  it("limite les tentatives d'identifiants Bourso par profil", async () => {
    const user = `BoursoRate_${Date.now()}`;
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const res = await postJson("/mage/sidecar/bourso/connect", {
        user_id: user,
        customerId: "12345678",
      });
      statuses.push(res.status);
    }
    expect(statuses.every((status) => status === 400)).toBe(true);

    const limited = await postJson("/mage/sidecar/bourso/connect", {
      user_id: user,
      customerId: "12345678",
    });
    expect(limited.status).toBe(429);
  });

  it("renvoie 404 pour un job Bourso inconnu", async () => {
    const { status, body } = await apiJson<{ code?: string }>(
      "/mage/sidecar/bourso/jobs/job-inconnu",
    );
    expect(status).toBe(404);
    expect(body.code).toBe("JOB_NOT_FOUND");
  });

  it("expose un statut BNP sans identifiant ni code secret", async () => {
    const { status, body } = await apiJson<Record<string, unknown>>(
      "/mage/sidecar/bnp/status",
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({
      passwordRequired: true,
      mfa: "file-broker",
    });
    expect(body).not.toHaveProperty("password");
    expect(body).not.toHaveProperty("customerId");
    expect(JSON.stringify(body)).not.toContain("bnpPassword");
  });

  it("expose un statut Fortuneo sans mot de passe", async () => {
    const { status, body } = await apiJson<Record<string, unknown>>(
      "/mage/sidecar/fortuneo/status",
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({
      passwordRequired: true,
      otpSupported: true,
      otp: "file-broker",
    });
    expect(body).not.toHaveProperty("password");
    expect(JSON.stringify(body)).not.toContain("fortuneoPassword");
  });

  it("refuse une synchronisation BNP sans numéro client", async () => {
    const res = await postJson("/mage/sidecar/bnp/connect", {
      user_id: `BnpRoute_${Date.now()}`,
      password: "123456",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("CUSTOMER_ID_REQUIRED");
  });

  it("refuse un code secret BNP invalide avant de lancer un job", async () => {
    const res = await postJson("/mage/sidecar/bnp/connect", {
      user_id: `BnpRoute_${Date.now()}`,
      customerId: "12345678",
      password: "abc",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("INVALID_PASSWORD");
  });

  it("refuse une synchronisation Fortuneo sans mot de passe", async () => {
    const res = await postJson("/mage/sidecar/fortuneo/sync", {
      user_id: `FortuneoRoute_${Date.now()}`,
      login: "identifiant",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("PASSWORD_REQUIRED");
  });

  it("renvoie 404 pour un job BNP inconnu", async () => {
    const { status, body } = await apiJson<{ code?: string }>(
      "/mage/sidecar/bnp/jobs/job-inconnu",
    );
    expect(status).toBe(404);
    expect(body.code).toBe("JOB_NOT_FOUND");
  });

  it("renvoie 404 pour un job Fortuneo inconnu", async () => {
    const { status, body } = await apiJson<{ code?: string }>(
      "/mage/sidecar/fortuneo/jobs/job-inconnu",
    );
    expect(status).toBe(404);
    expect(body.code).toBe("JOB_NOT_FOUND");
  });
});
