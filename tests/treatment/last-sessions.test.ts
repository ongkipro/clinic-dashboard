// CF-1: Sesi Lalu and Instruksi Dokter in the room. Sessions of another branch, the signed instruction, the skin type; refused after the visit closed, for
// another role, another branch and another clinic; audited.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { recordDeviceLine } from "../../src/modules/safety/delegation";
import { keepNote, lastSessions, signNote } from "../../src/modules/treatment/record";
import { key, roomWorld, STEP, why, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });

describe("the last sessions", () => {
  it("a nurse sees the session of the other branch with settings of all areas and the signed note, and the doctor's instruction", async () => {
    const dev = await w.device("facial_machine", "Laser B2", w.A.b2);
    const old = await w.ready([w.laser], { at2: true, exam: { template_key: "kulit_umum", template_values: { fitzpatrick: "IV" } } });
    const e = await w.start(w.NUR2, old.visit, old.items[0]);
    for (const area of ["Pipi kanan", "Pipi kiri"]) await w.as(w.NUR2, (db) => recordDeviceLine(db, key(), e, { deviceId: dev, area, settings: `1064 nm, ${area === "Pipi kanan" ? "1,6" : "1,4"} J/cm2` }));
    await w.finish(w.NUR2, e);
    // the same laser for another patient, later: it never stands in this patient's list
    const other = await w.ready([w.laser], { at2: true });
    await w.finish(w.NUR2, await w.start(w.NUR2, other.visit, other.items[0]));
    const now = await w.ready([{ version: w.laser, dose_micro: 2_000_000, dose_unit: "unit", note: "Hindari bibir" }, w.facial], { pid: old.pid, exam: { plan_note: "Energi rendah dulu" } });
    const first = await w.as(w.NUR, (db) => lastSessions(db, now.visit));
    expect(first.skin).toMatchObject({ value: "IV" });
    const item = first.items.find((i) => i.plan_item_id === now.items[0])!;
    expect(item.orders[0]).toMatchObject({ dose_micro: 2_000_000, dose_unit: "unit", note: "Hindari bibir", plan_note: "Energi rendah dulu", visit_here: true });
    expect(item.sessions).toHaveLength(1);
    expect(item.sessions[0]).toMatchObject({ branch: "Cabang R2", same_service: true, notes: [] });
    expect(item.sessions[0].devices.map((d) => d.area)).toEqual(["Pipi kanan", "Pipi kiri"]);
    expect(first.items.find((i) => i.plan_item_id === now.items[1])!.sessions).toEqual([]); // a facial is another kind
    expect(first.recent.map((r) => r.execution_id)).toEqual([e]);
    // a note counts once it is signed
    await w.as(w.NUR2, (db) => keepNote(db, key(), e, "Kemerahan ringan"));
    expect((await w.as(w.TH, (db) => lastSessions(db, now.visit))).recent[0].notes).toEqual([]);
    const seen = (await w.h.admin.query(`select written_at::text as t from treatment_notes where execution_id = $1`, [e])).rows[0].t as string;
    await w.as(w.NUR2, (db) => signNote(db, key(), e, "Kemerahan ringan", STEP, undefined, seen));
    expect((await w.as(w.DOC, (db) => lastSessions(db, now.visit))).recent[0].notes).toMatchObject([{ body: "Kemerahan ringan" }]);
    expect((await w.h.admin.query(`select count(*)::int as n from audit_events where object_id = $1 and reason_code = 'last_sessions_viewed'`, [now.visit])).rows[0].n).toBe(3);
  });

  it("at most three, the same kind counts, another kind does not", async () => {
    const pid = await w.patient();
    for (const v of [w.facial, w.facial2, w.facial, w.facial]) { const s = await w.ready([v], { pid }); await w.finish(w.TH, await w.start(w.TH, s.visit, s.items[0])); await w.closeVisit(s.visit); }
    const now = await w.ready([w.facial], { pid });
    const i = (await w.as(w.TH, (db) => lastSessions(db, now.visit))).items.find((x) => x.plan_item_id === now.items[0])!;
    expect(i.sessions.map((s) => s.same_service)).toEqual([true, true, false]);
  });

  it("nothing of an unsigned examination is an instruction", async () => {
    const s = await w.ready([{ version: w.facial, note: "Belum final" }], { sign: false, exam: { plan_note: "Draf" } });
    const r = await w.as(w.NUR, (db) => lastSessions(db, s.visit));
    expect(r).toMatchObject({ skin: null, items: [{ orders: [] }] });
    expect(JSON.stringify(r)).not.toMatch(/Belum final|Draf/);
  });

  it("refused: another role, another branch, another clinic, and once the visit is closed", async () => {
    const s = await w.ready([w.facial]);
    const read = (p: Parameters<World["as"]>[0]) => why(w.as(p, (db) => lastSessions(db, s.visit)));
    for (const p of [w.BC, w.FO, w.MGR, w.PH, w.OWN]) expect(await read(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.DOC2, w.BNUR, w.BDOC]) expect(await read(p), p.role).toMatch(/^ERR_NOT_FOUND/);
    expect(await read(w.TH)).toBe("ok");
    await w.closeVisit(s.visit);
    expect(await read(w.NUR)).toMatch(/^ERR_NOT_FOUND/);
  });
});
