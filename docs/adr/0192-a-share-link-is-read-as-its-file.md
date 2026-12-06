# 0192 — A share link is read as its file, a workbook from a link

- Status: Accepted
- Date: 2026-12-06
- Amends: [0188](0188-an-import-reads-a-file-from-a-link.md) (an import
  reads a file from a link), [0078](0078-workbook-as-a-base.md) (a
  workbook made a base)

## Context

An import reads a file from a public HTTPS link (ADR 0188). The link a
person has is rarely the file's: it is the address their browser shows,
or the one a "Share" button copies, and the services that hold most
shared spreadsheets answer it with a page. A Google Sheet shared with
anyone who has its link answered `download_is_a_page`, and the way round
was to find the service's own address of the file, or to download it
and send it, which is what the link was meant to spare.

A new base from a workbook took a file only: a Google Sheet became a base
after File, Download, Microsoft Excel, then a drop.

## Decision

- **A share link of a known service is read as the address of its file**
  (`shareFileAddress`), before the download and its checks, which are
  unchanged:
  - a Google Sheet, edited or published to the web: the sheet its link
    shows (`#gid=`, else the first) as CSV for a table, the whole
    workbook as `.xlsx` for a new base;
  - a file on Google Drive (`/file/d/<id>`, `/open?id=`): its download;
  - a Dropbox link: asked for the file (`dl=1`);
  - a SharePoint or OneDrive for work link (`/:x:/…`): `download=1`;
  - a file's page on GitHub or GitLab: its raw content.

  Only an HTTPS address on its default port, with no credentials in it,
  is read as a service's. An address that already names a file (an
  export with a format, `dl=1`) and any other host are read as they are.

- **A new base reads a workbook from a link,** `POST
/api/import/workbook/link` with `{ url }`, under the rights a workbook
  sent asks (`bases.create`, a token kept to some bases refused, the
  instance's rule on who makes bases), and answers as it does: its sheets,
  for the person to choose. The file must be an `.xlsx`, at most what a
  workbook sent may weigh.
- **A sheet shared with nobody by link** answers its service's sign-in
  page: that is still `download_is_a_page`, whose words already ask for a
  file shared with anyone who has the link.

## Rejected

- **Each service's API** (Google Sheets', Microsoft Graph): an
  application registered with each, and a token a person grants, for what
  a share link already gives.
- **A new error for a share that is not public:** the service's answer
  cannot be told from a page shown for another reason (a folder, a large
  file's confirmation), and the words that exist name the remedy.
- **Any host whose path looks like a forge's** (`/-/blob/`, `/src/`): a
  self-hosted GitLab or Forgejo is recognised by nothing but its paths,
  which another site may use. A link to its raw file works as it is.
- **OneDrive's personal links** (`1drv.ms`): their file's address is
  not derived from the link.

## Consequences

- The services' addresses are a contract the product does not hold: a
  change of theirs makes their share links answer a page again, and the
  person is told so, as before this record. `share-address.test.ts`
  holds each form.
- What the instance asks of a service is what the person could ask by
  typing the file's address: nothing of the instance's goes with it
  (ADR 0188).
