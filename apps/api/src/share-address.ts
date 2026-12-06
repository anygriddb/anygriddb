/**
 * The address of the file a share link shows (ADR 0192). A person copies
 * the address their browser shows, or the one a service's "Share" button
 * gives, and the services that hold most shared spreadsheets answer it
 * with a page. Each one has its own address for the file: it is read
 * instead, through the same checks as any other (ADR 0188). An address
 * that already names a file, or one of any other host, is read as it is.
 */

/** What an import takes from a spreadsheet: one sheet's rows, or all of it. */
export type LinkWant = "sheet" | "workbook";

/** Google's identifiers: a document's, or a published one's (`2PACX-…`). */
const GOOGLE_ID = /^[\w-]{10,200}$/;
const DIGITS = /^\d{1,12}$/;
const KEY = /^[\w-]{1,200}$/;

/** A Google Sheet's export, or a published one's, kept as given. */
const SHEET_FORMATS: ReadonlySet<string> = new Set(["csv", "tsv", "xlsx"]);

/** `u/<n>/` names which of the browser's Google accounts is signed in. */
function skipAccount(parts: readonly string[], at: number): number {
  return parts[at] === "u" && DIGITS.test(parts[at + 1] ?? "") ? at + 2 : at;
}

/** The sheet the address shows: `#gid=` once it is open, `?gid=` otherwise. */
function sheetOf(url: URL): string | undefined {
  const gid =
    new URLSearchParams(url.hash.slice(1)).get("gid") ??
    url.searchParams.get("gid");
  return gid && DIGITS.test(gid) ? gid : undefined;
}

/** The key Google asks of some files shared by link, carried over. */
function keepResourceKey(from: URL, to: URL): void {
  const key = from.searchParams.get("resourcekey");
  if (key && KEY.test(key)) to.searchParams.set("resourcekey", key);
}

/**
 * An address of a Google Sheet that already names a file: an export with
 * its format, a sheet published with its output, or a query that answers
 * CSV (`gviz/tq?tqx=out:csv`, which may name its sheet and its rows).
 */
function namesSheetFile(url: URL, rest: readonly string[]): boolean {
  const [action, next] = rest;
  if (action === "export") {
    return SHEET_FORMATS.has(url.searchParams.get("format") ?? "");
  }
  if (action === "pub") {
    return SHEET_FORMATS.has(url.searchParams.get("output") ?? "");
  }
  if (action === "gviz" && next === "tq") {
    const options = (url.searchParams.get("tqx") ?? "").split(";");
    return options.includes("out:csv");
  }
  return false;
}

/**
 * A Google Sheet, edited or published: the sheet the address shows as CSV,
 * or the whole workbook as `.xlsx`. A sheet published to the web keeps its
 * published address, which needs no share by link: `/d/e/<id>/`, or the
 * older `/d/<id>/pub` and `/d/<id>/pubhtml`.
 */
function googleSheet(url: URL, want: LinkWant): string | undefined {
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "spreadsheets") return undefined;
  const at = skipAccount(parts, 1);
  if (parts[at] !== "d") return undefined;
  const published = parts[at + 1] === "e";
  const id = parts[published ? at + 2 : at + 1];
  if (!id || !GOOGLE_ID.test(id)) return undefined;
  const rest = parts.slice(published ? at + 3 : at + 2);
  if (namesSheetFile(url, rest)) return url.href;
  const viaPub = published || rest[0] === "pub" || rest[0] === "pubhtml";
  const format = want === "workbook" ? "xlsx" : "csv";
  const gid = want === "sheet" ? sheetOf(url) : undefined;
  const file = new URL(
    viaPub
      ? `https://docs.google.com/spreadsheets/d/${published ? "e/" : ""}${id}/pub`
      : `https://docs.google.com/spreadsheets/d/${id}/export`,
  );
  if (viaPub) {
    if (gid) {
      file.searchParams.set("gid", gid);
      file.searchParams.set("single", "true");
    }
    file.searchParams.set("output", format);
  } else {
    file.searchParams.set("format", format);
    if (gid) file.searchParams.set("gid", gid);
  }
  keepResourceKey(url, file);
  return file.href;
}

/** A file kept on Google Drive, by the address of its page. */
function googleDrive(url: URL): string | undefined {
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (parts[0] === "file") {
    const at = skipAccount(parts, 1);
    if (parts[at] === "d") id = parts[at + 1];
  } else if (parts[0] === "open" && parts.length === 1) {
    id = url.searchParams.get("id");
  }
  if (!id || !GOOGLE_ID.test(id)) return undefined;
  const file = new URL("https://drive.google.com/uc?export=download");
  file.searchParams.set("id", id);
  keepResourceKey(url, file);
  return file.href;
}

/** A Dropbox link, asked for the file rather than its page. */
function dropbox(url: URL): string | undefined {
  const first = url.pathname.split("/")[1];
  if (first !== "s" && first !== "scl") return undefined;
  if (url.searchParams.get("dl") === "1") return undefined;
  if (url.searchParams.get("raw") === "1") return undefined;
  const file = new URL(url.href);
  file.hash = "";
  file.searchParams.set("dl", "1");
  return file.href;
}

/** A file in a GitHub repository, from its page to its raw content. */
function github(url: URL): string | undefined {
  const parts = url.pathname.split("/");
  // "", owner, repository, "blob", the reference and the path.
  if (parts[3] !== "blob" || parts.length < 6) return undefined;
  if (!parts[1] || !parts[2] || parts.slice(4).some((part) => !part)) {
    return undefined;
  }
  parts[3] = "raw";
  return `https://github.com${parts.join("/")}`;
}

/** A file in a GitLab project, from its page to its raw content. */
function gitlab(url: URL): string | undefined {
  const marker = url.pathname.indexOf("/-/blob/");
  if (marker <= 0) return undefined;
  const file = new URL(url.href);
  file.hash = "";
  file.pathname = `${url.pathname.slice(0, marker)}/-/raw/${url.pathname.slice(marker + "/-/blob/".length)}`;
  return file.href;
}

/** A SharePoint or OneDrive for work share link (`/:x:/g/…`), downloaded. */
function sharepoint(url: URL): string | undefined {
  if (!/^\/:[a-z]:\//.test(url.pathname)) return undefined;
  if (url.searchParams.get("download") === "1") return undefined;
  const file = new URL(url.href);
  file.hash = "";
  file.searchParams.set("download", "1");
  return file.href;
}

function fileOf(url: URL, want: LinkWant): string | undefined {
  const host = url.hostname;
  if (host === "docs.google.com") return googleSheet(url, want);
  if (host === "drive.google.com") return googleDrive(url);
  if (host === "www.dropbox.com" || host === "dropbox.com") return dropbox(url);
  if (host === "github.com" || host === "www.github.com") return github(url);
  if (host === "gitlab.com" || host === "www.gitlab.com") return gitlab(url);
  if (host.endsWith(".sharepoint.com")) return sharepoint(url);
  return undefined;
}

/**
 * The address to read for `address`: the file a known service's share
 * link shows, else `address` itself. Only an HTTPS address on its default
 * port is read as a service's: any other is left for the checks to judge.
 */
export function shareFileAddress(address: string, want: LinkWant): string {
  if (!URL.canParse(address)) return address;
  const url = new URL(address);
  if (url.protocol !== "https:" || url.port !== "") return address;
  if (url.username || url.password) return address;
  return fileOf(url, want) ?? address;
}
