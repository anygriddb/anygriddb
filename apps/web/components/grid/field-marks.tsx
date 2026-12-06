import { useLingui } from "@lingui/react/macro";

/**
 * What a field asks of a change, beside its name in a header: a value in
 * every row, a reason for every change. The sign is for the eye; a screen
 * reader reads the words with the header's name.
 */
export function FieldMarks(props: {
  required: boolean;
  requireReason: boolean;
}) {
  const { t } = useLingui();
  return (
    <>
      {props.required ? (
        <>
          <span className="text-danger" title={t`Value required`} aria-hidden>
            *
          </span>
          <span className="sr-only">, {t`Value required`}</span>
        </>
      ) : null}
      {props.requireReason ? (
        <>
          <span title={t`Reason required`} aria-hidden>
            *
          </span>
          <span className="sr-only">, {t`Reason required`}</span>
        </>
      ) : null}
    </>
  );
}
