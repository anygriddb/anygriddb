/**
 * What a change of a setting shows: what it was, struck, and what it
 * became. A creation had nothing before, and a removal leaves nothing
 * after: each shows the one value it has, with no arrow from or to an
 * empty mark.
 */
export function changeShown(
  verb: "created" | "edited" | "removed",
  change: { before: string; after: string },
): { before?: string; after?: string } {
  if (verb === "created") return { after: written(change.after) };
  if (verb === "removed") return { before: written(change.before) };
  return { before: written(change.before), after: written(change.after) };
}

function written(value: string): string {
  if (value === "") return "∅";
  return value.length > 280 ? `${value.slice(0, 280)}…` : value;
}
