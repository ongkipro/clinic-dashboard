// VF-2 (PR-43; migration 0494): a complaint is followed until the patient is content. "Belum" never closes it, by no way; the manager sees a call that was missed, also
// of a clinical complaint, without its words; photos stay with who may open clinical photos; the flag beside a patient says only that there is one; the month counts
// per treatment, product and batch; another clinic sees and changes nothing; a double press writes once.
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, callDay } from "../../src/app/(app)/keluhan/labels";
import { share } from "../../src/app/(app)/keluhan/rekap/text";
import { flagComplaint, getComplaint, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints";
import {
  addComplaintContact, addComplaintPhoto, type CloseInput, closeComplaint, complaintChatPhotos, complaintRecap, contactsDue, followedComplaint, openComplaintMarks, openComplaintPhoto,
  removeComplaintPhoto, runComplaintContactScan, setComplaintSubject,
} from "../../src/modules/clinical/complaints/followed";
import { setKekRingForTests } from "../../src/lib/keys/runtime";
import { arrivalFacts } from "../../src/modules/visits/visits";
import { grantPhotoConsent } from "../support/photo-consent";
import { key, type P, roomWorld, why, type World } from "../treatment/room-world";
import { png } from "./media-world";

let w: World;
let CS: P;
let today: string;
beforeAll(async () => {
  w = await roomWorld();
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 6)]]) });
  CS = await w.person(w.A, "central_cs");
  today = (await w.h.admin.query(`select to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM-DD') d`)).rows[0].d as string;
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await w?.close(); });

/** Statements as a restore would run them: no trigger, no foreign key. */
async function raw<R>(fn: (c: pg.PoolClient) => Promise<R>): Promise<R> {
  const c = await w.h.admin.query("set session_replication_role = replica").then(() => w.h.admin as unknown as pg.PoolClient);
  try { return await fn(c); } finally { await w.h.admin.query("set session_replication_role = origin"); }
}
async function complaint(by: P, o: { kind?: "klinis" | "layanan"; pid?: string } = {}) {
  if (o.pid) { // a patient whose visit is still open: reported without one
    const pid = o.pid;
    return { pid, visit: "", ...(await w.as(by, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", triage: "hijau", source: "staff_flag", summary: "Perih rahasia di pipi" }))) };
  }
  const pid = await w.patient();
  const visit = (await w.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, pid, w.FO.staffId])).rows[0].id as string;
  const { taskId } = await w.as(by, (db) => flagComplaint(db, key(), o.kind === "layanan"
    ? { patientId: pid, visitId: visit, kind: "layanan", category: "lainnya", source: "visit_note", summary: "Menunggu terlalu lama" }
    : { patientId: pid, visitId: visit, kind: "klinis", triage: "hijau", source: "visit_note", summary: "Perih rahasia di pipi" }));
  return { taskId, pid, visit };
}
const close = (p: P, task: string, i: Partial<CloseInput>, k = key()) => w.as(p, (db) => closeComplaint(db, k, task, { outcome: "edukasi", note: "Sudah dijelaskan", better: "ya", channel: "telepon", seen: "hijau", ...i }));
const state = async (task: string) => (await w.h.admin.query(`select state from complaint_tasks where id = $1`, [task])).rows[0].state as string;
const contacts = async (task: string) => (await w.h.admin.query(`select channel, reached, better, next_on::text from complaint_contacts where task_id = $1 order by created_at`, [task])).rows;
const read = (p: P, task: string) => w.as(p, (db) => followedComplaint(db, task));

describe("closing asks the patient", () => {
  it("belum writes the answer and the next day and leaves it open; ya closes it; the same press twice writes once", async () => {
    const { taskId } = await complaint(w.FO);
    const k = key();
    expect(await close(w.DOC, taskId, { better: "belum", note: "Masih merah", nextOn: addDays(today, 2) }, k)).toBe(false);
    expect(await close(w.DOC, taskId, { better: "belum", note: "Masih merah", nextOn: addDays(today, 2) }, k)).toBe(false);
    expect(await state(taskId)).toBe("open");
    expect(await contacts(taskId)).toEqual([{ channel: "telepon", reached: true, better: "belum", next_on: addDays(today, 2) }]);
    // no other way closes it while the last answer is "belum": not the older command, not a plain statement
    expect(await why(w.as(w.DOC, (db) => resolveComplaint(db, key(), taskId, "edukasi", "Ditutup lewat jalan lama")))).toBe("ERR_VERSION_CONFLICT:not_better");
    expect(await why(close(w.DOC, taskId, { better: "tidak_terhubung", channel: undefined }))).toBe("ERR_VERSION_CONFLICT:two_tries_first");
    expect(await close(w.DOC, taskId, {})).toBe(true);
    expect(await state(taskId)).toBe("resolved");
    expect((await contacts(taskId)).at(-1)).toMatchObject({ better: "ya" });
    expect(await why(w.as(w.DOC, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: true })))).toBe("ERR_VERSION_CONFLICT:resolved");
  });
  it("without the answer, without a next day, with a day gone by: refused and nothing is written", async () => {
    const { taskId } = await complaint(w.FO);
    expect(await why(close(w.DOC, taskId, { better: "" as never }))).toBe("ERR_INVALID_INPUT:better_required");
    expect(await why(close(w.DOC, taskId, { better: "belum" }))).toBe("ERR_INVALID_INPUT:next_on_required");
    expect(await why(close(w.DOC, taskId, { better: "belum", nextOn: addDays(today, -1) }))).toBe("ERR_INVALID_INPUT:next_on");
    expect(await why(w.as(w.FO, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: false })))).toBe("ERR_INVALID_INPUT:next_on_required");
    expect(await contacts(taskId)).toEqual([]);
  });
  it("a patient who cannot be reached: closed after two tries in a row, not after one", async () => {
    const { taskId } = await complaint(w.FO);
    const miss = () => w.as(w.FO, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: false, nextOn: today }));
    await miss();
    expect(await why(close(w.NUR, taskId, { better: "tidak_terhubung", channel: undefined }))).toBe("ERR_VERSION_CONFLICT:two_tries_first");
    await miss();
    expect((await read(w.NUR, taskId)).unreached).toBe(2);
    expect(await close(w.NUR, taskId, { better: "tidak_terhubung", channel: undefined })).toBe(true);
  });
  it("the rules of who closes stay: a yellow complaint waits for the doctor, a closing refused writes no answer; who only reported it closes nothing", async () => {
    const pid = await w.patient();
    const { taskId } = await w.as(w.FO, (db) => flagComplaint(db, key(), { patientId: pid, kind: "klinis", triage: "kuning", source: "staff_flag", summary: "Lepuh kecil" }));
    expect(await why(close(w.NUR, taskId, { seen: "kuning" }))).toBe("ERR_FORBIDDEN:doctor_looks_first");
    expect(await contacts(taskId)).toEqual([]);
    expect((await why(close(w.FO, taskId, { seen: "kuning" }))).split(":")[0]).toBe("ERR_NOT_FOUND");
    expect((await why(close(w.MGR, taskId, { seen: "kuning" }))).split(":")[0]).toBe("ERR_NOT_FOUND");
  });
  it("a service complaint asks the same", async () => {
    const { taskId } = await complaint(w.FO, { kind: "layanan" });
    expect(await close(w.MGR, taskId, { outcome: "penjelasan", better: "belum", nextOn: today, seen: undefined })).toBe(false);
    expect(await close(w.MGR, taskId, { outcome: "penjelasan", seen: undefined })).toBe(true);
  });
});

describe("who sees what", () => {
  it("who reported it sees dates and callers, not the note, the answer or a photo; writes a contact of their own; another cashier sees nothing", async () => {
    const { taskId } = await complaint(w.FO);
    await w.as(w.DOC, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: true, better: "belum", note: "Eritema rahasia", nextOn: today }));
    const fo = await read(w.FO, taskId);
    expect(fo.contacts).toHaveLength(1);
    expect(fo.contacts[0]).not.toHaveProperty("note");
    expect(fo.contacts[0]).not.toHaveProperty("better");
    expect(JSON.stringify(fo)).not.toContain("rahasia");
    await w.as(w.FO, (db) => addComplaintContact(db, key(), taskId, { channel: "whatsapp", reached: true, note: "Minta sore", nextOn: today }));
    expect((await read(w.FO, taskId)).contacts[0].note).toBe("Minta sore");
    expect((await read(w.DOC, taskId)).contacts.map((c) => c.note)).toEqual(["Minta sore", "Eritema rahasia"]);
    expect((await why(read(w.BC, taskId))).split(":")[0]).toBe("ERR_NOT_FOUND");
    expect((await why(read(w.TH, taskId))).split(":")[0]).toBe("ERR_FORBIDDEN");
    expect((await why(read(w.BDOC, taskId))).split(":")[0]).toBe("ERR_NOT_FOUND");
  });
  it("a missed call: the manager reads it by name without opening it, the worker tells them once, and the next line in the log takes it away", async () => {
    const { taskId } = await complaint(w.FO);
    await w.as(w.FO, (db) => addComplaintContact(db, key(), taskId, { channel: "rencana", reached: false, nextOn: today }));
    const mine = (p: P) => w.as(p, contactsDue).then((l) => l.find((x) => x.id === taskId));
    expect(await mine(w.MGR)).toMatchObject({ days: 0, opens: false, kind: "klinis" });
    expect(JSON.stringify(await mine(w.MGR))).not.toContain("rahasia");
    expect(await mine(w.FO)).toMatchObject({ opens: true });
    expect(await mine(w.BC)).toBeUndefined();
    expect(await mine(w.BDOC)).toBeUndefined();
    expect(await mine(w.FO2)).toBeUndefined();
    const notes = async () => (await w.h.admin.query(`select type, recipient_role, recipient_staff_id, settled_at is not null as gone from notifications where subject_id = $1 and type like 'complaint_contact%' order by created_at, recipient_role`, [taskId])).rows;
    await runComplaintContactScan(w.app, today);
    await runComplaintContactScan(w.app, today);
    expect(await notes()).toEqual([{ type: "complaint_contact_due", recipient_role: null, recipient_staff_id: w.FO.staffId, gone: false }]);
    await runComplaintContactScan(w.app, addDays(today, 1));
    await runComplaintContactScan(w.app, addDays(today, 1));
    expect((await notes()).map((n) => n.recipient_role ?? n.type)).toEqual(["complaint_contact_due", "facility_head", "manager"]);
    await w.as(w.FO, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: true }));
    expect((await notes()).every((n) => n.gone)).toBe(true);
    expect(await mine(w.MGR)).toBeUndefined();
  });
  it("the flag beside the patient: for who receives and treats, at every branch, only that there is one; gone when it is closed", async () => {
    const { taskId, pid } = await complaint(w.FO);
    const mark = (p: P) => w.as(p, (db) => openComplaintMarks(db, [pid])).then((m) => (m.has(pid) ? m.get(pid) : "none"));
    expect(await mark(w.FO)).toBe(taskId);
    expect(await mark(w.DOC)).toBe(taskId);
    expect(await mark(w.BC)).toBeNull();
    expect(await mark(w.TH)).toBeNull();
    expect(await mark(w.FO2)).toBeNull();
    expect(await mark(w.BDOC)).toBe("none");
    expect((await w.as(w.FO, (db) => arrivalFacts(db, w.A.b1))).complaints[pid]).toBe(taskId);
    await close(w.DOC, taskId, {});
    expect(await mark(w.FO)).toBe("none");
  });
});

describe("photos under the present photo rights", () => {
  it("needs the consent; BC, doctor and nurse take them; only who may open clinical photos opens one, and each opening is written down", async () => {
    const { taskId, pid } = await complaint(w.BC);
    const add = (p: P, o: Partial<{ bytes: Buffer; area: "face" | "body"; messageId: string }> = {}, k = key()) => w.as(p, (db) => addComplaintPhoto(db, k, taskId, { bytes: png(40, 30), area: "face", ...o }));
    expect(await why(add(w.NUR))).toBe("ERR_FORBIDDEN:no_photo_consent");
    await grantPhotoConsent(w.h.admin, w.A.tenantId, pid);
    const k = key();
    const id = await add(w.BC, {}, k);
    expect(await add(w.BC, {}, k)).toBe(id);
    expect(await why(add(w.BC, { area: "body" }))).toBe("ERR_FORBIDDEN:bc_face_only");
    expect(await why(add(w.PH))).toBe("ERR_FORBIDDEN:role may not take photos");
    expect(await why(add(w.NUR, { bytes: Buffer.from("%PDF-1.4 x") }))).toBe("ERR_INVALID_INPUT:photo_type");
    const open = (p: P) => w.as(p, (db) => openComplaintPhoto(db, id));
    expect((await open(w.DOC)).bytes.equals(png(40, 30))).toBe(true);
    expect((await open(w.BC)).contentType).toBe("image/png");
    for (const p of [w.PH, w.TH, w.MGR, w.FO, w.OWN, w.BDOC, w.DOC2]) expect(await why(open(p)), p.role).not.toBe("ok");
    expect((await read(w.PH, taskId))).toMatchObject({ photo_count: 1, photos: [], photo_reader: false });
    expect((await w.h.admin.query(`select count(*)::int n from audit_events where object_kind = 'complaint_photo' and object_id = $1 and action = 'clinical_read'`, [id])).rows[0].n).toBe(2);
    expect((await w.h.admin.query(`select position(encode($2, 'hex') in encode(sealed, 'hex')) p from complaint_photos where id = $1`, [id, png(40, 30)])).rows[0].p).toBe(0);
    expect(await why(w.as(w.NUR, (db) => removeComplaintPhoto(db, key(), id, "Foto orang lain")))).toBe("ERR_FORBIDDEN:not your photo");
    await w.as(w.BC, (db) => removeComplaintPhoto(db, key(), id, "Foto orang lain"));
    expect((await why(open(w.DOC))).split(":")[0]).toBe("ERR_NOT_FOUND");
    expect((await read(w.DOC, taskId)).photo_count).toBe(0);
    await expect(w.h.admin.query(`delete from complaint_photos where id = $1`, [id])).rejects.toThrow(/never deleted/);
  });
  it("from the chat of this patient only, by who reads that chat; the same photo once", async () => {
    const { taskId, pid } = await complaint(CS).catch(async () => { const p = await w.patient(); return { pid: p, visit: "", ...(await w.as(CS, (db) => flagComplaint(db, key(), { patientId: p, kind: "klinis", triage: "hijau", source: "staff_flag", summary: "Perih", branchId: w.A.b1 }))) }; });
    await grantPhotoConsent(w.h.admin, w.A.tenantId, pid);
    const chat = (patient: string) => raw(async (c) => {
      const conv = (await c.query(`insert into conversations (tenant_id, waba_id, wa_number_id, branch_id, contact_wa_id, patient_id) values ($1, gen_random_uuid(), gen_random_uuid(), $2, '6281' || floor(random() * 1e8)::text, $3) returning id`, [w.A.tenantId, w.A.b1, patient])).rows[0].id;
      return (await c.query(`insert into messages (tenant_id, conversation_id, direction, sent_via, kind, media_meta_id, media_mime_type, provider_message_id, status, provider_at) values ($1, $2, 'in', 'cloud_api', 'media', 'm1', 'image/jpeg', 'wamid.' || gen_random_uuid(), 'received', now()) returning id`, [w.A.tenantId, conv])).rows[0].id as string;
    });
    const mine = await chat(pid);
    const other = await chat(await w.patient());
    expect((await w.as(CS, (db) => complaintChatPhotos(db, taskId))).map((x) => x.id)).toEqual([mine]);
    expect(await w.as(w.DOC, (db) => complaintChatPhotos(db, taskId))).toEqual([]);
    const add = (p: P, messageId?: string) => why(w.as(p, (db) => addComplaintPhoto(db, key(), taskId, { bytes: png(50, 40), area: "face", messageId })));
    expect(await add(CS)).toBe("ERR_FORBIDDEN:role may not take photos");
    expect(await add(CS, other)).toBe("ERR_NOT_FOUND:message not found");
    expect(await add(CS, mine)).toBe("ok");
    expect(await add(CS, mine)).toBe("ERR_VERSION_CONFLICT:photo_there");
    expect(await w.as(CS, (db) => complaintChatPhotos(db, taskId))).toEqual([]);
    expect((await read(w.DOC, taskId)).photos).toMatchObject([{ from_chat: true }]);
  });
});

describe("what it is about, and the count of the month", () => {
  it("only the patient's own finished treatment or handed product; the cashier names it, the batch is for the handlers; counted per treatment, product and batch", async () => {
    const r = await w.ready([w.facial]);
    const exec = await w.start(w.TH, r.visit, r.items[0]);
    const { taskId } = await complaint(w.FO, { pid: r.pid });
    const exId = (await w.h.admin.query(`select id from treatment_executions where visit_id = $1`, [r.visit])).rows[0].id as string;
    expect(await why(w.as(w.FO, (db) => setComplaintSubject(db, key(), taskId, "tindakan", exId)))).toBe("ERR_NOT_FOUND:subject not found"); // still running
    await w.finish(w.TH, typeof exec === "string" ? exec : exId);
    expect((await read(w.FO, taskId)).options).toMatchObject([{ kind: "tindakan", id: exId, name: "Facial Dasar" }]);
    await w.as(w.FO, (db) => setComplaintSubject(db, key(), taskId, "tindakan", exId));
    // a handed cream with its batch
    const item = (await w.h.admin.query(`select item_id from catalog_versions where id = $1`, [w.facial2])).rows[0].item_id as string;
    const disp = await raw(async (c) => {
      await c.query(`alter table dispensings disable trigger dispensings_guard`); // the handover itself is tested in tests/pharmacy
      const si = (await c.query(`insert into stock_items (tenant_id, catalog_item_id, unit, created_by, updated_by) values ($1, $2, 'pcs', $3, $3) returning id`, [w.A.tenantId, item, w.PH.staffId])).rows[0].id;
      const b = (await c.query(`insert into stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity) values ($1, $2, $3, 'KRIM-77', '2099-01-01', 0) returning id`, [w.A.tenantId, w.A.b1, si])).rows[0].id;
      const d = (await c.query(`insert into dispensings (tenant_id, branch_id, visit_id, patient_id, selection_item_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
        values ($1, $2, $3, $6, gen_random_uuid(), $4, 1, 'handed', now(), $5, 'prep-0001', gen_random_uuid(), now(), $5, 'hand-0001', '{}') returning id`, [w.A.tenantId, w.A.b1, r.visit, si, w.PH.staffId, r.pid])).rows[0].id as string;
      await c.query(`insert into dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity) values ($1, $2, $3, $4, 1)`, [w.A.tenantId, w.A.b1, d, b]);
      await c.query(`alter table dispensings enable always trigger dispensings_guard`);
      return d;
    });
    const second = await complaint(w.FO, { pid: r.pid });
    await w.as(w.DOC, (db) => setComplaintSubject(db, key(), second.taskId, "produk", disp));
    expect((await read(w.DOC, second.taskId)).subject).toMatchObject({ kind: "produk", batches: [{ batch_no: "KRIM-77" }] });
    expect((await read(w.FO, second.taskId)).subject).toMatchObject({ batches: [] });
    // of another patient: not there
    const third = await complaint(w.FO);
    expect(await why(w.as(w.DOC, (db) => setComplaintSubject(db, key(), third.taskId, "produk", disp)))).toBe("ERR_NOT_FOUND:subject not found");
    const recap = await w.as(w.MGR, (db) => complaintRecap(db, today.slice(0, 7), null));
    expect(recap.rows.find((x) => x.what === "tindakan")).toMatchObject({ name: "Facial Dasar", complaints: 1, open: 1, batches: [] });
    expect(recap.rows.find((x) => x.what === "tindakan")!.done).toBeGreaterThanOrEqual(1);
    expect(recap.rows.find((x) => x.what === "produk")).toMatchObject({ complaints: 1, done: 1, batches: [{ batch_no: "KRIM-77", complaints: 1 }] });
    expect(JSON.stringify(recap)).not.toMatch(/Pasien|rahasia/);
    expect(recap.unnamed).toBe(recap.total - 2);
    expect((await why(w.as(w.FO, (db) => complaintRecap(db, today.slice(0, 7), null)))).split(":")[0]).toBe("ERR_FORBIDDEN");
    expect((await why(w.as(w.MGR, (db) => complaintRecap(db, today.slice(0, 7), w.A.b2)))).split(":")[0]).toBe("ERR_NOT_FOUND");
    expect((await why(w.as(w.OWN, (db) => complaintRecap(db, today.slice(0, 7), w.B.b1)))).split(":")[0]).toBe("ERR_NOT_FOUND");
  });
});

describe("another clinic, and the words", () => {
  it("reads and writes nothing of this clinic", async () => {
    const { taskId } = await complaint(w.FO);
    await w.as(w.DOC, (db) => takeComplaint(db, key(), taskId));
    for (const x of [
      () => w.as(w.BDOC, (db) => addComplaintContact(db, key(), taskId, { channel: "telepon", reached: true })), () => close(w.BDOC, taskId, {}), () => w.as(w.BDOC, (db) => complaintChatPhotos(db, taskId)),
      () => w.as(w.BDOC, (db) => addComplaintPhoto(db, key(), taskId, { bytes: png(20, 20), area: "face" })), () => w.as(w.BDOC, (db) => setComplaintSubject(db, key(), taskId, "tindakan", key())),
    ]) expect((await why(x())).split(":")[0]).toBe("ERR_NOT_FOUND");
    for (const t of ["complaint_subjects", "complaint_contacts", "complaint_photos"]) expect((await w.as(w.DOC, (db) => db.query(`select count(*)::int n from ${t}`).catch(() => ({ rows: [{ n: 0 }] })))).rows[0].n).toBe(0);
    expect((await w.as(w.DOC, (db) => getComplaint(db, taskId))).state).toBe("in_progress");
  });
  it("days and parts in words", () => {
    expect([callDay(0), callDay(1), callDay(3), callDay(-2)]).toEqual(["hari ini", "besok", "3 hari lagi", "lewat 2 hari"]);
    const row = { what: "produk" as const, item_id: "", name: "", open: 0, batches: [] };
    expect([share({ ...row, complaints: 1, done: 40 }), share({ ...row, complaints: 2, done: 1 })]).toEqual(["2,5%", "-"]);
  });
});
