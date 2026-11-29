# 0156 — A view's file holds what the page shows

- Status: Accepted
- Date: 2026-11-29
- Amends: 0153 (a view printed)

## Context

A print holds what the page shows (ADR 0153): the fields and footer the
page holds, and its own filter, order and groups when it holds them,
a reader's own settings on a view they may not change included. A file
exported from the same page held the view as it is stored. Someone who
narrowed a shared view for themselves, then downloaded it, got rows the
page did not show them, in another order, with fields it hid: what they
sent on was not what they had read.

## Decision

An export of a view takes the page's settings as a print does
(`withPageSettings`): the export job and the direct download carry what
the page holds (`settings`, the page's layout, and its rows' settings
when it holds its own), and the file is read through them, under the
reader's field and row rules. The direct download, a link, carries them
as JSON in its address; a value that is not the page's settings is
refused before anything is read. A script that exports through the API
asks for what it names, as before.

## Consequences

- ADR 0153's "a file exported from a view still holds the view as
  stored" no longer holds.
- An export's file and a print of the same page hold the same rows, in
  the same order, under the same fields.
