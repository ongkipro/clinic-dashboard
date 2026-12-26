// The pages and server actions of the official start, the products handed over without a bill, the supplier write-off and Pajak (0256, 0261, 0270)
// against PostgreSQL: who sees them, what a retry does, and what a refusal says. The request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";
import { signGate } from "../support/gate";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/keuangan", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";
const { setKekRingForTests } = await import("../../src/lib/keys/runtime");
const { publish } = await import("../../src/modules/catalog/catalog");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { report } = await import("../../src/modules/accounting/ledger/ledger");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { ledgerStart } = await import("../../src/modules/accounting/start/start");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { recordCreditNote } = await import("../../src/modules/purchasing/payables/payables");
const { receiveFromSupplier, returnToSupplier, saveSupplier } = await import("../../src/modules/purchasing/suppliers/suppliers");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const mulai = await import("../../src/app/(app)/keuangan/buku-besar/mulai/actions");
const serah = await import("../../src/app/(app)/keuangan/buku-besar/penyerahan/actions");
const pajak = await import("../../src/app/(app)/keuangan/pajak/actions");
const beli = await import("../../src/app/(app)/pembelian/actions");
const setuju = await import("../../src/app/(app)/persetujuan/actions");

let h: Harness;
let app: pg.Pool; let owner: pg.Pool; let worker: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const TENANT_WIDE = ["owner", "finance", "admin_pusat", "auditor", "purchasing"];
const key = () => crypto.randomUUID();
const today = wibDay(0);
const START = `${today.slice(0, 8)}01`;
async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("ST1"), b2: await br("ST2") };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`ls${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Mulai ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!TENANT_WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, staffId, tenantId: t.tenantId, role, branch: TENANT_WIDE.includes(role) ? undefined : t.b1 };
}
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) =>
  withTenantContext(app, await resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch }), fn);
async function drain() {
  for (let i = 0; i < 20; i++) {
    const [r] = await runOutboxBatch(worker, [ledgerPostingConsumer], { worker: "p12s", limit: 200, leaseSeconds: 5 });
    expect(r.failed).toBe(0);
    if (r.done + r.skipped + r.failed === 0) return;
  }
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
async function act<S>(p: P, action: (s: S, f: FormData) => Promise<S>, fields: Record<string, string>, state: S = {} as S): Promise<S> {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return action(state, f);
}
async function page(p: P, load: () => Promise<{ default: (x: never) => React.ReactElement }>, search: Record<string, string> = {}): Promise<string> {
  io.ctx = await contextOf(p);
  const { default: Page } = await load();
  const stream = await renderToReadableStream(Page({ params: Promise.resolve({}), searchParams: Promise.resolve(search) } as never), { onError: (e) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
}
const PAGES = {
  mulai: () => import("../../src/app/(app)/keuangan/buku-besar/mulai/page"), penyerahan: () => import("../../src/app/(app)/keuangan/buku-besar/penyerahan/page"),
  pajak: () => import("../../src/app/(app)/keuangan/pajak/page"), buku: () => import("../../src/app/(app)/keuangan/buku-besar/page"),
} as Record<string, () => Promise<{ default: (x: never) => React.ReactElement }>>;

let A: T; let B: T;
let OWN: P; let FIN: P; let ACC: P; let AUD: P; let MGR: P; let FO: P; let PUR: P; let BFIN: P;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  h = await createHarness();
  io.pool = app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  worker = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 2 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Halaman Buku"); B = await tenant("PT Halaman Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); ACC = await person(A, "finance"); AUD = await person(A, "auditor"); MGR = await person(A, "manager");
  FO = await person(A, "fo_cashier"); PUR = await person(A, "purchasing"); BFIN = await person(B, "finance");
}, 300_000);
afterAll(async () => {
  setKekRingForTests(undefined);
  await app?.end(); await worker?.end(); await owner?.end(); await h?.close();
});

describe("who opens these pages", () => {
  it("owner, finance and auditor read; the manager and the front office are told they cannot; a clinic without data says so", async () => {
    for (const p of [OWN, FIN, AUD]) {
      expect(await page(p, PAGES.mulai), p.role).toContain("Pemetaan akun disetujui");
      expect(await page(p, PAGES.penyerahan), p.role).not.toContain("tidak punya akses");
    }
    for (const p of [MGR, FO]) for (const k of ["mulai", "penyerahan"]) expect(await page(p, PAGES[k]), `${p.role} ${k}`).not.toMatch(/Pemetaan akun disetujui|Simpan Saldo Awal/);
    expect(await page(BFIN, PAGES.mulai)).toContain("Belum ada angka untuk bulan ini.");
    const buku = await page(FIN, PAGES.buku);
    expect(buku).toContain("Mulai Buku Resmi");
  });
});

describe("the official start through its forms", () => {
  const bank = () => `saldo:bank:-`;
  it("nothing is saved without a source or by another role; a double click saves once; the same key with other figures is refused and keeps its key", async () => {
    expect((await act(FIN, mulai.openingAction, { starts_on: START, credit: "", [bank()]: "5.000.000", source: "pendek" })).error).toBe("Tulis sumber angkanya, 10 sampai 500 huruf.");
    const good = { starts_on: START, credit: "wages_payable", [bank()]: "5.000.000", "saldo:wages_payable:-": "750.000", source: "Rekening koran akhir bulan" };
    for (const p of [OWN, AUD, MGR]) expect((await act(p, mulai.openingAction, good)).error, p.role).toBe("Peran ini tidak dapat melakukan langkah ini.");
    const k = key();
    expect((await act(FIN, mulai.openingAction, { ...good, key: k })).ok).toContain("Saldo awal disimpan");
    expect((await act(FIN, mulai.openingAction, { ...good, key: k })).ok).toContain("Saldo awal disimpan");
    expect((await h.admin.query(`select count(*)::int c from ledger_opening_drafts where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(1);
    const other = await act(FIN, mulai.openingAction, { ...good, key: k, [bank()]: "6.000.000" }, { n: 4 });
    expect(other).toEqual({ error: "Isian yang sekarang belum disimpan, karena formulir ini sudah terkirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.", n: 4 });
    const huge = await act(FIN, mulai.openingAction, { ...good, [bank()]: "99999999999999999999" });
    expect(huge.error).toBe("Isi jumlah dalam rupiah bulat.");
  });
  it("the owner cannot start before the approvals, and reads why; then once; Bertambah raises a debt", async () => {
    const draft = (await as(OWN, (db) => ledgerStart(db))).draft!.id;
    expect((await act(OWN, mulai.activateAction, { draft })).error).toBe("Pemetaan akun belum disetujui penanggung jawab keuangan klinik.");
    await signGate(as, "posting_map_signoff", OWN, ACC);
    expect((await act(OWN, mulai.activateAction, { draft })).error).toBe("Saldo awal belum disetujui penanggung jawab keuangan klinik.");
    await signGate(as, "ledger_opening_signoff", FIN, ACC);
    expect((await act(FIN, mulai.activateAction, { draft })).error).toBe("Peran ini tidak dapat melakukan langkah ini.");
    expect((await act(OWN, mulai.activateAction, { draft })).ok).toBe("Buku resmi dimulai.");
    expect((await act(OWN, mulai.activateAction, { draft })).error).toBe("Buku resmi sudah dimulai. Muat ulang halaman.");
    const closing = async (k: string) => (await as(FIN, (db) => report(db, { from: START, to: today }))).trial_balance.find((x) => x.key === k)?.closing ?? 0;
    expect([await closing("bank"), await closing("wages_payable")]).toEqual([5_000_000, -750_000]);
    const fix = { starts_on: START, target: "wages_payable:-", direction: "more", amount: "50.000", memo: "Gaji lembur belum tercatat" };
    const k = key();
    for (let i = 0; i < 2; i++) expect((await act(FIN, mulai.correctAction, { ...fix, key: k })).ok).toBe("Koreksi saldo awal dicatat.");
    expect(await closing("wages_payable")).toBe(-800_000);
    expect((await act(FIN, mulai.correctAction, { ...fix, target: "bank:-" })).ok).toBe("Koreksi saldo awal dicatat.");
    expect(await closing("bank")).toBe(5_050_000);
    expect((await act(FIN, mulai.correctAction, { ...fix, target: "inventory:-" })).error).toBe("Akun itu mengikuti daftar rinci, jadi tidak diisi di sini.");
    expect((await act(FIN, mulai.correctAction, { ...fix, amount: "0" })).error).toBe("Isi jumlah dalam rupiah bulat, lebih dari nol.");
    expect(await page(OWN, PAGES.mulai)).toContain("Buku resmi berjalan sejak");
    expect(await page(OWN, PAGES.mulai)).not.toContain("Simpan Koreksi");
  });
});

describe("a supplier write-off through its forms", () => {
  it("finance asks and is told it waits; the credit note comes first: the owner reads what happened and rejects", async () => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "HB-SRM" }, { name: "Serum Halaman", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    const ph = await person(A, "pharmacist");
    const item = (await as(ph, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true }))).itemId;
    const sup = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Pemasok Halaman" }))).supplierId;
    const { receiptId } = await as(PUR, (db) => receiveFromSupplier(db, key(), A.b1, { supplierId: sup, itemId: item, batchNo: "HB-1", expiry: wibDay(300), quantity: "10", unitCost: 10_000, reason: "penerimaan" }));
    const batchId = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [receiptId])).rows[0].batch_id as string;
    const { returnId } = await as(PUR, (db) => returnToSupplier(db, key(), A.b1, { supplierId: sup, batchId, quantity: "10", reason: "damaged", note: "Retur uji halaman" }));
    expect((await act(FIN, beli.writeOffAction, { return: returnId, reason: "pendek" })).error).toBe("Tulis alasan, 10 sampai 300 huruf.");
    const k = key();
    for (let i = 0; i < 2; i++) expect((await act(FIN, beli.writeOffAction, { return: returnId, reason: "Pemasok sudah tutup usaha", key: k })).ok).toContain("Permintaan dikirim ke Owner");
    const id = (await h.admin.query(`select approval_id id from supplier_write_off_requests where return_id = $1`, [returnId])).rows;
    expect(id).toHaveLength(1);
    await as(FIN, (db) => recordCreditNote(db, key(), A.b1, { supplierId: sup, number: "NK-HB-1", issuedOn: wibDay(0), amount: 100_000, returnId }));
    expect((await act(OWN, setuju.decideAction, { id: id[0].id, decision: "approve" })).error).toBe("Nota kredit pemasok sudah datang sejak diajukan, jadi tagihannya tidak perlu dihapus. Tolak permintaan ini.");
    await drain();
    expect((await h.admin.query(`select count(*)::int c from journal_entries where tenant_id = $1 and posting_key like 'supplier_credit_written_off:%'`, [A.tenantId])).rows[0].c).toBe(0);
  });
});

describe("Produk Belum Ditagih and Pajak through their forms", () => {
  it("a hand-over that does not exist, of another clinic or without a reason is refused in words", async () => {
    expect((await act(FIN, serah.settleAction, { dispensing: key(), cause: "never_billed", note: "Tidak pernah ditagih kasir" })).error).toBe("Penyerahan ini tidak ditemukan. Muat ulang halaman.");
    expect((await act(FIN, serah.settleAction, { dispensing: key(), cause: "lain", note: "Tidak pernah ditagih kasir" })).error).toBe("Pilih yang terjadi.");
    expect((await act(MGR, serah.settleAction, { dispensing: key(), cause: "never_billed", note: "Tidak pernah ditagih kasir" })).error).toBe("Hanya Keuangan yang dapat menyelesaikan produk ini.");
  });
  it("turnover from before the software: finance only, once per click, and the page counts it; a bill that does not exist gets no tax invoice", async () => {
    const t = { amount: "1.200.000.000", source: "Laporan penjualan sistem lama" };
    for (const p of [OWN, AUD]) expect((await act(p, pajak.turnoverAction, t)).error, p.role).toBe("Hanya Keuangan yang dapat mencatat ini.");
    const k = key();
    for (let i = 0; i < 2; i++) expect((await act(FIN, pajak.turnoverAction, { ...t, key: k })).ok).toBe("Omzet sebelum aplikasi disimpan.");
    expect((await h.admin.query(`select count(*)::int c from tax_turnover_openings where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(1);
    expect(await page(FIN, PAGES.pajak)).toContain("Rp1.200.000.000");
    expect(await page(BFIN, PAGES.pajak)).not.toContain("Rp1.200.000.000");
    expect((await act(FIN, pajak.markAction, { invoice: "INV-TIDAK-ADA", number: "0400002600000001", issued_on: today })).error).toBe("Nomor tagihan itu tidak ada, atau tagihannya belum terbit.");
    expect((await act(FIN, pajak.turnoverAction, { ...t, amount: "-5" })).error).toBe("Isi omzet dalam rupiah bulat.");
  });
});
