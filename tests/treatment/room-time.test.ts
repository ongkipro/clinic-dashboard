// CF-10: minutes at Anestesi Topikal with one notice, "Menunggu Dokter", the assistant of a running treatment, and several notes signed with one code.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { keepNote, signNote } from "../../src/modules/treatment/record";
import { notesWaiting, runningNow, setAssistant, setTarget, setWait, signNotes } from "../../src/modules/treatment/room-time";
import { runRoomTimeScan } from "../../src/modules/treatment/room-time-scan";
import { advanceStage, pauseTreatment, resumeTreatment } from "../../src/modules/treatment/treatment";
import type { StepUp } from "../../src/modules/clinical/records/records";
import { key, roomWorld, STEP, why, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });
const later = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const notices = async (type: string, visit: string) => (await w.h.admin.query(`select recipient_staff_id as s, recipient_role as r from notifications where type = $1 and subject_id = $2`, [type, visit])).rows;

describe("time in the room", () => {
  it("two timers at once; each is told once to who set it; a pause waits; the last minutes are offered for the same service", async () => {
    const [a, b] = [await w.ready([w.laser]), await w.ready([w.facial])];
    const [ea, eb] = [await w.start(w.NUR, a.visit, a.items[0]), await w.start(w.TH, b.visit, b.items[0])];
    expect(await why(w.as(w.NUR, (db) => setTarget(db, key(), ea, 30)))).toBe("ERR_VERSION_CONFLICT:stage_moved"); // preparation has no target
    await w.as(w.NUR, (db) => advanceStage(db, key(), ea, "anesthesia"));
    await w.as(w.TH, (db) => advanceStage(db, key(), eb, "anesthesia"));
    for (const m of [0, 181]) expect(await why(w.as(w.NUR, (db) => setTarget(db, key(), ea, m)))).toBe("ERR_INVALID_INPUT:minutes");
    const k = key();
    await w.as(w.NUR, (db) => setTarget(db, k, ea, 45));
    expect((await w.as(w.NUR, (db) => setTarget(db, k, ea, 45))).replayed).toBe(true);
    await w.as(w.NUR, (db) => setTarget(db, key(), ea, 30));
    await w.as(w.TH, (db) => setTarget(db, key(), eb, 20));
    const now = await w.as(w.DOC, (db) => runningNow(db));
    expect(Object.fromEntries(now.running.map((r) => [r.execution_id, r.minutes]))).toMatchObject({ [ea]: 30, [eb]: 20 });
    expect((await w.as(w.DOC, (db) => runningNow(db, a.visit))).running.map((r) => r.execution_id)).toEqual([ea]);
    await runRoomTimeScan(w.app, later(25));
    expect([await notices("room_time_over", a.visit), await notices("room_time_over", b.visit)]).toEqual([[], [{ s: w.TH.staffId, r: null }]]);
    await w.as(w.NUR, (db) => pauseTreatment(db, key(), ea));
    await runRoomTimeScan(w.app, later(90));
    expect(await notices("room_time_over", a.visit)).toEqual([]);
    await w.as(w.NUR, (db) => resumeTreatment(db, key(), ea));
    await runRoomTimeScan(w.app, later(91));
    await runRoomTimeScan(w.app, later(92));
    // to who has the patient once, and five minutes later once to each role of the room (0674)
    for (const [visit, holder] of [[a.visit, w.NUR], [b.visit, w.TH]] as const) {
      const got = await notices("room_time_over", visit);
      expect(got.filter((n) => n.s)).toEqual([{ s: holder.staffId, r: null }]);
      expect(got.filter((n) => !n.s).map((n) => n.r).sort()).toEqual(["nurse", "therapist"]);
    }
    await w.finish(w.NUR, ea);
    const c = await w.ready([w.laser]);
    const ec = await w.start(w.NUR, c.visit, c.items[0]);
    await w.as(w.NUR, (db) => advanceStage(db, key(), ec, "anesthesia"));
    expect((await w.as(w.NUR, (db) => runningNow(db, c.visit))).running[0]).toMatchObject({ usual: 30, minutes: null });
  });

  it("a target taken away or a stage left behind tells nobody", async () => {
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    await w.as(w.NUR, (db) => advanceStage(db, key(), e, "anesthesia"));
    expect(await why(w.as(w.NUR, (db) => setTarget(db, key(), e, null)))).toBe("ERR_INVALID_INPUT:minutes");
    await w.as(w.NUR, (db) => setTarget(db, key(), e, 20));
    await w.as(w.NUR, (db) => setTarget(db, key(), e, null));
    await runRoomTimeScan(w.app, later(60));
    await w.as(w.NUR, (db) => setTarget(db, key(), e, 20));
    await w.as(w.NUR, (db) => advanceStage(db, key(), e, "procedure"));
    await runRoomTimeScan(w.app, later(60));
    expect(await notices("room_time_over", s.visit)).toEqual([]);
  });

  it("Menunggu Dokter calls the supervising doctor once, and is lifted by a person", async () => {
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    await w.as(w.NUR, (db) => setWait(db, key(), e, true));
    expect(await why(w.as(w.TH, (db) => setWait(db, key(), e, true)))).toBe("ERR_VERSION_CONFLICT:wait_same");
    expect(await notices("room_needs_doctor", s.visit)).toEqual([{ s: w.DOC.staffId, r: null }]);
    expect((await w.as(w.TH, (db) => runningNow(db, s.visit))).running[0].waits_doctor).toBeTruthy();
    await w.as(w.DOC, (db) => setWait(db, key(), e, false));
    expect((await w.as(w.TH, (db) => runningNow(db, s.visit))).running[0].waits_doctor).toBeNull();
  });

  it("the assistant joins while the treatment runs; the record names the last one", async () => {
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    const k = key();
    await w.as(w.NUR, (db) => setAssistant(db, k, e, w.TH.staffId));
    expect((await w.as(w.NUR, (db) => setAssistant(db, k, e, w.TH.staffId))).replayed).toBe(true);
    expect(await why(w.as(w.NUR, (db) => setAssistant(db, key(), e, w.TH.staffId)))).toBe("ERR_INVALID_INPUT:same_assistant");
    expect(await why(w.as(w.NUR, (db) => setAssistant(db, key(), e, w.NUR.staffId)))).toBe("ERR_INVALID_INPUT:assistant");
    expect(await why(w.as(w.NUR, (db) => setAssistant(db, key(), e, w.FO.staffId)))).toBe("ERR_INVALID_INPUT:assistant");
    expect(await why(w.as(w.TH, (db) => setAssistant(db, key(), e, null)))).toBe("ERR_FORBIDDEN:performer_only");
    expect((await w.as(w.NUR, (db) => runningNow(db, s.visit))).running[0]).toMatchObject({ assistant_id: w.TH.staffId, may_assist: true });
    await w.finish(w.NUR, e);
    expect(await why(w.as(w.NUR, (db) => setAssistant(db, key(), e, null)))).toBe("ERR_VERSION_CONFLICT:finished");
    expect((await w.h.admin.query(`select treatment_assistant_of($1, $2) as a`, [w.A.tenantId, e])).rows[0].a).toBe(w.TH.staffId);
  });

  it("refused: other roles, another branch, another clinic", async () => {
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    for (const p of [w.BC, w.FO, w.MGR, w.PH, w.OWN]) for (const f of [() => w.as(p, (db) => setWait(db, key(), e, true)), () => w.as(p, (db) => runningNow(db)), () => w.as(p, (db) => notesWaiting(db))]) expect(await why(f()), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR]) {
      expect(await why(w.as(p, (db) => setWait(db, key(), e, true)))).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(w.as(p, (db) => setAssistant(db, key(), e, null)))).toMatch(/^ERR_NOT_FOUND/);
      expect(JSON.stringify(await w.as(p, (db) => runningNow(db, s.visit)))).not.toContain(e);
    }
  });
});

describe("several notes, one code", () => {
  const noted = async (body: string | null) => {
    const s = await w.ready([w.facial]);
    const e = await w.start(w.TH, s.visit, s.items[0]);
    await w.finish(w.TH, e);
    if (body) await w.as(w.TH, (db) => keepNote(db, key(), e, body));
    return e;
  };
  const screen = async (ids: string[]) => (await w.as(w.TH, (db) => notesWaiting(db))).filter((n) => ids.includes(n.execution_id) && n.note).map((n) => ({ execution: n.execution_id, seen: n.note!.written_at, points: n.points_version }));
  const signedOf = async (e: string) => (await w.h.admin.query(`select signed_by, content_hash from treatment_notes where execution_id = $1 and signed_at is not null`, [e])).rows;

  it("each note is read in full and signed with a hash of its own; one changed since is left out and named; an unwritten one cannot be ticked", async () => {
    const [a, b, c, none] = [await noted("Kulit tenang setelah facial"), await noted("Kemerahan ringan di pipi"), await noted("Tanpa keluhan"), await noted(null)];
    const list = await w.as(w.TH, (db) => notesWaiting(db));
    expect(list.find((n) => n.execution_id === a)).toMatchObject({ patient_name: "Pasien Ruang", note: { body: "Kulit tenang setelah facial" }, product_missing: false });
    expect(list.find((n) => n.execution_id === none)!.note).toBeNull();
    const ticked = await screen([a, b, c]);
    expect(ticked).toHaveLength(3);
    await w.as(w.TH, (db) => keepNote(db, key(), b, "Kemerahan dan bengkak ringan", ticked.find((t) => t.execution === b)!.seen));
    expect(await why(w.as(w.TH, (db) => signNotes(db, key(), ticked, {} as StepUp)))).toBe("ERR_FORBIDDEN:step_up_required");
    for (const e of [a, b, c]) expect(await signedOf(e)).toEqual([]);
    const out = await w.as(w.TH, (db) => signNotes(db, key(), ticked, STEP));
    expect(out.signed.sort()).toEqual([a, c].sort());
    expect(out.left).toEqual([{ execution: b, reason: "changed" }]);
    const [ha, hc] = [await signedOf(a), await signedOf(c)];
    expect([ha.length, hc.length, (await signedOf(b)).length]).toEqual([1, 1, 0]);
    expect(ha[0].content_hash).not.toBe(hc[0].content_hash);
    expect(ha[0].signed_by).toBe(w.TH.staffId);
    // pressed twice: signed once
    expect((await w.as(w.TH, (db) => signNotes(db, key(), ticked.filter((t) => t.execution === a), STEP))).left).toEqual([{ execution: a, reason: "gone" }]);
    expect(await signedOf(a)).toHaveLength(1);
  });

  it("the answer was lost and the same press is sent again: it says what that press signed; the key signs no other note (outside review 023 of 25 December)", async () => {
    const [a, b] = [await noted("Kulit lembap"), await noted("Tidak ada keluhan")];
    const [ta, tb] = [...await screen([a]), ...await screen([b])];
    const k = key();
    expect((await w.as(w.TH, (db) => signNotes(db, k, [ta], STEP))).signed).toEqual([a]);
    expect(await w.as(w.TH, (db) => signNotes(db, k, [ta], STEP))).toEqual({ signed: [a], left: [] });
    expect(await w.as(w.TH, (db) => signNotes(db, k, [tb, ta], STEP))).toEqual({ signed: [b, a], left: [] });
    expect([(await signedOf(a)).length, (await signedOf(b)).length]).toEqual([1, 1]);
  });

  it("nobody signs for another: the list and the signature are the performer's own", async () => {
    const e = await noted("Catatan terapis");
    const t = await screen([e]);
    expect((await w.as(w.DOC, (db) => notesWaiting(db))).map((n) => n.execution_id)).not.toContain(e);
    expect((await w.as(w.DOC, (db) => signNotes(db, key(), t, STEP))).left).toEqual([{ execution: e, reason: "gone" }]);
    expect(await why(w.as(w.DOC, (db) => signNote(db, key(), e, "Catatan terapis", STEP, undefined, t[0].seen)))).toMatch(/^ERR_FORBIDDEN/);
    expect(await signedOf(e)).toEqual([]);
  });
});
