// Routes du partage explicite entre membres (étape 3).
// Montées sous /api/mage avant le routeur patrimoine.

import express from "express";
import { HttpError, asyncHandler } from "../lib/validate.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import { listPublicAccounts } from "../services/accountService.js";
import {
  SharingError,
  getHouseholdOverview,
  listAccountShares,
  replaceAccountShares,
} from "../services/sharingService.js";

const requireSession = (req) => {
  if (!req.sessionUser) {
    throw new HttpError(401, "Authentification requise");
  }
  return req.sessionUser;
};

const toHttpError = (error) => {
  if (error instanceof SharingError) {
    const wrapped = new HttpError(error.status, error.message);
    wrapped.code = error.code;
    return wrapped;
  }
  return error;
};

export function createSharingRouter({ db } = {}) {
  if (!db) throw new Error("Base de données requise pour le partage");
  const router = express.Router();
  const shareLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "account-shares",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${String(
        req.sessionUser || "",
      ).slice(0, 64)}`,
  });

  const requireOwnedAccount = (accountId, userId) => {
    const row = db
      .prepare("SELECT id FROM accounts WHERE id = ? AND user_id = ?")
      .get(String(accountId || ""), userId);
    if (!row) {
      // 404 volontaire : ne révèle pas l'existence d'un compte étranger.
      const error = new HttpError(404, "Compte introuvable");
      error.code = "ACCOUNT_NOT_FOUND";
      throw error;
    }
  };

  router.get(
    "/household/overview",
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      res.json(getHouseholdOverview(db, userId));
    }),
  );

  router.get(
    "/accounts/:id/shares",
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      requireOwnedAccount(req.params.id, userId);
      res.json({
        shares: listAccountShares(db, req.params.id),
        members: listPublicAccounts(db).filter(
          (account) => account.username !== userId,
        ),
      });
    }),
  );

  router.put(
    "/accounts/:id/shares",
    shareLimiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      requireOwnedAccount(req.params.id, userId);
      try {
        const shares = replaceAccountShares(db, {
          accountId: req.params.id,
          ownerId: userId,
          members: req.body?.members,
          actor: userId,
        });
        logAudit(db, {
          req,
          username: userId,
          action: "account.shares_updated",
          status: "success",
          metadata: {
            accountId: req.params.id,
            members: shares.map((share) => share.memberUsername),
          },
        });
        res.json({ shares });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("[partage]", error?.message || error);
    res.status(status).json({
      error: error?.message || "Erreur interne",
      code: error?.code || "INTERNAL_ERROR",
      ...(error?.details ? { details: error.details } : {}),
    });
  });

  return router;
}

export default createSharingRouter;
