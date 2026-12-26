// Paket Resep and "Pakai Resep Lalu" (CW-9, 0516): packages of prescription lines, and filling an own draft from one. Every line goes in as a typed one does
// (prescription_item_add); what a rule refuses is left out and named. Repeats are never carried over. The database decides who.
import type pg from "pg";
import { CommandError, runCommand } from "../../lib/command";
import { refusals } from "../refusals";
import { assertProductionGoLive } from "../vendor/profile/profile";

export class PresetError extends CommandError {}
const { call, command } = refusals(PresetError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED"]));

export type PresetLine = { item_id: string; name: string; quantity: string; signa: string; external_use: boolean; supply_days?: number };
export type RxPreset = { id: string; name: string; lines: PresetLine[]; shared: boolean; own: boolean; by: string };
export type RxPresets = { last: { id: string; on: string; by: string; lines: PresetLine[] } | null; presets: RxPreset[] };
export const rxPresets = async (db: pg.ClientBase, visitId: string): Promise<RxPresets> => (await call(() => db.query(`select rx_presets_list($1) as r`, [visitId]))).rows[0].r as RxPresets;

export async function savePreset(db: pg.ClientBase, key: string, rxId: string, name: string, shared: boolean) {
  const out = await command<string>(db, "rx_preset_save", key, { prescription_id: rxId, name, shared }, `select rx_preset_save($1, $2, $3) as r`, [rxId, name, shared]);
  return { presetId: out.result, replayed: out.replayed };
}
export async function changePreset(db: pg.ClientBase, key: string, presetId: string, what: "share" | "unshare" | "remove") {
  const out = await command(db, "rx_preset_change", key, { preset_id: presetId, what }, `select rx_preset_change($1, $2) as r`, [presetId, what]);
  return { replayed: out.replayed };
}

export type FillSource = { preset: string } | { last: string };
export type Filled = { added: string[]; left: { name: string; why: string }[]; /** lines that wait for "Dioles atau diminum?" */ open?: number;
  /** A repeat of the same press: the numbers only, the lines stand in the draft. */ counts?: { added: number; left: number } };
export async function fillPrescription(db: pg.ClientBase, key: string, rxId: string, source: FillSource) {
  await assertProductionGoLive(db);
  let now: Filled | undefined;
  // the record of the key holds numbers, never a medicine or an allergy of the patient (lib/command.ts)
  const out = await call(() => runCommand(db, { command: "prescription_fill", key, body: { prescription_id: rxId, source } }, async (c) => {
    now = (await c.query(`select prescription_fill($1, $2, $3::jsonb) as r`, [key, rxId, JSON.stringify(source)])).rows[0].r as Filled;
    return { added: now.added.length, left: now.left.length, open: now.open ?? 0 };
  }));
  if (!out.ok) throw out.error;
  const { open, ...counts } = out.result;
  return { ...(now ?? { added: [], left: [], open, counts }), replayed: out.replayed };
}
const WHY: Record<string, string> = {
  not_in_catalog: "tidak ada lagi di katalog", already: "sudah ada di draf", allergy: "pasien alergi", special_item: "obat khusus, ditulis tersendiri", refused: "tidak bisa ditambahkan",
};
/** What went in and what was left out, by name. */
export function filledText(r: Filled): string {
  const left = r.left.map((x) => `${x.name} (${WHY[x.why] ?? WHY.refused})`).join(", ");
  const went = r.counts
    ? `${r.counts.added} obat ditambahkan ke draf.${r.counts.left ? ` ${r.counts.left} obat tidak ikut.` : ""}`
    : `${r.added.length ? `${r.added.length} obat ditambahkan ke draf: ${r.added.join(", ")}.` : "Tidak ada obat yang ditambahkan."}${left ? ` Tidak ikut: ${left}.` : ""}`;
  return `${went} Periksa jumlah dan aturan pakainya.${r.open ? " Jawab dioles atau diminum di tiap obat yang belum terjawab." : ""} Tebus ulang tidak ikut disalin.`;
}
