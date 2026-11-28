/**
 * Reviews of who has access as those who manage a base's members answer
 * them (ADR 0150, 3): the reviews that ask them, the lines they may
 * answer, each kept or removed. Roles of Administration are answered in
 * Administration only.
 */
import {
  AppError,
  answerReviewLineInputSchema,
  reviewLinesInputSchema,
} from "@anygriddb/core";
import {
  answerLine,
  findLine,
  mayAnswerAsManager,
  readManagedReview,
  reviewsToAnswer,
} from "../data/access-reviews.js";
import {
  type Actor,
  authorize,
  baseAccess,
  handle,
  tableAccess,
} from "./guard.js";
import type { Context } from "./context.js";
import { asking, t } from "./init.js";

/** Whose access a page reads: the person acted as, or the caller. */
function holderOf(actor: Actor): string {
  return actor.user.actingAs?.id ?? actor.user.id;
}

/**
 * A review is answered by a person (ADR 0150): no API token reads one or
 * answers it, whatever its scope, as none answers an invitation.
 */
async function reviewer(ctx: Context): Promise<Actor> {
  const actor = await authorize(ctx);
  // Known once the caller is: `authorize` reads the token.
  if (ctx.tokenScope) throw new AppError("access_denied");
  return actor;
}

export const reviewsRouter = t.router({
  /** The open reviews with lines this person is to answer, and how many. */
  mine: asking({ filters: ["members.manage"] }).query(({ ctx }) =>
    handle(ctx, async () => {
      const actor = await reviewer(ctx);
      return {
        reviews: await reviewsToAnswer(ctx.db, {
          id: holderOf(actor),
          bindings: actor.bindings,
        }),
      };
    }),
  ),
  /** A review's page: the lines this person may answer, a page at a time. */
  get: asking({ filters: ["members.manage"] })
    .input(reviewLinesInputSchema)
    .query(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await reviewer(ctx);
        return readManagedReview(
          ctx.db,
          { id: holderOf(actor), bindings: actor.bindings },
          input,
        );
      }),
    ),
  /**
   * Keeps or removes the role a line copied: asked of whoever manages its
   * base's members and could give that role there, never of its holder.
   */
  answer: asking({ asks: ["members.manage"] })
    .input(answerReviewLineInputSchema)
    .mutation(({ ctx, input }) =>
      handle(ctx, async () => {
        const actor = await reviewer(ctx);
        // Whoever acts as someone reads with their rights, and answers
        // nothing in their name: the review asks the person.
        if (actor.user.actingAs) throw new AppError("acting_as");
        const line = await findLine(ctx.db, input.lineId);
        if (!line?.baseId || line.scope === "instance") {
          throw new AppError("access_denied");
        }
        await baseAccess(ctx, actor, line.baseId, "members.manage");
        if (line.scope === "table" && line.tableId) {
          await tableAccess(ctx, actor, line.tableId, "members.manage");
        }
        if (line.userId === actor.user.id) {
          throw new AppError("review_own_role");
        }
        if (!mayAnswerAsManager(actor.bindings, line, actor.user.id)) {
          throw new AppError("role_beyond_reach");
        }
        await answerLine(ctx.db, actor.user.id, line, input);
        return { ok: true as const };
      }),
    ),
});
