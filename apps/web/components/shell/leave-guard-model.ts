/**
 * Whether a move from one address to another leaves the page: a step of
 * the same page, or its search, stays on it; another path leaves it.
 */
export function leavesPage(from: string, to: string): boolean {
  return trimmed(from) !== trimmed(to);
}

function trimmed(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end);
}
