// Spreadsheet (CSV) import shared by the catalog/price and opening-stock imports (GAP-07, HYG-AUDIT-63; PR-85 model of T-128:
// dry run with per-row errors, then one keyed apply). No server imports: the client view builds templates from it too.
// - A file is CSV saved from a spreadsheet: comma, semicolon (Indonesian Excel) or tab (pasted cells), detected from the header.
// - Row numbers are the spreadsheet's (header = 1, first data row = 2), so the person finds the row in their own file.
// - Errors carry codes and row numbers only (never cell values), like the T-128 dry run.

export const MAX_SHEET_CHARS = 2_000_000;
// The T-128 batch cap (parser.ts MAX_BATCH_ROWS), repeated so this file stays free of node:crypto for the client bundle.
export const MAX_SHEET_ROWS = 2_000;

export type SheetIssue = { rowNo: number; code: string };
export type SheetRow = { rowNo: number; cells: Record<string, string> };

const delimiterOf = (header: string) => {
  const count = (d: string) => header.split(d).length - 1;
  return ["\t", ";", ","].reduce((best, d) => (count(d) > count(best) ? d : best), ",");
};

// RFC 4180 fields (quotes, doubled quotes, delimiters and line breaks inside quotes).
function records(text: string, delim: string): string[][] {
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
  if (field !== "" || row.length > 0) { row.push(field); out.push(row); }
  return out;
}

// The header names the columns (any order, case-insensitive); unknown columns are ignored, a missing required one is an issue.
export function parseSheet(text: string, required: readonly string[]):
  { ok: true; rows: SheetRow[] } | { ok: false; issues: SheetIssue[] } {
  if (text.length > MAX_SHEET_CHARS) return { ok: false, issues: [{ rowNo: 0, code: "file_too_large" }] };
  // Excel's "CSV (Comma delimited)" is Windows-1252: read as UTF-8 its non-ASCII letters become U+FFFD (review m7).
  if (text.includes("\uFFFD")) return { ok: false, issues: [{ rowNo: 0, code: "bad_encoding" }] };
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const all = records(clean, delimiterOf(firstLine));
  const header = (all[0] ?? []).map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const missing = required.filter((c) => !header.includes(c));
  if (missing.length > 0) return { ok: false, issues: [{ rowNo: 1, code: "missing_column" }] };
  const rows: SheetRow[] = [];
  all.slice(1).forEach((cells, i) => {
    if (cells.every((c) => c.trim() === "")) return; // blank spreadsheet rows
    rows.push({ rowNo: i + 2, cells: Object.fromEntries(header.map((h, j) => [h, (cells[j] ?? "").trim()])) });
  });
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
