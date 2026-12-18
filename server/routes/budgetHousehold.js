// Routes des foyers Budget & Stratégie (invitations entre comptes réels).
// Montées sous /api/mage avant le routeur patrimoine.

import express from "express";
import { HttpError, asyncHandler } from "../lib/validate.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import {
  BudgetHouseholdError,
  createBudgetHousehold,
  updateBudgetHouseholdMode,
  inviteToBudgetHousehold,
  respondToBudgetHouseholdInvitation,
  cancelBudgetHouseholdInvitation,
  removeBudgetHouseholdMember,
  leaveBudgetHousehold,
  getBudgetHouseholdState,
  getReceivedBudgetHouseholdInvitations,
} from "../services/budgetHouseholdService.js";

const requireSession = (req) => {
  if (!req.sessionUser) {
    throw new HttpError(401, "Authentification requise");
  }
  return req.sessionUser;
};

const toHttpError = (error) => {
  if (error instanceof BudgetHouseholdError) {
    const wrapped = new HttpError(error.status, error.message);
    wrapped.code = error.code;
    return wrapped;
  }
  return error;
};

export function createBudgetHouseholdRouter({ db } = {}) {
  if (!db) {
    throw new Error("Base de données requise pour les foyers Budget & Stratégie");
  }
  const router = express.Router();
  const limiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    keyPrefix: "budget-household",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${String(
        req.sessionUser || "",
      ).slice(0, 64)}`,
  });

  const audit = (req, username, action, metadata) =>
    logAudit(db, { req, username, action, status: "success", metadata });

  router.get(
    "/budget-household",
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      res.json(getBudgetHouseholdState(db, userId));
    }),
  );

  router.get(
    "/budget-household/invitations",
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      res.json({ invitations: getReceivedBudgetHouseholdInvitations(db, userId) });
    }),
  );

  router.post(
    "/budget-household",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = createBudgetHousehold(db, {
          owner: userId,
          mode: req.body?.mode,
          invite: req.body?.invite,
          name: req.body?.name,
        });
        audit(req, userId, "budget_household.created", {
          mode: req.body?.mode,
          invited: Array.isArray(req.body?.invite) ? req.body.invite : [],
        });
        res.status(201).json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.patch(
    "/budget-household",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = updateBudgetHouseholdMode(db, {
          actor: userId,
          mode: req.body?.mode,
        });
        audit(req, userId, "budget_household.mode_updated", {
          mode: req.body?.mode,
        });
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/budget-household/invitations",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = inviteToBudgetHousehold(db, {
          actor: userId,
          username: req.body?.username,
        });
        audit(req, userId, "budget_household.invited", {
          username: req.body?.username,
        });
        res.status(201).json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/budget-household/invitations/:id/accept",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = respondToBudgetHouseholdInvitation(db, {
          invitationId: req.params.id,
          username: userId,
          accept: true,
        });
        audit(req, userId, "budget_household.invitation_accepted", {
          invitationId: req.params.id,
        });
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/budget-household/invitations/:id/decline",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = respondToBudgetHouseholdInvitation(db, {
          invitationId: req.params.id,
          username: userId,
          accept: false,
        });
        audit(req, userId, "budget_household.invitation_declined", {
          invitationId: req.params.id,
        });
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.delete(
    "/budget-household/invitations/:id",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = cancelBudgetHouseholdInvitation(db, {
          actor: userId,
          invitationId: req.params.id,
        });
        audit(req, userId, "budget_household.invitation_cancelled", {
          invitationId: req.params.id,
        });
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.delete(
    "/budget-household/members/:username",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = removeBudgetHouseholdMember(db, {
          actor: userId,
          username: req.params.username,
        });
        audit(req, userId, "budget_household.member_removed", {
          username: req.params.username,
        });
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/budget-household/leave",
    limiter,
    asyncHandler(async (req, res) => {
      const userId = requireSession(req);
      try {
        const state = leaveBudgetHousehold(db, { username: userId });
        audit(req, userId, "budget_household.left", {});
        res.json(state);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("[foyer budget]", error?.message || error);
    res.status(status).json({
      error: error?.message || "Erreur interne",
      code: error?.code || "INTERNAL_ERROR",
      ...(error?.details ? { details: error.details } : {}),
    });
  });

  return router;
}

export default createBudgetHouseholdRouter;
