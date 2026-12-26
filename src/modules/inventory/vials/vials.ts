// An opened vial and a second patient (STOCK-07; migration 0217). `one`: a warning, and the doctor's reason before the use is recorded.
// `tool` (syringe, needle, cartridge): refused, no reason is accepted. The notice never says whose vial it was.
import type pg from "pg";
import { command, read } from "../stock";

export type VialNotice = { request_id: string; vial_id: string; name: string; batch_no: string; patient_use: "one" | "tool"; reason_given: boolean; can_reason: boolean };
export const vialNotice = (db: pg.ClientBase, visitId: string) => read<VialNotice[]>(db, `select material_vial_notice($1) as r`, [visitId]);

export async function giveVialReason(db: pg.ClientBase, key: string, requestId: string, vialId: string, reason: string) {
  const out = await command<string>(db, "material_vial_reason", key, { request_id: requestId, vial_id: vialId, reason }, `select material_vial_reason($1, $2, $3) as r`, [requestId, vialId, reason]);
  return { reasonId: out.result, replayed: out.replayed };
}
