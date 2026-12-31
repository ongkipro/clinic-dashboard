// The pages and server actions of P13 (0273) against PostgreSQL: Kas Kecil, Saldo Bank, the payouts on Mutasi Pembayaran and the branch choice of Buka Kasir.
// Who sees what, what a refusal keeps, a double click, and no form that chooses a branch by itself. The request layer is replaced. Synthetic data (MIG-2).
import type pg from "pg";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }) })); // the remembered drawer (0677)
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/keuangan", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";

const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const kas = await import("../../src/app/(app)/keuangan/kas-kecil/actions");
const bank = await import("../../src/app/(app)/keuangan/rekon/bank/actions");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");
const { SheetImportView } = await import("../../src/app/(app)/_impor/sheet-view");
const { handOver } = await import("../../src/modules/accounting/cash/cash");
const { openShift, submitShiftCount } = await import("../../src/modules/cashier/shifts/shifts");
const { loadKas } = await import("../../src/app/(app)/keuangan/kas-kecil/data");
const slip = await import("../../src/app/(app)/keuangan/kas-kecil/slip/[id]/route");

let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "admin_pusat", "auditor"];
async function tenant(): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, 'PT Kas Sintetis', 'emkm')`, [tenantId]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $3, 'Asia/Jakarta') returning id`, [tenantId, c, `Cabang ${c}`])).rows[0].id as string;
  return { tenantId, b1: await br("KP1"), b2: await br("KP2") };
}
async function person(t: T, role: Role, branch = t.b1): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email) values ('X', $1) returning id`, [`kaspage${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Kas ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: branch });
  return { acc, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : branch };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
async function act<S>(p: P, action: (s: S, f: FormData) => Promise<S>, fields: Record<string, string | File>): Promise<S> {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: crypto.randomUUID(), ...fields })) f.set(k, v as string);
  return action({} as S, f);
}
const as = async <R>(p: P, fn: (db: pg.ClientBase) => Promise<R>) => withTenantContext(app, await contextOf(p), (db) => fn(db));
type Query = Record<string, string>;
const PAGES = {
  "keuangan/kas-kecil": () => import("../../src/app/(app)/keuangan/kas-kecil/page"),
  "keuangan/rekon/bank": () => import("../../src/app/(app)/keuangan/rekon/bank/page"),
  "keuangan/mutasi": () => import("../../src/app/(app)/keuangan/mutasi/page"),
  "kasir/tutup": () => import("../../src/app/(app)/kasir/tutup/page"),
};
async function page(p: P, path: keyof typeof PAGES, search: Query = {}): Promise<string> {
  io.ctx = await contextOf(p);
  const { default: Page } = (await PAGES[path]()) as { default: (x: unknown) => React.ReactElement };
  const stream = await renderToReadableStream(Page({ params: Promise.resolve({}), searchParams: Promise.resolve(search) }), { onError: (e: unknown) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const today = () => wibDay(0);
const lastMonth = () => { const [y, m] = today().split("-").map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7); };
const png = () => new File([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.alloc(64, 1)])], "slip.png", { type: "image/png" });
let A: T; let B: T; let fin: P; let own: P; let mgr: P; let aud: P; let fo: P; let finB: P;
beforeAll(async () => {
  h = await createHarness();
  app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 6 }); io.pool = app;
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  [A, B] = [await tenant(), await tenant()];
  [fin, own, mgr, aud, fo, finB] = [await person(A, "finance"), await person(A, "owner"), await person(A, "manager"), await person(A, "auditor"), await person(A, "fo_cashier"), await person(B, "finance")];
}, 300_000);
afterAll(async () => {
  await app?.end(); await owner?.end();
  await h?.close();
});

describe("Kas Kecil", () => {
  it("starts empty, says how to begin, and chooses no branch by itself", async () => {
    const html = await page(fin, "keuangan/kas-kecil");
    expect(text(html)).toContain("0 dari 2 cabang sudah mulai");
    expect(text(html)).toContain("Belum ada pemindahan uang di periode ini.");
    const r = await act(fin, kas.countAction, { branch: "", counted: "500.000", start: "1" });
    expect(r).toMatchObject({ error: "Pilih cabang.", fields: { branch: "Pilih cabang." }, values: { counted: "500.000" } });
  });
  it("first balance, fill, deposit without a slip refused and typed values kept, a double click writes once", async () => {
    expect((await act(fin, kas.countAction, { branch: A.b1, counted: "500.000", start: "1" })).ok).toBe("Saldo awal kas kecil disimpan.");
    const key = crypto.randomUUID();
    for (let i = 0; i < 2; i++) expect((await act(fin, kas.moveAction, { key, branch: A.b1, kind: "fill", amount: "Rp200.000", date: today() })).ok).toBe("Kas kecil diisi.");
    const no = await act(fin, kas.moveAction, { branch: A.b1, kind: "return", amount: "50.000", date: today(), reference: "SLIP-1" });
    expect(no).toMatchObject({ fields: { receipt: expect.stringContaining("Lampirkan slip bank") }, values: { amount: "50.000", reference: "SLIP-1" } });
    expect((await act(fin, kas.moveAction, { branch: A.b1, kind: "return", amount: "50.000", date: today(), reference: "SLIP-1", receipt: png() })).ok).toBe("Pengembalian ke bank dicatat.");
    const seen = text(await page(fin, "keuangan/kas-kecil", { cabang: A.b1 }));
    expect(seen).toContain("Rp650.000");
    expect(seen).toContain("SLIP-1");
  });
  it("the owner and the manager of the branch work here, the auditor only reads, the front office and another clinic see nothing", async () => {
    expect(text(await page(own, "keuangan/kas-kecil"))).toContain("Isi Kas Kecil");
    const m = await page(mgr, "keuangan/kas-kecil");
    expect(text(m)).toContain("Rp650.000");
    expect(m).not.toContain("Cabang KP2");
    const a = await page(aud, "keuangan/kas-kecil");
    expect(text(a)).toContain("SLIP-1");
    expect(a).not.toMatch(/Isi Kas Kecil<|Batalkan</);
    expect(text(await page(fo, "keuangan/kas-kecil"))).toContain("Anda tidak memiliki akses ke kas kecil.");
    expect(text(await page(finB, "keuangan/kas-kecil"))).not.toContain("SLIP-1");
    io.ctx = await contextOf(finB);
    expect((await loadKas({ cabang: A.b1 })).kind).toBe("not-found");
    for (const p of [aud, fo]) expect((await act(p, kas.moveAction, { branch: A.b1, kind: "fill", amount: "1.000", date: today() })).error, p.role).toBeTruthy();
    expect((await act(mgr, kas.moveAction, { branch: A.b2, kind: "fill", amount: "1.000", date: today() })).error).toBeTruthy();
    expect((await act(finB, kas.moveAction, { branch: A.b1, kind: "fill", amount: "1.000", date: today() })).error).toBe("Pilih cabang.");
    expect((await h.admin.query(`select count(*)::int c from cash_moves where tenant_id = $1`, [A.tenantId])).rows[0].c).toBe(2);
  });
  it("the slip opens for its readers only", async () => {
    const id = (await h.admin.query(`select id from cash_moves where tenant_id = $1 and reference = 'SLIP-1'`, [A.tenantId])).rows[0].id as string;
    const open = async (p: P) => { io.ctx = await contextOf(p); return slip.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id }) } as never); };
    const r = await open(aud);
    expect([r.status, r.headers.get("content-type"), r.headers.get("cache-control")]).toEqual([200, "image/png", "private, no-store"]);
    expect((await open(fo)).status).toBe(404);
    expect((await open(finB)).status).toBe(404);
  });
});

describe("Saldo Bank", () => {
  it("finance adds an account and the balance; the owner and the auditor read; the page never says 0 for a missing balance", async () => {
    expect(text(await page(fin, "keuangan/rekon/bank"))).toContain("Belum ada rekening. Tambahkan rekening bank klinik dulu.");
    expect((await act(fin, bank.accountAction, { name: "BCA Uji", last4: "12" })).values).toMatchObject({ name: "BCA Uji", last4: "12" });
    expect((await act(fin, bank.accountAction, { name: "BCA Uji", last4: "1234" })).ok).toBe("Rekening ditambahkan.");
    const id = (await h.admin.query(`select id from bank_accounts where tenant_id = $1`, [A.tenantId])).rows[0].id as string;
    expect(text(await page(fin, "keuangan/rekon/bank"))).toContain("1 rekening belum diisi");
    const key = crypto.randomUUID();
    for (let i = 0; i < 2; i++) expect((await act(fin, bank.balanceAction, { key, account: id, month: lastMonth(), balance: "12.500.000" })).ok).toBe("Saldo bank disimpan.");
    expect(await act(fin, bank.balanceAction, { account: id, month: lastMonth(), balance: "12.000.000" })).toMatchObject({ fields: { note: expect.stringContaining("Tulis alasan") }, values: { balance: "12.000.000" } });
    const finBank = await page(fin, "keuangan/rekon/bank");
    expect(finBank).toContain('href="/keuangan/mutasi"');
    for (const p of [own, aud]) {
      const seen = await page(p, "keuangan/rekon/bank");
      expect(text(seen), p.role).toContain("Rp12.500.000");
      expect(seen, p.role).not.toContain('href="/keuangan/mutasi"');
      expect(seen, p.role).toContain('href="/keuangan/kas-kecil"');
      expect(seen, p.role).not.toMatch(/Tambah Rekening<|Ubah Saldo</);
      expect((await act(p, bank.balanceAction, { account: id, month: lastMonth(), balance: "1", note: "coba" })).error, p.role).toBe("Hanya Keuangan yang dapat mengisi saldo bank.");
    }
    for (const p of [mgr, fo]) expect(text(await page(p, "keuangan/rekon/bank")), p.role).toContain("Anda tidak memiliki akses ke saldo bank.");
    expect(await page(finB, "keuangan/rekon/bank")).not.toContain("BCA Uji");
    expect((await act(finB, bank.closeAction, { account: id })).error).toBe("Rekening tidak ditemukan. Muat ulang halaman.");
    expect((await act(fin, bank.closeAction, { account: id })).ok).toContain("Rekening ditutup.");
  });
});

it("Mutasi Pembayaran lists the payouts and offers the form there; without money open it says so", async () => {
  const seen = text(await page(fin, "keuangan/mutasi"));
  expect(seen).toContain("Belum ada pencairan yang dicatat pada periode ini.");
  expect(seen).toContain("Catat Setoran QRIS/EDC");
});
it("Buka Kasir of a person with two branches starts without a branch", async () => {
  const html = await page(own, "kasir/tutup");
  expect(html).toMatch(/<input[^>]*name="branch"[^>]*value=""/); // the select posts through its hidden input
  expect(html).not.toMatch(new RegExp(`name="branch"[^>]*value="(${A.b1}|${A.b2})"`));
});
it("Shift Kasir shows the shifts of one day or one cashier when asked, else all of the branch", async () => {
  const at = await person(A, "fo_cashier", A.b2), one = `Staf Kas ${n}`;
  const other = await person(A, "fo_cashier", A.b2), two = `Staf Kas ${n}`;
  for (const p of [at, other]) await as(p, (db) => openShift(db, crypto.randomUUID(), { openingFloat: 10_000 }));
  const boss = await person(A, "manager", A.b2);
  const id = (await h.admin.query(`select id from staff where tenant_id = $1 and display_name = $2`, [A.tenantId, one])).rows[0].id as string;
  // rows only: the names also stand in the filter's own choices
  const rows = async (q: Query) => { const t = [...(await page(boss, "kasir/tutup", q)).matchAll(/<tr[\s\S]*?<\/tr>/g)].map((m) => m[0]).join(" "); return [t.includes(one), t.includes(two)]; };
  expect(await rows({})).toEqual([true, true]);
  expect(await rows({ kasir: id })).toEqual([true, false]);
  expect(await rows({ tanggal: today() })).toEqual([true, true]);
  expect(await rows({ tanggal: wibDay(-3) })).toEqual([false, false]);
});
// 0282: the repairs as the staff meet them, front office and manager of the second branch.
describe("the drawer on the pages", () => {
  it("change for a drawer asks whose, keeps what was typed, names the person in the list, and more than the box holds is refused at the amount", async () => {
    const cashier = await person(A, "fo_cashier", A.b2);
    const cashierName = `Staf Kas ${n}`;
    const boss = await person(A, "manager", A.b2);
    const staff = (await h.admin.query(`select id, display_name n from staff where tenant_id = $1 and display_name = $2`, [A.tenantId, cashierName])).rows[0] as { id: string; n: string };
    expect((await act(boss, kas.countAction, { counted: "100.000", start: "1" })).ok).toBe("Saldo awal kas kecil disimpan.");
    const move = (o: Record<string, string>) => act(boss, kas.moveAction, { kind: "drawer", amount: "40.000", date: today(), ...o });
    expect(await move({})).toMatchObject({ fields: { drawer_of: "Pilih laci siapa yang diisi." }, values: { amount: "40.000" } });
    expect(await move({ drawer_of: staff.id, amount: "100.001" })).toMatchObject({ fields: { amount: expect.stringContaining("melebihi saldo kas kecil") }, values: { amount: "100.001", drawer_of: staff.id } });
    expect((await move({ drawer_of: staff.id })).error).toBeUndefined();
    expect(text(await page(boss, "keuangan/kas-kecil"))).toContain(`laci ${staff.n}`);
    expect(text(await page(cashier, "kasir/tutup"))).toContain("Rp40.000 ditambah dari kas kecil");
  });
  it("Shift Kasir reminds of counted money nobody divided, for the cashier and the manager of that branch only", async () => {
    const cashier = await person(A, "fo_cashier");
    const { shiftId } = await as(cashier, (db) => openShift(db, crypto.randomUUID(), { openingFloat: 75_000 }));
    await as(cashier, (db) => submitShiftCount(db, crypto.randomUUID(), shiftId, { countedCash: 75_000, first: true }));
    for (const p of [cashier, mgr]) {
      const html = await page(p, "kasir/tutup");
      expect(text(html), p.role).toContain("Uang yang belum dibagi");
      expect(html, p.role).toContain(`/kasir/tutup/${shiftId}`);
    }
    for (const p of [fo, aud, finB]) expect(text(await page(p, "kasir/tutup")), p.role).not.toContain("Uang yang belum dibagi");
    // the time is that of the branch of the shift, also for the owner who works in no branch
    const zone = (tz: string) => h.admin.query(`update branches set timezone = $2 where id = $1`, [A.b1, tz]);
    await zone("Asia/Makassar");
    try {
      for (const p of [own, cashier]) expect(text(await page(p, "kasir/tutup")).split("Uang yang belum dibagi")[1], p.role).toMatch(/^[^·]*· [^·]*· Ditutup \d+ \w+ \d+, [\d.]+ WITA/);
    } finally { await zone("Asia/Jakarta"); }
  });
  it("Buka Kasir after a colleague asks which drawer it is and does not choose; a stale page keeps the amount typed", async () => {
    const [first, next] = [await person(B, "fo_cashier"), await person(B, "fo_cashier")];
    const { shiftId } = await as(first, (db) => openShift(db, crypto.randomUUID(), { openingFloat: 75_000 }));
    await as(first, (db) => submitShiftCount(db, crypto.randomUUID(), shiftId, { countedCash: 75_000, first: true }));
    await as(first, (db) => handOver(db, crypto.randomUUID(), shiftId, { toBank: 0, toPetty: 0, receivedBy: null, note: null }));
    const seen = await page(next, "kasir/tutup");
    expect(text(seen)).toContain("Laci yang dipakai");
    expect(seen).toMatch(/<input[^>]*name="drawer"[^>]*value=""/);
    expect(await act(next, tutup.openAction, { opening_float: "75.000", drawer: "" })).toMatchObject({ error: "Pilih laci yang Anda pakai.", values: { opening_float: "75.000" } });
    expect(await act(next, tutup.openAction, { opening_float: "75.000", drawer: "own", ctx_b: B.b2 })).toMatchObject({ error: expect.any(String), values: { opening_float: "75.000", drawer: "own" } });
    expect(text(await page(first, "kasir/tutup"))).not.toContain("Laci yang dipakai"); // the own drawer: nothing to ask
  });
});
it("an import that receives stock starts without a branch when there are several", () => {
  const view = (branches: { id: string; name: string }[]) => renderToStaticMarkup(createElement(SheetImportView, { kind: "stock", ctx: { t: "t", r: "purchasing", b: "" }, template: "", templateName: "t.csv", columns: [],
    dryRun: async (s: unknown) => s, apply: async (s: unknown) => s, branches, syntheticOnly: true } as never));
  const [two, one] = [view([{ id: A.b1, name: "Satu" }, { id: A.b2, name: "Dua" }]), view([{ id: A.b1, name: "Satu" }])];
  expect(two).toContain('name="branch" value=""'); // what the picker posts
  expect(one).toContain(`name="branch" value="${A.b1}"`); // only one: nothing to choose
});
