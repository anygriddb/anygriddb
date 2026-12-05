import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@anygriddb/ui";
import { useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  Check,
  Download,
  Loader2,
  MonitorSmartphone,
  MoreHorizontal,
  Printer,
  Trash2,
  Upload,
  Workflow,
  Zap,
} from "lucide-react";
import { formatClock } from "../../lib/format";
import { useLocale } from "../../lib/i18n";
import { ToolButton } from "./view-tools";

/**
 * That the reader's settings of this view stay in this browser, where they
 * may not change the view itself: a mark of the bar, its reason a click
 * away, rather than a band over the rows.
 */
export function LocalSettings(props: { locked: boolean }) {
  const { t } = useLingui();
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="mr-1 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <MonitorSmartphone className="h-3.5 w-3.5" aria-hidden />
          <span className="max-md:sr-only">{t`Local settings`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t`Local settings`}
        className="max-w-xs text-sm"
      >
        {props.locked
          ? t`Locked view: your settings stay local.`
          : t`Your view settings stay local.`}
      </PopoverContent>
    </Popover>
  );
}

/** Whether the last change reached the database, and when. */
export function SaveState(props: {
  status: "idle" | "saving" | "saved" | "error" | undefined;
  savedAt: Date | null | undefined;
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
      <span className="max-md:sr-only">
        {t`Saved at ${{ time: formatClock(props.savedAt, locale) }}`}
      </span>
    </span>
  );
}

/**
 * What else a person may do with the view's rows: export or print them,
 * import a file, and the table's automations, status circuit and trash.
 * Each is offered only to whoever may; with none, there is no menu.
 */
export function MoreActions(props: {
  onExport?: ((format: "csv" | "json" | "xlsx") => void) | undefined;
  onPrint?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onAutomations?: (() => void) | undefined;
  onCircuit?: (() => void) | undefined;
  onTrash?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { onExport: exportTo, onImport: importFile } = props;
  const toolsOfRows = props.onAutomations ?? props.onCircuit ?? props.onTrash;
  if (!exportTo && !importFile && !toolsOfRows) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolButton aria-label={t`More actions`}>
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </ToolButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {exportTo ? (
          <>
            <DropdownMenuItem onSelect={() => exportTo("csv")}>
              <Download className="h-4 w-4" aria-hidden />
              {t`Export view as CSV`}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportTo("xlsx")}>
              <Download className="h-4 w-4" aria-hidden />
              {t`Export view to Excel`}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportTo("json")}>
              <Download className="h-4 w-4" aria-hidden />
              {t`Export view to JSON`}
            </DropdownMenuItem>
            {props.onPrint ? (
              <DropdownMenuItem onSelect={props.onPrint}>
                <Printer className="h-4 w-4" aria-hidden />
                {t`Print the view`}
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
        {importFile ? (
          <>
            {exportTo ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onSelect={importFile}>
              <Upload className="h-4 w-4" aria-hidden />
              {t`Import a file`}
            </DropdownMenuItem>
          </>
        ) : null}
        {toolsOfRows ? (
          <>
            {exportTo || importFile ? <DropdownMenuSeparator /> : null}
            {props.onAutomations ? (
              <DropdownMenuItem onSelect={props.onAutomations}>
                <Zap className="h-4 w-4" aria-hidden />
                {t`Automations`}
              </DropdownMenuItem>
            ) : null}
            {props.onCircuit ? (
              <DropdownMenuItem onSelect={props.onCircuit}>
                <Workflow className="h-4 w-4" aria-hidden />
                {t`Status circuit`}
              </DropdownMenuItem>
            ) : null}
            {props.onTrash ? (
              <DropdownMenuItem onSelect={props.onTrash}>
                <Trash2 className="h-4 w-4" aria-hidden />
                {t`Row trash`}
              </DropdownMenuItem>
            ) : null}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
