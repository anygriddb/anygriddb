# Brand

AnyGridDB's mark is a rounded square of the primary colour with a grid of
four cells. The source is [`apps/web/public/icon.svg`](../apps/web/public/icon.svg);
in the app, `BrandMark` (`apps/web/components/brand/brand-mark.tsx`) draws
it in the theme's primary colour, its cells in the colour written on the
primary, so it keeps its contrast in the light and dark themes.

An instance may put its own logo and name where the mark and the
product's name stand (`InstanceMark`, ADR 0072): on the sign-in pages, in
the navigation, on an invitation, on a shared view. Nothing else changes
with it: the page, its type, and its colours stay the product's, and so
does the browser tab's icon.

| File                                   | Use                     |
| -------------------------------------- | ----------------------- |
| `apps/web/public/favicon.ico`          | Browser tab (16, 32 px) |
| `apps/web/public/icon.svg`             | Browser tab, any size   |
| `apps/web/public/apple-touch-icon.png` | Home screen (180 px)    |

The interface is a notebook: the chrome is the desk, the grid is a ruled
page laid on it, text is ink, the grid's lines are the page's rules, and
the red line where the frozen columns end is its margin. Everything else
is white, ink, and one blue for actions. Tokens live in
`packages/ui/src/styles.css`; `tokens.test.ts` holds every text token at
WCAG AA on each surface it is written on.

| Token                | Light     | Dark      | Role                                  |
| -------------------- | --------- | --------- | ------------------------------------- |
| `--ag-background`    | `#f3f4f7` | `#141822` | The desk: sidebar, page backgrounds   |
| `--ag-card`          | `#ffffff` | `#1b2030` | The sheet: grid, panels, dialogs      |
| `--ag-head`          | `#f7f8fb` | `#1f2537` | A sheet's header, gutter, and summary |
| `--ag-foreground`    | `#15213a` | `#e7eaf3` | Ink                                   |
| `--ag-border`        | `#dde1ea` | `#283046` | Lines of the chrome                   |
| `--ag-rule`          | `#ccd3ee` | `#2f3852` | The sheet's rules                     |
| `--ag-strong-border` | `#b3bde8` | `#414c72` | The rule under a header               |
| `--ag-primary`       | `#1f3fae` | `#93a7ff` | Actions, focus, and the mark          |
| `--ag-margin`        | `#d9626a` | `#e38a90` | The margin where frozen columns end   |
| `--ag-warning`       | `#8f4f08` | `#e2a84b` | Notices, on `--ag-warning-surface`    |
| `--ag-success`       | `#1a6b34` | `#7ad49a` | Done, on `--ag-success-surface`       |

`theme-color` and the static icons take the light primary, `#1f3fae`.

A colour rule marks a row with a band at its edge, `--ag-tint-<colour>`,
each at 3:1 on the sheet in both themes; a toast that says something
went through takes `--ag-success` on `--ag-success-surface`.

Type is IBM Plex Sans, with IBM Plex Mono kept for what comes from the
database as is: identifiers, table names, SQL. Figures are tabular
everywhere. Radius says what a thing is: sheets and panels 2 px, controls
4 px, chips round. Only what floats (menus, dialogs) casts a shadow; what
lies on the desk is ruled.

## Scales

Every size, stacking and pace comes from a scale, by its name;
`scripts/check-conventions.mjs` refuses a text size or a stacking written
as a value in `apps/web` and `packages/ui`. A size the scale lacks is
added to it, here and in `packages/ui/src/styles.css`, or not used.
Every step and every shared control in each of its states is on one page,
`/dev/ui`, in development (`CONTRIBUTING.md`).

| Type      | Size  | For                                               |
| --------- | ----- | ------------------------------------------------- |
| `micro`   | 11 px | Capitals, counters, a colleague's name on a cell  |
| `xs`      | 12 px | What describes: metadata, hints, a field's label  |
| `sm`      | 14 px | What is read: cells, values, text, controls       |
| `base`    | 16 px | A dialog's title, a section's title on a page     |
| `title`   | 20 px | A record's title, a dashboard's, an entity's page |
| `display` | 28 px | A page's title                                    |

| Stacking    | What                                                      |
| ----------- | --------------------------------------------------------- |
| `z-lifted`  | Above its neighbours in the same place                    |
| `z-sticky`  | A sheet's cells that stay while it scrolls                |
| `z-gutter`  | The gutter of row numbers                                 |
| `z-frozen`  | Frozen cells of the header and footer; a place to drop    |
| `z-header`  | A sheet's header and footer rows                          |
| `z-corner`  | Where the header or the footer meets the gutter           |
| `z-mark`    | Drawn over cells: a selection, a copy's outline, a pin    |
| `z-handle`  | Laid on a cell or a view: a handle, an editor, a control  |
| `z-panel`   | A panel floating over the page; the veil under the drawer |
| `z-editing` | The row being edited, above the sheet's header            |
| `z-dialog`  | A dialog or a drawer, with its veil                       |
| `z-menu`    | Menus, popovers, tooltips: above everything               |

Controls are 28 px (`xs`), 32 px (`sm`) or 36 px (the default) high,
and a small control keeps a target of 24 px. An icon is 14 px beside
small text (a cell, a chip, a hint) and 16 px elsewhere; only a
pictogram that heads a state (a page that failed, a place to drop a
file, a form sent) and the marks are drawn larger. A bar
that heads a page or a panel is 44 px, a line of a list at least 40 px:
those are layout, not controls.

Motion is short and named: 120 ms for what answers a hover or a press
(`--ag-motion-hover`, every `transition-*` by default), 180 ms for a
panel that slides in (`duration-panel`), on one curve
(`--ease-standard`). With reduced motion asked for, nothing moves.

What the app says goes where the reader looks. A save is said beside what
was saved, as a view's bar says it for its rows: "Saving…", then "Saved
at" and the time, or what was refused (`SavedHere`,
`apps/web/components/shell/save-state.tsx`). A toast is for what can be
undone, what ends out of sight (a job, a mail, the clipboard), and what
changes something elsewhere; a change the page shows needs no word.

A page, a list or a panel that waits draws nothing for its first 150 ms,
then the shape of what is coming, at its size (`Loading` and the
`Skeleton` shapes of `packages/ui`): rows for a list, ruled sections for a
page of settings, lines for text. The shapes pulse in the muted ink, and
hold still with reduced motion. A spinner is for a control at work and for
the app's first load.

A dialog holds what fits one screen: naming, confirming, choosing. Work
that takes longer, or more than a screen, is a page with an address of its
own (a table's automations, its status circuit, an import, a new base),
reached from where it belongs and with a link back to it. A page of steps
numbers them (`Steps`), each at its own address, and a page left with
changes not saved asks first (`useLeaveGuard`).

A menu is named by what it holds: a table's bar has "Data" and "Rules", not
an unnamed "…". What a screen's bar does, the command palette offers too,
with its keys beside it, from the one list the keyboard help shows. A
control's hint is the shared `Tooltip`, which the keyboard opens as the
pointer does.

A bar keeps one line, so that the rows keep theirs: what does not fit folds
behind one button that unfolds it in a second band (a table's view settings
under 1280 px, `useFoldedTools`). One thing has one name in every view: the
rows with nothing in a grouped field are "No value". A line that says when
something expires is never cut short.

## Rules

- Use `BrandMark` for the product in the app's chrome, not a generic grid
  icon.
- Keep the mark square.
- Pictures of the product are screenshots of the product, never generated
  images.
