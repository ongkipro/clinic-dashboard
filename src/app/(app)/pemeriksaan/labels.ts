// Pemeriksaan labels (UX-8, 19:85–91, PR-10; T-052): shared by the pages, the actions and the client forms.
// A plain module (constants in a "use client" module reach a Server Component only as references).
import { parseQtyId } from "../../../modules/import/sheet";

// HYG-AUDIT-90: the stored version a sign form posts (a timestamptz as the database's JSON prints it), and the refusal when a newer one is stored.
export const SHOWN_VERSION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}:\d{2}$/;
export const STALE_VERSION = "Isi berubah sejak halaman ini dibuka. Muat ulang untuk melihat versi terbaru.";
export const DRAFT_STOPPED: Record<string, string> = {
  stale_version: "Belum disimpan. Pemeriksaan ini sudah berubah sejak halaman ini dibuka, misalnya disimpan dari jendela lain. Tulisan Anda masih ada di sini. Salin yang perlu, lalu tekan Muat Isi Terbaru.",
  "only the doctor who opened the examination edits it": "Belum disimpan. Pemeriksaan ini sekarang dipegang dokter lain. Tulisan Anda masih ada di sini. Salin yang perlu, lalu tekan Muat Isi Terbaru.",
  examination_signed: "Belum disimpan. Pemeriksaan ini sudah ditandatangani. Salin tulisan yang perlu, lalu tekan Muat Isi Terbaru. Perubahan dibuat lewat koreksi atau adendum.",
  examination_unfinished: "Belum disimpan. Pemeriksaan ini sudah ditutup tanpa tanda tangan. Salin tulisan yang perlu, lalu tekan Muat Isi Terbaru.",
};
export const needsNewest = (error: string | undefined): boolean =>
  !!error && (error === STALE_VERSION || Object.values(DRAFT_STOPPED).includes(error));
export const TEMPLATE_LABEL: Record<string, string> = {
  kulit_umum: "Kulit umum", jerawat: "Jerawat", pigmentasi: "Pigmentasi", penuaan: "Penuaan",
};
// The structured fields of each SOAP template with their choices (the database checks the same patterns).
const FITZ = ["I", "II", "III", "IV", "V", "VI"];
const SCALE = ["1", "2", "3", "4", "5"];
export const TEMPLATE_FIELDS: Record<string, { key: string; label: string; options?: string[]; numeric?: boolean }[]> = {
  kulit_umum: [{ key: "fitzpatrick", label: "Fitzpatrick", options: FITZ }, { key: "kelembapan", label: "Kelembapan (1–5)", options: SCALE },
    { key: "sebum", label: "Sebum (1–5)", options: SCALE }, { key: "sensitivitas", label: "Sensitivitas (1–5)", options: SCALE }],
  jerawat: [{ key: "fitzpatrick", label: "Fitzpatrick", options: FITZ }, { key: "lesi_inflamasi", label: "Lesi inflamasi", numeric: true },
    { key: "lesi_noninflamasi", label: "Lesi non-inflamasi", numeric: true }, { key: "derajat", label: "Derajat", options: ["ringan", "sedang", "berat"] }],
  pigmentasi: [{ key: "fitzpatrick", label: "Fitzpatrick", options: FITZ },
    { key: "area", label: "Area", options: ["dahi", "pipi", "hidung", "dagu", "leher", "seluruh_wajah"] }, { key: "intensitas", label: "Intensitas (1–5)", options: SCALE }],
  penuaan: [{ key: "fitzpatrick", label: "Fitzpatrick", options: FITZ }, { key: "kerutan", label: "Kerutan (1–5)", options: SCALE },
    { key: "elastisitas", label: "Elastisitas (1–5)", options: SCALE }],
};
/** The templates one examination holds (0612): the one its key names, and every other one with a figure of its own. The skin type stands in all of them and names none. */
export const templatesOf = (key: string | null | undefined, values: Record<string, unknown> | null | undefined): string[] => {
  const held = Object.keys(TEMPLATE_FIELDS).filter((t) => t !== key && TEMPLATE_FIELDS[t].some((f) => f.key !== "fitzpatrick" && values?.[f.key]));
  return key ? [key, ...held] : held;
};
/** The fields of these templates, the shared skin type once. */
export const templateFields = (templates: readonly string[]) =>
  templates.flatMap((t) => TEMPLATE_FIELDS[t] ?? []).filter((f, i, all) => all.findIndex((x) => x.key === f.key) === i);
export const templateNames = (key: string | null | undefined, values?: Record<string, unknown> | null) => templatesOf(key, values).map((t) => TEMPLATE_LABEL[t] ?? t).join(", ");
export const templateValues = (key: string | null | undefined, values: Record<string, unknown> | null | undefined) =>
  templateFields(templatesOf(key, values)).filter((f) => values?.[f.key]).map((f) => `${f.label} ${String(values![f.key]).replace("_", " ")}`).join(", ");
// min and max: the ranges of exam_vital_ranges (0070), so a refused value can be named; the database decides.
export const VITALS: { key: string; label: string; unit: string; min: number; max: number }[] = [
  { key: "td_sistolik", label: "Tekanan darah sistolik", unit: "mmHg", min: 50, max: 260 }, { key: "td_diastolik", label: "Tekanan darah diastolik", unit: "mmHg", min: 30, max: 160 },
  { key: "nadi", label: "Nadi", unit: "x/menit", min: 30, max: 220 }, { key: "suhu_c10", label: "Suhu", unit: "°C", min: 340, max: 420 }, { key: "berat_kg", label: "Berat badan", unit: "kg", min: 1, max: 400 },
];
export const outOfRange = (key: string, value: number): string => {
  const v = VITALS.find((x) => x.key === key);
  return v && (value < v.min || value > v.max) ? `${v.label} harus antara ${formatVital(key, v.min)} dan ${formatVital(key, v.max)} ${v.unit}. Periksa angkanya.` : "";
};
// A short picker of common aesthetic-dermatology codes (plan r1 point 2) plus free entry of any other ICD-10 code
// (NEEDS-REVIEW L4, HYG-AUDIT-39). Only the format is checked here and in the database (examinations_icd10_check);
// a licensed full code table with display names is an owner decision (terminology register, 18 §Terminology).
// Ordered by how often Indonesian beauty clinics record them (DEC-156: the ten most common first; all 23 kept because the list also
// names the codes in older records); any other well-formed code goes in "Kode ICD-10 lain".
export const ICD10: [string, string][] = [
  ["L70.0", "Akne vulgaris"], ["L81.1", "Kloasma / melasma"], ["L81.0", "Hiperpigmentasi pascainflamasi"],
  ["L81.4", "Hiperpigmentasi melanin lain"], ["L90.5", "Jaringan parut"], ["L57.4", "Kulit menua (elastosis)"],
  ["Z41.1", "Tindakan estetik atas indikasi kosmetik"], ["L20.9", "Dermatitis atopik"], ["L71.9", "Rosasea"],
  ["L91.0", "Keloid / parut hipertrofik"],
  ["L70.1", "Akne konglobata"], ["L80", "Vitiligo"], ["L82", "Keratosis seboroik"], ["D22.9", "Nevus melanositik"],
  ["L72.0", "Kista epidermal"], ["L30.9", "Dermatitis"], ["L21.9", "Dermatitis seboroik"], ["L63.9", "Alopesia areata"],
  ["L64.9", "Alopesia androgenik"], ["L68.0", "Hirsutisme"], ["B35.1", "Tinea unguium"], ["E66.9", "Obesitas"],
  ["I83.9", "Varises tungkai"],
];
export const ICD10_MAX = 10;
// The same list as an HTML `pattern` (whole value, case-insensitive letters; empty is allowed by the browser).
export const ICD10_LIST_PATTERN = String.raw`\s*[A-Za-z]\d{2}(\.[0-9A-Za-z]{1,4})?([\s,;]+[A-Za-z]\d{2}(\.[0-9A-Za-z]{1,4})?)*[\s,;]*`;
const ICD10_CODE = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/;
// "l63.9, z41.1" → ["L63.9", "Z41.1"]; separators: comma, semicolon or whitespace. Returns the first bad token instead
// when one does not look like an ICD-10 code (the database applies the same pattern).
export function parseIcd10List(raw: string): { codes: string[] } | { bad: string } {
  const codes: string[] = [];
  for (const t of raw.split(/[\s,;]+/)) {
    if (!t) continue;
    const c = t.toUpperCase();
    if (!ICD10_CODE.test(c)) return { bad: t.slice(0, 20) };
    if (!codes.includes(c)) codes.push(c);
  }
  return { codes };
}
// The order of icd10_codes is the Condition rank sent to SATUSEHAT (0117) and is compared by record_delta: codes already saved keep
// their place, newly chosen codes follow in picker order (DEC-156), so reordering the picker never changes a saved record.
export function icdRankOrder(saved: string, chosen: Set<string>): string[] {
  const kept = saved.split(",").filter((c) => chosen.has(c));
  return [...new Set([...kept, ...chosen])];
}
export const SECTION_LABEL = { subjective: "Subjektif", objective: "Objektif", assessment: "Asesmen", plan_note: "Catatan rencana" } as const;
export const MAP_LABEL: Record<string, string> = { face_front: "Wajah depan", face_left: "Wajah kiri", face_right: "Wajah kanan", body: "Tubuh", neck: "Leher", body_back: "Tubuh belakang" };
export const LAYER_LABEL: Record<string, string> = { keluhan: "Keluhan", pemeriksaan: "Pemeriksaan", tindakan: "Tindakan" };
export const UNIT_LABEL: Record<string, string> = { unit: "unit", ml: "ml", mg: "mg", cm2: "cm²", helai: "helai" };
/** A treatment of the toxin category, or a product with that name (stok/forms.tsx reads the name the same way). */
export const isToxin = (c: { name: string; category?: string | null }) => c.category === "toxin" || /to[kx]sin|botulin/i.test(c.name);
export const FACT_LABEL: Record<string, string> = {
  allergy: "Alergi", medication: "Obat yang sedang dipakai", pregnancy: "Kehamilan / menyusui", condition: "Kondisi kesehatan",
  skincare: "Perawatan kulit di rumah", prior_treatment: "Perawatan sebelumnya", note: "Catatan lain", change: "Perubahan sejak kunjungan terakhir",
};
// The lock tone is reserved for a signed record (DESIGN.md `--locked`); an open draft is in progress.
export const QUEUE_STATE: Record<string, { tone: "neutral" | "draft" | "warning" | "success" | "locked"; label: string }> = {
  waiting: { tone: "neutral", label: "Menunggu intake" },
  ready: { tone: "warning", label: "Siap diperiksa" },
  draft: { tone: "draft", label: "Sedang diperiksa" },
  signed: { tone: "locked", label: "Ditandatangani" },
  unfinished: { tone: "neutral", label: "Tidak diselesaikan" }, // closed by the facility head, never signed (0219)
};
// A patient without a recorded allergy, in the same three sentences on every page (AU-clinical-3): asked and none, does not know, nobody asked.
export const NO_ALLERGY_SAID = { none: "Tidak ada alergi yang tercatat.", unknown: "Pasien tidak tahu riwayat alerginya.", ask: "Riwayat alergi belum ditanyakan." } as const;
export const noAllergySaid = (a: string | undefined): string => NO_ALLERGY_SAID[a === "unknown" || a === "ask" ? a : "none"];
// An intake answer that only says "no" (the BC form is free text, so "Tidak ada riwayat alergi obat" or "Tidak
// hamil" arrive as allergy / pregnancy facts). Display only: such a fact is not shown as a danger alert. Only a
// whole-value negation counts; a value that names anything else ("tidak ada, kecuali lateks", "tidak tahu",
// "hamil 3 bulan") stays a caution, so a doubtful answer stays red.
const NEGATED = new RegExp(
  "^(?:(?:tidak|tdk|tak)(?:\\s+(?:ada|punya|memiliki|sedang|pernah))?|belum\\s+(?:ada|pernah))" +
    "(?:\\s+(?:riwayat|keluhan))?" +
    "(?:\\s+(?:alergi|hamil(?:\\s*(?:/|dan|atau)\\s*(?:tidak\\s+)?menyusui)?|menyusui))?" +
    "(?:\\s+(?:obat|makanan|apa\\s*pun|apapun))?$" +
    "|^(?:tanpa\\s+alergi|nihil|negatif|none|no|nil|-+)$",
  "i",
);
export const isNegated = (value: string): boolean => NEGATED.test(value.trim().replace(/[.!]+$/, "").replace(/\s+/g, " "));

// Recorded allergies whose words stand in a medicine's name ("alergi klindamisin", "Gel Klindamisin 1%"). By name only: the same substance
// under another name, or a related one, is not found, so no answer is never "safe". The doctor decides.
const PLAIN = new Set(["alergi", "obat", "krim", "cream", "salep", "tablet", "kapsul", "serum", "golongan", "antibiotik", "terhadap", "pernah", "setelah", "dengan", "kulit", "gatal", "ruam", "bengkak"]);
export function allergiesInName(allergies: readonly string[], name: string): string[] {
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !PLAIN.has(w));
  const inName = new Set(words(name));
  return allergies.filter((a) => !isNegated(a) && words(a).some((w) => inName.has(w)));
}

// Body temperature is stored as tenths of a degree (`suhu_c10`, 340–420, checked by the database) and typed and
// shown in °C with one decimal ("36,5").
export const formatC10 = (c10: number): string => `${Math.trunc(c10 / 10)},${Math.abs(c10 % 10)}`;
export function parseC10(text: string): number | null {
  const m = /^(\d{2})(?:[.,](\d))?$/.exec(text.trim());
  return m ? Number(m[1]) * 10 + Number(m[2] ?? "0") : null;
}
export const formatVital = (key: string, value: number): string => (key === "suhu_c10" ? formatC10(value) : String(value));

// Age in whole years on the visit's day in the clinic's time zone (no clock read: the sheet shows the age at
// this visit). `birth` is a date ("1995-07-09"); null when absent or unreadable.
export function ageAt(birth: string | null, onIso: string, tz = "Asia/Jakarta"): number | null {
  const b = /^(\d{4})-(\d{2})-(\d{2})/.exec(birth ?? "");
  const on = new Date(onIso);
  if (!b || Number.isNaN(on.getTime())) return null;
  // Calendar parts at the visit branch through id-ID parts (NFR-8: en-CA stays the single machine date key, in jadwal/labels.ts).
  const part = (t: string) => Number(new Intl.DateTimeFormat("id-ID", { timeZone: tz, year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(on).find((x) => x.type === t)?.value);
  const [y, m, d] = [part("year"), part("month"), part("day")];
  const age = y - Number(b[1]) - (m * 100 + d < Number(b[2]) * 100 + Number(b[3]) ? 1 : 0);
  return age >= 0 ? age : null;
}
// Doses: integer micro-units in the database; shown and entered with up to six decimals (no float maths).
export function formatDose(micro: number): string {
  const s = String(micro).padStart(7, "0");
  const int = s.slice(0, -6).replace(/^0+(?=\d)/, "");
  const frac = s.slice(-6).replace(/0+$/, "");
  return frac ? `${int},${frac}` : int;
}
export const DOSE_HINT = "titik pemisah ribuan, koma desimal, contoh: 4 atau 0,5";
// Round 4: a dose by the app's one number rule ("." thousands, "," decimal, up to 6 decimals) as integer micro-units (no float).
export function doseOf(text: string): number | null {
  const q = parseQtyId(text, 6, 1000);
  if (q === null) return null;
  const [i, d = ""] = q.split(".");
  const v = Number(i) * 1_000_000 + Number(d.padEnd(6, "0"));
  return v >= 1 && v <= 1_000_000_000 ? v : null;
}
// UI-6 rupiah ("Rp1.500.000"): Intl puts a no-break space after "Rp"; the app prints it without one.
export const rupiah = (n: number | null) =>
  n == null ? "Harga belum ada" : new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
