// The fields of a treatment note per kind of treatment (CF-3): what was done, the reaction of the skin, and the reason when an injection has no product.
// note_field_list in the database (0492) holds the same list, checks every value and writes the words of the record; a test keeps both equal. Nothing is
// filled in beforehand: each field is a choice of today. Pure, for the server and the browser.
import { parseQtyId } from "../import/sheet";

export type NoteField = { key: string; label: string; kind: "choice" | "text" | "number"; options?: [string, string][]; unit?: string; decimals?: number };
export type NoteDetails = Record<string, string>;
const OWN: Record<string, NoteField[]> = {
  facial: [
    { key: "extraction", label: "Ekstraksi", kind: "choice", options: [["none", "tidak"], ["part", "sebagian"], ["full", "seluruh wajah"]] },
    { key: "mask", label: "Masker", kind: "text" },
    { key: "tool", label: "Alat", kind: "text" },
  ],
  body_treatment: [
    { key: "tool", label: "Alat", kind: "text" },
  ],
  peeling_chemical: [
    { key: "peel", label: "Bahan peeling", kind: "text" },
    { key: "layers", label: "Lapis", kind: "number", unit: "lapis", decimals: 0 },
    { key: "minutes", label: "Lama", kind: "number", unit: "menit", decimals: 1 },
    { key: "neutralised", label: "Dinetralkan", kind: "choice", options: [["yes", "ya"], ["self", "tidak perlu"]] },
  ],
  laser_ablative: [
    { key: "endpoint", label: "Tanda di kulit saat selesai", kind: "choice", options: [["none", "tidak ada"], ["erythema", "kemerahan"], ["edema", "bengkak ringan"], ["darkening", "bercak menggelap"], ["frosting", "memutih"]] },
    { key: "cooling", label: "Pendinginan", kind: "choice", options: [["none", "tidak"], ["air", "udara dingin"], ["gel", "gel atau kompres"], ["tip", "ujung alat"]] },
  ],
  laser_non_ablative: [
    { key: "endpoint", label: "Tanda di kulit saat selesai", kind: "choice", options: [["none", "tidak ada"], ["erythema", "kemerahan"], ["edema", "bengkak ringan"], ["darkening", "bercak menggelap"], ["frosting", "memutih"]] },
    { key: "cooling", label: "Pendinginan", kind: "choice", options: [["none", "tidak"], ["air", "udara dingin"], ["gel", "gel atau kompres"], ["tip", "ujung alat"]] },
  ],
  microneedling: [
    { key: "serum", label: "Serum", kind: "text" },
    { key: "bleeding", label: "Bintik darah", kind: "choice", options: [["none", "tidak ada"], ["few", "sedikit"], ["even", "merata"]] },
  ],
  threads: [
    { key: "thread", label: "Jenis benang", kind: "text" },
    { key: "threads_left", label: "Sisi kiri", kind: "number", unit: "helai", decimals: 0 },
    { key: "threads_right", label: "Sisi kanan", kind: "number", unit: "helai", decimals: 0 },
  ],
  toxin: [
    { key: "dilution", label: "Pengenceran per vial", kind: "number", unit: "ml", decimals: 2 },
  ],
  filler: [
    { key: "tool", label: "Alat suntik", kind: "choice", options: [["needle", "jarum"], ["cannula", "kanula"]] },
    { key: "depth", label: "Kedalaman", kind: "choice", options: [["dermis", "dermis"], ["subcutis", "subkutan"], ["bone", "di atas tulang"]] },
  ],
  injection: [
    { key: "technique", label: "Cara suntik", kind: "choice", options: [["intradermal", "intradermal"], ["subcutaneous", "subkutan"], ["intramuscular", "intramuskular"], ["intralesional", "dalam lesi"]] },
  ],
  infusion: [
    { key: "site", label: "Tempat jarum", kind: "text" },
    { key: "volume", label: "Cairan masuk", kind: "number", unit: "ml", decimals: 0 },
  ],
};
export const REACTION: NoteField = { key: "reaction", label: "Reaksi kulit", kind: "choice", options: [["none", "tidak ada"], ["mild", "kemerahan ringan"], ["moderate", "kemerahan sedang"], ["severe", "kemerahan berat"], ["bruise", "memar"], ["blister", "lepuh"], ["pale", "pucat atau nyeri hebat"]] };
export const CARE: NoteField = { key: "care", label: "Yang dilakukan", kind: "text" };
export const NO_PRODUCT: NoteField = { key: "no_product", label: "Produk belum dicatat", kind: "choice", options: [["stock_missing", "stok produk belum ada di sistem"], ["not_used", "tidak ada produk yang dipakai"], ["other_treatment", "dicatat di tindakan lain pada kunjungan ini"]] };
export const PRODUCT_TEXT: NoteField = { key: "product_text", label: "Produk dan batch", kind: "text" };
/** Without the product a recall never finds the patient: these are not signed without a product of the stock or a listed reason. */
export const NEEDS_PRODUCT = ["toxin", "filler", "threads", "injection", "infusion"];
/** After one of these the page offers the doctor, an incident and a call the next day. */
export const HEAVY = ["severe", "blister", "pale"];
export const ownFields = (category?: string | null): NoteField[] => OWN[category ?? ""] ?? [];
export const noteFields = (category?: string | null): NoteField[] => [...ownFields(category), REACTION, CARE, ...(NEEDS_PRODUCT.includes(category ?? "") ? [NO_PRODUCT, PRODUCT_TEXT] : [])];
export const reactionText = (code?: string) => REACTION.options!.find(([k]) => k === code)?.[1];

/** What the form posts (typed values as JSON) in the shape the database takes, or the sentence that says what is wrong. An empty field is left out. */
export function noteDetails(category: string, text: string): { details: NoteDetails } | { error: string } {
  let raw: unknown;
  try { raw = JSON.parse(text || "{}"); } catch { raw = null; }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { error: "Periksa kembali isian tindakan." };
  const details: NoteDetails = {};
  for (const f of noteFields(category)) {
    const typed = String((raw as NoteDetails)[f.key] ?? "").trim();
    if (!typed) continue;
    if (f.kind === "number") {
      const v = parseQtyId(typed, f.decimals!, 99_999);
      if (v === null || Number(v) === 0) return { error: `${f.label} ditulis dengan angka di atas nol${f.decimals ? "" : ", tanpa koma"}.` };
      details[f.key] = v;
    } else if (f.kind === "choice") {
      if (!f.options!.some(([k]) => k === typed)) return { error: `Pilih ${f.label.toLowerCase()} dari daftar.` };
      details[f.key] = typed;
    } else {
      if (typed.length < 2 || typed.length > 200) return { error: `${f.label} ditulis 2 sampai 200 huruf.` };
      details[f.key] = typed;
    }
  }
  if (details.no_product === "stock_missing" && !details.product_text) return { error: "Tulis nama produk dan nomor batch dari kemasannya." };
  if (details.no_product !== "stock_missing") delete details.product_text;
  return { details };
}
