import { Button, getLocalTimeZone, Loading, SkeletonRows } from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Download, Lock } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { datedName, downloadCsv } from "../../lib/download";
import { useErrorText } from "../../lib/errors";
import { useWhen } from "../../lib/i18n";
import { trpc, useTRPC } from "../../lib/trpc";
import {
  answerInput,
  LinePager,
  ReviewLines,
  type ReviewShow,
  sendAnswer,
  ShowChoice,
  useLinePages,
} from "../reviews/review-lines";
import { lastDayOf } from "../settings/role-end";
import { ConfirmDialog } from "../shell/dialogs";
import { LoadFailed } from "../shell/load-failed";
import { RuledSection } from "../shell/notebook-page";
import { useReviewProgress } from "./reviews-tab";

/**
 * One review in Administration (ADR 0150): where it stands, every line,
 * any of them answered here with the proof, closed, and taken out as CSV.
 */
export function ReviewAdminPage({ reviewId }: { reviewId: string }) {
  const { t } = useLingui();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const when = useWhen();
  const errorText = useErrorText();
  const progress = useReviewProgress();
  const [show, setShow] = useState<ReviewShow>("to_answer");
  const pages = useLinePages();
  const [closing, setClosing] = useState(false);
  const review = useQuery(api.admin.reviews.get.queryOptions({ reviewId }));
  const lines = useQuery({
    ...api.admin.reviews.lines.queryOptions({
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
  if (!review.data)
    return (
      <Loading>
        <SkeletonRows />
      </Loading>
    );
  const data = review.data;
  const zone = getLocalTimeZone();
  const lastDay = when.day(lastDayOf(data.dueAt, zone).toDate(zone));
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: api.admin.reviews.get.queryKey({ reviewId }),
      }),
      queryClient.invalidateQueries({
        queryKey: api.admin.reviews.lines.queryKey(),
      }),
      queryClient.invalidateQueries({
        queryKey: api.admin.reviews.list.queryKey(),
      }),
    ]);
  return (
    <div className="flex max-w-4xl flex-col gap-4 text-sm">
      <Link
        to="/admin/people/reviews"
        className="flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        {t`Access reviews`}
      </Link>
      <RuledSection
        title={data.name}
        description={
          data.closedAt
            ? t`Closed on ${{ day: when.day(data.closedAt) }} by ${{ by: data.closedBy ?? "—" }}. Nothing is answered after.`
            : t`Open until ${{ day: lastDay }}. Started on ${{ started: when.day(data.startedAt) }} by ${{ by: data.startedBy ?? "—" }}.`
        }
      >
        <p>{progress(data)}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            reads
            size="sm"
            variant="outline"
            onClick={() =>
              void (async () => {
                try {
                  const file = await trpc.admin.reviews.export.mutate({
                    reviewId,
                  });
                  downloadCsv(
                    datedName("anygriddb-access-review", "csv"),
                    file.csv,
                  );
                } catch (cause) {
                  toast.error(errorText(cause));
                }
              })()
            }
          >
            <Download className="h-4 w-4" aria-hidden />
            {t`Export the review`}
          </Button>
          {data.closedAt ? null : (
            <Button size="sm" variant="ghost" onClick={() => setClosing(true)}>
              <Lock className="h-4 w-4" aria-hidden />
              {t`Close the review`}
            </Button>
          )}
        </div>
      </RuledSection>
      <section aria-label={t`Roles reviewed`} className="flex flex-col gap-3">
        <ShowChoice
          show={show}
          onShow={(next) => {
            setShow(next);
            pages.reset();
          }}
        />
        {lines.isError ? (
          <LoadFailed
            error={lines.error}
            onRetry={() => void lines.refetch()}
          />
        ) : lines.data ? (
          <>
            <ReviewLines
              lines={lines.data.lines}
              answering={data.closedAt === null}
              empty={
                show === "to_answer"
                  ? t`Nothing left to answer.`
                  : t`No role here.`
              }
              onAnswer={async (line, answer, note) => {
                await sendAnswer(
                  () =>
                    trpc.admin.reviews.answer.mutate(
                      answerInput(line, answer, note),
                    ),
                  answer,
                  (cause) => toast.error(errorText(cause)),
                );
                await refresh();
              }}
            />
            <LinePager pages={pages} next={lines.data.next} />
          </>
        ) : (
          <Loading>
            <SkeletonRows />
          </Loading>
        )}
      </section>
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title={t`Close the review ${{ name: data.name }}?`}
        description={t`Nothing is answered after. A role nobody answered stays as it is, and the review says it was not reviewed.`}
        confirmLabel={t`Close the review`}
        onConfirm={async () => {
          await trpc.admin.reviews.close.mutate({ reviewId });
          await refresh();
        }}
      />
    </div>
  );
}
