import { describe, expect, it } from "vitest";
import { shareFileAddress } from "./share-address.js";

const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc";

describe("shareFileAddress", () => {
  it("reads a Google Sheet's page as the sheet it shows, or its workbook", () => {
    const edit = `https://docs.google.com/spreadsheets/d/${SHEET}/edit`;
    expect(shareFileAddress(`${edit}?usp=sharing`, "sheet")).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=csv`,
    );
    expect(shareFileAddress(`${edit}#gid=1234567&range=A1`, "sheet")).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=csv&gid=1234567`,
    );
    expect(shareFileAddress(`${edit}?gid=42`, "workbook")).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=xlsx`,
    );
    expect(
      shareFileAddress(
        `https://docs.google.com/spreadsheets/u/1/d/${SHEET}/view?resourcekey=0-Ab_c`,
        "sheet",
      ),
    ).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=csv&resourcekey=0-Ab_c`,
    );
  });

  it("reads a Google Sheet published to the web as its file", () => {
    const published = `https://docs.google.com/spreadsheets/d/e/2PACX-${SHEET}`;
    expect(shareFileAddress(`${published}/pubhtml?gid=7`, "sheet")).toBe(
      `${published}/pub?gid=7&single=true&output=csv`,
    );
    expect(shareFileAddress(`${published}/pubhtml`, "workbook")).toBe(
      `${published}/pub?output=xlsx`,
    );
    // The older form, by the document's own id, stays published: its
    // export would need the sheet shared by link as well.
    const older = `https://docs.google.com/spreadsheets/d/${SHEET}`;
    expect(shareFileAddress(`${older}/pubhtml?gid=7`, "sheet")).toBe(
      `${older}/pub?gid=7&single=true&output=csv`,
    );
    expect(shareFileAddress(`${older}/pubhtml`, "workbook")).toBe(
      `${older}/pub?output=xlsx`,
    );
  });

  it("keeps an address that already names a sheet's file", () => {
    for (const address of [
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=tsv&gid=3`,
      `https://docs.google.com/spreadsheets/d/e/2PACX-${SHEET}/pub?output=csv`,
      `https://docs.google.com/spreadsheets/d/${SHEET}/pub?output=csv&gid=2`,
      `https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv&sheet=Orders`,
      `https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:csv;outFileName:o&tq=select%20A`,
    ]) {
      expect(shareFileAddress(address, "sheet")).toBe(address);
      expect(shareFileAddress(address, "workbook")).toBe(address);
    }
    // A query that answers anything but CSV is the sheet's page.
    expect(
      shareFileAddress(
        `https://docs.google.com/spreadsheets/d/${SHEET}/gviz/tq?tqx=out:html&gid=4`,
        "sheet",
      ),
    ).toBe(
      `https://docs.google.com/spreadsheets/d/${SHEET}/export?format=csv&gid=4`,
    );
  });

  it("reads a Google Drive file's page as its download", () => {
    const file = `https://drive.google.com/uc?export=download&id=${SHEET}`;
    expect(
      shareFileAddress(
        `https://drive.google.com/file/d/${SHEET}/view?usp=sharing`,
        "sheet",
      ),
    ).toBe(file);
    expect(
      shareFileAddress(`https://drive.google.com/open?id=${SHEET}`, "sheet"),
    ).toBe(file);
    expect(
      shareFileAddress(
        `https://drive.google.com/file/u/0/d/${SHEET}/view?resourcekey=0-k`,
        "workbook",
      ),
    ).toBe(`${file}&resourcekey=0-k`);
  });

  it("asks Dropbox and SharePoint for the file, not its page", () => {
    expect(
      shareFileAddress(
        "https://www.dropbox.com/scl/fi/abc123/Sales.xlsx?rlkey=xyz&dl=0",
        "workbook",
      ),
    ).toBe("https://www.dropbox.com/scl/fi/abc123/Sales.xlsx?rlkey=xyz&dl=1");
    expect(
      shareFileAddress("https://dropbox.com/s/abc123/clients.csv", "sheet"),
    ).toBe("https://dropbox.com/s/abc123/clients.csv?dl=1");
    expect(
      shareFileAddress(
        "https://example.sharepoint.com/:x:/g/personal/someone/EaBc?e=Zx1",
        "workbook",
      ),
    ).toBe(
      "https://example.sharepoint.com/:x:/g/personal/someone/EaBc?e=Zx1&download=1",
    );
  });

  it("reads a repository's page of a file as its raw content", () => {
    expect(
      shareFileAddress(
        "https://github.com/owner/repo/blob/main/2026/clients%20list.csv?plain=1#L4",
        "sheet",
      ),
    ).toBe("https://github.com/owner/repo/raw/main/2026/clients%20list.csv");
    expect(
      shareFileAddress(
        "https://gitlab.com/group/team/repo/-/blob/main/clients.csv?ref_type=heads#L2",
        "sheet",
      ),
    ).toBe(
      "https://gitlab.com/group/team/repo/-/raw/main/clients.csv?ref_type=heads",
    );
  });

  it("leaves every other address as it is", () => {
    for (const address of [
      "https://files.example.org/spreadsheets/d/abc/edit",
      "https://www.dropbox.com/scl/fi/abc/Sales.xlsx?dl=1",
      "https://www.dropbox.com/home/Sales.xlsx",
      "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp",
      "https://drive.google.com/file/d/short/view",
      `https://docs.google.com/document/d/${SHEET}/edit`,
      "https://docs.google.com/spreadsheets/d/short/edit",
      "https://github.com/owner/repo",
      "https://github.com/owner/repo/tree/main/2026",
      "https://github.com/owner/repo/blob/main/",
      "https://gitlab.com/-/blob/main/clients.csv",
      "https://example.sharepoint.com/sites/team/Shared%20Documents/a.xlsx",
      `http://docs.google.com/spreadsheets/d/${SHEET}/edit`,
      `https://docs.google.com:8443/spreadsheets/d/${SHEET}/edit`,
      `https://someone@docs.google.com/spreadsheets/d/${SHEET}/edit`,
      "not an address",
    ]) {
      expect([address, shareFileAddress(address, "sheet")]).toEqual([
        address,
        address,
      ]);
    }
  });
});
