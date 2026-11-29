# 0153 — A view printed

- Status: Accepted; amended by 0156
- Date: 2026-11-29
- Relates to: 0129 (rows leave a base by an export), 0131 (roles add up),
  0144 (a field seen on the rows of the roles that give it), 0149 (reads
  of a table whole)

## Context

A list on paper, or kept as a PDF, is what a meeting reads, what is
signed, and what an archive holds. A row's record could be printed; a
view could not: the grid draws only the rows on the screen, so printing
the page printed a screenful and the application around it. The way
around it, an export opened in a spreadsheet then printed, loses the
view's order, its groups and its footer, and leaves a file behind.

## Decision

1. **A view is printed whole, from its menu.** The browser's own dialog
   prints it, or saves it as a PDF, on as many sheets as it takes: the
   fields the view shows, in its order, each sheet headed by their
   names, its rows in its order, under the headings of its groups placed,
   named and counted as a grouped grid places them (where the server says
   each group starts), and the totals of a grid's footer last. A
   calendar, a timeline or a map prints every row of its view, as its
   file holds them, not only the weeks or the places on the screen. The
   first sheet
   says the base, the table and the view, how many rows, who printed it
   and when, and what the rows were read under: the filter written out,
   the sort, the search. Each sheet is numbered.
2. **It prints what the page shows** (`rows.print`): the view's stored
   settings, with those the page holds in their place (a change not saved
   yet, a reader's own on a view they may not change). What chooses the
   rows is sent only when the page holds its own, as its reads do: a
   reader's copy of a stored filter leaves out the conditions on fields
   hidden from them, which still apply. A search looks in the fields
   printed, as in a file: each row printed holds what the print says it
   was searched for.
3. **One read, whole or not at all.** The rows, where their groups start
   and the totals are read in one snapshot on AnyGridDB's own tables
   (`repeatable read`), after a count apart from it; a client's database
   one statement after another, a thousand rows a statement. What the
   request holds of them counts against its share of the process's memory
   (ADR 0110), refused past it as a page is. All under the reader's field
   and row rules: a field hidden from
   them is not printed, nor named in what the print says it was read
   under; a field hidden on some rows says so on those. A view of more
   than 5,000 rows (`print.rows`) is refused before a row is read: a
   print short of its last rows would read as whole. Its reader filters
   it, or exports it.
4. **A print is an export.** It asks `data.export` besides `rows.read`,
   and it is kept on the change trail as an export is, with the view and
   how many rows it held (`kind: "print"`). No token prints: a print is
   for a person at a screen, and a token exports instead.

## Rejected

- **A PDF built by the server.** It needs a library to lay text out and
  the fonts of every language, and gives fewer choices than the
  browser's dialog, which saves a PDF too: paper size, orientation,
  margins, the sheets to print.
- **The first 5,000 rows, said on the first sheet.** The sheets after it
  would not say it.

## Consequences

- `docs/operations.md` lists a view printed among what takes rows out of
  a base.
- A file exported from a view still holds the view as stored, not what
  the page holds of its own.
- A read of a table whole (`readAll`) now keeps the groups it is given in
  their order, as a grouped grid shows them, and counts what it holds
  against a request's budget when it is given one.
