# 0191 — Long work is a page, a dialog holds one screen

- Status: Accepted
- Date: 2026-12-06
- Relates to: [0012](0012-react-aria-and-dom-grid.md) (shared controls on React Aria), [0064](0064-imports-read-as-they-are-written.md) (an import read as it is written)

## Context

A table's automations, its status circuit, an import and a new base were
dialogs. Each held more than a screen: the automations a list, an editor
and a record of runs one inside the other; the import a file, the mapping
of its columns, its options and a report; the new base its templates and
three ways to bring a base in. Each scrolled inside itself, under a title
and over buttons that stayed put, at 1440 × 900 already. None had an
address: a link could not open one, the browser's back closed it and lost
what was typed, and a reload lost it too. The field's settings, a dialog
of one task, also ran past the screen.

## Decision

- **A dialog holds what fits one screen**: naming, confirming, choosing.
  It may be wider (`wide`) when its content needs two columns, as the
  field's settings now are, never taller than the screen.
- **Longer work is a page under where it belongs**, in the notebook's
  column (`NotebookPage`), with a link back over its title:
  `/b/<base>/t/<table>/automations/<automation?>` (`?runs=true` for its
  runs), `/b/<base>/t/<table>/circuit`, `/b/<base>/t/<table>/import`,
  `/b/<base>/import` for a new table, `/bases/new` for a new base. A
  table's page finds its table in the catalog first, and says when the
  reader's role does not open it, as the table does.
- **Steps are numbered and addressed** (`Steps`, `packages/ui`): an
  import's file, fields, preview and result, a new base's start and its
  name. `?step=` names the step; a step not reached yet is shown as the
  last one reached before it, so an address kept from an earlier visit
  never shows an empty step.
- **A page with changes not saved asks before it is left**
  (`useLeaveGuard`): a link, the browser's back, or closing the tab. Cancel
  leaves without asking; a save releases the page. An import left while its
  rows are written is followed by the jobs menu, which says when it ends.

## Consequences

- The editors keep their parts and their words; they lose the dialog's
  frame. A journey that opened one finds it in the page's `main`.
- Their addresses can be shared and bookmarked; the browser's back walks
  the steps.
- A new long editor is a page from the start; a dialog that grows past a
  screen is a sign it should become one.

## Rejected

- **A taller dialog, or a drawer:** still no address, still a scroll inside
  a frame, and the back button still loses the work.
- **Steps without addresses:** a reload or a back would lose the step and
  what it held.
