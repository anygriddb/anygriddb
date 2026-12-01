# 0178 — A token makes nothing that outlives it

- Status: Accepted
- Date: 2026-12-01
- Amends: 0151 (what only a person does)
- Relates to: 0079 (what a write token may do), 0131 (attributions)

## Context

Revoking an API token is how a person takes back what they gave a script.
A public link and a calendar's address, which go on serving rows without
the token, are already refused to every token. A webhook goes on sending
the table's rows, an automation goes on acting with its author's rights,
and its incoming address starts it for whoever has it. A token could
make and change all three, and read what they are.

## Decision

1. **Automations and webhooks are a person's.** Managing them
   (`automations.manage`, `webhooks.manage`) joins what only a person
   does (`PERSON_ONLY`): every way in that asks one of them refuses a
   token, whatever its role and its scope, reading them included.
2. **What they do is unchanged**: they run with their author's rights,
   and a token's writes start them as any other write does. Pressing a
   button's automation asks to write the row, not to manage it.

## Consequences

- **Breaking:** a script that made, changed, listed or ran automations or
  webhooks with an API token is refused (`access_denied`). Nothing of the
  REST API or MCP asked these permissions.
- What a token made before this version still runs: its author sees it
  in the table's automations and webhooks, and in Administration.

## Rejected

- **Ending with the token what it made.** A webhook changed by a token
  and by a person in turn would belong to neither.
- **A list of procedures.** One added later would be left out of it.
