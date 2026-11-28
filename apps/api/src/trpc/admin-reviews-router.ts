/**
 * Reviews of who has access, in Administration (ADR 0150): started,
 * followed, answered line by line, closed, and taken out as the evidence.
 */
import {
  AppError,
  answerReviewLineInputSchema,
  reviewIdInputSchema,
  reviewLinesInputSchema,
  startReviewInputSchema,
} from "@anygriddb/core";
import { tellReviewStarted } from "../data/access-review-notices.js";
import {
  answerLine,
  closeReview,
  findLine,
  listReviews,
  readLines,
  readReview,
  reviewCsv,
  startReview,
} from "../data/access-reviews.js";
import { recordExport } from "../data/export-audit.js";
import { resolveSmtp } from "../integrations/smtp.js";
import type { DeliverDeps } from "../notify/deliver-person.js";
import type { Context } from "./context.js";
import { handle } from "./guard.js";
import { t } from "./init.js";
import { asking, requireInstance } from "./admin-procedure.js";

/** What telling people of a review needs: the app, and mail when set up. */
async function reviewNoticeDeps(ctx: Context): Promise<DeliverDeps> {
  const { config: smtp } = await resolveSmtp(ctx.db, ctx.env);
  return {
    db: ctx.db,
    bus: ctx.bus,
    smtp,
    webOrigin: ctx.env.PUBLIC_URL,
    log: (error, message) => ctx.req.log.error({ err: error }, message),
    keys: ctx.env.AUTH_ENCRYPTION_KEY,
  };
}

export const reviewsAdminRouter = t.router({
  list: asking({ asks: ["access.oversee"] }).query(({ ctx }) =>
    handle(ctx, async () => {
      await requireInstance(ctx);
      return { reviews: await listReviews(ctx.db) };
    }),
  ),
  get: asking({ asks: ["access.oversee"] })
    .input(reviewIdInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        await requireInstance(ctx);
        return readReview(ctx.db, input.reviewId);
      }),
    ),
  lines: asking({ asks: ["access.oversee"] })
    .input(reviewLinesInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const admin = await requireInstance(ctx);
        return readLines(ctx.db, input, admin.id);
      }),
    ),
  /**
   * Starts a review: its lines are the roles held now in what it covers,
   * and whoever has lines to answer is told.
   */
  start: asking({ asks: ["access.grant"] })
    .input(startReviewInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const admin = await requireInstance(ctx);
        const started = await startReview(ctx.db, admin.id, input);
        ctx.req.log.info(
          { actor: admin.id, review: started.id, lines: started.lines },
          "access review started",
        );
        await tellReviewStarted(
          await reviewNoticeDeps(ctx),
          { id: started.id, name: input.name, dueAt: new Date(input.dueAt) },
          admin.id,
        );
        return started;
      }),
    ),
  /** Any line, kept or removed by an administrator, with the proof. */
  answer: asking({ asks: ["access.grant"] })
    .input(answerReviewLineInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const admin = await requireInstance(ctx);
        const line = await findLine(ctx.db, input.lineId);
        if (!line) throw new AppError("no_row");
        await answerLine(ctx.db, admin.id, line, input);
        return { ok: true as const };
      }),
    ),
  close: asking({ asks: ["access.grant"] })
    .input(reviewIdInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const admin = await requireInstance(ctx);
        await closeReview(ctx.db, admin.id, input.reviewId);
        ctx.req.log.info(
          { actor: admin.id, review: input.reviewId },
          "access review closed",
        );
        return { ok: true as const };
      }),
    ),
  /** A review whole as CSV, the evidence, on the change trail as an export. */
  export: asking({ asks: ["trails.export"] })
    .input(reviewIdInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const admin = await requireInstance(ctx);
        const csv = await reviewCsv(ctx.db, input.reviewId);
        await recordExport(ctx.db, {
          userId: admin.id,
          source: "web",
          export: { kind: "access_review", format: "csv" },
        });
        return { csv };
      }),
    ),
});
