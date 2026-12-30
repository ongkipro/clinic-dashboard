// Laporan Paket (PF-8, 0544): what became of every sale, and the value owed equals the package liability of the ledger to the rupiah. The clock of the database moves
// (scripts/demo/clock.ts), so sales, sessions, an expiry, a restore and a cancellation run through the real commands. Synthetic data (MIG-2).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";
const { installDemoClock } = await import("../../scripts/demo/clock");
const { CommandError } = await import("../../src/lib/command");
const { rollforward } = await import("../../src/modules/accounting/subledgers/subledgers");
const { resolveContext } = await import("../../src/modules/org/identity");
const { restorePackage } = await import("../../src/modules/packages/extension");
const { runPackageExpiryScan } = await import("../../src/modules/packages/expiry");
const { cancelPackage } = await import("../../src/modules/packages/packages");
const { addBeneficiary, setPackageSharing } = await import("../../src/modules/packages/sharing/sharing");
const { packagePeople, packageReport, perPackage, total } = await import("../../src/modules/reporting/packages");
const { asked, loadPackages } = await import("../../src/app/(app)/laporan/paket/data");
const { GET } = await import("../../src/app/(app)/laporan/paket/unduh/route");
const { key, packageWorld } = await import("../packages/package-world");
const { oldBody } = await import("../db/old-body");
type P = import("../packages/package-world").P;

let w: Awaited<ReturnType<typeof packageWorld>>;
let clock: Awaited<ReturnType<typeof installDemoClock>>;
let one: string; let three: string; let family: string;
const DAY = 86_400_000, start = Math.floor(Date.now() / DAY - 111) * DAY + 5 * 3_600_000; // noon in Jakarta, one day in all three zones; the clock never passes the real one
const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(start + n * DAY));
const why = (x: Promise<unknown>) => x.then(() => "ok", (e) => (e instanceof CommandError ? e.code : String(e)));
const report = (p: P, branch: string | null = null) => w.as(p, (db) => packageReport(db, branch));
const people = (p: P, item: string, branch: string | null = null) => w.as(p, (db) => packagePeople(db, item, branch));
async function use(pid: string, pkg: string) {
  const { visit } = await w.perform(pid, pkg);
  await w.h.admin.query(`update visits set closed_at = now(), closed_by = checked_in_by, payment = case when payment in ('in_progress','blocked') then 'done' else payment end, dispensing = case when dispensing in ('in_progress','blocked') then 'done' else dispensing end,
    treatment = case when treatment in ('in_progress','blocked') then 'done' else treatment end where id = $1 and closed_at is null`, [visit]);
}

beforeAll(async () => {
  w = await packageWorld(async (owner) => {
    clock = await installDemoClock(owner, new Date(start - DAY).toISOString().slice(0, 10));
    await clock.to(start - DAY / 4);
  });
  io.pool = w.app;
  const { b1, b2 } = w.A;
  one = await w.packageItem("SATU", 600_000, [{ serviceItemId: w.facial, count: 1 }]);
  three = await w.packageItem("TIGA", 1_500_000, [{ serviceItemId: w.facial, count: 3 }]);
  family = await w.packageItem("KELUARGA", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
  await w.as(w.OWN, (db) => setPackageSharing(db, key(), family, true, "Paket keluarga"));
  const [ana, budi, citra, dewi, eko, fitri, gita] = [await w.patient(w.A, b1, "Ana Paket"), await w.patient(w.A, b1, "Budi Paket"), await w.patient(w.A, b1, "Citra Paket"), await w.patient(w.A, b1, "Dewi Anak Citra"),
    await w.patient(w.A, b1, "Eko Paket"), await w.patient(w.A, b2, "Fitri Paket"), await w.patient(w.A, b1, "Gita Paket")];
  await clock.to(start);
  for (const p of [ana, budi]) await use(p, (await w.sell(w.FO, p, one, 600_000)).pkg);
  const shared = (await w.sell(w.FO, citra, family, 1_000_000)).pkg;
  await w.as(w.FO, (db) => addBeneficiary(db, key(), shared, dewi, "Anak pemilik paket"));
  await use(dewi, shared);
  const back = (await w.sell(w.FO, eko, three, 1_500_000)).pkg;
  const gone = (await w.sell(w.FO, gita, three, 500_000)).pkg; // one of three sessions paid, never used
  const off = (await w.sell(w.FO2, fitri, three, 1_500_000)).pkg;
  await clock.to(start + 20 * DAY);
  await w.sell(w.FO, ana, three, 1_500_000); // within 60 days of her last session
  await w.as(w.MGR2, (db) => cancelPackage(db, key(), off, "Pasien pindah kota"));
  await clock.to(start + 80 * DAY);
  await w.sell(w.FO, budi, one, 600_000); // more than 60 days after his last session
  await w.setEnd(back, `${day(79)} 12:00:00`);
  await w.setEnd(gone, `${day(79)} 12:00:00`);
  await runPackageExpiryScan(w.worker);
  await clock.to(start + 90 * DAY);
  await w.as(w.OWN, (db) => restorePackage(db, key(), back, { from: day(40), until: day(49), reason: "Cabang tutup karena renovasi", sessions: 3, value: 1_500_000 }));
}, 300_000);
afterAll(async () => { await clock?.remove(); await w?.close(); });

describe("the fates of a sale", () => {
  it("tells one line per sale: a shared package and a restored one are counted once", async () => {
    const show = (l: Awaited<ReturnType<typeof people>>) => Object.fromEntries(l.map((r) => [`${r.name} ${r.sold_on === day(0) ? 0 : r.sold_on === day(20) ? 20 : 80}`, [r.fate, r.used, r.sessions, r.again, r.owed]]));
    expect(show(await people(w.OWN, one))).toEqual({ "Ana Paket 0": ["finished", 1, 1, true, 0], "Budi Paket 0": ["finished", 1, 1, false, 0], "Budi Paket 80": ["running", 0, 1, false, 600_000] });
    expect(show(await people(w.OWN, family))).toEqual({ "Citra Paket 0": ["asleep", 1, 2, false, 500_000] }); // used by Dewi, one sale of Citra
    expect(show(await people(w.OWN, three))).toEqual({ "Ana Paket 20": ["asleep", 0, 3, false, 1_500_000], "Eko Paket 0": ["running", 0, 3, false, 1_500_000], "Gita Paket 0": ["ended", 0, 3, false, 0], "Fitri Paket 0": ["cancelled", 0, 3, false, 0] });
  });
  it("adds them up per package; a cancelled sale is told apart and not counted as sold", async () => {
    const all = perPackage((await report(w.OWN)).rows);
    expect(all.find((r) => r.item_id === three)).toMatchObject({ sold: 3, price: 4_500_000, cancelled: 1, used: 0, running: 1, asleep: 1, ended: 1, finished: 0, owed: 3_000_000 });
    expect(all.find((r) => r.item_id === one)).toMatchObject({ sold: 3, used: 2, sessions: 3, finished: 2, again: 1, owed: 600_000 });
    expect(all.find((r) => r.item_id === family)).toMatchObject({ sold: 1, used: 1, sessions: 2, asleep: 1 });
  });
});

describe("0672: the sessions are read by the key of their package", () => {
  it("every row is the row of the body before it (0544): shared, restored, ended, cancelled, per branch and per package", async () => {
    const db = w.h.admin;
    await db.query("begin");
    try {
      await db.query(oldBody("0544_package_report.sql", "package_report_rows", "$$;", "packages_other"));
      let rows = 0;
      for (const t of [w.A, w.B]) for (const branch of [null, t.b1, t.b2]) for (const item of [null, one, three, family]) {
        const q = (fn: string) => db.query(`select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]') r from ${fn}($1, $2, $3, $4) r`, [t.tenantId, branch, item, new Date(clock.now())]).then((x) => x.rows[0].r);
        const now = await q("package_report_rows");
        expect(now, `${branch} ${item}`).toEqual(await q("packages_other"));
        rows += now.length;
      }
      expect(rows).toBeGreaterThan(20);
    } finally { await db.query("rollback"); }
  });
});

describe("the value owed", () => {
  it("equals the package liability of the ledger pages, for the clinic and for each branch", async () => {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(clock.now()));
    for (const branchId of [null, w.A.b1, w.A.b2]) {
      const book = await w.as(w.OWN, (db) => rollforward(db, { from: `${today.slice(0, 8)}01`, to: today, branchId }));
      expect(total((await report(w.OWN, branchId)).rows).owed, String(branchId)).toBe(book.ledgers.package_liability.closing);
    }
    expect(total((await report(w.OWN)).rows).owed).toBe(4_100_000);
  });
});

describe("who reads", () => {
  it("the owner all, the manager what his branch sold, nobody else", async () => {
    expect(total((await report(w.MGR)).rows)).toMatchObject({ sold: 7, cancelled: 0 });
    expect(total((await report(w.MGR2)).rows)).toMatchObject({ sold: 0, cancelled: 1 });
    expect((await people(w.MGR2, three)).map((r) => r.name)).toEqual(["Fitri Paket"]);
    expect(await why(report(w.MGR, w.A.b2))).toBe("ERR_NOT_FOUND");
    for (const p of [w.FO, w.DOC, w.BC, w.FIN, w.AU, w.FH]) {
      expect(await why(report(p)), p.role).toBe("ERR_FORBIDDEN");
      expect(await why(people(p, three)), p.role).toBe("ERR_FORBIDDEN");
    }
  });
  it("shows another clinic nothing", async () => {
    expect((await report(w.BOWN)).rows).toEqual([]);
    expect(await why(people(w.BOWN, three))).toBe("ERR_NOT_FOUND");
    expect(await why(report(w.BOWN, w.A.b1))).toBe("ERR_NOT_FOUND");
  });
  it("answers the page and the download with the same rows; the download has no names and is written down", async () => {
    io.ctx = await resolveContext(w.app, w.OWN.acc, { tenantId: w.A.tenantId, actingRole: "owner" });
    const d = await loadPackages(asked({ paket: three, keadaan: "asleep" }));
    expect(d.kind === "ok" && d.people!.length).toBe(4);
    expect((await loadPackages(asked({ paket: "x" }))).kind).toBe("not-found");
    const res = await GET(new Request("http://x/laporan/paket/unduh"));
    const text = await res.text();
    expect([res.status, text.trim().split("\r\n").length]).toEqual([200, 1 + (await report(w.OWN)).rows.length]);
    expect(text).toContain("Paket TIGA"); expect(text).not.toContain("Ana Paket");
    expect(Number((await w.h.admin.query(`select count(*) n from audit_events where reason_code = 'packages_exported'`)).rows[0].n)).toBe(1);
    io.ctx = await resolveContext(w.app, w.FO.acc, { tenantId: w.A.tenantId, actingRole: "fo_cashier", activeBranchId: w.A.b1 });
    expect((await loadPackages(asked({}))).kind).toBe("forbidden");
    expect((await GET(new Request("http://x/laporan/paket/unduh"))).status).toBe(403);
  });
});
