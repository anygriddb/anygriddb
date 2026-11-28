import { buttonVariants, getLocalTimeZone } from "@anygriddb/ui";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useWhen } from "../../lib/i18n";
import { useTRPC } from "../../lib/trpc";
import { lastDayOf } from "../settings/role-end";

/**
 * The access reviews that ask this person to answer roles (ADR 0150), on
 * the home page: how many, by when, and the way to the review.
 */
export function ReviewsToAnswer() {
  const { t } = useLingui();
  const api = useTRPC();
  const when = useWhen();
  const mine = useQuery(api.reviews.mine.queryOptions());
  const reviews = mine.data?.reviews ?? [];
  if (reviews.length === 0) return null;
  const zone = getLocalTimeZone();
  return (
    <section aria-label={t`Access reviews`} className="mt-10">
      <h2 className="border-b border-strong-border pb-2 text-xs font-medium text-muted-foreground">
        {t`Access reviews`}
      </h2>
      <ul>
        {reviews.map((review) => {
          const count = review.toAnswer;
          const day = when.day(lastDayOf(review.dueAt, zone).toDate(zone));
          const roles = plural(count, { one: "# role", other: "# roles" });
          return (
            <li
              key={review.id}
              className="flex flex-wrap items-center gap-3 border-b border-rule py-3 text-sm"
            >
              <p className="min-w-0 flex-1">
                {t`${{ name: review.name }} asks you to review ${{ roles }} by ${{ day }}`}
              </p>
              <Link
                to="/reviews/$reviewId"
                params={{ reviewId: review.id }}
                className={buttonVariants({ size: "sm" })}
              >
                {t`Review`}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
