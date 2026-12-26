// What the sheet Catat Alat dan Setelan posts: a list of areas with the typed values. Checked here for a sentence that names the area and the field; the
// database checks again.
import type { DeviceArea } from "../../../modules/safety/delegation";
import { fieldsOf, storedValue } from "../../../modules/treatment/device-fields";
import { UUID } from "../../../lib/form";

export type AreaRow = { id: number; area: string; values: Record<string, string>; other: string; from?: string; confirmed: boolean };
export function areasOf(type: string, text: string): { areas: DeviceArea[] } | { error: string } {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { rows = null; }
  if (!Array.isArray(rows) || rows.length === 0) return { error: "Isi paling sedikit satu area." };
  if (rows.length > 12) return { error: "Paling banyak 12 area dalam satu kali simpan." };
  const list = fieldsOf(type);
  const areas: DeviceArea[] = [];
  for (const [i, row] of rows.entries()) {
    const r = (row ?? {}) as Partial<AreaRow>;
    const area = typeof r.area === "string" ? r.area.trim() : "";
    const other = typeof r.other === "string" ? r.other.trim() : "";
    const name = area || `Area ${i + 1}`;
    if (area.length < 2 || area.length > 120) return { error: `Area ${i + 1}: tulis area yang dikerjakan, 2 sampai 120 huruf.` };
    const copied = typeof r.from === "string" && UUID.test(r.from) ? { copiedFrom: r.from, confirmed: r.confirmed === true } : {};
    if (copied.copiedFrom && !copied.confirmed) return { error: `${name}: centang "Ini yang dipakai hari ini", atau hapus area ini.` };
    if (list.length === 0) {
      if (other.length < 2 || other.length > 300) return { error: `${name}: tulis setelan alat, 2 sampai 300 huruf.` };
      areas.push({ area, settings: other, ...copied });
      continue;
    }
    const fields: Record<string, string> = {};
    for (const x of list) {
      const typed = String(r.values?.[x.key] ?? "").trim();
      if (!typed) continue;
      const v = storedValue(x, typed);
      if (v === null) return { error: `${name}: ${x.label.toLowerCase()} ditulis dengan angka di atas nol${x.decimals ? `, paling banyak ${x.decimals} angka di belakang koma` : ", tanpa koma"}.` };
      fields[x.key] = v;
    }
    if (other && (other.length < 2 || other.length > 120)) return { error: `${name}: setelan lain ditulis 2 sampai 120 huruf.` };
    if (other) fields.lain = other;
    if (Object.keys(fields).length === 0) return { error: `${name}: isi paling sedikit satu angka dari layar alat.` };
    areas.push({ area, fields, ...copied });
  }
  return { areas };
}
