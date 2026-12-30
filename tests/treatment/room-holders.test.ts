// 0674: who has the patient and where she is. Ambil, Ambil Alih, Lepas, Serahkan and Pindah Ruang move neither performer nor commission; the clock tells the holder
// first and the room five minutes later; a drip has a target; a room in use says so.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { treatmentResults } from "../../src/modules/reporting/review/review";
import { openExam } from "../../src/modules/clinical/exam/exam";
import { signRecord } from "../../src/modules/clinical/records/records";
import { recordObservation, setVisitRoom, signNote, type Take, takeVisit } from "../../src/modules/treatment/record";
import { runningNow, setTarget } from "../../src/modules/treatment/room-time";
import { runRoomTimeScan } from "../../src/modules/treatment/room-time-scan";
import { advanceStage, getTreatment, pauseTreatment, resumeTreatment, roomList } from "../../src/modules/treatment/treatment";
import { roomsInUse } from "../../src/modules/visits/walk-in/walk-in";
import { key, type P, roomWorld, STEP, why, type World } from "./room-world";

let w: World & { NUR3: P; DOC3: P };
const R: Record<string, string> = {};
let drip: string;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
beforeAll(async () => {
  const base = await roomWorld();
  w = { ...base, ...(await base.colleagues()) };
  for (const [k, b] of [["Tindakan 2", w.A.b1], ["Tindakan 4", w.A.b1], ["Tindakan 9", w.A.b1], ["Tindakan 1", w.A.b2]]) R[k] = (await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, $3, 'treatment') returning id`, [w.A.tenantId, b, k]))[0].id;
  drip = await w.svc("RW-I", "Infus Vitamin", "infusion", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
}, 300_000);
afterAll(async () => { await w?.close(); });

const later = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const take = (who: P, visit: string, what: Take = "take", seen: string | null = null, note: string | null = null, k = key()) => w.as(who, (db) => takeVisit(db, k, visit, what, seen, note));
const list = async (who: P, visit: string) => (await w.as(who, (db) => roomList(db))).visits.find((v) => v.visit_id === visit)!;
const holder = async (visit: string) => (await list(w.NUR, visit)).holder?.id ?? null;
const rows = async (visit: string) => Number((await q(`select count(*) n from visit_rooms where visit_id = $1`, [visit]))[0].n);
const told = (visit: string, type = "room_patient_changed") => q(`select recipient_staff_id s, recipient_role r, settled_at is not null as over from notifications where type = $1 and subject_id = $2 order by created_at, id`, [type, visit]);
const openTold = async (visit: string, type?: string) => (await told(visit, type)).filter((n) => !n.over).map((n) => n.s ?? n.r).sort();
const free = async () => { const v = await w.ready([w.facial]); return v.visit; };

describe("Ambil, Ambil Alih, Lepas", () => {
  it("two presses at once: one has her, the other reads that she is taken; the same key twice is one row", async () => {
    const visit = await free();
    expect((await Promise.all([why(take(w.NUR, visit)), why(take(w.NUR3, visit))])).sort()).toEqual(["ERR_VERSION_CONFLICT:taken", "ok"]);
    expect(await rows(visit)).toBe(1);
    const again = await free(), k = key();
    const [a, b] = [await take(w.NUR, again, "take", null, null, k), await take(w.NUR, again, "take", null, null, k)];
    expect([b.id, b.replayed, await rows(again)]).toEqual([a.id, true, 1]);
    expect(await why(take(w.NUR, again))).toBe("ERR_VERSION_CONFLICT:already_mine");
    expect(await openTold(again)).toEqual([]); // she took a free patient: nobody has to know
  });

  it("over asks who was seen; the room stays; who had her is told, who pressed is not, and an older notice goes", async () => {
    const visit = await free();
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), visit, R["Tindakan 9"], w.NUR.staffId));
    expect(await why(take(w.NUR3, visit, "over", w.TH.staffId))).toBe("ERR_VERSION_CONFLICT:taken");
    expect(await why(take(w.NUR3, visit, "over", null))).toBe("ERR_VERSION_CONFLICT:taken");
    expect([await rows(visit), await openTold(visit)]).toEqual([1, []]);
    await take(w.NUR3, visit, "over", w.NUR.staffId);
    expect(await list(w.NUR, visit)).toMatchObject({ holder: { id: w.NUR3.staffId, me: false }, taken_by: (await list(w.NUR3, visit)).holder!.name, room: { id: R["Tindakan 9"] }, mine: false });
    expect(await list(w.NUR3, visit)).toMatchObject({ holder: { me: true }, mine: true });
    expect(await openTold(visit)).toEqual([w.NUR.staffId]);
    await take(w.TH, visit, "over", w.NUR3.staffId);
    expect(await openTold(visit)).toEqual([w.NUR3.staffId]);
    expect((await told(visit)).length).toBe(2);
    await take(w.TH, visit, "release");
    expect((await list(w.TH, visit))).toMatchObject({ holder: null, room: { id: R["Tindakan 9"] } });
    await take(w.NUR, visit, "over", w.TH.staffId); // meanwhile free: she is taken, not refused
    expect(await holder(visit)).toBe(w.NUR.staffId);
    expect((await q(`select reason_code r from audit_events where object_id = $1 and reason_code like 'visit_room%' order by seq`, [visit])).map((x) => x.r))
      .toEqual(["visit_room_set", "visit_room_taken_over", "visit_room_taken_over", "visit_room_released", "visit_room_taken"]);
    await take(w.TH, visit, "over", w.NUR.staffId);
    expect(await openTold(visit)).toEqual([w.NUR.staffId]);
    await w.closeVisit(visit);
    expect(await openTold(visit)).toEqual([]); // the visit is over: nothing waits in the bell
  });

  it("Lepas: only one's own, never while a treatment runs, never on a closed visit; a message only where it is read, up to 200 letters", async () => {
    const v = await w.ready([w.facial]);
    expect(await why(take(w.NUR, v.visit, "release"))).toBe("ERR_VERSION_CONFLICT:not_yours");
    expect(await why(take(w.NUR, v.visit, "take", null, "Kulit sensitif"))).toBe("ERR_INVALID_INPUT:note");
    await take(w.NUR, v.visit);
    expect(await why(take(w.NUR3, v.visit, "release"))).toBe("ERR_VERSION_CONFLICT:not_yours");
    expect(await why(take(w.NUR, v.visit, "release", null, "x".repeat(201)))).toBe("ERR_INVALID_INPUT:note");
    await take(w.NUR, v.visit, "release", null, "x".repeat(200));
    await take(w.NUR, v.visit);
    const e = await w.start(w.NUR, v.visit, v.items[0]);
    expect(await why(take(w.NUR, v.visit, "release"))).toBe("ERR_VERSION_CONFLICT:still_running");
    await w.finish(w.NUR, e);
    await w.closeVisit(v.visit);
    for (const x of ["take", "over", "release"] as const) expect(await why(take(w.NUR, v.visit, x))).toBe("ERR_VERSION_CONFLICT:visit_closed");
    expect(await why(w.as(w.NUR, (db) => db.query(`select treatment_take($1, null, 'keep', null)`, [v.visit])))).not.toBe("ok");
  });

  it("nobody presses Ambil: who starts has her; a later Ambil Alih moves her on; the note of a hand-over is read in the room", async () => {
    const v = await w.ready([w.facial]);
    expect(await list(w.NUR, v.visit)).toMatchObject({ holder: null, mine: false });
    await w.start(w.NUR, v.visit, v.items[0]);
    expect(await holder(v.visit)).toBe(w.NUR.staffId);
    await take(w.NUR3, v.visit, "over", w.NUR.staffId);
    expect(await holder(v.visit)).toBe(w.NUR3.staffId);
    await w.as(w.NUR3, (db) => setVisitRoom(db, key(), v.visit, undefined, w.TH.staffId, { seen: w.NUR3.staffId, note: "Krim sampai pukul empat" }));
    expect((await w.as(w.TH, (db) => runningNow(db, v.visit))).running[0]).toMatchObject({ holder_id: w.TH.staffId, holder_note: "Krim sampai pukul empat" });
    expect((await w.as(w.TH, (db) => getTreatment(db, v.visit))).held).toMatchObject({ staff_id: w.TH.staffId, note: "Krim sampai pukul empat" });
    expect(await openTold(v.visit)).toEqual([w.TH.staffId]);
  });

  it("Atur Ruang dan Petugas: without what was seen as before; with a stale answer refused", async () => {
    const visit = await free();
    await take(w.NUR, visit);
    await w.as(w.TH, (db) => setVisitRoom(db, key(), visit, R["Tindakan 4"], w.TH.staffId)); // the former app
    expect([await holder(visit), await openTold(visit)]).toEqual([w.TH.staffId, [w.NUR.staffId]]); // it still works, and who had her is told
    const set = (seen: string | null, room: string | null | undefined = undefined) => w.as(w.DOC, (db) => setVisitRoom(db, key(), visit, room, w.NUR3.staffId, { seen }));
    expect([await why(set(w.NUR.staffId)), await why(set(null))]).toEqual(["ERR_VERSION_CONFLICT:taken", "ERR_VERSION_CONFLICT:taken"]);
    await set(w.TH.staffId);
    expect(await list(w.NUR3, visit)).toMatchObject({ holder: { me: true }, room: { id: R["Tindakan 4"] } }); // no room given: she stays there
    expect(await openTold(visit)).toEqual([w.NUR3.staffId, w.TH.staffId].sort());
    expect(await why(w.as(w.NUR3, (db) => setVisitRoom(db, key(), visit, R["Tindakan 1"], w.NUR3.staffId, { seen: w.NUR3.staffId })))).toBe("ERR_NOT_FOUND:room not found");
  });

  it("review 1: Atur Ruang never leaves a running treatment without a person; the former app keeps working and nobody is replaced unseen", async () => {
    const v = await w.ready([w.facial]);
    const e = await w.start(w.NUR, v.visit, v.items[0], { roomId: R["Tindakan 2"] });
    const former = (who: P, room: string | null, staff: string | null) => w.as(who, (db) => setVisitRoom(db, key(), v.visit, room, staff));
    expect(await why(w.as(w.TH, (db) => setVisitRoom(db, key(), v.visit, undefined, null, { seen: w.NUR.staffId })))).toBe("ERR_VERSION_CONFLICT:still_running");
    expect(await rows(v.visit)).toBe(0);
    await former(w.TH, R["Tindakan 9"], null); // only the room: she moves, NUR keeps her
    expect(await list(w.NUR, v.visit)).toMatchObject({ holder: { id: w.NUR.staffId }, room: { id: R["Tindakan 9"] } });
    expect(await openTold(v.visit)).toEqual([]);
    await former(w.TH, R["Tindakan 9"], w.TH.staffId); await former(w.NUR3, R["Tindakan 9"], w.NUR3.staffId); // two without seen_staff: the later one has her, the earlier one is told
    expect([await holder(v.visit), await openTold(v.visit)]).toEqual([w.NUR3.staffId, [w.TH.staffId]]);
    await w.finish(w.NUR, e);
    await former(w.NUR, null, null); // nothing runs: taken back as before, and told
    expect([await holder(v.visit), await openTold(v.visit)]).toEqual([null, [w.NUR3.staffId]]);
  });

  it("review 1: Tugas saya follows who has her now, not an older row", async () => {
    const mine = async (who: P, visit: string) => (await list(who, visit)).mine;
    const v = await w.ready([w.facial]);
    await take(w.NUR3, v.visit);
    expect(await mine(w.NUR3, v.visit)).toBe(true);
    await w.start(w.NUR, v.visit, v.items[0]);
    expect([await mine(w.NUR3, v.visit), await mine(w.NUR, v.visit)]).toEqual([false, true]);
    const x = await w.ready([w.facial, w.toxin]); // the rest is for a doctor
    await take(w.NUR3, x.visit);
    await w.finish(w.NUR3, await w.start(w.NUR3, x.visit, x.items[0], { performerId: w.NUR.staffId })); // NUR3 only pressed Mulai
    expect(await list(w.NUR3, x.visit)).toMatchObject({ holder: null, mine: false });
    expect(await mine(w.NUR, x.visit)).toBe(true); // who treated keeps her in Tugas saya, as before 0674
  });

  it("review 1: a newer row without a room does not send her back to the room of the start; taken back before the start is still no room", async () => {
    const v = await w.ready([w.facial]);
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), v.visit, R["Tindakan 4"], null));
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), v.visit, null, null));
    expect((await list(w.NUR, v.visit)).room).toBeNull();
    await w.start(w.NUR, v.visit, v.items[0], { roomId: R["Tindakan 2"] });
    await move(w.NUR, v.visit, "Tindakan 9", w.NUR);
    const since = async () => (await q(`select room_id, since from visit_place_now($1, $2)`, [w.A.tenantId, v.visit]))[0];
    const before = await since();
    await w.as(w.TH, (db) => setVisitRoom(db, key(), v.visit, null, w.TH.staffId)); // the former app
    expect((await list(w.NUR, v.visit)).room).toMatchObject({ id: R["Tindakan 9"] });
    await w.as(w.TH, (db) => setVisitRoom(db, key(), v.visit, null, w.NUR.staffId, { seen: w.TH.staffId }));
    expect(await since()).toEqual(before);
  });

  it("the message is in no notice, audit row, event or outbox row", async () => {
    const visit = await free(), secret = `Rahasia${key().slice(0, 8)}`;
    await take(w.NUR, visit);
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), visit, undefined, w.NUR3.staffId, { seen: w.NUR.staffId, note: secret }));
    await take(w.NUR3, visit, "release", null, secret);
    expect(await q(`select 1 from visit_rooms where note = $1`, [secret])).toHaveLength(2);
    for (const t of ["notifications", "audit_events", "domain_events", "satusehat_outbox"]) expect(await q(`select 1 from ${t} x where x::text like '%' || $1 || '%'`, [secret]), t).toEqual([]);
  });
});

describe("between two treatments", () => {
  it("the starter may do the rest: she stays hers; may do none of it: free for who may, and the list says who may", async () => {
    const both = await w.ready([w.facial, w.facial2]);
    await w.finish(w.TH, await w.start(w.TH, both.visit, both.items[0]));
    expect(await holder(both.visit)).toBe(w.TH.staffId);
    const v = await w.ready([w.facial, w.laser]); // a therapist does no laser here
    const e = await w.start(w.TH, v.visit, v.items[0]);
    expect(await holder(v.visit)).toBe(w.TH.staffId);
    await w.finish(w.TH, e);
    const mine = async (who: P) => { const x = await list(who, v.visit); return [x.holder ?? null, x.items.find((i) => i.plan_item_id === v.items[1])!.may]; };
    expect([await mine(w.TH), await mine(w.NUR)]).toEqual([[null, false], [null, true]]);
    expect((await list(w.NUR, v.visit)).last_finished_at).toBeTruthy();
    await take(w.NUR, v.visit); // no question
    expect(await holder(v.visit)).toBe(w.NUR.staffId);
  });

  // A plan in two stages: what was done on an earlier visit is no longer to do on this one.
  const second = async (items: { version: string; stage: number }[], by: P) => {
    const first = await w.ready(items);
    await w.finish(by, await w.start(by, first.visit, first.items[0]));
    await w.closeVisit(first.visit);
    const visit = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, w.A.b1, first.pid, w.FO.staffId]))[0].id as string;
    const { examId } = await w.as(w.DOC, (db) => openExam(db, key(), visit));
    await w.as(w.DOC, (db) => signRecord(db, key(), examId, STEP));
    return { visit, items: first.items };
  };
  it("review 2: only a doctor may do the rest of today: free, although the nurse could do what was finished on an earlier visit", async () => {
    const v = await second([{ version: w.facial, stage: 1 }, { version: w.facial2, stage: 2 }, { version: w.toxin, stage: 2 }], w.NUR);
    await w.finish(w.NUR, await w.start(w.NUR, v.visit, v.items[1]));
    const x = await list(w.DOC, v.visit);
    expect(x.items.map((i) => i.plan_item_id).sort()).toEqual([v.items[1], v.items[2]].sort());
    expect(x.holder).toBeNull();
    await take(w.DOC, v.visit); // no question
  });
  it("review 2: nothing is left today: she stays with who treated her, although an earlier visit had a treatment for a doctor", async () => {
    const v = await second([{ version: w.toxin, stage: 1 }, { version: w.facial2, stage: 2 }], w.DOC);
    await w.finish(w.NUR, await w.start(w.NUR, v.visit, v.items[1]));
    const x = await list(w.NUR, v.visit);
    expect([x.items.map((i) => i.plan_item_id), x.holder?.id]).toEqual([[v.items[1]], w.NUR.staffId]);
  });

  it("the end of the own shift of today comes with the list, and only the own", async () => {
    const at = (who: P) => w.as(who, (db) => roomList(db)).then((x) => x.shift_end);
    expect(await at(w.NUR)).toBeNull();
    await w.h.admin.query(`set session_replication_role = replica`);
    try {
      for (const [from, to, kind] of [["08:00", "12:00", "work"], ["13:00", "16:00", "work"], ["14:00", "15:00", "break"]])
        await q(`insert into staff_shifts (tenant_id, branch_id, staff_id, shift_date, starts, ends, kind, created_by) values ($1, $2, $3, (now() at time zone 'Asia/Jakarta')::date, $4, $5, $6, $3)`, [w.A.tenantId, w.A.b1, w.NUR.staffId, from, to, kind]);
    } finally { await w.h.admin.query(`set session_replication_role = origin`); }
    expect(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jakarta", timeStyle: "short" }).format(new Date((await at(w.NUR))!))).toBe("16:00");
    expect(await at(w.NUR3)).toBeNull();
  });
});

const move = (who: P, visit: string, room: string, has: P) => w.as(who, (db) => setVisitRoom(db, key(), visit, R[room], has.staffId, { seen: has.staffId }));

describe("hand over and move a treatment that runs", () => {
  it("performer, assistant, signature, commission, sessions and stock are the same before and after", async () => {
    const v = await w.ready([w.laser, w.facial]);
    const first = await w.start(w.NUR, v.visit, v.items[1], { roomId: R["Tindakan 2"] });
    await w.finish(w.NUR, first);
    await w.as(w.NUR, (db) => signNote(db, key(), first, "Kulit tenang setelah facial", STEP));
    const e = await w.start(w.NUR, v.visit, v.items[0], { roomId: R["Tindakan 2"], assistantId: w.TH.staffId });
    const state = async () => {
      const out: Record<string, unknown> = { who: await q(`select treatment_performer_of($1, id) p, treatment_assistant_of($1, id) a, commission_performer_of($1, id) c from treatment_executions where visit_id = $2 order by id`, [w.A.tenantId, v.visit]) };
      for (const t of ["treatment_executions", "treatment_notes", "treatment_performer_corrections", "treatment_assistant_corrections", "commission_contributions", "commission_entitlements", "commission_adjustments", "package_sessions", "stock_movements"])
        out[t] = (await q(`select count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${t} x where tenant_id = $1`, [w.A.tenantId]))[0];
      return out;
    };
    const before = await state();
    await take(w.NUR3, v.visit, "over", w.NUR.staffId);
    await move(w.NUR3, v.visit, "Tindakan 9", w.NUR3);
    expect(await state()).toEqual(before);
    await w.finish(w.NUR3, e);
    expect((await q(`select treatment_performer_of($1, $2) p`, [w.A.tenantId, e]))[0].p).toBe(w.NUR.staffId);
  });

  it("2 to 9 to 4: every reader says 4, both treatments of the visit move, the execution keeps 2; the report counts it once, at 4, and its sums stay", async () => {
    const v = await w.ready([w.facial, w.facial2]);
    const [a, b] = [await w.start(w.NUR, v.visit, v.items[0], { roomId: R["Tindakan 2"] }), await w.start(w.NUR, v.visit, v.items[1], { roomId: R["Tindakan 2"] })];
    const other = await w.ready([w.facial]);
    const use = async () => Object.keys(await w.as(w.NUR3, (db) => roomsInUse(db, other.visit, other.items[0])));
    expect(await use()).toContain(R["Tindakan 2"]);
    await move(w.NUR, v.visit, "Tindakan 9", w.NUR);
    await move(w.NUR, v.visit, "Tindakan 4", w.NUR);
    expect((await list(w.NUR, v.visit)).room).toMatchObject({ id: R["Tindakan 4"] });
    expect((await w.as(w.NUR, (db) => runningNow(db, v.visit))).running.map((r) => [r.room, r.room_id])).toEqual([["Tindakan 4", R["Tindakan 4"]], ["Tindakan 4", R["Tindakan 4"]]]);
    expect((await use()).filter((r) => [R["Tindakan 4"], R["Tindakan 2"]].includes(r))).toContain(R["Tindakan 4"]);
    expect(await holder(v.visit)).toBe(w.NUR.staffId);
    expect(await openTold(v.visit)).toEqual([]);
    for (const e of [a, b]) await w.finish(w.NUR, e);
    expect((await q(`select distinct room_id from treatment_executions where visit_id = $1`, [v.visit])).map((r) => r.room_id)).toEqual([R["Tindakan 2"]]);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());
    const by = (x: "room" | "service") => w.as(w.MGR, (db) => treatmentResults(db, { from: today, to: today, branchId: w.A.b1 } as never, x)) as unknown as Promise<Record<string, number & string>[]>;
    const [room, service] = [await by("room"), await by("service")];
    const sum = (r: Record<string, number>[]) => ["done", "minutes", "value", "material", "commission", "uncosted", "estimated"].map((k) => r.reduce((t, x) => t + Number(x[k]), 0));
    expect(sum(room)).toEqual(sum(service));
    expect(room.find((r) => r.key === R["Tindakan 4"])).toMatchObject({ done: 2 });
  });
});

describe("the clock tells more than one person", () => {
  const cream = async (who: P = w.NUR, minutes = 20) => {
    const v = await w.ready([w.laser]);
    const e = await w.start(who, v.visit, v.items[0]);
    await w.as(who, (db) => advanceStage(db, key(), e, "anesthesia"));
    await w.as(who, (db) => setTarget(db, key(), e, minutes));
    return { ...v, e };
  };
  const clock = (visit: string) => told(visit, "room_time_over").then((n) => n.map((x) => x.s ?? x.r).sort());

  it("the holder first, also after a worker that stood still; then once the nurses and the therapists; a scan twice adds nothing; two patients in one scan", async () => {
    const [a, b] = [await cream(), await cream(w.NUR3)];
    await take(w.NUR3, a.visit, "over", w.NUR.staffId); // set by NUR, held by NUR3
    await runRoomTimeScan(w.app, later(40)); // far over: still only the holders
    expect([await clock(a.visit), await clock(b.visit)]).toEqual([[w.NUR3.staffId], [w.NUR3.staffId]]);
    await runRoomTimeScan(w.app, later(22)); // not yet five minutes over
    expect(await clock(a.visit)).toHaveLength(1);
    for (const m of [26, 27, 60]) await runRoomTimeScan(w.app, later(m));
    for (const x of [a, b]) expect(await clock(x.visit)).toEqual([w.NUR3.staffId, "nurse", "therapist"].sort());
    expect((await q(`select kind, count(*)::int n from treatment_marks where execution_id = $1 and kind like 'target_told%' group by 1 order by 1`, [a.e]))).toEqual([{ kind: "target_told", n: 1 }, { kind: "target_told_all", n: 1 }]);
    expect(Number((await q(`select count(*) n from notifications where tenant_id = $1 and type = 'room_time_over'`, [w.B.tenantId]))[0].n)).toBe(0);
  });

  it("a pause, a new target and the next stage tell nobody of the old time; a holder without a role here: who set it", async () => {
    const [paused, renewed, moved, gone] = [await cream(), await cream(), await cream(), await cream()];
    const leaver = await w.person(w.A, "nurse");
    await w.as(w.NUR, (db) => setVisitRoom(db, key(), gone.visit, undefined, leaver.staffId, { seen: w.NUR.staffId }));
    await q(`delete from staff_branches where staff_id = $1`, [leaver.staffId]);
    await runRoomTimeScan(w.app, later(21));
    expect(await clock(gone.visit)).toEqual([w.NUR.staffId]);
    await w.as(w.NUR, (db) => pauseTreatment(db, key(), paused.e));
    await w.as(w.NUR, (db) => setTarget(db, key(), renewed.e, 90));
    await w.as(w.NUR, (db) => advanceStage(db, key(), moved.e, "procedure"));
    await runRoomTimeScan(w.app, later(40));
    for (const x of [paused, renewed, moved]) expect(await clock(x.visit)).toEqual([w.NUR.staffId]);
    await w.as(w.NUR, (db) => resumeTreatment(db, key(), paused.e));
    await runRoomTimeScan(w.app, later(41));
    expect(await clock(paused.visit)).toHaveLength(3);
    await runRoomTimeScan(w.app, later(91)); // the new target starts from the holder
    expect(await clock(renewed.visit)).toEqual([w.NUR.staffId, w.NUR.staffId]);
  });

  it("review 1: a paused treatment stops the clock of the cream, not of the drip", async () => {
    const v = await w.ready([{ version: drip, note: "Vitamin C 1 g" }]);
    const e = await w.start(w.NUR, v.visit, v.items[0]);
    await w.as(w.NUR, (db) => advanceStage(db, key(), e, "procedure"));
    await w.as(w.NUR, (db) => recordObservation(db, key(), e, { kind: "start", drip: 40 }));
    await w.as(w.NUR, (db) => setTarget(db, key(), e, 30));
    await w.as(w.NUR, (db) => pauseTreatment(db, key(), e));
    const c = await cream();
    await w.as(w.NUR, (db) => pauseTreatment(db, key(), c.e));
    await runRoomTimeScan(w.app, later(29));
    expect(await clock(v.visit)).toEqual([]);
    await runRoomTimeScan(w.app, later(31));
    expect(await clock(v.visit)).toEqual([w.NUR.staffId]);
    await runRoomTimeScan(w.app, later(36));
    await runRoomTimeScan(w.app, later(40));
    expect(await clock(v.visit)).toEqual([w.NUR.staffId, "nurse", "therapist"].sort());
    expect(await clock(c.visit)).toEqual([]);
  });

  it("over time stands first on the board", async () => {
    const late = await cream(w.NUR, 1), early = (await w.as(w.NUR, (db) => runningNow(db))).running[0].execution_id;
    expect(early).not.toBe(late.e);
    await w.guardOff("treatment_executions", () => q(`update treatment_executions set stage_started_at = stage_started_at - interval '1 hour' where id = $1`, [late.e]));
    const now = await w.as(w.NUR, (db) => runningNow(db));
    expect(now.running[0].execution_id).toBe(late.e);
    expect(Date.parse(now.running[0].due_at!)).toBeLessThan(Date.parse(now.now));
  });
});

describe("a drip", () => {
  it("is timed from Mulai Infus, keeps that time after a correction, says when it was looked at, and its notice ends with Selesai Infus", async () => {
    const f = await w.ready([w.facial]);
    const fe = await w.start(w.NUR, f.visit, f.items[0]);
    await w.as(w.NUR, (db) => advanceStage(db, key(), fe, "procedure"));
    expect(await why(w.as(w.NUR, (db) => setTarget(db, key(), fe, 60)))).toBe("ERR_VERSION_CONFLICT:stage_moved"); // no drip, no target here
    const v = await w.ready([{ version: drip, note: "Vitamin C 1 g" }]);
    const e = await w.start(w.NUR, v.visit, v.items[0]);
    await w.as(w.NUR, (db) => advanceStage(db, key(), e, "procedure"));
    expect(await why(w.as(w.NUR, (db) => setTarget(db, key(), e, 60)))).toBe("ERR_VERSION_CONFLICT:stage_moved");
    const start = await w.as(w.NUR, (db) => recordObservation(db, key(), e, { kind: "start", drip: 40 }));
    await w.as(w.NUR, (db) => setTarget(db, key(), e, 60));
    const row = async () => (await w.as(w.NUR, (db) => runningNow(db, v.visit))).running[0];
    const one = await row();
    expect(one.last_observed_at).toBe(one.infusion_started_at);
    expect(Date.parse(one.due_at!) - Date.parse(one.infusion_started_at!)).toBe(3_600_000);
    await w.as(w.NUR, (db) => recordObservation(db, key(), e, { kind: "start", drip: 45, corrects: start.observationId }));
    expect(await row()).toMatchObject({ due_at: one.due_at, infusion_started_at: one.infusion_started_at, last_observed_at: one.last_observed_at });
    await w.as(w.NUR, (db) => recordObservation(db, key(), e, { kind: "reading", drip: 40 }));
    expect((await row()).last_observed_at).not.toBe(one.last_observed_at);
    await runRoomTimeScan(w.app, later(61));
    await runRoomTimeScan(w.app, later(70));
    expect(await openTold(v.visit, "room_time_over")).toEqual([w.NUR.staffId, "nurse", "therapist"].sort());
    await w.as(w.NUR, (db) => recordObservation(db, key(), e, { kind: "end" }));
    expect(await openTold(v.visit, "room_time_over")).toEqual([]);
    expect(await row()).toMatchObject({ due_at: null, infusion_started_at: null, last_observed_at: null });
    await runRoomTimeScan(w.app, later(200));
    expect(await told(v.visit, "room_time_over")).toHaveLength(3);
  });
});

describe("rooms in use", () => {
  it("under treatment, moved away, kept for one who has arrived; never the own second treatment, another branch or a name", async () => {
    const me = await w.ready([w.facial, w.facial2]);
    const use = () => w.as(w.NUR, (db) => roomsInUse(db, me.visit, me.items[1]));
    const room = (await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Tindakan 21', 'treatment'), ($1, $2, 'Tindakan 22', 'treatment') returning id`, [w.A.tenantId, w.A.b1])).map((r) => r.id as string);
    R["Tindakan 21"] = room[0]; R["Tindakan 22"] = room[1];
    await w.start(w.NUR, me.visit, me.items[0], { roomId: room[0] });
    expect((await use())[room[0]]).toBeUndefined(); // her own
    const other = await w.ready([w.facial]);
    await w.start(w.NUR3, other.visit, other.items[0], { roomId: room[0] });
    expect((await use())[room[0]].since).toBeTruthy();
    const since = (await use())[room[0]].since;
    await take(w.TH, other.visit, "over", w.NUR3.staffId);
    expect((await use())[room[0]].since).toBe(since); // another person, the same room: in use as long as before
    await move(w.TH, other.visit, "Tindakan 22", w.TH);
    expect(Object.keys(await use())).not.toContain(room[0]);
    expect((await use())[room[1]].since).toBeTruthy();
    const far = await w.ready([w.facial], { at2: true });
    await w.start(w.NUR2, far.visit, far.items[0], { roomId: R["Tindakan 1"] });
    expect(Object.keys(await use())).not.toContain(R["Tindakan 1"]);

    // an arrived patient whose reservation of room 21 runs now
    const guest = await w.ready([w.facial]);
    await w.h.admin.query(`set session_replication_role = replica`);
    try {
      await w.guardOff("resource_reservations", () => w.guardOff("appointments", async () => {
      const ap = (await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_changed_at, state_changed_by, channel, created_by, created_as)
        values ($1, $2, $3, $4, $5, now() - interval '5 minutes', now() + interval '40 minutes', 'arrived', now(), $6, 'phone', $6, 'fo_cashier') returning id`, [w.A.tenantId, w.A.b1, guest.pid, w.facial, w.NUR3.staffId, w.FO.staffId]))[0].id;
      R.ap = ap;
      await q(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, 'room', $4, now() - interval '5 minutes', now() + interval '40 minutes')`, [w.A.tenantId, w.A.b1, ap, room[0]]);
      }));
      await q(`alter table visits disable trigger all`);
      await q(`update visits set appointment_id = $2, kind = 'booked' where id = $1`, [guest.visit, R.ap]);
      await q(`alter table visits enable trigger all`);
    } finally { await w.h.admin.query(`set session_replication_role = origin`); }
    expect((await use())[room[0]]).toEqual({ held_from: expect.any(String) });
    expect((await list(w.NUR, guest.visit)).booked).toMatchObject({ id: w.NUR3.staffId });
    expect(JSON.stringify(await use())).not.toContain("Pasien");
    await w.as(w.NUR3, (db) => setVisitRoom(db, key(), guest.visit, R["Tindakan 4"], w.NUR3.staffId)); // she waits elsewhere
    expect((await use())[room[0]]).toBeUndefined();
  });
});

describe("refused", () => {
  it("other roles, the other branch, the other clinic, and the table itself", async () => {
    const v = await w.ready([w.laser]);
    const e = await w.start(w.NUR, v.visit, v.items[0]);
    const all = (p: P) => [() => take(p, v.visit, "over", w.NUR.staffId), () => take(p, v.visit), () => take(p, v.visit, "release"),
      () => w.as(p, (db) => setVisitRoom(db, key(), v.visit, undefined, null, { seen: w.NUR.staffId })), () => w.as(p, (db) => setTarget(db, key(), e, 10)), () => w.as(p, (db) => roomsInUse(db, v.visit, v.items[0]))];
    const before = await rows(v.visit);
    for (const p of [w.FO, w.MGR, w.BC, w.FH, w.PH, w.OWN]) {
      for (const f of all(p)) expect(await why(f()), p.role).toMatch(/^ERR_FORBIDDEN/);
      for (const f of [() => w.as(p, (db) => roomList(db)), () => w.as(p, (db) => runningNow(db))]) expect(await why(f()), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    for (const p of [w.NUR2, w.BNUR]) {
      for (const f of all(p)) expect(await why(f())).toMatch(/^ERR_NOT_FOUND/);
      expect(JSON.stringify([await w.as(p, (db) => roomList(db)), await w.as(p, (db) => runningNow(db, v.visit))])).not.toContain(v.visit);
    }
    expect(await rows(v.visit)).toBe(before);
    for (const sql of [`select * from visit_rooms`, `insert into visit_rooms (tenant_id) values (null)`, `select * from visit_holder_now('${w.A.tenantId}', '${v.visit}')`, `select * from visit_place_now('${w.A.tenantId}', '${v.visit}')`])
      expect(await why(w.as(w.NUR, (db) => db.query(sql)))).toBe("raw:42501");
  });

  it("review 2: a session at one branch reads and changes nothing of another, also for somebody who works at both; the words are those of a visit that does not exist", async () => {
    const two = await w.person(w.A, "nurse"); // branch 1, and:
    await q(`insert into staff_branches (tenant_id, staff_role_id, staff_id, role, branch_id) select tenant_id, id, staff_id, role, $2 from staff_roles where staff_id = $1`, [two.staffId, w.A.b2]);
    const far = await w.ready([w.facial, w.facial2], { at2: true }), other = await w.ready([w.facial], { at2: true });
    const e = await w.start(w.NUR2, far.visit, far.items[0], { roomId: R["Tindakan 1"] });
    const at2 = { ...two, branch: w.A.b2 };
    expect(Object.keys(await w.as(at2, (db) => roomsInUse(db, other.visit, other.items[0])))).toContain(R["Tindakan 1"]); // with branch 2 active
    const none = crypto.randomUUID();
    const calls = (visit: string, execution: string) => [`treatment_get('${visit}')`, `treatment_take('${visit}', null, 'take', null)`, `treatment_take('${visit}', '${w.NUR2.staffId}', 'over', null)`, `treatment_take('${visit}', null, 'release', null)`,
      `treatment_room_set('${visit}', '{"staff_id":null}')`, `treatment_room_set('${visit}', '{"staff_id":null,"seen_staff":null}')`, `treatment_target_set('${execution}', 10)`, `rooms_in_use('${visit}', '${far.items[1]}')`, `rooms_in_use('${visit}', null)`];
    const words = (p: P, sql: string) => w.as(p, (db) => db.query(`select ${sql}`)).then(() => "ok", (x: Error) => x.message);
    const n = await rows(far.visit);
    for (const p of [two, w.NUR, w.BNUR]) {
      const [real, unknown] = [calls(far.visit, e), calls(none, none)];
      for (let i = 0; i < real.length; i++) expect([real[i], await words(p, real[i])]).toEqual([real[i], await words(p, unknown[i])]);
      for (const x of real) expect(await words(p, x), x).toMatch(/^ERR_NOT_FOUND: (visit|execution) not found/);
      expect((await w.as(p, (db) => runningNow(db, far.visit))).running).toEqual([]);
      expect((await w.as(p, (db) => roomList(db))).visits.map((x) => x.visit_id)).not.toContain(far.visit);
    }
    expect(await rows(far.visit)).toBe(n);
    // the length of a treatment that is not hers is not used
    const near = await w.ready([w.facial]);
    expect(await w.as(two, (db) => roomsInUse(db, near.visit, far.items[1]))).toEqual(await w.as(two, (db) => roomsInUse(db, near.visit, none)));
  });
});
