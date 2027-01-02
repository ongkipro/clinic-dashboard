// ENG-03 and ENG-05 (0678): a strength of twice or half the last session is asked once and the tick binds to what was shown; counts are added once without touching
// the settings; the room reads the "ya" answers that matter under the machine. The rule of the form equals the rule of the database in every case here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { areasOf, countsOf } from "../../src/app/(app)/ruang/device-areas";
import { saveAnswers, type SafetyAnswers } from "../../src/modules/clinical/exam/exam";
import { type DeviceArea, recordDeviceCounts, recordDeviceLine, recordDeviceLines, roomNotes } from "../../src/modules/safety/delegation";
import { DEVICE_FIELDS, type Fields, STRENGTH, strengthAsk, type StrengthAsk, wordsOf } from "../../src/modules/treatment/device-fields";
import { key, type P, roomWorld, why, type World } from "./room-world";

let w: World;
beforeAll(async () => { w = await roomWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });
type Visit = { visit: string; item: string; e: string; pid: string };
const visitOf = async (pid?: string, who: P = w.NUR, service = w.laser): Promise<Visit> => {
  const s = await w.ready([service], { pid, at2: who.branch === w.A.b2 });
  return { visit: s.visit, item: s.items[0], e: await w.start(who, s.visit, s.items[0]), pid: s.pid };
};
const save = (v: Visit, device: string, areas: DeviceArea[], who: P = w.NUR, k = key()) => w.as(who, (db) => recordDeviceLines(db, k, v.e, device, areas));
const itemOf = async (v: Visit, who: P = w.NUR) => (await w.as(who, (db) => roomNotes(db, v.visit))).items.find((i) => i.plan_item_id === v.item)!;
const rows = (v: Visit) => w.h.admin.query(`select id, area, settings, fields, shots, corrects, recorded_by, strength_checked from treatment_device_lines where execution_id = $1 order by recorded_at, id`, [v.e]).then((r) => r.rows);
const UNCHECKED = "ERR_VERSION_CONFLICT:strength_unchecked";
/** One earlier session with these areas, then a running one of the same patient. */
async function history(device: string, past: [string, Fields][][]) {
  let pid: string | undefined;
  for (const areas of past) {
    const v = await visitOf(pid);
    pid = v.pid;
    // what was really done before is recorded with its own tick where it needs one
    for (const [area, fields] of areas) {
      const ask = strengthAsk((await itemOf(v)).strength!, device, await typeOf(device), area, fields);
      await save(v, device, [{ area, fields, ...(ask ? { checked: ask } : {}) }]);
    }
    await w.finish(w.NUR, v.e); await w.closeVisit(v.visit);
  }
  return visitOf(pid);
}
const typeOf = async (device: string) => (await w.h.admin.query(`select device_type t from branch_devices where id = $1`, [device])).rows[0].t as string;
/** The form and the database on one value: the same question, and the database stores it only with that question ticked. */
async function asked(v: Visit, device: string, area: string, fields: Fields): Promise<StrengthAsk | null> {
  const ask = strengthAsk((await itemOf(v)).strength!, device, await typeOf(device), area, fields);
  expect(await why(save(v, device, [{ area, fields }])), JSON.stringify([area, fields])).toBe(ask ? UNCHECKED : "ok");
  return ask;
}

describe("a strength far from the last session (ENG-03)", () => {
  it("has the same field and head per type in the form and in the database, and one that exists", async () => {
    for (const [type, list] of Object.entries(DEVICE_FIELDS)) {
      const db = (await w.h.admin.query(`select key, head from device_strength_fields($1)`, [type])).rows;
      expect(db, type).toEqual([{ key: STRENGTH[type].key, head: STRENGTH[type].head ?? null }]);
      // the words of a line, by which both tell that the machine was filed as another type since
      const all = { ...Object.fromEntries(list.map((x) => [x.key, x.decimals ? "1.5" : "1000"])), lain: "Mode toning" };
      for (const v of [all, { [list[0].key]: "2" }, { lain: "Mode toning" }]) expect(wordsOf(type, v as Fields)).toBe((await w.h.admin.query(`select device_fields_text($1, $2) t`, [type, JSON.stringify(v)])).rows[0].t);
      for (const k of [STRENGTH[type].key, STRENGTH[type].head]) if (k) expect(list.map((x) => x.key)).toContain(k);
    }
  });

  it("asks at twice and half, says nothing in between, on spot, without a value, and where nothing is known", async () => {
    const [dev, other] = [await w.device("laser", "Laser S1"), await w.device("laser", "Laser S2")];
    const v = await history(dev, [[["Pipi  Kanan", { panjang_gelombang: "1064", energi: "14", spot: "8" }]]]);
    expect(await asked(v, dev, "pipi kanan", { panjang_gelombang: "1064", energi: "41", spot: "8" })).toMatchObject({ key: "energi", was: "14", now: "41" });
    for (const e of ["28", "7", "1.4", "140"]) expect(await asked(v, dev, "Pipi kanan", { energi: e }), e).not.toBeNull();
    for (const e of ["27.99", "7.01", "14"]) expect(await asked(v, dev, "Pipi kanan", { energi: e }), e).toBeNull();
    expect(await asked(v, dev, "Pipi kanan", { panjang_gelombang: "1064", energi: "14", spot: "18" })).toBeNull(); // spot doubles in ordinary work
    expect(await asked(v, dev, "Pipi kanan", { spot: "8", tembakan: "500" })).toBeNull(); // no strength typed
    expect(await asked(v, dev, "Dahi", { energi: "41" })).toBeNull(); // another area
    expect(await asked(v, other, "Pipi kanan", { energi: "41" })).toBeNull(); // another machine
    expect(await asked(v, dev, "Pipi kanan", { panjang_gelombang: "532", energi: "41" })).toBeNull(); // another wavelength
    expect(await asked(await visitOf(), dev, "Pipi kanan", { energi: "41" })).toBeNull(); // first session
    // a service of its own has its own last session
    await w.finish(w.NUR, v.e); await w.closeVisit(v.visit);
    const second = await w.svc("RW-L2", "Laser Lain", "laser_non_ablative", [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "supervised" }]);
    expect(await asked(await visitOf(v.pid, w.NUR, second), dev, "Pipi kanan", { energi: "200" })).toBeNull(); // far from every line above
  }, 120_000);

  it("compares a head with its own last session, and an unknown head with the newest one", async () => {
    const hifu = await w.device("hifu", "HIFU S");
    const v = await history(hifu, [[["Wajah", { kartrid: "4.5", energi: "1" }]], [["Wajah", { kartrid: "3", energi: "0.3" }], ["Wajah", { kartrid: "1.5", energi: "0.2" }]]]);
    expect(await asked(v, hifu, "Wajah", { kartrid: "4.5", energi: "2" })).toMatchObject({ was: "1", now: "2" }); // two sessions ago
    expect(await asked(v, hifu, "Wajah", { kartrid: "4.5", energi: "1.1" })).toBeNull();
    expect(await asked(v, hifu, "Wajah", { kartrid: "2", energi: "5" })).toBeNull();
    expect(await asked(v, hifu, "Wajah", { energi: "0.3" })).toBeNull(); // one of the two lines is near
    expect(await asked(v, hifu, "Wajah", { energi: "1" })).toMatchObject({ was: "0.3" }); // else the nearest is named
  }, 120_000);

  it("RF and microneedling too; text, another unit and another branch are not compared", async () => {
    const [rf, mn, ipl] = [await w.device("rf", "RF S"), await w.device("microneedling_device", "MN S"), await w.device("ipl", "IPL S")];
    const v = await history(rf, [[["Perut", { daya: "30" }]]]);
    expect(await asked(v, rf, "Perut", { daya: "60" })).toMatchObject({ key: "daya" });
    const m = await history(mn, [[["Wajah", { kedalaman: "0.5", kecepatan: "3" }]]]);
    expect(await asked(m, mn, "Wajah", { kedalaman: "1.5", kecepatan: "3" })).toMatchObject({ key: "kedalaman" });
    expect(await asked(m, mn, "Wajah", { kedalaman: "0.5", kecepatan: "6" })).toBeNull();
    const i = await history(ipl, [[["Wajah", { filter: "560", energi: "14" }]]]);
    expect(await asked(i, ipl, "Wajah", { energi: "41" })).not.toBeNull();
    await w.h.admin.query(`update branch_devices set device_type = 'hifu' where id = $1`, [ipl]); // filed under another type since: 14 J/cm2 is no 14 J
    expect(await asked(i, ipl, "Wajah", { energi: "41" })).toBeNull();
    const two = await w.device("rf", "RF S cabang 2", w.A.b2);
    const there = await visitOf(v.pid, w.NUR2);
    expect((await itemOf(there, w.NUR2)).strength).toEqual([]);
    expect(await why(save(there, two, [{ area: "Perut", fields: { daya: "60" } }], w.NUR2))).toBe("ok");
  }, 120_000);

  it("the tick binds to the line and both values, is kept with the line, and holds in a correction too", async () => {
    const dev = await w.device("laser", "Laser T");
    const v = await history(dev, [[["Pipi", { energi: "14" }]]]);
    const fields = { energi: "41" };
    const ask = (await asked(v, dev, "Pipi", fields))!;
    for (const wrong of [{ ...ask, now: "42" }, { ...ask, was: "20" }, { ...ask, line: crypto.randomUUID() }, { ...ask, key: "daya" }]) expect(await why(save(v, dev, [{ area: "Pipi", fields, checked: wrong }]))).toBe(UNCHECKED);
    expect(await why(save(v, dev, [{ area: "Pipi", fields: { energi: "42" }, checked: ask }]))).toBe(UNCHECKED); // ticked, then typed anew
    expect(await why(save(v, dev, [{ area: "Dahi", fields }, { area: "Pipi", fields }]))).toBe(UNCHECKED);
    expect(await rows(v)).toEqual([]); // all or none
    const k = key();
    const one = await save(v, dev, [{ area: "Pipi", fields, checked: ask }], w.NUR, k);
    expect(await save(v, dev, [{ area: "Pipi", fields, checked: ask }], w.NUR, k)).toMatchObject({ lineIds: one.lineIds, replayed: true });
    expect(await rows(v)).toMatchObject([{ fields, strength_checked: { ...ask, by: w.NUR.staffId } }]);
    expect((await itemOf(v)).lines[0]).toMatchObject({ checked: ask, checked_by: null }); // the same person wrote and confirmed it
    expect((await itemOf(v)).lines[0].checked).toEqual(ask); // no staff id in what the page reads
    // the next person who touches the line is asked again
    const fix = (x: Partial<DeviceArea>) => why(w.as(w.DOC, (db) => recordDeviceLine(db, key(), v.e, { deviceId: dev, area: "Pipi", fields: { energi: "41", spot: "8" }, corrects: one.lineIds[0], ...x })));
    expect(await fix({})).toBe(UNCHECKED);
    expect(await fix({ checked: ask })).toBe("ok");
  }, 120_000);

  it("words instead of fields do not pass a machine that has a strength, in a new line or a correction", async () => {
    const [dev, other] = [await w.device("laser", "Laser X1"), await w.device("facial_machine", "Mesin X2")];
    const v = await history(dev, [[["Pipi", { energi: "14" }]]]);
    const line = (x: object, deviceId = dev) => why(w.as(w.NUR, (db) => recordDeviceLine(db, key(), v.e, { deviceId, area: "Pipi", ...x })));
    expect(await line({ settings: "Energi 41 J/cm2" })).toBe("ERR_INVALID_INPUT:settings");
    expect(await why(save(v, dev, [{ area: "Pipi", settings: "Energi 41 J/cm2" }]))).toBe("ERR_INVALID_INPUT:settings");
    const old = (await w.h.admin.query(`insert into treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, recorded_by, recorded_as) values ($1, $2, $3, $4, 'Dahi', $5, $6, 'nurse') returning id`, [w.A.tenantId, w.A.b1, v.e, dev, "Program 2", w.NUR.staffId])).rows[0].id as string;
    expect(await line({ settings: "Energi 41 J/cm2", corrects: old })).toBe("ERR_INVALID_INPUT:settings");
    expect(await line({ fields: { lain: "Program 3" }, corrects: old })).toBe("ok"); // what both the present and the earlier sheet post for an old line in words
    expect(await line({ settings: "Program 2, 15 menit" }, other)).toBe("ok");
  }, 120_000);

  it("an area typed or pasted with a tab, a line break or a no-break space is the same area, in the form and in the database", async () => {
    const dev = await w.device("laser", "Laser Y");
    const v = await history(dev, [[["Pipi kanan", { energi: "14" }]]]);
    for (const area of ["\tPipi kanan", "Pipi kanan\n", "\u00a0Pipi\u00a0kanan\u00a0", "Pipi\u2003\r\n KANAN", "\ufeffpipi\u3000kanan\v"]) expect(await asked(v, dev, area, { energi: "41" }), JSON.stringify(area)).not.toBeNull();
    const ask = (await asked(v, dev, "\tPipi\u00a0 kanan\n", { energi: "41" }))!;
    await save(v, dev, [{ area: "\tPipi\u00a0 kanan\n", fields: { energi: "41" }, checked: ask }]);
    expect(await rows(v)).toMatchObject([{ area: "Pipi kanan", strength_checked: ask }]);
    expect(await why(save(v, dev, [{ area: "\u00a0\t ", fields: { energi: "5" } }]))).toBe("ERR_INVALID_INPUT:area");
  }, 120_000);

  it("a line of the same head decides before one of that session without a head", async () => {
    const dev = await w.device("laser", "Laser Z");
    const v = await history(dev, [[["Pipi", { panjang_gelombang: "1064", energi: "10" }], ["Pipi", { energi: "20" }]]]);
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "1064", energi: "25" })).toMatchObject({ was: "10" });
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "1064", energi: "12" })).toBeNull();
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "532", energi: "25" })).toBeNull(); // only the unknown head is left to compare, and it is near
    expect(await asked(v, dev, "Pipi", { energi: "25" })).toBeNull();
  }, 120_000);

  it("the last line of the very same head decides, also from before a session without a head", async () => {
    const dev = await w.device("laser", "Laser AB");
    const v = await history(dev, [[["Pipi", { panjang_gelombang: "1064", energi: "2" }]], [["Pipi", { energi: "10" }]]]);
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "1064", energi: "8" })).toMatchObject({ was: "2" });
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "1064", energi: "3" })).toBeNull();
    expect(await asked(v, dev, "Pipi", { panjang_gelombang: "532", energi: "8" })).toBeNull(); // never used: the newest, without a head
    expect(await asked(v, dev, "Pipi", { energi: "3" })).toMatchObject({ was: "10" });
  }, 120_000);

  it("an old tab: the earlier line was corrected after the sheet was opened", async () => {
    const dev = await w.device("laser", "Laser U");
    const a = await visitOf();
    const { lineIds: [line] } = await save(a, dev, [{ area: "Pipi", fields: { energi: "14" } }]);
    await w.finish(w.NUR, a.e); await w.closeVisit(a.visit);
    const v = await visitOf(a.pid);
    const shown = strengthAsk((await itemOf(v)).strength!, dev, "laser", "Pipi", { energi: "41" })!;
    await w.as(w.NUR, (db) => recordDeviceLine(db, key(), a.e, { deviceId: dev, area: "Pipi", fields: { energi: "12" }, corrects: line }));
    expect(await why(save(v, dev, [{ area: "Pipi", fields: { energi: "41" }, checked: shown }]))).toBe(UNCHECKED);
    expect(await asked(v, dev, "Pipi", { energi: "41" })).toMatchObject({ was: "12" });
  }, 120_000);

  it("the sheet posts the tick, and refuses zero and a wrong comma before anything else", () => {
    const ask = { key: "energi", line: crypto.randomUUID(), was: "14", now: "41" };
    const row = (values: object, x: object = {}) => JSON.stringify([{ area: "Pipi", values, other: "", confirmed: false, ...x }]);
    expect(areasOf("laser", row({ energi: "41" }, { checked: { ...ask, more: 1 } }))).toEqual({ areas: [{ area: "Pipi", fields: { energi: "41" }, checked: ask }] });
    expect(areasOf("laser", row({ energi: "41" }, { checked: { key: "energi" } }))).toEqual({ areas: [{ area: "Pipi", fields: { energi: "41" } }] });
    for (const bad of ["0", "0,00", "1,,4", ",4"]) expect(areasOf("laser", row({ energi: bad })), bad).toHaveProperty("error");
  });
});

describe("Isi Tembakan (ENG-03)", () => {
  it("adds the empty counts once, keeps every setting and the old row, and is no second correction", async () => {
    const dev = await w.device("laser", "Laser V");
    const v = await history(dev, [[["Pipi", { energi: "14" }]]]);
    const ask = (await asked(v, dev, "Pipi", { energi: "41" }))!;
    const { lineIds: [pipi, dahi, dagu] } = await save(v, dev, [{ area: "Pipi", fields: { energi: "41", lain: "Mode toning" }, checked: ask }, { area: "Dahi", fields: { energi: "5" } }, { area: "Dagu", fields: { energi: "5", tembakan: "90" } }]);
    const fill = (counts: { line: string; count: string }[], who: P = w.TH, k = key()) => w.as(who, (db) => recordDeviceCounts(db, k, v.e, counts));
    for (const count of ["0", "1.5", "-3", "", "x"]) expect(await why(fill([{ line: dahi, count }])), count).toBe("ERR_INVALID_INPUT:settings");
    expect(await why(fill([]))).toBe("ERR_INVALID_INPUT:counts");
    expect(await why(fill([{ line: dahi, count: "10" }, { line: dagu, count: "10" }]))).toBe("ERR_VERSION_CONFLICT:device_line_corrected"); // there already: all or none
    expect(await why(fill([{ line: dahi, count: "10" }, { line: dahi, count: "20" }]))).toBe("ERR_VERSION_CONFLICT:device_line_corrected");
    expect(await rows(v)).toHaveLength(3);
    const k = key();
    const one = await fill([{ line: pipi, count: "1200" }], w.TH, k); // Dahi is left for later
    expect(await fill([{ line: pipi, count: "1200" }], w.TH, k)).toMatchObject({ lineIds: one.lineIds, replayed: true });
    expect(await why(fill([{ line: pipi, count: "900" }]))).toBe("ERR_VERSION_CONFLICT:device_line_corrected"); // a second tab
    const all = await rows(v);
    expect(all).toHaveLength(4);
    expect(all.find((r) => r.id === pipi)).toMatchObject({ shots: null, settings: "41 J/cm2, Mode toning" });
    expect(all.at(-1)).toMatchObject({ corrects: pipi, shots: 1200, settings: "41 J/cm2, 1200 tembakan, Mode toning", recorded_by: w.TH.staffId, strength_checked: { ...ask, by: w.NUR.staffId } });
    // who confirmed the number is not who added the count
    const name = async (p: P) => (await w.h.admin.query(`select display_name n from staff where id = $1`, [p.staffId])).rows[0].n as string;
    expect((await itemOf(v)).lines.find((l) => l.area === "Pipi")).toMatchObject({ by: await name(w.TH), checked: ask, checked_by: await name(w.NUR) });
    expect((await itemOf(v)).lines.map((l) => [l.area, l.type, l.fields?.tembakan]).sort()).toEqual([["Dagu", "laser", "90"], ["Dahi", "laser", undefined], ["Pipi", "laser", "1200"]]);
    // two presses at the same time from two people: one row
    const both = await Promise.all([why(fill([{ line: dahi, count: "10" }])), why(fill([{ line: dahi, count: "11" }], w.NUR))]);
    expect(both.sort()).toEqual(["ERR_VERSION_CONFLICT:device_line_corrected", "ok"]);
  }, 120_000);

  it("is refused for text, a machine without a count, another role, branch, clinic, and after seven days", async () => {
    const [dev, rf] = [await w.device("laser", "Laser W"), await w.device("rf", "RF W")];
    const v = await visitOf();
    const { lineIds: [line] } = await save(v, dev, [{ area: "Pipi", fields: { energi: "5" } }]);
    const { lineIds: [heat] } = await save(v, rf, [{ area: "Pipi", fields: { daya: "30" } }]);
    const words = (await w.h.admin.query(`insert into treatment_device_lines (tenant_id, branch_id, execution_id, device_id, area, settings, recorded_by, recorded_as) values ($1, $2, $3, $4, 'Dahi', $5, $6, 'nurse') returning id`, [w.A.tenantId, w.A.b1, v.e, dev, "Program 2", w.NUR.staffId])).rows[0].id as string;
    const fill = (who: P, l = line) => why(w.as(who, (db) => recordDeviceCounts(db, key(), v.e, [{ line: l, count: "10" }])));
    for (const l of [heat, words]) expect(await fill(w.NUR, l)).toBe("ERR_INVALID_INPUT:counts");
    for (const p of [w.BC, w.FO, w.MGR, w.PH]) expect(await fill(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR]) expect(await fill(p), p.role).toMatch(/^ERR_NOT_FOUND/);
    const o = await visitOf();
    expect(await why(w.as(w.NUR, (db) => recordDeviceCounts(db, key(), o.e, [{ line, count: "10" }])))).toMatch(/^ERR_NOT_FOUND/); // a line of another treatment
    expect(await rows(v)).toHaveLength(3);
  }, 120_000);

  it("is refused when the machine was filed as another type since: words and unit stay as written", async () => {
    const dev = await w.device("laser", "Laser AA");
    const v = await visitOf();
    const { lineIds: [line] } = await save(v, dev, [{ area: "Pipi", fields: { energi: "10" } }]);
    const fill = () => why(w.as(w.NUR, (db) => recordDeviceCounts(db, key(), v.e, [{ line, count: "10" }])));
    await w.h.admin.query(`update branch_devices set device_type = 'hifu' where id = $1`, [dev]); // as device_upsert does
    expect(await fill()).toBe("ERR_VERSION_CONFLICT:device_type_changed");
    await w.h.admin.query(`update branch_devices set device_type = 'rf' where id = $1`, [dev]); // a type without counts: the number is not what is wrong
    expect(await fill()).toBe("ERR_VERSION_CONFLICT:device_type_changed");
    expect(await rows(v)).toMatchObject([{ id: line, settings: "10 J/cm2", shots: null }]);
    await w.h.admin.query(`update branch_devices set device_type = 'laser_ablative' where id = $1`, [dev]); // the same fields and units
    expect(await fill()).toBe("ok");
  }, 60_000);

  it("the sheet posts the filled ones only", () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const of = (x: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(x)) f.set(k, v); return countsOf(f); };
    expect(of({ [`count:${a}`]: "1200", [`count:${b}`]: " ", key: "k" })).toEqual({ counts: [{ line: a, count: "1200" }] });
    expect(of({ [`count:${a}`]: "" })).toEqual({ error: "Isi paling sedikit satu jumlah." });
    for (const bad of ["0", "1,5", "x"]) expect(of({ [`count:${a}`]: bad })).toEqual({ error: "Jumlah ditulis dengan angka di atas nol, tanpa koma." });
  });
});

describe("what the patient told the doctor (ENG-05)", () => {
  it("a centrifuge is no machine on the patient: the service still counts as one that names none", async () => {
    const prp = await w.svc("RW-PRP", "PRP Wajah", "microneedling", [{ role: "doctor", mode: "performs" }]);
    await w.h.admin.query(`insert into service_resources (tenant_id, version_id, kind, code) values ($1, $2, 'device', 'centrifuge')`, [w.A.tenantId, prp]);
    const s = await w.ready([prp]);
    expect((await w.as(w.DOC, (db) => roomNotes(db, s.visit))).items.find((i) => i.plan_item_id === s.items[0])!.device_types).toEqual([]);
  }, 60_000);
  it("gives the yes answers of this visit only, to the room roles of this branch only", async () => {
    const answers: SafetyAnswers = { sunburn: { a: "yes", note: "Kamis, di pantai" }, infection: { a: "no" }, cold_sore: { a: "unknown" }, implant: { a: "yes" }, blood_thinner: { a: "yes", note: "aspirin" } };
    const s = await w.ready([w.laser], { sign: false });
    await w.as(w.DOC, (db) => saveAnswers(db, key(), s.examId, answers));
    const said = (p: P, visit = s.visit) => w.as(p, (db) => roomNotes(db, visit)).then((n) => n.said);
    for (const p of [w.NUR, w.TH, w.DOC]) expect(await said(p), p.role).toEqual({ sunburn: { a: "yes", note: "Kamis, di pantai" }, implant: { a: "yes" } });
    for (const p of [w.BC, w.FO, w.MGR, w.PH]) expect(await why(said(p)), p.role).toMatch(/^ERR_FORBIDDEN/);
    for (const p of [w.NUR2, w.BNUR]) expect(await why(said(p)), p.role).toMatch(/^ERR_NOT_FOUND/);
    await w.closeVisit(s.visit);
    expect(await said(w.NUR)).toEqual({}); // IAM-5: a nurse reads with an open visit
    const next = await w.ready([w.laser], { pid: s.pid });
    expect(await said(w.NUR, next.visit)).toEqual({}); // sunburn is asked anew, never taken from an old sheet
  }, 60_000);
});
