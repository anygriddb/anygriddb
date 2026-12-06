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
  ChevronDown,
  Database,
  Download,
  MonitorSmartphone,
  Printer,
  Trash2,
  Upload,
  Workflow,
  Zap,
} from "lucide-react";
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

/**
 * The table's data: export or print the view's rows, import a file, and
 * the rows deleted. Each is offered only to whoever may; with none, there
 * is no menu.
 */
export function DataMenu(props: {
  onExport?: ((format: "csv" | "json" | "xlsx") => void) | undefined;
  onPrint?: (() => void) | undefined;
  onImport?: (() => void) | undefined;
  onTrash?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { onExport: exportTo, onImport: importFile, onTrash } = props;
  if (!exportTo && !importFile && !onTrash) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolButton aria-label={t`Data`}>
          <Database className="h-3.5 w-3.5" aria-hidden />
          <span className="max-md:hidden">{t`Data`}</span>
          <ChevronDown
            className="h-3.5 w-3.5 opacity-60 max-md:hidden"
            aria-hidden
          />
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
        {onTrash ? (
          <>
            {exportTo || importFile ? <DropdownMenuSeparator /> : null}
            <DropdownMenuItem onSelect={onTrash}>
              <Trash2 className="h-4 w-4" aria-hidden />
              {t`Row trash`}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The table's rules: its automations and its status circuit, each a page
 * of its own, offered only to whoever may change them.
 */
export function RulesMenu(props: {
  onAutomations?: (() => void) | undefined;
  onCircuit?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  if (!props.onAutomations && !props.onCircuit) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolButton aria-label={t`Rules`}>
          <Workflow className="h-3.5 w-3.5" aria-hidden />
          <span className="max-md:hidden">{t`Rules`}</span>
          <ChevronDown
            className="h-3.5 w-3.5 opacity-60 max-md:hidden"
            aria-hidden
          />
        </ToolButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
