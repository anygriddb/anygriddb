import { Dialog, DialogContent, Kbd } from "@anygriddb/ui";
import { useEffect, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useShortcutList } from "./shortcut-list";

/** Opens the shortcut help from anywhere, e.g. a menu item. */
export function openShortcuts(): void {
  window.dispatchEvent(new Event("ag:shortcuts"));
}

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
  );
}

/** Keyboard help, opened with `?` outside text fields. */
export function ShortcutsDialog() {
  const { t } = useLingui();
  const groups = useShortcutList();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === "?" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !typing(event.target)
      ) {
        event.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("ag:shortcuts", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("ag:shortcuts", onOpen);
    };
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title={t`Keyboard shortcuts`} wide>
        <div className="grid gap-5 sm:grid-cols-2">
          {groups.map(({ title, items }) => (
            <section key={title}>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                {title}
              </h3>
              <ul className="flex flex-col gap-1.5 text-sm">
                {items.map(({ keys, label }) => (
                  <li
                    key={label}
                    className="flex items-start justify-between gap-3"
                  >
                    <span>{label}</span>
                    <span className="flex shrink-0 gap-1">
                      {keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
