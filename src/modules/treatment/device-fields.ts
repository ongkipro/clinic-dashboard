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
export const unitText = (u: string) => u.replace("cm2", "cm²");
