import { cn } from "./cn";

/**
 * The numbered steps of a long piece of work laid out as a page (an
 * import, a new base): where the person is, what is done, and the steps
 * they may go back or on to. Each step has its own address; the page
 * moves to it when one is chosen.
 */
export function Steps<Step extends string>(props: {
  /** What the list is named, for a screen reader. */
  label: string;
  steps: readonly { id: Step; label: string }[];
  current: Step;
  /** Whether a step other than the current one may be opened now. */
  reachable: (step: Step) => boolean;
  onStep: (step: Step) => void;
}) {
  const index = props.steps.findIndex((step) => step.id === props.current);
  return (
    <nav aria-label={props.label}>
      <ol className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        {props.steps.map((step, at) => {
          const current = step.id === props.current;
          const mark = (
            <span
              aria-hidden
              className={cn(
                "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
                current
                  ? "border-primary bg-primary text-primary-foreground"
                  : at < index
                    ? "border-primary text-primary"
                    : "border-border text-muted-foreground",
              )}
            >
              {at + 1}
            </span>
          );
          return (
            <li
              key={step.id}
              aria-current={current ? "step" : undefined}
              className="flex items-center"
            >
              {!current && props.reachable(step.id) ? (
                <button
                  type="button"
                  onClick={() => props.onStep(step.id)}
                  className="inline-flex min-h-6 items-center gap-2 rounded-sm hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {mark}
                  {step.label}
                </button>
              ) : (
                <span
                  className={cn(
                    "inline-flex min-h-6 items-center gap-2",
                    current ? "font-medium" : "text-muted-foreground",
                  )}
                >
                  {mark}
                  {step.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
