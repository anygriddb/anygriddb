import { isLinkArray } from "../../lib/format";

/**
 * A link field's value in a row's history, by the titles the panel knows.
 * The history keeps the ids of the rows linked (one id, or a list); the
 * row as read holds the rows linked now, each with its title. An id
 * linked now is written by its title; one that is not, by a count, since
 * nothing on the page says what that row is called. Undefined when the
 * value is not a list of ids.
 */
export function linkedTitles(
  value: unknown,
  linkedNow: unknown,
): { titles: string[]; unlinked: number } | undefined {
  const ids =
    typeof value === "string"
      ? [value]
      : Array.isArray(value) &&
          value.every((item): item is string => typeof item === "string")
        ? value
        : undefined;
  if (!ids) return undefined;
  const known = new Map(
    (isLinkArray(linkedNow) ? linkedNow : []).map((item) => [
      item.id,
      item.label,
    ]),
  );
  const titles = ids.flatMap((id) => {
    const title = known.get(id);
    return title === undefined ? [] : [title];
  });
  return { titles, unlinked: ids.length - titles.length };
}
