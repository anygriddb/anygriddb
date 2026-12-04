# 0183 — An archive is counted as it inflates, and files are read a few at a time

- Status: Accepted
- Date: 2026-12-02
- Amends: [0025](0025-isolated-xlsx-parsing.md) (isolated XLSX parsing)

## Context

ADR 0025 caps what a workbook's archive may inflate to, one part and all
of them, by reading its directory before anything is inflated. The
directory is written by whoever made the file: a part may declare a byte
and inflate to gigabytes. The reader never counted what it inflated, so
only the worker's heap and time stopped such a file, after it had used
both.

Every file was also read in a worker of its own, with a heap of its own,
and nothing bounded how many: a burst of uploads, or of imports, started
as many workers as there were files.

## Decision

1. **What each part of an archive inflates to is counted as it
   inflates**, against the same ceilings (`import.zip_entry_bytes`,
   `import.zip_total_bytes`): past either, the read stops and the file is
   refused as invalid. The directory is still read first, so a file that
   says it is too large is refused before a worker starts. The archive
   reader does not offer the count: AnyGridDB patches it, as it already
   patches the workbook reader.
2. **A process reads at most `import.reads_at_once` files at once** (two).
   A first pass, which a person waits for, takes a free place or is
   refused at once with `imports_busy` (503, `Retry-After`), as an upload
   past its slots is. An import's reading waits its turn, in the order
   asked, and imports that wait hold one place less than there are, so
   that a person's first pass is not refused for as long as imports read.

## Consequences

- A file whose headers understate what it holds costs what the ceilings
  allow, not a worker's whole heap.
- Parsing holds at most two workers' heaps (`import.parse_heap_mb` each).
  Imports of one process read one after another; on an idle instance two
  people may preview a file at once.

## Rejected

- **Trusting the directory and lowering the heap.** It stops the file
  later, after the memory is used, and refuses honest large workbooks.
- **Queueing first passes.** A person would wait behind imports with
  nothing shown; a quick refusal says to try again.
