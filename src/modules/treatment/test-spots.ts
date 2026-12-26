// Tes spot (CF-10, 0543): made by a doctor or nurse before a laser or IPL, looked at on the day they typed, never a block. The settings are the fields of the
// device sheet (device-fields.ts); no number and no day is proposed.
import type pg from "pg";
import type { Json } from "../../lib/command";
import { command, read } from "../safety/safety";
import type { SkinType } from "./record";

export type SpotResult = "safe" | "other_settings" | "postponed" | "void";
export type TestSpot = {
  id: string; visit_id: string; item_id: string; service: string; device: string; area: string; settings: string; look_on: string; done_at: string; by: string; timezone: string; branch: string; photo: string | null;
  result: Exclude<SpotResult, "void"> | null; note: string | null; looked_at: string | null; looked_by: string | null; result_photo: string | null;
};
export type TestSpots = {
  today: string; open: boolean; may: boolean; skin: SkinType | null; spots: TestSpot[]; /** The laser and IPL items of the visit: plan item to service. */ items: Record<string, string>;
  services: { version_id: string; item_id: string; name: string }[]; devices: { id: string; label: string; type: string }[]; photos: { id: string; area: string | null; taken_at: string }[];
};
export const testSpots = (db: pg.ClientBase, visitId: string) => read<TestSpots>(db, `select test_spots_read($1) as r`, [visitId]);

export type SpotInput = { versionId: string; deviceId: string; area: string; lookOn: string; mediaId?: string } & ({ fields: Record<string, string> } | { settings: string });
export async function addSpot(db: pg.ClientBase, key: string, visitId: string, s: SpotInput) {
  const p: Record<string, Json> = { version_id: s.versionId, device_id: s.deviceId, area: s.area, look_on: s.lookOn, ...("fields" in s ? { fields: s.fields } : { settings: s.settings }), ...(s.mediaId ? { media_id: s.mediaId } : {}) };
  const out = await command<string>(db, "test_spot_add", key, { visit_id: visitId, spot: p }, `select test_spot_add($1, $2::jsonb) as r`, [visitId, JSON.stringify(p)]);
  return { spotId: out.result, replayed: out.replayed };
}
/** `seen`: the result the screen showed; a colleague's newer one is not written over unread. */
export async function recordSpot(db: pg.ClientBase, key: string, spotId: string, r: { result: SpotResult; note?: string; mediaId?: string; seen?: string }) {
  const p: Record<string, Json> = { result: r.result, ...(r.note ? { note: r.note } : {}), ...(r.mediaId ? { media_id: r.mediaId } : {}), ...(r.seen ? { seen: r.seen } : {}) };
  const out = await command<string>(db, "test_spot_result", key, { spot_id: spotId, result: p }, `select test_spot_result($1, $2::jsonb) as r`, [spotId, JSON.stringify(p)]);
  return { resultId: out.result, replayed: out.replayed };
}

const DARK = ["IV", "V", "VI"];
/** What stands at the start of a laser or IPL treatment: the newest spot of the same service, else one quiet line for skin IV to VI, else nothing. */
export function spotFor(t: TestSpots | null, planItem: string): { spot: TestSpot } | { quiet: string } | null {
  const service = t?.items[planItem];
  if (!t || !service) return null;
  const spot = t.spots.find((s) => s.item_id === service);
  if (spot) return { spot };
  return t.skin && DARK.includes(t.skin.value) ? { quiet: t.skin.value } : null;
}
