// Routes Tricount multi-membres (étape 4), montées sous /api/mage/tricount.

import express from "express";
import { HttpError, asyncHandler } from "../lib/validate.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { logAudit } from "../services/auditService.js";
import {
  TricountError,
  addGroupExpense,
  addGroupIncome,
  addGroupSettlement,
  createGroup,
  deleteGroup,
  emptyGroupDetail,
  inviteGroupMember,
  listGroupExpenses,
  listGroupIncomes,
  listGroupsForUser,
  listInvitationsForUser,
  listLegacyMigrationsForUser,
  removeGroupMember,
  requestLegacyMigration,
  respondLegacyMigration,
  respondToInvitation,
} from "../services/tricountService.js";

const requireSession = (req) => {
  if (!req.sessionUser) throw new HttpError(401, "Authentification requise");
  return req.sessionUser;
};

const toHttpError = (error) => {
  if (error instanceof TricountError) {
    const wrapped = new HttpError(error.status, error.message);
    wrapped.code = error.code;
    return wrapped;
  }
  return error;
};

export function createTricountRouter({ db } = {}) {
  if (!db) throw new Error("Base de données requise pour Tricount");
  const router = express.Router();
  const tricountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 240,
    keyPrefix: "tricount-groups",
    keyGenerator: (req) =>
      `${req.ip || req.socket?.remoteAddress || "unknown"}:${String(
        req.sessionUser || "",
      ).slice(0, 64)}`,
  });

  const audit = (req, action, metadata = null) => {
    logAudit(db, {
      req,
      username: req.sessionUser,
      action,
      status: "success",
      metadata,
    });
  };

  router.use(tricountLimiter);

  router.get(
    "/groups",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      res.json({ groups: listGroupsForUser(db, username) });
    }),
  );

  router.post(
    "/groups",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const detail = createGroup(db, {
          creator: username,
          name: req.body?.name,
          members: req.body?.members,
        });
        audit(req, "tricount.group_created", {
          groupId: detail.group.id,
          name: detail.group.name,
        });
        res.status(201).json(detail);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.get(
    "/groups/:id",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        res.json(emptyGroupDetail(db, req.params.id, username));
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.delete(
    "/groups/:id",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const result = deleteGroup(db, { groupId: req.params.id, actor: username });
        audit(req, "tricount.group_deleted", { groupId: req.params.id });
        res.json(result);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.get(
    "/groups/:id/expenses",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        res.json({
          expenses: listGroupExpenses(db, {
            groupId: req.params.id,
            actor: username,
            month: req.query?.month ? String(req.query.month) : null,
          }),
        });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/groups/:id/expenses",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const expense = addGroupExpense(db, {
          ...req.body,
          groupId: req.params.id,
          actor: username,
        });
        audit(req, "tricount.expense_added", {
          groupId: req.params.id,
          expenseId: expense.id,
          amountCents: expense.amountCents,
        });
        res.status(201).json({ expense });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/groups/:id/settlements",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const expense = addGroupSettlement(db, {
          groupId: req.params.id,
          actor: username,
          fromUsername: req.body?.fromUsername,
          toUsername: req.body?.toUsername,
          amount: req.body?.amount,
          date: req.body?.date,
          notes: req.body?.notes,
        });
        audit(req, "tricount.settlement_added", {
          groupId: req.params.id,
          expenseId: expense.id,
          amountCents: expense.amountCents,
        });
        res.status(201).json({ expense, detail: emptyGroupDetail(db, req.params.id, username) });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.get(
    "/groups/:id/incomes",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        res.json({
          incomes: listGroupIncomes(db, {
            groupId: req.params.id,
            actor: username,
            month: req.query?.month ? String(req.query.month) : null,
          }),
        });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/groups/:id/incomes",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const income = addGroupIncome(db, {
          ...req.body,
          groupId: req.params.id,
          actor: username,
        });
        audit(req, "tricount.income_added", {
          groupId: req.params.id,
          incomeId: income.id,
          amountCents: income.amountCents,
        });
        res.status(201).json({ income });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/groups/:id/invitations",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const invitation = inviteGroupMember(db, {
          groupId: req.params.id,
          actor: username,
          username: req.body?.username,
        });
        audit(req, "tricount.member_invited", {
          groupId: req.params.id,
          invitedUsername: invitation.username,
        });
        res.status(201).json({ invitation });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.delete(
    "/groups/:id/members/:username",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const result = removeGroupMember(db, {
          groupId: req.params.id,
          actor: username,
          username: req.params.username,
        });
        audit(req, "tricount.member_removed", {
          groupId: req.params.id,
          removedUsername: req.params.username,
        });
        res.json(result);
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.get(
    "/invitations",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      res.json({ invitations: listInvitationsForUser(db, username) });
    }),
  );

  const respondInvitation = (accept) =>
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const invitation = respondToInvitation(db, {
          invitationId: req.params.id,
          username,
          accept,
        });
        audit(
          req,
          accept ? "tricount.invitation_accepted" : "tricount.invitation_declined",
          { invitationId: invitation.id, groupId: invitation.groupId },
        );
        res.json({ invitation });
      } catch (error) {
        throw toHttpError(error);
      }
    });

  router.post("/invitations/:id/accept", respondInvitation(true));
  router.post("/invitations/:id/decline", respondInvitation(false));

  router.get(
    "/legacy-migration",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      res.json({ migrations: listLegacyMigrationsForUser(db, username) });
    }),
  );

  router.post(
    "/legacy-migration",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const migration = requestLegacyMigration(db, {
          requester: username,
          partner: req.body?.partner,
          groupName: req.body?.groupName,
        });
        audit(req, "tricount.legacy_migration_requested", {
          migrationId: migration.id,
          partner: migration.partner,
        });
        res.status(201).json({ migration });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.post(
    "/legacy-migration/:id/respond",
    asyncHandler(async (req, res) => {
      const username = requireSession(req);
      try {
        const migration = respondLegacyMigration(db, {
          id: req.params.id,
          actor: username,
          accept: req.body?.accept !== false,
        });
        audit(
          req,
          migration.status === "accepted"
            ? "tricount.legacy_migration_accepted"
            : "tricount.legacy_migration_declined",
          { migrationId: migration.id, groupId: migration.groupId },
        );
        res.json({ migration });
      } catch (error) {
        throw toHttpError(error);
      }
    }),
  );

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status) || 500;
    if (status >= 500) console.error("[tricount]", error?.message || error);
    res.status(status).json({
      error: error?.message || "Erreur interne",
      code: error?.code || "INTERNAL_ERROR",
      ...(error?.details ? { details: error.details } : {}),
    });
  });

  return router;
}

export default createTricountRouter;
