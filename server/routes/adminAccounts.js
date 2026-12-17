// Espace d'administration des comptes MAGE (étape 2).
// Monté sous /api/mage/admin : toutes les routes exigent une session active
// avec le rôle admin, vérifié en base (jamais par variable d'environnement).

import express from "express";
import { HttpError, asyncHandler } from "../lib/validate.js";
import { validateUsername } from "../services/authService.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import { hasEnabledTotp } from "../services/twoFactorService.js";
import { deleteUserData } from "../services/userDataService.js";
import {
  ROLE_ADMIN,
  ROLE_MEMBER,
  STATUS_ACTIVE,
  STATUS_DISABLED,
  STATUS_INVITED,
  countActiveAdmins,
  createAccountAsync,
  createAccountToken,
  createInvitedAccountAsync,
  getAccount,
  isAdminUser,
  listAccounts,
  resetAccountSecurity,
  setAccountRole,
  setAccountStatus,
} from "../services/accountService.js";

const codedError = (status, message, code) => {
  const error = new HttpError(status, message);
  error.code = code;
  return error;
};

export function createAdminAccountsRouter({ db } = {}) {
  if (!db) throw new Error("Base de données requise pour l'administration");
  const router = express.Router();

  const adminLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    max: 120,
    keyPrefix: "admin-accounts",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${String(
        req.sessionUser || "",
      ).slice(0, 64)}`,
  });

  const auditAdmin = (req, action, metadata = null) => {
    logAudit(db, {
      req,
      username: req.sessionUser,
      action,
      status: "success",
      metadata,
    });
  };

  const requireAdmin = (req) => {
    if (!req.sessionUser || !isAdminUser(db, req.sessionUser)) {
      throw codedError(
        403,
        "Seul un administrateur peut gérer les comptes.",
        "ADMIN_REQUIRED",
      );
    }
    return req.sessionUser;
  };

  router.use(adminLimiter);

  router.get(
    "/accounts",
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const accounts = listAccounts(db, { includeDisabled: true }).map(
        (account) => ({
          ...account,
          twoFactorEnabled: hasEnabledTotp(db, account.username),
        }),
      );
      res.json({ accounts });
    }),
  );

  router.post(
    "/accounts",
    asyncHandler(async (req, res) => {
      const admin = requireAdmin(req);
      let cleanUsername;
      try {
        cleanUsername = validateUsername(req.body?.username);
      } catch (error) {
        throw new HttpError(400, error.message);
      }
      const password =
        typeof req.body?.password === "string" ? req.body.password : "";
      const mode = req.body?.mode === "password" || password ? "password" : "invite";
      try {
        if (mode === "password") {
          if (!password) {
            throw new Error("Mot de passe requis pour créer un compte actif.");
          }
          const account = await createAccountAsync(db, {
            username: cleanUsername,
            password,
            displayName: req.body?.displayName,
            role: ROLE_MEMBER,
            status: STATUS_ACTIVE,
            createdBy: admin,
          });
          auditAdmin(req, "admin.account.created", {
            targetUsername: account.username,
            mode,
            role: account.role,
          });
          return res.status(201).json({
            account: { ...account, twoFactorEnabled: false },
            activationPath: null,
          });
        }
        const created = await createInvitedAccountAsync(db, {
          username: cleanUsername,
          displayName: req.body?.displayName,
          role: ROLE_MEMBER,
          createdBy: admin,
        });
        auditAdmin(req, "admin.account.created", {
          targetUsername: created.account.username,
          mode,
          role: created.account.role,
        });
        return res.status(201).json({
          account: {
            ...created.account,
            twoFactorEnabled: false,
          },
          activationPath: `/activate/${created.token}`,
          expiresAt: created.expiresAt,
        });
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, error.message);
      }
    }),
  );

  router.patch(
    "/accounts/:username/role",
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const target = String(req.params.username || "");
      const role = String(req.body?.role || "");
      try {
        const account = setAccountRole(db, target, role);
        auditAdmin(req, "admin.account.role_changed", {
          targetUsername: account.username,
          role: account.role,
        });
        res.json({ account });
      } catch (error) {
        if (error?.code === "LAST_ADMIN") {
          throw codedError(403, error.message, "LAST_ADMIN");
        }
        throw new HttpError(400, error.message);
      }
    }),
  );

  router.patch(
    "/accounts/:username/status",
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const target = String(req.params.username || "");
      const status = String(req.body?.status || "");
      if (status !== STATUS_ACTIVE && status !== STATUS_DISABLED) {
        throw new HttpError(400, "Statut de compte invalide");
      }
      const existing = getAccount(db, target);
      if (!existing) throw new HttpError(404, "Compte introuvable");
      if (
        target === req.sessionUser &&
        status !== STATUS_ACTIVE
      ) {
        throw codedError(
          403,
          "Un administrateur ne peut pas désactiver son propre compte.",
          "SELF_DISABLE",
        );
      }
      try {
        const account = setAccountStatus(db, target, status);
        auditAdmin(req, "admin.account.status_changed", {
          targetUsername: account.username,
          status: account.status,
        });
        res.json({ account });
      } catch (error) {
        if (error?.code === "LAST_ADMIN") {
          throw codedError(403, error.message, "LAST_ADMIN");
        }
        throw new HttpError(400, error.message);
      }
    }),
  );

  router.post(
    "/accounts/:username/reset",
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const target = String(req.params.username || "");
      const existing = getAccount(db, target);
      if (!existing) throw new HttpError(404, "Compte introuvable");
      try {
        resetAccountSecurity(db, target);
        const purpose =
          existing.status === STATUS_INVITED ? "activation" : "password_reset";
        const token = createAccountToken(db, {
          username: target,
          purpose,
          createdBy: req.sessionUser,
        });
        auditAdmin(req, "admin.account.reset", {
          targetUsername: target,
          purpose,
        });
        res.json({
          success: true,
          activationPath: `/activate/${token.token}`,
          expiresAt: token.expiresAt,
          purpose,
        });
      } catch (error) {
        throw new HttpError(400, error.message);
      }
    }),
  );

  router.delete(
    "/accounts/:username",
    asyncHandler(async (req, res) => {
      requireAdmin(req);
      const target = String(req.params.username || "");
      const confirmation = String(req.body?.confirmUsername || "").trim();
      if (confirmation !== target) {
        throw codedError(
          400,
          "Confirmez la suppression en saisissant l'identifiant du compte.",
          "CONFIRMATION_REQUIRED",
        );
      }
      if (target === req.sessionUser) {
        throw codedError(
          403,
          "Utilisez la suppression de votre propre compte depuis vos paramètres.",
          "SELF_DELETE",
        );
      }
      const existing = getAccount(db, target);
      if (!existing) throw new HttpError(404, "Compte introuvable");
      if (
        existing.role === ROLE_ADMIN &&
        existing.status === STATUS_ACTIVE &&
        countActiveAdmins(db) <= 1
      ) {
        throw codedError(
          403,
          "Impossible de supprimer le dernier administrateur.",
          "LAST_ADMIN",
        );
      }
      const result = deleteUserData(db, target);
      auditAdmin(req, "admin.account.deleted", { targetUsername: target });
      res.json(result);
    }),
  );

  // Toute route admin inconnue reste un 404 JSON.
  router.use((req, res) => {
    res.status(404).json({ error: "Route d'administration inconnue" });
  });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("[admin]", error?.message || error);
    res.status(status).json({
      error: error?.message || "Erreur interne",
      code: error?.code || "INTERNAL_ERROR",
      ...(error?.details ? { details: error.details } : {}),
    });
  });

  return router;
}

export default createAdminAccountsRouter;
