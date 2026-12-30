// One number, two callers (RAM-05, 0673): the second one is told who called it a moment ago; and the doctor's own call to a consultation room. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { examQueue } from "../../src/modules/clinical/exam/exam";
import { upsertRoom } from "../../src/modules/org/branches/branches";
import { callToRoom } from "../../src/modules/visits/doctor";
import { callTicket, pairDisplay, displayFeed, queueBoard, roomsFor, type SeenCall, seenCall, walkIn } from "../../src/modules/visits/queue/queue";
import { closeVisit } from "../../src/modules/visits/visits";
import { key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld;
let RANI: P; let BDOC: P;
const room = {} as Record<"k1" | "k2" | "laser" | "b2" | "b", string>;
const NEVER: SeenCall = { at: null, room: null };
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
let names = 0;
async function arrive() {
  const v = (await w.as(w.FO, async (db) => walkIn(db, key(), await w.patient(w.A, w.A.b1, `Pasien Panggil ${++names}`), null))).visitId;
  return { v, t: (await q(`select id from queue_tickets where visit_id = $1`, [v]))[0].id as string };
}
const ticket = async (t: string) => (await q(`select state, called_at::text as at, called_by, room_id from queue_tickets where id = $1`, [t]))[0];
const seen = async (t: string): Promise<SeenCall> => { const x = (await w.as(w.FO, (db) => queueBoard(db, null))).tickets.find((y) => y.id === t)!; return seenCall(x.calledText ?? "", x.roomId ?? ""); };
const call = (p: P, t: string, r: string, s: SeenCall, again = false) => w.as(p, (db) => callTicket(db, key(), t, r, s, again));
const own = (p: P, v: string, r: string, s: SeenCall = NEVER, again = false) => w.as(p, (db) => callToRoom(db, key(), v, r, s, again));

beforeAll(async () => {
  w = await packageWorld();
  RANI = await w.person(w.A, "fo_cashier", w.A.b1); BDOC = await w.person(w.B, "doctor", w.B.b1);
  const mk = async (p: P, b: string, name: string, kind: "consultation" | "treatment") => {
    await w.as(p, (db) => upsertRoom(db, b, { name, kind }));
    return (await q(`select id from rooms where branch_id = $1 and name = $2`, [b, name]))[0].id as string;
  };
  room.k1 = await mk(w.OWN, w.A.b1, "Konsultasi 1", "consultation"); room.k2 = await mk(w.OWN, w.A.b1, "Konsultasi 2", "consultation");
  room.laser = await mk(w.OWN, w.A.b1, "Laser 2", "treatment"); room.b2 = await mk(w.OWN, w.A.b2, "Konsultasi Dua", "consultation"); room.b = await mk(w.BOWN, w.B.b1, "Konsultasi B", "consultation");
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("the second caller (queue_call_seen)", () => {
  it("an older view is refused and changes nothing; asked and answered it goes through", async () => {
    const { t } = await arrive();
    await call(RANI, t, room.k1, NEVER);
    const before = await ticket(t);
    expect(await why(call(w.FO, t, room.laser, NEVER))).toBe("ERR_VERSION_CONFLICT:called_meanwhile");
    expect(await ticket(t)).toEqual(before);
    const b = (await w.as(w.FO, (db) => queueBoard(db, null))).tickets.find((x) => x.id === t)!;
    expect([b.roomName, b.calledBy]).toEqual(["Konsultasi 1", (await q(`select display_name from staff where id = $1`, [RANI.staffId]))[0].display_name]);
    await call(w.FO, t, room.laser, NEVER, true);
    expect(await ticket(t)).toMatchObject({ state: "called", room_id: room.laser, called_by: w.FO.staffId });
  });
  it("Panggil Ulang on the call the page shows is free, to the microsecond; so is the caller's own", async () => {
    const { t } = await arrive();
    await call(RANI, t, room.k1, NEVER);
    await call(RANI, t, room.k1, NEVER); // her own, on an old view
    const now = await seen(t);
    expect(now.at).toMatch(/\.\d{4,6}/);
    await call(w.FO, t, room.k1, now);
    expect(await why(call(RANI, t, room.k2, now))).toBe("ERR_VERSION_CONFLICT:called_meanwhile"); // that view is old by now
  });
  it("two at the same moment: one call, one question; the former app's call works as before", async () => {
    const { t } = await arrive();
    expect((await Promise.all([why(call(RANI, t, room.k1, NEVER)), why(call(w.FO, t, room.laser, NEVER))])).sort()).toEqual(["ERR_VERSION_CONFLICT:called_meanwhile", "ok"]);
    await w.as(w.FO, (db) => callTicket(db, key(), t, room.k2));
    await w.as(RANI, (db) => callTicket(db, key(), t, room.k1));
    expect(await ticket(t)).toMatchObject({ called_by: RANI.staffId, room_id: room.k1 });
  });
  it("another branch, another clinic, a room elsewhere", async () => {
    const { t } = await arrive();
    for (const p of [w.FO2, w.BMGR]) expect(await why(call(p, t, room.k1, NEVER)), p.role).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [w.NUR, w.DOC]) expect(await why(call(p, t, room.k1, NEVER)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const r of [room.b2, room.b]) expect(await why(call(w.FO, t, r, NEVER))).toBe("ERR_NOT_FOUND:room not found");
    expect(await ticket(t)).toMatchObject({ state: "waiting", at: null, room_id: null });
  });
});

describe("Panggil ke Ruang Periksa (room_call)", () => {
  it("the doctor calls to a consultation room, takes nobody by it, and the display shows the number and the room", async () => {
    const { v, t } = await arrive();
    await own(w.DOC, v, room.k2);
    expect(await ticket(t)).toMatchObject({ state: "called", room_id: room.k2, called_by: w.DOC.staffId });
    expect(await q(`select 1 from visit_doctors where visit_id = $1`, [v])).toEqual([]);
    const { token } = await w.as(w.MGR, (db) => pairDisplay(db, key(), null, "TV Ruang"));
    const feed = JSON.stringify(await displayFeed(w.app, token!));
    expect(feed).toContain("Konsultasi 2");
    expect(feed).not.toMatch(/Pasien Panggil/);
    const mine = (await w.as(w.DOC, (db) => examQueue(db, w.A.b1)));
    expect(mine.rooms!.map((r) => r.name)).toEqual(["Konsultasi 1", "Konsultasi 2"]);
    expect(mine.visits.find((x) => x.id === v)!.ticket).toMatchObject({ state: "called", room_name: "Konsultasi 2" });
  });
  it("the desk called her elsewhere meanwhile: asked first", async () => {
    const { v, t } = await arrive();
    await call(RANI, t, room.laser, NEVER);
    expect(await why(own(w.DOC, v, room.k1))).toBe("ERR_VERSION_CONFLICT:called_meanwhile");
    await own(w.DOC, v, room.k1, NEVER, true);
    expect((await ticket(t)).room_id).toBe(room.k1);
  });
  it("a treatment room, a room elsewhere, other roles, another branch and clinic, no running number", async () => {
    const { v, t } = await arrive();
    for (const r of [room.laser, room.b2, room.b]) expect(await why(own(w.DOC, v, r))).toBe("ERR_NOT_FOUND:room not found");
    for (const p of [w.NUR, w.BC, w.FO, w.OWN]) expect(await why(own(p, v, room.k1)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [{ ...w.DOC, branch: w.A.b2 }, BDOC]) expect(await why(own(p, v, room.k1))).toBe("ERR_NOT_FOUND:visit not found");
    expect((await ticket(t)).state).toBe("waiting");
    await q(`update queue_tickets set state = 'done' where id = $1`, [t]);
    expect(await why(own(w.DOC, v, room.k1))).toBe("ERR_VERSION_CONFLICT:no_ticket");
    const none = await w.visit(await w.patient(w.A, w.A.b1, "Pasien Tanpa Nomor"), w.A.b1);
    expect(await why(own(w.DOC, none, room.k1))).toBe("ERR_VERSION_CONFLICT:no_ticket");
    await w.as(w.FO, (db) => closeVisit(db, key(), v));
    expect(await why(own(w.DOC, v, room.k1))).toBe("ERR_VERSION_CONFLICT:visit_closed");
  });
});

describe("the order of the rooms", () => {
  it("the booked room first, under the consultation rooms while she goes to the doctor; a posted time is taken only as the database wrote it", () => {
    const rooms = [{ id: "k1", kind: "consultation" }, { id: "k2", kind: "consultation" }, { id: "a", kind: "treatment" }, { id: "b", kind: "treatment" }];
    const ids = (needsDoctor: boolean, booked: string | null) => roomsFor(rooms, { needsDoctor, bookedRoom: booked ? { id: booked, name: booked } : null }).map((r) => r.id).join();
    expect([ids(true, "b"), ids(false, "b"), ids(true, null), ids(true, "gone")]).toEqual(["k1,k2,b,a", "b,k1,k2,a", "k1,k2,a,b", "k1,k2,a,b"]);
    expect(seenCall("2026-12-30T03:20:01.123456+00:00", "x")).toEqual({ at: "2026-12-30T03:20:01.123456+00:00", room: null });
    expect(seenCall("now()", "").at).toBeNull();
  });
});
