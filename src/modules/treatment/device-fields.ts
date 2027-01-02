// The settings of a device in fields (CF-2, decision C12): which fields a device type has, how a value is typed and how a line reads. Pure, for the server
// and the browser. device_field_list in the database (0487) holds the same list and writes the words of the record; a test keeps both equal.
// No number is ever proposed: a value comes from the person, or from the clinic's own earlier line and then needs a tick.
import { formatQtyId, parseQtyId } from "../import/sheet";

export type DeviceField = { key: string; label: string; word: string; unit: string; decimals: number };
export type Fields = Record<string, string>;
const f = (key: string, label: string, word: string, unit: string, decimals: number): DeviceField => ({ key, label, word, unit, decimals });
const LASER = [f("panjang_gelombang", "Panjang gelombang", "", "nm", 0), f("energi", "Energi", "", "J/cm2", 2), f("spot", "Ukuran spot", "spot", "mm", 1), f("pulsa", "Lebar pulsa", "pulsa", "ms", 3),
  f("frekuensi", "Frekuensi", "", "Hz", 1), f("tembakan", "Tembakan", "", "tembakan", 0)];
export const DEVICE_FIELDS: Record<string, DeviceField[]> = {
  laser: LASER, laser_ablative: LASER, laser_non_ablative: LASER,
  ipl: [f("filter", "Filter", "filter", "nm", 0), f("energi", "Energi", "", "J/cm2", 2), f("pulsa", "Lebar pulsa", "pulsa", "ms", 3), f("tembakan", "Tembakan", "", "tembakan", 0)],
  rf: [f("daya", "Daya", "", "watt", 1), f("suhu", "Suhu", "suhu", "°C", 1), f("menit", "Lama", "", "menit", 0)],
  hifu: [f("kartrid", "Kartrid", "kartrid", "mm", 1), f("energi", "Energi", "", "J", 2), f("garis", "Garis", "", "garis", 0)],
  microneedling_device: [f("kedalaman", "Kedalaman", "kedalaman", "mm", 2), f("kecepatan", "Kecepatan", "kecepatan", "", 0), f("lintasan", "Lintasan", "", "lintasan", 0)],
};
/** Counted anew at every session, so it is never taken over. */
export const COUNTED = ["tembakan", "garis"];
export const fieldsOf = (type?: string | null): DeviceField[] => DEVICE_FIELDS[type ?? ""] ?? [];
/** "1,6" as it is stored ("1.6"); null when it is no number above zero in this field's form. */
export const storedValue = (x: DeviceField, typed: string): string | null => {
  const v = parseQtyId(typed, x.decimals, 999_999);
  return v === null || Number(v) === 0 ? null : v;
};
export const typedValue = (v: string | undefined) => (v ? formatQtyId(v).replace(/\./g, "") : "");
/** The words of a line as the database writes them from its fields (device_fields_text). */
export const wordsOf = (type: string | undefined, v: Fields) => [...fieldsOf(type).flatMap((x) => (v[x.key] ? [[x.word, v[x.key].replace(".", ","), x.unit].filter(Boolean).join(" ")] : [])), ...(v.lain ? [v.lain] : [])].join(", ");
export const unitText = (u: string) => u.replace("cm2", "cm²");

// ── A slip of the finger (ENG-03, 0678) ──────────────────────────────────────────────────────────────────────────────
// Only the strength of a device is compared with this patient's last session; spot, pulse and frequency double in ordinary work. `head`: the field that says
// which head, wavelength or filter it was. Twice or half is our typing check and no clinical limit. device_strength_fields and device_strength_ask in the
// database hold the same rule and decide; a test keeps both equal.
const LIGHT = { key: "energi", head: "panjang_gelombang" };
export const STRENGTH: Record<string, { key: string; head?: string }> = {
  laser: LIGHT, laser_ablative: LIGHT, laser_non_ablative: LIGHT, ipl: { key: "energi", head: "filter" }, hifu: { key: "energi", head: "kartrid" }, rf: { key: "daya" }, microneedling_device: { key: "kedalaman" },
};
/** An earlier line to compare with; `session` 1 is the newest of that device and area. */
export type StrengthRef = { id: string; device_id: string; area: string; head: string | null; value: string; session: number; at: string };
/** What the person ticks: the earlier line and both values as they were shown. */
export type StrengthAsk = { key: string; line: string; was: string; now: string };
const areaKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const cents = (v: string) => Math.round(Number(v) * 100); // two decimals at most, so the comparison is exact
/** `fields`: stored values ("1.6"). Null: nothing to compare, or nothing unusual. */
export function strengthAsk(refs: StrengthRef[], device: string, type: string | undefined, area: string, fields: Fields): StrengthAsk | null {
  const k = STRENGTH[type ?? ""];
  const now = k && fields[k.key];
  if (!k || !now) return null;
  const head = k.head ? fields[k.head] : undefined;
  const same = refs.filter((r) => r.device_id === device && r.area === areaKey(area) && (!r.head || !head || r.head === head));
  const n = cents(now);
  const exact = same.filter((r) => head && r.head === head); // its last session only: the references hold no older one per head
  const newest = Math.min(...same.map((r) => r.session));
  const last = (exact.length > 0 ? exact : same.filter((r) => r.session === newest)).map((r) => ({ r, was: cents(r.value) }));
  if (last.length === 0 || last.some(({ was }) => n < 2 * was && 2 * n > was)) return null;
  const { r } = last.sort((a, b) => Math.abs(n - a.was) - Math.abs(n - b.was) || (a.r.id < b.r.id ? -1 : 1))[0];
  return { key: k.key, line: r.id, was: r.value, now };
}
export const sameAsk = (a: StrengthAsk | null | undefined, b: StrengthAsk | null | undefined) => !!a && !!b && a.key === b.key && a.line === b.line && a.was === b.was && a.now === b.now;
