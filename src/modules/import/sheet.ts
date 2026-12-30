// Spreadsheet (CSV) import shared by the catalog/price and opening-stock imports (GAP-07, HYG-AUDIT-63; PR-85 model of T-128:
// dry run with per-row errors, then one keyed apply). No server imports: the client view builds templates from it too.
// - A file is CSV saved from a spreadsheet: comma, semicolon (Indonesian Excel) or tab (pasted cells), detected from the header.
// - Row numbers are the spreadsheet's (header = 1, first data row = 2), so the person finds the row in their own file.
// - Errors carry codes and row numbers only (never cell values), like the T-128 dry run.

export const MAX_SHEET_CHARS = 2_000_000;
// The T-128 batch cap (parser.ts MAX_BATCH_ROWS), repeated so this file stays free of node:crypto for the client bundle.
export const MAX_SHEET_ROWS = 2_000;

export type SheetIssue = { rowNo: number; code: string; column?: number };
export type SheetRow = { rowNo: number; cells: Record<string, string> };

/** A column with this normalised heading is left out on purpose (never reported as unknown_column). */
export const IGNORED = /^abaikan(_\d+)?$/;

const delimiterOf = (header: string) => {
  const count = (d: string) => header.split(d).length - 1;
  return ["\t", ";", ","].reduce((best, d) => (count(d) > count(best) ? d : best), ",");
};

const normaliseHeading = (h: string) => h.trim().toLowerCase().replace(/\s+/g, "_");

// Locate the end of the first RFC 4180 record (respecting quotes and line breaks inside quotes) and collect its unquoted
// characters so delimiter detection is not thrown off by a comma or line break inside a quoted heading.
function firstRecordSpan(clean: string): { unquoted: string; end: number } {
  let quoted = false;
  let unquoted = "";
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"' && (i === 0 || clean[i - 1] === "," || clean[i - 1] === ";" || clean[i - 1] === "\t")) {
      quoted = true;
    } else if (ch === "\r" || ch === "\n") {
      return { unquoted, end: i };
    } else {
      unquoted += ch;
    }
  }
  return { unquoted, end: clean.length };
}

// RFC 4180 fields (quotes, doubled quotes, delimiters and line breaks inside quotes).
function records(text: string, delim: string): string[][] | SheetIssue {
  const out: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); out.push(row); row = []; field = "";
    } else field += ch;
  }
  if (quoted) return { rowNo: out.length + 1, code: "unclosed_quote" };
  if (field !== "" || row.length > 0) { row.push(field); out.push(row); }
  return out;
}

function splitSheet(text: string): { delim: string; all: string[][]; rawHeader: string[]; header: string[] } | SheetIssue {
  if (text.length > MAX_SHEET_CHARS) return { rowNo: 0, code: "file_too_large" };
  // Excel's "CSV (Comma delimited)" is Windows-1252: read as UTF-8 its non-ASCII letters become U+FFFD (review m7).
  if (text.includes("\uFFFD")) return { rowNo: 0, code: "bad_encoding" };
  const clean = text.replace(/^\uFEFF/, "");
  const delim = delimiterOf(firstRecordSpan(clean).unquoted);
  const all = records(clean, delim);
  if (!Array.isArray(all)) return all;
  const rawHeader = all[0] ?? [];
  return { delim, all, rawHeader, header: rawHeader.map(normaliseHeading) };
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function hasWholeParts(outer: string[], inner: string[]): boolean {
  if (inner.length === 0 || inner.length > outer.length) return false;
  for (let i = 0; i <= outer.length - inner.length; i++) {
    if (inner.every((part, j) => outer[i + j] === part)) return true;
  }
  return false;
}

function fitsKnown(heading: string, known: string): boolean {
  if (!heading) return false;
  const maxDist = known.length >= 6 ? 2 : known.length >= 4 ? 1 : -1;
  if (maxDist >= 0 && editDistance(heading, known) <= maxDist) return true;
  const hp = heading.split("_").filter(Boolean);
  const kp = known.split("_").filter(Boolean);
  return hasWholeParts(hp, kp) || hasWholeParts(kp, hp);
}

function findStrange(all: string[][], rawHeader: string[], header: string[], known: readonly string[]): { at: number; heading: string; near: string | null }[] {
  if (!header.some(Boolean)) return []; // an empty first line is no header: missing_column says so
  const knownSet = new Set(known);
  const usedInFile = new Set(header.filter((h) => knownSet.has(h)));
  const available = known.filter((k) => !usedInFile.has(k));
  const proposed = new Set<string>();
  const out: { at: number; heading: string; near: string | null }[] = [];
  for (let at = 0; at < header.length; at++) {
    const norm = header[at];
    if (knownSet.has(norm) || IGNORED.test(norm)) continue;
    if (norm === "") {
      let filled = false;
      for (let r = 1; r < all.length; r++) {
        if ((all[r][at] ?? "").trim() !== "") { filled = true; break; }
      }
      if (!filled) continue;
    }
    let near: string | null = null;
    if (norm) {
      const fits = available.filter((k) => fitsKnown(norm, k));
      if (fits.length === 1 && !proposed.has(fits[0])) {
        near = fits[0];
        proposed.add(fits[0]);
      }
    }
    out.push({ at, heading: (rawHeader[at] ?? "").trim(), near });
  }
  return out;
}

/** Known columns already present in the file's header. */
export function usedHeadings(text: string, known: readonly string[]): Set<string> {
  const s = splitSheet(text);
  if (!("header" in s)) return new Set();
  const knownSet = new Set(known);
  return new Set(s.header.filter((h) => knownSet.has(h)));
}

/** Headings in file order that are neither in `known` nor IGNORED (an unnamed column counts only when a cell below it is filled). */
export function strangeHeadings(text: string, known: readonly string[]): { at: number; heading: string; near: string | null }[] {
  const s = splitSheet(text);
  if (!("header" in s)) return [];
  return findStrange(s.all, s.rawHeader, s.header, known);
}

/** Replace the headings at the given 0-based indexes; everything after the first record (including line endings and BOM) stays byte for byte. */
export function nameHeadings(text: string, names: Readonly<Record<number, string>>): string {
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = bom ? text.slice(1) : text;
  const { unquoted, end } = firstRecordSpan(body);
  const delim = delimiterOf(unquoted);
  const parsed = records(body.slice(0, end), delim);
  if (!Array.isArray(parsed) || parsed.length === 0) return text;
  const row = parsed[0];
  let changed = false;
  const next = row.map((cell, i) => {
    const replacement = names[i];
    if (!replacement) return cell;
    changed = true;
    return replacement;
  });
  if (!changed) return text;
  const quote = (s: string) =>
    s.includes(delim) || s.includes('"') || s.includes("\n") || s.includes("\r")
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  return `${bom}${next.map(quote).join(delim)}${body.slice(end)}`;
}

// The header names the columns (any order, case-insensitive). With `known`, any unknown column (not IGNORED) is refused
// with unknown_column before the missing_column check; without `known`, unknown columns are ignored as before.
export function parseSheet(text: string, required: readonly string[], known?: readonly string[]):
  { ok: true; rows: SheetRow[] } | { ok: false; issues: SheetIssue[] } {
  const s = splitSheet(text);
  if (!("header" in s)) return { ok: false, issues: [s] };
  const { all, rawHeader, header } = s;
  const named = header.filter((h) => h && !(known && IGNORED.test(h))); // two columns may both be left out as "abaikan"
  if (new Set(named).size !== named.length) return { ok: false, issues: [{ rowNo: 1, code: "duplicate_column" }] };
  if (known) {
    const strange = findStrange(all, rawHeader, header, known);
    if (strange.length > 0) {
      return { ok: false, issues: strange.map((h) => ({ rowNo: 1, code: "unknown_column", column: h.at + 1 })) };
    }
  }
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length > 0) return { ok: false, issues: [{ rowNo: 1, code: "missing_column" }] };
  const rows: SheetRow[] = [];
  for (let i = 1; i < all.length; i++) {
    const cells = all[i];
    if (cells.every((c) => c.trim() === "")) continue; // blank spreadsheet rows
    if (cells.slice(header.length).some((c) => c.trim() !== "")) return { ok: false, issues: [{ rowNo: i + 1, code: "extra_column" }] };
    rows.push({ rowNo: i + 1, cells: Object.fromEntries(header.map((h, j) => [h, (cells[j] ?? "").trim()])) });
  }
  if (rows.length === 0) return { ok: false, issues: [{ rowNo: 0, code: "file_empty" }] };
  if (rows.length > MAX_SHEET_ROWS) return { ok: false, issues: [{ rowNo: 0, code: "too_many_rows" }] };
  return { ok: true, rows };
}

// One Indonesian number rule for every quantity and amount typed or imported (review M1, round 3): "." only groups thousands
// ("1.000" = 1000, "12.500" = 12500), "," is the decimal separator ("1,5" = 1.5, "1.000,25" = 1000.25), spaces around the value
// are ignored. Refused, never guessed: a dot that is not a thousands group ("1.00", "2.5"), an English thousands group
// ("1,000"), more decimals than `decimals`, a sign or an empty cell. Returns the value as a plain decimal
// string ("1000.25") for the database writers, or null.
export function parseQtyId(raw: string, decimals = 4, max = 1_000_000_000): string | null {
  const m = /^(\d{1,13}|[1-9]\d{0,2}(?:\.\d{3}){1,4})(?:,(\d{1,6}))?$/.exec(raw.trim());
  if (!m || (m[2] ?? "").length > decimals) return null;
  // ",000" (e.g. "1,000", "25,000") is an English thousands group, never a meaningful Indonesian fraction: refused (review M1).
  if (m[2] === "000") return null;
  const whole = String(Number(m[1].replace(/\./g, "")));
  const frac = (m[2] ?? "").replace(/0+$/, "");
  const out = frac ? `${whole}.${frac}` : whole;
  return Number(out) <= max ? out : null;
}

// Round 4 (one quantity rule across the app): a form field read by parseQtyId for the server-side checks: "" stays "" (an
// optional field left empty), a valid value becomes its plain decimal string ("1000.25"), anything else becomes "x", which every
// caller's own pattern (/^\d+(\.\d+)?$/) refuses.
export const qtyField = (raw: string, decimals = 4, max = 1_000_000_000) => (raw.trim() === "" ? "" : parseQtyId(raw, decimals, max) ?? "x");

/** A typed quantity above 0 and not above `max`: what a form checks before it asks "Ya?". */
export const qtyFits = (typed: string, max: number) => { const n = Number(parseQtyId(typed) ?? 0); return n > 0 && n <= max; };

// The hint every quantity refusal shows.
export const QTY_HINT = "Tulis angka: titik pemisah ribuan, koma desimal (mis. 1.000 atau 2,5).";

/** Units that are counted one by one, where half of one is a typing slip. A tube, pot or box is not among them: treatments use a part of it. */
export const inPieces = (unit: string) => /^(pcs|pc|buah|biji|lembar|pasang|set|helai)$/i.test(unit.trim());
/** The refusal of "2,5 pcs" in a count; undefined when it is right. Stock that itself lies in parts (`has`) may be counted in parts. */
export const partOfPiece = (l: { name: string; unit: string; has: number }, counted: string) =>
  inPieces(l.unit) && !Number.isInteger(Number(counted)) && Number.isInteger(l.has) ? `${l.name}: ${l.unit} dihitung utuh, tanpa koma.` : undefined;

// A stored quantity (number, or a numeric string such as PostgreSQL's "5.000") written back in the same rule, so it shows the
// way people type it and re-saving it is never refused: no trailing zeros, "." thousands groups, "," decimal (5 → "5",
// "5.000" → "5", 1000.25 → "1.000,25"). Empty for null/undefined/"" or a value that is not a finite number.
export function formatQtyId(n: number | string | null | undefined, decimals = 6): string {
  if (n === null || n === undefined || n === "") return "";
  const v = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(v) || v < 0) return "";
  const fixed = v.toFixed(decimals);
  const [whole, frac = ""] = (fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return frac ? `${grouped},${frac}` : grouped;
}

// A whole number by the same rule (no decimals): counts and integer rupiah.
export function parseWholeId(raw: string, max: number): number | null {
  const q = parseQtyId(raw, 0, max);
  return q === null ? null : Number(q);
}

// Whole rupiah: the number rule above, with an optional "Rp" prefix.
export const parseRupiah = (raw: string, max = 1_000_000_000_000) => parseWholeId(raw.replace(/^\s*Rp\s*/i, ""), max);

export const isIsoDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s;
};

// A CSV line for a template (values here never contain the delimiter or quotes).
export const csvOf = (rows: string[][]) => `${rows.map((r) => r.join(",")).join("\r\n")}\r\n`;

export const CATALOG_COLUMNS = ["jenis", "kode", "nama", "kategori_pajak", "dasar_pajak", "harga_normal", "kode_cabang", "harga_cabang"] as const;
export const CATALOG_REQUIRED = ["jenis", "kode", "nama", "harga_normal"] as const;
export const CATALOG_TEMPLATE = csvOf([
  [...CATALOG_COLUMNS],
  ["layanan", "FCL-01", "Facial Brightening", "jasa medis", "Jasa pelayanan kesehatan medis", "350000", "", ""],
  ["layanan", "FCL-01", "Facial Brightening", "jasa medis", "Jasa pelayanan kesehatan medis", "350000", "CAB01", "325000"],
  ["produk", "SRM-01", "Serum Vitamin C 20 ml", "barang kena pajak", "Penyerahan barang kena pajak", "185000", "", ""],
  ["bahan", "BHP-GEL", "Gel Ultrasound", "barang kena pajak", "Bahan habis pakai", "0", "", ""],
]);

export const STOCK_COLUMNS = ["kode_item", "no_batch", "kedaluwarsa", "jumlah", "harga_pokok_satuan", "satuan"] as const;
export const STOCK_REQUIRED = ["kode_item", "no_batch", "kedaluwarsa", "jumlah", "harga_pokok_satuan"] as const;
export const STOCK_TEMPLATE = csvOf([
  [...STOCK_COLUMNS],
  ["SRM-01", "B2026-001", "2027-12-31", "24", "92.000", "pcs"],
  ["BHP-GEL", "G-7781", "2027-06-30", "5.000", "40", "ml"],
]);
