import type { AdminSection } from "./admin-sections";

/** Folds case and accents: "sécurité" finds "Securite", "TLS" finds "tls". */
export function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * The sections and pages of Administration that hold every word typed in
 * "Find a setting", read in a page's name, its section's and its keywords.
 * A section keeps only the pages found, and goes when none is; nothing
 * typed finds everything.
 */
export function findSettings(
  sections: readonly AdminSection[],
  typed: string,
): AdminSection[] {
  const words = folded(typed).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...sections];
  return sections.flatMap((section) => {
    const pages = section.pages.filter((page) => {
      const text = folded(
        `${section.label} ${page.label} ${page.keywords ?? ""}`,
      );
      return words.every((word) => text.includes(word));
    });
    return pages.length > 0 ? [{ ...section, pages }] : [];
  });
}
