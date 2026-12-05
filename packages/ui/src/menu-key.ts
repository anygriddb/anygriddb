/**
 * Whether a key asks for the focused element's menu: Shift+F10, with no
 * other modifier. Some browsers turn it into a `contextmenu` event of their
 * own, others never do (Safari has no such key), so the menu opens from
 * the key itself.
 */
export function asksForMenu(
  key: Pick<
    KeyboardEvent,
    "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
  >,
): boolean {
  return (
    key.key === "F10" &&
    key.shiftKey &&
    !key.altKey &&
    !key.ctrlKey &&
    !key.metaKey
  );
}
