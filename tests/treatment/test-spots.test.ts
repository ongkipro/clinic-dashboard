// CF-10: Tes spot: made by a doctor or nurse, called on the typed day, seen at the start, never a block.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { followUpCalls } from "../../src/modules/treatment/calls";
import { addSpot, recordSpot, type SpotInput, spotFor, testSpots } from "../../src/modules/treatment/test-spots";
import { key, type P, roomWorld, why, type World } from "./room-world";

let w: World;
let dev: string;
beforeAll(async () => { w = await roomWorld(); dev = await w.device("laser", "Laser Q"); }, 300_000);
afterAll(async () => { await w?.close(); });
const plus = (n: number) => new Date(Date.now() + 7 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);
const spot = (o: Partial<SpotInput> = {}) => ({ versionId: w.laser, deviceId: dev, area: "Belakang telinga kiri", fields: { energi: "1.2" }, lookOn: plus(7), ...o }) as SpotInput;
const read = (p: P, visit: string) => w.as(p, (db) => testSpots(db, visit));

describe("test spots", () => {
  it("skin IV without a spot: one quiet line; then the spot, the call on its day, the result, and it stands at the next start in another branch", async () => {
    const old = await w.ready([w.laser], { exam: { template_key: "kulit_umum", template_values: { fitzpatrick: "IV" } } });
    const t0 = await read(w.TH, old.visit);
    expect(spotFor(t0, old.items[0])).toEqual({ quiet: "IV" });
    expect(t0).toMatchObject({ may: false, services: [], devices: [] });
    const k = key();
    const { spotId } = await w.as(w.NUR, (db) => addSpot(db, k, old.visit, spot()));
    expect((await w.as(w.NUR, (db) => addSpot(db, k, old.visit, spot()))).replayed).toBe(true);
    const t1 = await read(w.NUR, old.visit);
    expect(t1.spots).toMatchObject([{ id: spotId, settings: "1,2 J/cm2", area: "Belakang telinga kiri", result: null, look_on: plus(7) }]);
    expect(t1.services.map((s) => s.name)).toEqual(["Laser Toning"]);
    const calls = (await w.as(w.NUR, (db) => followUpCalls(db, "next"))).calls.filter((c) => c.visit_id === old.visit);
    expect(calls).toMatchObject([{ due_on: plus(7), test_spots: "Laser Toning, Belakang telinga kiri" }]);
    const desk = (await w.as(w.FO, (db) => followUpCalls(db, "next"))).calls.find((c) => c.id === calls[0].id)!;
    expect(JSON.stringify(desk)).not.toMatch(/Laser|telinga/);
    await w.as(w.DOC, (db) => recordSpot(db, key(), spotId, { result: "safe" }));
    expect(await why(w.as(w.NUR, (db) => recordSpot(db, key(), spotId, { result: "postponed" })))).toBe("ERR_VERSION_CONFLICT:result_changed"); // not read
    const next = await w.ready([w.laser, w.facial], { pid: old.pid, at2: true });
    const t2 = await read(w.NUR2, next.visit);
    expect(spotFor(t2, next.items[0])).toMatchObject({ spot: { result: "safe", branch: "Cabang R1" } });
    expect(spotFor(t2, next.items[1])).toBeNull(); // a facial asks for none
    await w.start(w.NUR2, next.visit, next.items[0]); // never a block, with or without
  });

  it("wrong input names itself; salah catat leaves the lists and stays stored", async () => {
    const s = await w.ready([w.laser]);
    const add = (o: Partial<SpotInput>, p = w.NUR) => why(w.as(p, (db) => addSpot(db, key(), s.visit, spot(o))));
    expect(await add({ versionId: w.facial })).toBe("ERR_INVALID_INPUT:service");
    expect(await add({ lookOn: plus(0) })).toBe("ERR_INVALID_INPUT:look_on");
    expect(await add({ lookOn: plus(120) })).toBe("ERR_INVALID_INPUT:look_on");
    expect(await add({ deviceId: await w.device("hifu", "HIFU") })).toBe("ERR_INVALID_INPUT:device");
    expect(await add({ mediaId: crypto.randomUUID() })).toMatch(/^ERR_NOT_FOUND/);
    const { spotId } = await w.as(w.DOC, (db) => addSpot(db, key(), s.visit, spot()));
    expect(await why(w.as(w.NUR, (db) => recordSpot(db, key(), spotId, { result: "other_settings" })))).toMatch(/^ERR_INVALID_INPUT/);
    await w.as(w.NUR, (db) => recordSpot(db, key(), spotId, { result: "other_settings", note: "Ulang dengan 1,0 J" }));
    await w.as(w.NUR, (db) => recordSpot(db, key(), spotId, { result: "void", note: "Pasien keliru", seen: "other_settings" }));
    expect((await read(w.NUR, s.visit)).spots).toEqual([]);
    expect((await w.h.admin.query(`select count(*)::int as n from test_spot_results where spot_id = $1`, [spotId])).rows[0].n).toBe(2);
    // the audit log says that it was read, never how the skin reacted (outside review 019 of 25 December)
    expect((await w.h.admin.query(`select distinct reason_code from audit_events where object_id = $1 and reason_code like 'test_spot%' order by 1`, [s.visit])).rows.map((r) => r.reason_code)).toEqual(["test_spot_read", "test_spot_recorded", "test_spots_viewed"]);
    await w.closeVisit(s.visit);
    expect(await add({})).toBe("ERR_VERSION_CONFLICT:visit_closed");
  });

  it("refused: therapist and desk, another branch, another clinic", async () => {
    const s = await w.ready([w.laser]);
    const { spotId } = await w.as(w.DOC, (db) => addSpot(db, key(), s.visit, spot()));
    expect(await why(w.as(w.TH, (db) => addSpot(db, key(), s.visit, spot())))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(w.as(w.TH, (db) => recordSpot(db, key(), spotId, { result: "safe" })))).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.FO, w.BC, w.MGR, w.PH, w.OWN]) expect(await why(read(p, s.visit)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR, w.BDOC]) {
      expect(await why(read(p, s.visit)), p.role).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(w.as(p, (db) => recordSpot(db, key(), spotId, { result: "safe" }))), p.role).toMatch(/^ERR_NOT_FOUND/);
      expect(await why(w.as(p, (db) => addSpot(db, key(), s.visit, spot()))), p.role).toMatch(/^ERR_NOT_FOUND/);
    }
  });
});
