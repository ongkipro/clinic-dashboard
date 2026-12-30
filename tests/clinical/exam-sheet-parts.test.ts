// The clinical lists and the examination sheet after the look of 25 December 2026 (AU-clinical-2, 3, 5, 6, 7, 8, 16; 0583): closing a visit ends its waiting
// requests and tells who asked; "nobody asked", "does not know" and "none" are three answers; the lists say what the patient came for; one Simpan stores the
// examination and the safety answers, both or neither; "Semua Benar" marks every fact or none. Through the server actions against a real database. Synthetic data.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ rc: null as unknown, pool: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({ refresh() {} }), usePathname: () => "/pemeriksaan", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => io.pool }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({}) }));

const { ownRequests } = await import("../../src/modules/approvals/own-requests");
const { addPlanItem, createPlan, examQueue, examSheet, handOverExam, openExam, saveExam, visitCameFor } = await import("../../src/modules/clinical/exam/exam");
const { allergyAnswers, NO_ALLERGY, openIntake, queue: bcQueue, saveIntake, sendIntake } = await import("../../src/modules/clinical/intake/intake");
const { signRecord } = await import("../../src/modules/clinical/records/records");
const { cancelRequest, createRequest, decideRequest, getRequest } = await import("../../src/modules/clinical/requests/requests");
const { list: notifications } = await import("../../src/modules/notifications/notifications");
const { renderedContext } = await import("../../src/modules/org/context/context");
const { resolveContext } = await import("../../src/modules/org/identity");
const { checkIn, closeVisit, closingOpen } = await import("../../src/modules/visits/visits");
const { walkIn } = await import("../../src/modules/visits/queue/queue");
const { saveAction, verifyAllAction } = await import("../../src/app/(app)/pemeriksaan/actions");
const { DRAFT_STOPPED, STALE_VERSION } = await import("../../src/app/(app)/pemeriksaan/labels");
const { ANSWERS_COPY } = await import("../../src/app/(app)/pemeriksaan/safety-answers");
const { conditionFrom, planTitle } = await import("../../src/app/(app)/pemeriksaan/plan-name");
const { cameFor } = await import("../../src/app/(app)/pemeriksaan/came-for");
const { SheetParts } = await import("../../src/app/(app)/pemeriksaan/parts");
const { SoapForm, VerifyAll } = await import("../../src/app/(app)/pemeriksaan/forms");
const { ClosingNote } = await import("../../src/app/(app)/hari-ini/closing-note");
const { code, key, packageWorld, why } = await import("../packages/package-world");
const { stepUpForTests } = await import("../support/step-up");
type W = Awaited<ReturnType<typeof packageWorld>>;
type P = W["DOC"];

let w: W; let RO: P; let DOC1: P; let DOCX: P; let DOCB2: P; let BDOC: P; let TH: P;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  DOC1 = { ...w.DOC, branch: w.A.b1 };
  DOCX = await w.person(w.A, "doctor", w.A.b1);
  DOCB2 = await w.person(w.A, "doctor", w.A.b2);
  RO = await w.person(w.A, "records_officer", w.A.b1);
  TH = await w.person(w.A, "therapist", w.A.b1);
  BDOC = await w.person(w.B, "doctor", w.B.b1);
}, 300_000);
afterAll(async () => { await w?.close(); });

async function examined(name: string) {
  const pid = await w.patient(w.A, w.A.b1, name);
  const v = await w.visit(pid, w.A.b1);
  const { examId } = await w.as(DOC1, (db) => openExam(db, key(), v));
  return { pid, v, examId };
}
const seenOf = async (v: string) => (await w.as(DOC1, (db) => examSheet(db, v))).examination!.updated_at;
async function post(p: P, action: typeof saveAction, x: { v: string; examId: string }, fields: [string, string][], k: string = key(), opts?: { noSeen?: boolean }) {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context } };
  const c = renderedContext(context);
  const f = new FormData();
  const extra: [string, string][] = action === saveAction && !opts?.noSeen && !fields.some(([n]) => n === "seen") ? [["seen", await seenOf(x.v)]] : [];
  for (const [n, val] of [["ctx_t", c.t], ["ctx_r", c.r], ["ctx_b", c.b ?? ""], ["key", k], ["visit", x.v], ["exam", x.examId], ...extra, ...fields]) f.append(n, val);
  return action({}, f);
}

describe("AU-clinical-2: closing a visit ends what still waits", () => {
  const ask = (p: P, v: string, planId: string, reason: string, versionId = w.laserV) =>
    w.as(p, (db) => createRequest(db, key(), v, { kind: "addition", planId, catalogVersionId: versionId, stage: 2, qty: 1, reason }));
  async function waiting(name: string) {
    const x = await examined(name);
    const { planId } = await w.as(DOC1, (db) => createPlan(db, key(), x.examId, "Program Uji", "Kondisi uji"));
    await w.as(DOC1, (db) => addPlanItem(db, key(), x.examId, planId, { stage: 1, catalog_version_id: w.facialV, qty: 1 }));
    await w.as(DOC1, (db) => signRecord(db, key(), x.examId, stepUpForTests()));
    return { ...x, planId };
  }
  const news = async (p: P, id: string) => (await w.as(p, (db) => notifications(db, {}))).filter((n) => n.subjectId === id && n.type === "request_ended");

  it("the closing question names it, the close ends it with its reason, and the nurse who asked is told once", async () => {
    const x = await waiting("Pasien Permintaan Terbuka");
    const { requestId } = await ask(w.NUR, x.v, x.planId, "Alasan rahasia");
    const nurse = (await q(`select display_name n from staff where id = $1`, [w.NUR.staffId]))[0].n as string;
    const open = await w.as(w.FO, (db) => closingOpen(db, x.v));
    expect(open.requests).toEqual([{ kind: "addition", by: nurse, item: "Laser Paket" }]);
    const note = renderToStaticMarkup(createElement(ClosingNote, { reading: false, open }));
    expect(note).toContain(`Laser Paket dari ${nurse}`);
    expect(note).not.toContain("rahasia");
    const k = key();
    await w.as(w.FO, (db) => closeVisit(db, k, x.v));
    await w.as(w.FO, (db) => closeVisit(db, k, x.v)); // the double press
    expect(await w.as(w.NUR, (db) => getRequest(db, requestId))).toMatchObject({ state: "cancelled" });
    expect(await q(`select state, ended_with_visit, decided_by, added_item_id from clinical_requests where id = $1`, [requestId])).toEqual([{ state: "cancelled", ended_with_visit: true, decided_by: null, added_item_id: null }]);
    expect((await w.as(w.NUR, (db) => ownRequests(db))).rows.find((r) => r.id === requestId)).toMatchObject({ state: "cancelled", decisionReason: "Kunjungan ditutup" });
    expect(await news(w.NUR, requestId)).toHaveLength(1);
    expect(JSON.stringify(await q(`select * from domain_events where aggregate_id = $1`, [requestId]))).not.toMatch(/rahasia/);
    expect(await why(w.as(DOC1, (db) => decideRequest(db, key(), requestId, true, null)))).toMatch(/decided/);
  }, 60_000);

  it("decided requests stay as they were, and one the asker withdrew does not say the visit ended it", async () => {
    const x = await waiting("Pasien Sudah Diputus");
    const yes = await ask(w.NUR, x.v, x.planId, "Alasan satu");
    await w.as(DOC1, (db) => decideRequest(db, key(), yes.requestId, true, null));
    const no = await ask(w.NUR, x.v, x.planId, "Alasan dua", w.facialV);
    await w.as(DOC1, (db) => decideRequest(db, key(), no.requestId, false, "Belum perlu"));
    const back = await ask(TH, x.v, x.planId, "Alasan tiga", w.facialV);
    await w.as(TH, (db) => cancelRequest(db, key(), back.requestId));
    const read = () => q(`select * from clinical_requests where visit_id = $1 order by id`, [x.v]);
    const before = await read();
    expect((await w.as(w.FO, (db) => closingOpen(db, x.v))).requests).toEqual([]);
    await w.as(w.FO, (db) => closeVisit(db, key(), x.v));
    expect(await read()).toEqual(before);
    expect(before.map((r) => r.ended_with_visit)).toEqual([false, false, false]);
    for (const id of [yes.requestId, no.requestId, back.requestId]) expect([...await news(w.NUR, id), ...await news(TH, id)]).toEqual([]);
  }, 60_000);

  it("another branch, another clinic and a role that may not close cannot end it", async () => {
    const x = await waiting("Pasien Tetap Menunggu");
    const { requestId } = await ask(w.NUR, x.v, x.planId, "Alasan uji");
    for (const p of [w.FO2, w.BMGR, w.BC]) expect(await code(w.as(p, (db) => closeVisit(db, key(), x.v))), p.role).not.toBe("ok");
    expect((await w.as(w.NUR, (db) => getRequest(db, requestId))).state).toBe("pending");
    // the mark is the database's own: the application cannot set it on a request of an open visit
    expect(await code(w.as(w.NUR, (db) => db.query(`update clinical_requests set state = 'cancelled', ended_with_visit = true where id = $1`, [requestId])))).not.toBe("ok");
  }, 60_000);
});

describe("AU-clinical-3: three answers to the allergy question", () => {
  const said = (p: P, ids: string[]) => w.as(p, (db) => allergyAnswers(db, ids));
  async function answered(name: string, value: string | null) {
    const pid = await w.patient(w.A, w.A.b1, name);
    const v = await w.visit(pid, w.A.b1);
    if (value) {
      const { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), v));
      await w.as(w.BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol", facts: [{ kind: "allergy", value }] }));
      await w.as(w.BC, (db) => sendIntake(db, key(), intakeId));
    }
    return { pid, v };
  }
  it("nobody asked, does not know, none, and recorded; the doctor's own answer on the sheet counts", async () => {
    const [ask, unknown, none, has] = [await answered("Pasien Belum", null), await answered("Pasien Ragu", "Tidak tahu"), await answered("Pasien Tanpa", NO_ALLERGY), await answered("Pasien Alergi", "Penisilin")];
    const m = await said(DOC1, [ask.pid, unknown.pid, none.pid, has.pid]);
    expect([ask, unknown, none, has].map((x) => m.get(x.pid))).toEqual(["ask", "unknown", "none", "recorded"]);
    const { examId } = await w.as(DOC1, (db) => openExam(db, key(), ask.v));
    expect(await post(DOC1, saveAction, { v: ask.v, examId }, [["subjective", "Kontrol"], ["a_allergy", "no"], ["answers_shown", "{}"]])).toMatchObject({ ok: "Pemeriksaan tersimpan." });
    expect((await said(w.NUR, [ask.pid])).get(ask.pid)).toBe("none");
  }, 60_000);
  it("roles without clinical reading are refused; a patient of another branch or clinic is left out", async () => {
    const { pid } = await answered("Pasien Satu Cabang", null);
    for (const p of [w.FO, w.MGR, w.OWN, w.FIN, w.AU]) expect(await code(said(p, [pid])), p.role).toBe("ERR_FORBIDDEN");
    for (const p of [DOC1, w.BC, w.NUR, w.PH, w.FH, RO, TH]) expect((await said(p, [pid])).get(pid), p.role).toBe("ask");
    for (const p of [DOCB2, BDOC]) expect((await said(p, [pid])).size).toBe(0);
    expect(await code(w.as(DOC1, (db) => db.query(`select patient_allergy_answers(null)`)))).toBe("raw:22023");
  }, 60_000);
});

describe("AU-clinical-5: what the patient came for", () => {
  it("a booked patient shows the treatment, a walk-in the purpose, on both lists; another branch and another clinic see neither", async () => {
    const booked = await w.patient(w.A, w.A.b1, "Pasien Janji");
    await q(`alter table appointments disable trigger appointments_guard`);
    let ap: string;
    try {
      ap = (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, now(), now() + interval '1 minute', 'booked', 'phone', $6, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, booked, w.laserV, w.DOC.staffId, w.FO.staffId]))[0].id;
    } finally { await q(`alter table appointments enable always trigger appointments_guard`); }
    const { visitId: bv } = await w.as(w.FO, (db) => checkIn(db, key(), ap));
    const { visitId } = await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1, "Pasien Datang"), w.A.b1, false, "kontrol"));
    for (const list of [(await w.as(DOC1, (db) => examQueue(db, w.A.b1))).visits, (await w.as(w.BC, (db) => bcQueue(db, w.A.b1))).visits]) {
      const line = (id: string) => cameFor(list.find((v) => v.id === id)!);
      expect(line(bv)).toBe("Laser Paket");
      expect(line(visitId)).toBeTruthy();
      expect(line(visitId)).not.toBe("kontrol"); // the words of the front desk, not the key
    }
    // the examination sheet says the same as the list (0626), for its three readers and nobody else
    for (const p of [DOC1, w.FH, RO]) {
      expect(cameFor(await w.as({ ...p, branch: w.A.b1 }, (db) => visitCameFor(db, bv))), p.role).toBe("Laser Paket");
      expect(cameFor(await w.as({ ...p, branch: w.A.b1 }, (db) => visitCameFor(db, visitId))), p.role).toBeTruthy();
    }
    for (const p of [DOCB2, BDOC, w.FO, TH]) expect(await code(w.as(p, (db) => visitCameFor(db, bv))), p.role).toBe("ERR_NOT_FOUND");
    expect((await w.as(DOCB2, (db) => examQueue(db, w.A.b2))).visits.some((v) => v.id === bv)).toBe(false);
    for (const p of [DOCB2, BDOC]) expect(await code(w.as(p, (db) => examQueue(db, w.A.b1))), p.branch).not.toBe("ok");
    expect(cameFor({})).toBeNull();
    expect(cameFor({ service: "Facial", purpose: "kontrol" })).toBe("Facial");
  }, 60_000);
});

describe("AU-clinical-6: one Simpan", () => {
  const stored = async (id: string) => (await q(`select subjective, assessment, vitals, icd10_codes, safety_answers from examinations where id = $1`, [id]))[0];
  it("stores the examination and the safety answers together; the double press is one save", async () => {
    const x = await examined("Pasien Satu Simpan");
    const k = key();
    const seen = await seenOf(x.v);
    const fields: [string, string][] = [["seen", seen], ["subjective", "Jerawat di pipi"], ["objective", "Papul"], ["assessment", "Jerawat ringan"], ["plan_note", "Kontrol"], ["vital_td_sistolik", "120"], ["vital_td_diastolik", "80"],
      ["a_allergy", "unknown"], ["a_medication", "yes"], ["note_medication", "Vitamin"], ["answers_shown", "{}"]];
    const r1 = await post(DOC1, saveAction, x, fields, k);
    expect(r1).toMatchObject({ ok: "Pemeriksaan tersimpan.", shown: expect.any(String) });
    const first = await stored(x.examId);
    expect(first).toMatchObject({ subjective: "Jerawat di pipi", assessment: "Jerawat ringan", safety_answers: { allergy: { a: "unknown" }, medication: { a: "yes", note: "Vitamin" } } });
    const r2 = await post(DOC1, saveAction, x, fields, k);
    expect(r2).toMatchObject({ ok: "Pemeriksaan tersimpan.", shown: r1.shown });
    expect(await stored(x.examId)).toEqual(first);
  }, 60_000);
  it("Row 1a: second window is refused without losing text; same window saves twice; missing/broken seen writes nothing; hand-over and stale sign are refused", async () => {
    const x = await examined("Pasien Dua Jendela");
    const v0 = await seenOf(x.v);
    // Window A saves first
    const a1 = await post(DOC1, saveAction, x, [["seen", v0], ["subjective", "Dari jendela A"], ["assessment", "Akne A"]]);
    expect(a1).toMatchObject({ ok: "Pemeriksaan tersimpan.", shown: expect.any(String) });
    expect(a1.shown).not.toBe(v0);
    // Window B still holds v0: refused with DRAFT_STOPPED.stale_version, keeps typed values, stored text stays A's
    const b1 = await post(DOC1, saveAction, x, [["seen", v0], ["subjective", "Dari jendela B"], ["assessment", "Akne B"]]);
    expect(b1).toMatchObject({ error: DRAFT_STOPPED.stale_version, values: { subjective: "Dari jendela B", assessment: "Akne B" } });
    expect(b1.shown).toBeUndefined();
    expect(await stored(x.examId)).toMatchObject({ subjective: "Dari jendela A", assessment: "Akne A" });
    // Signing with the refused window's version (v0) is refused
    expect(await why(w.as(DOC1, (db) => signRecord(db, key(), x.examId, stepUpForTests(), v0)))).toBe("ERR_VERSION_CONFLICT:stale_version");
    // Same window saves again with returned shown
    const a2 = await post(DOC1, saveAction, x, [["seen", a1.shown!], ["subjective", "Dari jendela A revisi"], ["assessment", "Akne A2"]]);
    expect(a2).toMatchObject({ ok: "Pemeriksaan tersimpan.", shown: expect.any(String) });
    expect(a2.shown).not.toBe(a1.shown);
    expect(await stored(x.examId)).toMatchObject({ subjective: "Dari jendela A revisi", assessment: "Akne A2" });
    // Missing or malformed seen writes nothing
    const beforeBad = await stored(x.examId);
    expect(await post(DOC1, saveAction, x, [["subjective", "Tanpa seen"]], key(), { noSeen: true })).toMatchObject({ error: DRAFT_STOPPED.stale_version, values: { subjective: "Tanpa seen" } });
    expect(await post(DOC1, saveAction, x, [["seen", "bukan-tanggal"], ["subjective", "Seen rusak"]])).toMatchObject({ error: DRAFT_STOPPED.stale_version, values: { subjective: "Seen rusak" } });
    expect(await stored(x.examId)).toEqual(beforeBad);
    // After a hand-over, the first doctor gets the hand-over sentence
    for (const [kind, num, br, exp] of [["str", "STR-1A", null, null], ["sip", "SIP-1A", w.A.b1, "2099-12-31"]] as const) {
      const cid = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
        values ($1, $2, $3, $4, 'Penerbit Sintetis', 'dokter', $5, '2024-01-01', $6, $2) returning id`, [w.A.tenantId, DOCX.staffId, kind, num, br, exp]))[0].id as string;
      await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [cid, w.FH.staffId]);
    }
    await w.as(DOC1, (db) => handOverExam(db, key(), x.examId, DOC1.staffId, DOCX.staffId, "Pergantian jaga"));
    const ho = await post(DOC1, saveAction, x, [["seen", a2.shown!], ["subjective", "Setelah serah terima"]]);
    expect(ho).toMatchObject({ error: DRAFT_STOPPED["only the doctor who opened the examination edits it"], values: { subjective: "Setelah serah terima" } });
  }, 60_000);
  it("0662: another branch, clinic, doctor or role is refused with the true version; of two saves at once one is kept; a key is one save", async () => {
    const x = await examined("Pasien Serentak");
    const v0 = await seenOf(x.v);
    const save = (p: P, text: string, shown: string, k = key()) => why(w.as(p, (db) => saveExam(db, k, x.examId, { assessment: text }, shown)));
    expect(await save(BDOC, "Klinik lain", v0)).toMatch(/^ERR_NOT_FOUND/);
    expect(await save(DOCB2, "Cabang lain", v0)).toMatch(/^ERR_NOT_FOUND/);
    expect(await save({ ...w.DOC, branch: w.A.b2 }, "Cabang lain, dokter sama", v0)).toMatch(/^ERR_NOT_FOUND/);
    expect(await save(DOCX, "Dokter lain", v0)).toMatch(/^ERR_FORBIDDEN/);
    expect(await save(w.NUR, "Perawat", v0)).toMatch(/^ERR_FORBIDDEN/);
    expect(await seenOf(x.v)).toBe(v0);
    const k = key();
    const both = await Promise.all([save(DOC1, "Serentak 1", v0, k), save(DOC1, "Serentak 2", v0)]);
    expect([...both].sort()).toEqual(["ERR_VERSION_CONFLICT:stale_version", "ok"]);
    expect((await stored(x.examId)).assessment).toBe(both[0] === "ok" ? "Serentak 1" : "Serentak 2");
    const k2 = key();
    const v1 = await seenOf(x.v);
    expect(await save(DOC1, "Satu kunci", v1, k2)).toBe("ok");
    expect(await save(DOC1, "Satu kunci, isi lain", v1, k2)).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect(await save(DOC1, "Satu kunci", await seenOf(x.v), k2)).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    expect((await stored(x.examId)).assessment).toBe("Satu kunci");
  }, 60_000);
  it("answers another tab changed, or an allergy without its name, store nothing at all and keep what was typed", async () => {
    const x = await examined("Pasien Dua Tab");
    await post(DOC1, saveAction, x, [["subjective", "Awal"], ["a_allergy", "no"], ["answers_shown", "{}"]]);
    const before = await stored(x.examId);
    const stale = await post(DOC1, saveAction, x, [["subjective", "Baru"], ["a_allergy", "yes"], ["note_allergy", "Lateks"], ["answers_shown", "{}"]]);
    expect(stale).toMatchObject({ error: ANSWERS_COPY.answers_changed, values: { subjective: "Baru" } });
    expect(await post(DOC1, saveAction, x, [["subjective", "Baru"], ["a_allergy", "yes"], ["note_allergy", " "], ["answers_shown", '{"allergy":{"a":"no"}}']])).toMatchObject({ error: ANSWERS_COPY.allergy });
    expect(await stored(x.examId)).toEqual(before);
    for (const p of [DOCX, DOCB2, BDOC, w.NUR]) expect((await post(p, saveAction, x, [["subjective", "Orang lain"], ["a_allergy", "no"], ["answers_shown", '{"allergy":{"a":"no"}}']])).error, p.role).toBeTruthy();
    expect(await stored(x.examId)).toEqual(before);
  }, 60_000);
  it("no field is lost: folded or not, every one is in the one form; every part is on the page, one of them shown", () => {
    const form = renderToStaticMarkup(createElement(SoapForm, { ids: { ctx: { t: "t", r: "doctor", b: "b" }, visit: "v", exam: "e" } as never,
      exam: { subjective: null, objective: null, assessment: null, plan_note: null, template_key: null, template_values: {}, vitals: {}, icd10_codes: [], updated_at: "2026-10-01T00:00:00Z" } as never,
      safety: { questions: ["allergy", "medication"], stored: { allergy: { a: "yes", note: "Lateks" } }, today: "2026-12-25" } } as never));
    for (const n of ["subjective", "objective", "assessment", "plan_note", "a_allergy", "note_allergy", "answers_shown", "vital_td_sistolik", "vital_td_diastolik", "icd", "icd_lain"]) expect(form, n).toContain(`name="${n}"`);
    const parts = (["periksa", "peta-foto", "resep", "tanda-tangan"] as const).map((id) => ({ id, title: id, line: `isi ${id}`, node: createElement("p", {}, `badan ${id}`) }));
    const html = renderToStaticMarkup(createElement(SheetParts, { parts, start: "resep", sign: { form: "f", missing: ["Asesmen"] } }));
    for (const p of parts) expect(html).toContain(`badan ${p.id}`);
    expect(html.match(/role="tabpanel"[^>]*hidden=""/g)).toHaveLength(3);
    expect(html).toContain("Belum lengkap: Asesmen.");
    expect(html).toMatch(/form="f"[^>]*>Simpan</);
    expect(html).toContain(">Tanda Tangani<");
  });
});

describe("AU-clinical-7: a plan starts from the assessment", () => {
  it.each([
    ["Akne vulgaris sedang.\nKontrol 2 minggu", "Akne vulgaris sedang", "Program Jerawat"],
    ["Bekas jerawat atrofik", "Bekas jerawat atrofik", "Program Bekas Jerawat"],
    ["Melasma pipi", "Melasma pipi", "Program Flek"],
    ["Dermatitis kontak", "Dermatitis kontak", "Program Perawatan"],
    ["  ", "", ""],
  ])("%s", (assessment, condition, title) => {
    expect([conditionFrom(assessment), planTitle(condition)]).toEqual([condition, title]);
    expect(conditionFrom("x".repeat(300))).toHaveLength(200);
  });
});

describe("AU-clinical-8: Semua Benar", () => {
  async function told(name: string) {
    const pid = await w.patient(w.A, w.A.b1, name);
    const v = await w.visit(pid, w.A.b1);
    const { intakeId } = await w.as(w.BC, (db) => openIntake(db, key(), v));
    await w.as(w.BC, (db) => saveIntake(db, key(), intakeId, { complaint: "Kontrol", facts: [{ kind: "allergy", value: "Penisilin" }, { kind: "medication", value: "Tidak ada" }, { kind: "pregnancy", value: "Tidak" }] }));
    await w.as(w.BC, (db) => sendIntake(db, key(), intakeId));
    const { examId } = await w.as(DOC1, (db) => openExam(db, key(), v));
    const facts = (await w.as(DOC1, (db) => examSheet(db, v))).intake!.facts;
    return { v, examId, facts, fields: facts.flatMap((f): [string, string][] => [["fact", f.id], ["shown", f.shown]]) };
  }
  const marks = (examId: string) => q(`select decision, version from intake_verifications where examination_id = $1`, [examId]);
  it("one press writes three marks and names the allergy on the button; the double press writes no more", async () => {
    const x = await told("Pasien Semua Benar");
    expect(x.facts).toHaveLength(3);
    const html = renderToStaticMarkup(createElement(VerifyAll, { ids: { ctx: { t: "t", r: "doctor", b: "b" }, visit: x.v, exam: x.examId } as never, facts: x.facts }));
    expect(html).toContain("Semua Benar (alergi: penisilin)");
    const k = key();
    expect(await post(DOC1, verifyAllAction, x, x.fields, k)).toMatchObject({ ok: "Semua ditandai benar." });
    await post(DOC1, verifyAllAction, x, x.fields, k);
    expect((await marks(x.examId)).map((m) => m.decision)).toEqual(["confirmed", "confirmed", "confirmed"]);
  }, 60_000);
  it("one row that is not what the page showed refuses all; so do another doctor, another branch and another clinic", async () => {
    const x = await told("Pasien Berubah");
    const stale = x.fields.map(([n, v], i): [string, string] => (i === 5 ? [n, "2026-10-01T00:00:00.000000+00:00"] : [n, v]));
    expect(await post(DOC1, verifyAllAction, x, stale)).toMatchObject({ error: STALE_VERSION });
    expect((await post(DOC1, verifyAllAction, x, [...x.fields, x.fields[0], x.fields[1]])).error).toBeTruthy();
    for (const p of [DOCX, DOCB2, BDOC, w.NUR]) expect((await post(p, verifyAllAction, x, x.fields)).error, p.role).toBeTruthy();
    expect(await marks(x.examId)).toEqual([]);
  }, 60_000);
});
