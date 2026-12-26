// The reads and commands of Angka Awal Klinis (0344). The database decides authority: the facility head of the active branch with a valid doctor's licence there.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "../safety/safety";
import type { AdoptInput, ClinicalValues, RescueInput, ValuesOpen } from "./starting-values";

export const clinicalValues = (db: pg.ClientBase) => read<ClinicalValues>(db, `select clinical_values() as r`, []);
export const clinicalValuesOpen = (db: pg.ClientBase) => read<ValuesOpen[]>(db, `select clinical_values_open() as r`, []);
/** All rows or none. Without a row it only takes over what another branch confirmed. */
export async function adoptValues(db: pg.ClientBase, key: string, branchId: string, p: AdoptInput) {
  const out = await command<string>(db, "clinical_values_adopt", key, { branch: branchId, values: p as unknown as Json }, `select clinical_values_adopt($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { adoptionId: out.result, replayed: out.replayed };
}
export async function setRescue(db: pg.ClientBase, key: string, branchId: string, p: RescueInput) {
  const out = await command<string>(db, "filler_rescue_set", key, { branch: branchId, answer: p as unknown as Json }, `select filler_rescue_set($1, $2::jsonb) as r`, [branchId, JSON.stringify(p)]);
  return { answerId: out.result, replayed: out.replayed };
}
