// What the books still miss (ledger_behind, 0626): Buku Besar says how many transactions wait, and a posting that failed ten times is told apart from a
// fresh one on every finance page: it never comes in by itself, only the operator puts it back (0463). Synthetic data (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CloseCheck } from "../../src/modules/accounting/close/close";

const io = vi.hoisted(() => ({ pool: null as unknown, rc: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push() {}, refresh() {}, replace() {} }), usePathname: () => "/keuangan/buku-besar", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => io.rc }));
process.env.DEPLOY_ENV = "local";
const { ledgerBehind } = await import("../../src/modules/accounting/ledger/ledger");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { readRecon } = await import("../../src/modules/accounting/recon/report");
const { default: BooksPage } = await import("../../src/app/(app)/keuangan/buku-besar/page");
const { default: ReconPage } = await import("../../src/app/(app)/keuangan/rekon/page");
const { behindText } = await import("../../src/app/(app)/keuangan/buku-besar/labels");
const { checkItems } = await import("../../src/app/(app)/keuangan/tutup-bulan/labels");
const { resolveContext } = await import("../../src/modules/org/identity");
const { topUpBalance } = await import("../../src/modules/packages/packages");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { dayAt, key, packageWorld, why } = await import("../packages/package-world");

type W = Awaited<ReturnType<typeof packageWorld>>;
type P = W["FIN"];
let w: W;
let BFIN: P;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const round = async (c = ledgerPostingConsumer) => (await runOutboxBatch(w.worker, [c], { worker: "behind", limit: 200, leaseSeconds: 5 }))[0];
const topUp = async (amount: number) => { const pid = await w.patient(w.A, w.A.b1); await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "qris_manual", amount, details: { reference: `RRN${key()}` } })); };
const behind = (p: P, through: string | null = dayAt()) => w.as(p, (db) => ledgerBehind(db, through));
const settle = async () => { while ((await round()).done > 0); };
async function open(page: unknown, p: P, sp: Record<string, string> = {}): Promise<string> {
  const context = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
  io.rc = { kind: "ok", active: { context, branches: [], roles: [p.role] } };
  const stream = await renderToReadableStream((page as (x: unknown) => never)({ searchParams: Promise.resolve(sp) }));
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll("<!-- -->", "").replaceAll("&amp;", "&");
}
/** Every open posting of clinic A fails until nobody takes it again. */
async function failTenTimes() {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (let i = 0; i < 10; i++) {
    expect((await round({ ...ledgerPostingConsumer, handle: async () => { throw new Error("aturan rusak"); } })).failed).toBeGreaterThan(0);
    if (i < 9) await sql(`update event_receipts set lease_until = '-infinity' where done_at is null and consumer = 'ledger.posting'`);
  }
  error.mockRestore();
}
const pidOf = async (c: pg.PoolClient) => (await c.query(`select pg_backend_pid() p`)).rows[0].p as number;
const leaseOver = () => sql(`update event_receipts set lease_until = '-infinity' where done_at is null and consumer = 'ledger.posting'`);

beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  BFIN = await w.person(w.B, "finance");
  await settle();
}, 300_000);
afterAll(() => w?.close());

describe("the words", () => {
  it("nothing waiting: no line; waiting and stuck are two different sentences; not readable is said", () => {
    expect(behindText({ waiting: 0, stuck: 0, stuckEvents: [] })).toBeNull();
    expect(behindText({ waiting: 1200, stuck: 0, stuckEvents: [] })).toBe("1.200 catatan transaksi dari semua cabang belum masuk buku besar, jadi angka di halaman ini belum lengkap. Biasanya masuk sendiri dalam beberapa menit.");
    expect(behindText({ waiting: 3, stuck: 1, stuckEvents: [] })).toBe("3 catatan transaksi dari semua cabang belum masuk buku besar, jadi angka di halaman ini belum lengkap. 1 di antaranya gagal berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.");
    expect(behindText({ waiting: 2, stuck: 2, stuckEvents: [] })).toBe("2 catatan transaksi dari semua cabang belum masuk buku besar, jadi angka di halaman ini belum lengkap. Semuanya gagal berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.");
    expect(behindText(null)).toBe("Belum bisa dibaca apakah masih ada transaksi yang belum masuk buku besar. Muat ulang halaman.");
  });
  it("Tutup Bulan does not promise that a stuck posting settles by itself", () => {
    const c = { role: "finance", period: "2026-11", today: "2026-12-05", running: false, blockers: ["postings_waiting"], before_start: false, locked: null, waiting: 2, stuck: 1, import_waiting: false,
      shifts: [], petty: [], payouts: [], receipts: [], batches: [], unbatched: 0, unbatched_listed: 0, handovers: 0, bank: { accounts: 1, missing: 0, difference: 0 } } as unknown as CloseCheck;
    const item = (x: CloseCheck) => checkItems(x).find((i) => i.id === "jurnal")!;
    expect(item(c).help).toBe("1 transaksi gagal berulang kali dan tidak akan masuk sendiri. Hubungi KlinikMu.");
    expect(item({ ...c, stuck: 0 }).help).toMatch(/^Biasanya selesai sendiri/);
  });
});

describe("Buku Besar says what still waits", () => {
  it("the number of ledger_waiting, on every part, for owner, finance and auditor; gone once posted", async () => {
    await topUp(150_000);
    const n = (await sql(`select ledger_waiting($1, $2::date) n`, [w.A.tenantId, dayAt()]))[0].n as number;
    expect(n).toBeGreaterThan(0);
    for (const p of [w.OWN, w.FIN, w.AU]) {
      expect(await behind(p), p.role).toMatchObject({ waiting: n, stuck: 0, stuckEvents: [] });
      for (const bagian of ["jurnal", "laporan"]) expect(await open(BooksPage, p, { bagian }), `${p.role} ${bagian}`).toContain(`${n} catatan transaksi dari semua cabang belum masuk buku besar`);
    }
    expect(await behind(w.FIN, "2020-01-31")).toMatchObject({ waiting: 0 }); // a period before it is complete
    await settle();
    expect(await behind(w.FIN)).toMatchObject({ waiting: 0, stuck: 0 });
    expect(await open(BooksPage, w.FIN)).not.toContain("belum masuk buku besar");
  }, 120_000);
  it("another role is refused, another clinic sees nothing of it", async () => {
    await topUp(160_000);
    for (const p of [w.MGR, w.FO, w.BC]) {
      expect(await why(w.as(p, (db) => db.query(`select ledger_behind(null)`))), p.role).toMatch(/42501|ERR_FORBIDDEN/);
    }
    expect(await behind(BFIN, null)).toMatchObject({ waiting: 0, stuck: 0 });
    await settle();
  }, 60_000);
});

describe("a posting that failed ten times", () => {
  it("needs help on every page, and the operator's way back posts it once, also when pressed twice at once", async () => {
    await topUp(170_000);
    const d = dayAt();
    const kinds = async () => (await w.as(w.FIN, (db) => readRecon(db, { from: d, to: d }))).items.filter((i) => i.fact === 170_000).map((i) => i.kind);
    expect(await kinds()).toEqual(["queued"]);
    await failTenTimes();
    expect(await behind(w.FIN), "the tenth try may still be running").toMatchObject({ stuck: 0 });
    await leaseOver();
    expect(await round()).toMatchObject({ done: 0, failed: 0 }); // nobody takes it again

    const b = (await behind(w.FIN))!;
    expect(b.stuck).toBeGreaterThan(0);
    expect(b.stuck).toBe(b.waiting);
    expect(b.stuckEvents).toHaveLength(b.stuck);
    expect(await kinds()).toEqual(["stuck"]);
    expect((await w.as(w.FIN, (db) => readRecon(db, { from: d, to: d }))).verdict).toBe("ada_selisih");
    expect(await open(BooksPage, w.FIN)).toContain("tidak akan masuk sendiri. Hubungi KlinikMu.");
    const recon = await open(ReconPage, w.FIN, { dari: d, sampai: d });
    expect(recon).toContain("Gagal masuk buku besar");
    expect(recon).not.toContain("Biasanya masuk sendiri");
    // a stuck event of a kind the reconciliation does not list (an expense) is still told there
    expect(recon).toContain("tidak akan masuk sendiri. Hubungi KlinikMu.");
    expect(await behind(BFIN, null)).toMatchObject({ waiting: 0, stuck: 0 });

    const ids = (await sql(`select id from event_receipts where tenant_id = $1 and done_at is null and consumer = 'ledger.posting'`, [w.A.tenantId])).map((r) => r.id);
    const retry = `select event_receipts_retry('ledger.posting', $1::uuid[], 'Rani Pemilik Platform', 'uji', 'Aturan jurnal diperbaiki') n`;
    expect(await why(w.as(w.FIN, (db) => db.query(retry, [ids])))).toMatch(/42501/); // no role of the clinic
    // two connections, both held at the same rows until both wait there: a real race, not two calls in one client's queue
    const [one, two] = [await w.owner.connect(), await w.owner.connect()];
    try {
      const pids = [await pidOf(one), await pidOf(two)];
      await sql("begin");
      await sql(`select 1 from event_receipts where id = any($1::uuid[]) order by id for update`, [ids]);
      const pressed = Promise.allSettled([one, two].map((c) => c.query(retry, [ids])));
      try {
        await vi.waitFor(async () => expect(await sql(`select 1 from pg_stat_activity where pid = any($1::int[]) and wait_event_type = 'Lock'`, [pids])).toHaveLength(2), { timeout: 10_000, interval: 20 });
      } finally { await sql("commit"); }
      const twice = await pressed;
      expect(twice.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(twice.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "55000", message: "ERR_VERSION_CONFLICT: not_stuck" } });
    } finally { one.release(); two.release(); }
    expect(await behind(w.FIN)).toMatchObject({ waiting: ids.length, stuck: 0 }); // fresh again
    await settle();
    expect(await behind(w.FIN)).toMatchObject({ waiting: 0 });
    expect(await kinds()).toEqual([]);
  }, 120_000);
});
