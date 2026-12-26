// Tutup Bulan, the page and its lock (0286, GAPS N10 point 4): what each role sees, that a link is only shown to who may open it, the words before the lock, a refusal
// that names its reason and keeps the key, a double click. The request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import type { CloseCheck } from "../../src/modules/accounting/close/close";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/keuangan/tutup-bulan", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";

const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { lockAction } = await import("../../src/app/(app)/keuangan/buku-besar/actions");
const { openShift, submitShiftCount } = await import("../../src/modules/cashier/shifts/shifts");
const { checkItems, lockState, monthDays, monthName } = await import("../../src/app/(app)/keuangan/tutup-bulan/labels");
const { default: Page } = await import("../../src/app/(app)/keuangan/tutup-bulan/page");
type State = Awaited<ReturnType<typeof lockAction>>;

const START = `${wibDay(0).slice(0, 8)}01`;
const M = new Date(Date.parse(`${START}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7);
const BASE: CloseCheck = {
  role: "finance", period: "2026-11", today: "2026-12-05", running: false, status: { state: "active", map_version: "m", map_signed: true, activated: true, starts_on: "2026-01-01", locked_periods: [] }, blockers: ["open_shifts", "postings_waiting"], before_start: false, locked: null,
  waiting: 0, import_waiting: false, shifts: [], petty: [], payouts: [], receipts: [], batches: [], unbatched: 0, unbatched_listed: 0, handovers: 0, bank: { accounts: 1, missing: 0, difference: 0 },
};
const SHIFT = { id: "s1", branch: "Kemang", cashier: "Rina", state: "open" as const, day: "2026-11-30" };

describe("the words", () => {
  it("a month with nothing open: everything is done, and the question names the month", () => {
    expect(new Set(checkItems(BASE).map((i) => i.state))).toEqual(new Set(["done"]));
    expect(lockState(BASE)).toEqual({ kind: "ready", ask: "Kunci November 2026? Bulan yang dikunci tidak dapat dibuka lagi." });
    expect([monthDays("2026-02"), monthDays("2024-02"), monthName("2026-12")]).toEqual([{ from: "2026-02-01", to: "2026-02-28" }, { from: "2024-02-01", to: "2024-02-29" }, "Desember 2026"]);
  });
  it("an open shift and a waiting posting come first and hold the lock; without the rule an open shift only warns", () => {
    const c = { ...BASE, shifts: [SHIFT], waiting: 3 };
    expect(checkItems(c).slice(0, 2).map((i) => [i.id, i.state, i.found])).toEqual([["shift", "block", "1 shift"], ["jurnal", "block", "3 transaksi"]]);
    expect(lockState(c)).toEqual({ kind: "blocked", text: "Belum dapat dikunci. Selesaikan dulu: shift kasir yang belum ditutup dan jurnal otomatis yang menunggu." });
    expect(checkItems(c)[0].rows).toEqual([{ key: "s1", text: "Rina", detail: "Kemang, dibuka 30 Nov 2026", href: "/kasir/tutup/s1" }]);
    expect(lockState({ ...BASE, shifts: [SHIFT], blockers: ["postings_waiting"] })).toMatchObject({ kind: "ready", ask: expect.stringContaining("Masih ada 1 hal") });
    expect(lockState({ ...BASE, import_waiting: true })).toMatchObject({ kind: "blocked" });
  });
  it("the rest warns, says what the page behind it shows, and links only where the role may go", () => {
    const c: CloseCheck = { ...BASE, shifts: [{ ...SHIFT, state: "recount" }], petty: [{ branch_id: "b1", branch: "Kemang", day: "2026-11-20" }], payouts: [{ branch: "Kemang", method: "edc", amount: 200_000, listed: 250_000 }],
      receipts: [{ branch_id: "b1", branch: "Kemang", count: 1, amount: 50_000, listed: 1 }], batches: [{ id: "k1", period: "2026-11", state: "approved", net_payable: 75_000, pay_on: "2026-12-05" }], unbatched: 0, handovers: 2, bank: { accounts: 2, missing: 1, difference: null } };
    const by = (role: string) => Object.fromEntries(checkItems({ ...c, role }).map((i) => [i.id, i]));
    const f = by("finance"); const o = by("owner");
    expect(lockState(c)).toMatchObject({ kind: "ready", ask: "Kunci November 2026? Masih ada 6 hal yang perlu diperiksa. Bulan yang dikunci tidak dapat dibuka lagi." });
    expect(f.cair.rows[0].detail).toBe("Rp200.000. Di halamannya tampil Rp250.000, termasuk bulan berikutnya");
    expect(f.faktur.rows[0]).toMatchObject({ detail: "1 barang, Rp50.000", href: "/pembelian/utang?cabang=b1" });
    expect(f.komisi.rows[0].detail).toBe("Disetujui, belum dibayar, Rp75.000, rencana bayar 5 Des 2026");
    expect([f.selisih.found, f.produk.link?.href, f.bank.link?.href]).toEqual(["2 selisih", "/keuangan/buku-besar/penyerahan?dari=2026-11-01&sampai=2026-11-30", "/keuangan/rekon/bank?bulan=2026-11"]);
    expect([f.selisih.link, o.selisih.link?.href]).toEqual([undefined, "/persetujuan"]); // finance decides nothing there
    expect([f.cair.link?.href, o.cair.link?.href]).toEqual(["/keuangan/mutasi?dari=2026-11-01&sampai=2026-11-30", "/keuangan/kewajiban?dari=2026-11-01&sampai=2026-11-30#h-gateway_clearing"]);
    expect(o.faktur.rows[0].href).toBeUndefined();
    expect(lockState({ ...c, role: "owner" })).toMatchObject({ kind: "read" });
    expect(JSON.stringify([...checkItems(c), lockState(c)])).not.toMatch(/[—_]|undefined|null/);
  });
  it("a month that still runs: the open work with links until today, no lock, nothing that only comes after its last day (0585)", () => {
    const c: CloseCheck = { ...BASE, period: "2026-12", today: "2026-12-24", running: true, shifts: [{ ...SHIFT, day: "2026-12-24" }], waiting: 1, handovers: 2, unbatched: 500_000, unbatched_listed: 500_000, bank: { accounts: 2, missing: 2, difference: null } };
    const items = checkItems(c);
    expect(items.filter((i) => i.state !== "done").map((i) => [i.id, i.state])).toEqual([["shift", "warn"], ["jurnal", "warn"], ["produk", "warn"]]);
    expect(items.map((i) => i.id)).not.toContain("bank");
    expect(items.find((i) => i.id === "produk")!.link!.href).toBe("/keuangan/buku-besar/penyerahan?dari=2026-12-01&sampai=2026-12-24");
    expect(lockState(c)).toEqual({ kind: "running", text: "Desember 2026 masih berjalan. Bulan ini bisa dikunci mulai 1 Jan 2027." });
    expect(checkItems({ ...c, batches: [{ id: "k1", period: "2026-11", state: "approved", net_payable: 75_000, pay_on: null }] }).find((i) => i.id === "komisi")!.rows.map((r) => r.key)).toEqual(["k1"]);
  });
  it("nothing holds the lock of a month that is closed already: a shift still open there only asks for a look", () => {
    const open = { ...BASE, shifts: [SHIFT], waiting: 2 };
    for (const c of [{ ...open, locked: { at: "2026-12-05T03:00:00Z", by: "Dewi" } }, { ...open, before_start: true }]) expect(checkItems(c).filter((i) => i.state !== "done").map((i) => [i.id, i.state])).toEqual([["shift", "warn"], ["jurnal", "warn"]]);
  });
  it("commission not in a batch: what the month has, beside what the page shows", () => {
    const k = checkItems({ ...BASE, unbatched: 25_000, unbatched_listed: 65_000 }).find((i) => i.id === "komisi")!;
    expect(k.rows).toEqual([{ key: "tanpa", text: "Belum masuk batch", detail: "Rp25.000. Di halamannya tampil Rp65.000, termasuk bulan berikutnya", href: "/komisi" }]);
  });
  it("a locked month and one before the official books are closed", () => {
    expect(lockState({ ...BASE, locked: { at: "2026-12-05T03:00:00Z", by: "Dewi" } })).toEqual({ kind: "locked", text: "November 2026 dikunci 5 Des 2026 oleh Dewi." });
    expect(lockState({ ...BASE, before_start: true })).toMatchObject({ kind: "locked" });
  });
});

let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string };
type P = { acc: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Tutup Halaman', 'emkm')`, [tenantId]);
  return { tenantId, b1: (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, 'TH1', 'Cabang Halaman', 'Asia/Jakarta') returning id`, [tenantId])).rows[0].id as string };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`mcp${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Halaman ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : t.b1 };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.ClientBase) => Promise<R>) => withTenantContext(app, await contextOf(p), (db) => fn(db));
async function lock(p: P, fields: Record<string, string> = {}, from: State = {}) {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: crypto.randomUUID(), period: M, ...fields })) f.set(k, v);
  return lockAction(from, f);
}
async function html(p: P, search: Record<string, string> = {}) {
  io.ctx = await contextOf(p);
  const stream = await renderToReadableStream(Page({ searchParams: Promise.resolve(search) }), { onError: (e: unknown) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}
const text = (x: string) => x.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
let A: T; let B: T; let fin: P; let own: P; let aud: P; let mgr: P; let fo: P; let finB: P; let shiftId: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant(); B = await tenant();
  fin = await person(A, "finance"); own = await person(A, "owner"); aud = await person(A, "auditor"); mgr = await person(A, "manager"); fo = await person(A, "fo_cashier"); finB = await person(B, "finance");
  shiftId = (await as(fo, (db) => openShift(db, crypto.randomUUID(), { openingFloat: 0 }))).shiftId;
  await h.admin.query(`alter table cash_shifts disable trigger user`);
  await h.admin.query(`update cash_shifts set opened_at = $1 where id = $2`, [`${M}-15T05:00:00Z`, shiftId]);
  await h.admin.query(`alter table cash_shifts enable trigger user`);
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("the page", () => {
  it("shows the open shift with its link and no lock button; the owner reads; the others are refused; another clinic sees none of it", async () => {
    const page = await html(fin);
    expect(text(page)).toContain("Belum dapat dikunci. Selesaikan dulu: shift kasir yang belum ditutup.");
    expect(page).toContain(`/kasir/tutup/${shiftId}`);
    expect(page).not.toContain("Kunci Bulan</button>");
    expect(text(page)).toContain("Kunci bulannya dulu");
    const o = await html(own);
    expect(text(o)).toContain("Keuangan yang mengunci bulan ini.");
    expect(text(o)).not.toContain("Jurnal untuk akuntan");
    for (const p of [aud, mgr, fo]) expect(text(await html(p)), p.role).toContain("Anda tidak memiliki akses ke tutup bulan.");
    const b = await html(finB);
    expect(b).not.toContain(shiftId);
    expect(b).toContain("Kunci Bulan</button>");
    expect(text(b)).toContain("Buku masih pratinjau.");
    // the month that is running is read, and not locked; no month at all opens the last one
    const now = text(await html(finB, { bulan: wibDay(0).slice(0, 7) }));
    expect(now).toContain("masih berjalan. Bulan ini bisa dikunci mulai");
    expect(await html(finB, { bulan: wibDay(0).slice(0, 7) })).not.toContain("Kunci Bulan</button>");
    for (const bulan of ["2099-01", "besok"]) expect(text(await html(finB, { bulan }))).toContain(monthName(M));
  });

  it("the lock: refused with its reason while the shift is open, done after it is closed, once for a double click, and only from the page's own clinic and role", async () => {
    const refused = await lock(fin);
    expect(refused).toMatchObject({ error: "Masih ada shift kasir dari bulan itu yang belum ditutup. Muat ulang halaman untuk melihat shiftnya.", n: 1 });
    expect(await lock(fin, { period: "x" })).toEqual({ error: "Pilih bulan yang akan dikunci.", n: 0 });
    expect((await lock(own)).error).toBe("Hanya Keuangan yang dapat mengubah buku besar.");
    expect((await lock(fin, { ctx_t: B.tenantId })).error).toBeTruthy(); // a form drawn in another clinic
    await as(fo, (db) => submitShiftCount(db, crypto.randomUUID(), shiftId, { countedCash: 0, reason: null }));
    const page = await html(fin);
    expect(page).toContain("Kunci Bulan</button>");
    const key = crypto.randomUUID();
    const [one, two] = await Promise.all([lock(fin, { key }), lock(fin, { key })]);
    expect([one.ok, two.ok]).toEqual([expect.stringContaining("sudah dikunci."), expect.stringContaining("sudah dikunci.")]);
    expect((await h.admin.query(`select count(*)::int c from ledger_periods where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(1);
    expect((await lock(fin)).error).toBe("Periode itu sudah dikunci.");
    const after = await html(fin);
    expect(text(after)).toContain("Sudah dikunci");
    expect(after).not.toContain("Kunci Bulan</button>");
    expect(text(after)).toContain("pemetaan akun disetujui penanggung jawab keuangan klinik"); // why the journal file is not there yet
  });
});
