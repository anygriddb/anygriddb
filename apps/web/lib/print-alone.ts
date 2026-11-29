/**
 * Prints one part of the page alone, a row's record or a view: the page
 * marks itself while the print dialog is open, and the print style shows
 * only what is rendered under <body> as `[data-print-root]`, unfolded, in
 * the page flow, so it runs over as many sheets as it takes. The grid is
 * not printed as it stands: it draws only the rows on screen.
 */
export function printAlone(
  win: Pick<Window, "print" | "addEventListener"> & {
    document: Pick<Document, "body">;
  },
  part: "record" | "view",
): void {
  const body = win.document.body;
  body.dataset.printing = part;
  win.addEventListener(
    "afterprint",
    () => {
      delete body.dataset.printing;
    },
    { once: true },
  );
  win.print();
}
