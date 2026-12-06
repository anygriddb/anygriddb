# 0188 — An import reads a file from a link

- Status: Accepted; amended by 0192
- Date: 2026-12-05
- Amends: [0125](0125-one-outbound-service.md) (one outbound service: its
  redirects), [0064](0064-imports-read-as-they-are-written.md) (an import's file)

## Context

A file to import often lives at an address before it is on a computer: a
spreadsheet published as CSV, an export a service makes on request, a file
in a repository. Downloading it first, then sending it, is two steps and a
copy on a laptop of what may be a whole register.

The outbound service (ADR 0125) answers a call in memory, at most its
caller's ceiling, follows one redirect on the same origin only, and waits
ten seconds: its calls carry the instance's headers and secrets, which a
redirect to another host would hand over. A file of 256 MB fits none of
that, and the addresses files are shared at redirect to another host
almost always (a storage host, a signed address).

## Decision

- **`POST /api/import/link`** takes `{ url }` and the same query as
  `POST /api/import/preview`, under the same rights: rows into a table
  need `data.import` there; a new table needs it on the base, with
  `schema.manage`. It answers what the preview answers, and the import
  goes on as one from a file sent (`rows.importCommit`). The dialog offers
  it under the place a file is dropped.
- **The download is the outbound service's** (`downloadOutbound`): HTTPS,
  the address checked before each request, the socket's DNS pinned, the
  certificate verified, the file written to disk as it arrives, nothing
  past the largest import (`import.text_bytes`), the whole of it within
  `timeout.download_ms` (two minutes), and no pause longer than the
  outbound timeout.
- **Redirects are followed to any host, three at most, each address
  checked again.** The request carries no header of the instance's, no
  cookie, no key: only `accept` and the product's `user-agent`. A host a
  redirect leads to learns only what the person put in the address.
- **A private network is never reached,** whoever asks: the person who
  types the address is not the administrator who would bear the risk
  (ADR 0140). A file on a private network is sent from a computer, as
  before. The refusal says so, in words of its own
  (`download_address_refused`), not in the service's, which name a
  relaxation that does not apply.
- **The name and the format** come from the server's
  `Content-Disposition`, then from the address's last part, then from its
  type. A web page is said to be one (`download_is_a_page`) before
  anything else: a file shared behind a sign-in, or shown on a page of
  its own, answers with one at an address that ends in `.csv`.
- **The address is not kept** and is written to no log: a signed address
  is a key. The import holds the file's name, as one from a file sent.

## Rejected

- **Following the address again on a schedule** (a table that tracks a
  file). That is a synchronisation, with its own failures to show and its
  own rights to keep: not now, and not through this route.
- **The outbound service's own call, made larger.** Its contract (in
  memory, one redirect on the same origin, the instance's headers) is the
  right one for the calls that carry secrets; a download carries none,
  and is a function beside it that shares its checks.
- **Letting an administrator open private networks to links,** as for the
  channels of Administration. The address comes from anyone who may
  import; an intranet server would answer to all of them.

## Consequences

- An instance reaches any public HTTPS address a person who may import
  gives it, as it already does for a webhook or an automation's call. An
  operator whose instance is trusted by address elsewhere blocks that
  traffic at the instance's network, as for those.
- The import's preview, its staging and its rights are shared by both
  routes (`answerPreview`, `mayImportInto`): a check added to one is in
  the other.
