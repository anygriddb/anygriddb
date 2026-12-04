# 0179 — What leaves a base goes through the roles that let it out

- Status: Accepted
- Date: 2026-12-01
- Amends: 0099 (what a script reads), 0129 (what takes rows out), 0131
  (what several roles give together)
- Relates to: 0016 and 0144 (field and row rules)

## Context

Reading rows and taking them out of a base are two permissions (ADR
0129), and roles add up (ADR 0131): someone may read a whole table
through a group's role that does not export, and export some of its rows,
with fewer fields, through their own. Each way out asked whether any role
of theirs exported, and then read through all of them. One role that let
out a few rows let out everything the others showed: in a file, a print,
a public link, a calendar, a webhook, an automation, and to a token.

A script of an automation read any table of its base it named with its
author's roles, and was not asked for the export on it, though it can
send what it reads anywhere.

## Decision

1. **Every way out reads through the roles that give `data.export`, and
   no other** (`takingOut`): their rows, their fields, and the tables
   they reach through links. What someone reads through another role
   stays in the application, where they still see it.
2. **It holds for** a table's file, and whether it is still served; a
   view's print, its link, and its calendar; a table copied with its
   rows, refused to whom a rule of those roles narrows; a webhook; what a
   token, an application or MCP reads; and an automation that takes
   values out: its row's values, a deleted row's, those of the rows it
   loops over, and its conditions, since a branch taken or a run started
   says what they read. A row that its author's exporting roles do not
   reach is, for that automation, no row.
3. **What a token reads is all that says what rows hold**, not their
   values alone: files, comments, a dashboard's figures, a table's count,
   the names of rows in a base's activity and in the trash. In the trash,
   a token held to some rows is given no name: a deleted row is compared
   with no rule any more.
4. **A script is asked for the export** on each table it reads, as a
   token is, and reads it the same way. It writes with all its author's
   roles.
5. **What asks the export of a whole base is unchanged**: a base's link,
   its snapshot, its copies. A role on a base carries no rule (the
   database refuses one).
6. **No role left is no reading, never no rule.** Each way out asks for
   the export first, or reads through `readerEngine`, for which a table no
   role reads is empty.

## Consequences

- Nothing changes for someone whose roles all export, as each of the
  four of a rank does.
- **Breaking:** for someone who reads more than they may export, files,
  links, feeds, webhooks, automations and tokens hold only what they may
  export. A script that reads a table its author may not export is
  refused (`access_denied`); so is a token that asks for the comments or
  the trash of one, and its files are not found.
- A file written before this version, by someone in that case, is no
  longer served: it may hold more than they may take out.

## Rejected

- **Refusing the way out when a role that does not export reads more.**
  Being given a role to read would take an export away.
- **Filtering what was read.** Counts, sums, groups and links would
  already have been made of what may not leave.
