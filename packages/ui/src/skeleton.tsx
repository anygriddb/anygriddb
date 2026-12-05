import { useEffect, useState, type ReactNode } from "react";
import { cn } from "./cn";
import { useUiText } from "./text";

/** How long a wait stays blank before its shape is drawn, in ms. */
const LOADING_DELAY_MS = 150;

/**
 * Where a page or a panel is waiting for its content. Nothing is drawn
 * for the first 150 ms, so that a quick answer does not flash; then the
 * shape of what is coming (`children`, made of `Skeleton`), at its size,
 * so that nothing moves when it arrives. A screen reader is told once
 * that it loads. A spinner stays for a button at work and for the app's
 * very first load.
 */
export function Loading(props: {
  children: ReactNode;
  label?: string;
  className?: string;
}) {
  const text = useUiText();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShown(true), LOADING_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      role="status"
      aria-label={props.label ?? text.loading}
      aria-busy="true"
      className={props.className}
    >
      {shown ? props.children : null}
    </div>
  );
}

/** One shape of what is coming: a line of text, a field, a cell. */
export function Skeleton(props: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "block h-4 animate-pulse rounded-sm bg-muted motion-reduce:animate-none",
        props.className,
      )}
    />
  );
}

/** Lines of text, the last one shorter. */
export function SkeletonText(props: { lines?: number; className?: string }) {
  const lines = props.lines ?? 3;
  return (
    <div className={cn("flex flex-col gap-2", props.className)}>
      {Array.from({ length: lines }, (_, line) => (
        <Skeleton
          key={line}
          className={line === lines - 1 && lines > 1 ? "w-2/3" : "w-full"}
        />
      ))}
    </div>
  );
}

/**
 * A table: its head, then rows of 40 px, as a list of Administration or a
 * dialog's list draws them.
 */
export function SkeletonRows(props: {
  rows?: number;
  columns?: number;
  className?: string;
}) {
  const columns = props.columns ?? 4;
  const row = (key: number, head: boolean) => (
    <div
      key={key}
      className={cn(
        "flex h-10 items-center gap-4 border-b border-border px-3",
        head && "bg-muted/40",
      )}
    >
      {Array.from({ length: columns }, (_, column) => (
        <Skeleton
          key={column}
          className={cn(
            "flex-1",
            head ? "h-3 max-w-24" : column === 0 ? "max-w-48" : "max-w-32",
          )}
        />
      ))}
    </div>
  );
  return (
    <div
      className={cn(
        "overflow-hidden rounded-md border border-border",
        props.className,
      )}
    >
      {row(-1, true)}
      {Array.from({ length: props.rows ?? 6 }, (_, index) => row(index, false))}
    </div>
  );
}

/**
 * A page of settings: ruled sections, each its title beside its fields,
 * as `RuledSection` draws them.
 */
export function SkeletonSections(props: {
  sections?: number;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col", props.className)}>
      {Array.from({ length: props.sections ?? 3 }, (_, section) => (
        <div
          key={section}
          className="grid gap-x-10 gap-y-3 border-b border-rule py-7 md:grid-cols-[12rem_minmax(0,1fr)]"
        >
          <div className="flex flex-col gap-2">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="flex flex-col gap-3">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 max-w-md" />
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 max-w-md" />
          </div>
        </div>
      ))}
    </div>
  );
}
