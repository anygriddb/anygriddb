import { useLingui } from "@lingui/react/macro";
import { TRPCClientError } from "@trpc/client";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { useState } from "react";
import { useErrorText } from "../../lib/errors";
import { formatClock } from "../../lib/format";
import { useLocale } from "../../lib/i18n";
import { reportFailure } from "../../lib/report-failure";
import { Refused } from "./dialogs";
import { markOf, type SaveMark } from "./save-state-model";

/** Whether the last change reached the database, and when. */
export function SaveState(props: {
  status: "idle" | "saving" | "saved" | "error" | undefined;
  savedAt: Date | null | undefined;
  /** A bar short of room says when only to a screen reader on a phone. */
  compact?: boolean;
}) {
  const { t } = useLingui();
  const { locale } = useLocale();
  if (props.status === "saving") {
    return (
      <span
        role="status"
        className="mr-1 inline-flex items-center gap-1 text-xs text-muted-foreground"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
        {t`Saving…`}
      </span>
    );
  }
  if (props.status === "error") {
    return (
      <span
        role="status"
        className="mr-1 inline-flex items-center gap-1 text-xs text-danger"
      >
        <AlertCircle className="h-3.5 w-3.5" aria-hidden />
        {t`Save failed`}
      </span>
    );
  }
  if (!props.savedAt) return null;
  // Routine edits are confirmed here, not by a toast.
  return (
    <span
      role="status"
      className="mr-1 inline-flex items-center gap-1 text-xs text-muted-foreground"
    >
      <Check className="h-3.5 w-3.5" aria-hidden />
      <span className={props.compact ? "max-md:sr-only" : undefined}>
        {t`Saved at ${{ time: formatClock(props.savedAt, locale) }}`}
      </span>
    </span>
  );
}

/**
 * Saves a settings page's changes and says how it went beside the
 * controls that asked (`SavedHere`), as a view's bar does for its rows:
 * "Saving…", then "Saved at" and the time, or what the server refused.
 * Nothing goes to a corner of the window.
 */
export function useSaving() {
  const errorText = useErrorText();
  const [mark, setMark] = useState<SaveMark | null>(null);
  return {
    mark,
    /** Runs `action` for `key`'s controls; answers whether it went through. */
    save: async (
      key: string,
      action: () => Promise<unknown>,
    ): Promise<boolean> => {
      setMark({ key, status: "saving", at: null, refusal: null });
      try {
        await action();
        setMark({ key, status: "saved", at: new Date(), refusal: null });
        return true;
      } catch (cause) {
        // A refusal the page wrote itself is said as it is, to nobody else.
        const refused = cause instanceof Refused;
        setMark({
          key,
          status: "error",
          at: null,
          refusal: refused ? cause.message : errorText(cause),
        });
        if (!refused && !(cause instanceof TRPCClientError)) {
          reportFailure("error", cause);
        }
        return false;
      }
    },
  };
}

export type Saving = ReturnType<typeof useSaving>;

/** How the last save of `at`'s controls went, drawn beside them. */
export function SavedHere(props: { saving: Saving; at: string }) {
  const mark = markOf(props.saving.mark, props.at);
  if (!mark) return null;
  if (mark.status === "error") {
    return (
      <p role="alert" className="flex items-start gap-1 text-sm text-danger">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {mark.refusal}
      </p>
    );
  }
  return <SaveState status={mark.status} savedAt={mark.at} />;
}
