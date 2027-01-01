// Outside review of 24 December (REVIEW-p-money.md): what the money forms read, refuse and tell. The database is not reached here, except by a stand-in
// that answers what each case needs; its own rules are tested beside the commands.
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = { sent: [] as unknown[][], taken: { moved: 0, covered: 0 }, refuse: null as unknown, paths: [] as string[], attach: {} as object };
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.paths.push(p); } }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({}) }));
vi.mock("../../src/modules/org/context/store", () => ({ CONTEXT_COOKIE: "clinic_context", requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "finance" } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async (q: string) => {
  if (/from ledger_accounts where class = 'asset'/.test(q)) return { rows: [{ key: "bank" }] };
  if (/cash_drawer_options/.test(q)) return { rows: [{ r: { ask: false, takes: false, undecided: true, own_shift: null, helpers: [], floats: [] } }] }; // 0677: a payment without cash looks whether its shift would pass over a drawer
  if (/pg_advisory_xact_lock|from idempotency_records/.test(q)) return { rows: [] };
  throw new Error(`unexpected query ${q}`);
} }) }));
const sent = (name: string, answer: () => unknown = () => ({})) => async (...a: unknown[]) => { io.sent.push([name, ...a.slice(1)]); if (io.refuse) throw io.refuse; return answer(); };
vi.mock("../../src/modules/cashier/refunds/refunds", async (orig) => ({ ...(await orig<object>()), takeOffLine: sent("takeOff", () => ({ take_off_id: "x", cancelled: 100_000, refund_id: null, payout_id: null, ...io.taken })) }));
vi.mock("../../src/modules/accounting/start/start", async (orig) => ({ ...(await orig<object>()), saveOpening: sent("opening") }));
vi.mock("../../src/modules/tax/tax", async (orig) => ({ ...(await orig<object>()), recordTurnoverOpening: sent("turnover") }));
vi.mock("../../src/modules/cashier/deposits/deposits", async (orig) => ({ ...(await orig<object>()), attachOpeningDeposit: sent("attach", () => io.attach), receiveDeposit: sent("deposit", () => ({ number: "KW-1", change: 0, receipt_id: "r" })) }));
vi.mock("../../src/modules/packages/packages", async (orig) => ({ ...(await orig<object>()), setPackageContents: sent("contents") }));
vi.mock("../../src/modules/commission/commission", async (orig) => ({ ...(await orig<object>()), correctTax: sent("correctTax") }));

const { CommandError } = await import("../../src/lib/command");
const { GoLiveBlockedError } = await import("../../src/modules/vendor/profile/profile");
const refusal = (code: string, reason: string) => new CommandError(code as never, reason);
const piutang = await import("../../src/app/(app)/piutang/actions");
const pajak = await import("../../src/app/(app)/keuangan/pajak/actions");
const mulai = await import("../../src/app/(app)/keuangan/buku-besar/mulai/actions");
const kasir = await import("../../src/app/(app)/kasir/actions");
const paket = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const perpanjang = await import("../../src/app/(app)/kasir/paket-saldo/extension-actions");
const pickups = await import("../../src/app/(app)/kasir/pickup-actions");
const cari = await import("../../src/app/(app)/kasir/paket-saldo/search-action");
const dp = await import("../../src/app/(app)/kasir/dp/actions");
const komisi = await import("../../src/app/(app)/komisi/actions");
const { withTakenFloat } = await import("../../src/modules/accounting/cash/cash");
const { joinBasis } = await import("../../src/modules/tax/start");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const f = (o: Record<string, string>) => { const x = new FormData(); for (const [k, v] of Object.entries({ key: U(999), ...o })) x.set(k, v); return x; };
beforeEach(() => { io.sent = []; io.paths = []; io.refuse = null; io.taken = { moved: 0, covered: 0 }; });

describe("amounts", () => {
  it("turnover before the app: decimals and other notations are refused, thousand dots are read", async () => {
    const send = (amount: string) => pajak.turnoverAction({}, f({ amount, source: "Laporan sistem lama" }));
    for (const bad of ["12.50", "500000000.00", "1e6", "0x10", "Rp"]) expect((await send(bad)).error, bad).toMatch(/rupiah bulat/);
    expect(io.sent).toEqual([]);
    for (const good of ["500000", "500.000", "Rp 500.000"]) await send(good);
    expect(io.sent.map((x) => (x[2] as { amount: number }).amount)).toEqual([500_000, 500_000, 500_000]);
  });
  it("the go-live gate on Pajak is a known answer", async () => {
    io.refuse = new GoLiveBlockedError();
    expect(await pajak.turnoverAction({}, f({ amount: "1000", source: "Laporan sistem lama" }))).toEqual({ error: expect.stringContaining("persyaratan dari KlinikMu"), n: 1 });
  });
  it("matching an old deposit: the amount is read like every other amount of the Kasir", async () => {
    const send = (match_amount: string) => paket.attachOpeningDepositAction({}, f({ deposit: U(1), appointment: U(2), match_name: "Sari", match_phone: "0812", match_amount }));
    for (const bad of ["500.00", "12.50"]) expect((await send(bad)).error, bad).toMatch(/jumlah DP/);
    expect(io.sent).toEqual([]);
    await send("Rp 500.000");
    expect((io.sent[0][4] as { amount: number }).amount).toBe(500_000);
  });
  it("0659: a refused match is said as a refusal, never as done", async () => {
    const say = async (r: object) => { io.attach = r; try { return await paket.attachOpeningDepositAction({}, f({ deposit: U(1), appointment: U(2), match_name: "Sari", match_phone: "0812", match_amount: "500.000" })); } finally { io.attach = {}; } };
    const [no, shut, yes] = [await say({ refused: "match_manager" }), await say({ refused: "match_limit" }), await say({ refused: undefined })];
    expect([no.ok, no.error, no.n]).toEqual([undefined, expect.stringContaining("Minta manajer cabang yang memasangkan"), 1]);
    expect([shut.ok, shut.error]).toEqual([undefined, expect.stringContaining("hanya manajer cabang atau Owner")]);
    expect([yes.ok, yes.error]).toEqual(["DP dipasangkan ke janji ini.", undefined]);
  });
  it("opening balances: the side of an account comes from the books, not from the form", async () => {
    await mulai.openingAction({}, f({ starts_on: "2026-01-01", credit: "bank", source: "Rekening koran akhir bulan", "saldo:bank:-": "1000", "saldo:loan:-": "400" }));
    expect((io.sent[0][2] as { lines: { account: string; amount: number }[] }).lines.map((l) => [l.account, l.amount])).toEqual([["bank", 1000], ["loan", -400]]);
  });
});

describe("Batalkan Item: money that is left is never decided without asking", () => {
  const off = (o: Record<string, string> = {}) => piutang.takeOffAction({}, f({ line: U(1), qty: "1", cause: "patient", reason: "Pasien batal", ...o }));
  it("the bill changed while the form was open: taken back, and the form is drawn again with the choice", async () => {
    io.taken = { moved: 300_000, covered: 0 };
    const r = await off();
    expect([r.ok, r.n, r.error]).toEqual([undefined, 1, expect.stringContaining("pilih saldo atau uang")]);
    expect(io.paths).toContain("/kasir");
    io.refuse = refusal("ERR_INVALID_INPUT", "patient_agreed"); // a clinic cause: the database refuses first
    expect((await off({ cause: "clinic" })).error).toContain("pilih saldo atau uang");
    io.paths.length = 0;
    io.refuse = refusal("ERR_VERSION_CONFLICT", "line_moved"); // the amounts the form showed are no longer the line's: drawn again too
    expect((await off()).error).toContain("Periksa lagi jumlah");
    expect(io.paths).toContain("/kasir");
    io.paths.length = 0;
    io.refuse = refusal("ERR_VERSION_CONFLICT", "take_off_moved"); // another item of the bill changed
    expect((await off({ destination: "balance" })).error).toContain("Periksa lagi berapa uang");
    expect(io.paths).toContain("/kasir");
  });
  it("sends what the form was drawn from, so the server can compare", async () => {
    await off({ invoice: U(9), units: "1", paid: "492000", cancelled: "0", moved: "20000", total: "600000", owed: "540000", destination: "balance" });
    expect(io.sent[0]).toContainEqual({ invoiceId: U(9), units: 1, paid: 492_000, cancelled: 0, moved: 20_000, total: 600_000, owed: 540_000 });
  });
  it("nothing left, or a chosen destination: as before", async () => {
    io.taken = { moved: 300_000, covered: 300_000 };
    expect((await off()).ok).toContain("Item dibatalkan.");
    io.taken = { moved: 300_000, covered: 0 };
    expect((await off({ destination: "balance" })).ok).toContain("masuk saldo pasien");
  });
});

describe("rows, references and keys", () => {
  it("a row past the last one is refused, never dropped", async () => {
    expect((await kasir.issueAction({}, f({ "item:0": U(1), "qty:0": "1", "item:101": U(2), "qty:101": "1" }))).error).toMatch(/Paling banyak 100/);
    const rows = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [[`svc:${i}`, U(i + 1)], [`cnt:${i}`, "1"]]).flat());
    expect((await paket.contentsAction({}, f({ version: U(1), ...rows }))).error).toMatch(/Paling banyak 20/);
    const dates = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [[`due:${i}`, "2027-01-05"], [`amt:${i}`, "1000"]]).flat());
    expect((await paket.scheduleAction({}, f({ package: U(1), ...dates }))).error).toMatch(/1 sampai 24 baris/);
    expect(io.sent).toEqual([]);
  });
  it("a QRIS reference copied with spaces is accepted for a DP too", async () => {
    await kasir.receiveDepositAction({}, f({ appointment: U(1), method: "qris_manual", amount: "100000", reference: "1234 5678 9012" }));
    expect((io.sent[0][3] as { details: { reference: string } }).details.reference).toBe("123456789012");
  });
  it("Tagih Obat: a wrong selection keeps the key, which may already have made the bill", async () => {
    expect(await pickups.billPickupsAction({ n: 4 }, f({}))).toMatchObject({ n: 4, error: expect.stringContaining("Pilih obat") });
    expect((await pickups.billPickupsAction({ n: 4 }, f({ key: "x", pickup: U(1) }))).n).toBe(5);
  });
  it("a tax figure somebody else corrected: the page shows the new one beside the answer", async () => {
    io.refuse = refusal("ERR_VERSION_CONFLICT", "tax_changed");
    const r = await komisi.correctTaxAction({}, f({ batch: U(1), staff_id: U(2), method: (await import("../../src/modules/commission/commission")).TAX_METHODS[0], reason: "Salah hitung", withheld: "1000", seen: "500" }));
    expect(r.error).toMatch(/baru saja dikoreksi/);
    expect(io.paths).toEqual(["/komisi"]);
  });
});

describe("a refusal names what is wrong", () => {
  it("a long reason, a missing cause, a long search", async () => {
    expect((await dp.forfeitAction({}, f({ deposit: U(1), reason: "a".repeat(501) }))).error).toMatch(/3 sampai 500/);
    expect((await perpanjang.extendAction({}, f({ package: U(1), reason: "Pasien sakit" }))).error).toBe("Pilih sebab perpanjangan.");
    expect((await cari.balanceSearchAction({}, f({ q: "a".repeat(81) }))).error).toMatch(/paling banyak 80/);
  });
  it("a name alone is no legal basis", () => {
    expect([joinBasis("", "dr. Sari"), joinBasis(" .. ", "dr. Sari"), joinBasis("Jasa medis.", ""), joinBasis("Jasa medis.", "dr. Sari")])
      .toEqual(["", "", "Jasa medis.", "Jasa medis. Penanggung jawab: dr. Sari"]);
  });
});

describe("whose drawer a payment took over", () => {
  const left = (branch_id: string, from_cashier: string, own = false) => ({ branch_id, handover_id: `${branch_id}-${from_cashier}`, left: 500_000, handed_at: "2026-12-29T14:15:00Z", from_cashier, own });
  const db = (s: { floats: unknown[]; shift: unknown }) => ({ query: async (q: string) => ({ rows: [{ r: /cash_floats/.test(q) ? s.floats : /cash_shift_mine/.test(q) ? s.shift : /cash_shift_cash/.test(q) ? { undivided: null } : null }] }) });
  it("the owner's own money at one branch is not the money of a colleague at another", async () => {
    const s = { floats: [left("A", "Siti"), left("B", "Saya", true)], shift: null as unknown };
    const { taken } = await withTakenFloat(db(s) as never, async () => { s.floats = [left("A", "Siti")]; s.shift = { id: "s1", opening_float: 300_000, auto_opened: true }; });
    expect(taken).toBeNull();
  });
  it("two drawers wait: the one that was taken is named", async () => {
    const s = { floats: [left("A", "Siti"), left("B", "Budi")], shift: null as unknown };
    const { taken } = await withTakenFloat(db(s) as never, async () => { s.floats = [left("B", "Budi")]; s.shift = { id: "s1", opening_float: 500_000, auto_opened: true }; });
    expect(taken).toEqual({ shift: "s1", amount: 500_000, from: "Siti" });
  });
  it("two drawers wait at one branch: the one that was taken is named (0677)", async () => {
    const s = { floats: [left("A", "Siti"), left("A", "Budi")], shift: null as unknown };
    const { taken } = await withTakenFloat(db(s) as never, async () => { s.floats = [left("A", "Siti")]; s.shift = { id: "s1", opening_float: 500_000, auto_opened: true }; });
    expect(taken).toEqual({ shift: "s1", amount: 500_000, from: "Budi" });
  });
  it("money into the drawer of a colleague opens nothing and takes nothing over", async () => {
    const s = { floats: [left("A", "Siti")], shift: null as unknown };
    expect(await withTakenFloat(db(s) as never, async () => "r")).toEqual({ r: "r", taken: null, opened: null });
  });
});
