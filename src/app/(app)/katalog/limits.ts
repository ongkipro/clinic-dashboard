// The database's own limits of a catalog version (0054, 0055: catalog_versions checks), read before the save so a refusal names the field
// and what it accepts. The database still decides; one thing here is stricter: a consent or aftercare text that is still a starting text (N12, C8).
import type { CatalogFields } from "../../../modules/catalog/catalog";
import { refusedFields } from "../../../lib/form";
import { draftRefusal } from "../../../modules/catalog/service/consent-starters";
import { formatQtyId } from "../../../modules/import/sheet";

/** 0223: the database also compares the DP with the lowest branch price, which this file does not read. */
export const DP_TOO_HIGH = "DP booking harus di bawah harga layanan yang paling rendah di semua cabang, termasuk harga yang sudah dijadwalkan.";
/** Advice, not a rule (DEPOSIT-09); the figures come from booking software makers, not from law. */
export const DP_HELP = "Pakai DP bila minimal dua hal ini cocok: lebih dari 90 menit, bahan khusus, jam ramai, atau kunjungan pertama. Mulai dari 20 sampai 30% harga.";

export type FieldRefusal = { error: string; fields: Record<string, string> };
const long = (s: string | null | undefined) => [...(s ?? "")].length;
const TEXTS = [["indications", "Indikasi", 4000], ["contraindications", "Kontraindikasi", 4000], ["consent_template", "Penjelasan tindakan", 20_000],
  ["delegation", "Delegasi", 2000], ["aftercare_text", "Petunjuk setelah tindakan", 4000], ["before_text", "Petunjuk sebelum tindakan", 2000]] as const;
const DURATIONS = [["prep_min", "Persiapan", 0, 120], ["treatment_min", "Tindakan", 5, 480], ["buffer_min", "Jeda setelahnya", 0, 120]] as const;

/** Every refusal in one answer: alone it keeps its sentence, the first word on a field stands. */
export function oneAnswer(all: FieldRefusal[]): FieldRefusal | null {
  const seen = new Set<string>();
  const wrong = all.filter((w) => { const k = Object.keys(w.fields)[0]; return !seen.has(k) && seen.add(k); });
  return wrong.length < 2 ? wrong[0] ?? null : refusedFields(Object.assign({}, ...wrong.map((w) => w.fields)));
}

/** `read`: what was refused while the form was read; those fields stand empty in `x` (a price that cannot be read: Infinity), so no limit is measured with them. */
export function outsideLimits(x: CatalogFields, read: FieldRefusal[] = [], after: FieldRefusal[] = []): FieldRefusal | null {
  const wrong: FieldRefusal[] = [];
  const no = (field: string, error: string, atField: string) => { wrong.push({ error, fields: { [field]: atField } }); };
  const n = (v: number) => formatQtyId(v);
  if (long(x.name) < 2 || long(x.name) > 120) no("name", "Isi nama, 2 sampai 120 huruf.", "2 sampai 120 huruf.");
  if (x.normal_price > 1_000_000_000_000) no("normal_price", "Harga normal terlalu besar.", `Paling banyak Rp${n(1_000_000_000_000)}.`);
  if (long(x.tax_basis) < 3 || long(x.tax_basis) > 300) no("tax_basis", "Isi dasar kategori pajak, 3 sampai 300 huruf.", "3 sampai 300 huruf.");
  const count = x.control_count ?? 0, days = x.control_validity_days ?? null;
  if (count > 20) no("control_count", "Kontrol gratis paling banyak 20 kali.", "Paling banyak 20.");
  else if (count === 0 && days !== null) no("control_count", "Isi berapa kali kontrol gratis, atau kosongkan masa berlakunya.", "Isi 1 sampai 20, atau kosongkan masa berlakunya.");
  else if (count > 0 && (days === null || days < 1 || days > 365)) no("control_validity_days", "Isi berapa hari kontrol gratis berlaku, 1 sampai 365.", "1 sampai 365 hari.");
  if (x.booking_dp_enabled) {
    const dp = x.booking_dp_amount ?? null;
    if (dp === null || dp < 1) no("booking_dp_amount", "Isi nominal DP booking, atau hapus centang DP booking.", "Wajib diisi, minimal Rp1.");
    else if (dp >= x.normal_price) no("booking_dp_amount", `DP booking (Rp${n(dp)}) harus di bawah harga normal (Rp${n(x.normal_price)}).`, "Harus di bawah harga layanan.");
  }
  if (x.min_dp_pct != null && x.min_dp_pct > 100) no("min_dp_pct", "DP minimal paket 0 sampai 100 persen.", "0 sampai 100.");
  if (x.validity_days != null && (x.validity_days < 30 || x.validity_days > 1095)) no("validity_days", "Masa berlaku paket 30 sampai 1095 hari.", "30 sampai 1095 hari.");
  for (const [k, l, min, max] of DURATIONS) {
    const v = x[k];
    if (v !== undefined && (v < min || v > max)) no(k, `${l}: ${min} sampai ${max} menit.`, `${min} sampai ${max} menit.`);
  }
  for (const [k, l, max] of TEXTS) if (long(x[k]) > max) no(k, `${l} terlalu panjang, paling banyak ${n(max)} huruf.`, `Paling banyak ${n(max)} huruf.`);
  const draft = draftRefusal(x.consent_template);
  if (draft) no("consent_template", draft, draft);
  const care = draftRefusal(x.aftercare_text);
  if (care) no("aftercare_text", care, care);
  const before = draftRefusal(x.before_text);
  if (before) no("before_text", before, before);
  if (x.before_text?.trim() && !x.category) no("category", "Pilih kategori layanan sebelum menulis petunjuk sebelum tindakan.", "Wajib dipilih.");
  if (x.before_days != null && (x.before_days < 1 || x.before_days > 90)) no("before_days", "Petunjuk sebelum tindakan mulai 1 sampai 90 hari sebelumnya, atau kosongkan.", "1 sampai 90, atau kosongkan.");
  else if (x.before_days != null && !x.before_text?.trim()) no("before_text", "Tulis petunjuk sebelum tindakan, atau kosongkan jumlah harinya.", "Tulis petunjuknya.");
  return oneAnswer([...read, ...wrong, ...after]);
}
