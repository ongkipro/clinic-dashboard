// VF-4 (d-patient 8; migration 0518): Cek Kondisi Online. Off means no way in; a sign of danger is phoned and never waits in the doctor's queue; what nobody
// answered is told to the manager; a signed answer never changes; who sees photos and words; another clinic; double press; a merged record. Synthetic data (MIG-2).
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleCheckPost } from "../../src/app/api/v1/public/aftercare/cek/handler";
import { answerCheck, type AnswerInput, checkHistory, onlineChecks, onlineState, openCheck, openCheckPhoto, recordCheckCall, sendCheck } from "../../src/modules/clinical/online/checks";
import { runOnlineCheckScan } from "../../src/modules/clinical/online/scan";
import type { CheckInput } from "../../src/modules/clinical/online/words";
import { sessionCookie, verifyAftercareOtp } from "../../src/modules/crm/aftercare/aftercare";
import { makePageLink, type MadeLink, pageRequests } from "../../src/modules/crm/patient-page/links";
import { changeSetting } from "../../src/modules/settings/settings";
import { code, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";
import { stepUpForTests } from "../support/step-up";
import { png } from "./media-world";

let w: PackageWorld;
let MGR: P, RO: P, THR: P, DOCB2: P, DOCX: P;
let n = 0;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
const turn = (aktif: boolean, jam = 24) => w.as(w.OWN, (db) => changeSetting(db, { key: "SET-51", branchId: null, value: { aktif, jam }, reason: "Uji cek online" }));
const told = async (id: string) => (await q(`select type || ':' || recipient_role r from notifications where subject_id = $1 and settled_at is null order by 1`, [id])).map((x) => x.r as string);
const INPUT: CheckInput = { keluhan: "Pipi kanan merah dan mengelupas", sejak: "2 hari yang lalu", rasa: "sama", produk: "Krim malam", setuju: "ya" };
const REPLY: AnswerInput = { outcome: "lanjut", reply: "Kemerahan ini wajar di hari ketiga. Lanjutkan pelembap." };
const answer = (p: P, id: string, i: Partial<AnswerInput> = {}, seen = 0, k = key()) => w.as(p, (db) => answerCheck(db, k, id, seen, { ...REPLY, ...i }, stepUpForTests()));

beforeAll(async () => {
  w = await packageWorld();
  [MGR, RO, THR] = [await w.person(w.A, "manager", w.A.b1), await w.person(w.A, "records_officer", w.A.b1), await w.person(w.A, "therapist", w.A.b1)];
  DOCB2 = await w.person(w.A, "doctor", w.A.b2);
  DOCX = await w.person(w.B, "doctor", w.B.b1);
}, 300_000);
afterAll(() => w?.close());

/** A patient with her page open; `known`: a doctor of branch 1 examined and signed. */
async function patient(o: { known?: boolean; born?: string } = {}) {
  const id = await w.patient(w.A, w.A.b1, `Pasien Cek ${++n}`);
  await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [w.A.tenantId, id, `+6285822${100000 + n}`]);
  if (o.known !== false) await w.visitWith(id, w.A.b1, [w.facialV]);
  if (o.born) {
    await q(`alter table patients disable trigger user`);
    await q(`update patients set birth_date = $2 where id = $1`, [id, o.born]);
    await q(`alter table patients enable trigger user`);
  }
  const l = (await w.as(w.FO, (db) => makePageLink(db, key(), id))) as Extract<MadeLink, { shown: true }>;
  const token = l.path.replace("/aftercare/", ""), r = await verifyAftercareOtp(w.app, token, l.code);
  if (!r.ok) throw new Error(r.reason);
  return { id, who: { token, session: r.sessionToken } };
}
type Pt = Awaited<ReturnType<typeof patient>>;
const send = (p: Pt, red: string[] = [], photos: Buffer[] = [png(40, 30)], k = key(), i: Partial<CheckInput> = {}) => sendCheck(w.app, p.who, k, { ...INPUT, ...i }, red, photos);
const last = async (p: Pt) => (await q(`select id from online_checks where patient_id = $1 order by created_at desc limit 1`, [p.id]))[0]?.id as string;
const late = (id: string) => q(`alter table online_checks disable trigger online_checks_guard`).then(() => q(`update online_checks set created_at = created_at - interval '3 days', due_at = due_at - interval '3 days' where id = $1`, [id])).then(() => q(`alter table online_checks enable always trigger online_checks_guard`));

describe("who may send one", () => {
  it("off by default: no way in, for the page and for the address behind it; only the owner switches it on", async () => {
    const p = await patient();
    expect(await onlineState(w.app, p.who)).toMatchObject({ why: "off", sent: [] });
    expect(await why(send(p))).toBe("ERR_VERSION_CONFLICT:check_off");
    expect(await why(send(p, ["sesak"]))).toBe("ERR_VERSION_CONFLICT:check_off");
    expect(await code(w.as(MGR, (db) => changeSetting(db, { key: "SET-51", branchId: null, value: { aktif: true, jam: 24 }, reason: "Coba manajer" })))).toMatch(/^ERR_/);
    expect(await code(w.as(w.FH, (db) => changeSetting(db, { key: "SET-51", branchId: null, value: { aktif: true, jam: 24 }, reason: "Coba dokter" })))).toMatch(/^ERR_/);
    expect(await q(`select 1 from online_checks`)).toHaveLength(0);
    await turn(true);
    expect((await onlineState(w.app, p.who))!.why).toBeNull();
  });
  it("only a patient a doctor examined, 18 or older, one at a time, three in a week; a wrong session sends nothing", async () => {
    expect(await why(send(await patient({ known: false })))).toBe("ERR_VERSION_CONFLICT:check_unknown");
    expect(await why(send(await patient({ born: "2015-01-01" })))).toBe("ERR_VERSION_CONFLICT:check_age");
    const p = await patient();
    expect(await why(sendCheck(w.app, { ...p.who, session: "x".repeat(43) }, key(), INPUT, [], [png(40, 30)]))).toBe("ERR_FORBIDDEN:session");
    expect(await onlineState(w.app, { ...p.who, session: null })).toBeNull();
    for (let i = 0; i < 3; i++) {
      await send(p);
      expect(await why(send(p))).toBe("ERR_VERSION_CONFLICT:check_waiting");
      await answer(w.DOC, await last(p));
    }
    expect(await why(send(p))).toBe("ERR_VERSION_CONFLICT:check_week");
    expect(await send(p, ["demam"], [])).toBe(true); // a sign of danger is taken past the limit
  });
  it("needs photos, consent and every answer; a file that is no photo is refused; pressed twice is one check", async () => {
    const p = await patient(), k = key();
    expect(await why(send(p, [], []))).toBe("ERR_INVALID_INPUT:check_photos");
    expect(await why(send(p, [], Array.from({ length: 5 }, () => png(40, 30))))).toBe("ERR_INVALID_INPUT:check_photos");
    expect(await why(send(p, [], [Buffer.from("%PDF-1.4 x")]))).toBe("ERR_INVALID_INPUT:photo_type");
    expect(await why(send(p, [], undefined, key(), { setuju: "" as "ya" }))).toBe("ERR_INVALID_INPUT:check_consent");
    expect(await why(send(p, [], undefined, key(), { keluhan: " " }))).toBe("ERR_INVALID_INPUT:check");
    expect(await why(send(p, ["gatal"]))).toBe("ERR_INVALID_INPUT:check");
    expect([await send(p, [], [png(40, 30), png(30, 40)], k), await send(p, [], [png(40, 30), png(30, 40)], k)]).toEqual([false, false]);
    expect(await q(`select 1 from online_checks where patient_id = $1`, [p.id])).toHaveLength(1);
    expect(await q(`select 1 from online_check_photos where check_id = $1`, [await last(p)])).toHaveLength(2);
    // The answer was lost and she changed it: the first one stands, and she is told so; a new sign of danger is never answered with "sent" (outside review 017).
    const two = [png(40, 30), png(30, 40)];
    expect(await why(send(p, ["sesak"], two, k))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(send(p, [], two, k, { keluhan: "Sekarang bernanah" }))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(send(p, [], [png(40, 30)], k))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(send(p, [], [png(40, 30), png(30, 40, 5)], k))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await q(`select 1 from online_checks where patient_id = $1`, [p.id])).toHaveLength(1);
    expect(await send(p, ["sesak"], two)).toBe(true); // a sending of its own goes to a call
  });
  it("the address of the form: same origin, a size limit, a session of its own link", async () => {
    const p = await patient(), env = { DEPLOY_ENV: "local", BOOKING_HOST: "booking.localhost:3000" };
    const post = async (o: { session?: string; origin?: string; size?: string; red?: string; key?: string } = {}) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ token: p.who.token, key: o.key ?? key(), keluhan: "Merah", sejak: "kemarin", rasa: "sama", setuju: "ya" })) f.set(k, v);
      if (o.red) f.append("tanda", o.red);
      f.append("foto", new Blob([new Uint8Array(png(40, 30))], { type: "image/png" }), "foto-1.png");
      const body = new Response(f), bytes = Buffer.from(await body.arrayBuffer());
      return handleCheckPost(new NextRequest("http://booking.localhost:3000/api/v1/public/aftercare/cek", { method: "POST", body: bytes, headers: { host: env.BOOKING_HOST, origin: o.origin ?? "http://booking.localhost:3000",
        "sec-fetch-site": o.origin ? "cross-site" : "same-origin", "content-type": body.headers.get("content-type")!, "content-length": o.size ?? String(bytes.length), cookie: `${sessionCookie(p.who.token)}=${o.session ?? p.who.session}` } }), w.app, env);
    };
    expect((await post({ origin: "https://lain.example" })).status).toBe(403);
    expect((await post({ size: "20000000" })).status).toBe(413);
    expect(await (await post({ session: "salah" })).json()).toMatchObject({ ok: false });
    expect(await (await post({ red: "toString" })).json()).toMatchObject({ ok: false });
    expect(await last(p)).toBeUndefined();
    const k = key();
    expect(await (await post({ key: k })).json()).toEqual({ ok: true, red: false });
    // changed after a lost answer: no `again`, so the page is not read again, the form stays open with her ticks and the message, and the next press sends it as its own
    expect(await (await post({ key: k, red: "sesak" })).json()).toMatchObject({ ok: false, again: false, error: expect.stringMatching(/sudah masuk.*belum.*telepon klinik/) });
    expect(await (await post({ red: "sesak" })).json()).toEqual({ ok: true, red: true });
  });
});

describe("a sign of danger", () => {
  it("goes to a call within 15 minutes and is first for everyone; the doctor's queue does not hold it; not reached stays open", async () => {
    const p = await patient();
    expect(await send(p, ["sesak", "bengkak"], [])).toBe(true);
    const id = await last(p);
    expect(await told(id)).toEqual(["doctor", "facility_head", "fo_cashier", "manager", "nurse"].map((r) => `online_check_red:${r}`));
    const c = (await q(`select extract(epoch from due_at - created_at)::int s from online_checks where id = $1`, [id]))[0];
    expect(c.s).toBe(900);
    const rows = (await w.as(w.FO, (db) => onlineChecks(db))).rows, row = rows.find((r) => r.id === id)!;
    expect(rows.findIndex((r) => !r.call)).toBeGreaterThan(rows.indexOf(row)); // before all that only wait
    expect(row).toMatchObject({ id, call: true, red: true });
    expect(row.phone).toMatch(/^\+62/);
    expect(JSON.stringify(row)).not.toMatch(/mengelupas|sesak/); // the desk phones, it does not read
    expect(await why(w.as(THR, (db) => recordCheckCall(db, key(), id, true, "Terhubung")))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.FO, (db) => recordCheckCall(db, key(), id, true, "")))).toBe("ERR_INVALID_INPUT:call");
    await w.as(w.FO, (db) => recordCheckCall(db, key(), id, false, ""));
    expect((await w.as(w.NUR, (db) => onlineChecks(db))).rows.find((r) => r.id === id)).toMatchObject({ id, call: true, tries: 1 });
    // a written answer is no call: it stays to be phoned
    await answer(w.DOC, id, { reply: "Segera ke IGD terdekat, jangan menunggu." });
    expect((await w.as(w.FO, (db) => onlineChecks(db))).rows.find((r) => r.id === id)).toMatchObject({ id, call: true });
    const k = key(), reach = () => w.as(w.FO, (db) => recordCheckCall(db, k, id, true, "Diminta ke IGD, diantar suami"));
    await reach();
    await reach(); // pressed twice
    expect(await why(w.as(w.NUR, (db) => recordCheckCall(db, key(), id, true, "Sudah saya telepon")))).toBe("ERR_VERSION_CONFLICT:called_already");
    expect(await q(`select 1 from online_check_calls where check_id = $1`, [id])).toHaveLength(2);
    expect((await told(id)).filter((t) => /_(red|late):/.test(t))).toEqual([]);
    expect((await w.as(w.FO, (db) => onlineChecks(db, true))).rows.map((r) => r.id)).toContain(id);
  });
  it("reached first: the doctor then has the hours of the setting to answer", async () => {
    const p = await patient();
    await send(p, ["demam"]);
    const id = await last(p);
    await w.as(MGR, (db) => recordCheckCall(db, key(), id, true, "Demam 38, diminta datang besok"));
    expect(await told(id)).toEqual(["online_check_new:doctor"]);
    const s = (await q(`select round(extract(epoch from due_at - called_at) / 3600)::int h from online_checks where id = $1`, [id]))[0];
    expect(s.h).toBe(24);
  });
});

describe("what nobody answered", () => {
  it("is told once to doctors, responsible doctor and manager; a red one not phoned after its 15 minutes too", async () => {
    const [a, b] = [await patient(), await patient()];
    await send(a);
    await send(b, ["nyeri"], []);
    const [ia, ib] = [await last(a), await last(b)];
    await runOnlineCheckScan(w.worker);
    expect((await told(ia)).filter((t) => t.includes("late"))).toEqual([]);
    await late(ia);
    await runOnlineCheckScan(w.worker, new Date(Date.now() + 16 * 60_000).toISOString());
    await runOnlineCheckScan(w.worker, new Date(Date.now() + 17 * 60_000).toISOString());
    for (const id of [ia, ib]) expect((await told(id)).filter((t) => t.includes("late"))).toEqual(["doctor", "facility_head", "manager"].map((r) => `online_check_late:${r}`));
    expect((await w.as(MGR, (db) => onlineChecks(db))).rows.find((r) => r.id === ia)).toMatchObject({ late: true });
    await answer(w.DOC, ia);
    expect(await told(ia)).toEqual(["online_check_answered:fo_cashier"]);
    expect(await code(w.as(w.OWN, (db) => db.query(`select online_check_scan_tenant($1)`, [w.A.tenantId])))).toMatch(/42501/);
  });
});

describe("the doctor's answer", () => {
  it("is signed with the second factor, read by the patient without the clinic's note, and never changes; an addition stands beside it", async () => {
    const p = await patient();
    await send(p);
    const id = await last(p), k = key();
    expect(await why(w.as(w.DOC, (db) => answerCheck(db, key(), id, 0, REPLY, { ...stepUpForTests(), sessionId: "lain" } as never)))).toMatch(/^ERR_FORBIDDEN/);
    for (const who of [w.NUR, w.FH, w.FO, MGR]) expect(await why(answer(who, id)), who.role).toMatch(/^ERR_FORBIDDEN/);
    await q(`update auth_user set two_factor_enabled = false where id = $1`, [w.DOC.acc]);
    expect(await why(answer(w.DOC, id))).toBe("ERR_FORBIDDEN:second_factor_required");
    await q(`update auth_user set two_factor_enabled = true where id = $1`, [w.DOC.acc]);
    expect(await why(answer(w.DOC, id, { outcome: "ubah" }))).toBe("ERR_INVALID_INPUT:online_answer"); // the new routine is missing
    expect(await why(answer(w.DOC, id, { meeting_url: "http://tidak-aman.example" }))).toBe("ERR_INVALID_INPUT:online_answer");
    const visits = (await q(`select count(*)::int c from visits where patient_id = $1`, [p.id]))[0].c;
    const i = { outcome: "ubah" as const, routine: "Pagi: pelembap dan tabir surya. Malam: krim dihentikan.", note: "Curiga iritasi retinoid", meeting_url: "https://meet.example/abc", meeting_at: "2027-01-05T10:00:00+07:00" };
    expect(await answer(w.DOC, id, i, 0, k)).toBe(await answer(w.DOC, id, i, 0, k)); // pressed twice
    expect((await q(`select count(*)::int c from visits where patient_id = $1`, [p.id]))[0].c).toBe(visits); // no made-up visit
    const seen = (await onlineState(w.app, p.who))!;
    expect(seen.sent[0].answers).toHaveLength(1);
    expect(seen.sent[0].answers[0]).toMatchObject({ outcome: "ubah", routine: i.routine, meeting_url: i.meeting_url });
    expect(JSON.stringify(seen)).not.toContain("retinoid");
    expect(await why(answer(w.DOC, id))).toBe("ERR_VERSION_CONFLICT:answered_already"); // a page that did not show it yet
    await answer(w.DOC, id, { reply: "Tambahan: kompres dingin boleh dua kali sehari." }, 1);
    const full = await w.as(w.DOC, (db) => openCheck(db, id));
    expect(full.replies.map((r) => r.version)).toEqual([1, 2]);
    expect(full.replies[0].note).toBe(i.note);
    for (const sql of [`update online_check_answers set reply = 'Diganti saja nanti' where check_id = $1`, `delete from online_check_answers where check_id = $1`, `update online_checks set answers = '{}' where id = $1`,
      `update online_checks set answered_at = null where id = $1`, `delete from online_checks where id = $1`, `delete from online_check_photos where check_id = $1`]) expect(await code(q(sql, [id])), sql).toBe("raw:42501");
    await expect(q(`truncate online_check_answers`)).rejects.toThrow();
  });
  it("'datang' asks the desk for an appointment once; 'keluhan' opens one clinical complaint with its triage", async () => {
    const p = await patient();
    await send(p);
    let id = await last(p);
    await answer(w.DOC, id, { outcome: "datang" });
    await answer(w.DOC, id, { outcome: "datang", reply: "Mohon datang minggu ini ya." }, 1);
    expect((await w.as(w.FO, (db) => pageRequests(db))).filter((r) => r.patient_id === p.id).map((r) => r.kind)).toEqual(["datang"]);
    await send(p);
    id = await last(p);
    expect(await why(answer(w.DOC, id, { outcome: "keluhan" }))).toBe("ERR_INVALID_INPUT:online_answer");
    await answer(w.DOC, id, { outcome: "keluhan", triage: "kuning" });
    const c = await q(`select kind, triage, visit_id, summary from complaint_tasks where patient_id = $1`, [p.id]);
    expect(c).toEqual([{ kind: "klinis", triage: "kuning", visit_id: null, summary: "Cek Kondisi Online: Pipi kanan merah dan mengelupas" }]);
    expect(await why(answer(w.DOC, id, { outcome: "keluhan", triage: "merah" }, 1))).toBe("ERR_VERSION_CONFLICT:complaint_already");
  });
});

describe("who sees what", () => {
  it("photos and words for the readers of the record at that branch, each opening written down; nobody else, no other branch, no other clinic", async () => {
    const p = await patient();
    await send(p);
    const id = await last(p);
    const full = await w.as(w.DOC, (db) => openCheck(db, id));
    expect(full).toMatchObject({ patient_id: p.id, answers: { keluhan: INPUT.keluhan } });
    const open = (who: P) => w.as(who, (db) => openCheckPhoto(db, full.photos[0]));
    for (const who of [w.DOC, w.NUR, w.FH, RO]) expect((await open(who)).bytes.equals(png(40, 30)), who.role).toBe(true);
    for (const who of [w.FO, MGR, w.BC, THR, w.OWN, DOCB2, DOCX]) {
      expect(await why(open(who)), who.role).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
      expect(await why(w.as(who, (db) => openCheck(db, id))), who.role).toMatch(/^ERR_(FORBIDDEN|NOT_FOUND)/);
    }
    expect(await q(`select 1 from audit_events where object_kind = 'online_check_photo' and object_id = $1`, [full.photos[0]])).toHaveLength(4);
    expect(Buffer.from((await q(`select sealed from online_check_photos where check_id = $1`, [id]))[0].sealed).includes(png(40, 30))).toBe(false);
    expect((await w.as(DOCX, (db) => onlineChecks(db))).rows).toEqual([]);
    expect((await w.as(DOCB2, (db) => onlineChecks(db))).rows).toEqual([]);
    expect(await w.as(DOCX, (db) => checkHistory(db, p.id))).toEqual([]);
    expect(await why(answer(DOCX, id))).toMatch(/^ERR_NOT_FOUND/);
    expect(await why(answer(DOCB2, id))).toMatch(/^ERR_NOT_FOUND/);
    expect(await w.as(DOCB2, (db) => checkHistory(db, p.id))).toMatchObject([{ id, here: false, complaint: null }]);
    expect(await why(w.as(w.FO, (db) => checkHistory(db, p.id)))).toMatch(/^ERR_FORBIDDEN/);
  });
  it("switched off later: nothing new comes in, what was sent is still answered and read; a merged record keeps its checks", async () => {
    const p = await patient();
    await send(p);
    const id = await last(p);
    await turn(false);
    await answer(w.DOC, id);
    expect(await onlineState(w.app, p.who)).toMatchObject({ why: "off", sent: [{ id, answers: [{ outcome: "lanjut" }] }] });
    expect(await why(send(p))).toBe("ERR_VERSION_CONFLICT:check_off");
    const into = await w.patient(w.A, w.A.b1, "Pasien Tujuan Gabung");
    await q(`alter table patient_merges disable trigger user`);
    await q(`insert into patient_merges (tenant_id, survivor_id, merged_id, reason, merged_by, merged_as) values ($1, $2, $3, 'Data ganda sintetis', $4, 'records_officer')`, [w.A.tenantId, into, p.id, RO.staffId]);
    await q(`alter table patient_merges enable trigger user`);
    expect(await onlineState(w.app, p.who)).toBeNull(); // the old page is over
    expect((await w.as(w.DOC, (db) => checkHistory(db, into))).map((c) => c.id)).toEqual([id]);
  });
});
