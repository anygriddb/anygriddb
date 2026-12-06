import {
  getLocalTimeZone,
  Loading,
  SkeletonRows,
  SkeletonText,
} from "@anygriddb/ui";
import { plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { useErrorText } from "../../lib/errors";
import { useWhen } from "../../lib/i18n";
import { trpc, useTRPC } from "../../lib/trpc";
import { lastDayOf } from "../settings/role-end";
import { LoadFailed } from "../shell/load-failed";
import { NotebookPage } from "../shell/notebook-page";
import {
  answerInput,
  LinePager,
  ReviewLines,
  type ReviewShow,
  sendAnswer,
  ShowChoice,
  useLinePages,
} from "./review-lines";

/**
 * A review as whoever manages a base's members answers it (ADR 0150, 3):
 * the roles on their bases they could give, never their own, each kept
 * or removed by the review's last day.
 */
export function ManagedReviewPage({ reviewId }: { reviewId: string }) {
  const { t } = useLingui();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const when = useWhen();
  const errorText = useErrorText();
  const [show, setShow] = useState<ReviewShow>("to_answer");
  const pages = useLinePages();
  const review = useQuery({
    ...api.reviews.get.queryOptions({
      reviewId,
      show,
      after: pages.after,
      limit: 100,
    }),
    placeholderData: (previous) => previous,
  });
  if (review.isError) {
    return (
      <LoadFailed error={review.error} onRetry={() => void review.refetch()} />
    );
  }
  if (!review.data) {
    return (
      <Loading className="flex-1 overflow-hidden p-6 md:p-10">
        <SkeletonText lines={2} className="max-w-xl" />
        <SkeletonRows rows={6} className="mt-8" />
      </Loading>
    );
  }
  const data = review.data;
  const zone = getLocalTimeZone();
  const day = when.day(lastDayOf(data.review.dueAt, zone).toDate(zone));
  const left = data.toAnswer;
  return (
    <div className="flex-1 overflow-y-auto">
      <NotebookPage
        title={data.review.name}
        description={
          data.review.closed
            ? t`This access review is closed: nothing is answered after.`
            : t`An access review asks you to keep or remove each role on the bases whose members you manage, by ${{ day }}. Your own role is reviewed by someone else.`
        }
      >
        {data.review.closed ? null : (
          <p className="mt-4 text-sm">
            {plural(left, {
              one: "# role left to answer",
              other: "# roles left to answer",
            })}
          </p>
        )}
        <section
          aria-label={t`Roles to review`}
          className="mt-6 flex flex-col gap-3"
        >
          <ShowChoice
            show={show}
            onShow={(next) => {
              setShow(next);
              pages.reset();
            }}
          />
          <ReviewLines
            lines={data.lines}
            answering={!data.review.closed}
            empty={
              show === "to_answer"
                ? t`Nothing left to answer.`
                : t`No role here.`
            }
            onAnswer={async (line, answer, note) => {
              await sendAnswer(
                () =>
                  trpc.reviews.answer.mutate(answerInput(line, answer, note)),
                answer,
                (cause) => toast.error(errorText(cause)),
              );
              await Promise.all([
                queryClient.invalidateQueries({
                  queryKey: api.reviews.get.queryKey(),
                }),
                queryClient.invalidateQueries({
                  queryKey: api.reviews.mine.queryKey(),
                }),
              ]);
            }}
          />
          <LinePager pages={pages} next={data.next} />
        </section>
      </NotebookPage>
    </div>
  );
}
