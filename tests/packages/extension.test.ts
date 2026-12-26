// P18 (RULEBOOK nos. 34 LAST-DAY and 36 EXTENSION; migration package_last_day_extension): the whole last day in every branch time zone, a
// session reserved on a visit that opened in time survives midnight, one extension by the manager (SET-49), days lost through the clinic, a
// medical reason up to the SET-8 maximum, and the restore of unused sessions after expiry out of the balance that is still there.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extendPackage, expiringPackages, packageExtension, restorePackage } from "../../src/modules/packages/extension";
import { runPackageExpiryScan } from "../../src/modules/packages/expiry";
import { cancelPackage, patientPackages, reserveSession, topUpBalance } from "../../src/modules/packages/packages";
import { changeSetting } from "../../src/modules/settings/settings";
import { addDays, code, dayAt, key, type PackageWorld, packageWorld, why } from "./package-world";

let w: PackageWorld;
let item: string;
beforeAll(async () => {
  w = await packageWorld();
  item = await w.packageItem("P18-5", 5_000_000, [{ serviceItemId: w.facial, count: 5 }]);
}, 300_000);
afterAll(() => w?.close());

const sold = async (fo = w.FO, pay = 5_000_000) => {
  const pid = await w.patient(w.A, fo.branch!);
  return { pid, ...(await w.sell(fo, pid, item, pay)) };
};
const extend = (p: Parameters<PackageWorld["as"]>[0], pkg: string, x: Parameters<typeof extendPackage>[3], k = key()) => w.as(p, (db) => extendPackage(db, k, pkg, x));
const ZONES = () => [["Asia/Jakarta", w.FO, w.A.b1], ["Asia/Makassar", w.FO2, w.A.b2], ["Asia/Jayapura", w.FO3, w.A.b3]] as const;

describe("no. 34: the last day counts until midnight at the branch that sold the package", () => {
  it("works the whole last day in WIB, WITA and WIT, whatever the hour of the sale; not the day after", async () => {
    for (const [tz, fo, branch] of ZONES()) {
      const s = await sold(fo);
      await w.setEnd(s.pkg, `${dayAt(0, tz)} 00:00:01`); // sold just after midnight: the old rule ended it then
      const v = await w.visit(s.pid, branch);
      expect(await code(w.as(fo, (db) => reserveSession(db, key(), s.pkg, v))), tz).toBe("ok");
      const o = await sold(fo);
      await w.setEnd(o.pkg, `${dayAt(-1, tz)} 23:59:59`);
      const v2 = await w.visit(o.pid, branch);
      expect(await code(w.as(fo, (db) => reserveSession(db, key(), o.pkg, v2))), tz).toBe("ERR_PACKAGE_EXPIRED");
    }
  });
  it("the example of the rule: sold 23 Dec 2026 10.00 for 365 days, 23 Dec 2027 16.00 is in time and 24 Dec is not", async () => {
    const s = await sold();
    await w.setEnd(s.pkg, "2027-12-23 10:00:00");
    const r = (await w.h.admin.query(`select package_ends_at(p) > '2027-12-23 16:00+07' as late, package_ends_at(p) <= '2027-12-24 00:00+07' as over, package_last_day(p)::text d from packages p where id = $1`, [s.pkg])).rows[0];
    expect(r).toEqual({ late: true, over: true, d: "2027-12-23" });
  });
  it("the scan leaves a package alone on its last day, and closes it the day after", async () => {
    const s = await sold();
    await w.setEnd(s.pkg, `${dayAt()} 00:00:01`);
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("active");
    await w.setEnd(s.pkg, `${dayAt(-1)} 23:00:00`);
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("expired");
  });
  it("a session reserved on a visit opened in time survives midnight until that visit closes; no new one starts", async () => {
    const s = await sold();
    const v = await w.visit(s.pid, w.A.b1, "now() - interval '2 days'");
    await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("active");
    expect((await w.sessions(s.pkg)).map((x) => x.state)).toEqual(["reserved", "available", "available", "available", "available"]);
    expect(await code(w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v)))).toBe("ERR_PACKAGE_EXPIRED");
    await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [v]);
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("expired");
    expect(await w.balance(s.pid)).toBe(5_000_000);
  });
  it("a visit that opened after the last day protects nothing", async () => {
    const s = await sold();
    const v = await w.visit(s.pid, w.A.b1);
    await w.as(w.FO, (db) => reserveSession(db, key(), s.pkg, v));
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`); // the visit opened today
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("expired");
  });
});

describe("no. 36: extension of an active package", () => {
  it("the manager extends once, up to SET-49, with a reason; price and sessions stay; the second is refused; a double click is one extension", async () => {
    const s = await sold();
    await w.setEnd(s.pkg, `${dayAt(3)} 10:00:00`);
    const k = key();
    const r = await extend(w.MGR, s.pkg, { kind: "patient", days: 60, reason: "Pasien dinas luar kota" }, k);
    expect(r.last_day).toBe(addDays(dayAt(3), 60));
    expect((await extend(w.MGR, s.pkg, { kind: "patient", days: 60, reason: "Pasien dinas luar kota" }, k)).last_day).toBe(r.last_day);
    expect((await w.pkgRow(s.pkg)).last_day).toBe(addDays(dayAt(3), 60));
    expect((await w.h.admin.query(`select count(*)::int c from package_extensions where package_id = $1`, [s.pkg])).rows[0].c).toBe(1);
    expect(Number((await w.pkgRow(s.pkg)).price)).toBe(5_000_000);
    expect(await why(extend(w.OWN, s.pkg, { kind: "patient", days: 1, reason: "Sekali lagi" }))).toBe("ERR_VERSION_CONFLICT:already_extended");
  });
  it("the example of the rule: last day 23 Dec 2027 and 60 days give 21 Feb 2028", async () => {
    const s = await sold(), y = Number(dayAt().slice(0, 4)) + 1; // the same two days of next year, so the package has not ended
    await w.setEnd(s.pkg, `${y}-12-23 10:00:00`);
    expect((await extend(w.MGR, s.pkg, { kind: "patient", days: 60, reason: "Pasien dinas luar kota" })).last_day).toBe(`${y + 1}-02-21`);
  });
  it("refuses more than SET-49, zero days, no reason, a closed or ended package, and another command with the same key", async () => {
    const s = await sold();
    expect(await why(extend(w.MGR, s.pkg, { kind: "patient", days: 91, reason: "Terlalu lama" }))).toBe("ERR_INVALID_INPUT:days_over_limit");
    expect(await why(extend(w.MGR, s.pkg, { kind: "patient", days: 0, reason: "Nol hari" }))).toBe("ERR_INVALID_INPUT:days");
    expect(await why(extend(w.MGR, s.pkg, { kind: "patient", days: 10, reason: " " }))).toBe("ERR_INVALID_INPUT:reason");
    const k = key();
    await extend(w.MGR, s.pkg, { kind: "patient", days: 10, reason: "Alasan pasien" }, k);
    expect(await code(extend(w.MGR, s.pkg, { kind: "patient", days: 11, reason: "Alasan pasien" }, k))).toBe("ERR_IDEMPOTENCY_CONFLICT");
    const e = await sold();
    await w.setEnd(e.pkg, `${dayAt(-1)} 12:00:00`);
    expect(await code(extend(w.MGR, e.pkg, { kind: "patient", days: 10, reason: "Alasan pasien" }))).toBe("ERR_PACKAGE_EXPIRED");
  });
  it("SET-49 = 0 switches the manager's extension off", async () => {
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-49", branchId: null, value: 0, reason: "Uji mati" }));
    const s = await sold();
    expect(await why(extend(w.MGR, s.pkg, { kind: "patient", days: 5, reason: "Alasan pasien" }))).toBe("ERR_NOT_AVAILABLE:extension_off");
    expect((await w.as(w.MGR, (db) => packageExtension(db, s.pkg))).patient.limit).toBe(0);
    await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-49", branchId: null, value: 90, reason: "Uji nyala" }));
  });
  it("days lost through the clinic count exactly, do not use the one extension, and the same days do not count twice", async () => {
    const s = await sold();
    await w.backdate(s.pkg, 100);
    const last = (await w.pkgRow(s.pkg)).last_day as string;
    await extend(w.MGR, s.pkg, { kind: "patient", days: 10, reason: "Alasan pasien" });
    const r = await extend(w.MGR, s.pkg, { kind: "clinic", from: dayAt(-20), until: dayAt(-11), reason: "Alat rusak, ruang tutup" });
    expect([r.days, r.last_day]).toEqual([10, addDays(last, 20)]);
    expect(await why(extend(w.OWN, s.pkg, { kind: "clinic", from: dayAt(-11), until: dayAt(-5), reason: "Tumpang tindih" }))).toBe("ERR_VERSION_CONFLICT:days_already_counted");
    expect(await why(extend(w.MGR, s.pkg, { kind: "clinic", from: dayAt(-3), until: dayAt(1), reason: "Belum terjadi" }))).toBe("ERR_INVALID_INPUT:lost_days");
    expect(await why(extend(w.MGR, s.pkg, { kind: "clinic", from: dayAt(-200), until: dayAt(-190), reason: "Sebelum dibeli" }))).toBe("ERR_INVALID_INPUT:lost_days");
    expect(await code(extend(w.MGR, s.pkg, { kind: "clinic", from: dayAt(-3), until: dayAt(-3), reason: "Listrik padam" }))).toBe("ok");
  });
  it("a medical reason a doctor recorded: the owner only, up to the SET-8 maximum counted from the sale", async () => {
    const s = await sold();
    const x = { kind: "medical" as const, days: 200, doctorStaffId: w.DOC.staffId, reason: "Ditunda atas catatan dokter" };
    expect(await code(extend(w.MGR, s.pkg, x))).toBe("ERR_FORBIDDEN");
    expect(await why(extend(w.OWN, s.pkg, { ...x, doctorStaffId: w.NUR.staffId }))).toBe("ERR_INVALID_INPUT:doctor");
    expect(await why(extend(w.OWN, s.pkg, { ...x, days: 1095 - 365 + 1 }))).toBe("ERR_INVALID_INPUT:beyond_max");
    expect((await extend(w.OWN, s.pkg, { ...x, days: 1095 - 365 })).last_day).toBe(dayAt(1095));
  });
  it("wrong role, wrong branch, another clinic, a removed branch", async () => {
    const s = await sold();
    const x = { kind: "patient" as const, days: 5, reason: "Alasan pasien" };
    for (const p of [w.FO, w.BC, w.DOC, w.FH, w.FIN, w.AU, w.NUR]) expect(await code(extend(p, s.pkg, x)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(extend(w.MGR2, s.pkg, x))).toBe("ERR_FORBIDDEN");
    expect(await code(extend(w.BMGR, s.pkg, x))).toBe("ERR_NOT_FOUND");
    expect(await code(extend(w.BOWN, s.pkg, x))).toBe("ERR_NOT_FOUND");
    for (const p of [w.BC, w.DOC, w.NUR]) expect(await code(w.as(p, (db) => packageExtension(db, s.pkg))), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(w.as(w.BMGR, (db) => packageExtension(db, s.pkg)))).toBe("ERR_NOT_FOUND");
  });
  it("the history shows who, when, why and both last days; the end moves only through an extension", async () => {
    const s = await sold();
    await extend(w.MGR, s.pkg, { kind: "patient", days: 7, reason: "Alasan pasien" });
    const d = await w.as(w.MGR, (db) => packageExtension(db, s.pkg));
    expect(d.history).toHaveLength(1);
    expect(d.history[0]).toMatchObject({ kind: "patient", days: 7, reason: "Alasan pasien", old_last_day: dayAt(365), new_last_day: dayAt(372), by_role: "manager" });
    expect(d.patient).toMatchObject({ limit: 90, used: true });
    // the reason stays with owner and manager
    expect((await w.as(w.FO, (db) => packageExtension(db, s.pkg))).history[0].reason).toBeNull();
    await expect(w.h.admin.query(`update packages set validity_end = validity_end + interval '1 day' where id = $1`, [s.pkg])).rejects.toMatchObject({ code: "42501" });
    await expect(w.h.admin.query(`update package_extensions set days = 9 where package_id = $1`, [s.pkg])).rejects.toMatchObject({ code: "42501" });
    await expect(w.h.admin.query(`delete from package_extensions where package_id = $1`, [s.pkg])).rejects.toMatchObject({ code: "42501" });
  });
  it("follow-ups of the old last day close, and the new last day gets its own", async () => {
    const s = await sold();
    await w.setEnd(s.pkg, `${dayAt(5)} 10:00:00`);
    await w.worker.query(`select followup_scan_tenant($1)`, [w.A.tenantId]);
    const rows = async () => (await w.h.admin.query(`select step, state from followups where source_id = $1 and rule_code = 'package_expiry' order by created_at, step`, [s.pkg])).rows;
    expect(await rows()).toEqual([{ step: "d7", state: "open" }]);
    await extend(w.MGR, s.pkg, { kind: "patient", days: 1, reason: "Alasan pasien" });
    expect(await rows()).toEqual([{ step: "d7", state: "dismissed" }]);
    await w.worker.query(`select followup_scan_tenant($1)`, [w.A.tenantId]);
    expect(await rows()).toEqual([{ step: "d7", state: "dismissed" }, { step: "d7_x1", state: "open" }]);
  });
});

describe("the 14 days before", () => {
  it("lists active packages with unused sessions: own branch for the manager, all for the owner", async () => {
    const a = await sold(); const b = await sold(w.FO2); const far = await sold();
    await w.setEnd(a.pkg, `${dayAt(14)} 10:00:00`);
    await w.setEnd(b.pkg, `${dayAt(2)} 10:00:00`);
    await w.setEnd(far.pkg, `${dayAt(16)} 10:00:00`);
    const ids = async (p: typeof w.MGR) => (await w.as(p, (db) => expiringPackages(db))).rows.map((r) => r.id);
    expect(await ids(w.MGR)).toContain(a.pkg);
    expect(await ids(w.MGR)).not.toContain(b.pkg);
    expect(await ids(w.MGR)).not.toContain(far.pkg);
    expect(await ids(w.OWN)).toEqual(expect.arrayContaining([a.pkg, b.pkg]));
    expect(await ids(w.BOWN)).toEqual([]);
    for (const p of [w.FO, w.BC, w.DOC, w.FIN]) expect(await code(w.as(p, (db) => expiringPackages(db))), p.role).toBe("ERR_FORBIDDEN");
  });
});

describe("no. 36: restore after expiry for a delay of the clinic", () => {
  const expired = async (pay = 5_000_000) => {
    const s = await sold(w.FO, pay);
    await w.backdate(s.pkg, 60);
    await w.setEnd(s.pkg, `${dayAt(-1)} 12:00:00`);
    await runPackageExpiryScan(w.worker);
    expect((await w.pkgRow(s.pkg)).state).toBe("expired");
    return s;
  };
  const x = { from: dayAt(-20), until: dayAt(-11), reason: "Cabang tutup karena renovasi" };
  const restore = (p: Parameters<PackageWorld["as"]>[0], pkg: string, v: Parameters<typeof restorePackage>[3], k = key()) => w.as(p, (db) => restorePackage(db, k, pkg, v));

  it("all sessions come back at the old value for the days lost, paid from the balance, as a new package linked to the old one", async () => {
    const s = await expired();
    const d = await w.as(w.MGR, (db) => packageExtension(db, s.pkg));
    expect(d.restore).toMatchObject({ available: true, sessions: 5, value: 5_000_000 });
    const k = key();
    const r = await restore(w.MGR, s.pkg, { ...x, sessions: 5, value: 5_000_000 }, k);
    expect(r).toMatchObject({ sessions: 5, value: 5_000_000, days: 10, last_day: dayAt(10) });
    expect((await restore(w.MGR, s.pkg, { ...x, sessions: 5, value: 5_000_000 }, k)).package_id).toBe(r.package_id); // double click
    expect(await w.balance(s.pid)).toBe(0);
    expect((await w.pkgRow(s.pkg)).state).toBe("expired"); // the old one stays closed
    expect((await w.sessions(r.package_id)).map((q) => [q.state, q.v])).toEqual(Array(5).fill(["available", 1_000_000]));
    const shown = await w.as(w.FO, (db) => patientPackages(db, s.pid));
    expect(shown.packages.map((p) => p.id)).toEqual([r.package_id, s.pkg]);
    expect(shown.packages[0]).toMatchObject({ invoice_id: null, paid: 5_000_000, outstanding: 0, restored_from_id: s.pkg, last_day: dayAt(10) });
    // it works like any package, but is not extended or restored again
    const e = await w.perform(s.pid, r.package_id);
    expect(e.sessionId).toBeTruthy();
    expect(await why(extend(w.MGR, r.package_id, { kind: "patient", days: 5, reason: "Alasan pasien" }))).toBe("ERR_NOT_AVAILABLE:restored");
    expect(await why(restore(w.MGR, s.pkg, { ...x, sessions: 5, value: 5_000_000 }))).toBe("ERR_VERSION_CONFLICT:already_restored");
    // and ends like one: what is left goes back to the balance
    await w.setEnd(r.package_id, `${dayAt(-1)} 12:00:00`);
    await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = 'done' where patient_id = $1 and closed_at is null`, [s.pid]);
    await runPackageExpiryScan(w.worker);
    expect(await w.balance(s.pid)).toBe(4_000_000);
  });
  it("half of the balance is spent: only the sessions that still fit come back", async () => {
    const s = await expired();
    await w.h.admin.query(`select balance_post($1, $2, $3, 'cash_refund', -2500000, '{"source_kind":"refund","source_id":"00000000-0000-7000-8000-0000000000aa"}', $4, $5, 'finance')`,
      [w.A.tenantId, s.pid, w.A.b1, key(), w.FIN.staffId]);
    expect((await w.as(w.MGR, (db) => packageExtension(db, s.pkg))).restore).toMatchObject({ available: true, sessions: 2, value: 2_000_000, closed_sessions: 5 });
    expect(await why(restore(w.MGR, s.pkg, { ...x, sessions: 5, value: 5_000_000 }))).toBe("ERR_VERSION_CONFLICT:restore_changed"); // the screen showed more
    const r = await restore(w.OWN, s.pkg, { ...x, sessions: 2, value: 2_000_000 });
    expect(r).toMatchObject({ sessions: 2, value: 2_000_000 });
    expect(await w.balance(s.pid)).toBe(500_000);
  });
  it("never more than what was moved at expiry, also with a larger balance; refused when nothing fits", async () => {
    const s = await expired(2_000_000);
    await w.as(w.FO, (db) => topUpBalance(db, key(), s.pid, null, { method: "cash", amount: 3_000_000, cashTendered: 3_000_000 }));
    expect((await w.as(w.MGR, (db) => packageExtension(db, s.pkg))).restore).toMatchObject({ sessions: 2, value: 2_000_000 });
    const none = await expired(500_000).catch(() => null);
    if (none) expect(await why(restore(w.MGR, none.pkg, { ...x, sessions: 0, value: 0 }))).toBe("ERR_BALANCE_INSUFFICIENT:restore");
  });
  it("wrong role, wrong branch, another clinic; an active or cancelled package is not restored; lost days lie inside the package", async () => {
    const s = await expired();
    const v = { ...x, sessions: 5, value: 5_000_000 };
    for (const p of [w.FO, w.BC, w.DOC, w.FIN, w.AU]) expect(await code(restore(p, s.pkg, v)), p.role).toBe("ERR_FORBIDDEN");
    expect(await code(restore(w.MGR2, s.pkg, v))).toBe("ERR_FORBIDDEN");
    expect(await code(restore(w.BOWN, s.pkg, v))).toBe("ERR_NOT_FOUND");
    expect(await why(restore(w.MGR, s.pkg, { ...v, from: dayAt(-2), until: dayAt(0) }))).toBe("ERR_INVALID_INPUT:lost_days");
    const live = await sold();
    expect(await why(restore(w.MGR, live.pkg, v))).toBe("ERR_VERSION_CONFLICT:not_expired");
    await w.as(w.MGR, (db) => cancelPackage(db, key(), live.pkg, "Batal uji"));
    expect(await why(restore(w.MGR, live.pkg, v))).toBe("ERR_VERSION_CONFLICT:not_expired");
  });
});
