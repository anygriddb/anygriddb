/**
 * Where a settings page last saved, and how it went: said beside the
 * controls that asked (a section, a form), never in a corner of the
 * window. One mark per page: a save elsewhere on it takes the mark there.
 */
export type SaveMark = {
  /** The controls that asked: a section's or a form's own name. */
  key: string;
  status: "saving" | "saved" | "error";
  /** When it reached the server, once it has. */
  at: Date | null;
  /** What the server refused, in the reader's words. */
  refusal: string | null;
};

/** The mark to draw beside `key`'s controls: theirs, or none. */
export function markOf(mark: SaveMark | null, key: string): SaveMark | null {
  return mark?.key === key ? mark : null;
}
