// Hasil Perawatan (CF-11, 0563): one picture of two photos, kept only with the patient's agreement to it, its places and its last day. Whether it is open is asked in the
// database at every list, look and download (result_closed); nothing here decides it. The app posts nothing.
import { createHash } from "node:crypto";
import type pg from "pg";
import type { Json } from "../../../lib/command";
import { cutOff } from "../../../lib/whole-image";
import { command, read, SafetyError } from "../../safety/safety";
import { hasExif, sniff } from "../media/image";
import type { Place, ResultPage, Shown } from "./words";

export const RESULT_READERS: readonly string[] = ["bc", "doctor"];
export const PICTURE_MAX = 3_145_728;
export const resultPage = (db: pg.ClientBase, patientId: string, before: string | null = null, after: string | null = null) => read<ResultPage>(db, `select result_page($1, $2, $3) as r`, [patientId, before, after]);
export const resultsShown = (db: pg.ClientBase) => read<Shown>(db, `select results_shown() as r`, []);

export type ResultInput = { before: string; after: string; itemId: string; eyesCovered: boolean; places: Place[]; endsOn: string; agreed: boolean };
export async function addResult(db: pg.ClientBase, key: string, patientId: string, r: ResultInput, picture: Buffer) {
  const s = picture.length >= 1 && picture.length <= PICTURE_MAX ? sniff(picture) : null;
  if (!s || s.contentType !== "image/jpeg" || hasExif(picture)) throw new SafetyError("ERR_INVALID_INPUT", "picture");
  if (cutOff(picture)) throw new SafetyError("ERR_INVALID_INPUT", "picture_cut");
  const p: Record<string, Json> = { before: r.before, after: r.after, item_id: r.itemId, eyes_covered: r.eyesCovered, places: r.places, ends_on: r.endsOn, agreed: r.agreed, width: s.width, height: s.height };
  // the idempotency record holds the checksum of the picture, never its bytes
  const body = { patient_id: patientId, picture: createHash("sha256").update(picture).digest("hex"), result: p };
  const out = await command<string>(db, "result_add", key, body, `select result_add($1, $2::jsonb, $3) as r`, [patientId, JSON.stringify(p), picture]);
  return { resultId: out.result, replayed: out.replayed };
}
/** `use`: the download written down just before by the same person; without it a look on the screen. */
export const resultPicture = (db: pg.ClientBase, id: string, use: string | null = null) => read<Buffer>(db, `select result_picture_get($1, $2) as r`, [id, use]);
export async function takeResult(db: pg.ClientBase, key: string, id: string, place: Place, note: string) {
  const out = await command<string>(db, "result_take", key, { picture_id: id, place, note }, `select result_take($1, $2::jsonb) as r`, [id, JSON.stringify({ place, note })]);
  return { useId: out.result, replayed: out.replayed };
}
export const resultDown = (db: pg.ClientBase, key: string, useId: string) => command<string>(db, "result_down", key, { use_id: useId }, `select result_down($1) as r`, [useId]);
export const stopResult = (db: pg.ClientBase, key: string, id: string, reason: string) => command<string>(db, "result_stop", key, { picture_id: id, reason }, `select result_stop($1, $2) as r`, [id, reason]);
