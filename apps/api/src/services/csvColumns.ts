import { detectIdentifierColumn, looksLikeHeader, parseColArg, colToIndex } from "../ai/links";

export interface CsvColumnOptions {
  urlCol?: string;
  linksCols: string[];
  header: boolean;
  headerExplicit: boolean;
}

export interface PlannedCsv {
  headers: string[] | null;
  dataLines: string[][];
  identifierCol: number;
  linksCols: number[][];
}

/**
 * Plan how to interpret a CSV into identifier + link columns.
 * Returns an error string (and null plan) when the input is ambiguous, e.g. no header
 * with multiple columns and no explicit --url-col/--links-col.
 */
export function planCsvColumns(
  lines: string[][],
  opts: CsvColumnOptions
): { plan: PlannedCsv | null; error: string | null } {
  if (lines.length === 0) return { plan: null, error: "Empty file" };

  const hasMultipleColumns = lines.some((l) => l.length > 1);

  let headers: string[] | null = null;
  let dataLines: string[][];

  if (opts.headerExplicit) {
    if (opts.header) {
      headers = lines[0];
      dataLines = lines.slice(1);
    } else {
      headers = null;
      dataLines = lines;
    }
  } else if (opts.urlCol || opts.linksCols.length > 0) {
    if (opts.header) {
      headers = lines[0];
      dataLines = lines.slice(1);
    } else {
      headers = null;
      dataLines = lines;
    }
  } else if (looksLikeHeader(lines[0])) {
    headers = lines[0];
    dataLines = lines.slice(1);
  } else if (hasMultipleColumns) {
    return {
      plan: null,
      error:
        "No header detected and multiple columns present. With --no-header and several columns, you must pass --url-col and --links-col explicitly.",
    };
  } else {
    headers = null;
    dataLines = lines;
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

  return { plan: { headers, dataLines, identifierCol, linksCols }, error: null };
}
