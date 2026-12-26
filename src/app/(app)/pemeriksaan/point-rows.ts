// The rows of the point editor as they come back from the form, checked before the database is asked. Used by the plan of the doctor and by Ruang Tindakan;
// the first wrong row is named by its number.
import { UUID } from "../../../lib/form";
import { DOSE_HINT, doseOf, MAP_LABEL, UNIT_LABEL } from "./labels";

export type PointRow = { template: string; x: number; y: number; label: string; dose_micro: number; dose_unit: string; item?: string };
export function pointRows(text: string): { points: PointRow[] } | { error: string } {
  let rows: unknown;
  try { rows = JSON.parse(text); } catch { rows = null; }
  if (!Array.isArray(rows)) return { error: "Muat ulang halaman, lalu coba lagi." };
  if (rows.length > 200) return { error: "Paling banyak 200 titik." };
  const points: PointRow[] = [];
  for (const [i, row] of rows.entries()) {
    const r = (row ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string).trim() : "");
    const at = (k: string) => (Number.isInteger(r[k]) && (r[k] as number) >= 0 && (r[k] as number) <= 1000 ? (r[k] as number) : null);
    const [x, y, dose] = [at("x"), at("y"), doseOf(s("dose"))];
    if (x === null || y === null || !Object.hasOwn(MAP_LABEL, s("template"))) return { error: `Titik ${i + 1}: periksa posisinya di gambar.` };
    if (!s("label") || s("label").length > 120) return { error: `Titik ${i + 1}: tulis keterangannya.` };
    if (dose === null || !Object.hasOwn(UNIT_LABEL, s("unit"))) return { error: `Titik ${i + 1}: isi dosis dengan angka, ${DOSE_HINT}.` };
    points.push({ template: s("template"), x, y, label: s("label"), dose_micro: dose, dose_unit: s("unit"), ...(UUID.test(s("item")) ? { item: s("item") } : {}) });
  }
  return { points };
}
