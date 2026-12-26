// A complaint followed until the patient is content (VF-2, PR-43; migration 0494): what it is about, the contact log with "Hubungi lagi pada", photos of the
// reaction, the closing question, the flag beside a patient and the count per month. The definers decide who sees and writes; photos are sealed here.
import { createHash } from "node:crypto";
import type pg from "pg";
import { runCommand, type Json } from "../../../lib/command";
import { countEachTenant } from "../../../lib/each-tenant";
import { requireKekRing } from "../../../lib/keys/runtime";
import { openObject, sealObject } from "../../../lib/object-store/crypt";
import { cutOff } from "../../../lib/whole-image";
import { refusals } from "../../refusals";
import { assertProductionGoLive } from "../../vendor/profile/profile";
import { hasExif, sniff } from "../media/image";
import { ComplaintError, type Outcome, type Triage } from "./complaints";

const { call } = refusals(ComplaintError, new Set(["ERR_FORBIDDEN", "ERR_NOT_FOUND", "ERR_INVALID_INPUT", "ERR_VERSION_CONFLICT", "ERR_TENANT_SUSPENDED", "ERR_IDEMPOTENCY_CONFLICT"]));
async function command<T extends Json>(db: pg.ClientBase, name: string, key: string, body: Record<string, Json>, fn: (c: pg.ClientBase) => Promise<T>): Promise<T> {
  await assertProductionGoLive(db);
  const out = await call(() => runCommand<T>(db, { command: name, key, body }, fn));
  if (!out.ok) throw out.error;
  return out.result;
}

export type SubjectKind = "tindakan" | "produk";
export type SubjectOption = { kind: SubjectKind; id: string; name: string; on: string };
export type ContactChannel = "telepon" | "whatsapp" | "datang" | "rencana";
export type Contact = { id: string; channel: ContactChannel; reached: boolean; next_on: string | null; by_name: string; by_role: string; at: string; better?: "ya" | "belum" | null; note?: string | null };
export type Followed = {
  can_act: boolean; can_subject: boolean; today: string; next_on: string | null; next_late: boolean; photo_consent: boolean; photo_reader: boolean; unreached: number;
  subject: null | (SubjectOption & { branch_name: string; batches: { id: string; item: string; batch_no: string; expiry: string }[] });
  options: SubjectOption[]; contacts: Contact[]; photo_count: number; photos: { id: string; area: "face" | "body"; from_chat: boolean; at: string; by_name: string; mine: boolean }[];
};
export const followedComplaint = (db: pg.ClientBase, taskId: string) => call(async () => (await db.query(`select complaint_followed($1) r`, [taskId])).rows[0].r as Followed);

export const setComplaintSubject = (db: pg.ClientBase, key: string, taskId: string, kind: SubjectKind, id: string) =>
  command(db, "complaint_subject", key, { task_id: taskId, kind, id }, async (c) => {
    await c.query(`select complaint_subject_set($1, $2, $3, $4)`, [key, taskId, kind, id]);
    return null;
  });

export type ContactInput = { channel: ContactChannel; reached: boolean; better?: "ya" | "belum"; note?: string; nextOn?: string };
export function addComplaintContact(db: pg.ClientBase, key: string, taskId: string, i: ContactInput) {
  const p = { channel: i.channel, reached: i.reached, ...(i.better ? { better: i.better } : {}), ...(i.note?.trim() ? { note: i.note.trim() } : {}), ...(i.nextOn ? { next_on: i.nextOn } : {}) };
  return command(db, "complaint_contact", key, { task_id: taskId, contact: p }, async (c) => {
    await c.query(`select complaint_contact_add($1, $2, $3::jsonb)`, [key, taskId, JSON.stringify(p)]);
    return null;
  });
}

export type CloseInput = { outcome: Outcome | null; note: string; seen?: Triage; better: "ya" | "belum" | "tidak_terhubung"; channel?: "telepon" | "whatsapp" | "datang"; nextOn?: string };
/** False: the patient is not better, so the complaint stays open with the next day. */
export const closeComplaint = (db: pg.ClientBase, key: string, taskId: string, i: CloseInput): Promise<boolean> =>
  command(db, "complaint_close", key, { task_id: taskId, outcome: i.outcome, note: i.note, seen: i.seen ?? null, better: i.better, channel: i.channel ?? null, next_on: i.nextOn ?? null }, async (c) =>
    (await c.query(`select complaint_close($1, $2, $3, $4, $5, $6, $7, $8::date) r`, [key, taskId, i.outcome, i.note, i.seen ?? null, i.better, i.channel ?? null, i.nextOn ?? null])).rows[0].r as boolean);

const place = (tenantId: string, key: string) => `tenants/${tenantId}/complaint-photos/${key}`;
export type PhotoInput = { bytes: Buffer; area: "face" | "body"; messageId?: string };
export async function addComplaintPhoto(db: pg.ClientBase, key: string, taskId: string, i: PhotoInput): Promise<string> {
  const type = i.bytes.length > 0 && i.bytes.length <= 5_242_880 ? sniff(i.bytes)?.contentType : undefined;
  if (!type || type === "application/pdf") throw new ComplaintError("ERR_INVALID_INPUT", "photo_type");
  if (hasExif(i.bytes)) throw new ComplaintError("ERR_INVALID_INPUT", "exif"); // the place and device of the phone never come in
  if (cutOff(i.bytes)) throw new ComplaintError("ERR_INVALID_INPUT", "photo_cut");
  const digest = createHash("sha256").update(i.bytes).digest("hex");
  return command(db, "complaint_photo", key, { task_id: taskId, area: i.area, message_id: i.messageId ?? null, digest }, async (c) => {
    const tenantId = (await c.query(`select app_tenant_id() t`)).rows[0].t as string;
    const sealed = sealObject(requireKekRing(), place(tenantId, key), i.bytes);
    return (await c.query(`select complaint_photo_add($1, $2, $3, $4, $5, $6, $7) r`, [key, taskId, i.messageId ?? null, i.area, type, i.bytes.length, sealed])).rows[0].r as string;
  });
}
export async function openComplaintPhoto(db: pg.ClientBase, photoId: string): Promise<{ contentType: string; bytes: Buffer }> {
  const r = (await call(() => db.query(`select content_type, sealed, seal_key, app_tenant_id() t from complaint_photo_open($1)`, [photoId]))).rows[0] as
    { content_type: string; sealed: Buffer; seal_key: string; t: string } | undefined;
  if (!r) throw new ComplaintError("ERR_NOT_FOUND", "photo");
  return { contentType: r.content_type, bytes: openObject(requireKekRing(), place(r.t, r.seal_key), r.sealed) };
}
export const removeComplaintPhoto = (db: pg.ClientBase, key: string, photoId: string, reason: string) =>
  command(db, "complaint_photo_remove", key, { photo_id: photoId, reason }, async (c) => {
    await c.query(`select complaint_photo_remove($1, $2)`, [photoId, reason]);
    return null;
  });
/** Photos in this patient's chats that may be put on the complaint; empty for who does not read Pesan. */
export const complaintChatPhotos = async (db: pg.ClientBase, taskId: string) =>
  (await call(() => db.query(`select id, to_json(at) #>> '{}' as at from complaint_chat_photos($1)`, [taskId]))).rows as { id: string; at: string }[];

export type ContactDue = { id: string; kind: "klinis" | "layanan"; patient_name: string; patient_mrn: string; branch_name: string; next_on: string; by_name: string; days: number; opens: boolean };
/** Open complaints with a day to call, the oldest first. days < 0: late. */
export const contactsDue = (db: pg.ClientBase) => call(async () => (await db.query(`select complaint_contacts_due() r`)).rows[0].r as ContactDue[]);

/** Which of these patients has an open complaint; the value is a complaint this person may open, or null. */
export async function openComplaintMarks(db: pg.ClientBase, patientIds: readonly string[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(patientIds)].slice(0, 500);
  if (ids.length === 0) return new Map();
  const rows = (await call(() => db.query(`select patient_id, open_id from complaint_open_marks($1::uuid[])`, [ids]))).rows as { patient_id: string; open_id: string | null }[];
  return new Map(rows.map((r) => [r.patient_id, r.open_id]));
}

/** The open complaint of a patient on the profile (0596). `id`: this person may open it; `work`: who handles it and until when, only for whoever may read it. */
export const openComplaintHandler = (db: pg.ClientBase, patientId: string) =>
  call(async () => (await db.query(`select patient_open_complaint($1) as r`, [patientId])).rows[0].r as { id: string | null; work: { by: string | null; due: string } | null } | null);

export type Recap = { month: string; total: number; klinis: number; open: number; unnamed: number;
  rows: { what: SubjectKind; item_id: string; name: string; complaints: number; open: number; done: number; batches: { item: string; batch_no: string; complaints: number }[] }[] };
export const complaintRecap = (db: pg.ClientBase, month: string, branchId: string | null) =>
  call(async () => (await db.query(`select complaint_recap($1::date, $2) r`, [`${month}-01`, branchId])).rows[0].r as Recap);

/** Once a day: who planned a call is reminded on the day, the manager and the responsible doctor from the day after. */
export const runComplaintContactScan = (worker: pg.Pool | pg.ClientBase, today?: string) =>
  countEachTenant(worker, "clinical.complaint_contacts", `select complaint_contact_scan_tenant($1, $2::date) as n`, today ?? null);
