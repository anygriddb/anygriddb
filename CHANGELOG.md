# Changelog

What changes for those who run or use an instance. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html): until
1.0, a minor version may change what an operator must do, and says so
first.

## Unreleased

## 0.22.3 - 2026-12-06

**Nothing to do before upgrading.** After it, a SQL Server table exposed
before that has a column whose name holds a double quote or a closing
bracket shows it, with its own rights, once its fields are refreshed
(Administration, Sources: Refresh fields, beside the table); an
OpenSearch table fills its objects at its next copy (Refresh now, or its
schedule).

### Fixed

- A paste of more than 500 rows is one step: one undo takes it all
  back, a table that asks for a reason asks once, and leaving the page
  asks first until its last row is sent. It was a step for every 500
  rows, asked as many reasons, and a page left between two of them lost
  the rest without a word.
- A change of more than 500 rows (a paste, a fill, a range cleared) that
  the server refuses after its first request stops there, keeps on the
  page the rows saved before the refusal, says how many, and undo takes
  them back. A paste went on with the rows after the one refused and
  added the rows it needed below; a fill or a range cleared showed every
  row as it was before, and undo passed over it.
- Two changes of one cell that both fail, the server out of reach, show
  what the cell held before the first. The cell showed the first change,
  which no save wrote, until the page could read the row again.
- A SQL Server source shows every column its account may read, whatever
  its name holds. A column whose name held a double quote or a closing
  bracket was left out of the table as if it could not be read, and a
  column named in brackets, such as `[code]`, took the rights of the one
  named `code` beside it: shown as one that may be changed, it was then
  refused by the server.
- An OpenSearch source copies an object's fields that its documents
  write with dotted keys (`"ship.city": "Lyon"`, as logs often come):
  they are gathered into the object, as the index maps them. The copy
  showed that object empty for those documents.

## 0.22.2 - 2026-12-06

**Nothing to do before upgrading.**

### Changed

- A SAML provider signs people in whether it signs the assertion or the
  whole response, as most do by default; both were required, and a
  provider set as it came was refused at every sign-in. A response with
  neither signature is still refused (ADR 0194).

### Fixed

- Leaving a page (closing its tab, reloading it, typing an address) while
  a change could not yet reach the server now asks first, in the
  browser's words: a value still being typed in a cell, a paste of more
  than 500 rows, which goes in several requests, or one change too large
  for the browser to finish after its page. Such a paste was left half
  written, and the value lost, without a word. A small change still goes
  even when the page is left at once, without asking.
- A Google Sheet's link that already gives a file is read as it is: a
  query that answers CSV (`/gviz/tq?tqx=out:csv`, which may name its
  sheet) brought the first sheet in place of the one it names, and a
  sheet published to the web at its older address (`/spreadsheets/d/<id>/pub`
  or `/pubhtml`) was asked by its export, which needs the sheet shared by
  link as well. Both since 0.22.1.
- An import from a link answers that no file could be read when its
  time runs out while an address it was sent to is looked up: it was a
  server error. An empty file, sent or at a link, is said to be
  unreadable, no longer too large.
- A page opened while something changed now shows it: a table's first
  copy of a client's database that arrived as the page opened, or another
  person's change made then, stayed unseen until the page was read again.
  The page's realtime link says how long the page has been reading, and
  the server answers whether anything changed meanwhile (ADR 0193), from
  when the page asked, however long the server took to know its session.

## 0.22.1 - 2026-12-06

**Nothing to do before upgrading.** This release holds all of 0.22.0,
which was never published: read its section below too. A script that
calls the app's own `rows.read` with the flat list `filters` must send
`filter` instead (0.22.0, Breaking).

### Added

- An import reads a share link as its file. A Google Sheet's link, the
  address the browser shows or the one its Share button copies, gives
  the sheet it shows; a link from Google Drive, Dropbox, SharePoint,
  GitHub, or GitLab gives its file. The file must be shared with anyone
  who has the link (ADR 0192).
- A new base takes a workbook from a link as well as from a file: a
  Google Sheet's link brings all its sheets, each one a table to keep or
  leave, as a workbook sent does.

### Changed

- A new account's first page offers to import a spreadsheet beside a new
  base: it opens the new base's page on a workbook, sent or read from a
  link. Its "Connect a database" opens the form of a new source rather
  than the list of sources.
- A source's connection is set on a page of its own, no longer in a
  dialog that ran past the screen with its buttons at the bottom:
  "Add a source" opens `/admin/sources/new`, a source's "Edit" opens
  `/admin/sources/<id>`, with a link back to the sources over the
  title. Leaving the page with something typed and not saved asks
  first; Cancel and Save go back to the list.

### Fixed

- A date and time written with an offset past 15:59 either way
  (`+16:00` to `+23:59`, which RFC 3339 allows and PostgreSQL does not
  keep) is refused as an invalid cell, written as it is or by typecast,
  and an import no longer reads such a column as dates and times; the
  write failed with a server error. A role's end and an access review's
  due date with such an offset are refused as invalid input. The API's
  document says it: a date and time field takes `Z` or an offset of at
  most 15:59. No zone in use goes past 14:00.
- A field that asks a reason for every change says so in its column's
  header to a screen reader, as a field that requires a value does: it
  read only "*" there.

## 0.22.0 - 2026-12-06

Tagged and never published: the checks run before its release found a
server error on the public API, fixed in 0.22.1, which holds everything
below.

**Nothing to do before upgrading.** A script that calls the app's own
`rows.read` with the flat list `filters` must send `filter` instead (see
Breaking); the public API and the views saved are not concerned.

### Breaking

- The app's `rows.read` no longer takes the flat list `filters` an older
  page sent: a client sends `filter`, a group of conditions, as the app
  has for many versions. A view saved with flat filters is still read,
  and becomes a group when it is opened. Nothing to do on an instance.

### Added

- A short product tour on the first grid that has rows: five steps for
  the bases list, the views, filter and search, opening a row, and the
  command palette. Skip or Finish keeps it done in that browser; the
  grid's keyboard tips show after it. Escape skips it.
- When an administrator acts as someone, the owners of every base that
  person can reach are told at once (one notice per owner listing those
  bases), as they already were for emergency access.
- A field's settings open from the list of fields in a table's bar, for
  whoever may change them: in a board, cards, a list, a calendar, and
  the grid on a phone, which have no header to their columns.

### Changed

- A refused input (`invalid_input`) names, in `detail`, the first field
  the request got wrong (`rowIds`, `values.amount`), on the REST API and
  in the app alike. The path stops before any part that is not a plain
  name or an index: text the request carried is never said back.
- The interface reads at one scale: cells, values and the grid's headers
  are 14 px (they were 13), small labels 11 px, titles 20 and 28 px, and
  icons 14 or 16 px. A colour rule's band at a row's edge is darker in
  the light theme and lighter in the dark one, so it shows on the sheet
  in both; a toast that says something went through takes the theme's
  own green. With reduced motion asked for in the system, nothing in the
  app moves.
- Administration lists its pages in one rail beside the page, each under
  its section, so that every page is one click from any other; under
  1280 px they are one list above the page. "Find a setting" narrows the
  rail to the pages whose name or keywords hold what is typed (TLS finds
  Relaxed requirements and Mail and sign-on), and the command palette
  finds them by the same words. The notice of a newer release and the
  one of channels paused after failing are lines of the Overview, no
  longer above every page. Security's first page is now "Policy",
  Connections' "Mail and sign-on", Sharing's "Access without sign-in"
  and "Webhooks and automations", at `/admin/sharing/webhooks`: its old
  address, `/admin/sharing/access`, opens the new one.
- What the app says to everyone in it takes one line of 36 px over the
  page, in one order: acting as someone, maintenance, a lost connection,
  then the instance's announcement; "+ n" opens the others, and a line
  cut short opens whole. Each reader can dismiss the announcement, which
  stays away in that browser until its text changes. A view's description
  is read from a mark on its tab instead of a band over its rows, and
  "Local settings" in the bar says why a reader's changes to a view stay
  in their browser.
- A settings page says beside the setting how its save went: "Saving…",
  then "Saved at" and the time, or what the server refused, under the
  section's title or next to the form's button, as a view's bar does for
  its rows. The toasts that said "Saved", "Settings saved", "Done", or
  that repeated what the page already shows (a role changed, a member
  added, an attribute removed) are gone. A toast is kept for what can be
  undone, what ends out of sight (a job, a mail, the clipboard, a test of
  a connection), and what changes something elsewhere (sessions ended,
  tables added to another base); "Done" after an account's action now
  says which, for whom.
- A page, a list or a panel that waits draws nothing for its first
  150 ms, then the shape of what is coming, at its size, so that nothing
  moves when it arrives: Administration's pages and lists, the home page,
  a table, the navigation, the row's comments and history, dashboards and
  their widgets, the dialogs' lists. The shapes pulse, and hold still when
  the system asks for reduced motion. A spinner is left only in a button
  at work and for the app's first load.
- A table's automations, its status circuit and an import are pages under
  the table's address, with a link back to it: `…/automations` lists the
  automations on the left and opens one on the right
  (`…/automations/<id>`, its runs at `?runs=true`), `…/circuit` edits the
  circuit, `…/import` reads a file in four numbered steps (the file, its
  fields, a preview of its first rows across the page's width, the
  result). A new table imported into a base is at `/b/<base>/import`, a
  new base at `/bases/new`, in two steps (where it starts, then its name
  and what it keeps). Each step has its own address, so the browser's
  back returns to the one before, and a link opens the same screen. A
  page left with changes not saved asks first. An import left while its
  rows are written goes on in the jobs menu. The field's settings stay a
  dialog, wider and in two columns, so that they hold on one screen.
- The command palette (Ctrl K, ⌘ K on a Mac) offers what the screen on
  view lets the reader do, first, under "On this screen": on a table, add
  a row, show or hide fields, filter, sort, group, row height, colour,
  search, undo and redo, export, print, import, the row trash, the
  automations, the status circuit, a new view, the view's link and the
  base's settings. What the reader may not run is not offered, as the
  table's bar does not offer it. A command shows its keys beside it, from
  the same list the keyboard help (?) draws, which the palette now opens
  too. The table's "More actions" is two named menus: "Data" (export,
  print, import, row trash) and "Rules" (automations, status circuit). A
  button's hint opens from the keyboard as from the pointer: the
  browser's own tooltips are gone from buttons and links.
- Under 1280 px, beside the navigation, a table's bar keeps one line:
  the view's settings (fields, sort, group, row height, colour) fold
  behind one button, as on a phone, and the filter stays.
- The rows with no value in a grouped field are "No value" in every
  view: a grouped grid, cards, a chart's key and a printed view said
  "(empty)".
- The navigation draws a base's "Dashboards" line under the base on
  screen alone, when it has a dashboard or the reader may make one,
  instead of under every base unfolded.
- A row's history writes a changed link by the titles of the rows linked
  now, and counts those no longer linked, instead of their ids; a change
  of one field offers "Put this value back" without "Put the row back"
  under it. A base's history shows what a creation made, without an
  arrow from an empty value.
- A shared link says its expiry whole, on a line of its own, and its
  first choice of expiry is "Longest allowed". A base's settings say
  once, not under every table, how a rule narrows a role, and a
  person's role on a table is as wide as its words. Administration's
  empty lists of webhooks and automations say where one is made.

### Fixed

- A value typed in a cell, or any other change, is saved even when the
  page is left at once (an address typed, the tab closed). The change
  waited for the page's next task before it was sent, and a page left in
  between lost it, one time in a few; a change sent is now finished by
  the browser after its page is gone, as long as it is small.
- The total a large table shows from its statistics is never below the
  rows a page has already reached: statistics taken before an import or
  a copy said fewer rows than the last page held until they caught up.

## 0.21.10 - 2026-12-05

**Nothing to do before upgrading.** An import from a link needs the
instance to reach the Internet over HTTPS.

### Added

- An import reads its file from a link: paste the public HTTPS address
  that downloads it, under the place a file is dropped. The file is read
  once, through the same checks as a file sent; an address on a private
  network is refused, and one that opens a web page (a sign-in, a file
  shown on a page) is said to. The instance must reach the Internet over
  HTTPS for it.

### Fixed

- A view's filter left without Apply (Escape, a click beside it) lets go
  of what was written in it. Its next opening showed the conditions
  dropped instead of those the view applies, and Apply then saved them.
- Acting as someone asks why each time. A reason typed then cancelled
  was offered again at the next opening, for the same person or, without
  leaving the page, for the next one, who is told it.
- The colour rules dialog opens on the rules as they are. A rule added
  then cancelled came back at the next opening, and rules changed since
  the last one (an undo, a field put in the trash, someone else's save)
  were not shown, and the next save wrote the old ones back.
- A view saved while one of its fields is in the trash keeps that
  field's colour rules and the conditions its form puts on it: once the
  field is restored, the view colours its rows and asks its questions as
  before. They were lost.
- A path with a part that starts with a dot, such as `/.git/config`,
  answers 404 instead of the app's page, whose 200 told a scanner the
  hidden file was there.

## 0.21.9 - 2026-12-05

**Nothing to do before upgrading.** Administration is now reached from
the account's menu.

### Changed

- A table's header names its base, a link back to it. A view that a
  filter or a search left empty offers to clear them. A row's button to
  open it, its comments and its marks stay in view; on a touch screen,
  the small buttons that a pointer reveals (a base's or a table's menu,
  pin, edit a field) show at once. Administration is reached from the
  account's menu. An empty home offers one thing to do: enable a second
  factor first where the instance asks for one, create a base, or ask an
  administrator. The row panel's Comments and History tabs move with the
  arrow keys.

### Fixed

- A page left while a part of the app was still loading no longer reloads
  itself in place of the page asked for: in Firefox and Safari, a link
  followed or an address typed just as a page opened could bring the person
  back to it.
- Shift+F10 opens the grid's cell menu in Safari too, which never turned
  the key into a menu, though the list of shortcuts offers it; in every
  browser the menu opens under the active cell.

## 0.21.8 - 2026-12-05

**Nothing to do before upgrading.**

### Security

- **An automation's runs and a webhook's deliveries name only the rows
  their reader's rule lets them read** (GHSA-8mxh-qwch-5gpw). Someone who
  manages a table's automations or webhooks through a made role, under a
  row rule, could read there which of the rows kept from them changed,
  and when, and in a run on one of them what its steps said, what its
  scripts logged included. Such a run now says when it ran, how it was
  started and whether it held, and of its steps only their kind and
  whether each held; such a delivery does not say which row it was about.

## 0.21.7 - 2026-12-05

**Nothing to do before upgrading.** After it, an automation run now from
its settings acts as whoever runs it, not as its author (Security).

### Security

- **A button or a run started now no longer acts, through its author's
  automation, where its starter may not** (GHSA-6fvg-c86q-98fp). A member
  who may write a table's rows could press a button on any row by naming
  it, one their row rule keeps from them included, and through a button
  field their field rule hides (since 0.1.0); someone who may manage the
  table's automations through a role made without "Write rows", or with a
  row rule, could run another person's automation now on any row (since
  0.9.1). Either way the automation acted on that row with its author's
  rights. Now a button is pressed only on a row the presser's rule lets
  them write, through a button they see, and the automation still acts as
  its author; an automation run now acts as whoever runs it, with their
  own rights, rules and exports. An automation's runs say who started
  each one, on which row.

- **Comments on a row a member's rule keeps from them are no longer
  theirs to count, change or delete** (GHSA-46r6-fr43-92x7, since 0.1.0).
  A member whose row rule kept some rows of a table from them could still
  read how many comments each of those rows held, by naming its key, and
  change or delete the comments they had written there before the row
  left their rule, naming people in them, who were notified. No value of
  such a row and no comment's text was read. Now comments are counted
  only on the rows a person's rule lets them read, and a comment is
  changed, deleted or resolved only by someone whose rule lets them
  comment on its row.

### Fixed

- **A notification channel refused changes nothing.** A heartbeat made or
  changed with a schedule that is not one was refused, yet saved: made, or
  renamed with its address and settings changed, and its failures cleared.
  The schedules are checked first now, and a channel, its schedules and
  the line on the sign-in trail are written together or not at all.

## 0.21.6 - 2026-12-05

**Nothing to do before upgrading. After it, look at the automations of a
table where a field was deleted for good and a field of the same name
made since** (Security). An automation that names a field that no longer
reads is held, and says so in its settings, until someone saves it
again.

### Security

- **An automation no longer acts through a field made under the name of
  one deleted for good** (GHSA-68h2-fw4m-3352). Someone who may change a
  base's fields but not its automations (a role made with "Manage the
  schema" and without "Manage automations", since 0.9.1) could put a field
  an automation names in the trash, let it be deleted for good (by the
  trash's retention, or by whoever empties it), then make a field of the
  same name, a formula for instance: the automation took it up in its
  conditions, its watched fields, the fields it writes and the values it
  sends, and ran with its author's rights. Its author's automation could
  so delete or change rows the field's maker may not, add rows to another
  table, or mail a row's values to an address their field held. Now every
  place an automation names a field deleted for good names a deleted field
  instead, which no field made later takes up; a script that may read it
  is held until it is read and saved again. An automation that names a
  field in the trash or deleted does not run, says so in its table's
  automations, is logged once and counted
  (`anygriddb_automation_fields_gone_total`), until someone who manages
  automations sets it again; saving it as it is is refused. What to look
  at: the change trail says who deleted each field and who made the field
  of the same name, and an automation's runs say what it did.

### Changed

- **An application can be given a base reached through some of its
  tables.** Its consent page listed only the bases a person holds a role
  on as a whole, and refused the others; it now lists every base an API
  token of theirs reaches something of, and says beside each what: the
  whole base, or only the tables named. The consent and the page read the
  same answer, and the application's token reaches no more than a
  personal token of the same bases: what each use reads is the person's
  roles at that moment.

### Fixed

- A form field shown only on the answer to a field deleted for good since
  was shown to every answer, its condition dropped. Its condition now
  names a deleted field, which no field made later under the same name
  answers: the field stays hidden, on the form and its link, and the
  form's editor says why until its condition is set again. A field the
  table requires stays shown, as before.
- An automation whose condition names a field in the trash stopped every
  automation of its table from reacting to that table's rows, the time
  the field stayed there. It is held alone now, and the others run.
- In Administration, an account's number of bases counted roles that had
  ended and bases in the trash, and left out the bases reached through a
  role on some of their tables, and sorting accounts by it did the same; a
  group's counted ended roles and the trash too. Both count the bases
  reached now, by the account's own roles and its groups'.

## 0.21.5 - 2026-12-05

**Nothing to do before upgrading. After it, look at the public links,
calendar feeds and webhooks whose filter names a field converted, given
other options or deleted since the filter was saved** (Security, the
fourth line). A view whose filter no longer reads shows no rows and says
why; saving its filter again restores it. An API client that sends "is
not" or "is none of" an option the field does not have, or a range
without two ends, is answered `invalid_filter` (Changed).

### Security

- **A new password is refused when it is one of the 10,000 passwords
  people choose most among those of 12 characters or more, the account's
  email address or the part before its @, or the instance's name**,
  whatever its case (OWASP ASVS V6.2.4, V6.2.11, V6.2.12). It holds
  wherever a password is set: at sign-up, the first administrator's
  included, when a sign-up's link is opened, on a change, and through a
  reset link, which also sets the first password of an account made in
  Administration or from the command line. The list ships with the
  application: nothing is sent outside the instance. A password set
  before keeps working, until its holder changes it. The refusal reads
  `password_too_common`.
- **What a session or a token reads is answered with
  `Cache-Control: no-store`** (OWASP ASVS V14.3.2): the app's
  procedures, the tables' API, Administration's API, MCP, a row's files
  and their thumbnails, a calendar feed, and every refusal. Without it, a
  browser could keep rows on disk once their reader had signed out of a
  shared machine; a row's file was kept an hour, a calendar feed five
  minutes. The application's own files keep their year, and its page,
  the instance's logo and the OAuth server's metadata what they said.
  MCP answers now carry the headers every other answer has,
  `X-Content-Type-Options: nosniff` and the policy that nothing frames
  them included.
- The application's page allows no base element (`base-uri 'none'`, OWASP
  ASVS V3.4.3): it uses none, and one slipped into it could not change
  where its relative addresses lead. It allowed one of its own origin.
- **A filtered view's public link, its calendar feed, a dashboard on it, a
  link field's choices and a webhook no longer let out more when a field
  their filter names is changed or deleted** (GHSA-gcwj-952j-3whx).
  Someone who may change a base's fields but not its views (a role made
  with "Manage the schema" and without "Manage views", since 0.9.1; a
  base's owner, under a member's own calendar view and its feed) could
  make such a filter keep fewer rows out than it was written to: by
  converting the field to another type (a value the field no longer takes
  was skipped); by renaming or removing an option that an "is not", "is
  none of" or "has none of" condition keeps out; by converting a field a
  rollup reads, so that the rollup read as empty; or by putting the field
  in the trash until it was deleted for good, which took its conditions
  out of the filter (and a field made later under its name took them up).
  A filter, or the fields a link shows or a form asks, stored in a form
  that no longer read was dropped as well. Every version from 0.1.0 to
  0.21.4. Such a filter now keeps every row out until someone who may
  change it saves it again: a link and a dashboard answer
  `invalid_filter`, a feed answers as one that no longer exists, a link
  field offers and takes no row, a webhook sends nothing (said once in the
  log, counted each time in `anygriddb_webhook_filters_refused_total`),
  and the view shows no rows with a notice that says why. Its condition on
  a field deleted for good stays, as one on a field that no longer exists,
  in views, webhooks, row rules, link fields' choices and rollups'
  conditions. A link whose shown fields or form no longer read is closed
  (`invalid_view`). One webhook's filter no longer holds back the table's
  other webhooks. **To check:** a public link, a calendar feed or a
  webhook whose filter names a field converted, given other options or
  deleted since the filter was saved, and what it sent then; the change
  trail says who changed the field and when.

### Changed

- **A request's range is refused as `invalid_filter` unless it has two
  ends** (`is_between` with `["1", "5"]`, a blank end leaving it open),
  in the app, a view's settings, the REST API and MCP, before anything
  is read. It was refused only once the query was built, and as
  `invalid_view` in a view's settings. A range already stored is read
  as before, and refused where it is applied if it does not read.
- **"Is not", "is none of" and "has none of" an option the field does
  not have are refused as `invalid_filter`** in a REST or MCP request's
  filter, in a row rule (saved, or as it is read: it then keeps every
  row from whoever it binds, as a rule that does not read does), and as
  `invalid_webhook` in a webhook's: they kept nothing out. A webhook's
  condition is checked when it is saved as its deliveries read it: a
  value its field does not take is refused then.
- **A view's filter is saved as the person saving it saw it**: a
  condition on a field in the trash no longer comes back into it when the
  field is restored. While such a field is in the trash, the view shows
  no rows, and its notice offers to save the filter without it.
- **A view as the API gives it names the settings it cannot apply**
  (`config.unreadable`: `filter`, `hiddenFields`, `form`), and a table's
  webhooks say whether their filter still reads (`filterBroken`).

### Fixed

- A division in a formula, and a mean a rollup or a formula computes,
  is rounded once to 20 decimals, half away from zero, on a table
  AnyGridDB stores and on a PostgreSQL source. It was rounded first at a
  scale of PostgreSQL's own, which could turn a 21st decimal of 4 into a
  5: `1 / 20002` read `0.00004999500049995001` instead of
  `0.00004999500049995`. MySQL, MariaDB and Oracle already rounded once,
  and SQL Server wherever its field does not say it may round.
- **A list keeps an item that holds a comma, a semicolon or a quote**
  through a CSV or Excel export and its import, and through a copy and
  its paste: a multiple select's option `a,b` came back as two options,
  `a` and `b`, or was refused, and so did a person whose name holds a
  comma. A list's item in such an export (an option, a person, a linked
  record, a file, a lookup's value) that holds a comma, a semicolon or a
  line, starts with a double quote, or starts or ends with a space is
  now written in double quotes, a quote in it doubled (`"a,b", plain`);
  an import, a paste and the API's `typecast` read it back whole. A list
  without quotes means what it meant: `a, b` is still two items.
- **A text that starts with an apostrophe before `=`, `+`, `-` or `@`
  comes back as it was through a CSV export and its import.** The export
  put its apostrophe before a formula, and an import that took it off
  could not tell `=x` from a text written `'=x`: `'=x` came back as
  `=x`. Such a text now gets one apostrophe more (`''=x`), and an import
  told to take the export's apostrophe off takes one, whatever the
  field. A spreadsheet still runs no cell of the file. A select whose
  options are both `=x` and `'=x` reads a CSV as the export wrote it,
  and an Excel or JSON file, which nothing guards, as it is.
- **A form shows a field that depends on a number as the row its answers
  make would match the same condition in a view**, and a grid tints a
  row by a number as its filter would. The form read a number as a
  float, as JavaScript writes it: it took `0x10` for 16 where a view's
  filter takes no such number, and could not tell
  `12345678901234567890` from `12345678901234567891`. It now reads the
  condition's number as a view's filter does, an answer as its field
  keeps it (`1 500` is 1500), and compares them exactly.
- **A formula shown in a field's settings can always be saved again.**
  The settings show a formula with spaces between its parts and its
  fields by their current names; a formula near 4,000 characters, or
  whose fields were renamed longer, came back longer than the 4,000
  characters a formula could hold, and saving the field was refused as
  `invalid_formula`. The 4,000 characters now count the formula without
  the spaces between its parts and with each field as one, which is the
  same however it is written. Its text, spaces and fields' names
  included, may hold 256,000 characters (`formula.text_chars`). Near the
  limit, a number or a function's name is counted as the settings write
  it: `.5` as `0.5`, `AVG` as `AVERAGE`.

## 0.21.4 - 2026-12-05

**Nothing to do before or after upgrading.** A script that read a
write's `500 internal_error` while PostgreSQL stopped or filled up reads
`503 database_unreachable` or `507 database_full` now (Fixed, below).

### Security

- **On SQL Server, a text compared by a part of it takes `[` as itself**
  (GHSA-58h5-fj6q-r5v3): a condition that contains, starts with or ends
  with a text, and a search, on a client table read from SQL Server.
  Its LIKE read `[` as the start of a set of characters, and only `%`,
  `_` and `\` were escaped: a row rule "starts with `[PUB]`" matched
  every label starting with P, U or B, and a member under it saw rows,
  or values of a field shown on some rows only, that the rule was
  written to keep from them. The other engines read `[` as itself.
- The image no longer carries glob 7.2.3, which the spreadsheet writer's
  zip library pulled in (GHSA-c6wh-w8c3-cv3g): it takes glob 14.0.6, as
  the rest of the image already did. AnyGridDB never reached the path
  the advisory fixes, a glob with an absolute pattern to ignore; image
  scanners named it.

### Fixed

- The API's documents, the tables' and Administration's, say that any
  request may be answered 431: Node refuses an address and headers
  longer than 16 KB together before the request is read, a long filter
  or list of ids included.
- `GET /api/v1/bases` and the MCP tool `list_bases` list a base reached
  through roles on some of its tables only, as when a member's role is
  given table by table: until now they left it out, while its tables
  and records answered the same token. Such a base comes with `role`
  null and no `permissions`, which say what is held on the base itself;
  its list of tables says what the token reads.
- **A write under way when PostgreSQL stops, restarts or crashes answers
  `503 database_unreachable`,** as one that finds it down does. It
  answered `500 internal_error` now and then, which reads as a fault of
  the application. What it had not committed went with the session. A
  job that loses its database so says the same, and a read of many rows
  in turn (an export) that loses it ends at once: it waited forever, and
  kept a connection of the pool. `anygriddb_database_unreachable_total`
  counts these connections too.
- **A write that PostgreSQL refuses for a full disk answers
  `507 database_full` each time it says so,** the write it was making
  when it stopped included. As it stops, PostgreSQL tells that
  statement its disk is full; the rollback that followed on the closed
  connection failed in turn, took the place of what PostgreSQL said,
  and the write answered `500 internal_error`. A write from a page,
  refused so, carried the code under the status 400. Each refusal is
  counted in `anygriddb_database_full_total`, and a job that meets one,
  or loses its database, is logged as a request is.
- **A start refused for its settings ends on the sentence that says
  why,** and a code that says it failed: a database that asked for a
  password none was given, refused the sign-in or did not answer, a
  setting of the environment, a certificate or key file that cannot be
  read or used, a files' folder that cannot be written. A stack followed
  the sentence, and for the database a second failure of its own, which
  buried the cause. `anygriddb database prepare` given a database that
  gives no connection says so in one sentence too.

## 0.21.3 - 2026-12-04

**Nothing to do before or after upgrading.** A script or client that gave
a role on a table, by an account's id, to someone the base does not
reach yet is answered `unknown_account` now: it invites that person to
the base first (Security, below).

### Security

- **A role on a table is given only to someone its base already
  reaches** (GHSA-x8c4-3h24-53fg): a role there, on the base or one of
  its tables, their own or a group's, current or ended. Anyone else is
  invited by address, as on the base's screen. Given any other id, the
  call answers as for an id that names no account. Until now someone
  who manages a base's members could give a table's role to any account
  of the instance by its id, without an invitation, and then see that
  account's address and name among the table's people.

## 0.21.2 - 2026-12-04

**Nothing to do before or after upgrading,** unless something reaches
the instance over TLS 1.2 with CBC suites alone: it is refused now
(Security, below). Fields added to one table at the same moment each
take a place of their own.

### Fixed

- **Fields added to one table at the same moment each take a place of
  their own.** Each moves the fields after its place; two at once
  deadlocked on those fields, or each missed the other's new field and
  left two in one place, so the order of the table's fields was no longer
  certain. One waits for the other now, on AnyGridDB's own tables, a
  client's table and a table of a base put in a source.
- **Listing one's jobs no longer warns in the log** that it checks a right
  it does not declare: whether a finished export or snapshot may still be
  downloaded asks the same rights as the download itself.

### Security

- **Over TLS 1.2, the instance offers only suites that authenticate what
  they encrypt:** AES-GCM and ChaCha20-Poly1305, with an ECDHE exchange.
  It also offered AES-CBC, some suites with SHA-1, as Node does by
  default. TLS 1.3 is unchanged. A client that offers nothing else over
  TLS 1.2 is refused; no browser or HTTP library of the last ten years
  is such a client. A proxy in front that forwards over HTTPS must offer
  one of these suites, as every current one does. A certificate renewed
  or replaced keeps the same list.

## 0.21.1 - 2026-12-04

**Nothing to do before or after upgrading.** A field shown on some rows
only no longer reads its value on the others on a client's SQL Server or
Oracle table that stores it as a float; a table with many formulas on a
MySQL or MariaDB source asks much less memory of its server.

### Fixed

- **A count, a footer, a chart and a page that shows some fields compute
  only the fields they read.** Each carried every field of its table,
  each formula computed and each link and lookup read, and MariaDB
  compiles them all: a footer of six figures over a table of 160
  formulas held 2.1 GB of a MariaDB source's memory, 7 MB now, and the
  count read beside each page of it some 240 MB. A table with many
  formulas on a MySQL or MariaDB source asks much less of its server.
- **A MySQL or MariaDB date and time read in a zone is read where it is
  used,** not through a subquery each time, which MariaDB holds some
  2 MB for: a page of those 160 formulas takes half the memory it took.
- **A lookup or a rollup of a list whose formula reads a number or a date
  out of text** no longer fails its table's page with a syntax error:
  the end of the formula's pattern was replaced by the link's condition.

### Security

- **A field shown on some rows only (ADR 0144) holds nothing on the
  others, on a client's table that stores it as a float:** SQL Server's
  `float` and `real`, Oracle's `FLOAT`, `BINARY_FLOAT` and
  `BINARY_DOUBLE`. A page carried the stored value on every row, those
  it said hid the field included, and a filter or a sort read it there
  too; since 0.15.2. And a field of a client's Oracle table read as a
  date, hidden from a reader, no longer answers a filter on its day,
  which read what it stores on every row. **Look at who holds such a
  rule on such a table: they could read what it hid.**

## 0.21.0 - 2026-12-04

**Before upgrading:** a script that makes, changes, lists or runs
automations or webhooks with an API token, or sets the map's tile server
with a token of the administration API, is now refused: move it to the
screens. **After:** each sealed row of a client's table gets one
`resealed` entry in its trail, and the Security entries below say what
to look at for each fault this version closes (advisory
GHSA-jpf4-7rrf-983x).

### Breaking

- **An API token no longer makes, changes, lists or runs automations or
  webhooks** (ADR 0178): they went on once it was revoked. A script that
  does is answered `access_denied`: do it from the table's screens. What
  such tokens made still runs: **look at your tables' automations and
  webhooks.** The REST API and MCP are not concerned.
- **Files, prints, links, calendars, webhooks, automations and tokens
  hold only what a role with the export lets out** (ADR 0179). For
  someone who reads more through another role, they held all of it. A
  file made before for someone in that case is no longer served: export
  it again. A script is refused a table its author may not export, and
  a table's rows are not copied for someone whose exporting roles show
  only part of them. A token reads files, comments, the trash, a base's
  activity and row counts the same way, and an automation's conditions
  read no more than it may take out.
  **Look at the public links, calendars and webhooks of people who hold
  a role without the export beside one with it.** Nothing changes for
  someone whose roles all export.
- **A token of the administration API no longer changes the map's tile
  server or its credit:** the server every map asks learns which places
  the instance's people look at, and a token gives no proof. A script
  that sets them is answered `admin_token_setting`: set them in
  Administration.

### Fixed

- The container's health check, `anygriddb health`, loads its probe
  alone: some 57 MiB for under a tenth of a second. It loaded what every
  command needs, PostgreSQL's client and each client engine's driver among
  them: some 145 MiB and a quarter of a second, every ten seconds in the
  bundled composition, beside the application and within its memory
  limit. With the application held to 320 MiB, the kernel stopped it
  while a table was being filled. The other commands load what they use
  when they are asked for.
- A migration that fails as it runs is named. The start said "database
  migration failed" and the kinds of the errors; it now says which
  migration failed with PostgreSQL's code, whether this start kept the
  migrations before it (the version that ran before then no longer
  starts on the database), and to correct the cause, which PostgreSQL's
  log names, and start again. A channel told of `migration.failed` is
  given the migration's name, where one that shows a sentence read
  "Migration startup failed", and hears it at once where the application
  migrates as the tables' owner (on a PostgreSQL of your own); it heard
  it only once the application started again. In the bundled
  composition `prepare` reaches no channel, and the event still waits for
  the application's next start.
- A MySQL or MariaDB `DATETIME` before 1970, or after 2037, was read in
  UTC where it is in the source's zone, and written so: `CONVERT_TZ`
  leaves such a value as it is, and MySQL's zone tables end in 2037. A
  birth in New York in 1955 read five hours early. The same held for a
  day, an hour or a format of such an instant in the reader's zone, and
  for a text that names its offset. Outside 1970 to 2037 the zone's
  offsets now come from the instance's own zone data (ADR 0187). A seal
  of such a value made before is compared as it was made, then sealed
  again in the source's zone, as every seal of format 2 is.
- A statement read from a MySQL or MariaDB source stays prepared on its
  server only until it has answered: up to 64 stayed on each connection,
  and MariaDB holds a prepared statement whole, hundreds of megabytes for
  a page of many formulas.

### Security

- An administrator who takes the bases of someone whose work they hand
  over, or whose account they delete, says why: the reason is on the
  change trail, and those who run the bases are told in the app and by
  mail, as for any role an administrator gives themselves (ADR 0177).
  Nobody was told. When someone else takes them, those who run the bases
  are told in the app. **Look at the change trail for bases an
  administrator took this way.**
- The links of a row follow its table's own status circuit, as its
  values do. A many-to-many link of a row whose state takes no change
  could be added or removed, from either side, unless that state was
  Locked or Signed; and a row linked to one could be deleted, which took
  the link away. Deleting it is refused, and restoring one leaves such a
  link out and counts it. **Look at the history of rows in a sealed state
  of a circuit of your own.**
- The database now holds what a sealed row shows outside its row (ADR
  0180). With the application's own database account, a many-to-many link
  of a Locked or Signed row could be added, moved or removed from either
  side, and a client's row taken out of its seal, or sealed on other
  values, with no event; `SECURITY.md` said it could not. A link a sealed
  row shows is refused to every writer, cascades included, and a client's
  seal changes only with its step on the trail. **If that account may have
  been used by someone else, compare sealed rows' links and clients' seals
  with their history.**
- A row shows its last signature whatever state its table's circuit
  names, and only while it holds the values signed. It was shown in a
  state named Signed alone, and there even when a value or a link had
  changed since: a row brought back to that state by a step that signs
  nothing showed someone's signature on values they never signed. A
  signature in a state of another name was never shown. **Look at the
  history of rows signed in a circuit of your own.**
- A write to a client's table no longer holds a connection to AnyGridDB's
  database while the client's database works on it (ADR 0182). As many
  writes at once as the pool has connections stopped the instance for
  half a minute, and a write left waiting more than a minute was
  reported failed after the client's row had changed. A write that
  changes a field kept in AnyGridDB's database and one of the client's
  is now refused if another write changed that field meanwhile.
- A spreadsheet's archive is counted as it inflates, against the same
  ceilings its directory is read against (ADR 0183). A part that declared
  less than it held was read until the parser's heap or time ran out. A
  process now reads two files at once at most: a preview past that is
  answered `imports_busy` (503, `Retry-After`), and an import waits its
  turn.
- A restore point gives a group back its role of then only if the group
  is still in the base, as it does for people (ADR 0181). A group taken
  out of the base after the point got its role, and the rows of then,
  back on the restored base. **Look at the groups of bases restored from a
  point.**
- An automation that runs when a row is deleted gives nothing its author
  could not read: not a field hidden from them, or shown to them on some
  rows only. It does nothing for an author held to some rows, since a
  deleted row can no longer be compared with their rule. **Look at what
  such automations of people with field or row rules wrote or sent.**
- A client's row is shown sealed only on values a step sealed. A state
  of a client's table that held rows could be made to seal, rows could
  be moved into a state that seals, and the first state could seal:
  those rows were shown sealed with nothing to compare, and a change
  made to them elsewhere was never told. Saving such a circuit is now
  refused (`state_holds_rows`); a state holding only rows left so before
  may stop sealing, for a step to seal them. **Look for client rows shown
  sealed whose history has no step that sealed them.**
- A seal of a client's row keeps the time of day an Oracle `DATE` holds
  behind a date field (seal format 3, ADR 0184). The seal held the day
  only: another application could change the time of a sealed row, and
  every check found the row as it was sealed. Seals made before are
  compared as they were made, then sealed again at their next check:
  **each sealed client row gets one `resealed` entry in its trail after
  the upgrade**, on every engine. A synced table's seal reads its copy,
  which holds the day only.
- An automation deleted rows for an author whose role may write rows
  and manage automations, but not delete rows. Whoever deletes now holds
  the right to delete on the table, by hand, through the API or through
  an automation they made: such an automation's run fails at its delete
  step, and says so in its history.
- A collaborator with a row rule could put back from the trash a new row
  the rule had refused them: the refused row waited in the trash in
  their name, and a restore asked no rule. Such a row now waits where
  only those without rules see it, as the decision on row rules says,
  and a row comes back only inside the row rule of whoever restores it.
- An administrator acting as a base's owner could give themselves a role
  that outlived it: an invitation to their own address, or a role given
  to a group they belong to, without the reason and the notice to the
  owners that Administration asks (ADR 0186). While acting as someone,
  nothing is now given to the administrator, and no base is created or
  copied, since it would be theirs: they stop, then give themselves a
  role in Administration.
- A file opened by its address on a row whose field its reader does not
  see there: a field one role shows on some rows and another hides on the
  rest (ADR 0144) gave its files on every row the reader reads. A file now
  opens, with its thumbnail, only on a row that shows its field.
- A file sent to a public form counted against the quotas of its base
  and of the form's author while it waited for an answer: anyone with
  the link could fill them, and the base's members could send no file
  for a day. Such a file now counts once its answer claims it, and the
  answer is refused, its files kept waiting, when the base or the
  author has no room left for them.
- Whoever manages a client's source, who never reads its password, could
  have it sent elsewhere: a source moved to another host the instance
  allows, another port or engine, a connection in clear, or a read
  replica added at a new address took the saved password there. Such a
  change now takes the password typed again (`source_password_required`),
  and the screen says so before saving.
- On a SQL Server table keyed by a `datetime`, a `money` or a `float`,
  rows whose keys differ past what the column's plain text shows
  (seconds, a third decimal, a seventh digit) shared one id. A row rule
  let a person read and write every row sharing an id with one inside
  their rule: in a table keyed by its time, every row of the same minute
  as one of theirs. A page after such a row, a link to it or a write by
  it reached the row whose value that text gives, which may not be the
  one shown. Each row is now named by its whole value; an id that
  already named its row alone stays as it was, and a watched table keeps
  its place the same way. **Look at rows written in such a table: a
  change may have gone to a neighbour.**

## 0.20.2 - 2026-12-04

**Nothing to do before or after upgrading.** With an S3 store, a large
file now downloads whole; a client that read 500 `internal_error` when the
database, its disk or the object store failed now reads what failed.

### Changed

- A request that AnyGridDB's own database gives no connection (it is
  down, refuses the sign-in, or has none left) answers
  `database_unreachable`: a 503 with `Retry-After` to the web app and the
  REST API, a tool's error on MCP. It has done nothing, and a page says
  to try again in a moment. It answered `internal_error`, as a fault
  would. `anygriddb_database_unreachable_total` counts such queries.
- A full disk says so. A file the files' volume has no room for (an
  upload, an export, a snapshot) answers `instance_storage_full`, a 507,
  and the page says the instance has no room left for files; nothing of
  it stays behind, where its type file did. A write PostgreSQL has no
  room for answers `database_full`, a 507. Both answered
  `internal_error`. The operations guide says what happens when either
  volume fills, and that PostgreSQL takes up again on its own once there
  is room.

### Fixed

- An S3 store that cannot serve (down, unreachable, silent, or answering
  that it failed) says so: an upload, a file's read and an export's
  download answer `storage_unavailable`, a 503 with `Retry-After`, and
  the page says the instance cannot reach its file storage. An upload
  answered `internal_error`, and a file's read answered 404, as if the
  file were gone. `anygriddb_storage_unavailable_total` counts such
  calls. Health's storage check answers within 10 s and names it; with a
  store that answered nothing it took two minutes, a minute to ask for
  the bucket and another to try to create it.
- With an S3 store, a file that took more than a minute to read or to
  write was cut off: a large file downloaded over a slow link, restored,
  or copied by `storage migrate` stopped part way, and a download said
  nothing of it but a broken file. A minute bounded the whole transfer.
  It now bounds how long the store keeps a transfer waiting, for its
  answer or its next bytes: a transfer goes on as long as the store keeps
  up, and as slowly as the person on the other side reads.
- The alert that a source does not answer now opens for a source that
  takes the connection and answers nothing, as a server that hangs or a
  firewall that drops does, and stays open when a source that refused
  starts to hang. It was raised only for a refused connection, so such a
  source was never told of, and an open alert closed, and said the source
  was reachable again, while it still answered nothing.

## 0.20.1 - 2026-12-04

**Nothing to do before or after upgrading.** A `POSTGRES_PASSWORD` that
holds a `$` or a space is written single-quoted in `.env`.

### Added

- `compose.managed.release.yml` runs the composition for a PostgreSQL of
  your own from the published image, pinned by version and digest, as
  `compose.release.yml` does for the bundled one: the image an operator
  can verify, where building it from a checkout was the only way.

### Changed

- `POSTGRES_PASSWORD` may hold any character: the step that prepares the
  database takes it apart from the address, as the application already
  took its own. A `/`, `?` or `#` in it stopped the start, and a `%` and
  two hexadecimal digits made PostgreSQL refuse it. `DATABASE_PASSWORD`
  (or `DATABASE_PASSWORD_FILE`) gives a password apart from
  `DATABASE_URL` wherever the address is set by hand, the composition
  for a PostgreSQL of your own included: a provider's password goes in
  `.env` as it is, single-quoted. A server that asks for a password none
  of them gave is now told as such at the start, where the driver's own
  words named no setting.
- `anygriddb trail verify` names the batches the instance sent that the
  file does not hold, before its first or after its last: what they
  carried was not checked. Before, a file cut at either end was reported
  as if it held the whole trail. Its exit code is unchanged.

### Fixed

- An instance whose tables belong to a superuser, as a volume made before
  the role was limited keeps `POSTGRES_USER`, now says so when it starts
  and in Administration › Health. It said nothing: the check read only
  the role the application signs in as, which is limited at every start,
  while the functions the application calls run as the tables' owner.

## 0.20.0 - 2026-12-04

**Before upgrading, if a PostgreSQL source's role or database sets a
`DateStyle` that does not write ISO, or an `IntervalStyle` other than
`postgres`** (`SHOW DateStyle` and `SHOW IntervalStyle`, signed in as the
source's account), and one of its tables is keyed by a single day, time
or interval: note what AnyGridDB adds to that table's rows (statuses,
signatures, its own fields). Kept under the rows' former ids, it no
longer shows on them after the upgrade (see Breaking).

### Breaking

- On a PostgreSQL source whose role or database sets a `DateStyle` that
  does not write ISO (`SQL`, `Postgres`, `German`), or an `IntervalStyle`
  other than `postgres`, a row keyed by a single day, time or interval
  takes that key's ISO text as its id: a status, a signature or a field
  AnyGridDB adds that it held under its former id no longer shows on it.
  The session now sets the styles it reads with, whatever the role sets
  (below, Fixed).

### Fixed

- AnyGridDB's own database, on a PostgreSQL server whose settings are not
  the defaults (`postgresql.conf`, `ALTER DATABASE … SET`): a `DateStyle`
  that does not write ISO left every date and time unread, and nobody
  could sign in; `standard_conforming_strings = off` refused every search;
  a default isolation stricter than read committed made requests that
  arrive together fail (guesses at a password or a code, sign-ups,
  jobs, an automation's runs), and a check made after waiting on a lock
  read what was there before the wait; a schema of the owner's name, as
  PostgreSQL advises for a role's own objects, made the first migration
  fail. Each connection now sets its zone (UTC), date style, string
  escapes, isolation and search path when it signs in.
- A client database whose server, database, account or logon trigger set
  other defaults than the usual ones read or wrote some values wrong, or
  refused them. Each session now sets what AnyGridDB reads and writes
  with, in place of what was set before it:
  - **Oracle:** another calendar (`NLS_CALENDAR`, such as the Thai
    Buddhist one) read dates with that calendar's years, wrote a day typed
    in the grid as another day, and a filter on a day found nothing.
    `CURSOR_SHARING = FORCE` refused every formula or filter that reads
    JSON (`ORA-43918`).
  - **MySQL and MariaDB:** an `init_connect` that set another character
    set (`SET NAMES latin1`) garbled accented text both ways, and one that
    set `sql_select_limit` cut the list of a source's columns, its tables
    then seen without their key. The server's SQL modes were kept beside
    AnyGridDB's, and some change what a statement means: MariaDB's
    `EMPTY_STRING_IS_NULL` emptied joined texts and a date and time just
    written. A session now runs in AnyGridDB's modes only.
  - **PostgreSQL:** a role or a database set with
    `standard_conforming_strings = off` refused every search and some
    formulas, and read others wrong. Another `DateStyle`, `IntervalStyle`
    or `bytea_output` changed how days, intervals and bytes read, and the
    id of a row keyed by one of them: a synced table refreshed by its
    change column stopped. A default isolation of `serializable` refused
    a write that waited for a row another application held
    (`source_row_busy`); it now writes once the row is free.

- An Oracle table keyed by several columns, one a `DATE` or a
  `TIMESTAMP`, refused every write to a row (`ORA-01861`), and a synced
  copy of it stopped after its first page: the row's id holds the day as
  JSON writes it, which the session's format did not read. It is read
  either way.
- Administration › Notifications did nothing for an administrator who
  had not given the proof in the last five minutes: adding, changing,
  switching, testing or removing a channel or a probe stayed waiting, its
  button greyed, for a dialog the page never showed. It asks for the
  proof as every other page of Administration does, then makes the
  change.
- An empty table offered to import a file to whoever may write its rows,
  as the import asks whoever may import: a role made to write without
  importing was offered it, then refused, and one made to import without
  writing found it in the toolbar only. The empty table offers it as the
  toolbar does.

## 0.19.0 - 2026-12-03

**Before upgrading, if `DATABASE_URL` is a pooler's address in transaction
mode,** give it the server's own address, or the pooler's in session mode:
the instance no longer starts behind one (see Breaking). **If a source
signs in with an account that administers its server or its database,**
grant that account what it reads and writes, database by database, and
revoke the global grant: the source stops connecting otherwise (see
Breaking). **Right after upgrading, if sign-in events or the change trail
go to a collector,** run `docker compose run --rm indexes`: nothing is sent
until the new indexes exist.

### Breaking

- The start and `anygriddb database prepare` stop on connections that
  keep no session (ADR 0172): behind a pooler that lends a server for
  each transaction, the instance served while what other processes sent
  never reached it, and the locks of the queue and the migrations were
  held by a server rather than by the process. **If `DATABASE_URL` is a
  pooler's address in transaction mode** (PgBouncer, a provider's pooled
  address): give it the server's own address, or the pooler's in session
  mode, before upgrading.
- A source's account that administers its server or its database is
  refused, as ADR 0026 says, now in full: on MySQL and MariaDB, any grant
  on `*.*` but `USAGE` (a global `SELECT` reads the server's accounts and
  their password hashes, a global `UPDATE` rewrites its grants); on SQL
  Server, a member of `db_owner` or an account with `CONTROL` of the
  database. Such a source stops connecting after the upgrade
  (`source_admin_account`). **Before upgrading,** grant the account what
  it reads and writes database by database (``GRANT SELECT ON `erp`.*``,
  or per table) and revoke the global grant; on SQL Server, take it out
  of `db_owner` and grant it the tables or the schema it reads.

### Added

- The trails' copy at the collectors (ADR 0174) carries, beside the
  change trail, the signatures and a client's table's trails: the writes
  asked of it, what became of each, and its rows' steps and seals.
  `anygriddb trail verify` names a signature, or a client's step, that
  the owner of the tables changed, gave another author or removed; a
  signer's name goes as a fingerprint, and an erasure of the signer is
  taken for one. The copy sends its early events again, so that these
  trails' rows from before the upgrade go too: an event of the change
  trail from before 0.6.1 may reach a collector twice. A batch holds 20
  events, so that a syslog line stays under 8 KiB. A long trail gets its
  new indexes after the start (`anygriddb database indexes`); nothing is
  sent until they exist.
- An account with no password, one its identity provider signs in or one
  with a passkey alone, signs a row or a step with its own sign-in when
  it is less than ten minutes old (ADR 0171): before, it could sign
  nothing. A step signed `step_up` still takes a code of its
  authenticator when it has one. The sign dialog asks only what the
  account can give. An administrator acting as someone no longer signs,
  even with their own password (`acting_signs_nothing`): the step is
  taken with the person's roles, and the person signs it.

### Fixed

- The SIEM webhook refused an address of a private network even once an
  administrator had allowed private networks, as Administration allows
  them for the notification channels and syslog (ADR 0140): a SIEM
  inside the organisation's network could not be named. It now takes
  one then, at its save and at each event it is sent; the machine itself
  and a cloud's metadata stay refused, and an address saved is no longer
  sent to once private networks are closed again.
- Under single sign-on only, a password sign-in on a locked
  administrator's address answered that the account was locked, while
  every other address answered that password sign-in was off: a few
  wrong passwords told which addresses administer the instance. A lock
  now answers as every address does there; the sign-in trail still says
  it was the lock (ADR 0114).
- The sign-in events sent to the HTTPS collector or to syslog were lost
  when the collector was away for more than a few seconds: each was a
  task of its own, given up after three or five tries, and nothing said
  so. Each collector now reads the sign-in trail after the last event it
  took (ADR 0175): one that is away keeps its place, and gets what it
  missed once back, in the order it was written, however long it was
  away; one down holds the other back no longer. An event may then
  arrive twice: each carries its `id`, and `occurredAt` is the time it
  was written. The events a command of `anygriddb` writes go too, from
  the instance's next run. A long sign-in trail gets its new index after
  the start (`anygriddb database indexes`); nothing is sent until it
  exists. At the upgrade, a collector that still had events waiting
  takes them from the trail. A reset link asked for, by a person or by
  `anygriddb admin recover`, now goes to the collectors too.
- A MongoDB collection whose `_id`s hold values of several types kept one
  row for two documents whose `_id`s read alike, `1` and `"1"`, or an
  ObjectId and a text of its digits: the other was left out of the copy,
  and nothing said so. Each is now a row: the first in MongoDB's order of
  types keeps the text as its id, the other takes a digest of its type
  and text, the same at every copy. No id that names one document
  changes. A copy that cannot give a document an id of its own stops with
  `source_copy_ids_taken` and keeps the one before.
- A MySQL or MariaDB table a DBA held (`ALTER TABLE`, `LOCK TABLES`) kept
  a write waiting until the lock went, and every request behind it waited
  for a connection with no end. A server, or a network, that stopped
  answering without closing anything held a read or a write on
  PostgreSQL, MySQL or MariaDB for ever. A lock on a table's definition is
  now waited for as long as one on a row (the source's limit, 10 s at
  most); a request waits 10 s at most for a free connection, as on SQL
  Server and Oracle; a statement left unanswered 5 s past the source's
  limit frees its request, and its connection is closed. On MariaDB, a
  statement past the source's limit now says it ran out of time (it said
  the query failed).
- A circuit saved without a state its client's rows were in moved them
  to another without a word on their own trail: a client row's history
  showed its last step, then another state. Each row moved is now on its
  trail, "moved the row to another state when the table's circuit
  changed", with who saved the circuit (migration 0176), as a row of
  AnyGridDB's is on the change trail. It counts as no one's step where a
  step asks two people.
- A change of someone's attributes was told to a base's owners only where
  a row rule names them (ADR 0143): a rule that gives a field on the rows
  where an attribute matches (ADR 0145), "Diagnosis on the reader's ward's
  rows", let a change of ward open a field to them with no owner told. It
  is now told there too, as a role given is.
- A restore point, a base's export and a base's copy read the base a
  statement at a time: a write made meanwhile was in some of their reads
  and not in others, and a link could name a row the snapshot did not
  hold, or a count say more rows than it wrote. They now read the whole
  base at one instant, in one read-only transaction, then copy its files.
  A snapshot holds one of `DATABASE_POOL_MAX`'s connections while it
  reads: keep `JOB_CONCURRENCY` below it.
- A restore, a copy of a base, or a base brought from a file, refused
  because its files would take its maker past the account's storage quota,
  said "This file would take your files past the storage…": the files are
  the base's, sent by anyone, and count as whoever brings them back (ADR
  0136). It now says so (`snapshot_storage_full`), and that an
  administrator raises the quota in Limits and usage, whose section of
  files says the same.
- A scheduled automation was run by the process that found it due,
  outside the queue: a process stopped then lost the run without a word,
  and a heartbeat watching the automation was pinged only when the run
  had had to wait its turn. Its run is now queued in the transaction that
  moves its next time, and runs as every queued run does: another process
  takes it if this one stops first, its log says so if it stopped midway
  (ADR 0170), and the heartbeat hears its start and its end.
- An account's data file held what the instance kept of it when the file
  was first made, and left out without a word what came after: its roles
  of Administration beyond two, its attributes, its links to an identity
  provider, its signatures, its writes and steps on clients' tables, the
  writes an administrator made acting as it, the comments it resolved,
  the automation runs it set off, its notifications, the reviews of its
  roles, the accesses it gave beyond API tokens, an administrator's
  openings of a base, and its own choices. The file holds them now, and
  every column of the store that names an account is in it or says why
  not (ADR 0173). Its key `tokens` is now `accesses`, every kind with its
  kind.
- A job taken by a process that then stopped (killed, out of memory, a
  container stopped) stayed taken four hours: a webhook's delivery or a
  row's events waited that long, and an automation's run, tried once, was
  lost without a word in its log. Each worker now holds a lock while its
  process lives, and every minute the jobs of a stopped one are released:
  run again, or, for one that may already have acted, said stopped in the
  automation's log (ADR 0170). `anygriddb_queue_jobs_released_total`
  counts them. Compose gives the process thirty seconds to stop, more
  than the twenty it takes to end what it runs: **a Compose file of your
  own** takes `stop_grace_period: 30s` on its `app` service.
- The instance's own tasks (its alerts, the copy of its trails to a
  collector, its purges, the mail it sends of its own) shared their
  workers with every base's automations, webhooks and client tables: a
  few long automations held them all, and an alert or a trail's copy
  waited for them. They now run in a lane of their own, two at a time,
  beside `WORKER_CONCURRENCY`; the worker pool opens three more
  connections to PostgreSQL.
- Dashboards of a base can be reordered from the list (move up /
  move down). They already had a position; the API and the page now
  write it.
- A formula that compares a lookup of checkboxes (or other scalars) to
  a value of that kind tests membership in the list
  (`{Alerts} = true`), instead of joining the list as text. A lookup
  stays a list even when one link points at one row: use `ARRAY_JOIN`
  or `SUM` only when a single text or number is wanted, not for that
  comparison.
- Updating a formula field no longer keeps a ghost `expr` or a copied
  `formulaSource` inside `config` when the top-level source string is
  given: a sync that round-trips the catalog cannot fight the declared
  formula.
- Creating or updating a row through tRPC with a link field beside
  other fields works, as the public API already did: link keys are
  split out of `values` before the write.
- A new dashboard widget takes the first free spot on the twelve-column
  grid (beside a figure when there is room), instead of always stacking
  under the others in a narrow column.
- A rollup or lookup filtered on a link of the linked table
  (`has_any_of` / `has_none_of` with a row id) is accepted again, and
  reading the table no longer fails with an internal error
  (PostgreSQL comparing uuid to text). The filter compiles the link as
  the page does: JSON of id and label.
- An application renewing a person's grant past the longest the instance
  lets a token live got a new token that every request then refused. A
  grant now lives that long from the person's consent, renewals included:
  a renewal ends there at the latest and says so in `expires_in`, and
  past it `/oauth/token` answers `invalid_grant`, for the application to
  ask the person again.
- Reading a table with many lookups, rollups or formulas over them no
  longer spends seconds in PostgreSQL's JIT for milliseconds of work,
  past the app's read timeout. The application pool turns JIT off on
  each connection; an operator no longer needs `postgres -c jit=off` in
  Compose.
- A base could be left with no owner able to sign in: an owner whose
  account was disabled still counted as one. Beside such an owner, the
  other could step down, leave the group that made them owner, or have
  their account erased without handing the base over. A disabled owner
  no longer counts, and their own role can still be taken away while
  someone else owns the base.
- A disabled account was still told what happened: a mail at once, as
  its preferences said, and the bell. Its digests already sent nothing. A
  disabled account is now told nothing, by any channel, until it is
  enabled again.
- A client's table watched for other applications' changes: a row
  AnyGridDB added was told again as another application's addition, so
  an automation that adds a row when one is added could start itself
  again without end; and a change another application made to a row
  AnyGridDB had just written was not told. A write now reads the watched
  column again before it commits, or, under SQL Server's Change
  Tracking, leaves its own context there: a check leaves out only the
  changes that carry it.
- A table whose opens are on the trail lost the setting in its copies:
  a copy of the table or of its base, a restore point, a snapshot. Each
  now keeps it from its first moment, and a snapshot says it; one that
  says it is read only by this version or a later one.
- A table copied from a client's database by its change column: a row
  dated ahead of that database's clock took the copy's mark past it, and
  every change made after it was missed until the next full copy; so
  was a row whose transaction committed after a pass had read past its
  date. A pass now stops at the database's clock, copies the rows dated
  ahead without moving its mark, and reads again the two minutes behind
  it, as a watch's check does. A mark an earlier version took past the
  clock starts the copy over whole.
- A day written to an Oracle `DATE` column cleared the time of day it
  held, which AnyGridDB neither shows nor changes: another application
  that read that time lost it. Writing the day now keeps it; a new row
  still starts at midnight.
- A step that asks four eyes compared its taker with whoever last moved
  the row, a circuit's change included: once another manager renamed or
  removed the state a row waited in, its first approver could approve it
  a second time. A circuit's change is now written as such on the trail,
  and four eyes looks past it to the last step taken.
- A client's source with a read replica: what decides a write, a seal or
  a write's outcome is read from its primary. A replica that had not
  caught up yet sealed a row on the values it held before, missed a
  change made to a sealed row, refused a field kept in AnyGridDB on a
  row it did not hold yet, and recorded a write that was done as
  unverified. Pages, views and exports still read the replica. **Look
  at seals taken on such a source:** a check of their seals now compares
  them with the primary, and tells those that differ.
- A change or a deletion that a client's database sets aside without an
  error (a trigger that returns nothing, a rule that does instead
  nothing) is refused, `source_write_ignored`: it was said done, and its
  history then confirmed it by reading the row as it stayed. A new row
  set aside so is refused with that code too, rather than for a key it
  could not read.
- A background task that failed for good stayed in the queue's table for
  ever, with its payload: a welcome's address, a sign-in on its way to a
  collector, a row's values, the account erased or not. It now goes 30
  days after its last attempt (`retention.failed_tasks_days`, under
  Administration › Limits), and at once at the erasure of an account it
  names.
- Single sign-on only keeps administrators a password, the way in if the
  provider fails (ADR 0053), yet it turned on with no active administrator
  holding one, and a provider could deactivate or remove the last of them
  through SCIM. It now turns on only while one has a password
  (`sso_password_admin_required`), and SCIM is refused that one as
  Administration is. An instance already in that mode stays as it is.
- An administrator acting as someone (ADR 0091) was named alone on an
  open of a table and on a print: the trail did not say whose rights were
  used, as it does for every change. Both now name the person, and an
  open of the administrator's own within the hour no longer stands for
  one made as someone else.
- A number written to a client's column with more decimals than the
  column keeps, `7.505` into a `numeric(10,2)`, is refused,
  `source_value_invalid`: the client's database rounded it without a
  word, and the value kept was not the one written. The same holds for
  a field kept in a side table or in a base held in a SQL source, past
  its ten decimals on MySQL, MariaDB, SQL Server and Oracle. A number
  with more whole digits than its column declares is refused before it
  is sent, naming its field.
- The guide's grant for a base held in a MySQL or MariaDB source,
  ``GRANT ALL ON `ag%`.*``, gave the account every database whose name
  starts with `ag`, the client's own included. **If you gave it:** give
  ``GRANT ALL ON `ag__________________________`.*`` instead (`ag` and 26 `_`, each one
  character: the names AnyGridDB gives), then revoke the first.
- An instance whose application signs in as a role of its own started on
  a database a newer version had brought further, and wrote to tables it
  did not know the shape of. It now refuses to start, as the owner's
  `prepare` does, naming the migrations it does not know; and both refuse
  a database whose migration changed after it ran.
- The guide said to drop the earlier encryption key once `keys status`
  showed only the new one, while the change trail's batches already sent
  to a collector stay signed with it, and `trail verify` then reported
  them made with a key the instance no longer holds. `keys status` now
  counts those batches and says to keep the earlier key while they are
  checked; the guide says so too.
- An XLSX export of a view past about a million rows, which an instance
  whose export ceiling is set higher allows, wrote a file no spreadsheet
  opens: a sheet holds 1,048,576 rows, its header included. Such an
  export now stops before it starts (`export_xlsx_rows`) and says to
  export as CSV or to filter the view; CSV and JSON keep the instance's
  ceiling.
- The list of addresses allowed to sign in was asked at the password
  step and at the end of a single sign-on, not at the second factor after
  them: a sign-in begun on an allowed network could be finished from any
  other, and a list made narrower meanwhile did not hold until the next
  sign-in. Each second step now asks it too.
- A call to an outside address (a webhook, an automation's, a
  notification channel, a collector) waited ten seconds for each request,
  a redirect's included, and its name's lookup was not counted: a slow
  name server or a redirect held it longer than said. The ten seconds now
  hold for the whole call, from the first lookup to the last answer.
- Three sign-ups made by anyone with someone's address used up its links
  for a day: that person's own sign-up then mailed nothing, and each link
  in their mailbox asked for a password they never chose. A sign-up's
  link now lets whoever holds the mailbox choose the password and the
  display name there (ADR 0176), as a reset link would; the password
  given at sign-up is then not kept. The mail says so.
- A table's circuit saved at the moment a step was taking a row into a
  state that seals could loosen that state: the step had not committed,
  so the state was counted empty, and the row ended in a state that no
  longer sealed, its values open to change. A save that loosens a sealed
  state now waits for the steps under way on that table, and refuses
  when one of them filled the state (migration 0179).

## 0.18.3 - 2026-12-01

**Nothing to do before or after upgrading.** Two things to look for are
below: what an interrupted task left, and imports that were tried again.

### Fixed

- A copy, a restore or an import that makes a base, or a table's copy,
  leaves nothing half made when the instance stops in the middle of it.
  What it had made stayed, and looked finished; trying again made another
  beside it. **Look for bases and tables made by a task that says it was
  interrupted:** those an earlier version left stay.
- A task whose process was thought dead and wakes up changes nothing any
  more (ADR 0168). An import tried again meanwhile had its lines added
  twice, and any task could end, or be kept running, by the one it had
  replaced. An import into a client's table may still end the batch it
  was writing.
- "Try again" finishes an import that stopped, for as long as its task is
  listed. Two hours after it was sent, its file was gone: dropping it
  again, as the message said to, added twice the lines already in. The
  file is now kept while it may be read, a week by default instead of
  two hours for an import that may be tried again (ADR 0169), and no
  longer for the others. An import that waits or runs for more than two
  hours no longer loses its file. Once it is gone, the message says to
  leave out the lines already added.
- The Airtable token of an import leaves its task when the instance
  stops in the middle of it, as when it ends.

## 0.18.2 - 2026-12-01

**Nothing to do before upgrading. Upgrade soon** (see Security). **After
it, make a restore point of each base that has a table with its own
status circuit** (see Fixed).

### Security

- The library behind live updates, `ws`, is updated past a published
  denial of service (GHSA-37g9-w4hg-h9qr, high). `glob`, which lists the
  app's files at start, is updated past another that nobody could reach
  (GHSA-qxr8-q827-836c).

### Fixed

- A base with a table that has its own status circuit can be copied, and
  a restore point made of it. Both failed as soon as one row was in a
  state the Compliance circuit does not have: **look at when the last
  restore point of such a base was made.**
- A table's copy, a base's copy, and a restore point keep each table's
  status circuit, and each row in its state (ADR 0167). A table copied
  with its rows followed the Compliance circuit, and its rows in any
  other state were drafts: an approved row could be changed in the copy.
  **Look at the copies of such tables made since 0.10.0.** A signed row
  still comes without its signature, as closed to changes as it was. In a
  copy, a step that must be taken by someone else than the last one is
  refused until a step has been taken there. A restore point that holds
  a circuit cannot be read by an earlier version.

## 0.18.1 - 2026-12-01

**Nothing to do before or after upgrading. Upgrade soon** (see
Security).

### Security

- A row follows the status circuit of the table it is in, and its event
  is filed there, whatever the session says (ADR 0166, migration 0175).
  Whoever had the application's own account on PostgreSQL could change or
  delete a signed row by naming another table. In the catalog, a table
  now keeps its id, its name and its storage, has that name alone, and
  its line stays while the table exists.

### Fixed

- The key a foreign key clears when a row is deleted is in the history
  of the row it was on. It was filed under the table of the row deleted.
  `anygriddb trash recover-links` reads both.
- Giving someone's role on a base table by table keeps its end on each
  table. The end was lost, and the role then had none: **look at the
  roles on tables of people who were to leave.** A role that has ended,
  and that the hourly purge has not removed yet, is no longer given back
  this way. Given again, it has no end and the base's owners are told;
  it kept the end that had passed, and gave nothing.

## 0.18.0 - 2026-12-01

**Before upgrading, have everyone with a role of Administration (support,
auditor, account manager, source manager) set up an authenticator app or
a passkey in their account's settings** (see Breaking). After it, they
are asked for one before they go on. **If people sign in through SAML, or
through an OIDC provider that does not send `email_verified`,** nobody new
can join through it until you turn on "This identity provider verifies
addresses", right after upgrading, if it does (see Breaking).

### Breaking

- Every role of Administration needs a second factor of its own, an
  authenticator app or a passkey, as an administrator always has
  (ADR 0163), whatever "Who needs a second factor" says. A code by email
  no longer counts for these accounts, nor does the identity provider's
  second factor, even when the instance trusts it. Until one of them has
  set a factor up, they do not work in any base, and their API tokens
  and the applications they gave access to are refused
  (`mfa_enrollment_required`). Nothing changes for anyone without a role.
  Before, these roles opened Administration with no second factor unless
  the policy asked one of them as of anyone.
- A first sign-in through a provider makes an account, or reaches one,
  only with a proved address (ADR 0164): an OIDC provider sends
  `email_verified: true`, or sends nothing and an administrator turned on
  "This identity provider verifies addresses" (`OIDC_TRUST_ADDRESSES`,
  new, off by default, migration 0173). For SAML, that choice
  (`SAML_TRUST_ADDRESSES`) now decides for new accounts too. Turn it on
  only if people cannot change their address at the provider without
  proving it. `email_verified: false` is always refused, and an account
  already bound to the provider signs in as before.
- Whoever has an address `ADMIN_EMAILS` lists stays an administrator
  (ADR 0165): taking the role away in Administration is refused
  (`set_by_environment`). Before, it was taken away and came back at the
  next start. Take the address out of `ADMIN_EMAILS` and restart first.
  The administration API and a file of people no longer make an account
  with such an address (`administrator_address`): an administrator adds
  that person in Administration.

### Security

- Every function of the database now looks the session's temporary
  tables up last (migration 0174). Some looked there first: whoever had
  the application's own account on PostgreSQL could change a signed row,
  write with no event on the change trail, and act with the rights of
  the role that owns the tables, all of which that account is kept from
  (ADR 0119). Nothing to do but upgrade. If that account's password may
  have been known to others, change it, and do not rely on the change
  trail alone for that time.
- An account manager can no longer give an account an address
  `ADMIN_EMAILS` lists, which made it an administrator at the next start
  (ADR 0165). **If `ADMIN_EMAILS` is set and you have an account manager,
  look at who the administrators are.** The role now comes with the
  address, at once, also from provisioning, and one given at a start is
  on the sign-in trail (Environment).
- An address no provider vouches for no longer makes an account, and so
  takes no invitation sent to it and no administration from
  `ADMIN_EMAILS` (ADR 0164). **Look at the accounts that came by single
  sign-on** (Administration › People › Accounts), the administrators
  first: nothing tells one made this way from the others.
- A code by email chosen before holding a role of Administration, an
  administrator's included, is still asked at sign-in until the person
  has an authenticator app or a passkey (ADR 0163). It was no longer
  asked of a member made an administrator, whose password alone then
  opened the account.

## 0.17.3 - 2026-11-30

**Nothing to do before or after upgrading. Take this version before you
move a database to another cluster (another machine, or PostgreSQL 17 to
18 with `scripts/upgrade-postgres.sh`), or right after it** (see Fixed).
The first purge of the trash after upgrading removes what was kept past
its days.

### Security

- An administrator's account is locked for an hour at most, as the
  security policy says, whatever its lock duration. It held only for
  "until an administrator unlocks it": a lock of up to 24 hours applied
  to administrators too, and could lock out the last one.
- A password or a code given again by a signed-in person is held as one
  given at sign-in, wherever it is asked (ADR 0162). To sign a row or a
  step, as for a change in Administration, to change a second factor or
  the password, or to delete the account: a wrong one counts toward the
  account's lock, a locked account's is not compared, those sent together
  take turns by account, and each one refused is on the sign-in trail
  (`proof_failed`, migration 0171) and goes to the collector. Signing
  was not held this way before. Someone whose account is locked cannot
  sign until the lock ends or an administrator lifts it.
- Requests keep their limits while PostgreSQL cannot count them
  (ADR 0161). A count that failed, or took more than two seconds, let the
  request through uncounted: while the database was busy, nothing limited
  sign-ins, public links or the API from one address. Each process now
  counts by itself, under the same limits, until PostgreSQL counts again;
  no one is refused for want of a count.

### Changed

- The API's document says in full which ids a deletion of records names:
  UUIDs separated by commas, 100 at most, or a JSON array of them. The
  server already refused any other (`invalid_row_id`).

### Fixed

- After a database is restored into another cluster (another machine, or
  `scripts/upgrade-postgres.sh`), a write sends its own events and no
  other. The new cluster counts its transactions again, and a write that
  took the number of one from before also sent that one's events to
  webhooks, automations and notifications, or sent none when a job of
  that number was still queued. A transaction is now known by its number
  and the moment it began. A restore into the same cluster was not
  concerned. **On an instance already moved this way,** look in the
  delivery journal and the automations' runs for rows nobody had just
  changed. Take this version before such a move, or right after it.
- Purging a link of many rows to many, or a field, a table or a base
  that has one, works again (migration 0170). Since 0.10.0 it always
  failed: the trash never removed them, and what a failed copy or import
  had begun stayed. What such a purge takes of locked or signed rows is
  on the change trail, by each table's own circuit.
- A table whose status circuit begins with a state other than `draft`
  takes new rows again, in that state (migration 0172). It refused every
  one (`invalid_status`), from the grid, a form, an import or the API.
  Upgrading corrects the tables already concerned.

## 0.17.2 - 2026-11-30

**Nothing to do before or after upgrading. Take this version's `scripts/`
too if you back up or restore with them** (see Fixed). At its first
start, the instance runs the daily and weekly tasks it missed.

### Security

- An IPv6 client is counted by its `/64` network in every limit of
  requests per address: sign-ins, public links and forms, mails anyone
  may ask for, and the API (ADR 0159). It was counted by its full
  address, and could use another for each request. The people of one
  IPv6 network now share its limits, as those behind one IPv4 address
  do; raise a limit in Administration › Instance › Limits and usage if
  they need more. An IPv4 address written as an IPv6 one counts as the
  same address.

### Changed

- The object store of `compose.s3.yml` is RustFS 1.0.7 (1.0.6 before).

### Fixed

- **Backups and restores take what others add to the database**
  (ADR 0160). A table in a schema another role made stopped every backup,
  and an extension an administrator created (`pg_stat_statements`, say)
  was backed up, then stopped the restore, after dropping the database
  with `--in-place`. Backups now hold all of the database, made by a role
  that reads everything and is no superuser, `anygriddb_backup`. Restores
  make the extensions again, name what only an administrator of the
  database can make again, and refuse a backup whose extensions this
  PostgreSQL lacks before anything changes. A backup made by an earlier
  version restores the same way. `scripts/upgrade-postgres.sh` moves such
  a database to PostgreSQL 18 too. **Use this version's `scripts/`: a
  restore with the earlier ones still fails.**
- A view, a table or an extension someone else makes in the `public` schema
  of AnyGridDB's database no longer keeps it from starting. Each start gives
  the application its rights on all the schema holds, and PostgreSQL refused
  one on what another role owns: a view an administrator of the database
  made for a report ("permission denied for table …"), or the extension
  `pg_stat_statements` alone ("permission denied for function …"), left
  `prepare` failed and the application down, at the next restart or upgrade.
  It is now given rights on what `POSTGRES_USER` owns, and on nothing else.
- A container given an operator's certificate from a company's own
  authority is healthy when the file holds no root, as a server sends
  none: it answered, yet read as unhealthy for good, so that
  `docker compose up --wait` failed and an orchestrator could restart it
  in a loop. A certificate that lapsed, or for another name than
  `PUBLIC_URL`'s, still reads as unhealthy, and the container's health
  log now says why (`docker inspect`), where it held nothing.
- One item of the trash that cannot be removed no longer keeps the rest.
  A table that a view made outside AnyGridDB reads, or whose source is
  away, stopped the nightly purge where it stood: the tables after it,
  every deleted base and the restore points past their date stayed, each
  night. Everything else now goes, and the task fails and says how many
  items went. Emptying a base's trash does the same. The first purge
  after upgrading removes what was kept past its days.
- A step of the hourly purge that fails no longer keeps the others from
  running: the sign-in trail, expired sessions, inactive accounts, roles
  whose end has come, reminders of access reviews, and the rest. Each
  failure is logged under its step's name, and the task still fails.
- A table whose files cannot be read no longer keeps the nightly pass
  from the tables after it: the files nothing holds in them are released,
  then removed from storage, and the pass fails with how many tables it
  could not read.
- What runs once a day or once a week, missed while the instance was
  down, runs when it starts: the change trail's purge, the cleaning of
  files, the check for a new release, and the notification digests. An
  instance turned off at those hours never ran them, and the notices
  waiting for a digest were dropped after 30 days.

## 0.17.1 - 2026-11-29

Nothing to do before or after upgrading.

### Security

- An address with no account locks as an account does on every process of
  the instance and after a restart (ADR 0158, migration 0169): its failed
  sign-ins are counted in the database, under a keyed digest of the
  address, where they were counted in each process's memory. A lock no
  longer tells whether an address has an account.

## 0.17.0 - 2026-11-29

Nothing to do before or after upgrading. A script of yours that read the
code of a refusal, about something its account holds no role on, now
reads "not found" there (see Changed).

### Changed

- A view's file holds what the page shows, as a print does (ADR 0156):
  the fields the page shows, and its own filter, order and groups when
  it holds them, a reader's own settings on a view they may not change
  included. Before, the file held the view as stored.

### Fixed

- An administrator's change of the instance's default notifications is
  on the sign-in trail, as every other setting they change is.
- Two managers making a restore point at once could leave a base with
  one more than it keeps: the ceiling is now counted again, under a
  lock of the base, as the point is written.
- The API's description of deleting records says what each id is: a
  record's UUID on AnyGridDB's own tables, the key as text on a client's
  table; any other id is refused as `invalid_row_id`, as before.
- `SECURITY.md` says which two requirements an administrator may relax,
  and where (ADR 0140), and ADRs 0131 and 0132 are amended where they
  said what the code does not do (ADR 0155).

### Security

- A second factor added to an account is on the sign-in trail ("Second
  factor added", with its kind, sent to the collectors too), and its
  person is told by mail, whatever their preferences (ADR 0157): an
  authenticator app joined or replaced, a passkey registered, a code by
  email turned on. A code by email turned off by its account is on the
  trail too, as a passkey removed is.
- What leaves a trail says so on it (ADR 0154). The sign-in trail's
  daily purge now writes how many events it took, under the
  administrator who chose how long the trail is kept ("Sign-in trail
  purged", sent to the collectors too); it is the database owner's, and
  takes nothing the instance still keeps. The application's own
  database role no longer deletes from the sign-in trail. A restore
  point made, deleted, or ended at its date is on the change trail,
  under who made or deleted it.
- An account with no role on a base or a table can no longer tell an id
  of something it holds from an id that names nothing: a view, a
  dashboard, a folder, a webhook and its deliveries, an automation, a
  comment, a public link or a restore point is answered as not found in
  both cases, as bases and tables already were. Someone with a role
  there, who lacks only the right asked, is still told "Access denied".

## 0.16.2 - 2026-11-29

Nothing to do before or after upgrading.

### Added

- A view printed whole, from its menu (ADR 0153): the browser prints it,
  or saves it as a PDF, on numbered sheets, each headed by the names of
  the fields the view shows; its rows in its order, under the headings of
  its groups, and the totals of its footer last. The first sheet says who
  printed it and when, how many rows, and the filter, sort and search
  they were read under. It prints what the page shows, a reader's own
  settings on a view they may not change included, under their field and
  row rules, at most 5,000 rows. A print asks the right to export, and is
  kept on the change trail as an export is.

## 0.16.1 - 2026-11-29

Nothing to do before or after upgrading.

### Added

- A pivot table on a dashboard (ADR 0152, migration 0166): a line for
  each value of one field and a column for each value of another, dates
  grouped by a day, a week, a month, a quarter or a year, an aggregate
  in each cell, and the totals of each line, each column and the whole
  table, computed over the rows themselves and never added up from the
  cells. Its column headers put its lines in order. It shows at most 50
  columns and the lines whose cells one read holds, and says how many it
  left out.

### Fixed

- On a client's MySQL or MariaDB table, a chart of more than 2,000 groups
  (a category with each of its series) kept any of them: it keeps the
  first by their keys, as on the other engines.

## 0.16.0 - 2026-11-29

**A script that gave or took away roles on a base with an API token is
refused: a person does it from the base's settings or Administration.**
Nothing else to do before or after upgrading.

### Changed

- No API token decides who reaches a base any more, whatever its role and
  scope: listing a base's members, giving or taking away a role, an
  invitation, a role on a table, its rules or its end ask a person
  (ADR 0151). A token reads and writes what its author's role reaches,
  as before.

### Fixed

- An API token no longer reads or answers an access review, whatever its
  scope: a review is answered by a person, as an invitation is.

## 0.15.7 - 2026-11-28

Nothing to do before or after upgrading. Those who manage a base's
members may get one more kind of notice, "Roles to review for an access
review", in the app and by mail unless they chose otherwise.

### Added

- Reviews of who has access, from Administration › People › Access
  reviews (ADR 0150, migration 0165). An administrator starts one with
  its last day, on every base or those chosen, with the roles of
  Administration or without: its lines are the roles held then. Whoever
  manages a base's members keeps or removes each role they could give
  there, never their own nor a group's they are in, from the review's page, reached from the home
  page and a notice ("Roles to review for an access review", in the app
  and by mail unless one chose otherwise), told again three days before
  the last day. An administrator answers any line, the roles of
  Administration included. Removing takes the role away at once, on the
  change trail with the review as its reason. A role changed or taken
  away meanwhile asks no answer. Closed, a review takes no answer, keeps
  where each role stood at its close, says which roles were not reviewed,
  and is kept with who answered each line and when, exported as CSV by
  whoever may export the trails.

## 0.15.6 - 2026-11-28

Nothing to do before or after upgrading. A script that reads "Who has
access" by its columns' names finds a new one, `administration`, last.

### Added

- An import that stopped, on a restart or a failure, is tried again from
  the tasks menu, and writes no row twice: one that only adds rows goes
  on after the lines it kept, one by key from its start. The tasks menu
  says how many rows it kept, a restart included. One that only adds
  rows to a client's table, or one by key that added a row with no key,
  is not tried again, as before (ADR 0149, migration 0164).

### Changed

- A table read whole (an export, an import by key, a field copied with
  its values), or a view without sorts, is read a page after the last
  row read, found by the index, where an offset walked every row before
  each page: a million rows of a generated table were read in 3.5
  seconds instead of 37. A view with sorts is read as before.
- "Who has access", the CSV file of Administration › Security, says when
  each role ends (`Ward:viewer until 2026-12-05T23:00:00.000Z`), and
  names the roles of Administration besides the administrator's, with
  their ends, in a last column of its own, `administration`.

### Fixed

- "Who has access" no longer counts a role whose end has passed, in the
  hour before the purge removes it.

## 0.15.5 - 2026-11-28

Nothing to do before or after upgrading. Where mail is set up, people
now get one more kind of mail: a week before a role of theirs ends (they
may turn it off in their notification preferences).

### Added

- A role's end is set from Administration too, where the role is given:
  an account's bases, a base's members and a group's roles on bases;
  a group's role on a table shows its end there.
- Support, an auditor, an account manager and a source manager may be
  given their role until a day: on the account's page, under "Roles of
  Administration". From the next day the role gives nothing, and the
  hourly purge removes it; the sign-in trail says when an end is set,
  taken away, and when the role ended. An administrator's role does not
  end (ADR 0147).
- A role that ends is told a week before: to the person whose role it
  is, and to whoever may change it (a base's member managers, or the
  administrators for a role of Administration), in the app and by mail
  as each chose under "A role that ends within a week". Once for each
  end: an end changed is told again (ADR 0148, migration 0163).

## 0.15.4 - 2026-11-28

Nothing to do before or after upgrading.

### Changed

- A field someone sees on some rows only reads "Hidden" on the others,
  in the grid, a row's panel and a public link's page, no longer as an
  empty value; the rows read through the app say which fields they hide
  (`ag_hidden`).

### Fixed

- A change of who may read what reaches open pages at once, whichever
  way it came: the identity provider, the administration API, a restore
  point giving roles back, or a role whose end came. Some of these were
  heard only at the next check, within half a minute; the database now
  tells every process itself (migration 0162).

## 0.15.3 - 2026-11-28

Nothing to do before or after upgrading.

### Added

- A role on a base or a table, a person's or a group's, may be given
  until a day: in the base's settings, "No end" beside the role opens
  its last day. From the next day it gives nothing, and the hourly purge
  removes it, written to the change trail as ended. An owner's role does
  not end, and a role keeps its end when it changes. Restore points and
  copies of a base keep it, and a role that ended since is not given
  back (ADR 0146).
- A rule may give a field on some of its rows only: "Diagnosis, read
  only, on the rows where Ward is the reader's Ward" lets a ward's nurses
  read every patient and the diagnosis of their own ward's alone. In a
  table's permissions, a field that is not hidden is given "On every row"
  or "On the rows that match", with its own conditions, which may name
  the reader's attributes. On another row the field is hidden, wherever
  it is read, and refused to a write (ADR 0145).

## 0.15.2 - 2026-11-28

Nothing to do before or after upgrading. **Someone reached by several
roles on one table may now see or write a field on fewer rows than
before:** on exactly the rows of the roles that give it (Security,
below).

### Added

- A timeline draws what each row comes after: choose "Comes after", a
  link of the table to itself, and an arrow runs from the end of each
  bar to the start of the bars that come after it. A row that starts
  before a row it comes after has ended is drawn apart, its arrow in red,
  and a screen reader hears it in the bar's name.
- A change of someone's attributes is told to the owners of each base
  where a row rule names one of them, as a role given is; an
  administrator's own attributes ask a reason first, as a role they give
  themselves does, and the owners read it (ADR 0143).

### Fixed

- A field's mask was written in the API's description with a `\-` that
  a validator reading patterns as Unicode refuses: only the characters
  that mean something in an expression are escaped now.

### Security

- Whoever manages a base's members could set or take away the row and
  field rules of a role they could not give, an editor's or a group's,
  and so open every row of a table to them. A table's rules are now set
  and cleared only by someone who could give the role they narrow
  (`role_beyond_reach`), as the role itself already was.
- The app's page tells the browser that it uses no camera, microphone,
  location, motion sensor, payment or device port
  (`Permissions-Policy`): a script that came in by a hole would be
  refused them too.
- Two attributions on one table gave together more than either: a
  field one of them shows, or lets someone write, on its own rows was
  seen, or written, on the rows only the other reaches. A nurse who reads
  her ward's rows whole, and every ward's rows without the diagnosis, read
  every ward's diagnosis. A field is now seen and written only on the rows
  of the attributions that give it (ADR 0144), wherever it is read: the
  page, a row, its history, formulas, lookups from other tables, filters,
  searches, counts and exports. Someone with several attributions on a
  table may see or write a field on fewer rows than before, and nobody on
  more.

## 0.15.1 - 2026-11-28

Nothing to do before or after upgrading.

### Added

- A row rule may name an attribute of the person who reads: "Ward is the
  reader's Ward" keeps each person to the rows of their own ward, and one
  rule, given to a group, serves every ward. Administration › People ›
  Attributes keeps the attributes an instance knows; each account's
  values are set on its page, or sent by the identity provider through
  SCIM's enterprise extension (`department`, `division`, `organization`,
  `costCenter`) for an attribute bound to one of them. Someone without a
  value reaches no row by such a rule, and changing a value is on the
  change trail. SCIM now keeps those four fields and returns them.

### Fixed

- A restore point gives the groups back their roles as they were at the
  point: on the base, and on each of its tables with their field and row
  rules. A restore point read the groups' roles on the base as they were
  at the restore, and left their roles on a table behind. A group deleted
  since is left out, and the report says so. A point made before this
  version gives back the base's groups as they are now, as it did.

## 0.15.0 - 2026-11-28

**Before upgrading:** check the scripts and agents that make or change
number fields through the API or MCP: a field's settings say `"min": "0"`
where they said `"nonNegative": true`, a field sent with `nonNegative` is
now refused (`invalid_column`), and a negative number in such a field is
refused as `value_out_of_range`, no longer `negative_number`. Nothing to
do on the instance: the upgrade keeps every field that refused negative
numbers refusing them.

### Breaking

- API and MCP clients: a number field that refused negative numbers now
  says it by a smallest value of 0, `"min": "0"` in its settings, where it
  said `"nonNegative": true`; a field made or changed through the API
  with `nonNegative` is refused, so send `min` instead. A value past a
  number field's bounds is refused as `value_out_of_range` (its detail
  says the bounds), no longer `negative_number`. Every field that refused
  negatives keeps doing so: the upgrade writes it as a smallest value of
  0, and a base snapshot made before is read the same way.

### Added

- A group may be given a role on a table, beside its role on a base: in a
  base's settings, under "Per-table access". It reaches each member of the
  group, and adds to what else they hold there. A group's role on a table
  takes field and row rules as a person's does: one rule for every member,
  "Me" being each of them. A group's page in Administration lists its
  roles on tables.
- A number field takes a smallest and a largest value, and a short text
  field a longest length and a pattern (`#` a digit, `A` a letter, `*`
  either, any other sign itself), in the field's dialog. They are checked
  on every write, from the grid, a form, the API, MCP or an import; a
  value already in the table stays until it is changed. The API's
  document of a base says them.

## 0.14.1 - 2026-11-28

### Changed

- A form that makes or saves something no longer greys its button until
  it is filled: sending it says what is missing, above its buttons, marks
  the field and moves the keyboard there. Sign-in, sign-up and a
  forgotten password say an empty or malformed address, an empty
  password, or a short new one in the page, not in the browser's bubble;
  signing in no longer asks the browser for twelve characters.
- A base's menu and page say "Add a table", as the navigation does.
- A timeline's month or quarter fills a wide screen: a day takes the
  width the axis gives it, never less than before, and a drag moves by
  the days it shows.

### Fixed

- The dialogs that still answered a refusal by a toast in the window's
  corner say it inside, above their buttons, and stay open for another
  try: the proof Administration asks for (a wrong password), adding a
  person, acting as someone, handing an account's work over, a field's
  settings, restoring rows from the trash, a calendar's private address,
  sending a delivery again, and the confirmations that delete or revoke
  a restore point, a webhook, a source, a dashboard, an application, a
  token, an access or a public link, or empty the trash. A view's name
  or description no longer closes its dialog on a refusal.

## 0.14.0 - 2026-11-28

**Before upgrading:** check the scripts and agents that write through the
API or MCP against this version's OpenAPI document: a key a write does not
take, or an `id` given to a new record, is now refused (`invalid_body`)
where it was dropped or replaced.

**After upgrading:** an automation whose condition (its trigger "A row
meets a condition", a branch, or a loop's filter) holds no value, or one
its field cannot take, now acts on no row, where it acted on every row.
Its runs say "Invalid filter" and name the field: open it, give the
condition its value or remove it, and save.

### Breaking

- A write to the API or through MCP is read by a strict body: a key it
  does not take, at its top or in a record, is refused (`invalid_body`)
  where it was dropped, and a create that gives a record's `id` is
  refused where the id was replaced by another. An update names each
  record by its `id`. The OpenAPI document says the same
  (`additionalProperties: false`, the fields required).

### Added

- A client database may connect without TLS when an administrator of the
  instance opts that source in and confirms the risk (ADR 0139). Verified
  TLS stays the default. The sources page keeps a warning while any such
  source exists. A source manager keeps a source in clear, or takes it
  back, but does not put one in clear. `ANYGRIDDB_SOURCES_ALLOW_PLAINTEXT`
  remains development only.
- Administration › Security › Relaxed requirements lists every requirement
  the instance relaxed, for what, by whom and since when, with the way back
  to strict (ADR 0140, migration 0159): a source in clear, and private
  networks for Administration's channels, heartbeats and collectors.
  Relaxing and going back are written to the sign-in trail
  (`relaxation_enabled`, `relaxation_disabled`) and sent to the
  collectors.
- The mail relay accepts a pasted certificate authority (or `SMTP_CA_FILE`
  when SMTP comes from the environment), so a private relay verifies
  without going clear.
- A public share may list `http://127.0.0.1` / `http://localhost` (with a
  port) among its embed origins, as OAuth redirect URIs already may.

### Changed

- Allowing private networks for Administration's channels asks to confirm
  what it opens, and is no longer a setting: `admin.updateSettings` does
  not take `notifyAllowPrivate`, and an instance that had it on keeps it,
  listed under Relaxed requirements.
- A duration sent as a JSON number past 2^53 is refused (`invalid_cell`),
  as a number field's is: it was kept as the number a double rounds it to.
- A JSON document that names a key twice in one object is refused
  (`invalid_cell`): the database kept the last value, and the first was
  lost without a word.
- An OpenSearch account that signs in and is refused a permission is told
  so, with the permission (`source_permission_missing`), where it read as
  a failed query; the sources guide names the role a reader needs.

### Fixed

- An automation's condition with no value, or a value its field cannot
  hold (a word for a number), was left out when it ran: a branch took
  "then" for every row, a loop went through every row of its table, and
  "A row meets a condition" fired for every row. Saving such an automation
  is now refused, naming the field (`invalid_filter`), and the editor says
  which condition misses its value before it sends anything. One saved
  before acts on no row: a branch or a loop fails its run, and the trigger
  fires for none.
- On AnyGridDB's own tables, `POWER` of a decimal to a whole power of none
  or more (`POWER(1.005, 7)`) is exact to its last digit, where it was
  rounded to about sixteen significant digits.
- `ARRAY_SORT` puts an empty text last, as it does a blank, on every
  engine: it came first.
- Muting the notices of a base or a table one does not reach wrote the
  mute, and an id that names nothing answered with an internal error:
  both answer alike, and nothing is written.
- The accounts list keeps its actions at its right edge (Delete was cut
  at a laptop's width), and the administration lists' headers draw their
  rule again. The unsubscribe and invitation pages take the sign-in frame,
  and their button cannot be pressed twice; the unsubscribe one says
  "Stop these emails". The API page's fields table scrolls on its own on
  a phone, a colleague's cell in the grid is read at AA contrast in both
  themes, and the navigation offers a new folder or table under the base
  the page is in only.

## 0.13.0 - 2026-11-27

**Before upgrading:** check `ADMIN_EMAILS` in `.env`: addresses separated
by commas or spaces. An entry that is not an address now stops the start,
and the log names its place in the list.

**After upgrading:** someone whose row rule holds a condition without a
value its field takes now sees no row of that table, where they saw every
row. Open the table's settings › Permissions for each member a manager
hears from: the panel names the condition to fill in or remove.

### Breaking

- `ADMIN_EMAILS` holds addresses separated by commas or spaces: an entry
  that is not one stops the start, and names its place in the list. Two
  addresses joined by a semicolon, or a word, were left out without a
  word, and made no one an administrator. At start, the log says how many
  addresses the list holds and how many accounts it made administrators.
- A filter sent to the API or through MCP (`filter` of a list of records)
  with a value its field cannot hold is refused (`invalid_filter`, naming
  the field): a word to compare with a number, a text for a checkbox, a day
  that is not one. It was left out, and the answer held rows the filter
  was sent to keep out. A condition with no value at all is still left out.

### Changed

- A test of a traces or metrics collector is refused as what it is
  (`integration_untestable`): neither has an event to send. It answered
  "Network error", and counted a failure against the collector.
- Giving a member their role on a base table by table, so that a rule may
  narrow one table, is asked first, and the question says that a table
  made later will not be theirs until someone gives it to them.
- The image takes Debian's updates when it is built: the base it is made
  on carries them only from its next release, and an update of its PAM
  libraries had been published since. Each day the image last published
  is scanned again, to tell when a version is to be made again.

### Fixed

- `scripts/backup.sh` failed whole, and kept nothing, when a file was sent
  while it copied the files: tar ends with 1 for a file that changes as it
  is read. That file is one the database, dumped first, does not name yet:
  the backup now goes on, and the next one keeps it.
- Why a delivery failed (Network error, Timeout, Unknown host, …) showed
  in English in Administration › Support, Notifications and Health,
  whatever the language: it is now translated, as a table's webhooks
  already did.
- The guides: verifying the image's attestation needs the GitHub CLI
  signed in, the offline package needs `postgres:17` for an instance on
  PostgreSQL 17, the port 3000 is named in `PUBLIC_URL` and how to publish
  on 443 with no proxy is said, and the API's tab is "Try it".
- A state of a status circuit that lets only some fields be written let
  every field be written on AnyGridDB's own tables, by the screens, the API,
  MCP and an import (migration 0157). A write to another field in that state
  is now refused (`row_locked`), as it is on a client's table. Renaming an
  option of a field the state does not list is refused while a row sits
  there, as it is while a row sits in a state that writes nothing.
- An export, a copy of a field and an import by key read a table whole up to
  100,000 rows (`copy.max_rows`), checked against PostgreSQL's estimate of
  its size. A table grown past it since its last analysis was cut there: the
  file lacked its last rows, the copy left their cells empty, and the import
  added again the rows it should have updated. Each now counts the table
  exactly and is refused past the ceiling (`export_too_large`,
  `too_many_rows`), never cut.
- A list sent as such, in a JSON file to import or to the API, was taken
  apart at its commas and semicolons: `["one", "a,b"]` became `one`, `a` and
  `b`, and the import added the options it made up. Each item is now read
  whole.
- A base file with a link or a lookup on a table it does not hold was
  imported without it, and without its values. It is now refused when it is
  sent (`invalid_snapshot`).
- Every call out of the instance in HTTPS to an address rather than a
  name failed before it connected ("Network error"): webhooks, an
  automation's calls and scripts, notification channels, an identity
  provider. Such a call now goes, checked against the address its
  certificate names.
- The events of an account an administrator makes or erases
  (`user.created`, `user.deleted`) never reached the channels subscribed
  to them: they are now queued with the change, and a failure to queue
  one is logged.
- Making an account while the mail relay does not answer failed whole
  (`internal_error`), with the account made and its link nowhere. The
  account is made, its link handed to the administrator, and the answer
  says why the mail did not go (`reason`, also in the administration
  API). Sending an invitation again does the same.

### Security

- A row rule with a condition left blank, or with a value its field cannot
  hold, was kept and hid nothing: the condition was left out, a rule of
  that one condition showed every row, and a rule of two kept only the
  other. Such a rule is now refused when it is set (`invalid_filter`), the
  table's settings say which condition misses its value before saving, and
  a rule kept before shows no row.

## 0.12.0 - 2026-11-27

**Before upgrading:** read Administration › People › Rights to review with
0.11.2. This upgrade (migration 0150) refuses until an operator accepts the
cases it lists: set `ANYGRIDDB_ACCEPT_UPGRADE=0150` in `.env`, start again,
then remove it. An instance that gives roles on tables, or field and row
rules, and runs a version before 0.11.2 upgrades through 0.11.2 first.

### Breaking

- A new public link or calendar feed ends: at the instance's longest life
  of a token (Security, "A token, a link or a feed lives at most") when
  none is chosen,
  and a link may not be made to last longer. Links and feeds made before
  keep no end until they are made again (ADR 0131). An automation's
  address does not end: it lives with its automation.
- Roles add up (ADR 0131). What someone may do on a table is what its base
  and the table give them together, by their own roles and their groups':
  a role given on a table only adds, and no longer takes away what the base
  gives. Everyone keeps exactly what they held on every existing table,
  but in the cases Rights to review listed, which the upgrade carries out:
  a table narrowed under a manager's role or a group's now gives that role
  too; someone a rule bound holds a role on each table of the base instead
  of one on the base; a base's role narrowed on some tables falls to what
  they share (one of the four, a role an administrator made of exactly
  those permissions, or one the upgrade makes, named "Floor of …").
  Rights to review goes with the cases it listed.
- A field or row rule narrows only the role it comes with: it is set on
  someone who holds a role on the table and none on its base. Setting one
  on someone the base reaches is refused (`rule_needs_table_role`).
- A role that gives a token no way in (`api.access`) no longer keeps a
  token out of a table that another role opens to it.
- Reading rows through a token or an application asks **Export**
  (`data.export`) besides **Reach by a token** (`api.access`): a table read
  a page at a time is an extraction (ADR 0131). The four shipped roles give
  both, so nobody who holds one loses anything; a made role with the way
  in and without Export no longer reads rows by a token, and still writes
  them. Tick Export on it to keep its scripts reading. The API console in
  a session reads as before.
- A token kept from deleting holds every permission but deleting rows
  (`rows.delete`), wherever it acts: it brings nothing back from the trash
  either. A script that restores rows needs a token made without that
  switch.

### Added

- Administration › Sharing › **Access** lists everything that reaches
  the instance without a session, whatever its kind: API tokens and
  applications, the tokens of the administration API and of provisioning,
  calendar feeds, public links and automations' addresses, each by its
  author, reach, end, last use and state (live, ended, revoked, or
  suspended while its author is disabled or no longer may), revoked from
  there (ADR 0131). Webhooks and automations, which act as their authors,
  have the page beside it. A base's page lists its addresses too.
- Three more shipped roles of a base (ADR 0131, migration 0154):
  **Reader** reads and comments and takes nothing out of the base;
  **Contributor** reads, comments, writes, deletes, takes a circuit's
  steps and imports, without exporting or publishing; **Validator**
  reads, comments and takes the steps a circuit gives validators. None of
  them reaches the base through a token. A circuit's step may name
  contributors and validators beside owners and editors.
- Administration › People › Roles offers **Duplicate** on every role, the
  shipped ones included: a new role of the same permissions, to change,
  since a shipped role never is (ADR 0131).

### Changed

- What acts without a session is one table, `delegated_accesses` (ADR
  0131, migration 0155): a person's API tokens, the applications they let
  in, and the tokens of the administration API and of provisioning
  (SCIM), moved row for row, ids, dates and hashes kept, nothing issued
  again. A revoked token stays, revoked, and acts on nothing; making and
  revoking a person's token or an application's grant is now on the
  change trail, never its secret. An application's renewal keeps its
  grant, with a new secret.
- Calendar feeds, public links and an automation's inbound address join
  them (migration 0156), moved row for row, ids, dates, hashes, a link's
  password and settings kept, nothing issued again. A revoked feed stays
  revoked beside a new one. An inbound address whose automation has no
  author any more, which ran nothing, is not kept. A handed-over
  automation's address follows it to its new author. Administration ›
  Trails names each access by its kind.
- Administration › People › a person's bases › **Effective rights** say
  every permission held on the base and on each table, and each
  attribution it comes from: their own or a group's, on the base or the
  table, until when, with a rule or not; a table says when its rules keep
  some rows or some fields from them (ADR 0131).
- **Rights at a past date** say what a made role gave at that date, as
  the change trail kept it, not what it gives now; their CSV ends with a
  column `permissions`, the keys of what each line's role gave.
- Administration's five roles (administrator, support, auditor, account
  manager, source manager) are attributions at the instance, as a base's
  roles are (ADR 0131, migrations 0151 and 0152): every role an account
  held is kept, and each change of one is on the change trail beside the
  sign-in trail. `ADMIN_EMAILS` and `anygriddb admin recover` give the
  administrator's role the same way.
- A group's role on a base is kept once, and reaches whoever is in the
  group when it is asked, instead of a copy for each member.
- Rights at a past date read, for a date before the upgrade, the roles as
  they stood then.
- Notices about a base go to whoever runs it, a made role that manages it
  or a group's included, and no longer to the four's owners alone.

### Fixed

- On a phone, a person's bases in Administration keep their name beside a
  role a group gives them: the role goes to the next line.
- A job a token started (an export, an import, a copy, a restore) acts by
  that token each time it runs, within what the token was given and what
  its author holds then (ADR 0131, migration 0153): a revoked or ended
  token stops it, where it went on with all its author's roles.

## 0.11.2 - 2026-11-26

Before upgrading: nothing to do. Migration 0149 runs by itself. Then read
Administration › People › Rights to review: the next minor version changes
how roles combine, and lists there, with this version, whose access it
will not keep exactly as it is.

### Added

- Administration › People › Rights to review lists, ahead of the next minor
  version, whose access that version will not keep exactly as it is (ADR
  0131, migration 0149). From then on roles add up: a role given on a table
  only adds to what its base gives, and a field or row rule narrows only the
  role it comes with. Everyone keeps what they hold on every existing table,
  but where a table's role or a rule narrows a base's role of someone who
  manages the base, or a role a group gives, and where a base's role must
  be lowered for its tables to keep what they gave. Each case says whom,
  where and what changes, so that an administrator can change it with this
  version or accept it. The next minor version's upgrade counts the same
  cases and stops until an operator accepts them; an instance that holds a
  table's role or a rule upgrades through this version first.

## 0.11.1 - 2026-11-26

Before upgrading: nothing to do. Migration 0148 runs by itself. An
administrator who had turned off the alert of a locked account in
Administration keeps it off, now in their notification preferences.

### Changed

- Whether an administrator hears of an account that locks, and how, is one
  of their notification preferences, as every other notice is; Administration's
  alerts no longer offer a second switch for it (migration 0148). An
  administrator who had turned it off there keeps it off.
- A rating or a duration on a client's floating-point column reads as a
  number field does: an infinity or a NaN reads empty and is said beside
  the value, where PostgreSQL 13 refused the whole page. A text-like field
  on MySQL's JSON or long text reads as its text, as a text did.

### Fixed

- A synced client table could lose a row from its copy when the client
  deleted another row while the copy was read: the row was told deleted to
  open grids, webhooks and automations, and came back at the next refresh.
  Each page of the copy now starts after the last row read, by its key.
- Files sent together could all be taken past a base's or an account's
  storage quota, each counted without the others. The room is now asked
  again as each file is recorded, one after the other, and a file refused
  then leaves nothing in the store.
- An import that finds rows by their key could add a row a second time,
  and an export leave one out of its file, when another row was deleted
  while they read the table: a table is now read whole as it was when the
  read began. An import line whose row was deleted meanwhile is refused on
  its own line; the rest of the import is written, where it used to stop.

## 0.11.0 - 2026-11-26

Before upgrading: an identity provider reached at the machine's own address
(localhost, 127.0.0.1) or at a cloud's metadata address is now refused, as
any call out of the instance is. Name it by an address of its network; a
provider on a private network is reached as before. Migrations 0146 and
0147 run by themselves; every limit keeps its value of 0.10.2, and no
quota is set.

### Changed

- Support, or a part of Administration given apart, asking for a change
  only an administrator makes is refused at once, no longer after a proof
  it could not use.
- An import that makes a base (a workbook, a snapshot, a base from another
  product) asks, when it runs, whether its author may still make a base: one
  queued before base creation was kept to administrators is refused.
- The identity provider (its discovery, its keys, the sign-in's exchange,
  the proof when its settings are saved), the release check and the import
  from another product are reached through the outbound service: each
  answer has a ceiling, and an address reserved for the machine or a
  cloud's metadata is refused. A provider on a private network is reached
  as before.
- Where an administrator allowed private networks, a name of that network
  (`.internal`, `.local`) is reached too, its address checked as any other.
- The grid, a row's panel and the gallery offer what a row's state lets
  change, in any circuit: a row in a state that holds it is no longer
  opened for typing, then refused by the server; it says "Row locked" at
  once, and keeps its place. Until now only compliance's locked and signed
  rows were held back on the screens.
- A seal is said in its own word: a row "changed outside AnyGridDB since it
  was sealed", whatever its state is called; the notification and its mail
  say "a sealed row".

### Added

- **A client's table takes a circuit of its own** (ADR 0137, migration
  0147): its states, its steps, what each step asks, as on AnyGridDB's own
  tables. What a state forbids, a change, some fields, a delete, is
  refused through AnyGridDB; a sealed state seals the row, and a change
  made elsewhere is found and told. A table without a key still has no
  states, and its editor says why. Compliance stays the circuit a client's
  table starts with.
- **Storage has quotas** (migration 0146, ADR 0136): what a base's files and
  an account's may hold, set in MiB in Administration › Limits and usage,
  none by default. A file past one is refused, saying which, in a cell and
  in a form alike, where it was said to be too large. A file no cell
  names any more is released: it counts no more at once, and is deleted
  once the trash would no longer bring its row back; the list of bases
  gives each base's size of what it holds.
- Administration › Limits and usage lists every limit the instance keeps,
  in three more parts (signing in, codes and links; what a cell, a formula
  and a view hold; channels, directories and calls out), each with who sets
  it: how long a link, a code or a challenge lasts is the exchange's own
  and never changes. Every value is the one the instance kept before.
- `anygriddb_undeclared_permission_total` counts the checks that asked a
  permission their way in does not declare. It should stay at 0: report one
  that does not.

## 0.10.2 - 2026-11-26

Nothing to do before upgrading: migration 0145 adds a field type.

### Added

- A field of the **row's state** in its table's circuit: added like a created
  time, it shows each row's state in the circuit's words, and filters,
  sorts and groups by it, in the circuit's order (migration 0145). A state
  still changes by a step only. The API and exports give the state's key.
- A kanban stacks by a row's state: its columns are the circuit's states,
  and a card carried to another takes the step between them, asking what
  the step asks (a reason, a signature); when no step leads there, it says
  so and the card stays.

## 0.10.1 - 2026-11-26

Nothing to do before upgrading: migrations 0143 and 0144 add two
unlogged tables of counts, and every limit keeps its value of 0.10.0
until an administrator sets it. An instance that sets `IMPORT_MAX_ROWS`
or `EXPORT_MAX_ROWS` keeps them: the variables still win.

### Added

- Administration › Instance › **Limits and usage**: every limit the instance
  keeps, where it is set, and what is used of it where it is counted (the
  most one address sent, how many were refused, the most jobs one account
  holds); counts only, never an address or an account. The requests a
  minute, per address, are set there, each within its bounds. How long the
  trash, restore points and the sign-in trail are kept is listed there too,
  and still set in Settings and Security.
- The rows one file may bring in, and one export may write out, are set in
  **Limits and usage** too, between 100,000 and 10,000,000. An instance
  that sets `IMPORT_MAX_ROWS` or `EXPORT_MAX_ROWS` keeps them: the variable
  wins, and the page shows its value with no field to change it.
- **Limits and usage** sets the jobs one person may have queued or running
  (1 to 50, 5 by default), how long finished jobs stay listed (1 to 90
  days, 7) and an export file can be downloaded (1 to 168 hours, 24), the
  live connections one account may hold (4 to 256, 64), and how fast one
  automation runs (30 to 3,000 runs a minute, 300) and how long a run may
  wait for its turn (1 hour to 7 days, a day).
- An account's live connections are counted across every process of the
  instance (migration 0144, an unlogged table), as requests are: one
  served by several processes holds the same number as one served by a
  single process. "Limits and usage" shows the most one account holds.

### Changed

- Rate limits hold across processes: requests are counted in PostgreSQL, a
  minute at a time, so an instance served by several processes refuses at
  the same number as one served by a single process (migration 0143, an
  unlogged table). The probes (`/health`, `/ready`) are not counted, and a
  count the database does not give within two seconds lets the request
  through, said in the log once a minute.

### Fixed

- A base could lose its last owner through a group: a member taken out of a
  group that owned it, the group's role changed or taken back, or the group
  deleted. Each is now refused when it would leave a base that had an owner
  with none, as a change to a person's own role already was.

### Security

- A daily or weekly digest listed what waited for a person even when they
  no longer read its table: a notice queued before their role was taken
  away, or before the table or its base went to the trash, was mailed up
  to a week later with the table's name and what happened. A digest now
  asks again, when it is sent, whether the person reads each table it
  names, and drops what they no longer do.

## 0.10.0 - 2026-11-25

**Roles an administrator made: check them after the upgrade.** A token
(an API token, MCP, an application given access) now reaches a base or a
table only through a role that gives **Reach by a token**, and every way
rows leave a base asks **Export**. Each of the four shipped roles gives
both, so nobody holding one of them loses anything. A role made in
Administration gives them only when they are ticked: in Administration ›
People › Roles, tick **Reach by a token** for each made role whose holders
use tokens or applications. A made role that gives access gives one of the
four only while it holds all that role gives, so it needs **Reach by a
token** too before it can give a viewer, a commenter or an editor.
Migration 0140; nothing to do before.

**Made roles that took circuit steps:** a step now asks **Take a circuit's
steps**, which an editor's and an owner's roles give. A made role that
wrote rows or locked them takes no step after the upgrade until it is
ticked in Administration › People › Roles. Migration 0141.

### Added

- "May validate" without editing or locking: a circuit's step can name a
  made role, and a role of reading and taking steps then takes it (ADR 0130).
- A table's status circuit is edited from the table's menu (**Status
  circuit**), by whoever manages its structure: its states, its steps, what
  each step asks and who takes it, starting from the circuit in place or a
  shipped one; rows of a state that goes are moved where the editor says.
  It replaces the template picker of the base's settings (migration 0142).
- A step through the REST API (`POST …/records/:id/transition`) and MCP
  (`transition_record`); the API's document names each table's states and
  steps. A step that asks a signature is taken in the application.
- An automation can start when a row takes a step, any or the one named; a
  webhook's payload says the states a step moved between, and its key.
- A step signed with `step_up` takes a code of the signer's authenticator as
  well as their password.

### Fixed

- A step that required fields was always refused: they were read from
  values nothing sent, not from the row.
- A signed step that also asked a reason opened the signature without the
  reason, and was refused; the dialog now asks both.
- A table of a client's database could be given a circuit whose states its
  statuses cannot hold: it keeps the compliance circuit.
- A refused step says why: a second person is needed (four eyes), the
  signature's meaning is missing, or a token cannot sign.
- A duration opened to be edited shows its seconds too: an edit started
  from the hours and minutes alone, and a change wrote the seconds away.
- On a phone, a form asks a web address and a phone number with the
  keyboard for each, as the grid does (a phone number there too), and a
  duration, typed as hours and minutes, with a keyboard that has a colon.

### Security

- A role without Export could still take rows out: its tokens read every
  row it read, and it could make a view's or a base's public link, a
  webhook, an automation that mails, calls, posts, runs a script or copies
  rows into another table, a copy of a table or a base with its rows, or
  read a restore point back as a new base. Each now asks Export, and a
  table is copied with its rows only by someone no field or row rule binds
  on it (`docs/operations.md`, "What takes rows out of a base").
- A link, a webhook, an automation or a calendar feed acts by its maker's
  roles as they are when it runs, and does nothing while its maker no
  longer holds what making it asked, or their account is disabled: it
  stays, and works again once they do. Before, a link kept showing rows,
  and a webhook kept sending them, after their maker lost the right to
  make them.

### Changed

- Operator documentation is a runbook again: the historical migration plan is
  gone, and README, operations, sources, and MCP assume Docker and TLS are
  known.

## 0.9.3 - 2026-11-25

**Upgrade with this release's Compose files and its pin, as usual. No
migration; nothing to do before or after.**

### Fixed

- A map with no basemap (no tile server named, the default) drew its rows
  on the whole globe, so the places of one region stood as one blot: it
  now frames them, and moves and zooms as a map with a basemap does.
- What the server refuses is said in the dialog that asked, above its
  buttons, rather than in a toast that could lie over Save on a laptop's
  screen: the automation editor and list, an import, a new base, a file of
  people, a source's settings and its connection test, a dashboard's
  widget, a row's signature asked again after a wrong password, and every
  prompt and confirmation, an account's erasure included.

## 0.9.2 - 2026-11-25

**Upgrade with this release's Compose files and its pin, as usual. One
migration runs as the instance starts (`0139_deliveries`): it moves the
deliveries of webhooks and of notification channels into one journal,
with their history; nothing to do before or after.**

### Changed

- **Every delivery that gave up is in one list.** Administration,
  Instance, Support lists a notification channel's failed deliveries
  beside a webhook's, filtered by what sent them, and sends one again from
  its first attempt. The pending deliveries on the health page, the
  failures on the first page of Administration, and the alert on failures
  count both.
- A notification channel's delivery keeps the fields it sends only until
  it is delivered, as a webhook's already did; both are tried again on the
  same schedule, and a delivery whose attempt a stopped worker lost is
  queued again, a channel's included.
- The API page shows a number field's example as decimal text ("42.5"),
  the form the API's document asks for.

### Fixed

- Two share links of one view or one base, made the same day, read alike
  in the list of existing links: each now says the moment it was made, and
  a view's link says when it allows copying the data.
- A row's history wrote a field's name with a space before its colon in
  English ("Status : … → Done").

## 0.9.1 - 2026-11-25

**Upgrade with this release's Compose files and its pin, as usual. One
migration runs as the instance starts (`0138_made_roles`); nothing to do
before or after. Nobody's access changes on upgrade: the four roles give
exactly what they gave.**

### Added

- **Roles you make.** Administration, People, Roles: make a role of the
  permissions of a base (read, comment, edit, delete, lock and sign rows,
  export, import, publish, shared views, dashboards, tables and fields,
  automations, webhooks, members, the base itself) and give it wherever
  the four roles are given: to a person on a base or a table, to a group,
  by invitation. A change to a role is everyone's at once; a role somebody
  holds cannot be deleted. Whoever may give access gives only roles that
  give no more than their own.
- A base's backup carries a made role by its name and permissions; the
  import gives it back where a role of that name gives exactly those, and
  leaves out whoever's role finds none, so that nobody sees more of the
  copy.

## 0.9.0 - 2026-11-25

**Upgrade with this release's Compose files and its pin, as usual. One
migration runs as the instance starts; nothing to do before or after. Read
two changes first:** support no longer acts on an account that holds a role
of Administration (an administrator does that now), and a notification
channel whose address answers a message with a 301, 302 or 303 now shows a
failure: those messages were never delivered. Point such a channel at the
address that takes them.

### Security

- **Support acts only on accounts that hold no role of Administration.**
  It could clear an administrator's second factors and, on an instance
  without mail, take the reset link of the administrator's account: the
  helpdesk could become an administrator. The same held for another
  support account and for an auditor. Support's "sign everyone out" now
  leaves those accounts signed in; an administrator's reach is unchanged.

### Added

- **Two parts of Administration an administrator gives apart.** An
  account manager adds people, changes their name and address, disables
  them, helps them sign in again, and manages the groups and who is in
  them. A source manager connects client databases and brings their
  tables into the bases it owns. Each opens only its part: neither gives
  a role of Administration or a role on a base, deletes an account, acts
  as someone, or changes a setting, and an account manager acts only on
  accounts that hold no role of Administration. Given and taken away on
  an account's page, with the proof, on the sign-in trail.

### Changed

- **Every call that leaves the instance over HTTPS is held to one set of
  rules:** webhooks, automations' calls and scripts, notification channels,
  the sign-in trail's collectors and traces. Webhooks and automations now
  also refuse a cloud's metadata names, as channels did. A script's call
  follows one redirect on the same address, as a channel's does.
- **A notification channel that answers a POST with a 301, 302 or 303 has
  failed**, and its delivery says so: it was sent again as a GET before,
  which delivered nothing and was counted as sent. A 307 or 308 on the same
  address is followed with the message.

## 0.8.0 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual. Two
migrations run as the instance starts; nothing to do before or after. More
mail may leave through your relay:** accounts made from now on, and those
that had email on, get the notices about their work by email at once, and a
base's owners are told by email when a role is given on it. To keep the old
quiet for new accounts, set the instance's defaults in Administration,
Health, "Person notification defaults", before people sign up.

### Added

- **A table can follow another validation circuit than draft, submitted,
  locked, signed.** In a base's settings, each table takes one of three
  shipped templates: compliance (as before, and every table's default),
  simple review (in review, approved) and dual approval (two approvals by
  different people). The row's panel offers the moves the circuit allows to
  the reader's role. A template is refused while a row is in a state it
  does not have, and always while a row is sealed in one. The database
  holds these rules, as it held the four statuses: the application's own
  account may read a circuit, never change it.
- **Every notice mail carries a link that stops that kind of notice by
  email, and every digest one that stops the digest,** with no sign-in
  needed. The link is signed by the instance's keys.

### Changed

- **Each person chooses how each kind of notice reaches them.** The one
  "email me" switch becomes a choice per kind of notice (a mention, a reply,
  an assignment, an automation, a changed role, …): in the app, by email at
  once, in a daily or a weekly digest. An administrator sets the defaults
  for the instance; a person can also silence a noisy base or table. Notices
  about the account's safety and an administrator's emergency access always
  come by email and cannot be turned off. Accounts that had email off (the
  default until now) keep those notices in the app only; accounts that had
  it on, and accounts made from now on, also get them by email, until the
  person or an administrator changes it.
- **Owners of a base are told by email, too, when a role on it is given or
  an owner is named**, unless they turn that kind of notice off.

### Fixed

- **Tasks no longer offers to download an export its author may no longer
  read.** The file itself was already refused once the author's rights had
  changed; the menu still offered it.
- **A refused share link is said in the share dialog,** above Create a link,
  instead of in a message that covered the button.

## 0.7.5 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual. No
migration. With files in an object store (`compose.s3.yml`), this is the
first 0.7 version that starts.** A stack that tried 0.7.0 to 0.7.4 that way and stayed
stopped needs one step after the upgrade: `docker compose restart db`, then
`docker compose up -d`, with the same Compose files as `up`.

### Fixed

- **An instance with its files in an object store starts again.** From 0.7.0
  the overlay `compose.s3.yml` replaced the certificates step's arguments
  without the one that makes the application's database role, so `prepare`
  stopped on `role "anygriddb_app" does not exist` and the instance never
  started.
- **Two texts in English that were written as French writes them.** The
  earlier values shown beside a setting (a base's, a table's, a view's, a
  field's, a widget's, a webhook's, an automation's) put a space before the
  colon after the setting's name, and the API page gave "Texte" as the
  example of a text field. Both now follow the reader's language.
- **The automation editor says what an automation still needs, where it is
  given.** Saved with a part missing, an email without recipient or subject,
  a call, a Slack or a Teams message without its address or its text, a
  notification to nobody, or a secret whose name or host the server refuses
  came back as a passing "Invalid input" that named nothing; an update that
  filled no field was kept, and did nothing. Each part now says why under its
  control, nested actions and secrets included, the first takes the
  keyboard, and nothing is sent. Save no longer stays greyed out, unexplained,
  until the automation has a name, and a script on an instance that runs none
  says to choose another action.
- **An address that is no address is refused as one.** A call saved with
  `https://` alone ended in an internal error: it is now refused as an
  address the instance will not call, as a private one is.
- **A read whose page was left is no longer logged as the instance busy.**
  Moving from one view to another before a read ended logged an error
  saying `reads_busy`, the code that tells an operator to give the
  container more memory. It is now `request_closed` (499), at the `info`
  level; a read refused for the memory the process holds still answers
  `reads_busy`.

## 0.7.4 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual: nothing else
to do.** No migration. Going back to 0.7.3 afterwards, a restore point that
0.7.4 made of a base with comments can no longer be read: make again the
points you need.

### Added

- **A restore point, a copy of a base, and a copy of a table with its rows
  keep their rows' comments,** with their replies, authors, dates, edits and
  resolutions (ADR 0122). A comment by an account erased since comes back as
  the erased account's. A restore point made before this version has none to
  give back, and a version before this one cannot read a restore point of a
  base with comments. A file downloaded or brought from elsewhere still
  carries no comments: their authors are believed only in the instance's own
  copies.

### Fixed

- **The dialog that adds a field says what it still needs, where it is
  given.** A list without options, a lookup or a rollup without its link or
  the field it reads, and a button that opens no address were sent, and
  the server's refusal came back as "Invalid field" or "Invalid input",
  naming nothing. The dialog now says each one under its control, which
  takes the keyboard, and sends nothing. On a phone, where a table's grid
  draws no header, a field is added from the view's Fields list.
- **A form says what is wrong beside each field, and takes the keyboard
  there.** Sent with answers missing or refused, a public form, the form
  view and the dialog of a new row showed one message at a time, at the foot
  of the form or in a passing notice, and a required date let the browser
  stop the form without a word. Each field to correct now says why under
  itself, is marked for assistive technology, and the first one takes the
  keyboard; the foot of the form says how many there are.

## 0.7.3 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual: nothing else
to do.** No migration.

### Added

- **A timeline's bars move under the pointer.** Dragged by its middle, a bar
  moves both its dates; by an edge, that date alone, never past the other.
  The days show while it is carried, a date that keeps a time keeps it, and
  the change is undone like any other. A press that does not move still
  opens the row; from the keyboard, a row's dates are changed in its panel.
  A bar moves only when its dates are fields the row holds.

### Fixed

- **`anygriddb trail verify` reads a collector's file of any length.** It
  read the whole file into memory first: 1.2 million events took 2.2 GiB,
  and a file of more than about 2 million (512 MiB of text) stopped with
  an error. It now reads a line at a time and keeps 24 bytes an event: 6
  million events were checked in about a minute in under 1 GiB, as written or
  in reverse order. A line too long to be a batch, or a batch whose events
  are not events, is counted as unreadable, and a forged batch number no
  longer makes it list every number in between.
- Administration counts the change trail's events still to send up to
  100,000, then says "more than": it counted the whole trail on each
  refresh (0.2 s for 6 million events, 9 ms now).

## 0.7.2 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual: nothing else
to do.** A copy of the change trail turned on with 0.7.1 sends the whole trail
again, in the same chain: the collector may receive an event twice. The copy's
indexes are built by the upgrade on a trail of up to 100,000 events; a longer
one gets them beside the writes, under Compose with `docker compose run --rm
indexes`, needed only to use the copy.

### Security

- **An event's place in the change trail is the database's to give.** The
  application's database role could insert an event with a write order of
  its choosing, or none, and such an event would never have reached the
  collectors. Its order and transaction are now taken by the database (ADR
  0121).

### Changed

- **The copy of the change trail sends the whole trail**, oldest first, and no
  longer starts at the newest event when it is turned on. The events written
  before 0.6.1, which have no write order, go first, by date. A copy turned
  on with 0.7.1 sends everything again in the same chain: a collector may get
  an event twice. `anygriddb trail verify` checks them too. A long trail first
  needs the indexes the copy reads: `docker compose run --rm indexes` under
  Compose.

## 0.7.1 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual: nothing else
to do.** The change trail's new index is built by the upgrade on a trail of up
to 100,000 events. A longer trail gets it beside the writes: at the start when
the application owns its tables, and under Compose with `docker compose run
--rm indexes`, needed only to turn the copy below on.

### Added

- A copy of the change trail out of the database's reach (ADR 0120). Turned
  on in Administration, Security, Change trail, each change leaves for the
  instance's collectors as a fingerprint: its id, time, action and authors,
  and a keyed digest of what it holds, never a value, in numbered and
  chained batches. `anygriddb trail verify < <file>` compares what a
  collector kept with the database and names what was rewritten there. Off
  by default: size the collector first. A long trail first needs its index:
  `docker compose run --rm indexes` under Compose.

## 0.7.0 - 2026-11-24

**Upgrade with this release's Compose files and its pin, as usual: nothing else
to do.** The stack makes the application's database role, its password and its
rights when it starts. On a PostgreSQL of your own, or with a `compose.yml` of
your own, the instance keeps signing in as the owner of its tables and says so
in Administration > Health. The operations guide gives the two steps that move
it.

### Breaking

- **The application's `DATABASE_URL` no longer names the owner of the tables.**
  A script of yours that reused it for a migration or a change of structure
  needs `POSTGRES_USER` and `POSTGRES_PASSWORD` instead.
- **A refused upgrade or a failed migration is in `docker compose logs prepare`**,
  no longer in the log of `app`, which does not start.
- **A field a locked or signed row holds a value in stays in the trash** until
  that row is unlocked, which the trail records. Purging it would have left a
  record shown as signed without what was signed.

### Security

- **The application no longer signs in as the owner of its tables.** Under
  Compose, a one-shot service, `prepare`, holds the owner's credentials, runs
  the migrations and gives the application a role of its own, `anygriddb_app`,
  with a password made once. That role cannot rewrite the change trail, the
  signatures or the sign-in trail, or change or remove a value a locked or
  signed row holds. What it can still do is written on the trail: unlock a row,
  drop a table, erase an account, purge events past the retention. It could
  also add an event or a signature in someone's name, since the application
  says who acts.
- **The retention purge and an account's erasure write their own event**, in
  the database, whatever called them. The purge takes nothing the instance's
  retention keeps.
- **The change trail answers to the role that owns it.** A setting any database
  session could write was enough to delete an event, give it to another author,
  or change the catalog with no event. It now counts only for the owner of the
  trail. The purge and an account's erasure are functions of that owner, with
  their own limits: nothing younger than a year goes, and an author leaves the
  trail only with the account's deletion.
- **A restore** refuses a free space, a size or a time limit that is not a
  number, where such a value skipped the check for room.

### Added

- **`anygriddb database prepare`** runs the migrations with the address of the
  role that owns the tables, and gives another role what the application needs
  and no table of its own. **`anygriddb database indexes`** builds the indexes
  file fields lack. An application signed in as such a role changes nothing in
  the database's structure at its start, and refuses a database that has not
  been brought to its version.
- **`docker compose run --rm indexes`** builds the index of a file field that
  has none, beside the writes. The application names one that is missing in its
  start log, and files are served correctly meanwhile.

## 0.6.1 - 2026-11-23

**Nothing to do before upgrading.** The upgrade adds one column to the change
trail, without rewriting it.

### Security

- **A long value built to slow a check.** The grants a MySQL server lists, the
  type names a client database declares, and a few other texts were read by
  patterns that took seconds on a long enough value, and held the server
  meanwhile. Each is now read in one pass.
- **The image's build** installs its package manager without running install
  scripts.

### Added

- **The grid from the keyboard.** A field's menu moves the field left or right
  and sets its width in figures, from 60 to 1200 pixels. Alt Down opens that
  menu from a cell. The cell's menu, on Shift F10, continues a series over the
  rows typed, up to a thousand at a time. The shortcuts' help lists them, with
  the keys it did not mention.

### Changed

- **Labels.** A timeline's scales are named by the span they show: Month,
  Quarter and Year, where they said Day, Week and Month. The sign-up page's
  button says "Create an account", as its title does: a script that finds the
  button by its old name needs the new one.

### Fixed

- **A row's history.** Two writes to one row that overlapped could leave an
  earlier change at the top of its history. Each change now keeps the order it
  was written in. Changes kept before this version stay behind the new ones,
  by their date.
- **Dialogs and the keyboard.** A dialog whose text overflows scrolls from the
  keyboard, the shortcuts' help on a phone included. A search of the command
  palette that finds nothing says so to a screen reader, and leaves no empty
  list.
- **The page's security policy.** Loading a page no longer sets off a violation
  of its own policy: a collector of those reports stops receiving that one.

## 0.6.0 - 2026-11-23

**Before upgrading, check what applies to you:**

- **A MySQL source on 8.0.14 or 8.0.15** is refused when it is saved or
  checked: the list of its tables reads a view those versions do not have.
  Move the server to 8.0.16 or later.
- **A PostgreSQL of your own reached with `sslmode=verify-ca` and
  `uselibpqcompat=true`** is refused at the start. Read that way, the mode
  checks the certificate's authority and not the name it was signed for. Use
  `sslmode=verify-full`.
- **Formulas:** a formula at the end of a chain of more than fifteen formulas,
  or whose unit is `ms` or a single letter with an `s`, is refused when saved;
  one already saved shows an error where it showed a blank, or computed with
  months. `IS_BEFORE` and `IS_AFTER` are blank on values that name no date,
  where they compared texts. `POWER` is blank past 65,000 digits. A rollup
  that counts values counts a zero and an unticked box. A group or a sort no
  longer tells an empty text or an emptied list from a cell never filled, and
  a formula in error reads blank whatever else it wrote.
- **Scripts that call the application's own procedures:** `catalog.grant`
  changes the role of a member of the base only. Any other address, with an
  account or without, is refused (`not_a_member`) and is invited instead
  (`catalog.invite`). A base or a table that is not there answers 403
  `access_denied`, as one the caller has no role on, where it answered 404.
- **REST API:** `limit` and `offset` are read in digits only: `limit=0x10` and
  `limit=1e3` answer 400. A path or a query that cannot be read answers 400
  with its code, where it answered 500. An update with no field of a row that
  is not there is refused, where it said the row was updated. A body that is
  no upload answers 415 on the upload routes, where they answered 413 or 406.
- **Monitoring:** a path under a prefix of the API that no route answers is a
  404, and no longer the application's page: a probe set by mistake on
  `/healthz/x` or `/readyz/x` now fails, as it should have. A read stopped by
  its time limit answers 503 `read_timeout`, where it answered 500, and every
  503 says when to ask again (`Retry-After`).

### Security

- **An answer no longer tells whether an address has an account.** Giving a
  role by address took effect at once for an address that has one, and said
  "unknown account" for one that has none. An address with no account now
  locks after the instance's count of failed sign-ins, as an account does.
- **Nor whether an id names anything, to someone with no role on it:** a base
  or a table that is not there answers as one that is.
- **A webhook automation's secret address** answers the same 404 whatever the
  body: one too large, or that was no JSON, answered 413 or 400 before the
  secret was read.
- **An address the server cannot read** (a stray percent sign) gets the
  security headers of every other answer, and no longer names the framework's
  own code nor sends the path back.
- **A forged passkey answer** (its origin, its challenge, or its relying
  party) is refused 401. It was refused as a fault of the server.

### Added

- **Calendar:** a day counts every row it does not draw, those the calendar's
  page of a thousand did not read included, and its count opens the rows of
  that day. The calendar says when its page does not hold them all.
- **The REST API's document** describes the routes that list the bases, a
  base's tables, and the document itself, a list's `timeZone`, a record's
  `fieldKey`, and the `X-Reason` a write gives. A list's parameters are
  written from the schema the list is read with.
- **MCP:** arguments a tool's schema does not take answer the short JSON with
  a code (`invalid_input`) that a tool's other refusals have.

### Changed

- **What someone else changes reaches the open screens:** a shared view made,
  renamed, ordered or removed; a member taken out of a base, who reads at once
  that it is not shared with them; a dashboard's figure after its field is
  removed.
- **A read that failed says so,** with a way to try again, where it was drawn
  as nothing: Administration's first page said that nothing needed attention,
  a public link or an invitation that it did not exist, a base's dashboards
  and its earlier changes that there were none.
- **A base's file is counted as an upload,** 120 a minute per address, with
  attachments and imports.
- **The trash of a table** lists the last delete of each row, and the comments
  of a row are its latest five hundred.
- **The guides** say how to run their commands on an install of the published
  image and what an install needs, and name every series of `/metrics`. The
  limits and the sizes they give are read against the code by a test.

### Fixed

- **A client's columns read exactly:** SQL Server's money and floats, a
  PostgreSQL `real`, a MySQL `TIME` from 32 hours on, binaries. A rowversion,
  or a text holding a nul byte, can be sealed. A seal carries the format of
  the reading that made it: an upgrade raises no alert for a row nobody
  changed, and seals it again in the current format, with an entry in its
  trail.
- **A formula the server takes is one it runs.** One whose argument was bound
  and never read (`YEAR(1)`) cost its table every read, its export, and its
  rows through the API. One row out of reach no longer fails the page.
- **Dates in formulas** compare and order as dates: `IS_BEFORE` and `IS_AFTER`
  compared texts by their letters, and `MIN` and `MAX` were blank on dates.
- **A lookup of a lookup and a rollup of a rollup** read their value. They
  were taken when saved, then read empty or zero.
- **SQL Server:** `JSON_EXTRACT` reads a value past 4,000 characters, which it
  read as blank.
- **Oracle:** a row whose formula joins texts past what a text holds there no
  longer loses the page: the join is blank on that row, and its cell says that
  the text is too long. A check typed in lower case makes its single select.
- **REST API and procedures:** the accounts sort by last sign-in; the tables of
  a source that is not there answer "unknown source" every time; an update of
  a base or a table that changes nothing no longer fails; a method no
  procedure answers (`TRACE`) is refused 405; a reason that does not decode
  (`X-Reason` with a bare percent sign) is kept as sent.
- **Screens:** a list says its ceiling of five thousand rows in a table with
  no link to nest by; with no network, a link to a page not yet loaded leaves
  the application in place, and the page comes back with the network; the
  dialog of a new row no longer offers a link it then refused the row for.
- **Trash:** a row deleted and put back many times no longer hides the other
  rows of the trash, nor makes a restore of several rows fail.
- **Scripts:** the usage written at the head of the backup, restore and
  PostgreSQL upgrade scripts is the usage that works.

## 0.5.0 - 2026-11-23

**Before upgrading, check what applies to you:**

- **PostgreSQL older than 16** is refused before the first migration, with both
  versions named. Upgrade PostgreSQL first.
- **Settings the instance cannot honor stop the start,** and nothing is
  written: a numeric setting that is not a whole number within its bounds (an
  attachment limit above 500 MiB included), an OIDC issuer over plain HTTP
  beyond this machine, and a key that does not open the TLS authority in use.
  Put back the key that sealed it, or add it to
  `AUTH_ENCRYPTION_PREVIOUS_KEYS`. Only if it is lost for good,
  `anygriddb tls reset --yes` sets the certificates aside, and the next start
  issues new authorities for every workstation to install. A new cluster
  refuses `postgres` as the application's role.
- **MySQL and MariaDB sources:** the certificate must name the host the source
  was declared with. A source on MySQL's auto-generated certificate, behind a
  tunnel, or under an alias is refused with `source_tls_failed` until its
  certificate names that host.
- **Single sign-on:** an administrator who signs in through a provider and has
  no second factor here must enrol one. A sign-on finds its account by the
  provider's subject, an ID token must be signed by a key the provider
  publishes, and a SAML assertion must be addressed to this service. Review
  the SAML bindings made before 0.4.0.
- **API tokens no longer create public links,** for a view or a base: a script
  that did is refused, and must create them from a signed-in session. A token
  still lists and revokes links. A link a token made before stays active until
  it is revoked.
- **Values written from outside** (a paste, a file, a form, an automation, the
  API's typecast) are read by the language and format declared, or refused and
  counted, where they used to be made to fit. A number whose comma could be a
  decimal or a thousands separator is refused, and the import preview asks
  what the file uses. A JSON integer past 2^53 is refused: send it as a
  string. A text past its field's limit and a rating that is not whole are
  refused. Values already stored are not rewritten.
- **Imported files:** a JSON file that is not UTF-8, a UTF-16 file, and a file
  mixing two encodings are refused instead of being imported with replaced
  characters. A carriage return alone, outside quotes, now ends a line.
- **Changing a field's type:** a value that does not fit the new type becomes
  empty, where it used to be kept or become false; the preview counts them
  first. A conversion between a date and a date and time needs a time zone.
  Past 20,000 rows it runs in the background, and the table is read-only
  meanwhile: a write answers `table_converting`. A write that read a field
  before it changed type answers `field_changed`.
- **Base files:** a file that claims a row's status or dates, or a row number
  or place too high for new rows to follow, is refused. An import reads the
  whole file again before it makes a base, which takes longer on a large one.
- **Going back:** a restore point made by this version is not read by an
  earlier one.

The upgrade replaces the trigger that dates rows and rewrites no table. On an
instance where an import had left row numbers out of range, so that its tables
took no new row, it brings those rows back beside their table's others, in
their order, and logs one warning for each table repaired. No row's content,
status, or trail changes.

A conversion that runs in the background writes one event per row in the
trail, with the source `conversion`: allow for it on a large table.

### Security

- A sign-on is held to its provider: the account is found by the provider's
  subject, and an address is read only for a first binding, which never
  reaches an account another subject holds. The person is told by mail when an
  existing account is bound, and an account with a second factor of its own is
  asked for it first.
- A session remembers the provider that opened it and ends no later than the
  provider said. OIDC back-channel logout ends the sessions a provider names.
- "Single sign-on only" holds wherever a session is made. Turning it on offers
  to end password sessions and the tokens of non-administrators.
- A MySQL or MariaDB source is checked against the host it was declared with,
  at declaration and on every pooled connection.
- Webhooks and notifications refuse one shared list of reserved and private
  addresses, which adds the special-use ranges each was missing.
- A public link no longer outlives the rights of what made it: only a
  signed-in session creates one.
- An import, a restore point, and a copy no longer let a row that was locked
  or signed be written again: a restore point and a copy keep each row's
  status, and a file from outside is not believed on it.

### Changed

- A restore point, a copy of a base, and a copy of a table with its rows keep
  each row's dates, authors, and status. A signed row comes back locked,
  without its signature, and the job says how many did. A point made by an
  earlier version still restores, as drafts.
- An automation past 300 runs a minute now runs the rest late instead of
  dropping them. A run that waited a day is dropped, and its author is told.
  `anygriddb_automation_runs_paced_total` counts runs delayed and dropped.
- A source's list of tables stops at 2,000, says so, and takes a search; a
  table past the cut is exposed, watched, and refreshed by its name.
- The preview of a field's conversion counts the values emptied and those
  written differently, shows examples, and names the views and computed
  fields that stop working.
- An import's preview says when a file is read as Windows-1252, and its
  report lists the lines a repeated key replaced.
- A start names an unreadable secret file by its error code, a test mail says
  why a relay was refused, and a superuser application role is reported in
  the log and in Health.

### Fixed

- Numbers follow the reader's decimal mark: `1,234` is no longer stored as
  1.234 in every language. A figure a float cannot hold is kept exact through
  a formula, a group, a restore from history, and the import of a JSON file.
- A date that reads two ways follows the field's order, then the language;
  otherwise it is refused, and the message names the format.
- Changing a field's type no longer writes values the new field refuses, takes
  a word for false, or cuts a text at a date or at its commas. On a large
  table it no longer ends on the statement limit, and a failure leaves the
  type, the values, and each row's last modified as they were.
- A row in the trash comes back after a conversion with what still fits, and
  says how many values did not.
- A view whose filter no longer fits its field opens with no rows and offers
  to correct it, and its public link keeps refusing rather than show more.
- A watched table of a source no longer stops at a row dated ahead of the
  engine's clock, and a table of 50 columns or more refreshes again.
- A steady flow of rows no longer stops an automation for good: dropped runs
  counted against its limit.
- An import reads lines ended by a carriage return alone, a delimiter between
  quotes, repeated headers, and a workbook formula with no stored value. A
  failed import says how many rows it had already written.
- A CSV export leaves a plain decimal bare, and JSON and workbook exports keep
  line separators, control characters, and microseconds.
- A field named like one of a snapshot line's own keys keeps its value through
  a restore point and a file.
- A private key of the instance's authorities that no key given opens is no
  longer treated as missing and replaced, which cost every workstation its
  trust. Processes that first start together on one volume settle on one
  authority.
- The managed Compose file passes the same variables as the bundled one, a
  replaced operator certificate is served within a minute, and the image no
  longer holds the TypeScript compiler.

## 0.4.2 - 2026-11-22

**Numbers pasted in the English interface may be wrong.** Until this version,
copying a number shown with a thousands separator, such as 1,234, and pasting
it into a number field stored 1.234, a thousand times less, with no message. A
figure shown rounded was also pasted rounded. Nothing distinguishes such a
value from a right one, so AnyGridDB can neither find nor repair them. If people
used the English interface and copied numbers between cells, check the figures
that matter against their source.

This version keeps a copy made inside the grid exact. **A number with a
thousands comma pasted from outside AnyGridDB, or imported, is still read as a
decimal:** 0.5.0 closes that. Until then, enter such numbers without a
separator.

**Before upgrading, check what applies to you:**

- **Locked and signed rows:** on a two-way link, a row can no longer be linked
  to or unlinked from a locked or signed row, and a row such a row links to can
  no longer be deleted. Unlock the row first.
- **Trash:** once a purge has started on an item, that item can no longer be
  restored, even if the purge failed. The next pass finishes it.
- **API clients that send what they saw:** the comparison now follows the
  field's type, so some stale writes that used to pass answer `row_conflict`.
- **Realtime:** an account holds 64 sockets per process, and a socket is closed
  past 1 MiB of unread messages. A client over a limit reconnects and reads
  again. Pages under a row or field rule reload their view when a table changes.

**After upgrading, if rows are in the trash:** links their deletion removed
before this version can be put back with `anygriddb trash recover-links
--dry-run`, then the same command without the flag.

### Security

- A socket now follows the rights its account has at present. A role taken away
  by any path ends what it hears, on every process.
- A reader under a row or field rule is told that a table moved, never which
  row or field.
- Deleting a row no longer changes a locked or signed row that links to it, and
  neither does editing a link from its other side.

### Fixed

- A cell being edited stays on its row when rows are added or removed around
  it. If its row is deleted, nothing is written elsewhere and the text is given
  back.
- A copy inside the grid keeps exact values, and a lone cell holding a quotation
  mark is no longer quoted.
- A date that does not exist, or an hour a clock change skips, is refused in a
  cell and a form instead of being moved to a nearby value.
- A paste or a file drop says how many items it could not place. A cell holds up
  to 20 files everywhere.
- A letter typed on a date or a checkbox no longer changes it, and a double
  click no longer submits a form twice.
- Links come back when a deleted row is restored, with their history. A restore
  says how many it could not put back.
- A restore confirmed during a purge of the same item is no longer lost.
- A link list past 500 can be added to and removed from. A comment needs a row
  that exists and a parent that is not deleted.
- Reading the catalog no longer holds the instance: its cost now follows the
  number of tables instead of its square.

## 0.4.1 - 2026-11-22

**Before upgrading, check what applies to you:**

- **MCP clients:** a request that carries a JSON-RPC batch now answers 400.
  Send one message a request.
- **Files through the API:** a file is served only while a cell of a live row
  holds it. Attach a file before downloading it. One taken out of its cell, or
  whose row is in the trash, answers 404 to everyone until it is put back.
- **Restores:** `scripts/restore.sh` now needs room for a second copy of the
  database and the files while it runs, and says so before changing anything;
  `--in-place` replaces the data directly when the disk cannot hold both. On a
  stack that runs an object store, a backup without that store's files is
  refused unless you pass `--keep-store-files`.
- **Scripts:** the operations scripts read `.env` as Compose does, so a
  variable set in the shell now wins over the file.
- **Long formulas:** a text a formula computes past 100,000 characters now
  reads as an error in its cell.

The first start builds an index for each file field, beside the writes. Until
it is done, people without field or row rules keep their previous access to
files. A failure is logged as `file index failed` and tried again at the next
start.

### Corrections to the notes of 0.4.0

- 0.4.0 said a write outside a row rule "changes nothing". That was not true of
  an import, which could add rows outside its author's rule, or of a creation
  whose link was refused, which left its row behind. Both are closed here.
  **If people with row rules imported files or created linked rows on 0.4.0 or
  earlier, check those tables for rows outside their rule.**
- 0.4.0 said its read limit held "for every way of reading". It did not cover a
  row's history, rows read by id, group keys, calendar feeds, or the escaping a
  response adds. It does now.

### Security

- An import now writes under its author's row rule and refuses a line outside
  it on its number, on AnyGridDB's own tables and on a client's. An import by
  key therefore works under a rule instead of being refused whole.
- A view, a widget, and a field's settings no longer tell someone what they
  say of a field hidden from them. A public link gets only the settings that
  draw its values, without a formula's source or its thresholds.
- API tokens can no longer list the account's tokens, and a token limited to
  some bases or to reading no longer restarts a job that makes a base.
- The file of a finished job follows its reader's present rights. An account's
  export stays with an administrator or the person it is about. A table's
  export stops being served when its author's field or row rules change;
  exporting again gives a current file.
- A file's details are given only for a file of the table read, and a list can
  no longer be converted into a file field.
- A page is recognised past comments, prologues and UTF-16, and a file's
  extension past trailing dots and spaces, where an administrator refuses them.
- The public API answers not found for a base in the trash.

### Fixed

- A restore that cannot finish no longer costs the instance its data. The
  backup is checked to its end and restored beside the data in service; the
  switch happens by renaming, and any failure puts back what was there and
  starts the application again.
- A restore no longer stops on another session or a background vacuum.
- A restore under a key that does not open the backup is refused before
  anything changes, with its own exit code, instead of announcing a success
  that second-factor sign-ins then fail on.
- A list of sums that is empty, unreadable, or leaves a file out is refused
  on every system.
- The backup, restore, upgrade, install, and compose scripts read `.env` as
  Compose does: a value with spaces, quotes, `&`, or parentheses no longer
  stops them, and nothing in the file is ever run. As with `docker compose`
  itself, a variable set in the shell now wins over the file. A backup stopped
  by an unreadable `.env` is reported to the instance as failed.
- `scripts/install.sh` moves quoted and `export` values as Compose reads
  them, never draws a new key for a variable `.env` names, and changes nothing
  when the password would not open the running stack's database.
- One request can no longer end the process through a row's history, a page of
  escaped characters, a long computed text, or a snapshot past its limits.
- A snapshot past 100 tables is refused before anything is written, with a
  message that says so.
- An upload that stops sending is closed after 15 seconds, and one account or
  public form can no longer take every upload slot.
- A spreadsheet's temporary files are removed with its parser, and what a
  stopped process left is purged at the next start.
- A person's limit of five active jobs holds under simultaneous requests.
- A body nested past any real input is refused before it is validated, and
  `reads_busy` answers 503 on the app's API, as it does on REST.
- `REPT` reaches its documented 10,000 characters, and says so past them
  instead of cutting at 1,000 repetitions.
- The MCP endpoint sends its rate limit headers and bounds each call.

## 0.4.0 - 2026-11-22

_Two statements below claimed more than this version did: see the corrections
in the notes of 0.4.1._

**Before upgrading, if you use SAML:** a first sign-in no longer reaches an
existing account by its address. If your identity provider verifies
addresses, turn on **This identity provider verifies addresses** in
Administration, Connections (or set `SAML_TRUST_ADDRESSES=true`). Otherwise
people whose account is not yet bound to a persistent NameID are refused.

### Security

- A person with a row rule could create a row outside it, or move one out of
  it. The rule now holds for what a row becomes: such a write is refused and
  changes nothing, on AnyGridDB's own tables and on a client's.
- Through SAML, someone at the identity provider who gave themselves the
  address of an existing account could sign in as that account. An assertion
  now reaches an existing account only when an administrator has said the
  provider verifies addresses.
- A read-only API token now changes nothing: every change is refused, a
  procedure added later included. Only an export of what it can read stays
  allowed.
- A token limited to some bases no longer reads, downloads, stops, or
  restarts the jobs of the account's other bases, and no token reaches an
  account's data export. It is also kept off the notifications and
  shortcuts, which span every base.
- No API token can see or answer the account's invitations, or make or
  remove a calendar address, which would go on serving rows once the token
  is revoked. **Calendar addresses a token already made keep working:**
  revoke them from the view's calendar settings if a token was exposed.
- A person removed from a base can no longer download an export they made
  there, and a base's snapshot file asks for the right to manage the base
  at the time of the download.
- One request can no longer end the process by reading too much, with or
  without an account. A request now holds at most 64 MiB of rows, and a
  process a quarter of its heap, for every way of reading: the app, public
  links, the REST API and MCP.

### Changed

- A page too large to hold answers `page_too_large` (400): ask for fewer rows
  or fields. When too much is being read at once, a read answers `reads_busy`
  (503) and can be tried again. A request names at most 10 calls to public
  links.

## 0.3.6 - 2026-11-21

**Before upgrading:** nothing to do. This version adds no migration.

### Added

- How to run a local model beside the instance over MCP is in the operator
  guide (`docs/mcp.md`).

### Fixed

- A dashboard widget that failed to load can be read again from its own
  control, and its icons stay clear when the panel is narrow.
- Administration's Sessions page keeps the list already read when a
  refresh fails, says how many sessions are open, and does not call an
  empty page "no session" while the total says otherwise.
- Deleting a comment asks first, and the copy says the comment is replaced
  by "Comment deleted" (it is not removed from the database).
- A refused source is worded for the person who reads it, and names the
  allow-list variable where an administrator can change it.
- A calendar day is chosen from the keyboard with one tab stop; Enter on
  an event opens it instead of making a row.
- A timeline keeps its row names in a pane beside the axis so they stay
  aligned while scrolling.
- A chart line that starts with no value still has a place for its label.

## 0.3.5 - 2026-11-21

**Before upgrading:** nothing to do. This version adds no migration.

### Added

- `anygriddb_database_reachable` says whether AnyGridDB's own database
  answers, and the guide's alert rules use it, with one on `up`.

### Fixed

- `/metrics` keeps answering while the database is down: it failed whole,
  at the moment an operator needs it. The queue's series leave for as long
  as the outage lasts, and the size keeps its last reading.
- An OAuth application's token and revocation calls have a limit of their
  own, 120 a minute per address. A backend renewing its people's grants no
  longer uses up the sign-ins of everyone behind its address.
- A comparison (`>`, `>=`, `<`, `<=`, between) finds a float too large to
  read by the value the client's database stores. On Oracle a NaN passes
  no comparison, and an infinity is the number it is.
- An Oracle formula over a large text no longer stops its table's page. A
  formula that gives a large text offers no sort, group or equality filter.

## 0.3.4 - 2026-11-21

**Before upgrading:** nothing to do. Afterwards, a notification channel
whose address redirects to another host needs its final address, and a
trace collector saved on a private address runs only while private
notification targets are allowed.

### Security

- An administrator acting as someone is held to that person's field and
  row rules on every route, and has none of an administrator's powers
  meanwhile. A job cannot be started while acting. Acting ends when the
  administrator loses that role, and an open socket follows.
- Revoking an OAuth access token ends its grant. A code not yet exchanged
  no longer survives a password change or a revocation of tokens.
- A notification channel's credentials stay with the host they were
  entered for: a redirect to another host is not followed, and moving a
  channel to another host asks for its secret again.
- A trace collector saved in Administration is held to the address checks
  of every notification channel, at each connection.
- A public link no longer names the fields it hides.

### Fixed

- A figure that needs a float too large to read is left empty: it was
  computed without that value, and showed a wrong total. Such a cell is
  no longer counted as empty.
- An Oracle table opens whatever types it holds. ROWID, XML and vectors
  read as text; LONG, BFILE and a type of the client's own say their type
  in the cell. A float too large to read keeps its first character there.
- A chart offers only the fields it can group by.
- A formula can be duplicated on any client table.

### Changed

- When a source's host is outside `ANYGRIDDB_SOURCES_ALLOWED_HOSTS`,
  Administration → Sources says what that leaves (tables that cannot be
  read, tables on their last copy, bases held there) and marks blocked
  hosts, a replica's included. Tables, bases and dashboards that depend
  on them stay visible with a clear note. Emptying the allow list is
  documented the same way in `docs/sources.md`.

## 0.3.3 - 2026-11-21

**Before upgrading:** nothing to do. If you changed your encryption key
on an earlier version and still hold the earlier key in
`AUTH_ENCRYPTION_PREVIOUS_KEYS`, leave it there until this version has
started once, then follow "Changing the encryption key" in
`docs/operations.md` from its step 4.

### Fixed

- A client's table whose engine holds uncommon types is read without
  stopping the page: a float past what a decimal can hold reads empty
  and is said beside the cell; SQL Server geography, hierarchyid, xml
  and the like, and MySQL bit and spatial types, read as text; a sum or
  mean of a whole number on SQL Server is taken as a decimal so it does
  not overflow; an Oracle CLOB is not sorted, grouped or compared by
  equality (patterns and counts still work); a figure past what the
  engine computes leaves that figure empty beside the others.
- "Duplicate field" works on a table of a client's database: the copy
  is one of AnyGridDB's own fields beside the client's rows, and holds
  what the field held. The copy was made empty, and the page read
  "Invalid row id".
- A single sign-on that is refused says why on the sign-in page (a
  disabled account, sign-up closed, maintenance, an address the provider
  did not verify), and a sign-on no longer counts in the limit on
  password attempts: ten people a minute behind one office address could
  sign in before the eleventh read a page of raw JSON.
- A view opened by a public link scrolls from the keyboard: the region
  that holds its rows takes the keyboard, and shows that it has it. A
  view drawn as cards holds nothing to focus, so more rows than the
  window shows were reached with a pointer only.
- A text no database can keep (a NUL, half a surrogate pair) is refused
  on every route, with an answer that says so rather than an internal
  error, and a mail relay's host is checked as a host name.
- The instance's log says "Server listening at https://…" when it
  starts: it wrote `http://` of a port that speaks HTTPS only.
- An export under a search works: whatever the word searched, the job
  failed. A search on a view with no field it can read finds nothing
  instead of failing.
- Email settings a mail relay refuses say why: nothing answers at
  this host and port, the connection cannot be encrypted and verified
  (no STARTTLS, a certificate the instance does not trust, a port that
  speaks no TLS), or the account is refused. Each read "Invalid email
  settings: check the host, port, and password", whichever it was.
- SCIM: a provider that changes only a given name or a family name keeps
  the other part, and reads both back (migration `0120`).
- The functions of a formula, in a field's dialog, are 24 pixels to
  press, as WCAG 2.2 asks: they were sixteen tall, in rows four pixels
  apart.
- A person sees their passkeys in their settings and removes one, as
  for a key that was lost: only an administrator could, and for all of
  the account's factors at once. With no second factor left, the backup
  codes stop working too.
- A webhook's delivery that has not been tried yet reads "Waiting to be
  sent" in its log. It read "Retry scheduled (—)", as a delivery that
  failed and waits for its next attempt does.
- A change of encryption key, as the guide gives it, keeps the instance
  up. The keys of the stack's certificates are sealed again when the
  stack starts with a new key, and `anygriddb keys status` counts them.
  They were left under the earlier key, so that taking it away made a
  new internal authority, which PostgreSQL did not serve until it was
  restarted. The commands no longer run as root.
- The backup, restore and PostgreSQL 18 scripts read a stack's name
  from its composition's own. With a `configs:` section among a stack's
  files they took a config's name for it, and looked for the stack's
  volumes under that name: a backup then held the database and, for the
  files and the authority, archives of nothing, and said it went well.
  A backup also refuses a volume that is not there, which Docker would
  make, empty. An install made by the guide has no such section.
- A request that names an API token answers for that token: one that
  was revoked or has expired is refused, even from a browser that also
  holds a session.
- MCP answers `405` to `GET` and `DELETE`, as a server with no stream and
  no session does. A `GET` held its connection open.
- An application's redirect address may not hold a fragment or an
  account.
- `scripts/backup.sh` tells the instance once of a run, by what became
  of the backup: a run that failed while a file was written was listed
  twice in Administration. A run that fails or is stopped keeps nothing
  of what it had written, where it left a folder with part of a dump;
  and what a run writes is its owner's alone from the first byte.
- On SQL Server, a field held in the old `text`, `ntext` or `image`
  types can be sorted and grouped: the rows could not be read. On
  Oracle, a link field is no longer offered for grouping, which that
  engine cannot do.
- "Duplicate field" is offered only on a table that can take the copy:
  not on a store read from a copy, nor on a table with no primary key.
- The count of rows a client's database estimates is 24 pixels to press.
- A new install's database log holds no error from the first start.
  The instance asked for the job queue's first table before making it,
  and PostgreSQL wrote the refusal at every new install:
  `relation "graphile_worker.migrations" does not exist`.
- A new install waits for its database. PostgreSQL was called healthy
  while its image was still making the cluster, on a server nothing
  reaches over the network, and AnyGridDB was started in front of it: on
  a disk slow to make a cluster it stopped and started again until the
  database was there, and `docker compose up --wait` ended on an error.
  The database is healthy once it answers on the network.
- A new install's database log holds no warning: the cluster is made
  with its access methods said, where `initdb` warned about the ones it
  chose. What PostgreSQL serves does not change.
- A field's menu, in a grid, offers what the field can do: no grouping
  by a files field, and neither a sort nor a grouping by a field that
  AnyGridDB keeps beside the rows of a live client table. Each was
  offered, the server refused it, and the rows could not be read.
- On a live client table, a kanban, a calendar and a timeline are drawn
  by fields the client's database holds, and say what they need when it
  holds none. Drawn by a field kept in AnyGridDB, each read "The rows
  could not be read", with no way to choose another field.
- Frozen columns leave the others room to scroll. "Freeze up to here"
  on a far field kept in place more columns than the window is wide:
  the others, their menus and the column that adds a field lay under
  them, and nothing scrolled them into view. As many frozen columns
  stay as the window has room for; a wider window keeps them all.
- In a grid, a control that takes the keyboard among the columns that
  scroll is brought clear of the frozen ones: it could stand under them.

## 0.3.2 - 2026-11-21

**Before upgrading:** nothing to do.

### Fixed

- On a phone a map stands over the list of its points, each as wide as
  the page. Beside its list, the map was a strip a hundred pixels wide.
- On a phone a timeline's column of names leaves the axis most of the
  page: it took more than half of it. At every width, a bar of a day or
  two is opened by a width a pointer finds: at the scale of a year it
  was four pixels wide, and that was all there was to press.
- A calendar shows a day's events whole. On a phone, or in a window
  too short for the month, a week kept the height left to it: a day's
  fourth event was cut by the day's edge and the next were not drawn,
  with nothing to say they were there. A week is now as tall as its
  fullest day, the month scrolls, and an event is 24 pixels to press.
- On a phone, the bar over a page carries the name an administrator
  gave the instance, as the navigation and the sign-in page do: it
  wrote "AnyGridDB" whatever the instance was called.
- A row's panel draws a checkbox that was never ticked as a box not
  ticked, and a rating never given as none of its stars. Each showed an
  empty line under its name, with nothing to say a click ticks or
  rates.
- A card and a line of a list draw a checkbox that is not ticked as an
  empty box: its name stood over nothing, where a switch drew "off" and
  a yes or no said "No". A view shared by a link, drawn as cards, leaves
  out a field that holds nothing, as the app's cards do: it listed
  every name, most of them over an empty place.
- Revoking a public link, of a view or of a base, and revoking an API
  token of one's own ask first, and say what stops: one click did it,
  for everyone who had the link and for whatever used the token, and
  neither is made again. Administration already asked. Their lists
  write a day as every screen does ("20/11/2026"), where they showed
  the first ten characters of an instant.
- A page of a base that is not shared with its reader says so, as the
  base's own page did: its settings, its dashboards and its API page
  stayed blank, and its activity and its tables offered to "Try again"
  what the server had refused. A table or a dashboard that is not
  there is said so too. Nothing is asked about a base or a table the
  reader's own list does not hold.
- Deleting a dashboard asks first, and says its widgets go with it:
  one click on its bin deleted it, and nothing brings a dashboard back.
  Each bin of the list is named after its dashboard. Deleting an
  automation asks first too: its steps, the secrets it keeps, and the
  record of its runs went with one click. The buttons of an
  automation's line say what they do.
- A webhook's delivery log follows its deliveries while it is open:
  it is read again every few seconds. Read once, it missed a delivery
  written a moment after its row, and went on saying "Retry scheduled"
  of one that had since been sent, until it was closed and opened
  again.
- A chart of several lines, or of several areas, names each of them in
  its legend. The names were all drawn on one corner, one over the
  other, with no mark beside them: nothing said which line was which.
- A view that is not there is said to be one: "View not found". A
  dashboard's widget whose view went to the trash, an export, a link, a
  calendar's feed and the API's `view` each answered "Row not found"
  (`no_row`; the code is now `unknown_view`). A widget that shows
  such a view says so once: its page asked for the view's rows and was
  refused, again each time a row of the table changed.
- Taking a member out of a base, from its settings, asks first: one
  click on the bin took their role and the permissions set for them on
  each table, which inviting them again does not bring back.
  Administration already asked. Each bin is named after its member. A
  pending invitation that could not be revoked says why.
- An owner who lowers their own role on a base is asked first, and
  told that only another owner can give it back: one change of the
  list in the base's settings did it at once. The page then asks for
  nothing its reader may no longer read.
- Administration's change trail lists what a change touched without
  the columns every row has. A row's creation read "ag_created_at,
  ag_created_by, the row's place, ag_status" before the fields it was
  given, and a deletion the same: who wrote and when are the line's
  own, and a row's status and place are named, in words, when they
  change.
- An account that must set up a second factor first, as a new
  instance's first administrator must, no longer asks for the lists
  every page shares before it has one. The server refused each: five
  warnings in the instance's log on the first page of a new install,
  and an error in the browser's console. Until the factor is there the
  navigation holds the account's menu alone: the search, "New base",
  Administration and the bell led to what the server refuses, and the
  account's page no longer asks for the notifications' setting.
- Adding the object store to an instance that runs
  (`-f compose.yml -f compose.s3.yml up -d`) no longer stops it. The
  stack's internal authority was made again with a new key to cover
  the new service, PostgreSQL went on serving the certificate of the
  old one, and AnyGridDB refused it and restarted without end until
  PostgreSQL was restarted by hand. The authority's certificate is now
  renewed with the key it has, when a service joins the stack and in
  its last year: what runs stays verified, and nothing needs a
  restart.
- A dialog whose action is refused says so once and stays open, and
  the instance is no longer told that a page failed. An address typed
  wrong in "Delete the account", or the proof given up before an
  account's action, was reported to the operator as a failure in a
  browser. Giving the proof up before an emergency switch showed an
  error: it now leaves things as they were, with nothing to say.
- A row is added to a view that filters on a field with nothing typed
  yet. "Filter by this field", in a field's menu, keeps the condition
  as soon as it is chosen: until a value was typed, "Add a row" was
  refused with "Invalid cell" for any field but a text, since the new
  row took the empty value of the condition. A new row now takes from
  the view's filter only what its fields accept.
- The files of the app itself no longer count in the limit of requests
  per address. A first page asks for a hundred of them: some sixty
  people behind one address, opening the app after an upgrade, used up
  the three thousand requests a minute their pages share, and the next
  were refused the scripts themselves. What a page asks of the server
  is counted as before.
- A page whose scripts do not arrive says so after a few seconds, in
  the reader's language, and offers to reload: it stayed blank, with no
  word, when a script was refused or lost on the way.
- Small controls are 24 pixels to press, as WCAG 2.2 asks: each part
  of a date as it is typed (an empty day in French, "jj", was 12 pixels
  wide), the button that folds a group in a grid, an option of a
  filter's list, and the navigation's small buttons (pin, menus). A
  link in a sentence of Administration is underlined: in the dark theme
  its colour alone did not tell it apart.
- A request that is not signed in is told so before anything is looked
  up for it. Thirty-six operations given the id of a view, a dashboard,
  a webhook, a comment, an automation, a folder, a link or a restore
  point found what it named first: their answer told a stranger whether
  the id named anything, and nothing more. The list of a new base's
  templates answered anyone, and now answers a person signed in.
- A dashboard's widget made without a place stands under the others,
  at the size of its kind, and one that is changed without a place
  keeps where it stood. The page always says where; a script that did
  not made every widget at the top-left corner, one over another, and
  moved back there a widget it only renamed.

## 0.3.1 - 2026-11-20

**Before upgrading:** nothing to do. A restore point or a backup file
made before this version holds no dashboard: make a new one once
upgraded.

### Added

- Administration says when each base was last used, in the list of
  bases and on a base's page, where each of its tables has its date
  too: the newest change or export the trails hold, the rows written
  in a client's database among them. Reading a table leaves no trace
  unless its manager records who opens it, and the page says so.
- A dashboard's figure reads the last value of a field: what the field
  holds in the row that comes last by a date or a number and, of
  several rows that share it, in the one added last. A balance is read
  on its latest day, where it took a view made to keep that row. A row
  where either field is empty is passed over.
- A base's settings set the rows a member sees on a table: every row,
  or only those that match conditions, where "Me" in a collaborator
  field keeps each person to their own rows. The rule was kept and
  enforced everywhere, and no screen set it.
- A dashboard follows its tables. Once the rows of a table change, the
  figures, the charts, and the views' rows that read it are read
  again, a moment later and once for a burst of changes. A dashboard
  read when it was opened, and went on showing what was true then.
- A base's dashboards come with it: in its backup file, in a copy of
  the base, and in a restore point. Each widget reads the new base's
  own table and view. All three came back without a single dashboard,
  and nothing said so. A widget that reads a table of a source or a
  personal view, which a file does not hold, is left out, and the
  import says how many were. A file from a base that has dashboards
  is not read by an earlier version. The base's settings now say what
  stays behind: comments, the history of changes, automations,
  webhooks, and public links.

### Fixed

- On a phone a calendar's bar goes on to a second line. The list of
  the field it places rows by was cut at the screen's edge, and
  "Subscribe" was out of reach.
- The count of bases active over thirty days takes in a base whose
  rows are written in a client's database, and leaves out a base in
  the trash: it counted neither as it should, so that it could show
  more active bases than the instance had.
- Importing a base from its file counts the members it can give
  their role back to without the person importing it, who owns the
  base they make. A file that named them alone still asked whether to
  give "the member" their role back, which did nothing.
- Deleting a webhook asks first, and says its delivery log goes with
  it: one click deleted it. In the list a webhook's channel is named
  as its form names it ("Email", not "SMTP"), its three buttons say
  what they do, and no signing secret is shown for a webhook by email,
  which signs nothing.
- A row added from the bar of a calendar or a timeline takes a day the
  view shows, today when the month or the period shown holds it and
  its first day otherwise: the view shows the row it just made. The row
  was made with no date, and neither view showed it.
- A dashboard's figure or chart measures the field its form shows.
  Once another table or another measure was picked, the form kept the
  field chosen before, and saved a widget of a field its table does not
  have, which read "Unknown field". A figure's form now asks for the
  measure, then for the field, as a chart's does; a measure lists the
  fields it can read, the number a formula or a rollup answers among
  them, and says so when the table has none.
- "View as", in a base's settings, shows the table as the member
  reads it: their role in words and the first rows, with the fields
  they may read under their labels. It gave the role's identifier and
  the fields' internal names, answered nothing until a member was
  picked by hand, and offered the table's owners, whom no permission
  restricts. A field's permission is read whole in its list, where it
  was cut. A field added after a member's permissions were saved with
  every field read and written is no longer hidden from them.
- A cell that holds several options, linked rows, or people reads as
  it is named. Its chips ran together in the page's text ("RedGreen"),
  which the cell's name ("Tags: Red, Green") does not hold: someone who
  speaks to the page says what they see.
- A base made from a template dates its sample rows from the day it
  is made: a deal that closes this week, a project under way, sessions
  tomorrow. They were written as dates, so the calendar of the events
  template already opened on an empty month, and every task would have
  been overdue a few months on.

## 0.3.0 - 2026-11-20

**Before upgrading:** an instance that declared a SQLite file as a
source deletes it first, with 0.2.0 still in place: the source's tables
from their bases, then from each base's trash, then the source itself,
in Administration ("Removed", below). The upgrade refuses to start
while one is declared, says so, and changes nothing.

### Added

- A dashboard's widget for a view shows the view's rows: the first
  twenty, with the fields the view shows, in its order, under its
  filter and its sort, as the reader may read them. A row's name opens
  the row in its table, and a link opens the view. The widget only
  pointed to the view.
- A chart's categories are put in order by their value, the largest
  first, or left in their field's own; a chart draws the first of
  them, as many as its maker says, and counts the rest. With them, a
  chart of the fifteen largest of a hundred is two settings.
- A chart groups dates by their week, month, quarter, or year, each
  named by it ("Mar 2026", "Q1 2026"), on a client's database as on
  AnyGridDB's own: it grouped them by day only, and a month needed a
  formula field.
- A chart's series that add up are drawn side by side when its maker
  says so, where they always stood one on another: what came in and
  what went out are compared, not summed.

### Changed

- A form's bar keeps what acts on the table (undo, export, import,
  automations, the row trash) and no longer shows what chooses or
  arranges rows: fields, filter, sort, colour, search, and the button
  that adds a row. A form draws no row for them to act on.

### Removed

- A SQLite file is no longer read as a source (ADR 0107). It never
  showed a table that holds a text: such a table failed to open.
  **Before upgrading**, with the version in place, an administrator
  deletes the tables of a SQLite source from their bases, then from
  each base's trash, then the source itself, in Administration. The
  upgrade refuses to start while one is declared, says so, and changes
  nothing. `ANYGRIDDB_SOURCES_ALLOWED_PATHS` and
  `ANYGRIDDB_SOURCES_SQLITE_ALLOW_MEMORY` are no longer read.

### Fixed

- A name takes the signs people write. A base, a table, a view, a
  folder, a dashboard, a widget, a group, or a person is named
  "Dépenses > 100 €" or "Revenus, par mois": a name was refused for a
  sign of money, a comma, a percent sign, a long dash, or the
  apostrophe a keyboard types. A name still holds a letter or a digit,
  and one line. An account an identity provider sends, and what an
  Airtable base brings, keep their signs too.
- Where the keyboard is shows again on the buttons that open a menu,
  the button that closes a dialog, the days of a date picker, the
  buttons that edit a field in a row's panel, a kanban's cards, and the
  handles that move a card, an option, or a widget: they drew no focus
  ring.
- Behind a session, a page is the main part of its screen for a screen
  reader, and the keyboard's first stop, "Skip to the content", leads
  to it: the way to a page was through every base and table of the
  navigation.
- The sign of a page, a table, or a list that could not be read, and
  the marks of a provisioning token that is revoked or expired, are
  drawn in the colour that warns: they were in the text's own.
- In a kanban and a gallery, Enter or Space on a card opens its row
  and nothing else. It also picked the card up: the page stopped
  answering until Escape, and a second Enter dropped the card. A click
  in the very middle of a card did the same.
- A card carried from the keyboard onto the card below it lands after
  that card, and the move is undone as any other: it stayed where it
  was.
- A row's panel takes the keyboard when it opens beside a view, and
  Escape gives it back to the card, the day, or the cell it was opened
  from. From a card, the panel was reached only past every other card
  of the view.
- In a row's panel, Escape closes the list of people to mention and
  keeps the comment being written: it closed the panel.
- While a card or a widget is carried from the keyboard, the place
  offered takes the keyboard, is named for a screen reader, and keeps
  the keyboard once the card is dropped there.
- A calendar names each day in full for a screen reader, with that
  day's rows under it.
- A gallery's cards stay as they are when a row's panel opens beside
  them: each was drawn again, its picture with it.
- A timeline opens on today when its period holds it. At the scale of
  a year it opened on January, and the rows of the autumn were out of
  sight until the page was scrolled.
- A timeline's bar too short for its row's name is drawn bare: it
  showed the name's first letter, cut. The name is at the head of the
  line, and a screen reader still hears it on the bar.
- The runs of an automation say what started each in the words of its
  dialog, "A row is created" or "Run by hand": they showed a code,
  `row_created` or `manual`, in English whatever the language.
- A date reads the same on every screen, the day first and on 24
  hours, in the language the app is read in. The lists of
  Administration (accounts, sessions, sign-ins, changes, tokens,
  links), an automation's runs, a webhook's deliveries, the trash, and
  the bell followed the browser's own habit: on one set to it, the 3rd
  of April was written 4/3 there and 03/04 in a grid.
- A dashboard's widget for a view is added with the view its list
  shows: on a table with one view, or for the first of several, it was
  refused as "Invalid view", the list showing a view that had not been
  taken.
- The role between editor and viewer is named "Commenter" wherever a
  role is chosen or shown, as invitations name it: it read "Comment",
  and in French the verb.
- In a row's history and in what a base, a view, or a field held
  earlier, a space parts what was done from when: a screen reader read
  "created19/11/2026".
- A web address or an email among a card's fields is a link again for
  the keyboard and a screen reader, on a kanban, a gallery, and a
  phone's cards: the whole card was one button around it. A card is
  named by its row, where a screen reader heard every field in the
  button's name.
- On a phone, a dashboard's widgets stand one under another, each as
  wide as the screen, and its name is read whole: a widget kept its
  share of twelve columns, a quarter of the screen for a figure.
- A dashboard's figure and a chart's values are written as the field
  they measure is: a sum, a mean, or an extreme of a field of euros
  reads `1 234,70 €`, on the chart's axis and in its table of values
  too, where it read `1 234,7`. A figure of a field's earliest or
  latest date reads as a date.

## 0.2.0 - 2026-11-17

**Before upgrading:** an instance that declared a source on the Redis
wire protocol, Cassandra, or Neo4j deletes it first, with 0.1.0 still in
place: the source's tables from their bases, then from each base's
trash, then the source itself, in Administration ("Removed", below).
The upgrade refuses to start while one is declared, says so in the
application's log, and changes nothing: 0.1.0 starts again on the same
data. Nothing else is asked of an operator.

### Added

- An automation can run a script: a few lines of JavaScript among its
  actions, which read the row, read and write rows of the base with
  their author's access, and hand values to the actions after them. A
  script runs apart from the instance, with no network and no file, and
  is stopped after 10 seconds or at 64 MiB of memory. Scripts are off
  until an administrator allows them, in Administration under Security
  (ADR 0099). A script is written in an editor that colours it, numbers
  its lines, and indents a new line as the one before.
- A script calls a public HTTPS address with `fetch`: the instance makes
  the call, as it does a webhook's. An automation keeps the secrets its
  scripts send, each for one host; a secret is typed once, never shown
  again, and never given to the script itself (ADR 0101).
- An automation started by a call to its address can also be run by
  hand, from the list of automations.
- The options of a list are put in order from the field's dialog: each
  moves a place up or down. A cell offers them in that order, and a
  kanban lays its stacks out in it.
- A change to a value someone else changed meanwhile is refused, on
  AnyGridDB's own tables as on a client's: the page says so and shows
  what the row holds. Two people changing different fields of a row are
  not stopped. Through the API, an update that sends `expected` is
  compared the same way and answers 409 `row_conflict`; one that does
  not is written as before (ADR 0103).
- The syslog collector is set in Administration, under Connections: its
  host, its port, and an authority's certificate when it needs one. It
  is saved once it took a test event, and needs no restart. A collector
  on a private network needs private networks allowed, under
  Notifications. One named in the instance's environment still wins, and
  is shown there (ADR 0105).

### Changed

- An upgrade that asks for a step first is refused before it changes
  anything: the application's log says "Upgrade refused" and what to
  do, and the version before starts again on the same data (ADR 0106).

### Removed

- The Redis wire protocol, Cassandra, and Neo4j are no longer read as
  sources (ADR 0104). **Before upgrading**, with the version in place,
  an administrator deletes the tables of those sources from their
  bases, then from each base's trash, then the sources themselves, in
  Administration: a source is not deleted while one of its tables is
  in a base or in its trash. The upgrade refuses to start while such a
  source is declared, and says so. The MongoDB wire protocol and
  OpenSearch are read as before.

### Fixed

- A value typed into a field of unique values that another row already
  holds is refused in those words, naming the field. The message spoke
  of making the field unique, and named an index.
- The steps of an automation's run are numbered by their place: the
  second action of an automation was listed as its first.
- On a table where a field asks for a reason, deleted rows come back:
  the notice of a delete, an undo, and the row trash ask for the reason,
  where the first two did nothing and the trash refused. An undo or a
  redo that cannot be done says why.
- In the row trash, each box is named by its row for a screen reader.
- A cell chosen while a fill or a paste is being saved stays chosen:
  the selection no longer jumps back to what was filled or pasted when
  the save ends.
- The colour of an option, of a button, and of a colour rule is chosen
  among swatches large enough to point at, each named in the reader's
  language, the chosen one ticked. The button that adds an option has a
  name for a screen reader.

### Operators

- Migrations 0115 to 0117 run at the first start, as every migration
  does. 0116 is the one that refuses a Redis, Cassandra, or Neo4j
  source.
- Scripts start a process of their own, four at once at most, each
  with up to 128 MiB of memory: leave the container that much beside
  what the application uses, or leave scripts off.
  `docker compose exec app anygriddb scripts check` says whether the
  process starts where the instance runs (`docs/operations.md`).
- A release is refused when a Node.js package of its image has a high
  or critical advisory with a fix, as it already was for the system's
  packages (ADR 0100).

## 0.1.0 - 2026-11-16

First public release. The GitHub Release for `v0.1.0` holds the full
operator notes; this entry records what landed last before that tag.

### Security

- Guesses at an account's password or codes take turns, and a request
  carries one credential check at most: sign-ins sent together in one
  request no longer try more passwords than the lock allows (ADR 0095).
- A public link's password travels in the request's body, never in an
  address a proxy would log.
- An application's token endpoints count toward the sign-in limit per
  address. A refresh token used twice at once gives one pair of tokens.
- The page where a person allows an application sends its answer only to
  an address the application registered.

### Added

- "About AnyGridDB", in the account menu, on the sign-in page and on
  public links' pages: the
  license, the absence of warranty, the source, and the licenses of the
  libraries the app is built with, which every instance now serves
  (`/license.txt`, `/third-party-licenses.txt`, ADR 0096).
- The image declares its own health check.
- An application finds the grant's addresses at
  `/.well-known/oauth-authorization-server` and may prove itself with
  the `Authorization: Basic` header; a client that does not is answered
  `invalid_client` (ADR 0098, `docs/integrations/oauth.md`).

### Changed

- A page far down a large table, and a page of a sorted one, are read
  several times faster on PostgreSQL: on a million rows, the page at the
  500,000th row went from 542 ms to 48 ms, and a sort from 403 ms to
  62 ms.

### Fixed

- An administrator who registered an application can be deleted; the
  application stays (migration 0113).
- Deleting an account no longer reads the whole change trail (migration
  0114).

### Operators

- Migrations 0113 and 0114 run at the first start, as every migration
  does. 0114 builds an index on the change trail: on a trail of many
  millions of events the start takes that much longer, once.
- Someone who runs a version they changed names their own repository in
  `SOURCE_URL` before building (`docs/operations.md`).
