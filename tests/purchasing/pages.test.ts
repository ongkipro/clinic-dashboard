// The Pembelian pages and server actions of N09 / P14 (0234) against PostgreSQL: a receipt with two batches and its correction, a medicine
// receipt purchasing prepares and the pharmacist confirms, the invoice with its amount, difference and paper, a stale Ubah PO, the printed order
// and return, the low-stock order, "Semua Cabang", and who is refused. The request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { landed } from "./landed";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/stok", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";

const { publish } = await import("../../src/modules/catalog/catalog");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { purchasingContext } = await import("../../src/modules/purchasing/payables/payables");
const { getPayable, invoicePayments, poFacts, setPurchasingRules } = await import("../../src/modules/purchasing/rules/rules");
const { returnToSupplier, saveSupplier } = await import("../../src/modules/purchasing/suppliers/suppliers");
const beli = await import("../../src/app/(app)/pembelian/actions");
const stok = await import("../../src/app/(app)/stok/actions");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor", "central_cs", "marketing"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Beli Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("S1"), b2: await br("S2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`beli${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Beli ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await contextOf(p), fn);
const key = () => crypto.randomUUID();
const day = (d: number) => new Date(Date.now() + 7 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);

async function raw<S>(p: P, action: (s: S, f: FormData) => Promise<S>, fields: Record<string, string | File>): Promise<S> {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v as string);
  return action({} as S, f);
}
const act: typeof raw = (p, action, fields) => landed(raw(p, action, fields));
type Query = Record<string, string>;
// The text a person reads: one page's own Suspense child, rendered as the server does.
async function page(p: P, load: () => Promise<{ default: (x: never) => React.ReactElement }>, params: Query = {}, search: Query = {}): Promise<string> {
  io.ctx = await contextOf(p);
  const { default: Page } = await load();
  const stream = await renderToReadableStream(Page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) } as never), { onError: (e) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const P_ = "../../src/app/(app)/pembelian";
const pages = {
  po: () => import(`${P_}/po/@daftar/page`), poBaru: () => import(`${P_}/po/baru/page`), poRinci: () => import(`${P_}/po/[id]/page`), poUbah: () => import(`${P_}/po/[id]/ubah/page`), poCetak: () => import(`${P_}/po/[id]/cetak/page`),
  terima: () => import(`${P_}/penerimaan/page`), terimaBaru: () => import(`${P_}/penerimaan/baru/page`), terimaRinci: () => import(`${P_}/penerimaan/[id]/page`), siap: () => import(`${P_}/penerimaan/disiapkan/[id]/page`),
  retur: () => import(`${P_}/retur/page`), returCetak: () => import(`${P_}/retur/[id]/cetak/page`), transfer: () => import(`${P_}/transfer/page`), returBaru: () => import(`${P_}/retur/baru/page`), transferBaru: () => import(`${P_}/transfer/baru/page`),
  pemasok: () => import(`${P_}/pemasok/[id]/page`), izin: () => import(`${P_}/pemasok/[id]/izin/page`), aturan: () => import(`${P_}/aturan-obat/page`),
  utang: () => import(`${P_}/utang/page`), utangBaru: () => import(`${P_}/utang/baru/page`), utangRinci: () => import(`${P_}/utang/[id]/page`), bayar: () => import(`${P_}/utang/bayar/page`), bayarCetak: () => import(`${P_}/utang/bayar/cetak/page`), muka: () => import(`${P_}/utang/muka/page`), rekening: () => import(`${P_}/utang/rekening/page`), persetujuan: () => import("../../src/app/(app)/persetujuan/[id]/page"),
};
const show = async (p: P, name: keyof typeof pages, params: Query = {}, search: Query = {}) => text(await page(p, pages[name] as never, params, search));
const pdf = (name: string) => new File(["%PDF-1.4 sintetis"], name, { type: "application/pdf" });

let A: T; let B: T;
let OWN: P; let ADM: P; let FIN: P; let PUR: P; let PUR2: P; let PH: P; let PH2: P; let BPUR: P; let FO: P;
let kasa: string; let obat: string; let SUP: string; let PBF: string;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); ADM = await person(A, "admin_pusat"); FIN = await person(A, "finance"); PUR = await person(A, "purchasing"); PUR2 = await person(A, "purchasing");
  PH = await person(A, "pharmacist"); PH2 = await person(A, "pharmacist", A.b2); FO = await person(A, "fo_cashier"); BPUR = await person(B, "purchasing");
  const stock = async (c: string, name: string, x = {}) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, ...x } as never))).itemId;
  };
  kasa = await stock("BL-KSA", "Kasa Uji"); obat = await stock("BL-OBT", "Salep Uji", { registrationNo: "DKL1234567890A1" });
  const sup = async (name: string) => (await as(PUR, (db) => saveSupplier(db, key(), null, { name }))).supplierId;
  SUP = await sup("PT Umum Uji"); PBF = await sup("PT Distributor Uji");
  const id = (await h.admin.query(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
    values ($1, $2, 'sipa', 'SIPA-UJI-2', 'Dinas Kesehatan', 'apoteker', $3, '2024-01-01', '2099-12-31', $4) returning id`, [A.tenantId, PH2.staffId, A.b2, ADM.staffId])).rows[0].id;
  await h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, OWN.staffId]);
  await as(OWN, (db) => setPurchasingRules(db, key(), A.b2, day(0), true));
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const order = async (item: string, qty: string, price: string, branch: string, supplier = SUP, by = PUR) => {
  const r = await act(by, beli.poSaveAction, { supplier, branch, "item:0": item, "qty:0": qty, "price:0": price });
  expect(r.error).toBeUndefined();
  return r.id!;
};

describe("who a refused page names", () => {
  it("the roles of every form and rule are the ones the database lets in", async () => {
    const { FOR, rolesFor } = await import("../../src/app/(app)/pembelian/labels");
    const { ROLES } = await import("../../src/auth/policy");
    const { supplierAccountsOf } = await import("../../src/modules/purchasing/accounts");
    const { listDelegations, supplierLicences } = await import("../../src/modules/purchasing/rules/rules");
    const may: Record<string, Role[]> = Object.fromEntries(Object.keys(FOR).map((k) => [k, []]));
    for (const role of ROLES) {
      const p = await person(A, role);
      const c = await as(p, (db) => purchasingContext(db)).catch(() => null);
      const yes = { supplier: c?.can_supplier, order: c?.can_po, receive: c?.can_receive, giveBack: c?.can_return, send: c?.can_transfer, invoice: c?.can_invoice,
        licence: await as(p, (db) => supplierLicences(db, SUP)).then((x) => x.can_record, () => false), rules: await as(p, (db) => listDelegations(db, A.b1)).then(() => true, () => false),
        pay: c?.can_pay, account: await as(p, (db) => supplierAccountsOf(db, SUP)).then(() => true, () => false) };
      for (const [k, v] of Object.entries(yes)) if (v) may[k].push(role);
    }
    for (const k of Object.keys(FOR)) expect(may[k].sort(), k).toEqual([...rolesFor(k as keyof typeof FOR)].sort());
  });
  it("a cashier at Tambah Pemasok reads who adds one, and at the list who reads it", async () => {
    const baru = text(await page(FO, () => import(`${P_}/pemasok/baru/page`)));
    expect(baru).toContain("Halaman ini untuk peran Owner, Admin Pusat, atau Pembelian.");
    expect(await show(FO, "terimaBaru")).toContain("Halaman ini untuk peran Pembelian atau Apoteker.");
    expect(await show(FO, "po")).toContain("Auditor Internal");
  });
});

describe("Terima Barang and its correction", () => {
  it("a saved receipt leads to its own page and takes the place of the form in the history", async () => {
    const answer = raw(PH, beli.receiveAction, { supplier: SUP, note: "SJ-JALAN", "item:0": kasa, "batch:0": "kj.26/01-a", "expiry:0": day(400), "qty:0": "1", "cost:0": "1000" });
    await expect(answer).rejects.toThrow(/^redirect \/pembelian\/penerimaan\/[0-9a-f-]{36}\?ok=terima$/);
  });
  let receipt: string;
  it("two batches of one item save in one receipt; the page shows them and offers the correction; typed values stay after a refusal", async () => {
    const form = await show(PH, "terimaBaru");
    for (const t of ["Tambah Barang", "Nomor surat jalan", "Pemeriksaan singkat", "Harga satuan (Rp)", "Simpan Penerimaan"]) expect(form).toContain(t);
    const lines = { supplier: SUP, note: "SJ-77", "item:0": kasa, "batch:0": "KS-1", "expiry:0": day(20), "qty:0": "4", "cost:0": "1000", "item:3": kasa, "batch:3": "KS-2", "qty:3": "6", "cost:3": "1000" };
    const no = await act(PH, beli.receiveAction, lines);
    expect(no.fields).toMatchObject({ "expiry:3": expect.stringContaining("Batch tanpa tanggal kedaluwarsa") });
    const r = await act(PH, beli.receiveAction, { ...lines, "expiry:3": day(400), mismatch: "Satu dus penyok" });
    expect(r).toMatchObject({ ok: "Barang diterima ke gudang." });
    receipt = r.id!;
    const d = await show(PH, "terimaRinci", { id: receipt });
    for (const t of ["KS-1", "KS-2", "SJ-77", "Satu dus penyok", "Koreksi penerimaan ini", "Tanpa PO"]) expect(d).toContain(t);
    expect(d).not.toContain("Rp"); // no prices for the pharmacist
    expect(await show(PUR, "terimaRinci", { id: receipt })).toContain("Rp10.000");
  });
  it("the correction needs a reason, is done once, and the page then says so; another clinic and the front office see nothing", async () => {
    expect((await act(PH, beli.receiptReverseAction, { receipt, reason: "x" })).fields?.reason).toContain("alasan koreksi");
    expect((await act(BPUR, beli.receiptReverseAction, { receipt, reason: "Coba lintas" })).error).toBeTruthy();
    expect((await act(FO, beli.receiptReverseAction, { receipt, reason: "Coba kasir" })).error).toBeTruthy();
    expect((await act(PH, beli.receiptReverseAction, { receipt, reason: "Jumlahnya salah" })).ok).toContain("Penerimaan dikoreksi");
    const d = await show(PH, "terimaRinci", { id: receipt });
    expect(d).toContain("Jumlahnya salah");
    expect(d).not.toContain("Koreksi penerimaan ini");
    expect(await show(BPUR, "terimaRinci", { id: receipt })).not.toContain("SJ-77");
    expect(await show(FO, "terimaRinci", { id: receipt })).not.toContain("SJ-77");
    expect(await show(PUR, "terima", {}, { cabang: A.b1 })).toContain("Dikoreksi");
  });
});

describe("a medicine order in a branch where the rules hold", () => {
  let po: string; let draft: string;
  it("licence, signature, printed order", async () => {
    po = await order(obat, "20", "5000", A.b2, PBF);
    expect(await show(PH2, "poRinci", { id: po })).toMatch(/Belum ditandatangani.*Izin atau sertifikat pemasok ini belum dicatat/);
    expect((await act(PUR, beli.poTransitionAction, { po, action: "send" })).error).toBeTruthy();
    expect(await show(PUR, "izin", { id: PBF })).toContain("Nomor izin");
    expect((await act(PUR, beli.licenceAction, { supplier: PBF, kind: "distributor", licence_no: "PBF-1", certificate_no: "CDOB-1" })).fields?.certificate_until).toBeTruthy();
    expect((await act(PUR, beli.licenceAction, { supplier: PBF, kind: "distributor", licence_no: "PBF-1", certificate_no: "CDOB-1", certificate_until: day(500) })).ok).toBeTruthy();
    expect(await show(PUR, "pemasok", { id: PBF })).toMatch(/Masih berlaku.*PBF-1/);
    const { version } = await as(PH2, (db) => poFacts(db, po));
    expect((await act(PH2, beli.poSignAction, { po, version })).fields?.agree).toBeTruthy();
    expect((await act(PUR, beli.poSignAction, { po, version, agree: "on" })).error).toBeTruthy();
    expect((await act(PH2, beli.poSignAction, { po, version, agree: "on" })).ok).toBeTruthy();
    const paper = await show(PH2, "poCetak", { id: po });
    for (const t of ["Surat Pesanan Obat", "SIPA-UJI-2", PH2.staffId ? "Salep Uji" : "", "PT Distributor Uji", "20 btl"]) expect(paper).toContain(t);
    expect(paper).not.toContain("Harga satuan");
    expect((await act(PUR, beli.poTransitionAction, { po, action: "send" })).error).toBeUndefined();
  });
  it("purchasing prepares, the pharmacist confirms what came; the first cannot confirm", async () => {
    expect(await show(PUR, "terimaBaru", {}, { po })).toMatch(/disiapkan dulu.*Siapkan untuk Apoteker/);
    const lines = { supplier: PBF, po, branch: A.b2, "item:0": obat, "batch:0": "SL-1", "expiry:0": day(400), "qty:0": "18" };
    const r = await act(PUR, beli.receiveAction, { ...lines, mismatch: "Di surat jalan 20, datang 18" });
    expect(r.ok).toBe("Penerimaan disiapkan. Apoteker mengonfirmasinya sebelum barang masuk stok."); // the page of what waits, not of a receipt
    draft = r.id!;
    expect(await show(PH2, "terima")).toContain("Menunggu Apoteker (1)");
    expect(await show(PH2, "siap", { id: draft })).toMatch(/Periksa dan Konfirmasi.*18 btl/);
    const own = await show(PUR, "siap", { id: draft });
    expect(own).toContain("SL-1");
    expect(own).not.toContain("Periksa dan Konfirmasi");
    expect(await show(PH2, "terimaBaru", {}, { siap: draft })).toContain("Konfirmasi Penerimaan");
    expect((await act(PH2, beli.receiveAction, { ...lines, branch: "", draft })).error).toContain("centang pernyataan pemeriksaan");
    const done = await act(PH2, beli.receiveAction, { ...lines, branch: "", draft, checked: "on" });
    expect(done.ok).toBe("Barang diterima ke gudang.");
    expect(await show(PH2, "siap", { id: draft })).toContain("Sudah masuk stok");
    expect((await act(PH2, beli.draftCloseAction, { draft, reason: "Terlambat" })).error).toContain("sudah dikonfirmasi");
    expect(await show(PH, "siap", { id: draft })).not.toContain("SL-1"); // another branch
  });
  it("a prepared receipt sent back is repaired from what was typed, not typed again", async () => {
    const back = (await act(PUR, beli.receiveAction, { supplier: PBF, branch: A.b2, note: "SJ-88", "item:0": obat, "batch:0": "SL-7", "expiry:0": day(400), "qty:0": "1.250", "cost:0": "5000" })).id!;
    expect((await act(PH2, beli.draftCloseAction, { draft: back, reason: "Jumlahnya salah" })).ok).toBeTruthy();
    expect(await show(PUR, "siap", { id: back })).toContain("Perbaiki Isiannya");
    const form = await page(PUR, pages.terimaBaru as never, {}, { siap: back });
    for (const v of ['value="SL-7"', 'value="SJ-88"', 'value="1.250"', "Jumlahnya salah", "Siapkan untuk Apoteker", "Harga satuan (Rp)"]) expect(form, v).toContain(v);
    expect(form).not.toContain(`name="draft"`); // a new receipt, the closed one stays as it was
  });
  it("Terima Stok on the item page is the same receipt: purchasing only prepares medicine, the pharmacist is sent to the check; other goods can be corrected", async () => {
    const x = { item: obat, branch: A.b2, reason: "penerimaan", supplier: PBF, batch_no: "ST-1", expiry: day(400), quantity: "2", unit_cost: "5000" };
    expect((await act(PUR, stok.receiveAction, x)).ok).toContain("Apoteker mengonfirmasinya");
    expect((await act(PH2, stok.receiveAction, x)).error).toContain("Catat di Pembelian › Terima Barang");
    const got = await act(PH, stok.receiveAction, { ...x, item: kasa, branch: A.b1, supplier: SUP, batch_no: "ST-2" });
    expect(got.ok).toBe("Stok diterima.");
    const id = (await h.admin.query(`select r.source_id from supplier_receipts r join stock_batches b on b.id = r.batch_id where b.batch_no = 'ST-2'`)).rows[0].source_id as string;
    expect(await show(PH, "terimaRinci", { id })).toContain("Koreksi penerimaan ini");
    expect((await act(PH, beli.receiptReverseAction, { receipt: id, reason: "Salah barang" })).ok).toBeTruthy();
    expect(await show(PH, "pemasok", { id: SUP })).toContain("Dikoreksi");
  });
  it("the rules page: the pharmacist delegates in writing, the owner ends the rules, others are refused", async () => {
    expect(await show(PH2, "aturan")).toMatch(/Berlaku.*Hanya Owner yang dapat menghentikan.*Surat pelimpahan \(0\)/);
    const TTK = await person(A, "pharmacist", A.b2);
    const x = { staff: TTK.staffId, from: day(0), until: day(30), ref: "SPD/01" };
    expect((await act(PH2, beli.delegationAction, x)).fields?.file).toBeTruthy();
    expect((await act(PH2, beli.delegationAction, { ...x, file: pdf("surat.pdf") })).ok).toBeTruthy();
    expect((await act(PH2, beli.delegationAction, { ...x, file: new File(["bukan pdf"], "surat.pdf") })).error).toContain("PDF, PNG, atau JPEG");
    expect(await show(PH2, "aturan")).toMatch(/Surat pelimpahan \(1\).*SPD\/01/);
    expect(await show(PUR, "aturan", {}, { cabang: A.b2 })).not.toContain("SPD/01");
    expect((await act(PH2, beli.rulesStartAction, { branch: A.b2, date: day(1), active: "0" })).error).toBeTruthy();
    expect(await show(OWN, "aturan", {}, { cabang: A.b2 })).toContain("Hentikan Aturan");
    expect((await act(OWN, beli.rulesStartAction, { branch: A.b2, date: day(9), active: "0" })).ok).toBeTruthy(); // a planned stop is taken back on the same page
    expect(await show(PH2, "aturan")).toMatch(/Berlaku, berhenti.*Tetap Berlakukan/);
    expect((await act(PH2, beli.rulesStartAction, { branch: A.b2, date: day(0), active: "1" })).ok).toBeTruthy();
    expect(await show(PH2, "aturan")).not.toContain("berhenti");
  });
});

describe("Catat Faktur", () => {
  it("Rp100.000 above the receipt: recorded with its paper; the page shows the difference and the file", async () => {
    const po = await order(kasa, "10", "50000", A.b1);
    await act(PUR, beli.poTransitionAction, { po, action: "send" });
    const got = await act(PUR2, beli.receiveAction, { supplier: SUP, po, branch: A.b1, "item:0": kasa, "batch:0": "KF-1", "expiry:0": day(400), "qty:0": "10" });
    expect(got.ok).toBeTruthy();
    const row = (await h.admin.query(`select id from supplier_receipts where source_id = $1`, [got.id])).rows[0].id as string;
    const x = { supplier: SUP, branch: A.b1, number: "F-900", date: day(0), receipt: row, [`amount:${row}`]: "600.000" };
    expect((await act(PUR, beli.invoiceAction, { ...x, file: new File(["bukan"], "faktur.pdf") })).error).toContain("PDF, PNG, atau JPEG");
    expect((await h.admin.query(`select 1 from supplier_invoices where number = 'F-900'`)).rowCount).toBe(0); // a refused file records no invoice
    const r = await act(PUR, beli.invoiceAction, { ...x, file: pdf("faktur 900.pdf") });
    expect(r.ok).toBe("Faktur dicatat.");
    const d = await show(FIN, "utangRinci", { id: r.id! });
    for (const t of ["Rp600.000", "Rp500.000", "Rp100.000 lebih mahal", "faktur 900.pdf", "Bayar Faktur"]) expect(d).toContain(t);
    const { purchasingFile } = await import("../../src/app/(app)/pembelian/files");
    const paper = (await h.admin.query(`select id from supplier_invoice_papers where invoice_id = $1`, [r.id])).rows[0].id as string;
    io.ctx = await contextOf(FIN);
    expect((await purchasingFile("invoice", paper)).status).toBe(200);
    for (const p of [BPUR, PH, FO]) { io.ctx = await contextOf(p); expect((await purchasingFile("invoice", paper)).status, p.role).toBe(404); }
    expect(await show(PH, "utangRinci", { id: r.id! })).not.toContain("F-900");
    // a form that still showed Rp700.000: paid in full or more, the payment closes the invoice either way, and the change must still be seen
    const late = { supplier: SUP, branch: A.b1, invoice: r.id!, method: "bank_transfer", date: day(0), left: "700000" };
    for (const amount of ["700000", "800000"]) expect((await act(FIN, beli.payAction, { ...late, amount })).error, amount).toContain("Sisa faktur ini berubah");
    expect((await h.admin.query(`select 1 from supplier_payments where tenant_id = $1`, [A.tenantId])).rowCount).toBe(0);
  });
  it("goods without an order at the limit: the invoice page says it waits for the owner and offers no payment", async () => {
    const got = await act(PH, beli.receiveAction, { supplier: SUP, "item:0": kasa, "batch:0": "KF-9", "expiry:0": day(400), "qty:0": "100", "cost:0": "100000" });
    expect(await show(PH, "terimaRinci", { id: got.id! })).toContain("Menunggu persetujuan Owner");
    const row = (await h.admin.query(`select id from supplier_receipts where source_id = $1`, [got.id])).rows[0].id as string;
    const inv = await act(PUR, beli.invoiceAction, { supplier: SUP, branch: A.b1, number: "F-901", date: day(0), receipt: row, [`amount:${row}`]: "10000000" });
    const d = await show(FIN, "utangRinci", { id: inv.id! });
    expect(d).toContain("menunggu persetujuan Owner");
    expect(d).not.toContain("Bayar Faktur");
    const approval = (await h.admin.query(`select approval_id from goods_receipt_reviews where source_id = $1`, [got.id])).rows[0].approval_id as string;
    expect(await show(OWN, "persetujuan", { id: approval })).toContain("PT Umum Uji");
    // refused and sent back: finance settles the invoice with the supplier's credit note, on the page of the debts
    await as(OWN, (db) => decideApproval(db, approval, false, "Tidak diminta"));
    expect(await show(FIN, "utangRinci", { id: inv.id! })).toContain("pakai nota kreditnya");
    const batch = (await h.admin.query(`select batch_id from supplier_receipts where id = $1`, [row])).rows[0].batch_id as string;
    const { returnId } = await as(PH, (db) => returnToSupplier(db, key(), null, { supplierId: SUP, batchId: batch, quantity: "100", reason: "wrong_item", note: "Ditolak Owner" }));
    expect((await act(PUR, beli.creditNoteAction, { supplier: SUP, branch: A.b1, return: returnId, number: "CN-901", amount: "10000000", date: day(0) })).error).toBeUndefined();
    const paid = (await h.admin.query(`select id from supplier_invoices where number = 'F-900'`)).rows[0].id as string;
    // a form opened before somebody else paid or deducted: the payment is refused whole and nothing is kept
    const pay = { supplier: SUP, branch: A.b1, invoice: paid, method: "bank_transfer", date: day(0) };
    expect((await act(FIN, beli.payAction, { ...pay, left: "700000", amount: "600000" })).error).toContain("Sisa faktur ini berubah");
    expect((await as(FIN, (db) => getPayable(db, paid))).invoice.outstanding).toBe(600_000);
    expect((await h.admin.query(`select 1 from supplier_payments where tenant_id = $1`, [A.tenantId])).rowCount).toBe(0);
    const k = key();
    for (let i = 0; i < 2; i++) expect((await act(FIN, beli.payAction, { ...pay, key: k, left: "600000", amount: "600000" })).ok, "a repeat after a lost answer").toBe("Pembayaran dicatat.");
    expect((await h.admin.query(`select 1 from supplier_payments where tenant_id = $1`, [A.tenantId])).rowCount).toBe(1);
    expect((await as(FIN, (db) => invoicePayments(db, paid)))[0]).toMatchObject({ paid_on: day(0), amount: 600_000 }); // a date without a time zone
    const debts = await show(FIN, "utang", {}, { cabang: A.b1 }); // F-901 is the only open one now
    expect(debts).toContain("Terapkan ke faktur");
    expect(debts).not.toContain("Tidak ada faktur pemasok ini yang belum lunas");
  });
});

describe("Ubah PO, low stock, all branches, papers", () => {
  it("a save over somebody else's change is refused with what to do", async () => {
    const po = await order(kasa, "5", "1000", A.b1);
    const { version } = await as(PUR, (db) => poFacts(db, po));
    expect(await page(PUR, pages.poUbah as never, { id: po })).toContain(`name="version" value="${version}"`);
    const save = (by: P, qty: string) => act(by, beli.poSaveAction, { po, version, supplier: SUP, branch: A.b1, "item:0": kasa, "qty:0": qty, "price:0": "1000" });
    expect((await save(PUR, "6")).ok).toBeTruthy();
    expect((await save(PUR2, "7")).error).toContain("sudah diubah orang lain");
  });
  it("Buat PO from low stock fills each item up to its target", async () => {
    await h.admin.query(`insert into stock_levels (tenant_id, branch_id, item_id, min_qty, target_qty, updated_by, updated_as) values ($1, $2, $3, 500, 800, $4, 'pharmacist')`, [A.tenantId, A.b2, kasa, PH2.staffId]);
    const html = await page(PUR, pages.poBaru as never, {}, { cabang: A.b2, dari: "menipis" });
    expect(text(html)).toContain("Diisi dari 1 item di bawah batas minimum");
    expect(html).toContain('value="800"');
  });
  it("what is on order already is not ordered twice; a draft is only named; another branch and clinic see nothing of it", async () => {
    const search = { cabang: A.b2, dari: "menipis" };
    const draft = await order(kasa, "300", "1000", A.b2);
    const number = async (id: string) => (await h.admin.query(`select number from purchase_orders where id = $1`, [id])).rows[0].number as string;
    let html = await page(PUR, pages.poBaru as never, {}, search);
    expect(html).toContain('value="800"');
    expect(text(html)).toContain(`Kasa Uji: Ada draf PO 300 btl (${await number(draft)})`);
    expect((await act(PUR, beli.poTransitionAction, { po: draft, action: "send" })).error).toBeUndefined();
    html = await page(PUR, pages.poBaru as never, {}, search);
    expect(html).toContain('value="500"');
    expect(text(html)).toContain(`Kasa Uji: Sudah dipesan 300 btl (${await number(draft)})`);
    expect(html.match(/name="qty:/g)).toHaveLength(1);
    expect(await page(PUR, pages.poBaru as never, {}, { ...search, barang: obat })).toContain("Tidak ada item di bawah batas minimum");
    // the item, its alert and the list say so too, and lead to the order
    const item = await page(PUR, (() => import("../../src/app/(app)/stok/item/[id]/page")) as never, { id: kasa }, { cabang: A.b2 });
    expect(text(item)).toContain("Sudah dipesan 300 btl");
    expect(item).toContain(`/pembelian/po/baru?dari=menipis&amp;barang=${kasa}&amp;cabang=${A.b2}`);
    expect(await page(PH2, (() => import("../../src/app/(app)/stok/item/[id]/page")) as never, { id: kasa })).not.toContain("/pembelian/po/baru");
    expect(await page(PUR, (() => import("../../src/app/(app)/stok/item/page")) as never, {}, { cabang: A.b2, tampil: "rendah" })).toContain("/pembelian/po/baru?dari=menipis");
    expect(text(await page(PH2, (() => import("../../src/app/(app)/stok/peringatan/page")) as never))).toContain("Sudah dipesan 300 btl");
    const { onOrder } = await import("../../src/modules/inventory/alerts/alerts");
    expect((await as(PH2, (db) => onOrder(db, null))).map((o) => o.item_id)).toContain(kasa);
    for (const p of [PH, BPUR]) expect((await as(p, (db) => onOrder(db, null))).filter((o) => o.branch_id === A.b2), p.role).toEqual([]);
    expect(await as(BPUR, (db) => onOrder(db, A.b2))).toEqual([]);
    expect(await as(FO, (db) => onOrder(db, null))).toEqual([]);
    const rest = await order(kasa, "500", "1000", A.b2);
    expect((await act(PUR, beli.poTransitionAction, { po: rest, action: "send" })).error).toBeUndefined();
    expect(text(await page(PUR, pages.poBaru as never, {}, search))).toContain("Semua yang kurang sudah dipesan");
  });
  it("the same delivery note is received once, whoever sends it; after a correction or with a marked number it is", async () => {
    const po = await order(kasa, "50", "1000", A.b1);
    expect((await act(PUR, beli.poTransitionAction, { po, action: "send" })).error).toBeUndefined();
    const lines = { supplier: SUP, po, note: "SJ-ULANG", "item:0": kasa, "batch:0": "UL-1", "expiry:0": day(400), "qty:0": "10" };
    const [one, two] = await Promise.all([act(PH, beli.receiveAction, lines), act(PUR2, beli.receiveAction, { ...lines, branch: A.b1, note: "sj-ulang" })]);
    const [kept] = [one, two].filter((r) => r.ok);
    const [no] = [one, two].filter((r) => r.error);
    expect(no?.error).toContain("Surat jalan ini sudah dicatat");
    const on = async () => (await h.admin.query(`select coalesce(sum(m.quantity), 0)::int q from stock_movements m join stock_batches b on b.id = m.batch_id where b.batch_no = 'UL-1'`)).rows[0].q as number;
    expect(await on()).toBe(10);
    expect((await act(PH, beli.receiveAction, { ...lines, note: "SJ-ULANG-2", "qty:0": "5" })).error).toBeUndefined();
    expect((await act(PH, beli.receiptReverseAction, { receipt: kept!.id!, reason: "Salah hitung" })).error).toBeUndefined();
    expect((await act(PH, beli.receiveAction, { ...lines, "qty:0": "9" })).error).toBeUndefined();
    expect(await on()).toBe(14);
    expect(await show(PH, "terimaBaru", {}, { po })).toContain("sisa PO 36 btl, sudah diterima 14 btl");
    expect(await show(PUR, "poRinci", { id: po })).toContain("SJ-ULANG-2");
    // a corrected receipt: its Faktur cell reads "Dibatalkan", no longer "Tidak ditagih" (NOTES-f-goods, 25 Dec 00:41)
    const corrected = await show(PUR, "terimaRinci", { id: kept!.id! });
    expect(corrected).toContain("Dibatalkan");
    expect(corrected).not.toMatch(/Belum difakturkan|Sudah difakturkan/);
    expect((await act(PH, beli.receiveAction, { supplier: SUP, "item:0": kasa, "batch:0": "UL-9", "expiry:0": day(400), "qty:0": "2", "cost:0": "1000" })).error).toBeUndefined();
    // the PO opens its own goods ticked, the supplier's other goods stay unticked in the list
    const html = await page(PUR, pages.utangBaru as never, {}, { cabang: A.b1, pemasok: SUP, po });
    const own = (await h.admin.query(`select r.id, g.po_id = $1 and not goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id) as own from supplier_receipts r left join goods_receipts g on g.id = r.source_id where r.supplier_id = $2`, [po, SUP])).rows;
    const boxes = [...html.matchAll(/<input[^>]*name="receipt"[^>]*>/g)].map((m) => m[0]);
    const ticked = boxes.filter((b) => b.includes("checked")).map((b) => /value="([^"]+)"/.exec(b)![1]);
    expect(boxes.length).toBeGreaterThan(ticked.length);
    expect(ticked.sort()).toEqual(own.filter((r) => r.own).map((r) => r.id).sort());
    expect((await act(PUR, beli.poTransitionAction, { po, action: "close", reason: "Sisanya batal" })).error).toBeUndefined();
    expect((await act(PH, beli.receiveAction, { ...lines, note: "SJ-9", "qty:0": "1" })).error).toContain("sudah lengkap atau sudah ditutup");
  });
  it("Semua Cabang: the lists show both branches with a branch column, a form asks for one", async () => {
    for (const name of ["po", "terima", "utang"] as const) expect(await show(PUR, name), name).toContain("Cabang");
    const list = await show(PUR, "terima");
    expect(list).toContain("S1");
    expect(list).toContain("S2");
    for (const name of ["poBaru", "terimaBaru", "utangBaru"] as const) expect(await show(PUR, name), name).toContain("Untuk cabang mana?");
    expect(await show(PUR, "transferBaru")).toContain("Dikirim dari cabang mana?"); // the sender, not the destination
    // AU-goods-2: a return asked nothing and said there was nothing to return
    for (const p of [PUR, OWN]) {
      const html = await show(p, "returBaru");
      expect(html, p.role).toContain("Dikembalikan dari cabang mana?");
      expect(html, p.role).toMatch(/S1.*S2/); // one door per branch
      expect(html, p.role).not.toContain("Belum ada batch");
    }
    expect(await show(PUR, "returBaru", {}, { cabang: A.b1 })).not.toContain("Dikembalikan dari cabang mana?");
    for (const name of ["retur", "transfer", "po"] as const) expect(await show(PUR, name, {}, { cabang: A.b1 }), name).not.toMatch(/belum (dapat ditampilkan|bisa dimuat)/);
  });
  it("the pharmacist picks another branch by name for a transfer; the return prints", async () => {
    expect((await as(PH, (db) => purchasingContext(db))).branches).toHaveLength(1);
    expect(await page(PH, pages.transferBaru as never)).not.toContain("Hanya ada satu cabang");
    const got = await act(PH, beli.receiveAction, { supplier: SUP, "item:0": kasa, "batch:0": "RT-1", "expiry:0": day(400), "qty:0": "3", "cost:0": "1000" });
    const batch = (await h.admin.query(`select batch_id from supplier_receipts where source_id = $1`, [got.id])).rows[0].batch_id as string;
    const { returnId } = await as(PH, (db) => returnToSupplier(db, key(), null, { supplierId: SUP, batchId: batch, quantity: "1", reason: "damaged", note: "Kemasan robek" }));
    const paper = await show(PH, "returCetak", { id: returnId });
    for (const t of ["Surat Retur Barang", "Kemasan robek", "RT-1", "1 btl", "PT Umum Uji"]) expect(paper).toContain(t);
    expect(await show(PH2, "returCetak", { id: returnId })).not.toContain("RT-1");
    expect(await show(PH, "retur")).toContain("Cetak");
    // only what still lies in a depot can go back, from the depot it lies in
    const { loadReturns } = await import("../../src/app/(app)/pembelian/data");
    const { createDepot, getDepot, transferBetweenDepots } = await import("../../src/modules/inventory/depots/depots");
    const rows = async () => { io.ctx = await contextOf(PH); const d = await loadReturns(); return d.kind === "ok" ? d.returnable.filter((x) => x.batch_id === batch).map((x) => [x.depot_id, x.open]) : d.kind; };
    const main = (await h.admin.query(`select id from depots where branch_id = $1 and is_default`, [A.b1])).rows[0].id as string;
    expect(await rows()).toEqual([[main, 2]]);
    await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Rak Retur", kind: "gudang" }));
    const shelf = (await h.admin.query(`select id from depots where branch_id = $1 and name = 'Rak Retur'`, [A.b1])).rows[0].id as string;
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: main, toDepotId: shelf, lines: [{ batchId: batch, quantity: "2" }] }));
    expect(await rows()).toEqual([[shelf, 2]]);
    // Pindah Stok with several rows is one move: short in one row, nothing moves
    const { moveAction } = await import("../../src/app/(app)/stok/depot/actions");
    const { receiveStock } = await import("../../src/modules/inventory/stock");
    const { batchId: other } = await as(PH, (db) => receiveStock(db, key(), null, { itemId: kasa, batchNo: "KF-RAK", expiry: day(400), quantity: "8", reason: "stok_awal" }));
    const move = async (from: string, to: string, lines: [string, string][]) => {
      io.ctx = await contextOf(PH);
      const f = new FormData();
      for (const [k, v] of Object.entries({ ctx_t: A.tenantId, ctx_r: "pharmacist", ctx_b: A.b1, key: key(), from, to })) f.set(k, v);
      for (const [b, q] of lines) { f.append("batch", b); f.append("quantity", q); }
      return moveAction({}, f);
    };
    const lying = async (d: string) => (await as(PH, (db) => getDepot(db, d))).holdings.filter((x) => [batch, other].includes(x.batch_id)).map((x) => Number(x.quantity)).sort((x, y) => x - y);
    expect((await move(main, shelf, [[other, "5"], [batch, "1"]])).error).toBe("Stok tidak cukup di depot asal."); // the second one lies on the shelf already
    expect([await lying(main), await lying(shelf)]).toEqual([[8], [2]]);
    expect((await move(main, shelf, [[other, "5"], [other, "4"]])).error).toBeTruthy(); // 9 of 8 over two rows
    expect([await lying(main), await lying(shelf)]).toEqual([[8], [2]]);
    expect((await move(shelf, main, [[batch, "1"], [other, "1"]])).error).toBe("Stok tidak cukup di depot asal.");
    expect((await move(main, shelf, [[other, "5"]])).ok).toBe("Stok dipindahkan.");
    expect((await move(shelf, main, [[batch, "1"], [other, "2"]])).ok).toBe("2 barang dipindahkan.");
    expect([await lying(main), await lying(shelf)]).toEqual([[1, 5], [1, 3]]);
    expect((await move(main, shelf, [[batch, "1"]])).error).toBeUndefined();
    const give = (qty: string) => act(PH, beli.returnAction, { supplier: SUP, batch: `${batch}:${shelf}`, qty, reason: "damaged", note: "Dari rak" });
    expect((await give("3")).error).toContain("melebihi");
    expect((await give("2")).error).toBeUndefined();
    expect(await rows()).toEqual([]);
  });
});

describe("Bayar Minggu Ini, Bayar di Muka and Rekening Pemasok (GF-9)", () => {
  const S = { bank: "BCA", number: "123 456 7890", holder: "PT Umum Uji" };
  let SUP = ""; // its own: the other one has goods the owner refused, so it takes no money above its invoices
  beforeAll(async () => { SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Umum Uji Dua" }))).supplierId; });
  const cat = async (number: string, batch: string, qty: string) => {
    const got = await act(PH, beli.receiveAction, { supplier: SUP, "item:0": kasa, "batch:0": batch, "expiry:0": day(400), "qty:0": qty, "cost:0": "1000" });
    const row = (await h.admin.query(`select id from supplier_receipts where source_id = $1`, [got.id])).rows[0].id as string;
    return (await act(PUR, beli.invoiceAction, { supplier: SUP, branch: A.b1, number, date: day(-40), receipt: row, [`amount:${row}`]: `${Number(qty) * 1000}` })).id!;
  };
  it("an account is asked for, checked by another person, and then stands at the payment and on paper", async () => {
    expect((await act(PUR, beli.accountAction, { supplier: SUP, ...S, number: "12ab" })).fields?.number).toContain("angka");
    expect((await act(PUR, beli.accountAction, { supplier: SUP, ...S })).ok).toContain("Orang lain memeriksanya");
    const id = (await h.admin.query(`select id from supplier_accounts where supplier_id = $1`, [SUP])).rows[0].id as string;
    const seen = await show(FIN, "rekening");
    for (const t of ["BCA 1234567890 a.n. PT Umum Uji", "Menunggu diperiksa", "Setujui Rekening"]) expect(seen).toContain(t);
    expect(await show(PUR, "rekening")).toContain("Tarik Pengajuan");
    // the filter shows the ones of that state only; an unknown state shows all of them
    expect(await show(FIN, "rekening", {}, { status: "diperiksa" })).toContain("1234567890");
    expect(await show(FIN, "rekening", {}, { status: "dipakai" })).not.toContain("1234567890");
    expect(await show(FIN, "rekening", {}, { status: "apa saja" })).toContain("1234567890");
    expect(await show(PH, "rekening")).not.toContain("1234567890");
    expect((await act(PUR, beli.accountDecideAction, { account: id, act: "approve" })).error).toBeTruthy();
    const links = await import("../../src/app/(app)/saya/notifikasi/links");
    expect(links.subjectLink({ type: "supplier_account_check", subjectKind: "supplier", subjectId: SUP, branchId: null }, { role: "finance" }).href).toBe("/pembelian/utang/rekening");
    expect((await act(FIN, beli.accountDecideAction, { account: id, act: "approve" })).ok).toContain("Rekening disetujui");
    expect(await show(PUR, "pemasok", { id: SUP })).toContain("Rekening pembayaran");
  });
  it("two invoices in one payment; the page then has nothing left, and a list opened before is refused whole", async () => {
    const [a, b] = [await cat("F-950", "BY-1", "3"), await cat("F-951", "BY-2", "4")];
    const seen = await show(FIN, "bayar");
    for (const t of ["F-950", "F-951", "Lewat jatuh tempo", "Ke BCA 1234567890", "Rp7.000"]) expect(seen).toContain(t);
    const paper = await show(PUR, "bayarCetak");
    for (const t of ["BCA 1234567890", "F-950", "Disetujui oleh", "PT Beli Sintetis"]) expect(paper).toContain(t);
    expect(await show(PUR, "bayar")).not.toContain("Catat Pembayaran");
    io.ctx = await contextOf(FIN);
    const send = async (lines: string[]) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ ctx_t: FIN.tenantId, ctx_r: "finance", ctx_b: "", key: key(), supplier: SUP, branch: A.b1, method: "bank_transfer", date: day(0), dalam: "7", reference: "TRF-950" })) f.set(k, v);
      for (const l of lines) f.append("invoice", l);
      return beli.payManyAction({}, f).then((x) => x.error ?? "", (e: Error) => e.message);
    };
    expect(await send([])).toBe("Centang faktur yang dibayar.");
    expect(await send([`${a}:3000`, `${b}:3999`])).toContain("/pembelian/utang/bayar?"); // less than asked is a part payment
    expect(await send([`${b}:4000`])).toContain("belum ada yang dicatat");
    expect((await h.admin.query(`select amount::int from supplier_payments where reference = 'TRF-950'`)).rows).toEqual([{ amount: 6999 }]);
    expect(await show(FIN, "bayar", {}, { ok: "bayar" })).toContain("Pembayaran dicatat dan dibagi ke fakturnya.");
  });
  it("money for a sent order: on the order, on its page and on the invoice", async () => {
    const po = await order(kasa, "10", "1000", A.b1, SUP);
    expect(await show(FIN, "muka", {}, { cabang: A.b1 })).not.toContain((await h.admin.query(`select number from purchase_orders where id = $1`, [po])).rows[0].number);
    await act(PUR, beli.poTransitionAction, { po, action: "send" });
    expect((await act(FIN, beli.advanceAction, { branch: A.b1, po: `${po}:${SUP}`, amount: "10001", method: "bank_transfer", date: day(0) })).error).toContain("melebihi nilai barang PO");
    expect((await act(FIN, beli.advanceAction, { branch: A.b1, po: `${po}:${SUP}`, amount: "4000", method: "bank_transfer", date: day(0) })).error).toBeUndefined();
    expect(await show(FIN, "muka", {}, { cabang: A.b1 })).toContain("Uang muka yang belum dipakai (1)");
    // back on the same page Next keeps a mounted form with its key: the form is new when something was paid, so the next advance is no repeat (outside review 033 of 25 December)
    const { AdvanceForm } = await import("../../src/app/(app)/pembelian/utang/pay-forms");
    const formKey = async () => {
      io.ctx = await contextOf(FIN);
      type El = { type: unknown; key: string | null; props: { children?: unknown } };
      const all = (x: unknown): El[] => (Array.isArray(x) ? x.flatMap(all) : x && typeof x === "object" && "props" in x ? [x as El, ...all((x as El).props.children)] : []);
      const body = all((await import("../../src/app/(app)/pembelian/utang/muka/page")).default({ searchParams: Promise.resolve({ cabang: A.b1 }) } as never)).find((e) => typeof e.type === "function" && "searchParams" in e.props)!;
      return all(await (body.type as (p: unknown) => Promise<unknown>)(body.props)).find((e) => e.type === AdvanceForm)!.key;
    };
    const one = await formKey();
    expect((await act(FIN, beli.advanceAction, { branch: A.b1, po: `${po}:${SUP}`, amount: "1000", method: "bank_transfer", date: day(0) })).error).toBeUndefined();
    expect(await formKey()).not.toBe(one);
    expect(await show(PUR, "poRinci", { id: po })).toContain("belum dipakai Rp5.000");
    expect(await show(PUR, "muka", {}, { cabang: A.b1 })).toContain("Halaman ini untuk peran Keuangan");
    const open = (await h.admin.query(`select id from supplier_invoices where number = 'F-951'`)).rows[0].id as string;
    expect(await show(FIN, "utangRinci", { id: open })).toContain("Uang muka ke pemasok ini");
  });
});

// AU-goods-4: the papers of purchasing are found by number, supplier and item, over every page and in both branches.
describe("finding a paper", () => {
  let CARI: string; let langka: string;
  const arrive = async (p: P, note: string, item: string, qty = "2") => {
    const r = await act(p, beli.receiveAction, { supplier: CARI, note, "item:0": item, "batch:0": `B-${note}`, "expiry:0": day(400), "qty:0": qty, "cost:0": "1000" });
    expect(r.error).toBeUndefined();
    return r.id!;
  };
  beforeAll(async () => {
    CARI = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Cari Uji" }))).supplierId;
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: "BL-LGK" }, { name: "Benang Langka", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    langka = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true } as never))).itemId;
    await arrive(PH, "SJ-CARI-1", langka);
    await arrive(PH2, "SJ-CARI-2", kasa);
  });
  it("receipts: number, supplier, item and batch, both branches; a word without a match says so; the pages reach the oldest", async () => {
    const find = (p: P, q: Query) => show(p, "terima", {}, q);
    expect(await find(PUR, { cari: "sj-cari-1" })).toContain("SJ-CARI-1");
    expect(await find(PUR, { cari: "sj-cari-1" })).not.toContain("SJ-CARI-2");
    const both = await find(PUR, { cari: "PT Cari" });
    expect(both).toMatch(/SJ-CARI-2[\s\S]*SJ-CARI-1/);
    for (const cari of ["benang langka", "BL-LGK", "B-SJ-CARI-1"]) expect(await find(PUR, { cari }), cari).toContain("SJ-CARI-1");
    expect(await find(PUR, { cari: "PT Cari", cabang: A.b2 })).not.toContain("SJ-CARI-1");
    expect(await find(PUR, { cari: "tidak ada ini" })).toContain('Tidak ada penerimaan yang cocok dengan &quot;tidak ada ini&quot;.');
    expect(await find(PUR, { cari: "%" })).toContain("Tidak ada penerimaan yang cocok"); // a sign of the search language is a plain letter
    // a branch role finds its own branch only, another clinic nothing
    expect(await find(PH2, { cari: "PT Cari" })).not.toContain("SJ-CARI-1");
    expect(await find(PH2, { cari: "PT Cari", cabang: A.b1 })).not.toContain("SJ-CARI-1");
    expect(await find(BPUR, { cari: "PT Cari" })).not.toContain("SJ-CARI");
    expect(await find(FO, { cari: "PT Cari" })).not.toContain("SJ-CARI");
  });
  it("page 2 holds what page 1 does not; a page past the end is the last", async () => {
    const { findReceipts } = await import("../../src/modules/purchasing/find");
    const at = (page: number, size = 2) => as(PUR, (db) => findReceipts(db, [A.b1, A.b2], "", [], page, size));
    const first = await at(1); const second = await at(2);
    expect(first.total).toBeGreaterThan(3);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(4);
    const last = await at(999);
    expect(last.page).toBe(Math.ceil(first.total / 2));
    expect(last.rows.length).toBeGreaterThan(0);
  });
  it("invoices: number, supplier and item, also one closed long ago; the pharmacist and the front office find none", async () => {
    const row = (await h.admin.query(`select r.id from supplier_receipts r join goods_receipts g on g.tenant_id = r.tenant_id and g.id = r.source_id where g.delivery_note = 'SJ-CARI-1' and g.tenant_id = $1`, [A.tenantId])).rows[0].id;
    const made = await act(PUR, beli.invoiceAction, { supplier: CARI, branch: A.b1, number: "INV-CARI-9", date: day(-1), due: day(20), receipt: row, [`amount:${row}`]: "2000" });
    expect(made.error).toBeUndefined();
    const load = async (p: P, cari: string) => { io.ctx = await contextOf(p); const { loadPayables } = await import("../../src/app/(app)/pembelian/data"); return loadPayables(undefined, cari); };
    for (const cari of ["inv-cari", "PT Cari", "Benang"]) expect(JSON.stringify(await load(PUR, cari)), cari).toContain("INV-CARI-9");
    expect(JSON.stringify(await load(BPUR, "inv-cari"))).not.toContain("INV-CARI-9");
    for (const p of [PH, FO]) expect(JSON.stringify(await load(p, "inv-cari")), p.role).not.toContain("INV-CARI-9");
    // AU-goods-12: the supplier's page leads to the order with him filled in, and to what is not paid yet
    const html = await page(PUR, pages.pemasok, { id: CARI });
    expect(html).toContain(`/pembelian/po/baru?pemasok=${CARI}`);
    expect(text(html)).toMatch(/Belum dibayar.*Rp2\.000/);
    expect(await show(PH, "pemasok", { id: CARI })).not.toContain("Belum dibayar");
    expect(await page(PUR, pages.poBaru, {}, { pemasok: CARI, cabang: A.b1 })).toMatch(new RegExp(`(selected[^>]*value="${CARI}"|value="${CARI}"[^>]*selected|value="${CARI}")`));
  });
  it("orders by the item in them; returns by batch", async () => {
    await order(langka, "3", "1000", A.b2, CARI);
    const { loadPos } = await import("../../src/app/(app)/pembelian/data");
    io.ctx = await contextOf(PUR);
    const d = await loadPos(undefined, "benang langka");
    expect(d.kind === "ok" && d.held.size).toBe(1);
    expect(await show(PUR, "retur", {}, { cari: "tidak ada ini" })).toMatch(/Tidak ada retur yang cocok|Belum ada retur/);
  });
  it("AU-goods-13: an invoice from the menu asks which delivery, and the rows follow it", async () => {
    await arrive(PH, "SJ-CARI-3", kasa, "4"); await arrive(PH, "SJ-CARI-4", langka, "1");
    const html = await page(PUR, pages.utangBaru, {}, { cabang: A.b1, pemasok: CARI });
    expect(text(html)).toContain("Surat jalan");
    expect(text(html)).toContain("Pilih surat jalannya dulu."); // two deliveries wait: no goods before one is chosen
    expect(html).not.toMatch(/name="receipt"/);
    // one delivery only: nothing to choose, its goods are there
    const one = await page(PUR, pages.utangBaru, {}, { cabang: A.b2, pemasok: CARI });
    expect(one).toMatch(/name="receipt"/);
    expect(text(one)).not.toContain("Pilih surat jalannya dulu.");
  });
  it("AU-goods-15: a quantity of 0 is named at its field, and what was typed stays", async () => {
    const r = await raw(PUR, beli.poSaveAction, { supplier: CARI, branch: A.b1, "item:0": kasa, "qty:0": "0", "price:0": "1.000" });
    expect(r.fields?.["qty:0"]).toBe("Jumlah harus lebih dari 0.");
  });
  it("AU-goods-16: a return above what is left does not reach the question", async () => {
    const { qtyFits } = await import("../../src/modules/import/sheet");
    expect(["0", "4", "4,0", "4,1", "5", "", "abc", "-1"].map((x) => qtyFits(x, 4))).toEqual([false, true, true, false, false, false, false, false]);
  });
});
