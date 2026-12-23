/**
 * Single shared CSV parsing + column planning layer for every import path:
 * `import:csv` CLI, `/api/sites/:id/import/csv`, `/api/sites/:id/import/generic`
 * and link-column imports. Uses csv-parse (RFC 4180) instead of hand-rolled
 * line splitting, and tracks the starting file line of each record so result
 * row numbers remain accurate even with multi-line quoted cells.
 */
import { parse } from "csv-parse/sync";

export interface CsvRow {
  fields: string[];
  /** 1-based line number where this CSV record begins in the input file. */
  line: number;
}

export function stripBom(str: string): string {
  return str.charCodeAt(0) === 0xfeff ? str.slice(1) : str;
}

/**
 * Parse CSV text into records with their 1-based starting line numbers.
 * Normalizes LF/CRLF/CR line endings before parsing so blank lines and line
 * numbering match the source file's lines; handles BOM, quoted commas, escaped
 * quotes and multi-line quoted cells. Completely blank lines are skipped.
 */
export function parseCsv(content: string): CsvRow[] {
  const normalized = stripBom(content).replace(/\r\n?/g, "\n");
  if (normalized.length === 0) return [];

  const parsed = parse(normalized, {
    bom: true,
    skip_empty_lines: true,
    relax_column_count: true,
    info: true,
  }) as unknown as Array<{ record: string[]; info: { lines: number } }>;

  return parsed
    .map(({ record, info }) => {
      const embeddedBreaks = record.reduce(
        (sum, field) => sum + (field.match(/\n/g)?.length ?? 0),
        0
      );
      return { fields: record, line: Math.max(1, info.lines - embeddedBreaks) };
    })
    .filter((row) => !(row.fields.length === 1 && row.fields[0].trim() === ""));
}

/** Fields-only view of the shared parser (kept for callers that need string[][]). */
export function parseCsvContent(content: string): string[][] {
  return parseCsv(content).map((row) => row.fields);
}

export const CSV_IDENTIFIER_HEADERS = new Set([
  "url",
  "slug",
  "id",
  "product_id",
  "product_url",
  "permalink",
]);

export function detectIdentifierColumn(headers: string[]): number | null {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  for (let i = 0; i < normalized.length; i++) {
    if (CSV_IDENTIFIER_HEADERS.has(normalized[i])) return i;
  }
  return null;
}

export function looksLikeHeader(firstLine: string[]): boolean {
  if (firstLine.length === 0) return true;
  const joined = firstLine.join(" ").toLowerCase();
  const identifierWords = ["url", "slug", "id", "product", "permalink"];
  return identifierWords.some((w) => joined.includes(w));
}

export function parseColArg(arg: string, headers: string[] | null): number | null {
  if (/^\d+$/.test(arg)) return Number(arg) - 1; // 1-based index
  if (headers) {
    const normalized = headers.map((h) => h.trim().toLowerCase());
    const idx = normalized.findIndex((h) => h === arg.toLowerCase());
    if (idx !== -1) return idx;
  }
  return null;
}

export function colToIndex(col: string): number | null {
  let n = 0;
  for (const ch of col.toUpperCase()) {
    if (ch < "A" || ch > "Z") return null;
    n = n * 26 + (ch.charCodeAt(0) - 64);
  }
  return n - 1;
}

export interface CsvColumnOptions {
  urlCol?: string;
  linksCols: string[];
  header: boolean;
  headerExplicit: boolean;
}

export interface PlannedCsv {
  headers: string[] | null;
  headerLine: number | null;
  /** Data rows only — the header row is never included. */
  rows: CsvRow[];
  identifierCol: number;
  linksCols: number[][];
}

/**
 * Plan how to interpret parsed CSV rows into identifier + link columns.
 * Returns an error string (and null plan) when the input is ambiguous, e.g. no header
 * with multiple columns and no explicit --url-col/--links-col.
 */
export function planCsvRows(
  allRows: CsvRow[],
  opts: CsvColumnOptions
): { plan: PlannedCsv | null; error: string | null } {
  if (allRows.length === 0) return { plan: null, error: "Empty file" };

  const hasMultipleColumns = allRows.some((r) => r.fields.length > 1);

  let headers: string[] | null;
  let headerLine: number | null;
  let rows: CsvRow[];

  if (opts.headerExplicit || opts.urlCol || opts.linksCols.length > 0) {
    if (opts.header) {
      headers = allRows[0].fields;
      headerLine = allRows[0].line;
      rows = allRows.slice(1);
    } else {
      headers = null;
      headerLine = null;
      rows = allRows;
    }
  } else if (looksLikeHeader(allRows[0].fields)) {
    headers = allRows[0].fields;
    headerLine = allRows[0].line;
    rows = allRows.slice(1);
  } else if (hasMultipleColumns) {
    return {
      plan: null,
      error:
        "No header detected and multiple columns present. With --no-header and several columns, you must pass --url-col and --links-col explicitly.",
    };
  } else {
    headers = null;
    headerLine = null;
    rows = allRows;
  }

  let identifierCol: number;
  if (opts.urlCol) {
    identifierCol = parseColArg(opts.urlCol, headers) ?? -1;
    if (identifierCol === -1) return { plan: null, error: `--url-col "${opts.urlCol}" not found` };
  } else if (headers) {
    const detected = detectIdentifierColumn(headers);
    if (detected === null) {
      return { plan: null, error: "No identifiable column found. Use --url-col <name|index>." };
    }
    identifierCol = detected;
  } else {
    identifierCol = 0;
  }

  const linksCols: number[][] = [];
  for (const lc of opts.linksCols) {
    const m = lc.match(/^([A-Z]+):([A-Z]+)$/);
    if (m) {
      const start = colToIndex(m[1]);
      const end = colToIndex(m[2]);
      if (start === null || end === null) return { plan: null, error: `Invalid --links-col range "${lc}"` };
      const range: number[] = [];
      for (let i = start; i <= end; i++) range.push(i);
      linksCols.push(range);
    } else {
      const idx = parseColArg(lc, headers);
      if (idx === null || idx === -1) return { plan: null, error: `--links-col "${lc}" not found` };
      linksCols.push([idx]);
    }
  }

  return { plan: { headers, headerLine, rows, identifierCol, linksCols }, error: null };
}

/** Parse and plan CSV text in one call; returns data rows with true file line numbers. */
export function parseCsvAndPlan(
  content: string,
  opts: CsvColumnOptions
): { plan: PlannedCsv | null; error: string | null } {
  return planCsvRows(parseCsv(content), opts);
}

/** Compatibility wrapper for callers/tests that supply pre-split lines. */
export function planCsvColumns(
  lines: string[][],
  opts: CsvColumnOptions
): { plan: PlannedCsv | null; error: string | null } {
  return planCsvRows(
    lines.map((fields, idx) => ({ fields, line: idx + 1 })),
    opts
  );
}

export interface MappedCsvImportRow {
  identifier: string;
  linksRaw?: string;
  extraColumns?: Record<string, string>;
  row: number;
}

/**
 * Convert a planned CSV into rows for ImportService.importFromRowsMapped.
 * Row numbers come from the CSV record's starting line in the file.
 */
export function mapPlannedCsvRows(
  plan: PlannedCsv,
  options: {
    extraColumnPrefix?: string;
    allLinkRangeColumns?: boolean;
  } = {}
): MappedCsvImportRow[] {
  const { extraColumnPrefix = "col", allLinkRangeColumns = true } = options;
  const linkColumnIndices = plan.linksCols.map((cols) =>
    allLinkRangeColumns ? cols : [cols[0]].filter((i) => i !== undefined)
  );
  const usedLinkIndices = new Set(linkColumnIndices.flat());

  const result: MappedCsvImportRow[] = [];
  for (const { fields, line } of plan.rows) {
    const identifier = (fields[plan.identifierCol] ?? "").trim();
    if (!identifier) continue;

    const linksRaw = linkColumnIndices
      .flatMap((indices) => indices.map((i) => fields[i] ?? ""))
      .filter((v) => v.trim().length > 0)
      .join("\n");

    const extraColumns: Record<string, string> = {};
    fields.forEach((val, ci) => {
      if (ci === plan.identifierCol || usedLinkIndices.has(ci)) return;
      if (val.trim().length === 0) return;
      extraColumns[plan.headers?.[ci] ?? `${extraColumnPrefix}${ci + 1}`] = val;
    });

    result.push({
      identifier,
      linksRaw: linksRaw || undefined,
      extraColumns: Object.keys(extraColumns).length > 0 ? extraColumns : undefined,
      row: line,
    });
  }
  return result;
}
