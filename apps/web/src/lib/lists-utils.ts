export interface SheetPreview {
  header: boolean;
  headers: string[] | null;
  rows: string[][];
  urlCol: number;
  linkCols: number[];
}

export const DEFAULT_BATCH_SIZES = { pilot: 10, small: 50, medium: 200, large: 500 };

export const DEFAULT_CLEANING_RULES: Record<string, boolean> = {
  excludeSelf: true,
  excludeVariants: true,
  excludeCopy: true,
  excludeOffline: true,
  excludeGotdealss: true,
  excludeTest: true,
  excludeCopyNumber: true,
  excludeSuspectedDuplicate: true,
  excludeNotFound: true,
};

export const CLEANING_RULE_LABELS: Array<{ key: string; label: string }> = [
  { key: "excludeSelf", label: "Exclude link equal to the product itself" },
  { key: "excludeVariants", label: "Exclude variants of the same product slug" },
  { key: "excludeCopy", label: "Exclude slugs ending in copy" },
  { key: "excludeOffline", label: "Exclude slugs ending in offline" },
  { key: "excludeGotdealss", label: "Exclude slugs ending in gotdealss" },
  { key: "excludeTest", label: "Exclude slugs ending in test" },
  { key: "excludeCopyNumber", label: "Exclude trailing -copy-<n>" },
  { key: "excludeSuspectedDuplicate", label: "Exclude SUSPECTED_DUPLICATE (-<digit>)" },
  { key: "excludeNotFound", label: "Exclude links not in published catalog" },
];

function isUrl(v: string): boolean {
  try {
    const u = new URL(v.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Parse CSV text into rows (handles quoted cells and newlines). */
export function parseCsvText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(cur);
      cur = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else {
      cur += ch;
    }
  }
  if (cur !== "" || row.length > 0) {
    row.push(cur);
    if (row.length > 1 || row[0] !== "") rows.push(row);
  }
  return rows;
}

export function buildPreview(text: string, host: string): SheetPreview {
  const all = parseCsvText(text);
  const header = all.length > 0 && !isUrl(all[0][0] ?? "");
  const headers = header ? all[0] : null;
  const dataRows = header ? all.slice(1) : all;
  const colCount = Math.max(...all.map((r) => r.length), 0);
  let urlCol = 0;
  for (let c = 0; c < colCount; c++) {
    const vals = dataRows.map((r) => (r[c] ?? "").trim()).filter(Boolean);
    if (vals.length === 0) continue;
    const onHost = vals.filter((v) => {
      try {
        const u = new URL(v);
        return (u.host ?? "").toLowerCase() === host.toLowerCase();
      } catch {
        return false;
      }
    }).length;
    if (onHost / vals.length >= 0.5) {
      urlCol = c;
      break;
    }
  }
  const linkCols: number[] = [];
  for (let c = urlCol + 1; c < colCount; c++) {
    const hasUrl = dataRows.some((r) => /^https?:\/\//i.test((r[c] ?? "").trim()) || /https?:\/\//i.test(r[c] ?? ""));
    if (hasUrl) linkCols.push(c);
  }
  return {
    header,
    headers,
    rows: dataRows,
    urlCol,
    linkCols,
  };
}
