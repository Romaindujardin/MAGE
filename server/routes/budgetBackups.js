// Routes des sauvegardes internes du Budget & de la Stratégie d'épargne.
// Montées sous /api/mage avant le routeur patrimoine.

import express from "express";
import { HttpError, asyncHandler } from "../lib/validate.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import {
  BudgetBackupError,
  listBudgetBackups,
  createBudgetBackup,
  restoreBudgetBackup,
  deleteBudgetBackup,
} from "../services/budgetBackupService.js";

const requireSessionUser = (req) => {
  if (!req.sessionUser) {
    throw new HttpError(401, "Authentification requise");
  }
  return req.sessionUser;
};

const toHttpError = (error) => {
  if (error instanceof BudgetBackupError) {
    const wrapped = new HttpError(error.status, error.message);
    wrapped.code = error.code;
    return wrapped;
  }
  return error;
};

export function createBudgetBackupsRouter({ db, onRestored } = {}) {
  if (!db) {
    throw new Error("Base de données requise pour les sauvegardes Budget");
  }
  const router = express.Router();
  const limiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "budget-backups",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${String(
        req.sessionUser || "",
      ).slice(0, 64)}`,
  });

  const audit = (req, username, action, metadata) =>
    logAudit(db, { req, username, action, status: "success", metadata });

  router.get(
    "/budget-backups",
    asyncHandler(async (req, res) => {
      const username = requireSessionUser(req);
      res.json({ backups: listBudgetBackups(db, { username }) });
    }),
  );

  router.post(
    "/budget-backups",
    limiter,
    asyncHandler(async (req, res) => {
      const username = requireSessionUser(req);
      try {
        const backup = createBudgetBackup(db, {
          username,
          label: req.body?.label,
          reason: "manual",
        });
        audit(req, username, "budget_backup.created", {
          backupId: backup.id,
          label: backup.label,
          summary: backup.summary,
        });
        res.status(201).json({ backup });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/budget-backups/:id/restore",
    limiter,
    asyncHandler(async (req, res) => {
      const username = requireSessionUser(req);
      try {
        const result = restoreBudgetBackup(db, {
          username,
          backupId: req.params.id,
        });
        if (typeof onRestored === "function") {
          try {
            onRestored(result.scopeId, result.payload);
          } catch (error) {
            console.warn(
              "[sauvegardes budget] Miroir disque non actualisé :",
              error?.message || error,
            );
          }
        }
        audit(req, username, "budget_backup.restored", {
          backupId: req.params.id,
          safetyBackupId: result.safetyBackup?.id || null,
        });
        res.json({
          restored: result.restored,
          safetyBackup: result.safetyBackup,
          summary: result.summary,
        });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.delete(
    "/budget-backups/:id",
    limiter,
    asyncHandler(async (req, res) => {
      const username = requireSessionUser(req);
      try {
        deleteBudgetBackup(db, {
          username,
          backupId: req.params.id,
        });
        audit(req, username, "budget_backup.deleted", {
          backupId: req.params.id,
        });
        res.json({ success: true });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status) || 500;
    if (status >= 500) {
      console.error("[sauvegardes budget]", error?.message || error);
    }
    res.status(status).json({
      error: error?.message || "Erreur interne",
      code: error?.code || "INTERNAL_ERROR",
    });
  });

  return router;
}

export default createBudgetBackupsRouter;
