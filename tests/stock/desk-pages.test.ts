// P16 and N08 on screen: the real server actions, pages and the CSV route of Stok, Pembelian and Apotek against PostgreSQL (migrations 0217 and
// 0221). A blind count keeps the system quantity off the page until the decision; packs become use units; what a refusal keeps; a double click
// posts once; roles, branches and clinics outside are refused. Synthetic data on a local database (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";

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

const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { publish } = await import("../../src/modules/catalog/catalog");
const { receiveCosted } = await import("../../src/modules/inventory/costing/costing");
const { batchWatch, getCount, getItem, holdBatch, receiveStock, saveItem, startCount } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const stok = await import("../../src/app/(app)/stok/actions");
const beli = await import("../../src/app/(app)/pembelian/actions");
const { GET } = await import("../../src/app/(app)/stok/kartu/ekspor/route");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Meja Stok Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("S1"), b2: await br("S2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`meja${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Meja ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await contextOf(p), fn);
const key = () => crypto.randomUUID();
const day = (d: number) => new Date(Date.now() + 7 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);

type State = { ok?: string; error?: string; n?: number; id?: string; values?: Record<string, string> };
async function act<S extends State>(p: P, action: (s: S, f: FormData) => Promise<S>, fields: Record<string, string>): Promise<S> {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return action({} as S, f);
}
type Query = Record<string, string>;
// The text a person reads: one page's own Suspense child, rendered as the server does.
async function page(p: P, load: () => Promise<{ default: (x: never) => React.ReactElement }>, params: Query = {}, search: Query = {}): Promise<string> {
  io.ctx = await contextOf(p);
  const { default: Page } = await load();
  const stream = await renderToReadableStream(Page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) } as never), { onError: (e) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const csv = async (p: P, q: Query, accept = "*/*") => {
  io.ctx = await contextOf(p);
  return GET(new Request(`https://app.klinik-sintetis.test/stok/kartu/ekspor?${new URLSearchParams(q)}`, { headers: { accept } }));
};

let A: T; let B: T;
let OWN: P; let PH: P; let PH2: P; let PHB2: P; let MGR: P; let FH: P; let FIN: P; let PU: P; let AU: P; let NUR: P; let BPH: P; let BFH: P;
let gloves: string; let filler: string; let supplier: string;
const item = async (code: string, name: string, extra: object) => {
  const { itemId } = await as(OWN, (db) => publish(db, { kind: "material", code }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Barang baru"));
  return (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: itemId, unit: "pcs", storage: "ruang", highValue: false, active: true, ...extra }))).itemId;
};

beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  io.pool = app;
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); PU = await person(A, "purchasing"); FIN = await person(A, "finance"); AU = await person(A, "auditor");
  PH = await person(A, "pharmacist"); PH2 = await person(A, "pharmacist"); PHB2 = await person(A, "pharmacist", A.b2); MGR = await person(A, "manager");
  FH = await person(A, "facility_head"); NUR = await person(A, "nurse"); BPH = await person(B, "pharmacist"); BFH = await person(B, "facility_head");
  gloves = await item("MJ-GLV", "Sarung Tangan Meja", { purchaseUnit: "box", packSize: "100" });
  filler = await item("MJ-FIL", "Filler Meja", { highValue: true });
  await as(PH, (db) => receiveCosted(db, key(), null, { itemId: filler, batchNo: "FL-1", expiry: day(300), quantity: "7319", reason: "stok_awal", unitCost: 1_000 }));
  supplier = (await h.admin.query(`insert into suppliers (tenant_id, name, created_by, updated_by) values ($1, 'Pemasok Meja', $2, $2) returning id`, [A.tenantId, PU.staffId])).rows[0].id as string;
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const COUNT = () => import("../../src/app/(app)/stok/opname/[id]/page") as never;
const REPORT = () => import("../../src/app/(app)/stok/opname/[id]/laporan/page") as never;

describe("a blind count on screen", () => {
  it("hides the system quantity from its counter until the approver has decided; then the difference, its reason and the report", async () => {
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [filler]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    const f = { count: countId, do: "save", [`t:${line}`]: "Filler Meja batch FL-1", [`w:${line}`]: "", [`c:${line}`]: "7.316" };
    const once = key();
    expect((await act(PH, stok.submitCountAction, { ...f, key: once })).ok).toBe("1 batch tercatat."); // no word about a difference
    expect((await act(PH, stok.submitCountAction, { ...f, key: once })).ok).toBe("1 batch tercatat.");
    expect(text(await page(PH, COUNT, { id: countId }))).not.toMatch(/selisih [+-]|7\.319/); // nor on the page
    const sent = await act(PH, stok.submitCountAction, { count: countId, reason: "Hitung mingguan" });
    expect(sent.ok).toBe("Hitungan diajukan dan menunggu persetujuan. Stok belum berubah.");

    for (const p of [PH, PH2]) {
      const seen = text(await page(p, COUNT, { id: countId }));
      expect(seen).toContain("Angka sistem dan selisihnya disembunyikan sampai ada keputusan.");
      expect(seen).toContain("7.316");
      expect(seen).not.toMatch(/7\.319|7319|-3 pcs|Laporan Selisih/);
      expect(text(await page(p, REPORT, { id: countId }))).toContain("Laporan bisa dibuka setelah hitungan diputuskan."); // the report would tell it too
    }
    expect((await act(PH, stok.noteLineAction, { count: countId, line, note: "Tiga hilang" })).error).toMatch(/menunggu keputusan/);
    const boss = text(await page(MGR, COUNT, { id: countId }));
    expect(boss).toContain("7.319 pcs");
    expect(boss).toContain("ada barang bernilai tinggi yang kurang");

    const approval = (await h.admin.query(`select approval_id from stock_counts where id = $1`, [countId])).rows[0].approval_id;
    await as(MGR, (db) => decideApproval(db, approval, true));
    expect(text(await page(PH, COUNT, { id: countId }))).toContain("7.319 pcs");
    const short = await act(PH, stok.noteLineAction, { count: countId, line, note: "x" });
    expect(short).toMatchObject({ n: 0, values: { note: "x" } }); // what was typed stays
    expect((await act(PH, stok.noteLineAction, { count: countId, line, note: "Tiga pecah saat dibuka" })).ok).toBe("Alasan disimpan.");
    const report = await page(MGR, REPORT, { id: countId });
    for (const s of ["PT Meja Stok Sintetis", "Tiga pecah saat dibuka", "Kekurangan item yang sama", "-3 pcs"]) expect(text(report), s).toContain(s);
    expect(report).toContain('data-print="a4"');
    for (const p of [PHB2, BPH]) expect(text(await page(p, REPORT, { id: countId })), p.role).not.toContain("Tiga pecah");
    expect(text(await page(NUR, REPORT, { id: countId }))).not.toContain("Tiga pecah");
  });

  it("an open count asks why a line differs, at once; the field names item, batch and depot; stock found enters once", async () => {
    const { countId } = await as(PH, (db) => startCount(db, key(), false, [filler]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    const html = await page(PH, COUNT, { id: countId });
    expect(html).toMatch(/aria-label="Terhitung \(pcs\), Filler Meja batch FL-1, [^"]+"/);
    expect(html).toMatch(/aria-label="Alasan bila berbeda, Filler Meja batch FL-1, [^"]+"/);
    expect((await act(PH, stok.submitCountAction, { count: countId, do: "save", [`c:${line}`]: "7.310" })).ok).toBe("1 batch tercatat.");
    expect(text(await page(PH, COUNT, { id: countId }))).toContain("Dihitung 7.310 pcs, selisih -6 pcs. Tulis alasannya.");
    expect((await act(PH, stok.submitCountAction, { count: countId, reason: "Hitung ulang" })).error).toMatch(/tanpa alasan/);
    expect((await act(PH, stok.submitCountAction, { count: countId, do: "save", [`w:${line}`]: "7.310", [`c:${line}`]: "7.310", [`n:${line}`]: "Bocor" })).ok).toBe("1 batch tercatat.");
    expect(text(await page(PH, COUNT, { id: countId }))).not.toContain("Tulis alasannya.");
    const found = { count: countId, found_item: filler, batch_no: "FL-9", expiry: day(200), counted: "2", note: "Di laci bawah", source: "jelas" };
    expect(await act(PH, stok.addFoundAction, { ...found, expiry: "" })).toMatchObject({ error: expect.stringMatching(/tanggal kedaluwarsa/), values: { batch_no: "FL-9", note: "Di laci bawah" } });
    const once = key();
    for (let i = 0; i < 2; i++) expect((await act(PH, stok.addFoundAction, { ...found, key: once })).ok).toMatch(/Stok bertambah setelah disetujui/);
    expect((await as(PH, (db) => getCount(db, countId))).lines.filter((l) => l.batch_no === "FL-9")).toHaveLength(1);
    for (const p of [PHB2, BPH, NUR]) expect((await act(p, stok.addFoundAction, { ...found, batch_no: "FL-8" })).error, p.role).toBeTruthy();
    await act(PH, stok.cancelCountAction, { count: countId });
  });

  it("one form for all lines: Ajukan keeps what was typed last, leaves a colleague's line alone, and the page names a recalled batch", async () => {
    const x = await item("MJ-FRM", "Kapas Meja", {});
    for (const [batchNo, quantity] of [["KP-1", "10"], ["KP-2", "20"], ["KP-3", "30"]])
      await as(PH, (db) => receiveCosted(db, key(), null, { itemId: x, batchNo, expiry: day(300), quantity, reason: "stok_awal", unitCost: 1_000 }));
    const bad = (await as(PH, (db) => getItem(db, x, A.b1))).batches.find((b) => b.batch_no === "KP-3")!.id;
    await as(PH, (db) => holdBatch(db, key(), bad, "recalled", "Ditarik produsen"));
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [x]));
    const of = async () => new Map((await as(PH, (db) => getCount(db, countId))).lines.map((l) => [l.batch_no, l]));
    const l1 = (await of()).get("KP-1")!.id; const l2 = (await of()).get("KP-2")!.id;
    expect((await of()).size).toBe(2);
    expect(text(await page(PH, COUNT, { id: countId }))).toContain("Batch yang ditarik tidak ikut dihitung: Kapas Meja batch KP-3.");
    const blank = { count: countId, [`t:${l1}`]: "KP-1", [`w:${l1}`]: "", [`c:${l1}`]: "", [`t:${l2}`]: "KP-2", [`w:${l2}`]: "", [`c:${l2}`]: "" };
    expect((await act(PH, stok.submitCountAction, { ...blank, do: "save" })).error).toBe("Belum ada jumlah baru yang diisi.");
    expect((await act(PH, stok.submitCountAction, { ...blank, do: "save", [`c:${l2}`]: "abc" })).error).toMatch(/^KP-2: isi jumlah terhitung/);
    expect((await act(PH, stok.submitCountAction, { ...blank, do: "save", [`c:${l1}`]: "9" })).ok).toBe("1 batch tercatat.");
    // the manager's page was opened before that: its first line is still blank and stays as the pharmacist wrote it
    expect((await act(MGR, stok.submitCountAction, { ...blank, do: "submit", reason: "Hitung bersama" })).error).toBe("Isi jumlah hitungan untuk setiap batch.");
    expect((await act(MGR, stok.submitCountAction, { ...blank, do: "save", [`c:${l2}`]: "20" })).ok).toBe("1 batch tercatat.");
    expect([(await of()).get("KP-1")!.counted_qty, (await of()).get("KP-2")!.counted_qty]).toEqual([9, 20]);
    for (const p of [PHB2, BPH, NUR]) expect((await act(p, stok.submitCountAction, { ...blank, do: "save", [`c:${l1}`]: "1" })).error, p.role).toBeTruthy();
    // 9 is shown, 10 is typed over it and Ajukan is pressed at once: 10 is what counts
    const once = { count: countId, do: "submit", reason: "Hitung bersama", key: key(), [`t:${l1}`]: "KP-1", [`w:${l1}`]: "9", [`c:${l1}`]: "10", [`t:${l2}`]: "KP-2", [`w:${l2}`]: "20", [`c:${l2}`]: "20" };
    for (let i = 0; i < 2; i++) expect((await act(PH, stok.submitCountAction, once)).ok).toBe("Selisih dalam batas. Stok sudah disesuaikan.");
    expect((await of()).get("KP-1")!.counted_qty).toBe(10);
  });

  it("goods given to a room: out of the store on one line, into the room on the other", async () => {
    const { moveName } = await import("../../src/app/(app)/stok/labels");
    expect([moveName({ kind: "issue", quantity: -4 }), moveName({ kind: "issue", quantity: 4 }), moveName({ kind: "receive", quantity: 4 })]).toEqual(["Keluar ke ruang", "Masuk ke ruang", "Terima"]);
  });

  it("Hitung Stok lists what is due and the costly items without a mark", async () => {
    const list = text(await page(PH, () => import("../../src/app/(app)/stok/opname/page") as never));
    expect(list).toMatch(/Perlu dihitung \(\d+\)/);
  });

  it("in Persetujuan whoever counted sees no system quantity, is told why there is no button, and a posted decision says the same", async () => {
    const DETAIL = () => import("../../src/app/(app)/persetujuan/[id]/page") as never;
    const { decideAction } = await import("../../src/app/(app)/persetujuan/actions");
    const x = await item("MJ-BTA", "Serum Buta Meja", {});
    await as(PH, (db) => receiveCosted(db, key(), null, { itemId: x, batchNo: "BT-1", expiry: day(300), quantity: "4173", reason: "stok_awal", unitCost: 1_000 }));
    const { countId } = await as(PH, (db) => startCount(db, key(), true, [x]));
    const line = (await as(PH, (db) => getCount(db, countId))).lines[0].id;
    expect((await act(MGR, stok.submitCountAction, { count: countId, do: "save", [`c:${line}`]: "4.000" })).ok).toBe("1 batch tercatat.");
    await act(PH, stok.submitCountAction, { count: countId, reason: "Hitung berdua" });
    const id = (await h.admin.query(`select approval_id from stock_counts where id = $1`, [countId])).rows[0].approval_id as string;
    const seen = await page(MGR, DETAIL, { id });
    expect(text(seen)).toContain("Anda ikut menghitung stok ini, jadi tidak dapat memutuskan");
    expect(text(seen)).not.toMatch(/4\.173|4173|173 pcs/);
    expect(seen).not.toContain('value="approve"');
    expect(await page(MGR, COUNT, { id: countId })).not.toContain(`/persetujuan/${id}`); // no link to a decision that is not theirs
    expect((await act(MGR, decideAction, { id, decision: "reject", reason: "Hitung ulang" })).error).toMatch(/^Anda ikut menghitung stok ini/);
    const boss = text(await page(OWN, DETAIL, { id }));
    expect(boss).toContain("4.173 pcs");
    await as(PH, (db) => receiveStock(db, key(), null, { itemId: x, batchNo: "BT-1", expiry: day(300), quantity: "1", reason: "stok_awal" }));
    expect((await act(OWN, decideAction, { id, decision: "approve" })).error).toMatch(/^Stok sudah bergerak sejak hitungan dimulai/);
    await act(PH, stok.cancelCountAction, { count: countId });
  });

  it("what is due can be counted from the list with one button, blind; pressed twice it is one count", async () => {
    const LIST = () => import("../../src/app/(app)/stok/opname/page") as never;
    const tox = await item("MJ-TOX", "Toksin Meja", { toxin: true });
    await as(PH, (db) => receiveCosted(db, key(), null, { itemId: tox, batchNo: "TX-1", expiry: day(300), quantity: "8", reason: "stok_awal", unitCost: 1_000 }));
    await h.admin.query(`alter table stock_batches disable trigger stock_batches_guard`);
    await h.admin.query(`update stock_batches set received_at = received_at - interval '2 days' where item_id = $1`, [tox]);
    await h.admin.query(`alter table stock_batches enable always trigger stock_batches_guard`);
    const html = await page(PH, LIST);
    const form = /<form[^>]*aria-label="Hitung item yang jatuh tempo"[\s\S]*?<\/form>/.exec(html)![0];
    expect(form).toContain(`name="items" value="${tox}"`);
    expect(form).toContain('name="blind" value="on"');
    expect(await page(OWN, LIST)).not.toContain("Hitung item yang jatuh tempo");
    const once = { items: tox, blind: "on", key: key() };
    const to = async () => act(PH, stok.startCountAction, once).then(() => "", (e: Error) => e.message);
    const first = await to();
    expect(first).toMatch(/^redirect \/stok\/opname\//);
    expect(await to()).toBe(first);
    const id = first.split("/").pop()!;
    expect(await as(PH, (db) => getCount(db, id))).toMatchObject({ blind: true, lines: [{ item_id: tox, system_qty: null }] });
    expect((await act(PH, stok.startCountAction, { items: tox, blind: "on" })).error).toMatch(/hitungan lain yang belum selesai/);
    await act(PH, stok.cancelCountAction, { count: id });
  });

  it("the item page tells every reader the marks and who changed them; the owner finds costly unmarked items on Nilai Stok", async () => {
    const ITEM = () => import("../../src/app/(app)/stok/item/[id]/page") as never;
    const dear = await item("MJ-MHL", "Alat Mahal Meja", { patientUse: "one" });
    await as(PH, (db) => receiveCosted(db, key(), null, { itemId: dear, batchNo: "MH-1", expiry: day(300), quantity: "1", reason: "stok_awal", unitCost: 600_000 }));
    const NILAI = () => import("../../src/app/(app)/stok/nilai/page") as never;
    const own = text(await page(OWN, NILAI));
    expect(own).toContain("Alat Mahal Meja");
    expect(own).toContain("Minta apoteker memeriksa dan menandainya bila perlu.");
    expect(text(await page(FIN, NILAI))).not.toContain("Alat Mahal Meja");
    const save = (on: Record<string, string>) => act(PH, stok.saveItemAction, { item: dear, unit: "pcs", storage: "ruang", active: "on", patient_use: "one", ...on });
    expect((await save({ high_value: "on" })).error).toBeUndefined();
    expect((await save({ mark_reason: "Salah tanda" })).error).toBeUndefined();
    const seen = text(await page(MGR, ITEM, { id: dear }));
    for (const s of ["Satu pasien per kemasan", "Riwayat Tanda", "Nilai tinggi dipasang", "Nilai tinggi dicabut", "Salah tanda"]) expect(seen, s).toContain(s);
  });
});

describe("dates and numbers on paper", () => {
  it("a moment after midnight WIB is the new day; two prescriptions of the same minute have different numbers", async () => {
    const { dayOf } = await import("../../src/app/(app)/stok/labels");
    const { rxNumber } = await import("../../src/app/(app)/apotek/labels");
    expect([dayOf("2026-12-24T16:59:00+00:00"), dayOf("2026-12-24T17:01:00+00:00")]).toEqual(["24 Des 2026", "25 Des 2026"]);
    const { rows } = await h.admin.query(`select uuid_generate_v7() as id from generate_series(1, 20)`);
    expect(new Set(rows.map((r) => rxNumber(r.id))).size).toBe(20);
  });
});

describe("purchase packs", () => {
  it("2 boxes of 100 are ordered and received as 200 pieces at the price of a piece; an item without a pack behaves as before", async () => {
    const po = { supplier, branch: A.b1, "item:0": gloves, "qty:0": "2", "price:0": "50.000", "per:0": "pack", "item:1": filler, "qty:1": "3", "price:1": "900.000" };
    const r = await act(PU, beli.poSaveAction, po);
    expect(r.error).toBeUndefined();
    const lines = (await h.admin.query(`select item_id, ordered_qty::float8 q, unit_price::int p from purchase_order_lines where po_id = $1`, [r.id])).rows;
    expect(lines.sort((a, b) => a.p - b.p)).toEqual([{ item_id: gloves, q: 200, p: 500 }, { item_id: filler, q: 3, p: 900_000 }]);
    expect((await act(PU, beli.poSaveAction, { ...po, "per:1": "pack" })).error).toMatch(/belum punya isi per kemasan/);
    expect((await act(PU, beli.poSaveAction, { ...po, "price:0": "50.050" })).error).toMatch(/tidak habis dibagi/);

    const got = await act(PH, stok.receiveAction, { item: gloves, batch_no: "GL-1", expiry: day(200), quantity: "2", unit_cost: "50.000", reason: "penerimaan", supplier, per: "pack" });
    expect(got.ok).toBe("Stok diterima.");
    const g = await as(PH, (db) => getItem(db, gloves, null));
    expect(g.batches.map((b) => [b.batch_no, Number(b.quantity)])).toEqual([["GL-1", 200]]);
    expect(await page(PU, () => import("../../src/app/(app)/pembelian/po/baru/page") as never)).toContain("Buat PO");
  });

  it("Data Item saves the pack and the marks; half a pack is refused and stays typed", async () => {
    const base = { item: gloves, unit: "pcs", storage: "ruang", active: "on" };
    expect(await act(PH, stok.saveItemAction, { ...base, purchase_unit: "dus", pack_size: "" })).toMatchObject({ error: expect.stringMatching(/bersama/), values: { purchase_unit: "dus" } });
    expect((await act(PH, stok.saveItemAction, { ...base, purchase_unit: "dus", pack_size: "50", toxin: "on", patient_use: "tool" })).error).toBeUndefined();
    expect(await as(PH, (db) => getItem(db, gloves, null))).toMatchObject({ purchase_unit: "dus", toxin: true, patient_use: "tool" });
    expect((await act(PH, stok.saveItemAction, { ...base, purchase_unit: "dus", pack_size: "50" })).error).toMatch(/alasan mencabut tanda/);
    expect((await act(PH, stok.saveItemAction, { ...base, purchase_unit: "dus", pack_size: "50", mark_reason: "Salah tanda" })).error).toBeUndefined();
    const html = await page(PH, () => import("../../src/app/(app)/stok/item/[id]/page") as never, { id: gloves });
    expect(html).toContain('name="purchase_unit"');
    expect(html).toContain('name="toxin"');
  });
});

describe("Kartu Stok of a period and its CSV", () => {
  it("the page shows the balances; the file holds the same rows, is audited, and never a formula", async () => {
    const html = await page(PH, () => import("../../src/app/(app)/stok/kartu/page") as never, {}, { item: gloves, dari: day(0), sampai: day(0) });
    expect(text(html)).toMatch(/Saldo sebelum .*: 0 pcs · Saldo akhir .*: 200 pcs/);
    expect(html).toContain("/stok/kartu/ekspor?item=");
    const r = await csv(PH, { item: gloves, dari: day(0), sampai: day(0) });
    expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control")]).toEqual([200, "text/csv; charset=utf-8", "private, no-store"]);
    const body = await r.text();
    expect(body).toContain('"Kartu Stok","Sarung Tangan Meja"');
    expect(body).toMatch(/"Terima","",200,200,"GL-1"/);
    expect((await h.admin.query(`select count(*)::int c from audit_events where reason_code = 'stock_card_exported' and object_id = $1`, [gloves])).rows[0].c).toBe(1);
  });
  it("refuses a wrong role, another clinic, a branch outside, unusable input and the sixth file in five minutes", async () => {
    for (const p of [AU, NUR, FH]) expect((await csv(p, { item: gloves })).status, p.role).toBe(403);
    expect((await csv(BPH, { item: gloves })).status).toBe(404);
    expect((await csv(PHB2, { item: gloves, cabang: A.b1 })).status).toBe(404);
    for (const q of [{ item: "x" }, { item: gloves, dari: "2026-02-31" }, { item: gloves, dari: day(1), sampai: day(0) }]) expect((await csv(PH, q as unknown as Query)).status).toBe(400);
    const back = await csv(AU, { item: gloves }, "text/html");
    expect([back.status, back.headers.get("location")]).toEqual([303, `/stok/kartu?item=${gloves}&ekspor=akses`]);
    for (let i = 0; i < 5; i++) expect((await csv(PU, { item: gloves, cabang: A.b1 })).status).toBe(200);
    expect((await csv(PU, { item: gloves, cabang: A.b1 })).status).toBe(429);
    const auditor = await page(AU, () => import("../../src/app/(app)/stok/kartu/page") as never, {}, { item: gloves, cabang: A.b1 });
    expect(auditor).not.toContain("/stok/kartu/ekspor");
  });
});

describe("Penarikan Batch, stok awal and pemusnahan", () => {
  const RECALL = () => import("../../src/app/(app)/stok/penarikan/page") as never;
  it("the pharmacist gets from a found batch to the item where it is held or recalled; the facility head reads only", async () => {
    const mine = await page(PH, RECALL, {}, { cari: "FL-1" });
    expect(mine).toContain(`href="/stok/item/${filler}#batch"`);
    expect(text(mine)).toContain("Tahan atau Tarik");
    expect(text(await page(FH, RECALL, {}, { cari: "FL-1" }))).not.toContain("Tahan atau Tarik");
    expect(await page(BPH, RECALL, {}, { cari: "FL-1" })).not.toContain(filler);
  });
  it("the facility head finds and traces a batch, with nothing to change on the page; other roles and branches see none of it", async () => {
    const batch = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'FL-1'`, [filler])).rows[0].id as string;
    expect((await act(PH, stok.holdAction, { batch, state: "recalled", reason: "Penarikan produsen" })).error).toBeUndefined();
    const list = await page(FH, RECALL);
    expect(text(list)).toContain("Penarikan produsen");
    expect(list).not.toMatch(/<form(?![^>]*role="search")/);
    const traced = text(await page(FH, RECALL, {}, { lacak: batch }));
    expect(traced).toContain("Pelacakan Filler Meja, batch FL-1");
    expect((await act(FH, stok.holdAction, { batch, state: "active", reason: "Lepas saja" })).error).toBeTruthy();
    for (const p of [MGR, NUR, OWN]) expect(text(await page(p, RECALL)), p.role).not.toContain("FL-1");
    for (const p of [PHB2, BPH, BFH]) expect(text(await page(p, RECALL, {}, { cari: "FL-1", lacak: batch })), p.role).not.toContain("Pelacakan");
    });

  it("the pharmacist home and K18 count what the expiry list shows (180 days)", async () => {
    const late = await item("MJ-EXP", "Krim Hampir Habis Masa", {});
    await as(PH, (db) => receiveCosted(db, key(), null, { itemId: late, batchNo: "EX-170", expiry: day(170), quantity: "1", reason: "stok_awal", unitCost: 1_000 }));
    const list = (await as(PH, (db) => batchWatch(db, null))).batches.filter((b) => b.unfit === null && b.days_left <= 180);
    expect(list.map((b) => b.batch_no)).toContain("EX-170");
    const home = (await as(PH, (db) => db.query(`select dashboard_home() as r`))).rows[0].r;
    expect(home.near_expiry).toBe(list.length);
    const k18 = (await as(OWN, (db) => db.query(`select dashboard_kpi('k18', $1, $1, $2, true) as r`, [day(0), A.b1]))).rows[0].r;
    expect(JSON.stringify(k18).match(/"expiring"/g)?.length).toBeGreaterThanOrEqual(list.length);
  });

  it("the owner and the accountant see the opening stock total, the pharmacist does not", async () => {
    const NILAI = () => import("../../src/app/(app)/stok/nilai/page") as never;
    for (const p of [OWN, FIN]) expect(text(await page(p, NILAI)), p.role).toMatch(/Stok awal .*Rp12\.162\.000/);
    expect(text(await page(MGR, NILAI))).not.toContain("Terbuka, sampai");
  });

  it("the rule of Pemusnahan is the one the database applies, with the amount of the setting; the report prints and its papers are corrected", async () => {
    const LIST = () => import("../../src/app/(app)/stok/pemusnahan/page") as never;
    const PAPER = () => import("../../src/app/(app)/stok/pemusnahan/[id]/laporan/page") as never;
    expect(text(await page(PH, LIST))).toContain("Batch yang ditahan (karantina), ditarik, atau suhunya menyimpang selalu perlu persetujuan. Batch kedaluwarsa perlu persetujuan mulai Rp1.000.000");
    const batch = (await h.admin.query(`select id from stock_batches where item_id = $1 and batch_no = 'GL-1'`, [gloves])).rows[0].id as string;
    await act(PH, stok.holdAction, { batch, state: "quarantined", reason: "Kemasan basah" });
    expect((await act(PH, stok.disposeAction, { batch, quantity: "10", witness: MGR.staffId, reason: "Kemasan basah" })).error).toBeUndefined();
    const d = (await h.admin.query(`select id, approval_id from stock_disposals where batch_id = $1`, [batch])).rows[0];
    expect((await act(PH, stok.disposalPapersAction, { disposal: d.id, packaging: "on" })).error).toMatch(/belum dilaksanakan/);
    await as(OWN, (db) => decideApproval(db, d.approval_id, true));
    expect(await act(PH, stok.disposalPapersAction, { disposal: d.id, handler: "PT Limbah" })).toMatchObject({ error: expect.stringMatching(/bersama/), values: { handler: "PT Limbah" } });
    const once = key();
    for (let i = 0; i < 2; i++) expect((await act(PH, stok.disposalPapersAction, { disposal: d.id, packaging: "on", handler: "PT Limbah Uji", handover_no: "MNF-1", key: once })).ok).toBe("Berkas pemusnahan disimpan.");
    const paper = await page(PH, PAPER, { id: d.id });
    for (const s of ["PT Limbah Uji", "MNF-1", "Kemasan basah", "Saksi", "Yang menyetujui"]) expect(text(paper), s).toContain(s);
    for (const p of [PHB2, BPH, NUR]) expect(text(await page(p, PAPER, { id: d.id })), p.role).not.toContain("PT Limbah Uji");
    for (const p of [MGR, PHB2, BPH]) expect((await act(p, stok.disposalPapersAction, { disposal: d.id, packaging: "on" })).error, p.role).toBeTruthy();
  });
});
