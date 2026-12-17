// La suppression d'un profil ne doit pas casser la chaîne d'audit des autres
// profils : les entrées restantes sont re-chaînées.
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import path from "node:path";
import os from "node:os";
import { initializeMageSchema } from "../server/db/mageSchema.js";
import { setUserPassword } from "../server/services/authService.js";
import { logAudit, verifyAuditChain } from "../server/services/auditService.js";
import { deleteUserData } from "../server/services/userDataService.js";

const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

describe("chaîne d'audit après suppression d'un profil", () => {
  it("supprime les entrées du profil et conserve une chaîne valide pour les autres", () => {
    const db = new Database(":memory:");
    try {
      initializeMageSchema(db);
      const alice = `AuditAlice_${suffix}`;
      const bob = `AuditBob_${suffix}`;
      setUserPassword(db, alice, `Alice-Password-${suffix}-123!`);
      setUserPassword(db, bob, `Bob-Password-${suffix}-123!`);
      logAudit(db, { username: alice, action: "auth.login", status: "success" });
      logAudit(db, { username: bob, action: "auth.login", status: "success" });
      logAudit(db, { username: alice, action: "auth.logout", status: "success" });
      logAudit(db, { username: bob, action: "auth.logout", status: "success" });
      expect(verifyAuditChain(db)).toBe(true);

      deleteUserData(db, alice, {
        backupDir: path.join(os.tmpdir(), `mage-audit-chain-${suffix}`),
      });

      const aliceRows = db
        .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE username = ?")
        .get(alice) as { count: number };
      expect(aliceRows.count).toBe(0);
      const bobRows = db
        .prepare("SELECT COUNT(*) AS count FROM audit_log WHERE username = ?")
        .get(bob) as { count: number };
      expect(bobRows.count).toBe(2);
      expect(verifyAuditChain(db)).toBe(true);
    } finally {
      db.close();
    }
  });
});
