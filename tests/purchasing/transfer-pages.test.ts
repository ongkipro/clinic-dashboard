// The pages and server actions of a transfer that came short or damaged (0247, P15) against PostgreSQL: Kirim Transfer with the request for medicine,
// Terima Transfer, the decision, the approval, damaged goods, the moved loss, the released batch, and who sees or may do what. The request layer is
// replaced. Synthetic data (MIG-2).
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
  unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/stok", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";

const { publish } = await import("../../src/modules/catalog/catalog");
const { saveItem } = await import("../../src/modules/inventory/stock");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const { receiveFromSupplier, saveSupplier } = await import("../../src/modules/purchasing/suppliers/suppliers");
const beli = await import("../../src/app/(app)/pembelian/actions");
const stok = await import("../../src/app/(app)/stok/actions");
const setuju = await import("../../src/app/(app)/persetujuan/actions");
const { cabangIn } = await import("../../src/app/(app)/ringkasan/cabang/load");

let h: Harness;
let app: pg.Pool;
let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; staffId: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "purchasing", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kirim Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("S1"), b2: await br("S2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`kirim${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Kirim ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, staffId, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await contextOf(p), fn);
const key = () => crypto.randomUUID();
const day = (d: number) => new Date(Date.now() + 7 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10);

async function act<S>(p: P, action: (s: S, f: FormData) => Promise<S>, fields: Record<string, string | File | string[]>): Promise<S> {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x as string);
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
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const P_ = "../../src/app/(app)/pembelian";
const pages = {
  daftar: () => import(`${P_}/transfer/page`), baru: () => import(`${P_}/transfer/baru/page`), rinci: () => import(`${P_}/transfer/[id]/page`), terima: () => import(`${P_}/transfer/[id]/terima/page`),
  persetujuan: () => import("../../src/app/(app)/persetujuan/[id]/page"), item: () => import("../../src/app/(app)/stok/item/[id]/page"),
};
const show = async (p: P, name: keyof typeof pages, params: Query = {}, search: Query = {}) => text(await page(p, pages[name] as never, params, search));
const photo = (name: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])], name, { type: "image/png" });
const one = async (sql: string, a: unknown[] = []) => (await h.admin.query(sql, a)).rows[0];

let A: T; let B: T;
let OWN: P; let MGR: P; let MGR1: P; let PUR: P; let PH: P; let PH2: P; let NUR2: P; let BPH: P; let FIN: P; let FO: P;
let kasa: string; let obat: string; let mahal: string;
const batches: Record<string, string> = {};
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  io.pool = app;
  A = await tenant(); B = await tenant();
  OWN = await person(A, "owner"); MGR = await person(A, "manager"); MGR1 = await person(A, "manager"); PUR = await person(A, "purchasing"); PH = await person(A, "pharmacist"); FIN = await person(A, "finance"); FO = await person(A, "fo_cashier");
  PH2 = await person(A, "pharmacist", A.b2); NUR2 = await person(A, "nurse", A.b2); BPH = await person(B, "pharmacist");
  const SUP = (await as(PUR, (db) => saveSupplier(db, key(), null, { name: "PT Umum Uji" }))).supplierId;
  const stock = async (c: string, name: string, unitCost: number, x = {}) => {
    const cat = (await as(OWN, (db) => publish(db, { kind: "material", code: c }, { name, tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    const item = (await as(PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "btl", storage: "ruang", highValue: false, active: true, ...x } as never))).itemId;
    const { receiptId } = await as(PH, (db) => receiveFromSupplier(db, key(), null, { supplierId: SUP, itemId: item, batchNo: `${c}-1`, expiry: day(300), quantity: "100", unitCost, reason: "penerimaan" }));
    batches[item] = (await one(`select batch_id from supplier_receipts where id = $1`, [receiptId])).batch_id;
    return item;
  };
  kasa = await stock("KR-KSA", "Kasa Uji", 10_000); obat = await stock("KR-OBT", "Salep Uji", 10_000, { storage: "dingin", registrationNo: "DKL1234567890A1" }); mahal = await stock("KR-MHL", "Serum Mahal", 600_000);
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

const gudang = async () => (await one(`select id from depots where branch_id = $1 and is_default`, [A.b1])).id as string;
// Kirim Transfer leads to the list, so the id is that of the newest transfer.
const sent = async <S extends { ok?: string; id?: string }>(p: Promise<S>): Promise<S> => {
  const r = await landed(p);
  return r.ok ? { ...r, id: (await one(`select id from depot_transfers order by id desc limit 1`)).id as string } : r;
};
const send = async (item: string, qty: string, x: Record<string, string | File> = {}) => sent(act(PH, beli.transferSendAction, { from: await gudang(), to: A.b2, batch: batches[item], qty, ...x }));
// Terima Transfer answers a success by opening the transfer itself: its form is gone from the page by then, and its answer with it.
const receive = async (p: P, x: Parameters<typeof act>[2]) => { await expect(act(p, beli.transferReceiveAction, x)).rejects.toThrow(`redirect /pembelian/transfer/${x.transfer}?ok=`); };
const line = async (t: string) => (await one(`select id from depot_transfer_lines where transfer_id = $1`, [t])).id as string;
const diff = async (t: string, kind: string) => (await one(`select id from depot_transfer_differences where transfer_id = $1 and kind = $2`, [t, kind])).id as string;

describe("Kirim Transfer", () => {
  it("medicine without its written request is sent, and the transfer says what is missing; a half-filled request sends nothing", async () => {
    expect(await show(PH, "baru")).toContain("Barang yang dikirim");
    const half = await send(obat, "5", { shortage: "urgent", requested_on: day(0) });
    expect(half.fields?.request_no).toContain("Tulis nomor permintaannya");
    expect((await one(`select count(*)::int c from depot_transfers`)).c).toBe(0);
    const t = (await send(obat, "5", { requested_on: day(0) })).id!;
    const d = await show(PH, "rinci", { id: t });
    for (const x of ["Obat", "permintaan tertulisnya belum dicatat", "Catat permintaan tertulis", "Batalkan Transfer"]) expect(d).toContain(x);
    expect((await act(PH, beli.transferRequestAction, { transfer: t, shortage: "distributor_empty", request_no: "012/APT", requested_on: day(0), pharmacist: "Apoteker Dua", file: photo("sp.png") })).ok).toBe("Permintaan tertulis dicatat.");
    const after = await show(PH2, "rinci", { id: t });
    for (const x of ["Nomor 012/APT", "Apoteker Dua", "Stok pemasok kosong", "Unduh sp.png"]) expect(after).toContain(x);
    const whole = (await send(obat, "1", { shortage: "urgent", request_no: "013/APT", requested_on: day(0), pharmacist: "Apoteker Dua" })).id!;
    expect(await show(PH, "rinci", { id: whole })).toContain("Nomor 013/APT");
    expect(await show(PH, "rinci", { id: (await send(kasa, "1")).id! })).not.toContain("Permintaan tertulis");
  });
  it("a file that is too large sends nothing; a refused request after a lost answer does not invite a second transfer", async () => {
    const count = async () => (await one(`select count(*)::int c from depot_transfers`)).c;
    const before = await count();
    expect((await send(kasa, "1", { file: new File([new Uint8Array(6 * 1024 * 1024)], "besar.pdf") })).error).toBeTruthy();
    expect(await count()).toBe(before);
    const k = key();
    const t = (await send(kasa, "1", { key: k })).id!; // the answer got lost: the form keeps its key
    const again = (await send(kasa, "1", { key: k, shortage: "urgent", request_no: "014/APT", requested_on: day(5), pharmacist: "Apoteker Dua" })) as { error?: string; n?: number };
    expect([again.error, again.n]).toEqual([expect.stringContaining("belum pasti tersimpan"), 0]);
    expect(await count()).toBe(before + 1);
    expect((await act(PH, beli.transferActAction, { transfer: t, action: "cancel", reason: "Uji" })).error).toBeUndefined();
  });
  it("several batches go in one transfer, each with its own amount; one wrong amount sends nothing", async () => {
    const count = async () => (await one(`select count(*)::int c from depot_transfers`)).c;
    const base = { from: await gudang(), to: A.b2, batch: [batches[kasa], batches[mahal]] };
    const before = await count();
    expect((await act(PH, beli.transferSendAction, { ...base, qty: ["2", "0"] })).error).toBeTruthy();
    expect(await count()).toBe(before);
    // the row that is too much is named with what is there; the other one is not
    const much = (await act(PH, beli.transferSendAction, { ...base, qty: ["2", "99999"] })).error!;
    expect(much).toMatch(/, batch .*tersisa .* di depot asal\. Belum ada yang dipindahkan\.$/);
    expect(much).not.toContain("Kasa");
    expect(await count()).toBe(before);
    const t = (await sent(act(PH, beli.transferSendAction, { ...base, qty: ["2", "1"] }))).id!;
    expect((await h.admin.query(`select source_batch_id as batch_id, quantity::int q from depot_transfer_lines where transfer_id = $1 order by quantity desc`, [t])).rows).toEqual([{ batch_id: batches[kasa], q: 2 }, { batch_id: batches[mahal], q: 1 }]);
    expect((await act(PH, beli.transferActAction, { transfer: t, action: "cancel", reason: "Uji" })).error).toBeUndefined();
  });
  it("the item page never reads a move to a room of the same branch as a loss", async () => {
    const { createDepot, transferBetweenDepots } = await import("../../src/modules/inventory/depots/depots");
    const from = await gudang();
    const room = String((await as(PH, (db) => createDepot(db, key(), { branchId: null, name: "Apotek Depan Uji", kind: "apotek" }))).depotId);
    const left = Number((await one(`select sum(quantity) q from stock_movements where batch_id = $1`, [batches[kasa]])).q);
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: from, toDepotId: room, lines: [{ batchId: batches[kasa], quantity: "4" }] }));
    const seen = await show(PH, "item", { id: kasa });
    expect(seen).toContain("Transfer keluar −4 btl");
    expect(seen).toContain(`sisa batch di cabang ${left} btl`);
    expect(seen).not.toContain(`sisa batch di cabang ${left - 4} btl`);
    await as(PH, (db) => transferBetweenDepots(db, key(), { fromDepotId: room, toDepotId: from, lines: [{ batchId: batches[kasa], quantity: "4" }] }));
  });
});

describe("a transfer that came short and damaged", () => {
  let t: string;
  it("the receiving branch opens Terima Transfer; every refusal names its field", async () => {
    t = (await send(kasa, "10")).id!;
    const form = await show(PH2, "terima", { id: t });
    for (const x of ["Kasa Uji, dikirim 10 btl", "Datang baik", "Datang rusak", "Simpan Penerimaan"]) expect(form).toContain(x);
    expect(form).not.toContain("Suhu saat datang");
    expect(await show(PH, "terima", { id: t })).toContain("Hanya S2 yang dapat menerima transfer ini");
    expect(await show(MGR, "terima", { id: t })).toContain("tidak memiliki akses");
    const base = { transfer: t, "line:0": await line(t), "good:0": "6", "damaged:0": "1", checked: "on" };
    expect((await act(PH2, beli.transferReceiveAction, { ...base, "good:0": "" })).fields).toHaveProperty(["good:0"]);
    expect((await act(PH2, beli.transferReceiveAction, { ...base, checked: "" })).fields).toHaveProperty("checked");
    expect((await act(PH2, beli.transferReceiveAction, { ...base, "good:0": "10" })).error).toContain("melebihi yang dikirim");
    expect((await act(PH2, beli.transferReceiveAction, base)).error).toContain("Tulis apa yang kurang atau rusak");
    expect((await act(PH2, beli.transferReceiveAction, { ...base, reason: "Kardus basah" })).error).toContain("foto paketnya");
    expect((await act(FO, beli.transferReceiveAction, { ...base, reason: "Kardus basah", file: photo("paket.png") })).error).toBeTruthy();
    // the action leaves for the transfer itself: the form is gone once the transfer is received, and its answer with it
    await expect(act(PH2, beli.transferReceiveAction, { ...base, reason: "Kardus basah", file: photo("paket.png") })).rejects.toThrow(`redirect /pembelian/transfer/${t}?ok=terima-selisih`);
  });
  it("list and page show what is open to the right people; money only to cost readers; who sent it cannot decide", async () => {
    expect(await show(MGR, "daftar")).toMatch(/Selisih \(1\).*S1 ke S2.*Keputusan Manajer pengirim/);
    const m = await show(MGR, "rinci", { id: t });
    for (const x of ["Selisih belum diputuskan", "Kardus basah", "Unduh paket.png", "Ditemukan di S1", "Rusak, tidak dapat dipakai", "Simpan Keputusan", "Rp30.000"]) expect(m).toContain(x);
    const p = await show(PH, "rinci", { id: t });
    expect(p).toContain("belum diputuskan. Yang memutuskan Manajer S1 atau Owner.");
    expect(p).not.toContain("Rp");
    expect(p).not.toContain("Simpan Keputusan");
    expect(await show(PH2, "rinci", { id: t })).toContain("Ternyata masih baik");
    expect(await show(BPH, "rinci", { id: t })).toContain("Transfer tidak ditemukan");
    expect(await show(FIN, "rinci", { id: t })).toContain("tidak memiliki akses");
    expect((await act(PH, beli.transferDecideAction, { difference: await diff(t, "missing"), lost: "1", reason: "Coba sendiri" })).error).toBeTruthy();
  });
  it("found and lost are decided, the damaged unit is destroyed with a witness, and the owner moves the loss", async () => {
    const missing = await diff(t, "missing"); const damaged = await diff(t, "damaged");
    expect((await act(MGR, beli.transferDecideAction, { difference: missing, found_from: "1", lost: "2", reason: "" })).fields).toHaveProperty("reason");
    expect((await act(MGR, beli.transferDecideAction, { difference: missing, found_from: "2", lost: "2", reason: "Sudah dicek" })).error).toContain("melebihi selisih");
    expect((await act(MGR, beli.transferDecideAction, { difference: missing, found_from: "1", lost: "2", reason: "Sudah dicek" })).ok).toBe("Keputusan dicatat.");
    expect((await act(MGR, beli.transferDecideAction, { difference: damaged, lost: "1", reason: "Botolnya pecah" })).ok).toBe("Keputusan dicatat.");
    const p = await show(PH2, "rinci", { id: t });
    for (const x of ["1 btl ditemukan di S1; 2 btl hilang", "Catat pemusnahan 1 btl", "Beban S1"]) expect(p).toContain(x);
    const decision = (await one(`select id from depot_transfer_decisions where difference_id = $1`, [damaged])).id;
    expect((await act(PH2, beli.transferDisposeAction, { decision, witness: "" })).fields).toHaveProperty("witness");
    expect((await act(PH2, beli.transferDisposeAction, { decision, witness: NUR2.staffId, handler: "PT Limbah" })).error).toContain("bersama-sama");
    expect((await act(PH2, beli.transferDisposeAction, { decision, witness: NUR2.staffId, packaging: "on" })).ok).toBe("Pemusnahan dicatat.");
    expect(await show(MGR, "rinci", { id: t })).not.toContain("Pindahkan beban");
    expect(await show(OWN, "rinci", { id: t })).toContain("Pindahkan beban ke S2");
    expect((await act(MGR, beli.transferLossMoveAction, { decision, bearer: "to", reason: "Salah simpan" })).error).toBeTruthy();
    expect((await act(OWN, beli.transferLossMoveAction, { decision, bearer: "to", reason: "Salah simpan" })).ok).toBe("Beban kerugian dipindahkan.");
    const end = await show(MGR, "rinci", { id: t });
    for (const x of ["Diterima dengan selisih", "Dimusnahkan", "kemasan ikut dirusak", "Beban S2, dipindahkan", "Salah simpan"]) expect(end).toContain(x);
    expect(await show(MGR, "daftar")).not.toContain("Keputusan Manajer pengirim");
  });
  it("a larger loss waits in Persetujuan, with the transfer's own words", async () => {
    const x = (await send(mahal, "3")).id!;
    await receive(PH2, { transfer: x, "line:0": await line(x), "good:0": "1", checked: "on", reason: "Dua tidak ada", file: photo("a.png") });
    const r = await act(MGR, beli.transferDecideAction, { difference: await diff(x, "missing"), lost: "2", reason: "Tidak ketemu" });
    expect(r.ok).toBe("Diajukan. Selisih selesai setelah Owner atau Manajer lain menyetujuinya di Persetujuan.");
    expect(await show(MGR, "rinci", { id: x })).toContain("Menunggu persetujuan");
    const approval = (await one(`select approval_id a from depot_transfer_decisions where transfer_id = $1`, [x])).a;
    const seen = await show(MGR1, "persetujuan", { id: approval });
    for (const w of ["Kehilangan barang transfer", "S1 ke S2", "Serum Mahal", "2 btl dinyatakan hilang", "Rp1.200.000", "Buka transfer"]) expect(seen).toContain(w);
  });
  it("cold goods ask for the temperature", async () => {
    const x = (await send(obat, "2")).id!;
    expect(await show(PH2, "terima", { id: x })).toContain("Suhu saat datang");
    const f = { transfer: x, "line:0": await line(x), "good:0": "2", checked: "on" };
    expect((await act(PH2, beli.transferReceiveAction, f)).error).toContain("Isi suhu saat barang dingin datang");
    expect((await act(PH2, beli.transferReceiveAction, { ...f, temperature: "dingin" })).fields).toHaveProperty("temperature");
    await receive(PH2, { ...f, temperature: "4,5" });
    expect(await show(PH2, "rinci", { id: x })).toContain("4,5 °C");
  });
});

describe("the manager who has to decide", () => {
  const home = async (p: P) => {
    const r = await as(p, (db) => cabangIn(db, "manager", p.branch!));
    const s = r.kind === "ok" ? r.state : null;
    if (!s || !("summary" in s)) throw new Error("no summary");
    return s.summary.chase.find((c) => c.key === "transfer_differences");
  };
  it("sees it on Ringkasan Cabang, one opens itself and more open the list; the receiving branch is not asked", async () => {
    const MGR2 = await person(A, "manager", A.b2);
    expect(await home(MGR)).toMatchObject({ metric: { kind: "count", value: 0 } });
    const ids: string[] = [];
    for (const [i, href] of [[0, () => `/pembelian/transfer/${ids[0]}`], [1, () => "/pembelian/transfer"]] as [number, () => string][]) {
      ids.push((await send(kasa, "2")).id!);
      await receive(PH2, { transfer: ids[i], "line:0": await line(ids[i]), "good:0": "1", checked: "on", reason: "Satu tidak ada", file: photo("a.png") });
      expect(await home(MGR)).toMatchObject({ metric: { kind: "count", value: i + 1 }, href: href() });
    }
    expect(await home(MGR2)).toMatchObject({ metric: { kind: "count", value: 0 } });
    for (const t of ids) expect((await act(MGR, beli.transferDecideAction, { difference: await diff(t, "missing"), found_from: "1", reason: "Tertinggal di gudang" })).ok).toBe("Keputusan dicatat.");
    expect(await home(MGR)).toMatchObject({ metric: { kind: "count", value: 0 } });
  });
  it("takes a waiting loss back; only who asked can, and a second press says so", async () => {
    const x = (await send(mahal, "3")).id!;
    await receive(PH2, { transfer: x, "line:0": await line(x), "good:0": "1", checked: "on", reason: "Dua tidak ada", file: photo("a.png") });
    await act(MGR, beli.transferDecideAction, { difference: await diff(x, "missing"), lost: "2", reason: "Tidak ketemu" });
    const approval = (await one(`select approval_id a from depot_transfer_decisions where transfer_id = $1`, [x])).a;
    expect(await show(MGR, "rinci", { id: x })).toContain("Tarik Pengajuan");
    expect(await show(MGR1, "rinci", { id: x })).not.toContain("Tarik Pengajuan");
    const back = { transfer: x, action: "withdraw", approval };
    expect((await act(MGR1, beli.transferActAction, back)).error).toContain("sudah diputuskan atau sudah ditarik");
    expect((await act(MGR, beli.transferActAction, back)).ok).toBe("Pengajuan ditarik. Selisihnya dapat diputuskan lagi.");
    expect((await act(MGR, beli.transferActAction, back)).error).toContain("sudah diputuskan atau sudah ditarik");
    const after = await show(MGR, "rinci", { id: x });
    for (const w of ["Dibatalkan", "Simpan Keputusan"]) expect(after).toContain(w);
  });
  it("Persetujuan says why a request can no longer be approved, and rejecting it still works", async () => {
    const x = (await send(mahal, "4")).id!;
    await receive(PH2, { transfer: x, "line:0": await line(x), "good:0": "1", checked: "on", reason: "Tiga tidak ada", file: photo("a.png") });
    await act(MGR, beli.transferDecideAction, { difference: await diff(x, "missing"), found_to: "1", lost: "2", reason: "Satu ketemu" });
    const id = (await one(`select approval_id a from depot_transfer_decisions where transfer_id = $1`, [x])).a;
    await act(PH, stok.holdAction, { batch: batches[mahal], state: "temperature_excursion", reason: "Kulkas mati" });
    expect((await act(MGR1, setuju.decideAction, { id, decision: "approve" })).error).toContain("sedang ditahan di cabang pengirim");
    expect((await one(`select state from approvals where id = $1`, [id])).state).toBe("pending");
    await act(MGR1, setuju.decideAction, { id, decision: "reject", reason: "Batchnya ditahan" }).catch((e: Error) => { if (!/^redirect/.test(e.message)) throw e; });
    expect(await show(MGR, "rinci", { id: x })).toContain("Alasan penolakan: Batchnya ditahan");
    expect((await act(PH, stok.holdAction, { batch: batches[mahal], state: "active", reason: "Suhu aman", file: photo("suhu.png") })).ok).toContain("Batch dilepas");
  });
});

describe("Lepas Batch (STOCK-14)", () => {
  it("asks for the file and keeps it with the batch", async () => {
    const batch = batches[mahal];
    expect((await act(PH, stok.holdAction, { batch, state: "temperature_excursion", reason: "Kulkas mati" })).error).toBeUndefined();
    expect((await act(PH, stok.holdAction, { batch, state: "active", reason: "Suhu aman" })).error).toContain("catatan suhu");
    expect((await act(PH, stok.holdAction, { batch, state: "active", reason: "Suhu aman", file: photo("suhu.png") })).ok).toContain("Batch dilepas");
    expect(await show(PH, "item", { id: mahal })).toContain("Unduh suhu.png");
  });
});
