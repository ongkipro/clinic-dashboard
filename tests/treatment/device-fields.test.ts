// CF-2: the settings of a device in fields, several areas in one save, and numbers of the last session that need a tick. The list of the form equals the
// list of the database; no number comes from the app.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { areasOf } from "../../src/app/(app)/ruang/device-areas";
import { type DeviceArea, recordDeviceLine, recordDeviceLines, roomNotes } from "../../src/modules/safety/delegation";
import { DEVICE_FIELDS, storedValue } from "../../src/modules/treatment/device-fields";
import { lastSessions } from "../../src/modules/treatment/record";
import { key, roomWorld, why, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });
const lines = (e: string) => w.h.admin.query(`select id, area, settings, fields, shots, copied_from from treatment_device_lines where execution_id = $1 order by recorded_at, area`, [e]).then((r) => r.rows);

describe("the list of fields", () => {
  it("is the same in the form and in the database", async () => {
    for (const [type, list] of Object.entries(DEVICE_FIELDS)) {
      const db = (await w.h.admin.query(`select key, word, unit, decimals from device_field_list($1) order by n`, [type])).rows;
      expect(db, type).toEqual(list.map(({ key: k, word, unit, decimals }) => ({ key: k, word, unit, decimals })));
    }
    for (const type of ["centrifuge", "led", "x"]) expect((await w.h.admin.query(`select 1 from device_field_list($1)`, [type])).rowCount).toBe(0);
  });
  it("a value is a number above zero with the decimals of its field", () => {
    const energy = DEVICE_FIELDS.laser[1], shots = DEVICE_FIELDS.laser[5];
    expect(["1,6", "1,60", "12"].map((x) => storedValue(energy, x))).toEqual(["1.6", "1.6", "12"]);
    expect(["", "0", "-1", "1,666", "abc"].map((x) => storedValue(energy, x))).toEqual([null, null, null, null, null]);
    expect(storedValue(shots, "1200")).toBe("1200");
    expect(storedValue(shots, "12,5")).toBeNull();
  });
  it("the sheet names the area and the field that is wrong, and asks for the tick", () => {
    const row = (x: object) => JSON.stringify([{ area: "Pipi kanan", values: {}, other: "", ...x }]);
    expect(areasOf("laser", row({ values: { energi: "1,666" } }))).toEqual({ error: "Pipi kanan: energi ditulis dengan angka di atas nol, paling banyak 2 angka di belakang koma." });
    expect(areasOf("laser", row({ values: { energi: "1,6" }, from: crypto.randomUUID() }))).toEqual({ error: 'Pipi kanan: centang "Ini yang dipakai hari ini", atau hapus area ini.' });
    expect(areasOf("laser", row({}))).toEqual({ error: "Pipi kanan: isi paling sedikit satu angka dari layar alat." });
    expect(areasOf("", row({ other: "Program 2" }))).toEqual({ areas: [{ area: "Pipi kanan", settings: "Program 2" }] });
    expect(areasOf("laser", "x")).toHaveProperty("error");
  });
});

describe("recording", () => {
  it("two areas in one save come back at the next session; a copy needs the tick, the same patient and the same device", async () => {
    const [dev, other] = [await w.device("laser", "Laser A"), await w.device("laser", "Laser B")];
    const s1 = await w.ready([w.laser]);
    const e1 = await w.start(w.NUR, s1.visit, s1.items[0]);
    const k = key();
    const areas: DeviceArea[] = [{ area: "Pipi kanan", fields: { panjang_gelombang: "1064", energi: "1.6", spot: "8", tembakan: "1200" } }, { area: "Pipi kiri", fields: { panjang_gelombang: "1064", energi: "1.4", lain: "Mode toning" } }];
    const one = await w.as(w.NUR, (db) => recordDeviceLines(db, k, e1, dev, areas));
    expect(await w.as(w.NUR, (db) => recordDeviceLines(db, k, e1, dev, areas))).toMatchObject({ lineIds: one.lineIds, replayed: true }); // pressed twice
    expect(await lines(e1)).toMatchObject([{ area: "Pipi kanan", settings: "1064 nm, 1,6 J/cm2, spot 8 mm, 1200 tembakan", shots: 1200 }, { area: "Pipi kiri", settings: "1064 nm, 1,4 J/cm2, Mode toning", shots: null }]);
    // all or none
    expect(await why(w.as(w.NUR, (db) => recordDeviceLines(db, key(), e1, dev, [areas[0], { area: "Dahi", fields: { energi: "0" } }])))).toBe("ERR_INVALID_INPUT:settings");
    expect(await why(w.as(w.NUR, (db) => recordDeviceLines(db, key(), e1, dev, [])))).toBe("ERR_INVALID_INPUT:areas");
    for (const fields of [{ kartrid: "3" }, { energi: "1,6" }, { energi: "1.666" }, { tembakan: "2.5" }, {}]) {
      expect(await why(w.as(w.NUR, (db) => recordDeviceLine(db, key(), e1, { deviceId: dev, area: "Dahi", fields: fields as Record<string, string> }))), JSON.stringify(fields)).toBe("ERR_INVALID_INPUT:settings");
    }
    expect(await lines(e1)).toHaveLength(2);
    await w.finish(w.NUR, e1); await w.closeVisit(s1.visit);

    const s2 = await w.ready([w.laser], { pid: s1.pid });
    const e2 = await w.start(w.NUR, s2.visit, s2.items[0]);
    const prev = (await w.as(w.NUR, (db) => roomNotes(db, s2.visit))).items.find((i) => i.plan_item_id === s2.items[0])!.previous;
    expect(prev.map((p) => [p.area, p.fields?.energi])).toEqual([["Pipi kanan", "1.6"], ["Pipi kiri", "1.4"]]);
    expect((await w.as(w.NUR, (db) => lastSessions(db, s2.visit))).items[0].sessions[0].devices.map((d) => d.area)).toEqual(["Pipi kanan", "Pipi kiri"]);
    const copy = (x: object = {}, deviceId = dev) => why(w.as(w.NUR, (db) => recordDeviceLines(db, key(), e2, deviceId, [{ area: "Pipi kanan", fields: { energi: "1.6" }, copiedFrom: prev[0].id, confirmed: true, ...x }])));
    expect(await copy({ confirmed: false })).toBe("ERR_INVALID_INPUT:copied_unconfirmed");
    expect(await copy({}, other)).toMatch(/^ERR_NOT_FOUND/);
    expect(await copy()).toBe("ok");
    expect(await lines(e2)).toMatchObject([{ copied_from: prev[0].id, fields: { energi: "1.6" } }]);
    // another patient's line is not a source
    const s3 = await w.ready([w.laser]);
    const e3 = await w.start(w.NUR, s3.visit, s3.items[0]);
    expect(await why(w.as(w.NUR, (db) => recordDeviceLine(db, key(), e3, { deviceId: dev, area: "Dahi", fields: { energi: "1.6" }, copiedFrom: prev[0].id, confirmed: true })))).toMatch(/^ERR_NOT_FOUND/);
  }, 60_000);

  it("an old line in words stays, a correction brings it into fields, and the old line stays", async () => {
    const dev = await w.device("ipl", "IPL A");
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    const lineId = (await w.h.admin.query(`insert into treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, recorded_by, recorded_as) values ($1, $2, $3, $4, 'Dahi', $5, $6, 'nurse') returning id`, [w.A.tenantId, w.A.b1, e, dev, "560 nm, 16 J", w.NUR.staffId])).rows[0].id as string; // from before the fields (0487)
    await w.as(w.NUR, (db) => recordDeviceLine(db, key(), e, { deviceId: dev, area: "Dahi", fields: { filter: "560", energi: "16" }, corrects: lineId }));
    const now = (await w.as(w.NUR, (db) => roomNotes(db, s.visit))).items.find((i) => i.plan_item_id === s.items[0])!.lines;
    expect(now).toMatchObject([{ settings: "filter 560 nm, 16 J/cm2", fields: { filter: "560" } }]);
    expect((await lines(e)).map((l) => l.settings)).toEqual(["560 nm, 16 J", "filter 560 nm, 16 J/cm2"]);
  });

  it("refused: another role, another branch, another clinic", async () => {
    const dev = await w.device("rf", "RF A");
    const s = await w.ready([w.laser]);
    const e = await w.start(w.NUR, s.visit, s.items[0]);
    const save = (p: Parameters<World["as"]>[0]) => why(w.as(p, (db) => recordDeviceLines(db, key(), e, dev, [{ area: "Pipi", fields: { daya: "30" } }])));
    for (const p of [w.BC, w.FO, w.MGR, w.PH]) expect(await save(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR]) expect(await save(p), p.role).toMatch(/^ERR_NOT_FOUND/);
    expect(await lines(e)).toEqual([]);
  });
});
