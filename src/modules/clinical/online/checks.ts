// Cek Kondisi Online (VF-4, d-patient 8; migration 0518). The patient's side runs behind her Halaman Pasien (unbound, the definers check the session of the
// link again); the staff side inside withTenantContext. Photos are sealed here; a signed answer needs the second factor, as a medical record.
import type pg from "pg";
import { type StepUp, verifyStepUp } from "../../../auth/server";
import { CommandError, runCommand, type Json } from "../../../lib/command";
import { requireKekRing } from "../../../lib/keys/runtime";
import { openObject, sealObject } from "../../../lib/object-store/crypt";
import { cutOff } from "../../../lib/whole-image";
import { PatientPageError, runPage, type Who } from "../../crm/patient-page/page";
import { refusals } from "../../refusals";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { hasExif, sniff } from "../media/image";
import type { CheckHistory, CheckInput, CheckRow, OnlineCheck, OnlineState, Outcome } from "./words";

export class OnlineCheckError extends CommandError {}
const { call } = refusals(OnlineCheckError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));
async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, fn: (c: pg.ClientBase) => Promise<T>): Promise<T> {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, fn));
  if (!out.ok) throw out.error;
  return out.result;
}
// The browser's key of the command is unique in a clinic and random, so it names the object; the clinic is not known before the link is read.
const place = (key: string, position: number) => `online-checks/${key}/${position}`;

export const MAX_PHOTO = 3_145_728;
/** Null: the session of the page is over. */
export const onlineState = (db: pg.Pool, who: Who): Promise<OnlineState | null> =>
  runPage<OnlineState>(db, who, "online_check_state($1, $2)", []).catch((e) => { if (e instanceof PatientPageError) return null; throw e; });
/** True: a sign of danger, she must phone now and the clinic phones her. */
export async function sendCheck(db: pg.Pool, who: Who, key: string, p: CheckInput, red: readonly string[], photos: readonly Buffer[]): Promise<boolean> {
  const types = photos.map((b) => {
    const type = b.length > 0 && b.length <= MAX_PHOTO ? sniff(b)?.contentType : undefined;
    if (!type || type === "application/pdf") throw new PatientPageError("ERR_INVALID_INPUT", "photo_type");
    if (hasExif(b)) throw new PatientPageError("ERR_INVALID_INPUT", "photo_type"); // the place and device of the phone never come in
    if (cutOff(b)) throw new PatientPageError("ERR_INVALID_INPUT", "photo_cut");
    return type;
  });
  const sealed = photos.map((b, i) => sealObject(requireKekRing(), place(key, i + 1), b));
  return runPage<boolean>(db, who, "online_check_send($1, $2, $3, $4, $5, $6, $7, $8)", [key, JSON.stringify(p), red, types, photos.map((b) => b.length), sealed]);
}

export const onlineChecks = (db: pg.ClientBase, done = false) => call(async () => (await db.query(`select online_check_list($1) r`, [done])).rows[0].r as { on: boolean; rows: CheckRow[] });
export const openCheck = (db: pg.ClientBase, id: string) => call(async () => (await db.query(`select online_check_open($1) r`, [id])).rows[0].r as OnlineCheck);
export const checkHistory = (db: pg.ClientBase, patientId: string) => call(async () => (await db.query(`select online_check_history($1) r`, [patientId])).rows[0].r as CheckHistory[]);
export async function openCheckPhoto(db: pg.ClientBase, photoId: string): Promise<{ contentType: string; bytes: Buffer }> {
  const r = (await call(() => db.query(`select content_type, sealed, seal_key, "position" from online_check_photo_open($1)`, [photoId]))).rows[0] as { content_type: string; sealed: Buffer; seal_key: string; position: number } | undefined;
  if (!r) throw new OnlineCheckError("ERR_NOT_FOUND", "photo");
  return { contentType: r.content_type, bytes: openObject(requireKekRing(), place(r.seal_key, r.position), r.sealed) };
}
export const recordCheckCall = (db: pg.ClientBase, key: string, id: string, reached: boolean, note: string) =>
  command(db, "online_check_call", key, { check_id: id, reached, note }, async (c) => {
    await c.query(`select online_check_call($1, $2, $3, $4)`, [key, id, reached, note]);
    return null;
  });
export type AnswerInput = { outcome: Outcome; reply: string; routine?: string; note?: string; meeting_url?: string; meeting_at?: string; triage?: string };
/** `seen`: how many answers the page showed; another one since refuses this one. */
export async function answerCheck(db: pg.ClientBase, key: string, id: string, seen: number, i: AnswerInput, stepUp: StepUp): Promise<string> {
  if (!(await verifyStepUp(db, stepUp))) throw new OnlineCheckError("ERR_FORBIDDEN", "step_up_required");
  const p = Object.fromEntries(Object.entries(i).filter(([, v]) => v)) as Record<string, string>;
  return command(db, "online_check_answer", key, { check_id: id, seen, answer: p }, async (c) => (await c.query(`select online_check_answer($1, $2, $3, $4) r`, [key, id, seen, JSON.stringify(p)])).rows[0].r as string);
}
