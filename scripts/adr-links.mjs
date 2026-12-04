/**
 * The links between decision records (`docs/adr/`). A record that amends
 * or supersedes another says so (`Amends:`, `Supersedes:`, or its status),
 * and the one it changes names it in its own status, in its file and in
 * the index: whoever opens either knows what is no longer so.
 */

const NUMBER = /\b0\d{3}\b/g;

const numbers = (text) => new Set(text.match(NUMBER) ?? []);

/** Each link `[text](target)` in place of its text, in one walk. */
function linkTexts(text) {
  let out = "";
  let from = 0;
  for (;;) {
    const open = text.indexOf("[", from);
    if (open === -1) break;
    const close = text.indexOf("]", open + 1);
    if (close === -1) break;
    if (text[close + 1] !== "(") {
      // No link starts before this bracket closes.
      out += text.slice(from, close + 1);
      from = close + 1;
      continue;
    }
    const end = text.indexOf(")", close + 2);
    if (end === -1) break;
    out += text.slice(from, open) + text.slice(open + 1, close);
    from = end + 1;
  }
  return out + text.slice(from);
}

/** The text without its remarks: each `(…)` that holds no other. */
function withoutRemarks(text) {
  let out = "";
  let from = 0;
  let open = text.indexOf("(");
  while (open !== -1) {
    let next = open + 1;
    while (next < text.length && text[next] !== "(" && text[next] !== ")") {
      next += 1;
    }
    if (next === text.length) break;
    if (text[next] === "(") {
      open = next;
      continue;
    }
    out += text.slice(from, open);
    from = next + 1;
    open = text.indexOf("(", from);
  }
  return out + text.slice(from);
}

/**
 * What a text says beside its remarks, the text of a link kept. Two walks
 * that never go back: a pattern that retried from every bracket took
 * seconds on a long line built for it.
 */
const plain = (text) => withoutRemarks(linkTexts(text));

const later = (text, number) =>
  new Set([...numbers(text)].filter((other) => other > number));

/** What a status says of the records it changes: "(amends 0043, 0053)". */
function changedIn(status) {
  const said = status.match(/\b(?:amends|supersedes)\b[^;)]*/g) ?? [];
  return [...numbers(said.join(" "))];
}

/** A header field name: "Status", "Relates to". */
function isFieldName(name) {
  const [first, ...rest] = name.split(" ");
  return (
    first !== undefined &&
    /^[A-Z][a-z]+$/.test(first) &&
    rest.every((word) => /^[a-z]+$/.test(word))
  );
}

/** Header fields of a record, by name. */
function headerFields(header) {
  const fields = new Map();
  for (const line of header.replace(/\n {2,}/g, " ").split("\n")) {
    if (!line.startsWith("- ")) continue;
    const colon = line.indexOf(":", 2);
    if (colon === -1) continue;
    const field = line.slice(2, colon);
    if (!isFieldName(field)) continue;
    let valueStart = colon + 1;
    while (line[valueStart] === " ") valueStart += 1;
    fields.set(field, line.slice(valueStart));
  }
  return fields;
}

/** A record's number, status, and the earlier ones it changes. */
function readRecord(name, text) {
  const number = name.slice(0, 4);
  const [header = ""] = text.split("\n## ");
  const fields = headerFields(header);
  const status = fields.get("Status") ?? "";
  const declared = ["Amends", "Supersedes"].map((field) =>
    plain(fields.get(field) ?? ""),
  );
  return {
    name,
    number,
    titled: header.startsWith(`# ${number} — `),
    dated: fields.has("Date"),
    status,
    changedBy: later(status, number),
    changes: new Set(
      [...numbers(declared.join(" ")), ...changedIn(status)].filter(
        (other) => other < number,
      ),
    ),
  };
}

/** The index's rows, by number: the file, the title and the status. */
function readIndex(text) {
  const rows = new Map();
  for (const line of text.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    const link = /^\[(\d{4})\]\(([^)]+)\)$/.exec(cells[1] ?? "");
    if (!link) continue;
    const [, number, file] = link;
    rows.set(number, { file, title: cells[2] ?? "", status: cells[3] ?? "" });
  }
  return rows;
}

/**
 * What is wrong with the records (`files`, name → text) and their index,
 * one line each.
 */
export function adrProblems(files, index) {
  const records = new Map(
    [...files].map(([name, text]) => {
      const record = readRecord(name, text);
      return [record.number, record];
    }),
  );
  const rows = readIndex(index);
  const problems = [];
  for (const { name, number, titled, dated, status } of records.values()) {
    if (!titled)
      problems.push(`${name}: it does not start with "# ${number} — "`);
    if (!status) problems.push(`${name}: it has no status`);
    if (!dated) problems.push(`${name}: it has no date`);
    const row = rows.get(number);
    if (!row) {
      problems.push(`README.md: ${name} has no row`);
      continue;
    }
    if (row.file !== name)
      problems.push(`README.md: ${number} links ${row.file}`);
    if (!row.status) problems.push(`README.md: ${number} has no status`);
    if (!row.title) problems.push(`README.md: ${number} has no title`);
  }
  for (const number of rows.keys()) {
    if (!records.has(number)) problems.push(`README.md: ${number} has no file`);
  }
  for (const { name, number, changes, changedBy } of records.values()) {
    for (const other of changes) {
      const changed = records.get(other);
      if (!changed) {
        problems.push(`${name}: it changes ${other}, which is not there`);
      } else if (!changed.changedBy.has(number)) {
        problems.push(
          `${changed.name}: its status does not name ${number}, which changes it`,
        );
      }
    }
    for (const other of changedBy) {
      if (!records.get(other)?.changes.has(number)) {
        problems.push(
          `${name}: its status names ${other}, which does not say that it changes ${number}`,
        );
      }
    }
    const indexed = rows.get(number)?.status ?? "";
    for (const other of changedIn(indexed)) {
      if (!changes.has(other)) {
        problems.push(
          `README.md: ${number} changes ${other} there, which ${name} does not say`,
        );
      }
    }
    const shown = later(indexed, number);
    for (const other of new Set([...changedBy, ...shown])) {
      if (!changedBy.has(other)) {
        problems.push(
          `${name}: its status does not name ${other}, as the index does`,
        );
      }
      if (!shown.has(other)) {
        problems.push(
          `README.md: the status of ${number} does not name ${other}, as ${name} does`,
        );
      }
    }
  }
  return problems;
}
