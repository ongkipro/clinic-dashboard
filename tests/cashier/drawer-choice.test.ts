// KAS-01 and KAS-02 (0677): cash is booked on the drawer it lies in. The next cashier names the float she goes on with; who helps at a colleague's drawer says so
// once; the database checks the drawer again; the hand-over history stays append-only. With one cashier and one drawer nothing is asked. Synthetic data (MIG-2).
import type pg from "pg";
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown, jar: new Map<string, string>(), sent: [] as Record<string, unknown>[], fresh: [] as string[], pools: Infinity }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: (x: string) => { io.fresh.push(x); } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({
  get: (k: string) => (io.jar.has(k) ? { name: k, value: io.jar.get(k) } : undefined),
  set: (k: string, v: string, o: Record<string, unknown>) => { io.jar.set(k, v); io.sent.push(o); }, delete: (k: string) => { io.jar.delete(k); } }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error(`redirect ${to}`), { digest: "NEXT_REDIRECT" }); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/kasir", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => { if (io.pools-- <= 0) throw new Error("no connection"); return io.pool; }, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";

const { countPettyCash, drawerOf, drawerOptions, floats, floatWaiting, handOver, recordMove, reverseMove, shiftCash, undivided } = await import("../../src/modules/accounting/cash/cash");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { cancelPayment } = await import("../../src/modules/cashier/corrections/corrections");
const { receiveDeposit, refundDepositForClinic } = await import("../../src/modules/cashier/deposits/deposits");
const { payRefund } = await import("../../src/modules/cashier/receivables/receivables");
const { requestPayout } = await import("../../src/modules/cashier/refunds/refunds");
const { topUpBalance } = await import("../../src/modules/packages/packages");
const { issueKasirInvoice, openKasirInvoice, receivePayment } = await import("../../src/modules/cashier/kasir/kasir");
const { addMachine, chooseMachines } = await import("../../src/modules/cashier/machines/machines");
const { getShift, openShift, submitShiftCount } = await import("../../src/modules/cashier/shifts/shifts");
const { publish } = await import("../../src/modules/catalog/catalog");
const { resolveContext } = await import("../../src/modules/org/identity");
const { changeSetting } = await import("../../src/modules/settings/settings");
const kasir = await import("../../src/app/(app)/kasir/actions");
const { after } = await import("../../src/app/(app)/kasir/drawer-question");
const paket = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");
const { loadShifts } = await import("../../src/app/(app)/kasir/tutup/data");
const { default: PatientPage } = await import("../../src/app/(app)/kasir/paket-saldo/[patientId]/page");
const { default: ShiftsPage } = await import("../../src/app/(app)/kasir/tutup/page");
const { default: BillPage } = await import("../../src/app/(app)/kasir/[invoiceId]/page");
const { default: ShiftPage } = await import("../../src/app/(app)/kasir/tutup/[shiftId]/page");
const { dayAt, key, packageWorld, why } = await import("../packages/package-world");
type P = import("../packages/package-world").P;
type State = import("../../src/app/(app)/kasir/actions").KasirFormState & { go?: string };

let w: Awaited<ReturnType<typeof packageWorld>>;
let item: string; let dp: string;
let n = 0;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  item = (await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "LC-1" }, { name: "Facial Laci", tax_category: "non_object", tax_basis: "Uji", normal_price: 850_000 } as never, "Layanan"))).itemId;
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "LC-DP" }, {
    name: "Konsultasi DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    booking_dp_enabled: true, booking_dp_amount: 200_000 } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  dp = v.versionId;
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
}, 300_000);
afterAll(() => w?.close());
beforeEach(() => { io.jar.clear(); io.sent.length = 0; io.pools = Infinity; });

/** A branch of its own with its people, so no float of another test waits there. */
async function desk(...names: string[]) {
  const b = (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [w.A.tenantId, `LC${++n}`]))[0].id as string;
  const people: P[] = [];
  for (const name of names) {
    const p = await w.person(w.A, name === "Budi" ? "manager" : "fo_cashier", b);
    await sql(`update staff set display_name = $2 where id = $1`, [p.staffId, name]);
    people.push(p);
  }
  return { b, people };
}
const open = (p: P, float = 0, o: { from?: string | null } = {}) => w.as(p, (db) => openShift(db, key(), { openingFloat: float, ...o })).then((r) => r.shiftId);
const count = (p: P, shift: string, cash: number) => w.as(p, (db) => submitShiftCount(db, key(), shift, { countedCash: cash, first: true }));
const divide = (p: P, shift: string) => w.as(p, (db) => handOver(db, key(), shift, { toBank: 0, toPetty: 0, receivedBy: null, note: null })).then((r) => r.handoverId);
/** Last night: opened with this float, counted, all of it left in the drawer. */
async function leaves(p: P, cash = 500_000, from?: string | null) { const s = await open(p, cash, from === undefined ? {} : { from }); await count(p, s, cash); return divide(p, s); }
async function newBill(by: P) {
  const pid = await w.patient(w.A, by.branch!);
  const { invoiceId } = await w.as(by, (db) => openKasirInvoice(db, key(), { patientId: pid }));
  return invoiceId;
}
async function issued(by: P) {
  const id = await newBill(by);
  await w.as(by, (db) => issueKasirInvoice(db, key(), id, [{ itemId: item, quantity: 1 }]));
  return id;
}
const cash = (amount: number) => ({ method: "cash", amount, cashTendered: amount });
const edc = (amount: number) => ({ method: "edc", amount, details: { card_type: "Debit", bank: "BCA" } });
/** A payment with a chosen drawer, as the pages send it; the database alone decides. */
const pay = async (by: P, choice: string | null, tenders: object[] = [cash(850_000)], invoice?: string) => {
  const id = invoice ?? await issued(by);
  return w.as(by, async (db) => {
    if (choice !== null) await db.query(`select set_config('app.cash_drawer', $1, true)`, [choice]);
    return receivePayment(db, key(), id, tenders as never);
  });
};
const rows = (receipt: string) => sql(`select shift_id, received_by, method from payments where receipt_id = $1 order by seq`, [receipt]);
const shiftsOf = (p: P) => sql(`select id, state, auto_opened, opening_float::int f, float_from from cash_shifts where cashier_id = $1 order by opened_at, id`, [p.staffId]);
const expected = async (shift: string) => Number((await sql(`select expected from cash_shift_expected($1, $2) where method = 'cash'`, [w.A.tenantId, shift]))[0].expected);
const book = async () => (await sql(`select (select count(*) from payments)::int p, (select count(*) from cash_shifts)::int s, (select count(*) from cash_float_links)::int l, (select count(*) from idempotency_records where command in ('payment_receive','balance_top_up','deposit_receive'))::int k`))[0];

async function act(p: P, action: unknown, fields: Record<string, string>, prev: State = {}): Promise<State> {
  io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return (action as (s: State, f: FormData) => Promise<State>)(prev, f).catch((e: Error) => { if (/^redirect /.test(e.message)) return { go: e.message.slice(9) }; throw e; });
}
const takeBill = (p: P, invoice: string, o: Record<string, string> = {}, prev?: State) => act(p, kasir.receiveAction, { invoice, "m:0": "cash", "a:0": "850.000", ...o }, prev);
const topUp = (p: P, patient: string, o: Record<string, string> = {}) => act(p, paket.topUpAction, { patient, method: "cash", amount: "100.000", branch: p.branch!, ...o });
async function booking(b: string) {
  const at = new Date(Math.ceil((Date.now() + 72 * 3_600_000) / 900_000) * 900_000);
  await sql(`alter table appointments disable trigger appointments_guard`);
  try {
    return (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [w.A.tenantId, b, await w.patient(w.A, b), dp, w.DOC.staffId, at, new Date(at.getTime() + 1_800_000)]))[0].id as string;
  } finally { await sql(`alter table appointments enable always trigger appointments_guard`); }
}
const takeDp = (p: P, appointment: string, o: Record<string, string> = {}) => act(p, kasir.receiveDepositAction, { appointment, method: "cash", amount: "200000", ...o });
async function markup(p: P, el: () => React.ReactElement) {
  io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  const s = await renderToReadableStream(el(), { onError: (e: unknown) => { throw e; } });
  await s.allReady;
  return (await new Response(s).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}
const shown = async (p: P, el: () => React.ReactElement) => (await markup(p, el)).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** What the page of this bill shows by itself: the drawer it posts, and the sentence about it. */
async function billForm(p: P, invoice: string) {
  const h = await markup(p, () => createElement(BillPage as never, { params: Promise.resolve({ invoiceId: invoice }), searchParams: Promise.resolve({}) }));
  return { posts: /name="drawer" value="([^"]*)"/.exec(h)?.[1] ?? null, says: /Uang tunai masuk ke laci ([^.<]+)\./.exec(h)?.[1] ?? null };
}
/** Opens the page of the bill and presses its button: what the form shows is what it posts. */
const press = async (p: P, invoice: string, o: Record<string, string> = {}) => { const f = await billForm(p, invoice); return takeBill(p, invoice, { ...(f.posts === null ? {} : { drawer: f.posts }), ...o }); };
const shiftsPage = (p: P) => shown(p, () => createElement(ShiftsPage as never, { searchParams: Promise.resolve({}) }));
/** What the closed picker of Buka Kasir offers, the clock time as T. */
const choices = async (p: P) => { await shiftsPage(p); const d = await loadShifts({}); return d.kind === "ok" ? d.drawers.map((x) => x.label.replace(/\d\d\.\d\d/, "T")) : d.kind; };
const shiftPage = (p: P, id: string) => shown(p, () => createElement(ShiftPage as never, { params: Promise.resolve({ shiftId: id }), searchParams: Promise.resolve({}) }));

describe("the drawer a payment goes into", () => {
  it("Sari takes cash at Dewi's drawer: her name on the payment, the money in Dewi's shift, no shift of Sari", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi, 100_000);
    const r = await pay(sari, `shift:${s}`);
    expect(await rows(r.receipt_id)).toEqual([{ shift_id: s, received_by: sari.staffId, method: "cash" }]);
    expect(await shiftsOf(sari)).toEqual([]);
    expect(await expected(s)).toBe(950_000);
  });
  it("cash and card in one receipt with a machine: one shift, the machine is written by the helper, not after the shift is counted", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi);
    await w.as(w.FIN, (db) => addMachine(db, key(), { kind: "edc", branchId: b, name: "EDC BCA", bank: "BCA", usualDays: 1, feePercent: 0.7 }));
    const machine = (await sql(`select id from payment_machines where branch_id = $1`, [b]))[0].id as string;
    const id = await issued(sari);
    const r = await w.as(sari, async (db) => {
      await db.query(`select set_config('app.cash_drawer', $1, true)`, [`shift:${s}`]);
      const x = await receivePayment(db, key(), id, [cash(350_000), edc(500_000)] as never);
      await chooseMachines(db, x.receipt_id, [{ seq: 1, machine: "" }, { seq: 2, machine }]);
      return x;
    });
    expect((await rows(r.receipt_id)).map((x) => x.shift_id)).toEqual([s, s]);
    expect(await sql(`select u.machine_id from payment_machine_uses u join payments y on y.id = u.payment_id where y.receipt_id = $1`, [r.receipt_id])).toEqual([{ machine_id: machine }]);
    await count(dewi, s, 350_000);
    expect(await why(w.as(sari, (db) => chooseMachines(db, r.receipt_id, [{ seq: 2, machine }])))).toContain("not your open shift");
  });
  it("a cancelled payment leaves the drawer it went into", async () => {
    const { people: [dewi, sari, budi] } = await desk("Dewi", "Sari", "Budi");
    const s = await open(dewi, 100_000);
    const own = await open(sari, 50_000);
    const r = await pay(sari, `shift:${s}`);
    const { cancellationId } = await w.as(sari, (db) => cancelPayment(db, key(), r.receipt_id, "Masuk ke tagihan yang salah"));
    const a = (await sql(`select approval_id from payment_cancellations where id = $1`, [cancellationId]))[0].approval_id as string;
    await w.as(budi, (db) => decideApproval(db, a, true));
    expect(await sql(`select y.shift_id from payments y join payments o on o.id = y.reverses_payment_id where o.receipt_id = $1`, [r.receipt_id])).toEqual([{ shift_id: s }]);
    expect([await expected(s), await expected(own)]).toEqual([100_000, 50_000]);
  });
  it("without a choice nothing changes: the own shift opens with the one float that waits", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    const f = await leaves(dewi);
    await pay(sari, null);
    expect(await shiftsOf(sari)).toMatchObject([{ auto_opened: true, f: 500_000, float_from: f }]);
  });
  it("'own' opens a shift without a float although one waits, and an empty wish is no choice", async () => {
    const { people: [dewi, sari, tia] } = await desk("Dewi", "Sari", "Tia");
    const f = await leaves(dewi);
    await pay(sari, "own");
    expect(await shiftsOf(sari)).toMatchObject([{ f: 0, float_from: null }]);
    await pay(tia, "");
    expect(await shiftsOf(tia)).toMatchObject([{ f: 500_000, float_from: f }]);
  });
  it("a drawer of another branch, of another clinic, handed in, counted, forged or malformed: refused, and no payment, shift or key is left", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    const other = await desk("Rina");
    const far = await open(other.people[0]);
    const farFloat = await leaves(await w.person(w.A, "fo_cashier", other.b));
    const BFO = await w.person(w.B, "fo_cashier", w.B.b1);
    const foreign = await open(BFO);
    const foreignFloat = await leaves(await w.person(w.B, "fo_cashier", w.B.b1));
    const closed = await open(dewi); await count(dewi, closed, 0);
    const off = await open(dewi, 100_000);
    await w.as(dewi, (db) => submitShiftCount(db, key(), off, { countedCash: 90_000, reason: "Kurang saat dihitung" }));
    expect((await sql(`select state from cash_shifts where id = $1`, [off]))[0].state).toBe("pending_approval");
    const id = await issued(sari);
    const before = await book();
    for (const [choice, no] of [
      [`shift:${far}`, "ERR_NOT_FOUND:drawer not found"], [`shift:${foreign}`, "ERR_NOT_FOUND:drawer not found"], [`shift:${key()}`, "ERR_NOT_FOUND:drawer not found"],
      [`shift:${closed}`, "ERR_VERSION_CONFLICT:drawer_closed"], [`shift:${off}`, "ERR_VERSION_CONFLICT:drawer_closed"],
      [`float:${farFloat}`, "ERR_NOT_FOUND:drawer not found"], [`float:${foreignFloat}`, "ERR_NOT_FOUND:drawer not found"], [`float:${key()}`, "ERR_NOT_FOUND:drawer not found"],
      ["laci", "ERR_INVALID_INPUT:drawer"], ["shift:1", "ERR_INVALID_INPUT:drawer"],
    ]) expect(await why(pay(sari, choice, undefined, id)), choice).toBe(no);
    expect(await book()).toEqual(before);
  });
});

describe("which float the next cashier goes on with (KAS-01)", () => {
  it("three wait: each is listed by who left it and when; one is taken, two still wait, and a second person on it is told", async () => {
    const { people: [nia, dewi, rina, sari, tia] } = await desk("Nia", "Dewi", "Rina", "Sari", "Tia");
    const [a, b, c] = [await leaves(nia), await leaves(dewi), await leaves(rina)];
    const list = await w.as(sari, (db) => floats(db, null));
    expect(list.map((x) => [x.handover_id, x.from_cashier, x.left, x.own])).toEqual([[c, "Rina", 500_000, false], [b, "Dewi", 500_000, false], [a, "Nia", 500_000, false]]);
    expect(list.every((x) => Math.abs(Date.now() - Date.parse(x.handed_at)) < 120_000)).toBe(true);
    expect(await shiftsPage(sari)).toContain("Laci yang dipakai");
    expect(await choices(sari)).toEqual(["Ditinggalkan Rina, T, Rp500.000", "Ditinggalkan Dewi, T, Rp500.000", "Ditinggalkan Nia, T, Rp500.000"]);
    expect(await act(sari, tutup.openAction, { opening_float: "500.000", drawer: a })).toMatchObject({ go: expect.stringContaining("/kasir/tutup/") });
    expect(await shiftsOf(sari)).toMatchObject([{ auto_opened: false, f: 500_000, float_from: a }]);
    expect((await w.as(tia, (db) => floats(db, null))).map((x) => x.handover_id)).toEqual([c, b]);
    const late = await act(tia, tutup.openAction, { opening_float: "480.000", drawer: a });
    expect(late).toMatchObject({ error: "Uang itu sudah dilanjutkan di shift lain. Pilih laci lain.", values: { opening_float: "480.000" } });
    expect(await shiftsOf(tia)).toEqual([]);
    io.fresh.length = 0;
    await act(tia, tutup.openAction, { opening_float: "480.000", drawer: a });
    expect(io.fresh).toContain("/kasir/tutup"); // the form gets the floats as they stand now, so the taken one is no choice any more
  });
  it("Dewi goes on with Nia's drawer: her own float is still offered, and her shift begins with Nia's money", async () => {
    const { people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const [a, b] = [await leaves(nia), await leaves(dewi)];
    expect((await w.as(dewi, (db) => floats(db, null))).map((x) => [x.handover_id, x.own])).toEqual([[b, true], [a, false]]);
    expect(await choices(dewi)).toEqual(["Laci saya, T, Rp500.000", "Ditinggalkan Nia, T, Rp500.000"]);
    const s = await open(dewi, 500_000, { from: a });
    expect((await w.as(dewi, (db) => shiftCash(db, s))).float).toMatchObject({ left: 500_000, from_cashier: "Nia" });
    expect((await w.as(sari, (db) => floats(db, null))).map((x) => x.handover_id)).toEqual([b]);
  });
  it("expressly none, both words at once, a float of another branch or clinic", async () => {
    const { people: [nia, sari] } = await desk("Nia", "Sari");
    const a = await leaves(nia);
    const far = await leaves((await desk("Rina")).people[0]);
    const body = (p: P, o: object) => why(w.as(p, (db) => db.query(`select cash_shift_open($1, null, $2)`, [key(), JSON.stringify({ opening_float: 0, ...o })])));
    expect(await body(sari, { from: a, take_over: true })).toContain("ERR_INVALID_INPUT: drawer");
    expect(await body(sari, { from: "x" })).toContain("ERR_INVALID_INPUT: drawer");
    expect(await body(sari, { from: far })).toContain("ERR_NOT_FOUND: drawer not found");
    expect(await body(sari, { from: key() })).toContain("ERR_NOT_FOUND: drawer not found");
    expect(await shiftsOf(sari)).toEqual([]);
    await open(sari, 0, { from: null });
    expect(await shiftsOf(sari)).toMatchObject([{ float_from: null }]);
  });
  it("one's own money that nobody divided yet hides the floats of colleagues, as before", async () => {
    const { people: [nia, sari] } = await desk("Nia", "Sari");
    await leaves(nia);
    const s = await open(sari, 70_000); await count(sari, s, 70_000);
    expect(await w.as(sari, (db) => floats(db, null))).toMatchObject([{ handover_id: null, own: true, left: 70_000 }]);
    const own = await divide(sari, s);
    expect((await w.as(sari, (db) => floats(db, null))).map((x) => x.handover_id)[0]).toBe(own);
  });
  it("two people take the same float at the same moment: one gets it, the other is told", async () => {
    const { people: [nia, sari, tia] } = await desk("Nia", "Sari", "Tia");
    const a = await leaves(nia);
    const got = await Promise.all([why(open(sari, 500_000, { from: a })), why(pay(tia, `float:${a}`))]);
    expect(got.sort()).toEqual(["ERR_VERSION_CONFLICT:drawer_taken", "ok"]);
    expect((await sql(`select count(*)::int c from cash_shifts where float_from = $1`, [a]))[0].c).toBe(1);
  });
});

describe("a float chosen after the shift had opened", () => {
  it("card first, then cash: asked, linked once, and the drawer is right; the history is never changed", async () => {
    const { people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const [a, b] = [await leaves(nia), await leaves(dewi)];
    await pay(sari, null, [edc(850_000)]);
    const [s] = await shiftsOf(sari);
    expect(s).toMatchObject({ auto_opened: true, f: 0, float_from: null });
    expect(await w.as(sari, (db) => drawerOptions(db, { kind: "branch", id: null }))).toMatchObject({ ask: true, undecided: true, own_shift: s.id });
    const old = await sql(`select * from cash_shift_handovers where id = $1`, [a]);
    const mixed = await pay(sari, `float:${a}`, [cash(350_000), edc(500_000)]);
    expect((await rows(mixed.receipt_id)).map((x) => x.shift_id)).toEqual([s.id, s.id]);
    expect(await sql(`select h.id from cash_float_links k join cash_shift_handovers h on h.shift_id = k.from_shift_id where k.shift_id = $1`, [s.id])).toEqual([{ id: a }]);
    expect(await sql(`select * from cash_shift_handovers where id = $1`, [a])).toEqual(old);
    expect(await expected(s.id)).toBe(850_000);
    expect(await w.as(sari, (db) => drawerOptions(db, { kind: "branch", id: null }))).toMatchObject({ ask: false, undecided: false });
    expect(await w.as(sari, (db) => shiftCash(db, s.id))).toMatchObject({ late_float: 500_000, late_from: "Nia", late_after: true });
    expect(await shiftPage(sari, s.id)).toContain("Rp500.000 dari Nia, dilanjutkan setelah shift ini dibuka");
    // no second float into it, and the first one is gone for everybody
    expect(await why(pay(sari, `float:${b}`))).toBe("ERR_VERSION_CONFLICT:drawer_decided");
    expect(await why(pay(tia, `float:${a}`))).toBe("ERR_VERSION_CONFLICT:drawer_taken");
    expect((await w.as(tia, (db) => floats(db, null))).map((x) => x.handover_id)).toEqual([b]);
    // counted as it should be, divided, and the next float is what is left of both
    expect((await sql(`select approval_id from cash_shift_counts where id = $1`, [(await count(sari, s.id, 850_000)).countId]))[0].approval_id).toBeNull();
    expect((await w.as(tia, (db) => floats(db, null))).map((x) => x.handover_id)).toEqual([b]);
    await divide(sari, s.id);
    expect((await w.as(sari, (db) => floats(db, null)))[0]).toMatchObject({ own: true, left: 850_000 });
  });
  it("change from petty cash decides the drawer too: nothing is asked any more", async () => {
    const { b, people: [nia, dewi, sari, budi] } = await desk("Nia", "Dewi", "Sari", "Budi");
    await leaves(nia); await leaves(dewi);
    await pay(sari, null, [edc(850_000)]);
    await w.as(budi, (db) => countPettyCash(db, key(), b, { counted: 300_000, start: true }));
    await w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 30_000, date: dayAt(), drawerOf: sari.staffId }));
    expect(await w.as(sari, (db) => drawerOptions(db, { kind: "branch", id: null }))).toMatchObject({ ask: false, undecided: false });
  });
  it("nothing else changes a row: no update, delete or truncate of the hand-overs or the links, no second link, no other branch, not even by the owner of the tables", async () => {
    const { b, people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const far = await desk("Rina", "Mona");
    const [a, c, x] = [await leaves(nia), await leaves(dewi), await leaves(far.people[0])];
    await pay(sari, null, [edc(850_000)]); await pay(tia, null, [edc(850_000)]);
    await pay(sari, `float:${a}`);
    const [s] = await shiftsOf(sari); const [t] = await shiftsOf(tia);
    const no = (q: string, args: unknown[] = []) => w.owner.query(q, args).then(() => "ok", (e: { code: string }) => e.code);
    const of = async (h: string) => (await sql(`select shift_id from cash_shift_handovers where id = $1`, [h]))[0].shift_id as string;
    const [sa, sc, sx] = [await of(a), await of(c), await of(x)];
    for (const q of [
      `update cash_shift_handovers set into_shift_id = '${t.id}' where id = '${c}'`, `update cash_shift_handovers set float_left = float_left where id = '${c}'`, `delete from cash_shift_handovers where id = '${c}'`,
      `update cash_float_links set shift_id = '${t.id}' where from_shift_id = '${sa}'`, `update cash_float_links set linked_at = linked_at where from_shift_id = '${sa}'`, `delete from cash_float_links where from_shift_id = '${sa}'`,
    ]) expect(await no(q), q).toBe("42501");
    expect(await no(`truncate cash_float_links`)).toBe("42501");
    const link = (branch: string, from: string, shift: string) => no(`insert into cash_float_links (tenant_id, branch_id, from_shift_id, shift_id) values ($1, $2, $3, $4)`, [w.A.tenantId, branch, from, shift]);
    expect(await link(b, sa, t.id)).toBe("23505"); // the drawer goes on already
    expect(await link(b, sc, s.id)).toBe("42501"); // the shift has its float
    expect(await link(b, sx, t.id)).toBe("23503"); // a drawer of another branch
    expect(await link(far.b, sx, t.id)).toBe("23503"); // a shift of another branch
    expect(await link(b, t.id, s.id)).toBe("42501"); // a drawer that is still open
    const typed = await open(dewi, 0, { from: null });
    expect(await link(b, sc, typed)).toBe("42501"); // a shift that was opened by hand has said it at the opening
    await count(nia, await open(nia, 70_000, { from: null }), 70_000);
    expect(await link(b, (await shiftsOf(nia)).at(-1)!.id, t.id)).toBe("42501"); // money of a colleague that is not divided
    // the app role reads and writes none of it
    for (const q of [`select 1 from cash_float_links`, `insert into cash_float_links (tenant_id) values ('${w.A.tenantId}')`, `delete from cash_float_links`, `update cash_shift_handovers set note = 'x'`])
      expect(await w.as(tia, (db) => db.query(q)).then(() => "ok", (e: { code: string }) => e.code), q).toBe("42501");
    expect(s.float_from).toBeNull();
    expect((await sql(`select count(*)::int c from cash_float_links where branch_id = $1`, [b]))[0].c).toBe(1);
  });
});

describe("the readers", () => {
  it("name the drawers and never an amount of an open one; the auditor, another branch and another clinic get nothing", async () => {
    const { b, people: [dewi, sari, budi] } = await desk("Dewi", "Sari", "Budi");
    const s = await open(dewi, 123_456); await pay(dewi, null);
    const inv = await issued(sari);
    const o = await w.as(sari, (db) => drawerOptions(db, { kind: "invoice", id: inv }));
    expect(o).toEqual({ ask: true, undecided: true, branch_id: b, own_shift: null, helpers: [{ shift_id: s, cashier: "Dewi", opened_at: expect.any(String) }], floats: [], takes: false });
    expect(JSON.stringify(o)).not.toMatch(/123456|850000|973456/);
    expect((await w.as(budi, (db) => drawerOptions(db, { kind: "invoice", id: inv }))).ask).toBe(true); // a manager who takes one payment is asked too
    expect(await why(w.as(w.AU, (db) => drawerOptions(db, { kind: "branch", id: b })))).toContain("ERR_FORBIDDEN");
    for (const p of [w.NUR, w.BC, w.PH]) expect(await why(w.as(p, (db) => drawerOptions(db, { kind: "branch", id: null }))), p.role).toContain("ERR_FORBIDDEN");
    for (const p of [w.NUR, w.BC, w.PH]) expect(await why(w.as(p, (db) => floats(db, null))), p.role).toContain("ERR_FORBIDDEN");
    const outsider = (await desk("Rina")).people[0]; const BFO = await w.person(w.B, "fo_cashier", w.B.b1);
    for (const p of [outsider, BFO, w.BOWN]) for (const at of [{ kind: "invoice", id: inv }, { kind: "branch", id: b }] as const)
      expect(await why(w.as(p, (db) => drawerOptions(db, at))), `${p.role} ${at.kind}`).toContain("ERR_NOT_FOUND");
    for (const p of [outsider, BFO]) expect(await why(w.as(p, (db) => floats(db, b))), p.role).toBe("ERR_FORBIDDEN:not your active branch");
    expect(await why(w.as(w.BOWN, (db) => floats(db, b)))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(sari, (db) => drawerOptions(db, { kind: "patient" as never, id: inv })))).toContain("ERR_INVALID_INPUT");
  });
  it("the shift names who took a payment; the helper does not see the shift of the colleague", async () => {
    const { people: [dewi, sari, tia] } = await desk("Dewi", "Sari", "Tia");
    const s = await open(dewi);
    const { receipt_id } = await pay(sari, `shift:${s}`); await pay(sari, `shift:${s}`); await pay(dewi, null);
    expect(await w.as(sari, (db) => drawerOf(db, receipt_id))).toMatchObject({ shift_id: s, cashier: "Dewi" });
    // only for who took it: not the cashier of the drawer, a third one, another branch or another clinic
    for (const p of [dewi, tia, (await desk("Rina")).people[0], await w.person(w.B, "fo_cashier", w.B.b1)]) expect(await w.as(p, (db) => drawerOf(db, receipt_id))).toBeNull();
    expect(await why(w.as(w.NUR, (db) => drawerOf(db, receipt_id)))).toContain("ERR_FORBIDDEN");
    const d = await w.as(dewi, (db) => getShift(db, s));
    expect(d.payments.map((p) => p.received_by ?? null).sort()).toEqual(["Sari", "Sari", null]);
    expect(d.payments.every((p) => p.amount === null)).toBe(true);
    const page = await shiftPage(dewi, s);
    expect(page).toContain("Diterima Sari: 2 pembayaran");
    expect(page.match(/Diterima Sari(?!:)/g)).toHaveLength(4); // two payments, each in the wide table and in the narrow list
    expect(page).not.toMatch(/850\.000|1\.700\.000/);
    expect(await why(w.as(sari, (db) => getShift(db, s)))).toContain("ERR_NOT_FOUND");
  });
});

describe("the question before cash goes in (KAS-02)", () => {
  it("asks once, stores nothing, books it on the answer and keeps the answer in this browser", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi);
    const inv = await issued(sari); const k = key();
    const before = await book();
    const q = await takeBill(sari, inv, { key: k }, { n: 3 });
    expect(q).toMatchObject({ n: 3, drawers: [{ value: `shift:${s}`, label: "Laci Dewi (saya membantu)", help: expect.stringMatching(/^Dibuka \d\d\.\d\d$/) }, { value: "own", label: "Laci saya sendiri", help: "Shift Anda dibuka tanpa modal awal" }] });
    expect(q.error).toBeUndefined();
    expect((await takeBill(sari, inv, { key: k, drawer: "" }, { n: 3 }))).toMatchObject({ n: 3, error: "Pilih laci dulu.", drawers: [{}, {}] });
    expect(await book()).toEqual(before);
    const done = await takeBill(sari, inv, { key: k, drawer: `shift:${s}` }, { n: 3 });
    expect(done).toMatchObject({ ok: expect.stringContaining("Pembayaran diterima"), drawer: "Dewi", taken: null, opened: null });
    expect(await rows(done.receipt!)).toEqual([{ shift_id: s, received_by: sari.staffId, method: "cash" }]);
    expect(io.jar.get("kasir_laci")).toBe([sari.staffId, sari.branch, s].join("."));
    expect(io.sent[0]).toMatchObject({ httpOnly: true, sameSite: "strict", path: "/", maxAge: 18 * 3600 });
    // the next form shows it and posts it, so it is not asked about, and the page of the shifts says where it goes
    const again = await press(sari, await issued(sari));
    expect(again).toMatchObject({ drawer: "Dewi" });
    expect((await rows(again.receipt!))[0].shift_id).toBe(s);
    expect(await shiftsPage(sari)).toMatch(/Uang tunai masuk ke laci Dewi\. .*Ganti Laci/);
    await kasir.changeDrawerAction();
    expect((await takeBill(sari, await issued(sari))).drawers).toHaveLength(2);
    expect(await shiftsPage(sari)).not.toContain("Ganti Laci");
  });
  it("the same key after an unknown outcome, once with another choice: one payment, the first drawer, no new question", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi);
    const inv = await issued(sari); const k = key();
    const first = await takeBill(sari, inv, { key: k, drawer: `shift:${s}` });
    io.jar.clear();
    for (const o of [{}, { drawer: "own" }, { drawer: `shift:${s}` }] as Record<string, string>[]) expect(await takeBill(sari, inv, { key: k, ...o })).toMatchObject({ receipt: first.receipt, drawer: "Dewi" });
    expect((await sql(`select count(*)::int c from payments where invoice_id = $1`, [inv]))[0].c).toBe(1);
    expect(await shiftsOf(sari)).toEqual([]);
  });
  it("a remembered drawer of another person, another branch, a counted shift or a malformed cookie is ignored and asked again", async () => {
    const { b, people: [dewi, sari, tia] } = await desk("Dewi", "Sari", "Tia");
    const s = await open(dewi); await open(tia);
    const ask = async (cookie: string) => { io.jar.set("kasir_laci", cookie); return (await press(sari, await issued(sari))).drawers?.length; };
    expect(await ask([dewi.staffId, b, s].join("."))).toBe(3);
    expect(await ask([sari.staffId, w.A.b1, s].join("."))).toBe(3);
    expect(await ask("x")).toBe(3);
    await count(dewi, s, 0);
    expect(await ask([sari.staffId, b, s].join("."))).toBe(2);
    io.jar.set("kasir_laci", "x.y.z");
    await act(sari, tutup.openAction, { opening_float: "0" });
    expect(io.jar.has("kasir_laci")).toBe(false); // an own shift ends the help
  });
  it("Dewi counts while Sari types: nothing is booked, the drawers as they are now come back", async () => {
    const { people: [dewi, sari, tia] } = await desk("Dewi", "Sari", "Tia");
    const s = await open(dewi); const t = await open(tia);
    const inv = await issued(sari);
    await count(dewi, s, 0);
    const before = await book();
    expect(await takeBill(sari, inv, { drawer: `shift:${s}` })).toMatchObject({ n: 1, error: "Laci itu baru saja ditutup. Pilih laci lain.", drawers: [{ value: `shift:${t}` }, { value: "own" }] });
    expect(await takeBill(sari, inv, { drawer: `shift:${key()}` })).toMatchObject({ error: "Laci ini tidak ada di cabang ini. Pilih laci lain." });
    expect(await book()).toEqual(before);
  });
  it.each([
    ["drawer_decided", "Shift Anda sudah memegang uang tunai, jadi uang laci lain tidak bisa dilanjutkan. Terima lagi, uangnya masuk ke laci Anda."],
    ["drawer_taken", "Uang itu sudah dilanjutkan di shift lain. Terima lagi, uangnya masuk ke laci Anda."],
    ["drawer_closed", "Laci itu baru saja ditutup. Terima lagi, uangnya masuk ke laci Anda."],
  ])("%s after the own shift got cash in another tab: the next press of the same form books it on the own drawer", async (reason, said) => {
    const { people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const f = await leaves(nia); const s = await open(dewi);
    const inv = await issued(sari);
    const none = { drawers: [], choice: "", asked: 0 };
    let form = { ...after(none, await takeBill(sari, inv)), choice: reason === "drawer_closed" ? `shift:${s}` : `float:${f}` };
    expect(form.drawers.map((x) => x.value)).toContain(form.choice);
    const press = () => takeBill(sari, inv, form.drawers.length ? { drawer: form.choice } : {}); // the hidden field stands in the form while the question does
    await pay(sari, "own");
    const [own] = await shiftsOf(sari);
    if (reason === "drawer_taken") await open(tia, 500_000, { from: f });
    if (reason === "drawer_closed") await count(dewi, s, 0);
    const refused = await press();
    expect(refused.error).toBe(said);
    form = after(form, refused);
    const done = await press();
    expect(done).toMatchObject({ ok: expect.stringContaining("Pembayaran diterima") });
    expect(done.drawer).toBeUndefined();
    expect(await rows(done.receipt!)).toEqual([{ shift_id: own.id, received_by: sari.staffId, method: "cash" }]);
    expect((await sql(`select count(*)::int c from payments where invoice_id = $1`, [inv]))[0].c).toBe(1);
    expect(await expected(own.id)).toBe(1_700_000);
  });
  it.each(["drawer_taken", "drawer_closed"])("%s while nothing is decided: the old choice is gone, the question stays, and the next press books the new choice", async (reason) => {
    const { people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const f = await leaves(nia); await leaves(nia, 200_000, null); const s = await open(dewi);
    const inv = await issued(sari);
    let form = { ...after({ drawers: [], choice: "", asked: 0 }, await takeBill(sari, inv)), choice: reason === "drawer_closed" ? `shift:${s}` : `float:${f}` };
    if (reason === "drawer_taken") await open(tia, 500_000, { from: f }); else await count(dewi, s, 0);
    const refused = await takeBill(sari, inv, { drawer: form.choice });
    expect(refused.error).toContain("Pilih laci lain.");
    form = after(form, refused);
    expect(form).toMatchObject({ choice: "", drawers: expect.arrayContaining([expect.objectContaining({ value: "own" })]) });
    expect(await takeBill(sari, inv, { drawer: "own" })).toMatchObject({ ok: expect.stringContaining("Pembayaran diterima") });
  });
  it.each([false, true])("the last colleague's drawer closes, nothing is left to choose (own float waits: %s): the question goes and the next press books on the own drawer", async (float) => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    if (float) await leaves(sari, 200_000);
    const s = await open(dewi);
    const inv = await issued(sari);
    const form = { ...after({ drawers: [], choice: "", asked: 0 }, await takeBill(sari, inv)), choice: `shift:${s}` };
    await count(dewi, s, 0);
    const refused = await takeBill(sari, inv, { drawer: form.choice });
    expect(refused).toMatchObject({ error: "Laci itu baru saja ditutup. Terima lagi, uangnya masuk ke laci Anda.", drawers: [] });
    expect(after(form, refused)).toMatchObject({ drawers: [], choice: "" });
    const done = await takeBill(sari, inv);
    expect(done.ok).toContain("Pembayaran diterima");
    expect(await expected((await rows(done.receipt!))[0].shift_id)).toBe(850_000 + (float ? 200_000 : 0));
  });
  it("floats are among the answers, two of the same first name in full, the own one first; the payment says which one it went on with", async () => {
    const { people: [nia, nia2, sari] } = await desk("Nia Putri", "Nia Lestari", "Sari");
    const [a] = [await leaves(nia), await leaves(nia2), await leaves(sari)];
    const q = await takeBill(sari, await issued(sari));
    expect(q.drawers!.map((x) => x.label.replace(/\d\d\.\d\d/, "T"))).toEqual(["Laci saya, T, Rp500.000", "Ditinggalkan Nia Lestari, T, Rp500.000", "Ditinggalkan Nia Putri, T, Rp500.000", "Laci lain dengan uang terpisah"]);
    expect(await takeBill(sari, await issued(sari), { drawer: `float:${a}` })).toMatchObject({ taken: { amount: 500_000, from: "Nia Putri" }, opened: null });
  });
  it("only cash is asked about", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari");
    await open(dewi);
    const r = await takeBill(sari, await issued(sari), { "m:0": "transfer", "d:0:bank": "BCA" });
    expect(r).toMatchObject({ ok: expect.any(String), opened: { amount: 0 } });
    expect(r.drawer).toBeUndefined();
  });
  it("DP and Isi Saldo ask the same question, and a member deposit or a debt of another branch goes through the same door", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi);
    const pid = await w.patient(w.A, b); const apt = await booking(b);
    expect((await takeDp(sari, apt)).drawers).toHaveLength(2);
    const d = await takeDp(sari, apt, { drawer: `shift:${s}` });
    expect(d).toMatchObject({ ok: expect.stringContaining("DP diterima"), drawer: "Dewi" });
    io.jar.clear();
    expect((await topUp(sari, pid)).drawers).toHaveLength(2);
    const t = await topUp(sari, pid, { drawer: `shift:${s}` });
    expect(t).toMatchObject({ ok: expect.stringContaining("Saldo diisi"), drawer: "Dewi" });
    for (const r of [d, t]) expect(await rows(r.receipt!)).toEqual([{ shift_id: s, received_by: sari.staffId, method: "cash" }]);
    io.jar.clear();
    expect((await act(sari, paket.memberAction, { patient: pid, level: key(), method: "cash", amount: "100.000", branch: b })).drawers).toHaveLength(2);
    expect((await act(sari, paket.elsewhereAction, { kind: "package", target: key(), patient: pid, owed: "100000", method: "cash", amount: "100.000", branch: b })).drawers).toHaveLength(2);
    expect(await expected(s)).toBe(300_000);
  });
});

describe("one cashier, one drawer", () => {
  it("bill, DP and Isi Saldo: no question, no new sentence; the evening cashier goes on with the morning drawer", async () => {
    const { b, people: [pagi, sore] } = await desk("Ani", "Wati");
    const doors: ((p: P) => Promise<State>)[] = [async (p) => takeBill(p, await issued(p)), async (p) => takeDp(p, await booking(b)), async (p) => topUp(p, await w.patient(w.A, b))];
    for (const go of doors) {
      const r = await go(pagi);
      expect(r).toMatchObject({ ok: expect.any(String) });
      expect([r.drawers, r.drawer]).toEqual([undefined, undefined]);
    }
    const [s] = await shiftsOf(pagi);
    await count(pagi, s.id, 1_150_000); const f = await divide(pagi, s.id);
    expect(await shiftsPage(pagi)).not.toContain("Laci yang dipakai");
    const r = await takeBill(sore, await issued(sore));
    expect(r).toMatchObject({ ok: expect.any(String), taken: { amount: 1_150_000, from: "Ani" } });
    expect([r.drawers, r.drawer]).toEqual([undefined, undefined]);
    expect(await shiftsOf(sore)).toMatchObject([{ float_from: f, f: 1_150_000 }]);
    for (const go of doors) expect((await go(sore)).drawers).toBeUndefined();
    expect(io.jar.size).toBe(0);
  });
});

describe("a float that was left is never lost (outside review of 0677)", () => {
  const banked = async (p: P, to: P) => { const s = await open(p, 0, { from: null }); await count(p, s, 0); await w.as(p, (db) => handOver(db, key(), s, { toBank: 0, toPetty: 0, receivedBy: to.staffId, note: null })); };
  const moneyLeft = async (b: string) => (await sql(`select n from branch_left($1, $2) where kind = 'money'`, [w.A.tenantId, b]))[0].n;
  const listed = async (p: P) => (await w.as(p, (db) => floats(db, null))).flatMap((x) => x.handover_id ?? []).sort(); // without the own drawer that is not divided yet
  /** H0 waits; the next shift holds Rp850.000 in another drawer, is counted and not divided yet. */
  async function twoDrawers(p: P) { const h0 = await leaves(p, 300_000); const s1 = await open(p, 0, { from: null }); await pay(p, null); await count(p, s1, 850_000); return { h0, s1 }; }
  /** And a third drawer, empty: the one before stays not divided, and no next shift goes on with it by itself. */
  const third = async (p: P) => count(p, await open(p, 0, { from: null }), 0);

  it("divided while the next shift already goes on with another float: it waits, and the branch is not closed over it", async () => {
    const { b, people: [a, sari] } = await desk("Ani", "Sari");
    const { h0, s1 } = await twoDrawers(a);
    const s2 = await open(a, 300_000, { from: h0 });
    const h1 = await divide(a, s1);
    expect(await listed(sari)).toEqual([h1]);
    expect(await moneyLeft(b)).toBe(1);
    expect(await expected(s2)).toBe(300_000);
    expect(await (async () => { const s = await open(sari, 850_000, { from: h1 }); return expected(s); })()).toBe(850_000);
    expect(await moneyLeft(b)).toBe(0);
  });
  it("the same when that float came into the next shift later: dividing is not refused", async () => {
    const { b, people: [a, sari] } = await desk("Ani", "Sari");
    const { h0, s1 } = await twoDrawers(a);
    await third(a); await pay(a, "own", [edc(850_000)]);
    await pay(a, `float:${h0}`);
    const h1 = await divide(a, s1);
    expect(await listed(sari)).toEqual([h1]);
    expect(await moneyLeft(b)).toBe(1);
  });
  it.each(["opened with", "linked later"])("the next shift, its other float %s, was even counted before the money is divided: it still waits", async (how) => {
    const { b, people: [a, sari] } = await desk("Ani", "Sari");
    const { h0, s1 } = await twoDrawers(a);
    if (how === "opened with") await open(a, 300_000, { from: h0 }); else { await third(a); await pay(a, "own", [edc(850_000)]); await pay(a, `float:${h0}`); }
    const s2 = (await shiftsOf(a)).at(-1)!.id as string;
    await count(a, s2, await expected(s2));
    const h1 = await divide(a, s1);
    expect(await listed(sari)).toEqual([h1]);
    expect(await moneyLeft(b)).toBe(1);
  });
  it("an own float of before the last shift is named in Buka Kasir and gone on with, also when the last shift left nothing", async () => {
    const { b, people: [a] } = await desk("Ani");
    const h1 = await leaves(a);
    await banked(a, a);
    expect(await listed(a)).toEqual([h1]);
    expect(await w.as(a, (db) => floatWaiting(db, null))).toMatchObject([{ left: 500_000, own: true }]);
    expect(await shiftsPage(a)).toContain("Shift sebelumnya meninggalkan Rp500.000");
    await open(a, 500_000);
    expect((await shiftsOf(a)).at(-1)).toMatchObject({ float_from: h1 });
    expect(await moneyLeft(b)).toBe(0);
  });
  it("one float is left for a shift that opened by itself without one: asked, and it can be chosen", async () => {
    const { people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const [a, c] = [await leaves(nia), await leaves(dewi)];
    await pay(sari, null, [edc(850_000)]);
    const t2 = await open(tia, 500_000, { from: c }); await count(tia, t2, 500_000);
    await w.as(tia, (db) => handOver(db, key(), t2, { toBank: 500_000, toPetty: 0, receivedBy: tia.staffId, note: null }));
    const inv = await issued(sari);
    const q = await takeBill(sari, inv);
    expect(q.drawers?.map((x) => x.value)).toEqual([`float:${a}`, `shift:${(await shiftsOf(sari))[0].id}`]);
    const done = await takeBill(sari, inv, { drawer: `float:${a}` });
    expect(done.ok).toContain("Pembayaran diterima");
    expect(await expected((await rows(done.receipt!))[0].shift_id)).toBe(1_350_000);
  });
  it("who left nothing yesterday goes on with the one float of today without a question", async () => {
    const { people: [ani, wati] } = await desk("Ani", "Wati");
    await banked(wati, wati);
    const f = await leaves(ani);
    const r = await takeBill(wati, await issued(wati));
    expect(r).toMatchObject({ ok: expect.any(String), taken: { amount: 500_000, from: "Ani" } });
    expect((await shiftsOf(wati)).at(-1)).toMatchObject({ float_from: f });
  });

  it("the own drawer holds only change from petty cash and a colleague left a float: asked, not decided in silence", async () => {
    const { b, people: [ani, wati, budi] } = await desk("Ani", "Wati", "Budi");
    await banked(wati, wati);
    const f = await leaves(ani);
    await w.as(budi, (db) => countPettyCash(db, key(), b, { counted: 300_000, start: true }));
    await w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 30_000, date: dayAt(), drawerOf: wati.staffId }));
    expect((await takeBill(wati, await issued(wati))).drawers?.map((x) => x.value)).toEqual([`float:${f}`, "own"]);
  });

  it("a manager, the owner and finance are asked too when a float would stay behind; their own single one is gone on with in silence", async () => {
    const { b, people: [nia, dewi, budi] } = await desk("Nia", "Dewi", "Budi");
    const f = await leaves(nia);
    const ask = async (p: P) => (await w.as(p, (db) => drawerOptions(db, { kind: "branch", id: b }))).ask;
    expect([await ask(budi), await ask(w.OWN), await ask(w.FIN), await ask(dewi)]).toEqual([true, true, true, false]); // one float: the next cashier goes on with it by herself, a manager never did (0282)
    await leaves(dewi);
    expect([await ask(budi), await ask(w.OWN), await ask(w.FIN)]).toEqual([true, true, true]);
    await pay(budi, null, [edc(850_000)]);
    const inv = await issued(budi);
    expect((await takeBill(budi, inv)).drawers).toHaveLength(3);
    const done = await takeBill(budi, inv, { drawer: `float:${f}` });
    expect(await expected((await rows(done.receipt!))[0].shift_id)).toBe(1_350_000);
    const alone = await desk("Budi");
    await leaves(alone.people[0]);
    expect((await takeBill(alone.people[0], await issued(alone.people[0]))).drawers).toBeUndefined();
  });
  it("a key of Buka Kasir answers only the same person, branch and content", async () => {
    const { b, people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const far = (await desk("Rina")).people[0];
    const [f, g] = [await leaves(nia), await leaves(dewi)];
    const k = key();
    const call = (p: P, o: object, at: string | null = null) => w.as(p, (db) => db.query(`select cash_shift_open($1, $2, $3) id`, [k, at, JSON.stringify(o)])).then((r) => r.rows[0].id as string);
    const s = await call(sari, { opening_float: 500_000, from: f });
    expect(await call(sari, { opening_float: 500_000, from: f })).toBe(s);
    expect(await call(sari, { opening_float: 500_000, from: f }, b)).toBe(s);
    for (const [p, o] of [[sari, { opening_float: 300_000, from: f }], [sari, { opening_float: 500_000, from: g }], [sari, { opening_float: 500_000, from: null }], [dewi, { opening_float: 500_000, from: f }], [far, { opening_float: 500_000, from: f }]] as [P, object][])
      expect(await why(call(p, o)), JSON.stringify(o)).toContain("ERR_IDEMPOTENCY_CONFLICT");
    expect(await why(call(sari, { opening_float: "x" }))).toContain("ERR_INVALID_INPUT");
    expect(await why(call(sari, { opening_float: 500_000, from: f }, w.A.b1))).toContain("ERR_NOT_FOUND");
    // the version before: no word about a float, or take_over
    const old = key(); const before = (o: object) => w.as(dewi, (db) => db.query(`select cash_shift_open($1, null, $2) id`, [old, JSON.stringify(o)])).then((r) => r.rows[0].id as string);
    const d = await before({ opening_float: 500_000 });
    expect(await before({ opening_float: 500_000 })).toBe(d);
    expect((await shiftsOf(dewi)).at(-1)).toMatchObject({ float_from: g });
  });

  /** Ani counted Rp500.000 and did not divide it; her next shift is in this state, and says whether it goes on with that drawer. */
  async function late(state: "open" | "recount" | "pending_approval" | "closed", o: { typed?: number; counted?: number; from?: null } = {}) {
    const { b, people: [ani, sari, budi] } = await desk("Ani", "Sari", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    const typed = o.typed ?? 500_000; const s2 = await open(ani, typed, o.from === null ? { from: null } : {});
    if (state !== "open") await w.as(ani, (db) => submitShiftCount(db, key(), s2, { countedCash: o.counted ?? (state === "closed" ? typed : typed + 10_000), reason: state === "pending_approval" ? "Lebih saat dihitung" : null }));
    expect((await shiftsOf(ani)).at(-1)!.state).toBe(state);
    const give = (left: number) => why(w.as(ani, (db) => handOver(db, key(), s1, { toBank: 500_000 - left, toPetty: 0, receivedBy: left < 500_000 ? budi.staffId : null, note: null })));
    const fate = async () => [(await sql(`select k.shift_id from cash_float_links k where k.from_shift_id = $1`, [s1]))[0]?.shift_id ?? null, (await listed(sari)).length, await moneyLeft(b) - (await sql(`select (cash_transit_open($1, $2) > 0)::int n`, [w.A.tenantId, b]))[0].n];
    return { b, ani, sari, budi, s1, s2, give, fate };
  }
  it.each(["open", "recount", "pending_approval", "closed"] as const)("divided while the next shift is %s: the money is of that shift, as was written when it opened; opened apart, it waits", async (state) => {
    const x = await late(state);
    expect(await x.give(500_000)).toBe("ok");
    expect(await x.fate()).toEqual([x.s2, 0, 0]);
    if (state !== "closed") expect(await expected(x.s2)).toBe(500_000);
    const y = await late(state, { from: null });
    expect(await y.give(300_000)).toBe("ok");
    expect(await y.fate()).toEqual([null, 1, 1]);
    if (state === "open") expect(await expected(y.s2)).toBe(500_000); // her other drawer is not touched
  });
  it("divided while the next shift is open or counted again, less stays than was typed: that shift begins with what stayed", async () => {
    for (const state of ["open", "recount"] as const) { const x = await late(state); expect(await x.give(200_000)).toBe("ok"); expect(await expected(x.s2)).toBe(200_000); }
  });
  it.each(["pending_approval", "closed"] as const)("the next shift is %s: what its count holds did not go to the bank, and what it does not hold did not stay; the refusal says so and writes nothing", async (state) => {
    const x = await late(state);
    expect(await x.give(0)).toBe("ERR_INVALID_INPUT:next_counted");
    const y = await late(state, { typed: 0, counted: state === "closed" ? 0 : 10_000 });
    expect(await y.give(500_000)).toBe("ERR_INVALID_INPUT:next_without");
    expect(await y.give(0)).toBe("ok");
    expect(await y.fate()).toEqual([y.s2, 0, 0]);
  });
  it("a surplus that was only miscounted: the next shift waits for approval while the money is divided, is counted again, and the money is still asked of it", async () => {
    const { b, people: [ani, sari] } = await desk("Ani", "Sari");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    await pay(ani, null); const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    const c = await w.as(ani, (db) => submitShiftCount(db, key(), s2, { countedCash: 1_350_000, reason: "Uang kemarin ikut" }));
    await divide(ani, s1);
    await w.as(w.OWN, async (db) => decideApproval(db, (await sql(`select approval_id from cash_shift_counts where id = $1`, [c.countId]))[0].approval_id, false, "Hitung lagi"));
    expect(await expected(s2)).toBe(1_350_000);
    await w.as(ani, (db) => submitShiftCount(db, key(), s2, { countedCash: 850_000, reason: "Salah hitung" }));
    expect((await sql(`select counted_cash - expected_cash d from cash_shift_counts where shift_id = $1 order by seq desc limit 1`, [s2]))[0].d).toBe("-500000"); // not lost: it is missing, and somebody decides it
    expect([await listed(sari), await moneyLeft(b)]).toEqual([[], 0]);
  });
  it("everything went to the bank: the next shift, opened by a card, is still free for the float of a colleague", async () => {
    const { people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    const h = await leaves(nia, 300_000);
    await pay(ani, null, [edc(850_000)]);
    const ask = () => w.as(ani, (db) => drawerOptions(db, { kind: "branch", id: null }));
    expect(await ask()).toMatchObject({ undecided: true, floats: [], ask: false }); // her own money lies there
    await w.as(ani, (db) => handOver(db, key(), s1, { toBank: 500_000, toPetty: 0, receivedBy: budi.staffId, note: null }));
    expect(await ask()).toMatchObject({ undecided: true, floats: [{ handover_id: h }], ask: true });
    await pay(ani, `float:${h}`);
    const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    expect(await expected(s2)).toBe(1_150_000);
    expect(await w.as(ani, (db) => shiftCash(db, s2))).toMatchObject({ late_float: 300_000, late_from: "Nia", late_after: true });
  });
  it("change from petty cash in the own drawer, which never was divided before: the version before does not mix it with a colleague's float", async () => {
    const { b, people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    const h = await leaves(nia, 300_000);
    await w.as(budi, (db) => countPettyCash(db, key(), b, { counted: 300_000, start: true }));
    await w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 200_000, date: dayAt(), drawerOf: ani.staffId }));
    expect(await w.as(ani, (db) => floatWaiting(db, null))).toMatchObject([{ left: 0, added: 200_000, own: true }]);
    await pay(ani, null);
    expect((await shiftsOf(ani))[0]).toMatchObject({ float_from: null });
    expect(await expected((await shiftsOf(ani))[0].id)).toBe(1_050_000);
    expect(await listed(ani)).toEqual([h]);
  });
  /** Ani left Rp300.000 in one drawer, worked on in another and counted Rp200.000 there, not divided yet. */
  async function both() {
    const { b, people: [ani, nia] } = await desk("Ani", "Nia");
    const h = await leaves(ani, 300_000); const s2 = await open(ani, 200_000, { from: null }); await count(ani, s2, 200_000); const hN = await leaves(nia, 100_000);
    return { hN, b, ani, nia, h, s2, goesTo: async () => (await sql(`select shift_id from cash_float_links where from_shift_id = $1`, [s2])).map((r) => r.shift_id) };
  }
  it("an own float waits and the drawer counted last is not divided yet: she is asked, and what she does not name is not mixed in", async () => {
    const x = await both();
    const o = await w.as(x.ani, (db) => drawerOptions(db, { kind: "branch", id: null }));
    expect([o.ask, o.floats.map((f) => [f.handover_id, f.left])]).toEqual([true, [[null, 200_000], [x.h, 300_000]]]);
    const asked = await takeBill(x.ani, await issued(x.ani)); // the page: that drawer by its name, the float, and another one
    expect(asked.drawers!.map((d) => [d.value, d.label.replace(/\d\d\.\d\d/, "T")])).toEqual([[`last:${x.s2}`, "Laci saya yang belum dibagi, T, Rp200.000"], [`float:${x.h}`, "Laci saya, T, Rp300.000"], ["own", "Laci lain dengan uang terpisah"]]);
    await pay(x.ani, `last:${x.s2}`); // the drawer she counted last
    const s3 = (await shiftsOf(x.ani)).at(-1)!.id as string;
    expect(await x.goesTo()).toEqual([s3]);
    await divide(x.ani, x.s2);
    expect(await expected(s3)).toBe(1_050_000);
    expect(await listed(x.ani)).toEqual([x.h, x.hN].sort());
  });
  it("an earlier drawer is divided after the last one was counted: its float is newer, and still the drawer counted last goes on", async () => {
    const { people: [ani] } = await desk("Ani");
    const s1 = await open(ani, 300_000); await count(ani, s1, 300_000);
    const s2 = await open(ani, 200_000, { from: null }); await count(ani, s2, 200_000); const h = await divide(ani, s1);
    await pay(ani, null, [edc(850_000)]);
    expect(await sql(`select from_shift_id from cash_float_links where shift_id = $1`, [(await shiftsOf(ani)).at(-1)!.id])).toEqual([{ from_shift_id: s2 }]);
    expect(await listed(ani)).toEqual([h]);
  });
  it("the same in Buka Kasir: the drawer counted last, the float, or another drawer; nothing said is asked", async () => {
    for (const [said, next, waits] of [["last", true, 1], ["float", false, 1], ["own", false, 2]] as const) {
      const x = await both(); const k = key();
      expect((await act(x.ani, tutup.openAction, { opening_float: "200.000" })).error).toContain("Pilih laci yang Anda pakai");
      const f = { opening_float: said === "float" ? "300.000" : "200.000", drawer: said === "float" ? x.h : said === "last" ? `last:${x.s2}` : said, key: k };
      const done = await act(x.ani, tutup.openAction, f);
      expect(done.go, said).toContain("/kasir/tutup/");
      expect(await act(x.ani, tutup.openAction, f)).toEqual(done);
      const s3 = (await shiftsOf(x.ani)).at(-1)!.id as string;
      expect(await x.goesTo(), said).toEqual(next ? [s3] : []);
      await divide(x.ani, x.s2);
      expect((await listed(x.ani)).filter((i) => i !== x.hN).length, said).toBe(waits);
      expect(await expected(s3), said).toBe(said === "float" ? 300_000 : 200_000);
    }
  });
  it("'the drawer counted last' from a page older than its division: asked again, not put on the other float in silence", async () => {
    const x = await both(); const budi: P = { ...(await w.person(w.A, "manager", x.b)), branch: x.b };
    await w.as(budi, (db) => handOver(db, key(), x.s2, { toBank: 200_000, toPetty: 0, receivedBy: budi.staffId, note: null }));
    expect((await act(x.ani, tutup.openAction, { opening_float: "200.000", drawer: `last:${x.s2}` })).error).toContain("Pilih laci yang Anda pakai");
    expect((await shiftsOf(x.ani)).filter((s) => s.state === "open")).toEqual([]);
  });
  /** The count of nothing is corrected with a reason, and with that difference a second person counts again and divides. */
  const corrected = async (p: P, second: P, shift: string, cash: number) => {
    await w.as(p, (db) => submitShiftCount(db, key(), shift, { countedCash: cash, reason: "Salah ketik" }));
    await w.as(second, (db) => handOver(db, key(), shift, { toBank: 0, toPetty: 0, receivedBy: null, note: null, countedAgain: cash }));
  };
  it("counted as nothing by mistake, no reason given: the next shift goes on with that drawer, and the corrected money is not counted twice", async () => {
    const { b, people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 0);
    expect((await shiftsOf(ani))[0].state).toBe("recount");
    const s2 = await open(ani, 500_000);
    await corrected(ani, budi, s1, 500_000);
    expect([await listed(nia), await moneyLeft(b), await expected(s2)]).toEqual([[], 0, 500_000]);
  });
  it("a drawer whose count can still change takes no float beside it, though the count says nothing", async () => {
    const { people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 0);
    await pay(ani, null, [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    const h = await leaves(nia, 300_000);
    expect((await w.as(ani, (db) => drawerOptions(db, { kind: "branch", id: null }))).floats).toEqual([]);
    expect(await why(pay(ani, `float:${h}`))).toBe("ERR_VERSION_CONFLICT:drawer_decided");
    await corrected(ani, budi, s1, 500_000);
    expect([await expected(s2), await listed(nia)]).toEqual([500_000, [h]]);
  });
  it("only what can be chosen is offered: not to a shift opened by hand, nor to one that has seen cash", async () => {
    const { people: [ani, sari, nia] } = await desk("Ani", "Sari", "Nia");
    await open(ani, 0, { from: null }); await pay(sari, null); const h = await leaves(nia, 300_000);
    for (const p of [ani, sari]) {
      expect(await w.as(p, (db) => drawerOptions(db, { kind: "branch", id: null }))).toMatchObject({ undecided: false, floats: [], ask: false });
      expect(await why(pay(p, `float:${h}`))).toBe("ERR_VERSION_CONFLICT:drawer_decided");
    }
  });
  it("one key, another drawer said: a conflict; the same said again: the same shift", async () => {
    const { people: [ani, sari, nia, tia] } = await desk("Ani", "Sari", "Nia", "Tia");
    const call = (p: P, k: string, o: object) => why(w.as(p, async (db) => { ids.push((await db.query(`select cash_shift_open($1, null, $2) id`, [k, JSON.stringify({ opening_float: 200_000, ...o })])).rows[0].id); }));
    const ids: string[] = []; const NO = "ERR_IDEMPOTENCY_CONFLICT";
    const same = async (p: P, first: object, again: object[], other: object[]) => {
      const k = key(); ids.length = 0;
      for (const o of [first, first, ...again]) expect(await call(p, k, o), JSON.stringify([first, o])).toBe("ok");
      expect(new Set(ids).size).toBe(1);
      for (const o of other) expect(await call(p, k, o), JSON.stringify([first, o])).toContain(NO);
    };
    await same(sari, {}, [{ take_over: false }], [{ take_over: true }]); // nothing waited
    const s = await open(ani, 200_000); await count(ani, s, 200_000);
    await same(ani, {}, [{ take_over: false }], [{ from: null }, { take_over: true }]); // goes on with her drawer, not divided
    const h = await leaves(nia, 200_000);
    await same(nia, { from: h }, [{}], [{ from: null }, { take_over: true }]); // her own float
    const s4 = (await shiftsOf(nia)).at(-1)!.id as string; await count(nia, s4, 200_000); const h3 = await divide(nia, s4);
    await same(tia, { take_over: true }, [{ from: h3 }], [{}, { take_over: false }, { from: null }]); // a colleague's
  });
  it("a refused count of a drawer that is gone on with is only explained, not counted anew, also when the clock was set back", async () => {
    const { people: [ani] } = await desk("Ani");
    const s1 = await open(ani, 500_000);
    const c = await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 600_000, reason: "Lebih saat dihitung" }));
    const s2 = await open(ani, 600_000);
    const o = await w.owner.connect();
    try {
      await o.query("begin"); await o.query("alter table cash_shifts disable trigger user");
      await o.query(`update cash_shifts set opened_at = (select opened_at from cash_shifts where id = $2) - interval '1 hour' where id = $1`, [s2, s1]);
      for (const { g } of (await o.query(`select tgname g from pg_trigger where tgrelid = 'cash_shifts'::regclass and not tgisinternal`)).rows) await o.query(`alter table cash_shifts enable always trigger ${g}`);
      await o.query("commit");
    } finally { o.release(); }
    await w.as(w.OWN, async (db) => decideApproval(db, (await sql(`select approval_id from cash_shift_counts where id = $1`, [c.countId]))[0].approval_id, false, "Jelaskan dulu"));
    expect((await sql(`select cash_shift_explain_only($1, $2)::float8 n`, [w.A.tenantId, s1]))[0].n).toBe(600_000);
    expect(await why(w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 500_000, reason: "Hitung ulang" })))).not.toBe("ok");
  });
  it("a first count that was corrected to nothing hides no colleague's float", async () => {
    const { people: [ani, nia] } = await desk("Ani", "Nia");
    const s = await open(ani, 0); await count(ani, s, 500_000);
    const c = await w.as(ani, (db) => submitShiftCount(db, key(), s, { countedCash: 0, reason: "Salah ketik" }));
    await w.as(w.OWN, async (db) => decideApproval(db, (await sql(`select approval_id from cash_shift_counts where id = $1`, [c.countId]))[0].approval_id, true));
    const h = await leaves(nia);
    expect(await listed(ani)).toEqual([h]);
    await pay(ani, `float:${h}`);
    expect((await shiftsOf(ani)).at(-1)).toMatchObject({ float_from: h });
  });
  it("cash_drawer_chosen without a choice is refused, not taken as the own drawer", async () => {
    const { b, people: [ani] } = await desk("Ani");
    expect(await w.owner.query(`select cash_drawer_chosen($1, $2, $3, 'fo_cashier', now())`, [w.A.tenantId, b, ani.staffId]).then(() => "ok", (e: Error) => e.message)).toBe("ERR_INVALID_INPUT: drawer");
    expect(await shiftsOf(ani)).toEqual([]);
  });
  it("'take' from an old page after that float was taken: refused, on the new page and in the version before", async () => {
    const { people: [nia, sari, tia, rina] } = await desk("Nia", "Sari", "Tia", "Rina");
    const f = await leaves(nia); await open(sari, 500_000, { from: f });
    const old = (p: P) => why(w.as(p, (db) => openShift(db, key(), { openingFloat: 500_000, takeOver: true })));
    expect(await act(tia, tutup.openAction, { opening_float: "500.000", drawer: "take" })).toMatchObject({ error: "Uang itu sudah dilanjutkan di shift lain. Pilih laci lain.", values: { opening_float: "500.000" } });
    expect(await old(tia)).toBe("ERR_VERSION_CONFLICT:drawer_taken");
    await leaves(tia, 100_000); // an own float is not the one of a colleague either
    expect((await act(tia, tutup.openAction, { opening_float: "500.000", drawer: "take" })).error).toContain("sudah dilanjutkan");
    await leaves(nia, 200_000, null);
    expect(await old(rina)).toBe("ERR_VERSION_CONFLICT:drawer_waits"); // two wait now
    expect([(await shiftsOf(tia)).filter((s) => s.state === "open"), await shiftsOf(rina)]).toEqual([[], []]);
  });
  it("a key repeated by the version before without take_over does not answer for a colleague's float", async () => {
    const { people: [nia, sari] } = await desk("Nia", "Sari");
    const f = await leaves(nia); const k = key();
    const call = (o: object) => w.as(sari, (db) => db.query(`select cash_shift_open($1, null, $2) id`, [k, JSON.stringify({ opening_float: 500_000, ...o })])).then((r) => r.rows[0].id as string);
    const s = await call({ take_over: true });
    expect(await call({ take_over: true })).toBe(s);
    expect(await call({ from: f })).toBe(s);
    for (const o of [{}, { take_over: false }]) expect(await why(call(o)), JSON.stringify(o)).toContain("ERR_IDEMPOTENCY_CONFLICT");
  });
  it("Buka Kasir looks again when it is sent: a float left meanwhile is asked about, one of the person herself is gone on with, a repeat gives the first answer", async () => {
    const { people: [nia, sari] } = await desk("Nia", "Sari");
    expect(await choices(sari)).toEqual([]); // the page she has open
    const f = await leaves(nia);
    io.fresh.length = 0;
    const asked = await act(sari, tutup.openAction, { opening_float: "500.000" });
    expect(asked).toMatchObject({ error: "Ada uang yang ditinggalkan di cabang ini. Pilih laci yang Anda pakai.", values: { opening_float: "500.000" } });
    expect(io.fresh).toContain("/kasir/tutup");
    expect(await shiftsOf(sari)).toEqual([]);
    const k = key();
    const done = await act(sari, tutup.openAction, { opening_float: "500.000", drawer: f, key: k });
    expect(done.go).toContain("/kasir/tutup/");
    expect(await act(sari, tutup.openAction, { opening_float: "500.000", drawer: f, key: k })).toEqual(done);
    // the own one, not on the page either
    const s = (await shiftsOf(sari))[0].id as string; await count(sari, s, 500_000); const own = await divide(sari, s);
    const k2 = key();
    const again = await act(sari, tutup.openAction, { opening_float: "500.000", key: k2 });
    expect((await shiftsOf(sari)).at(-1)).toMatchObject({ float_from: own });
    expect(await act(sari, tutup.openAction, { opening_float: "500.000", key: k2 })).toEqual(again);
    expect((await act(sari, tutup.openAction, { opening_float: "400.000", key: k2 })).error).toBeTruthy(); // another amount under the same key
    // everything banked: the empty own drawer is gone on with, so money that was not counted before shows as a difference (P13)
    const s2 = (await shiftsOf(sari)).at(-1)!.id as string; await count(sari, s2, 500_000);
    const { handoverId: empty } = await w.as(sari, (db) => handOver(db, key(), s2, { toBank: 500_000, toPetty: 0, receivedBy: nia.staffId, note: null }));
    await act(sari, tutup.openAction, { opening_float: "50.000" });
    expect((await shiftsOf(sari)).at(-1)).toMatchObject({ float_from: empty, f: 50_000 });
    expect(await expected((await shiftsOf(sari)).at(-1)!.id)).toBe(0);
    // a page of before 0677 that says "take"
    const { people: [dewi, tia] } = await desk("Dewi", "Tia");
    const x = await leaves(dewi);
    expect((await act(tia, tutup.openAction, { opening_float: "500.000", drawer: "take" })).go).toContain("/kasir/tutup/");
    expect(await shiftsOf(tia)).toMatchObject([{ float_from: x }]);
  });
  it("the owner looks at one branch and opens at another: the floats of that one are offered", async () => {
    const a = await desk("Nia"); const f = await leaves(a.people[0]); const b = await desk("Dewi");
    io.ctx = await resolveContext(w.app, w.OWN.acc, { tenantId: w.OWN.tenantId, actingRole: "owner", activeBranchId: undefined } as never);
    const d = await loadShifts({ branch: b.b });
    expect(d.kind === "ok" && d.drawers.filter((x) => x.branch_id === a.b).map((x) => x.id)).toEqual([f]);
    const at = (branch: string, o: Record<string, string> = {}) => act(w.OWN, tutup.openAction, { opening_float: "0", branch, ...o });
    expect((await at(a.b)).error).toContain("Pilih laci");
    expect((await at("")).error).toBe("Pilih cabang.");
    expect((await at(b.b)).go).toContain("/kasir/tutup/");
    await count(w.OWN, (await shiftsOf(w.OWN)).at(-1)!.id, 0);
  });
  it.each(["bad", "00000000-0000-4000-8000-000000000000", "other clinic"])("a cookie that names a branch the clinic does not have (%s) leaves the page whole", async (branch) => {
    const other = branch === "other clinic" ? w.B.b1 : branch;
    for (const p of [w.OWN, w.FIN]) {
      io.jar.set("kasir_laci", `${p.staffId}.${other}.${branch === "bad" ? "x" : crypto.randomUUID()}.`);
      const page = await shiftsPage(p);
      expect(page).toContain("Buka shift untuk saya sendiri");
      expect(page).not.toContain("Uang tunai masuk ke laci");
    }
  });
  it("a refused drawer leaves the form also when the drawers cannot be read again", async () => {
    const { people: [dewi, sari] } = await desk("Dewi", "Sari", "Tia");
    const s = await open(dewi); const inv = await issued(sari);
    await count(dewi, s, 0);
    io.pools = 1; // the command has its connection, the look afterwards has none
    const refused = await takeBill(sari, inv, { drawer: `shift:${s}` });
    expect(refused.error).toBe("Laci itu baru saja ditutup. Terima lagi, lalu pilih laci bila ditanya.");
    expect(after({ drawers: [{ value: `shift:${s}`, label: "" }], choice: `shift:${s}`, asked: 1 }, refused)).toMatchObject({ drawers: [], choice: "" });
    io.pools = Infinity;
    expect((await takeBill(sari, inv)).ok).toContain("Pembayaran diterima");
  });

  // ── the sixth outside review ──
  const linkOf = async (from: string) => (await sql(`select shift_id from cash_float_links where from_shift_id = $1`, [from])).map((r) => r.shift_id as string);
  const explainOnly = async (s: string) => (await sql(`select cash_shift_explain_only($1, $2)::float8 n`, [w.A.tenantId, s]))[0].n as number | null;
  const options = (p: P) => w.as(p, (db) => drawerOptions(db, { kind: "branch", id: null }));
  const refuse = async (countId: string) => w.as(w.OWN, async (db) => decideApproval(db, (await sql(`select approval_id from cash_shift_counts where id = $1`, [countId]))[0].approval_id, false, "Jelaskan dulu"));
  const change = async (boss: P, to: P, amount: number) => { await w.as(boss, (db) => countPettyCash(db, key(), boss.branch!, { counted: 300_000, start: true })); await w.as(boss, (db) => recordMove(db, key(), null, { kind: "drawer", amount, date: dayAt(), drawerOf: to.staffId })); };
  /** The whole life of a shift at another time, as if the clock had stood there. */
  async function moved(shift: string, to: string) {
    const o = await w.owner.connect();
    try {
      await o.query("begin"); await o.query("alter table cash_shifts disable trigger user");
      await o.query(`update cash_shifts set opened_at = $2::timestamptz, closed_at = case when closed_at is not null then $2::timestamptz end, settled_at = case when settled_at is not null then $2::timestamptz end where id = $1`, [shift, to]);
      for (const { g } of (await o.query(`select tgname g from pg_trigger where tgrelid = 'cash_shifts'::regclass and not tgisinternal`)).rows) await o.query(`alter table cash_shifts enable always trigger ${g}`);
      await o.query("commit");
    } finally { o.release(); }
  }
  it("change from petty cash between two shifts is not money of the drawer before: the true split is taken, one that counts the change twice is refused", async () => {
    const { people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    await change(budi, ani, 50_000);
    const s2 = await open(ani, 450_000); await count(ani, s2, 450_000); // Rp400.000 of yesterday and the change
    const give = (left: number) => why(w.as(ani, (db) => handOver(db, key(), s1, { toBank: 500_000 - left, toPetty: 0, receivedBy: budi.staffId, note: null })));
    expect([await give(450_000), await give(350_000), await give(400_000)]).toEqual(["ERR_INVALID_INPUT:next_without", "ERR_INVALID_INPUT:next_counted", "ok"]);
    expect(await expected(s2)).toBe(450_000);
  });
  it("the next shift is counted again but its amount is fixed: what it holds did not go to the bank", async () => {
    const { people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    const s2 = await open(ani, 500_000); const c = await w.as(ani, (db) => submitShiftCount(db, key(), s2, { countedCash: 510_000, reason: "Lebih saat dihitung" }));
    await open(ani, 510_000); await refuse(c.countId);
    expect([(await shiftsOf(ani))[1].state, await explainOnly(s2)]).toEqual(["recount", 510_000]);
    const give = (left: number) => why(w.as(ani, (db) => handOver(db, key(), s1, { toBank: 500_000 - left, toPetty: 0, receivedBy: budi.staffId, note: null })));
    expect([await give(0), await give(500_000)]).toEqual(["ERR_INVALID_INPUT:next_counted", "ok"]);
  });
  it("a drawer counted as nothing goes on too: refused afterwards, its amount stays, whatever the clock says; it holds nothing, so nobody is asked and no float is hidden", async () => {
    const { people: [ani, nia] } = await desk("Ani", "Nia");
    const s1 = await open(ani, 500_000); const c = await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 0, reason: "Laci kosong" }));
    expect(await options(ani)).toMatchObject({ ask: false, floats: [] });
    await pay(ani, null, [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    expect(await linkOf(s1)).toEqual([s2]);
    await moved(s2, "2026-12-25T01:00:00Z"); await refuse(c.countId);
    expect(await explainOnly(s1)).toBe(0);
    const h = await leaves(nia, 300_000);
    expect((await options(ani)).floats.map((f) => f.handover_id)).toEqual([h]);
    await pay(ani, `float:${h}`);
    expect(await expected(s2)).toBe(1_150_000);
    const { people: [sari] } = await desk("Sari"); // closed with nothing
    const e1 = await open(sari); await count(sari, e1, 0); await pay(sari, null);
    expect(await linkOf(e1)).toEqual([(await shiftsOf(sari)).at(-1)!.id]);
  });
  it("a drawer of before the start date is never divided: it brings no money into the next shift and hides no float", async () => {
    const { people: [ani, nia] } = await desk("Ani", "Nia");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000); await moved(s1, "2026-12-20T01:00:00Z");
    const h = await leaves(nia, 300_000);
    expect((await options(ani)).floats.map((f) => f.handover_id)).toEqual([h]);
    await pay(ani, null);
    expect(await expected((await shiftsOf(ani)).at(-1)!.id)).toBe(1_150_000);
    expect(await why(divide(ani, s1))).toBe("ERR_VERSION_CONFLICT:before_start");
  });
  it("another drawer was opened: the one before can still be counted again, and it is on the list of what is not divided", async () => {
    const { people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani, 500_000); const c = await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 600_000, reason: "Lebih saat dihitung" }));
    const s2 = await open(ani, 900_000, { from: null }); await refuse(c.countId);
    expect(await explainOnly(s1)).toBeNull();
    expect(await why(w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 500_000, reason: "Salah hitung" })))).toBe("ok");
    await count(ani, s2, 900_000);
    expect((await w.as(budi, (db) => undivided(db, null))).map((x) => x.id).sort()).toEqual([s1, s2].sort());
  });
  it("a payment without cash that would open the shift on one of two own drawers asks first; with one drawer, or none of her own, it does not", async () => {
    const x = await both(); const inv = await issued(x.ani); const card = { "m:0": "transfer", "d:0:bank": "BCA" };
    const q = await takeBill(x.ani, inv, card);
    expect([q.shift, q.drawers?.map((d) => d.value)]).toEqual([true, [`last:${x.s2}`, `float:${x.h}`, "own"]]);
    expect((await shiftsOf(x.ani)).filter((s) => s.state === "open")).toEqual([]);
    expect((await takeBill(x.ani, inv, { ...card, drawer: `float:${x.h}` })).ok).toContain("Pembayaran diterima");
    expect((await shiftsOf(x.ani)).at(-1)).toMatchObject({ state: "open", float_from: x.h });
    expect((await takeBill(x.ani, await issued(x.ani))).drawers).toBeUndefined();
    const { people: [nia, dewi, sari, budi] } = await desk("Nia", "Dewi", "Sari", "Budi");
    await leaves(nia); await leaves(dewi); await leaves(budi, 100_000);
    expect((await takeBill(sari, await issued(sari), card)).ok).toContain("Pembayaran diterima"); // nothing is decided yet: asked at the first cash
    expect((await takeBill(sari, await issued(sari))).drawers?.length).toBeGreaterThan(3);
  });
  it("change that lies in the drawer before the first payment is expected, whether the drawer was named or not", async () => {
    for (const [said, empty] of [[null, false], ["own", false], [null, true], ["own", true]] as const) {
      const { people: [ani, budi] } = await desk("Ani", "Budi");
      if (empty) await banked(ani, budi);
      await change(budi, ani, 50_000); await pay(ani, said);
      const s = (await shiftsOf(ani)).at(-1)!.id as string;
      expect([said, empty, await expected(s)]).toEqual([said, empty, 900_000]);
      expect((await sql(`select approval_id, counted_cash = expected_cash even from cash_shift_counts where id = $1`, [(await count(ani, s, 900_000)).countId]))[0]).toEqual({ approval_id: null, even: true });
    }
  });
  it("the drawer counted last and another drawer are two answers; the first is refused once that drawer was divided", async () => {
    const x = await both(); const inv = await issued(x.ani);
    expect((await takeBill(x.ani, inv)).drawers!.map((d) => [d.value, d.label.replace(/\d\d\.\d\d/, "T")]))
      .toEqual([[`last:${x.s2}`, "Laci saya yang belum dibagi, T, Rp200.000"], [`float:${x.h}`, "Laci saya, T, Rp300.000"], ["own", "Laci lain dengan uang terpisah"]]);
    const h2 = await divide(x.ani, x.s2);
    const again = await takeBill(x.ani, inv, { drawer: `last:${x.s2}` });
    expect([again.error, again.drawers?.map((d) => d.value)]).toEqual(["Ada uang yang ditinggalkan di cabang ini. Pilih laci yang Anda pakai.", [`float:${h2}`, `float:${x.h}`, `float:${x.hN}`, "own"]]);
    expect(await why(pay(x.ani, `last:${x.s2}`))).toBe("ERR_VERSION_CONFLICT:drawer_waits");
    expect((await shiftsOf(x.ani)).filter((s) => s.state === "open")).toEqual([]);
    const y = await both(); await pay(y.ani, "own"); // another drawer: the one counted last waits to be divided
    expect([await linkOf(y.s2), await expected((await shiftsOf(y.ani)).at(-1)!.id)]).toEqual([[], 850_000]);
    const z = await both(); const mixed = await pay(z.ani, `last:${z.s2}`, [cash(350_000), edc(500_000)]); // two rows, one answer
    expect(await linkOf(z.s2)).toEqual([(await rows(mixed.receipt_id))[1].shift_id]);
    // one drawer, divided while the question was open: nothing is left to choose, and the next press goes on with it
    const { people: [ani, dewi] } = await desk("Ani", "Dewi"); const s1 = await open(ani, 200_000); await count(ani, s1, 200_000); await open(dewi, 0); const bill = await issued(ani);
    expect((await takeBill(ani, bill)).drawers!.map((d) => d.value)).toEqual([expect.stringMatching(/^shift:/), `last:${s1}`, "own"]);
  });
  it("the float of a colleague that comes into an open shift is told on the receipt too", async () => {
    const { people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const a = await leaves(nia); await leaves(dewi); await pay(sari, null, [edc(850_000)]); const s = (await shiftsOf(sari))[0].id;
    expect(await takeBill(sari, await issued(sari), { drawer: `float:${a}` })).toMatchObject({ taken: { shift: s, amount: 500_000, from: "Nia", joined: true }, opened: null });
  });
  it("two own drawers that are not divided: only the one counted last is offered, once", async () => {
    const { people: [ani] } = await desk("Ani");
    for (const n of [300_000, 200_000]) { const s = await open(ani, n, { from: null }); await count(ani, s, n); }
    expect((await options(ani)).floats.map((f) => [f.handover_id, f.left])).toEqual([[null, 200_000]]);
    expect(await choices(ani)).toEqual(["Laci saya yang belum dibagi, T, Rp200.000"]);
  });

  // ── the seventh outside review: what was posted is done exactly or refused, never dropped and never replaced by the default order ──
  const TRANSFER = { "m:0": "transfer", "d:0:bank": "BCA" };
  const HOW = {
    cash: (p: P, inv: string, drawer: string | null) => takeBill(p, inv, drawer === null ? {} : { drawer }),
    "without cash": (p: P, inv: string, drawer: string | null) => takeBill(p, inv, { ...TRANSFER, ...(drawer === null ? {} : { drawer }) }),
    "Buka Kasir": (p: P, _inv: string, drawer: string | null) => act(p, tutup.openAction, { opening_float: "200.000", ...(drawer === null ? {} : { drawer: drawer.replace("float:", "") }) }),
  };
  const CHANGES: Record<string, (x: Awaited<ReturnType<typeof both>> & { budi: P; tia: P; dewi: P }) => Promise<unknown>> = {
    "nothing changed": async () => {},
    "divided, nothing stays": async (x) => w.as(x.budi, (db) => handOver(db, key(), x.s2, { toBank: 200_000, toPetty: 0, receivedBy: x.budi.staffId, note: null })),
    "divided, all of it stays": async (x) => divide(x.ani, x.s2),
    "a colleague took the float": async (x) => open(x.tia, 300_000, { from: x.h }),
    "nothing waits any more": async (x) => { await CHANGES["divided, nothing stays"](x); await open(x.tia, 300_000, { from: x.h }); await open(x.dewi, 100_000, { from: x.hN }); },
    "her shift opened meanwhile with the drawer counted last": async (x) => pay(x.ani, `last:${x.s2}`, [edc(850_000)]),
    "her shift opened meanwhile with another drawer": async (x) => pay(x.ani, "own", [edc(850_000)]),
    "her shift opened with the drawer counted last, which was divided then": async (x) => { await pay(x.ani, `last:${x.s2}`, [edc(850_000)]); await divide(x.ani, x.s2); },
  };
  // new: a shift opens; hers: the one that is open; then the drawers it goes on with. s2: counted last; h: her float. A word with _ is the refusal; asked: the question.
  const TABLE: Record<keyof typeof HOW, Record<string, string[]>> = {
    cash: {
      last: ["new s2", "drawer_waits", "drawer_waits", "new s2", "drawer_waits", "hers s2", "hers s2", "drawer_waits"],
      own: ["new", "new", "new", "new", "new", "drawer_decided", "hers", "drawer_decided"],
      float: ["new h", "new h", "new h", "drawer_taken", "drawer_taken", "drawer_decided", "hers h", "drawer_decided"],
      shift: ["Sari", "Sari", "Sari", "Sari", "Sari", "Sari", "Sari", "Sari"],
      none: ["asked", "asked", "asked", "asked", "asked", "asked", "asked", "hers s2"], // the last: her shift holds a float by now, so its drawer is decided
    },
    "without cash": {
      last: ["new s2", "drawer_waits", "drawer_waits", "new s2", "drawer_waits", "hers s2", "hers s2", "drawer_waits"],
      own: ["new", "new", "new", "new", "new", "drawer_decided", "hers", "drawer_decided"],
      float: ["new h", "new h", "new h", "drawer_taken", "drawer_taken", "drawer_decided", "hers h", "drawer_decided"],
      shift: Array(8).fill("no_drawer"),
      none: ["asked", "asked", "asked", "new s2", "new s2", "hers s2", "hers", "hers s2"], // s2 left with nothing goes on too: an amount that is typed or found there is a difference (P13)
    },
    "Buka Kasir": {
      last: ["new s2", "drawer_waits", "drawer_waits", "new s2", "drawer_waits", "shift_open", "shift_open", "shift_open"],
      own: ["new", "new", "new", "new", "new", "shift_open", "shift_open", "shift_open"],
      float: ["new h", "new h", "new h", "drawer_taken", "drawer_taken", "shift_open", "shift_open", "shift_open"],
      shift: Array(8).fill("no_drawer"),
      none: ["drawer_waits", "drawer_waits", "drawer_waits", "new s2", "new s2", "shift_open", "shift_open", "shift_open"],
    },
  };
  const SAID: [RegExp, string][] = [[/^Ada uang yang ditinggalkan/, "drawer_waits"], [/^Uang itu sudah dilanjutkan/, "drawer_taken"], [/^Shift Anda sudah memegang/, "drawer_decided"], [/sudah terbuka/, "shift_open"], [/^(Pilih laci yang Anda pakai\.|Laci itu tidak bisa dipakai)/, "no_drawer"]];
  it.each(Object.keys(HOW).flatMap((how) => Object.keys(CHANGES).map((change) => [how as keyof typeof HOW, change] as const)))("%s, %s between the question and the press: each choice is done exactly or refused", async (how, change) => {
    for (const [choice, expected1] of Object.entries(TABLE[how])) {
      const x = await both(); const [sari, budi, tia, dewi] = await Promise.all((["fo_cashier", "manager", "fo_cashier", "fo_cashier"] as const).map((role) => w.person(w.A, role, x.b)));
      const sariShift = await open(sari, 0, { from: null }); const inv = await issued(x.ani);
      await CHANGES[change]({ ...x, budi, tia, dewi });
      const mine = async () => (await shiftsOf(x.ani)).find((s) => s.state === "open")?.id as string | undefined;
      const had = await mine(); const before = await book();
      const posted = { last: `last:${x.s2}`, own: "own", float: `float:${x.h}`, shift: `shift:${sariShift}`, none: null }[choice]!;
      const r = await HOW[how](x.ani, inv, posted);
      let got: string;
      if (!r.ok && !r.go) {
        got = r.error ? SAID.find(([say]) => say.test(r.error!))?.[1] ?? r.error : r.drawers?.length ? "asked" : JSON.stringify(r);
        expect(await book(), `${choice}: a refusal stores nothing`).toEqual(before);
      } else {
        const at = r.receipt ? (await rows(r.receipt))[0].shift_id as string : (await mine())!;
        const from = (await sql(`select k.from_shift_id = $2 last from cash_float_links k where k.shift_id = $1`, [at, x.s2])).map((y) => (y.last ? " s2" : " h"));
        got = at === sariShift ? "Sari" : `${at === had ? "hers" : "new"}${from.join("")}`;
      }
      expect(got, choice).toBe(expected1[Object.keys(CHANGES).indexOf(change)]);
    }
  });
  it("another drawer beside an own one that brings nothing: that one is not gone on with, so its count can still be corrected", async () => {
    for (const how of ["own", "Buka Kasir"]) {
      const { people: [ani] } = await desk("Ani");
      const s1 = await open(ani, 500_000); const c = await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 0, reason: "Laci kosong" }));
      if (how === "own") await pay(ani, "own"); else await open(ani, 0, { from: null });
      expect(await linkOf(s1), how).toEqual([]);
      await refuse(c.countId);
      expect(await explainOnly(s1), how).toBeNull(); // before: 0, and the money that was found after all could not be counted any more
      expect(await why(w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 500_000, reason: "Salah hitung" })))).toBe("ok");
    }
  });
  it("mixed receipt: the second row goes with the first, whichever drawer was said, also one that brings nothing", async () => {
    for (const said of ["last", "own", "float"]) {
      const x = await both(); const r = await pay(x.ani, said === "float" ? `float:${x.h}` : said === "last" ? `last:${x.s2}` : said, [cash(350_000), edc(500_000)]);
      const [a, c] = await rows(r.receipt_id);
      expect([c.shift_id, (await shiftsOf(x.ani)).filter((s) => s.state === "open").length], said).toEqual([a.shift_id, 1]);
      expect(await linkOf(x.s2), said).toEqual(said === "last" ? [a.shift_id] : []);
    }
  });
  it("a posted drawer that has no such form is refused by the database, not dropped, also when nothing would be asked", async () => {
    const { people: [ani] } = await desk("Ani"); const inv = await issued(ani); const before = await book();
    for (const drawer of ["laci", "float:1", "shift:", "last", "last:1"]) for (const o of [{}, TRANSFER]) expect((await takeBill(ani, inv, { ...o, drawer })).error, drawer).toBeTruthy();
    expect((await act(ani, tutup.openAction, { opening_float: "0", drawer: "last" })).error).toBe("Laci itu tidak bisa dipakai di sini. Pilih laci lain.");
    expect(await book()).toEqual(before);
    expect(await takeBill(ani, inv, { drawer: "" })).toMatchObject({ error: "Pilih laci dulu.", drawers: [{ value: "own" }] }); // a question on the screen is answered, also when it would not be asked any more
  });
  it("her own open shift in the question is that shift by its number: counted meanwhile, the money goes into no other one", async () => {
    const { people: [ani, sari] } = await desk("Ani", "Sari");
    await pay(ani, null, [edc(850_000)]); await open(sari); const s = (await shiftsOf(ani))[0].id as string; const inv = await issued(ani);
    expect((await takeBill(ani, inv)).drawers!.map((d) => [d.value, d.label, d.help]).at(-1)).toEqual([`shift:${s}`, "Laci saya sendiri", "Shift Anda yang sudah terbuka"]);
    expect((await takeBill(ani, inv, { drawer: `shift:${s}` })).ok).toContain("Pembayaran diterima");
    const next = await issued(ani); await count(ani, s, 850_000);
    expect((await takeBill(ani, next, { drawer: `shift:${s}` })).error).toContain("Laci itu baru saja ditutup");
    expect((await shiftsOf(ani)).filter((y) => y.state === "open")).toEqual([]);
  });
  it("the version before opens beside a float of a colleague, her own drawer was left empty: the amount she types is a difference (P13)", async () => {
    const { people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    const s1 = await open(ani, 500_000); await count(ani, s1, 500_000);
    const { handoverId } = await w.as(ani, (db) => handOver(db, key(), s1, { toBank: 500_000, toPetty: 0, receivedBy: budi.staffId, note: null }));
    const h = await leaves(nia, 300_000);
    const s2 = await open(ani, 200_000);
    expect((await shiftsOf(ani)).at(-1)).toMatchObject({ id: s2, float_from: handoverId });
    expect([await linkOf(s1), await expected(s2), (await w.as(ani, (db) => shiftCash(db, s2))).float?.difference]).toEqual([[s2], 0, 200_000]);
    expect(await listed(nia)).toEqual([h]);
  });
  it("a drawer counted as nothing is divided after the next shift began: what was typed there stays its opening money", async () => {
    for (const closed of [false, true]) for (const typed of [200_000, 0]) {
      const { people: [ani, budi] } = await desk("Ani", "Budi");
      const s1 = await open(ani); await count(ani, s1, 0);
      const s2 = await open(ani, typed); // the version before says nothing of a drawer: it goes on with s1
      expect([await linkOf(s1), await expected(s2)]).toEqual([[s2], typed]);
      if (closed) await count(ani, s2, typed);
      await divide(ani, s1);
      expect((await sql(`select cash_shift_base($1, $2)::float8 b, cash_shift_own($1, $2)::float8 o`, [w.A.tenantId, s2]))[0]).toEqual({ b: typed, o: typed });
      if (!closed) { expect(await expected(s2)).toBe(typed); await count(ani, s2, typed); }
      expect((await shiftsOf(ani)).at(-1)!.state).toBe("closed"); // no false difference
      expect(await why(w.as(ani, (db) => handOver(db, key(), s2, { toBank: typed, toPetty: 0, receivedBy: budi.staffId, note: null })))).toBe("ok");
    }
    // opened by a payment: the change of petty cash alone, before and after
    const { people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani); await count(ani, s1, 0); await change(budi, ani, 50_000); await pay(ani, null);
    const s2 = (await shiftsOf(ani)).at(-1)!.id as string; expect(await expected(s2)).toBe(900_000);
    await divide(ani, s1); expect(await expected(s2)).toBe(900_000);
  });
  it("a payment into a named float while the own drawer is not divided: that float alone, by its number", async () => {
    const x = await both(); await pay(x.ani, `float:${x.h}`);
    const s = (await shiftsOf(x.ani)).at(-1)!;
    expect(s).toMatchObject({ auto_opened: true, float_from: x.h, f: 300_000 });
    expect([await linkOf(x.s2), await expected(s.id)]).toEqual([[], 1_150_000]);
  });
  it("no role of the app reads the rows, of its own clinic or of another one; the readers answer for the own clinic only", async () => {
    const x = await both(); await pay(x.ani, `last:${x.s2}`);
    const B1 = await w.person(w.B, "fo_cashier", w.B.b1); const far = await open(B1, 100_000); await count(B1, far, 100_000); await open(B1, 100_000);
    expect([await linkOf(x.s2), await linkOf(far)].map((y) => y.length)).toEqual([1, 1]);
    for (const p of [x.ani, w.OWN, B1]) expect(await w.as(p, (db) => db.query(`select count(*) from cash_float_links`)).then(() => "read", (e: { code: string }) => e.code)).toBe("42501");
    expect((await sql(`select relrowsecurity r, (select count(*)::int from pg_policies where tablename = 'cash_float_links') p, (select count(*)::int from information_schema.role_table_grants where table_name = 'cash_float_links' and grantee in ('PUBLIC', 'clinic_app')) g from pg_class where oid = 'cash_float_links'::regclass`))[0]).toEqual({ r: true, p: 0, g: 0 });
    expect(await why(w.as(x.ani, (db) => shiftCash(db, far)))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(B1, (db) => shiftCash(db, x.s2)))).toContain("ERR_NOT_FOUND");
    expect(await why(w.as(B1, (db) => drawerOptions(db, { kind: "branch", id: x.b })))).toContain("ERR_NOT_FOUND");
    expect((await w.as(B1, (db) => floats(db, null))).filter((f) => f.branch_id === x.b)).toEqual([]);
  });

  // ── the eighth outside review: the drawer is named by its closed shift, and cash never goes where the cashier was not asked for this shift ──
  /** Ani counted Rp300.000 in one drawer and Rp200.000 in another; neither is divided. */
  async function two() {
    const { b, people: [ani, sari, budi] } = await desk("Ani", "Sari", "Budi");
    const s1 = await open(ani, 300_000); await count(ani, s1, 300_000);
    const s2 = await open(ani, 200_000, { from: null }); await count(ani, s2, 200_000);
    return { b, ani, sari, budi, s1, s2 };
  }
  const MEANWHILE: Record<string, (x: Awaited<ReturnType<typeof two>>) => Promise<unknown>> = {
    "nothing changed": async () => {},
    "a third drawer was counted": async (x) => count(x.ani, await open(x.ani, 100_000, { from: null }), 100_000),
    "the later one was divided": async (x) => divide(x.ani, x.s2),
    "her shift goes on with the later one": async (x) => pay(x.ani, null, [edc(850_000)]),
    "her shift opened with another drawer": async (x) => pay(x.ani, "own", [edc(850_000)]),
    "a shift went on with the later one and was counted": async (x) => { await pay(x.ani, null, [edc(850_000)]); await count(x.ani, (await shiftsOf(x.ani)).at(-1)!.id, 0); },
    "her shift with another drawer has cash": async (x) => pay(x.ani, "own"),
  };
  const PAID = { later: ["new s2", "new s2", "drawer_waits", "hers s2", "hers s2", "drawer_taken", "drawer_decided"], earlier: ["new s1", "new s1", "new s1", "drawer_decided", "hers s1", "new s1", "drawer_decided"] };
  const NAMED: Record<keyof typeof HOW, typeof PAID> = { cash: PAID, "without cash": PAID,
    "Buka Kasir": { later: ["new s2", "new s2", "drawer_waits", "shift_open", "shift_open", "drawer_taken", "shift_open"], earlier: ["new s1", "new s1", "new s1", "shift_open", "shift_open", "new s1", "shift_open"] } };
  it.each(Object.keys(HOW).flatMap((how) => Object.keys(MEANWHILE).map((change) => [how as keyof typeof HOW, change] as const)))("two drawers of one cashier, neither divided; %s, %s: the one that was named, or a refusal", async (how, change) => {
    for (const which of ["later", "earlier"] as const) {
      const x = await two(); const inv = await issued(x.ani); await MEANWHILE[change](x);
      const mine = async () => (await shiftsOf(x.ani)).find((s) => s.state === "open")?.id as string | undefined;
      const had = await mine(); const before = await book();
      const r = await HOW[how](x.ani, inv, `last:${which === "later" ? x.s2 : x.s1}`);
      let got: string;
      if (r.ok || r.go) {
        const at = r.receipt ? (await rows(r.receipt))[0].shift_id as string : (await mine())!;
        got = `${at === had ? "hers" : "new"}${(await sql(`select from_shift_id f from cash_float_links where shift_id = $1`, [at])).map((y) => (y.f === x.s1 ? " s1" : y.f === x.s2 ? " s2" : " ?")).join("")}`;
      } else { got = SAID.find(([say]) => say.test(r.error!))?.[1] ?? String(r.error); expect(await book()).toEqual(before); }
      expect(got, which).toBe(NAMED[how][which][Object.keys(MEANWHILE).indexOf(change)]);
    }
  });
  it("the drawer of a colleague, of another branch or clinic, or one that is open is no drawer to go on with undivided", async () => {
    const x = await two(); const s = await open(x.sari, 100_000); const here = await open(x.ani, 0, { from: null });
    const y = await two(); const B1 = await w.person(w.B, "fo_cashier", w.B.b1); const far = await open(B1, 100_000); await count(B1, far, 100_000);
    const tell = async (p: P, id: string) => [await why(pay(p, `last:${id}`)), await why(w.as(p, (db) => openShift(db, key(), { openingFloat: 0, from: `last:${id}` })))];
    for (const id of [here, far, y.s2, key()]) expect(await tell(x.sari, id)).toEqual(["ERR_NOT_FOUND:drawer not found", "ERR_VERSION_CONFLICT:shift_open"]);
    await count(x.sari, s, 100_000);
    expect(await tell(y.ani, s)).toEqual(["ERR_NOT_FOUND:drawer not found", "ERR_NOT_FOUND:drawer not found"]);
    expect(await tell(x.sari, x.s2)).toEqual(["ERR_NOT_FOUND:drawer not found", "ERR_NOT_FOUND:drawer not found"]);
    // her own, but of another branch
    const own = (await w.as(w.OWN, (db) => openShift(db, key(), { branchId: x.b, openingFloat: 100_000, from: null }))).shiftId; await count(w.OWN, own, 100_000);
    expect(await why(pay(w.OWN, `last:${own}`, [cash(850_000)], await issued(y.sari)))).toBe("ERR_NOT_FOUND:drawer not found");
    expect(await why(w.as(w.OWN, (db) => openShift(db, key(), { branchId: y.b, openingFloat: 0, from: `last:${own}` })))).toBe("ERR_NOT_FOUND:drawer not found");
  });
  it("one key of Buka Kasir, another undivided drawer said: a conflict; the same said again, also after it was divided: the same shift", async () => {
    const x = await two(); const k = key();
    const call = (o: object) => w.as(x.ani, async (db) => (await db.query(`select cash_shift_open($1, null, $2) id`, [k, JSON.stringify({ opening_float: 300_000, ...o })])).rows[0].id as string);
    const s3 = await call({ from: `last:${x.s1}` });
    expect(await linkOf(x.s1)).toEqual([s3]);
    for (const from of [`last:${x.s2}`, null, key()]) expect(await why(call({ from })), String(from)).toContain("ERR_IDEMPOTENCY_CONFLICT");
    await divide(x.ani, x.s1);
    expect(await call({ from: `last:${x.s1}` })).toBe(s3);
    for (const from of ["last", "last:1", `last:${x.s1} `, `shift:${x.s1}`]) expect(await why(w.as(x.sari, (db) => openShift(db, key(), { openingFloat: 0, from }))), from).toBe("ERR_INVALID_INPUT:drawer");
  });
  it("a drawer counted as nothing beside a colleague's float in one shift: naming that empty drawer does not put cash on the float", async () => {
    const { people: [ani, nia] } = await desk("Ani", "Nia");
    const s1 = await open(ani, 500_000); const c = await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 0, reason: "Laci kosong" }));
    await pay(ani, null, [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string; const h = await leaves(nia);
    expect(await linkOf(s1)).toEqual([s2]); await refuse(c.countId);
    const bill = await issued(ani);
    await w.as(ani, async (db) => { // the float is linked, no cash yet: a card payment that names it
      await db.query(`select set_config('app.cash_drawer', $1, true)`, [`float:${h}`]); await receivePayment(db, key(), bill, [edc(850_000)] as never);
    });
    expect((await sql(`select count(*)::int n from cash_float_links where shift_id = $1`, [s2]))[0].n).toBe(2);
    expect(await why(pay(ani, `last:${s1}`))).toBe("ERR_VERSION_CONFLICT:drawer_decided");
    expect(await why(pay(ani, `float:${h}`))).toBe("ok");
  });
  it("another drawer was said at a card payment: at the first cash the undivided one is offered and comes into the open shift, and the receipt says so", async () => {
    const { people: [ani] } = await desk("Ani"); const s1 = await open(ani, 200_000); await count(ani, s1, 200_000);
    await pay(ani, "own", [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string; const inv = await issued(ani);
    expect((await takeBill(ani, inv)).drawers!.map((d) => [d.value, d.label.replace(/\d\d\.\d\d/, "T")])).toEqual([[`last:${s1}`, "Laci saya yang belum dibagi, T, Rp200.000"], [`shift:${s2}`, "Laci lain dengan uang terpisah"]]);
    expect(await takeBill(ani, inv, { drawer: `last:${s1}` })).toMatchObject({ taken: null, opened: { shift: s2, joined: true, undivided: { shift: s1, counted: 200_000, blocked: null } } });
    expect(await linkOf(s1)).toEqual([s2]);
    expect((await takeBill(ani, await issued(ani))).opened).toBeNull(); // said once
    await divide(ani, s1); expect(await expected(s2)).toBe(1_900_000); // two payments and what stayed
  });
  // the drawer this browser remembers; on the screen: the question stands in the form and nothing is chosen
  it.each([
    ["no own shift", "no question on the screen", "Sari"], ["no own shift", "the question unanswered", "Pilih laci dulu."], ["no own shift", "own chosen", "Ani"],
    ["own shift opened by a card since", "no question on the screen", "Sari"], ["own shift opened by a card since", "the question unanswered", "Pilih laci dulu."], ["own shift opened by a card since", "own chosen", "Ani"],
    ["own shift opened in another browser since", "no question on the screen", "Ani"], ["the drawer was counted", "no question on the screen", "Ani"], ["the drawer was counted", "the question unanswered", "Pilih laci dulu."],
    ["chosen while the own shift was open", "no question on the screen", "Sari"],
  ])("a remembered drawer of Sari; %s; %s: %s", async (since, screen, to) => {
    const { people: [ani, sari] } = await desk("Ani", "Sari"); const s = await open(sari);
    if (since.startsWith("chosen while")) await pay(ani, null, [edc(850_000)]);
    expect((await takeBill(ani, await issued(ani), { drawer: `shift:${s}` })).drawer).toBe("Sari");
    if (since.includes("by a card")) expect((await takeBill(ani, await issued(ani), TRANSFER)).ok).toBeTruthy();
    if (since.includes("another browser")) await open(ani);
    if (since.includes("counted")) await count(sari, s, 850_000);
    const own = (await shiftsOf(ani)).find((y) => y.state === "open")?.id; const before = await book();
    const r = screen.startsWith("no question") ? await press(ani, await issued(ani)) : await takeBill(ani, await issued(ani), { drawer: screen === "own chosen" ? own ? `shift:${own}` : "own" : "" });
    if (r.receipt) expect((await rows(r.receipt))[0].shift_id === s ? "Sari" : "Ani").toBe(to);
    else { expect(r.error ?? "asked").toBe(to); expect(r.drawers!.length).toBeGreaterThan(0); expect((await book()).p).toBe(before.p); }
  });
  it("the page of the shifts names the remembered drawer until cash went into the own one", async () => {
    const { people: [ani, sari] } = await desk("Ani", "Sari"); const s = await open(sari);
    await takeBill(ani, await issued(ani), { drawer: `shift:${s}` }); expect(await shiftsPage(ani)).toContain("Uang tunai masuk ke laci Sari.");
    await takeBill(ani, await issued(ani), TRANSFER); expect(await shiftsPage(ani)).toContain("Uang tunai masuk ke laci Sari."); // and the form of a bill says the same
    await takeBill(ani, await issued(ani), { drawer: `shift:${(await shiftsOf(ani))[0].id}` }); expect(await shiftsPage(ani)).not.toContain("Uang tunai masuk ke laci Sari."); expect(io.jar.size).toBe(0);
  });
  it("a payment at one branch while the newest shift stands at another: the receipt names the shift of the bill", async () => {
    const a = await desk("Nia", "Dewi"); const b = await desk("Tia"); const boss = w.OWN; // works at every branch
    const h = await leaves(a.people[0]); await leaves(a.people[1]);
    const [billA, billA2, billB] = [await issued(a.people[0]), await issued(a.people[0]), await issued(b.people[0])];
    const mine = async (branch: string) => (await sql(`select id from cash_shifts where cashier_id = $1 and branch_id = $2 and state = 'open'`, [w.OWN.staffId, branch]))[0].id as string;
    expect((await takeBill(boss, billA, TRANSFER)).ok).toBeTruthy(); const sA = await mine(a.b);
    expect((await takeBill(boss, billB, TRANSFER)).opened).toMatchObject({ shift: await mine(b.b) }); // newer than sA
    expect(await takeBill(boss, billA2, { drawer: `float:${h}` })).toMatchObject({ taken: { shift: sA, amount: 500_000, from: "Nia", joined: true } });
    for (const branch of [a.b, b.b]) await count(w.OWN, await mine(branch), branch === a.b ? 1_350_000 : 0);
  });
  it("after a refused drawer the words say what the next press does, with cash and without", async () => {
    const { people: [nia, dewi, sari, tia] } = await desk("Nia", "Dewi", "Sari", "Tia");
    const h = await leaves(nia); await leaves(dewi, 100_000); await open(tia, 500_000, { from: h }); const inv = await issued(sari);
    for (const o of [TRANSFER, {}]) {
      const r = await takeBill(sari, inv, { ...o, drawer: `float:${h}` });
      expect([r.error!.replace(/\d\d\.\d\d/, "T"), r.drawers?.length]).toEqual("m:0" in o
        ? ["Uang itu sudah dilanjutkan di shift lain. Terima lagi, lalu shift Anda melanjutkan uang ini: Ditinggalkan Dewi, T, Rp100.000.", 0] : [expect.stringContaining("Pilih laci lain."), 3]);
    }
    await pay(sari, "own"); // her shift is decided: nothing to choose
    expect((await takeBill(sari, inv, { ...TRANSFER, drawer: `float:${h}` })).error).toBe("Uang itu sudah dilanjutkan di shift lain. Terima lagi, pembayarannya masuk ke shift Anda.");
  });
  it("a counted shift whose drawer before is still not divided: that money stands on the list of what is not divided, or in the opening amount", async () => {
    const { people: [ani] } = await desk("Ani"); const s1 = await open(ani, 200_000); await count(ani, s1, 200_000);
    await pay(ani, null, [edc(850_000)]); await count(ani, (await shiftsOf(ani)).at(-1)!.id, 0); // counted without that money
    expect(await shiftsPage(ani)).toMatch(/Uang yang belum dibagi.*Rp200\.000/);
    const { people: [nia] } = await desk("Nia"); const t1 = await open(nia, 200_000); await count(nia, t1, 200_000);
    const t2 = await open(nia, 200_000); await count(nia, t2, 200_000); // typed at the opening and counted: it is this money
    expect(await shiftPage(nia, t2)).toMatch(/Modal awal Rp200\.000/); expect(await shiftsPage(nia)).toMatch(/Uang yang belum dibagi.*Rp200\.000/);
  });
  it("a remembered drawer at a branch at which this person no longer works leaves the page whole", async () => {
    const x = await desk("Dewi"); const s = await open(x.people[0]);
    io.jar.set("kasir_laci", [w.FIN.staffId, x.b, s].join(".")); expect(await shiftsPage({ ...w.FIN, branch: x.b })).toContain("Uang tunai masuk ke laci Dewi.");
    expect(await shiftsPage(w.FIN)).not.toContain("Uang tunai masuk ke laci"); // every branch at once: true of one only
    const y = await desk("Rina"); io.jar.set("kasir_laci", [y.people[0].staffId, x.b, s].join(".")); // her branch is another one now
    expect(await shiftsPage(y.people[0])).toContain("Shift Kasir");
  });

  // ── the ninth outside review: cash goes into a colleague's drawer only when the form in front of the cashier says so ──
  const helping = async () => { const { people: [ani, sari] } = await desk("Ani", "Sari"); const s = await open(sari); return { ani, sari, s, first: async () => expect((await takeBill(ani, await issued(ani), { drawer: `shift:${s}` })).drawer).toBe("Sari") }; };
  it.each(["a page that was open before the drawer was chosen", "the own shift was opened with cash and counted since", "the drawers could not be read after a refusal", "a debt of another branch", "Isi Saldo", "a member deposit", "DP"])("a form that shows no drawer asks, it never puts cash with a colleague: %s", async (path) => {
    const { ani, sari, s, first } = await helping();
    const inv = await issued(ani); const page = await billForm(ani, inv);
    expect(page).toEqual({ posts: null, says: null });
    await first();
    if (path.startsWith("the own shift")) { await pay(ani, "own"); await count(ani, (await shiftsOf(ani)).at(-1)!.id, 850_000); }
    const pid = await w.patient(w.A, ani.branch!); const before = (await book()).p;
    let form: Record<string, string> = {};
    if (path.startsWith("the drawers could not")) {
      io.pools = 1; const refused = await takeBill(ani, inv, { drawer: `float:${key()}` }); io.pools = Infinity;
      expect(refused.drawers).toEqual([]); const left = after({ drawers: [{ value: "own", label: "" }], choice: "own", asked: 1 }, refused); expect(left.drawers).toEqual([]); form = {};
    }
    const r = path === "Isi Saldo" ? await topUp(ani, pid) : path === "a member deposit" ? await act(ani, paket.memberAction, { patient: pid, level: key(), method: "cash", amount: "100.000", branch: ani.branch! })
      : path === "DP" ? await takeDp(ani, await booking(ani.branch!)) : path.startsWith("a debt") ? await act(ani, paket.elsewhereAction, { kind: "package", target: key(), patient: pid, owed: "100000", method: "cash", amount: "100.000", branch: ani.branch! })
        : await takeBill(ani, inv, form);
    expect([r.error, r.drawers?.[0].value, r.drawers?.at(-1)!.value]).toEqual([undefined, `shift:${s}`, "own"]);
    expect([(await book()).p, (await shiftsOf(sari)).length]).toEqual([before, 1]);
  });
  it.each([
    ["nothing since", "Sari"], ["a card payment opened the own shift", "Sari"], ["the own shift was opened in another browser", null], ["cash went into the own drawer", null], ["that drawer was counted", null], ["Ganti Laci", null], ["the bill of another branch", null], ["somebody else at this browser", null],
  ] as const)("the bill page names the drawer it will use, and that one is used: %s", async (since, name) => {
    const { ani, sari, s, first } = await helping(); const inv = await issued(ani); await first();
    let p = ani, bill = inv;
    if (since.startsWith("a card")) expect((await takeBill(ani, await issued(ani), TRANSFER)).ok).toBeTruthy();
    if (since.includes("another browser")) await open(ani);
    if (since.startsWith("cash went")) { expect((await takeBill(ani, await issued(ani), { drawer: "own" })).ok).toBeTruthy(); await count(ani, (await shiftsOf(ani)).at(-1)!.id, 850_000); }
    if (since.startsWith("that drawer")) await count(sari, s, 850_000);
    if (since === "Ganti Laci") await kasir.changeDrawerAction();
    if (since.startsWith("the bill of")) { const far = await desk("Rina"); await open(far.people[0]); bill = await issued(far.people[0]); p = w.OWN; io.jar.set("kasir_laci", [w.OWN.staffId, ani.branch, s].join(".")); }
    if (since.startsWith("somebody")) { p = await w.person(w.A, "fo_cashier", ani.branch!); bill = await issued(p); }
    const page = await billForm(p, bill);
    expect(page).toEqual({ posts: name && `shift:${s}`, says: name });
    const r = await takeBill(p, bill, page.posts ? { drawer: page.posts } : {});
    if (name) expect([r.drawer, (await rows(r.receipt!))[0].shift_id]).toEqual([name, s]); else if (r.receipt) expect((await rows(r.receipt))[0].shift_id).not.toBe(s); else expect(r.drawers!.length).toBeGreaterThan(1);
  });
  it("Paket & Saldo and the member page: DP and Isi Saldo post the drawer they show, and that one gets the money", async () => {
    const { ani, sari, s, first } = await helping(); const pid = await w.patient(w.A, ani.branch!); await first();
    const page = (el: unknown) => markup(ani, () => createElement(el as never, { params: Promise.resolve({ patientId: pid }), searchParams: Promise.resolve({}) }));
    const forms = (h: string) => [...h.matchAll(/<form[^>]*aria-label="([^"]*)"[\s\S]*?<\/form>/g)].flatMap(([f, name]) => (/Isi saldo|Terima DP|Deposit member/.test(name) ? [[name, /name="drawer" value="([^"]*)"/.exec(f)?.[1] ?? null, f.includes("Uang tunai masuk ke laci ")]] : []));
    expect(forms(await page(PatientPage))).toEqual([["Isi saldo", `shift:${s}`, true]]);
    const r = await topUp(ani, pid, { drawer: `shift:${s}` }); expect(r).toMatchObject({ ok: expect.stringContaining("Saldo diisi"), drawer: "Sari" });
    await count(sari, s, 950_000);
    expect(forms(await page(PatientPage))).toEqual([["Isi saldo", null, false]]);
  });
  it("a debt of another branch in cash: the drawer that was named gets it, and the next form shows that drawer", async () => {
    const { ani, sari, s } = await helping(); const far = await desk("Rina"); const pid = await w.patient(w.A, ani.branch!);
    const visit = (await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [w.A.tenantId, far.b, pid, far.people[0].staffId]))[0].id as string;
    const debt = (await sql(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 150000, $5, $6, 'fo_cashier') returning id`, [w.A.tenantId, far.b, pid, visit, key(), far.people[0].staffId]))[0].id as string;
    const r = await act(ani, paket.elsewhereAction, { kind: "receivable", target: debt, patient: pid, owed: "150000", method: "cash", amount: "150.000", branch: ani.branch!, drawer: `shift:${s}` });
    expect(r.go).toContain("/kasir/struk/"); expect(await expected(s)).toBe(150_000); expect(await shiftsOf(sari)).toHaveLength(1);
    expect((await billForm(ani, await issued(ani))).says).toBe("Sari");
  });
  it("counted between the page and the press: the shown drawer is refused, and the next press does not go there or ask in vain", async () => {
    const { ani, sari, s, first } = await helping(); const inv = await issued(ani); await first();
    const page = await billForm(ani, inv); expect(page.posts).toBe(`shift:${s}`); await count(sari, s, 850_000);
    expect(await takeBill(ani, inv, { drawer: page.posts! })).toMatchObject({ error: "Laci itu baru saja ditutup. Terima lagi, uangnya masuk ke laci Anda.", drawers: [] });
    expect((await rows((await takeBill(ani, inv)).receipt!))[0].shift_id).toBe((await shiftsOf(ani)).at(-1)!.id);
  });
  // Every state of the two tables, with a colleague's drawer open: whatever is offered is taken when nothing changed in between.
  const STATES9: Record<string, () => Promise<{ ani: P; b: string }>> = {
    ...Object.fromEntries(Object.entries(CHANGES).map(([k, go]) => [`a float and a drawer: ${k}`, async () => { const x = await both(); const [sari, budi, tia, dewi] = await Promise.all((["fo_cashier", "manager", "fo_cashier", "fo_cashier"] as const).map((role) => w.person(w.A, role, x.b))); await open(sari, 0, { from: null }); await go({ ...x, budi, tia, dewi }); return x; }])),
    ...Object.fromEntries(Object.entries(MEANWHILE).map(([k, go]) => [`two drawers: ${k}`, async () => { const x = await two(); await open(x.sari, 0, { from: null }); await go(x); return x; }])),
    "nothing at all": async () => { const { b, people: [ani] } = await desk("Ani"); return { b, ani }; },
    "only an own shift with cash": async () => { const { b, people: [ani] } = await desk("Ani"); await pay(ani, null); return { b, ani }; },
  };
  it.each(Object.keys(STATES9).flatMap((s) => (["cash", "without cash", "Buka Kasir"] as const).map((how) => [s, how] as const)))("%s; %s: each offered drawer is accepted", async (state, how) => {
    for (let i = 0, n = 1; i < n; i++) {
      const { ani } = await STATES9[state](); const inv = await issued(ani); const with1 = how === "cash" ? {} : TRANSFER;
      if (how === "Buka Kasir") {
        await shiftsPage(ani); const d = await loadShifts({}); if (d.kind !== "ok") throw new Error(d.kind);
        if (d.mine?.state === "open") return;
        const all = [...d.drawers.map((x) => x.id), "own"]; n = all.length;
        expect((await act(ani, tutup.openAction, { opening_float: "0", drawer: all[i] })).go, all[i]).toContain("/kasir/tutup/");
        continue;
      }
      const q = await takeBill(ani, inv, { ...with1, drawer: "" }); const all = q.drawers!.map((x) => x.value); n = Math.max(1, all.length);
      expect(q.error, state).toBeTruthy();
      expect(await takeBill(ani, inv, { ...with1, ...(all.length ? { drawer: all[i] } : {}) }), all[i]).toMatchObject({ ok: expect.stringContaining("Pembayaran diterima") });
    }
  });
  it("without cash, the question unanswered and nothing left to choose: the form is told what the next press does, not offered a drawer that is refused", async () => {
    const { people: [ani] } = await desk("Ani"); await pay(ani, null); const inv = await issued(ani);
    expect(await takeBill(ani, inv, { ...TRANSFER, drawer: "" })).toMatchObject({ error: "Terima lagi, pembayarannya masuk ke shift Anda.", drawers: [] });
    expect((await takeBill(ani, inv, TRANSFER)).ok).toContain("Pembayaran diterima");
  });
  it("the open shift goes on with the own undivided drawer: the one question left is whose open drawer, and no closed drawer is offered or taken", async () => {
    const x = await two(); const s = await open(x.sari, 0, { from: null }); await pay(x.ani, null, [edc(850_000)]); const own = (await shiftsOf(x.ani)).at(-1)!.id as string;
    expect(await options(x.ani)).toMatchObject({ undecided: true, ask: true, floats: [], helpers: [{ shift_id: s }], own_shift: own });
    expect((await takeBill(x.ani, await issued(x.ani))).drawers!.map((d) => d.value)).toEqual([`shift:${s}`, `shift:${own}`]);
    await count(x.sari, s, 0); expect(await options(x.ani)).toMatchObject({ ask: false, floats: [] });
  });

  it.each(["a colleague's drawer that is divided", "a drawer of another branch", "an own drawer that is divided", "a float", "an open shift", "nonsense"])("a shift that opens on the way of another command while a drawer is said: exactly that one or a refusal (%s)", async (what) => {
    const { b, people: [ani, sari, budi] } = await desk("Ani", "Sari", "Budi");
    const pid = await w.patient(w.A, b); await w.as(ani, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: 100_000, cashTendered: 100_000 })); await count(ani, (await shiftsOf(ani))[0].id, 100_000); await divide(ani, (await shiftsOf(ani))[0].id);
    const r = await w.as(ani, (db) => requestPayout(db, key(), pid, null, { amount: 100_000, cause: "patient", reason: "Pasien pindah kota" })); await w.as(w.OWN, (db) => decideApproval(db, r.approval_id, true));
    const s1 = await open(sari, 300_000); await count(sari, s1, 300_000); const f = await divide(sari, s1); const own = await open(ani, 200_000, { from: null }); await count(ani, own, 200_000); await divide(ani, own);
    const far = await desk("Rina"); const s2 = await open(far.people[0], 100_000); await count(far.people[0], s2, 100_000); const live = await open(budi, 0, { from: null });
    const said = { "a colleague's drawer that is divided": `last:${s1}`, "a drawer of another branch": `last:${s2}`, "an own drawer that is divided": `last:${own}`, "a float": `float:${f}`, "an open shift": `shift:${live}`, nonsense: "laci" }[what]!;
    const before = await book(); const n1 = (await shiftsOf(ani)).length;
    const got = await why(w.as(ani, async (db) => { await db.query(`select set_config('app.cash_drawer', $1, true)`, [said]); await payRefund(db, key(), r.refund_id, "cash"); }));
    expect(got).toMatch(/^ERR_(NOT_FOUND:drawer not found|VERSION_CONFLICT:drawer_waits|INVALID_INPUT:drawer)$/);
    expect([await book(), (await shiftsOf(ani)).length]).toEqual([before, n1]);
  });
  it("a payment that is taken back after its shift was counted, while a drawer is said: that drawer or a refusal, never an unchecked one", async () => {
    const raw = async (p: P, said: string, payment: string) => why(w.as(p, async (db) => { await db.query(`select set_config('app.cash_drawer', $1, true)`, [said]); await db.query("select a_test_reverse($1)", [payment]); }));
    await w.owner.query(`create or replace function public.a_test_reverse(p uuid) returns void language plpgsql security definer set search_path = public as $f$
      begin insert into payments select (jsonb_populate_record(null::payments, to_jsonb(y) || jsonb_build_object('id', gen_random_uuid(), 'shift_id', null, 'amount', -y.amount, 'seq', y.seq + 6, 'cash_tendered', null, 'change_given', null, 'reverses_payment_id', y.id, 'received_at', clock_timestamp()))).* from payments y where y.id = p; end $f$`);
    await w.owner.query(`grant execute on function public.a_test_reverse(uuid) to public`);
    await w.owner.query(`alter table payments disable trigger payments_guard`); // no writer gets here: a shift with a cancellation that waits is not counted, and a counted one refuses it (0490)
    try {
      const { people: [ani, sari] } = await desk("Ani", "Sari"); const r = await pay(ani, null); const id = (await sql(`select id from payments where receipt_id = $1`, [r.receipt_id]))[0].id as string;
      const s1 = (await shiftsOf(ani))[0].id as string; await count(ani, s1, 850_000);
      const s2 = await open(sari, 300_000); await count(sari, s2, 300_000); await divide(sari, s2);
      const n1 = (await shiftsOf(ani)).length;
      expect(await raw(ani, `last:${s2}`, id)).toContain("ERR_NOT_FOUND: drawer not found");
      expect(await raw(ani, "laci", id)).toContain("ERR_INVALID_INPUT: drawer");
      expect((await shiftsOf(ani)).length).toBe(n1); expect(await linkOf(s2)).toEqual([]);
      await open(ani, 0, { from: null }); expect(await raw(ani, `last:${s2}`, id)).toContain("ERR_NOT_FOUND: drawer not found"); // nor silently into the own shift that is open now
    } finally { await w.owner.query(`alter table payments enable always trigger payments_guard`); await w.owner.query(`drop function public.a_test_reverse(uuid)`); }
  });

  it.each(["counted as nothing, waits for the approval", "counted as nothing, no reason yet", "counted as nothing, nothing was missing", "counted, then counted again as nothing", "counted, then counted again as nothing, after the link"])("a shift goes on with S1, which brings nothing, and with S0: S1 can never be counted upwards (%s)", async (how) => {
    const { people: [ani] } = await desk("Ani");
    const s0 = await open(ani, 300_000); await count(ani, s0, 300_000);
    const s1 = await open(ani, how.includes("nothing was") ? 0 : 500_000, { from: null }); const again = (n: number, reason: string | null) => w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: n, reason }));
    const lateZero = how.endsWith("the link");
    let c: { countId: string } | null = null;
    if (how.startsWith("counted, then")) { await count(ani, s1, 100_000); if (!lateZero) c = await again(0, "Laci kosong"); }
    else if (how.includes("no reason")) await count(ani, s1, 0); else if (how.includes("nothing was")) await count(ani, s1, 0); else c = await again(0, "Laci kosong");
    await pay(ani, null, [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string; expect(await linkOf(s1)).toEqual([s2]);
    if (lateZero) { expect(await why(pay(ani, `last:${s0}`, [edc(850_000)]))).toBe("ERR_VERSION_CONFLICT:drawer_decided"); c = await again(0, "Laci kosong"); }
    const joined = await why(pay(ani, `last:${s0}`, [edc(850_000)]));
    expect(joined).toBe(how.includes("no reason") ? "ERR_VERSION_CONFLICT:drawer_decided" : "ok"); // still free to change: it may hold money, so nothing comes in beside it
    if (c) await refuse(c.countId);
    if (!how.includes("no reason")) expect(await why(again(100_000, "Ketemu uangnya"))).toMatch(/^ERR_/); else expect(await why(again(100_000, "Ketemu uangnya"))).toBe("ok");
    expect((await sql(`select count(*)::int n from cash_floats_of($1, $2) f where f.holds`, [w.A.tenantId, s2]))[0].n).toBe(1);
    expect((await w.as(ani, (db) => shiftCash(db, s2))).undivided).toMatchObject({ shift: how.includes("no reason") ? s1 : s0 }); // one row, not an error
    // nothing is trapped: the count is explained, both are divided, the shift is counted
    if (c) expect(await why(again(0, "Memang kosong"))).toBe("ok");
    for (const s of how.includes("no reason") ? [s1] : [s1, s0]) expect(await why(w.as(w.OWN, async (db) => handOver(db, key(), s, { toBank: 0, toPetty: 0, receivedBy: null, note: null, countedAgain: Number((await sql(`select counted_cash n from cash_shift_counts where shift_id = $1 order by seq desc limit 1`, [s]))[0].n) }))), s === s1 ? "S1" : "S0").toBe("ok");
    const n9 = await expected(s2); expect(n9).toBe(how.includes("no reason") ? 100_000 : 300_000); expect(await why(count(ani, s2, n9))).toBe("ok"); expect((await shiftsOf(ani)).find((s) => s.id === s2)!.state).toBe("closed");
  });
  it("the guard refuses an own drawer that was divided with nothing left, unless the shift was opened on it", async () => {
    const { b, people: [ani, budi] } = await desk("Ani", "Budi"); const s1 = await open(ani, 200_000); await count(ani, s1, 200_000);
    const s2 = await open(ani, 100_000, { from: null }); await count(ani, s2, 100_000);
    await w.as(ani, (db) => handOver(db, key(), s1, { toBank: 200_000, toPetty: 0, receivedBy: budi.staffId, note: null })); await pay(ani, "own", [edc(850_000)]); const s3 = (await shiftsOf(ani)).at(-1)!.id;
    const put = (from: string) => w.owner.query(`insert into cash_float_links (tenant_id, branch_id, from_shift_id, shift_id) values ($1, $2, $3, $4)`, [w.A.tenantId, b, from, s3]).then(() => "in", (e: { code: string }) => e.code);
    expect([await put(s1), await put(s2)]).toEqual(["42501", "in"]);
    // opened on the drawer that was left empty (P13): that one stands in float_from
    const x = await desk("Nia", "Budi"); const nia = x.people[0]; const t1 = await open(nia, 200_000); await count(nia, t1, 200_000);
    await w.as(nia, (db) => handOver(db, key(), t1, { toBank: 200_000, toPetty: 0, receivedBy: x.people[1].staffId, note: null }));
    await pay(nia, null); expect(await linkOf(t1)).toEqual([(await shiftsOf(nia)).at(-1)!.id]);
  });
  it("one key of Buka Kasir, other drawer words, through the command: a conflict for every other request; the same request is answered after a payment, a late division and a count", async () => {
    const x = await two(); const h = await leaves(x.sari, 100_000); const k = key();
    const ask = (o: object) => w.as(x.ani, (db) => openShift(db, k, { openingFloat: 200_000, ...o })).then((r) => r.shiftId, (e: { code: string }) => e.code);
    const BODIES: Record<string, object> = { nothing: {}, "another drawer": { from: null }, "take over": { takeOver: true }, "no take over": { takeOver: false }, "the later one": { from: `last:${x.s2}` }, "the earlier one": { from: `last:${x.s1}` }, "a float": { from: h } };
    const s = await ask({ from: `last:${x.s2}` });
    const others = async () => Object.fromEntries(await Promise.all(Object.entries(BODIES).filter(([n1]) => n1 !== "the later one").map(async ([n1, o]) => [n1, await ask(o)])));
    const all = Object.fromEntries(Object.keys(BODIES).filter((n1) => n1 !== "the later one").map((n1) => [n1, "ERR_IDEMPOTENCY_CONFLICT"]));
    expect(await others()).toEqual(all);
    await pay(x.ani, null); await divide(x.ani, x.s2); await count(x.ani, s, 1_050_000);
    expect(await ask({ from: `last:${x.s2}` })).toBe(s); expect(await others()).toEqual(all);
    // nothing to go on with: `null` and no word leave the same rows, and are still two requests
    const { people: [nia] } = await desk("Nia"); const k2 = key(); const say = (o: object) => w.as(nia, (db) => openShift(db, k2, { openingFloat: 0, ...o })).then((r) => r.shiftId, (e: { code: string }) => e.code);
    const s9 = await say({ from: null }); expect([await say({}), await say({ takeOver: true }), await say({ from: null })]).toEqual(["ERR_IDEMPOTENCY_CONFLICT", "ERR_IDEMPOTENCY_CONFLICT", s9]);
  });
  it("two drawers behind one shift, both divided afterwards: neither hand-over is refused and no money is lost", async () => {
    const { people: [ani, budi] } = await desk("Ani", "Budi"); const s0 = await open(ani, 300_000); await count(ani, s0, 300_000);
    const s1 = await open(ani, 200_000, { from: null }); await count(ani, s1, 200_000); await pay(ani, null, [edc(850_000)]); const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    expect(await why(w.as(ani, (db) => handOver(db, key(), s1, { toBank: 200_000, toPetty: 0, receivedBy: budi.staffId, note: null })))).toBe("ok");
    expect(await why(pay(ani, `last:${s0}`))).toBe("ok"); expect([await linkOf(s1), await linkOf(s0)]).toEqual([[s2], [s2]]);
    expect(await why(divide(ani, s0))).toBe("ok");
    expect(await expected(s2)).toBe(1_150_000);
    expect(await shiftPage(ani, s2)).toContain("Rp300.000 dari Ani, dilanjutkan setelah shift ini dibuka");
  });
  it("change that was put into an open drawer cannot be taken back out of a float a colleague left", async () => {
    const { people: [ani, nia, budi] } = await desk("Ani", "Nia", "Budi");
    await w.as(budi, (db) => countPettyCash(db, key(), budi.branch!, { counted: 300_000, start: true }));
    const fill = (to: P) => w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 50_000, date: dayAt(), drawerOf: to.staffId })).then((r) => r.moveId); const back = (id: string) => why(w.as(budi, (db) => reverseMove(db, key(), id, "Salah laci")));
    const s1 = await open(ani, 100_000); const m1 = await fill(ani); await count(ani, s1, 150_000); await divide(ani, s1);
    const before = await fill(nia); await leaves(ani, 200_000, null); // she has no shift yet
    expect(await back(m1)).toContain("drawer_counted"); expect(await back(before)).toBe("ok");
    const h = (await listed(nia)).at(-1)!; await pay(nia, `float:${h}`); const s = (await shiftsOf(nia)).at(-1)!; const left = Number((await sql(`select float_left n from cash_shift_handovers where id = $1`, [h]))[0].n);
    expect([s.f, await expected(s.id)]).toEqual([left, left + 850_000]);
  });
  it("an older drawer that is not divided stays on the page of the shifts after a newer one was divided", async () => {
    const x = await two(); expect(await shiftsPage(x.ani)).toMatch(/belum dibagi.*Rp200\.000/); await divide(x.ani, x.s2);
    const page = await shiftsPage(x.ani); expect(page).toMatch(/Uang yang belum dibagi.*Rp300\.000/); expect((await options(x.ani)).floats.map((f) => f.undivided)).toEqual([null]);
    expect(await why(divide(x.ani, x.s1))).toBe("ok");
  });
  it.each(["", "0"])("a split payment whose cash row is empty (%s): refused at that row, nothing is stored and nothing is asked", async (empty) => {
    const { people: [ani, sari] } = await desk("Ani", "Sari"); await open(sari); const inv = await issued(ani); const before = await book();
    const r = await takeBill(ani, inv, { "m:0": "transfer", "a:0": "850.000", "d:0:bank": "BCA", "m:1": "cash", "a:1": empty });
    expect(r).toMatchObject({ error: "Isi jumlah setiap metode dalam rupiah.", fields: { "a:1": expect.any(String) } }); expect(r.drawers).toBeUndefined(); expect(await book()).toEqual(before);
  });

  // ── the drawer before is not divided yet (decision of the coordinator) ──
  it("the shift goes on with an own drawer that is not divided: receipt, shift page and closing form name it and its last count, and the way to divide it", async () => {
    const { people: [ani] } = await desk("Ani Lestari");
    const s1 = await open(ani, 200_000); await count(ani, s1, 200_000);
    const r = await takeBill(ani, await issued(ani), TRANSFER); const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    expect(r).toMatchObject({ taken: null, opened: { shift: s2, amount: 0, undivided: { shift: s1, counted: 200_000, blocked: null } } });
    const said = "melanjutkan laci Anda yang belum dibagi, hitungan terakhir Rp200.000. Bagi uangnya dulu";
    const page = await shiftPage(ani, s2);
    expect(page.split(said).length - 1).toBe(2); // the facts and the closing form
    expect(page.indexOf(said, page.indexOf("Tutup kasir"))).toBeLessThan(page.indexOf("Uang tunai di laci (Rp)"));
    expect(page).toContain("Bagi Uang");
    expect(await why(count(ani, s2, 200_000))).toBe("ok"); expect((await shiftsOf(ani)).at(-1)!.state).toBe("recount"); // what the words warn of
    expect(await shiftPage(ani, s2)).toContain(said); // still, while it is counted again
    await divide(ani, s1);
    const after1 = await shiftPage(ani, s2); expect(after1).not.toContain("belum dibagi"); expect(await expected(s2)).toBe(200_000);
  });
  it("who may not divide the drawer before is told who can", async () => {
    const { b, people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani, 9_000_000); await w.as(ani, (db) => submitShiftCount(db, key(), s1, { countedCash: 200_000, reason: "Kurang banyak saat dihitung" }));
    const s2 = await open(ani, 0);
    expect((await w.as(ani, (db) => shiftCash(db, s2))).undivided).toMatchObject({ shift: s1, counted: 200_000, blocked: "second" });
    expect(await shiftPage(ani, s2)).toContain("Selisihnya di atas batas, jadi manajer cabang atau Owner yang menghitung sekali lagi dan membagi uangnya.");
    expect((await w.as(budi, (db) => shiftCash(db, s2))).undivided).toMatchObject({ blocked: null });
    const { people: [sari] } = await desk("Sari"); // counted without a reason: counted again first
    const t1 = await open(sari, 500_000); await count(sari, t1, 400_000); const t2 = await open(sari, 0);
    expect((await w.as(sari, (db) => shiftCash(db, t2))).undivided).toMatchObject({ shift: t1, counted: 400_000, blocked: "recount" });
    expect(await shiftPage(sari, t2)).toContain("Selesaikan hitungan laci itu dulu, lalu bagi uangnya.");
    const fin: P = { ...w.FIN, branch: b }; // reads, divides nothing
    expect((await w.as(fin, (db) => shiftCash(db, s2))).undivided).toMatchObject({ blocked: "role" });
    // another drawer, or one that is divided or brings nothing: no such word
    const x = await both(); await pay(x.ani, "own");
    const own = (await shiftsOf(x.ani)).at(-1)!.id as string; expect((await w.as(x.ani, (db) => shiftCash(db, own))).undivided).toBeNull();
  });

  /** H0 of Ani waits; her S1 is counted and not divided; her S2 opened by a card payment and has seen no cash. Sari has no shift. A count of Nia waits for the manager. */
  async function busy() {
    const d = await desk("Ani", "Sari", "Nia", "Budi");
    const [ani, sari, nia, budi] = d.people;
    const { h0, s1 } = await twoDrawers(ani);
    await third(ani);
    await pay(ani, "own", [edc(850_000)]);
    const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
    const s3 = await open(nia, 100_000, { from: null });
    await w.as(nia, (db) => submitShiftCount(db, key(), s3, { countedCash: 90_000, reason: "Kurang saat dihitung" }));
    const approval = (await sql(`select approval_id from cash_shift_counts where shift_id = $1 and approval_id is not null`, [s3]))[0].approval_id as string;
    return { b: d.b, ani, sari, nia, budi, h0, s1, s2, approval };
  }
  type Busy = Awaited<ReturnType<typeof busy>>;
  type Write = [who: P, run: (db: pg.ClientBase) => Promise<unknown>];
  const payIn = async (p: P, choice: string | null): Promise<Write> => {
    const inv = await issued(p);
    return [p, async (db) => { if (choice) await db.query(`select set_config('app.cash_drawer', $1, true)`, [choice]); await receivePayment(db, key(), inv, [cash(850_000)] as never); }];
  };
  const divideIn = (p: P, s: string): Write => [p, (db) => handOver(db, key(), s, { toBank: 0, toPetty: 0, receivedBy: null, note: null })];
  const WRITERS: Record<string, (x: Busy) => Write | Promise<Write>> = {
    "open: this float": (x) => [x.sari, (db) => openShift(db, key(), { openingFloat: 300_000, from: x.h0 })],
    "open: take over (before 0677)": (x) => [x.sari, (db) => openShift(db, key(), { openingFloat: 300_000, takeOver: true })],
    "cash opens a shift on this float": (x) => payIn(x.sari, `float:${x.h0}`),
    "cash opens a shift by itself": (x) => payIn(x.sari, null),
    "cash brings this float into the open shift": (x) => payIn(x.ani, `float:${x.h0}`),
    "cash into the own open shift": (x) => payIn(x.ani, `shift:${x.s2}`),
    "cash into the colleague's shift": (x) => payIn(x.sari, `shift:${x.s2}`),
    "divide the shift before": (x) => divideIn(x.ani, x.s1),
    "count the open shift": (x) => [x.ani, (db) => submitShiftCount(db, key(), x.s2, { countedCash: 0, first: true })],
    "decide a count": (x) => [x.budi, (db) => decideApproval(db, x.approval, true)],
  };
  const waiting = async (q: string) => (await sql(`select count(*)::int c from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database()) and ${q}`))[0].c as number;
  const until = async (is: () => Promise<boolean>) => { for (const end = Date.now() + 10_000; !(await is()); await new Promise((res) => setTimeout(res, 5))) if (Date.now() > end) throw new Error("nobody waits"); };
  /** Each float waits (listed and counted) or is held by one shift, and no shift holds two. */
  async function floatsHold(b: string, boss: P, where = "") {
    const all = await sql(`select h.id, array(select k.shift_id from cash_float_links k where k.from_shift_id = h.shift_id) as by
         from cash_shift_handovers h where h.branch_id = $1 and h.float_left > 0 order by h.id`, [b]);
    const waits = await listed(boss);
    for (const h of all) expect([waits.includes(h.id) ? 1 : 0, new Set(h.by).size].sort(), where).toEqual([0, 1]);
    const transit = (await sql(`select (cash_transit_open($1, $2) > 0)::int t`, [w.A.tenantId, b]))[0].t;
    expect(await moneyLeft(b) - transit, where).toBe(waits.length);
    const twice = all.flatMap((h) => h.by as string[]);
    expect(new Set(twice).size, where).toBe(twice.length);
  }

  // The two interleavings of the second outside review, stopped exactly where they were said to go wrong: after the writer has looked for the float, before its row is written.
  it.each([
    ["cash_shifts", "open: this float", "cash brings this float into the open shift", "ERR_VERSION_CONFLICT:drawer_taken"],
    ["cash_shift_handovers", "divide the shift before", "divide the shift before", "ERR_VERSION_CONFLICT:handed_over"],
  ])("%s: stopped between its check and its insert (%s), the other one (%s) waits for the clinic and is refused", async (table, first, second, no) => {
    const x = await busy();
    const [a, b] = [await WRITERS[first](x), await WRITERS[second](x)];
    await w.owner.query(`create or replace function public.a_test_pause() returns trigger language plpgsql as $f$ begin perform pg_advisory_xact_lock(40677); return new; end $f$`);
    await w.owner.query(`create trigger a_test_pause before insert on ${table} for each row execute function public.a_test_pause()`);
    const gate = await w.owner.connect();
    try {
      await gate.query("select pg_advisory_lock(40677)");
      const one = why(w.as(a[0], a[1])); await until(async () => await waiting("objid = 40677") === 1);
      const two = why(w.as(b[0], b[1])); await until(async () => await waiting("objid <> 40677") === 1);
      await gate.query("select pg_advisory_unlock(40677)");
      expect(await Promise.all([one, two])).toEqual(["ok", no]);
    } finally {
      await gate.query("select pg_advisory_unlock_all()"); gate.release();
      await w.owner.query(`drop trigger a_test_pause on ${table}`); await w.owner.query(`drop function public.a_test_pause()`);
    }
    await floatsHold(x.b, x.budi);
    expect((await w.as(x.ani, (db) => shiftCash(db, x.s2))).late_float).toBe(0); // opened as another drawer
  });

  // Eleventh outside review: taking change back locks cash_moves:<branch> itself, but every writer of the drawer takes the clinic first (kasir_actor). Stopped in the middle, the other one waits.
  it.each([
    ["count", "back", "ERR_VERSION_CONFLICT:drawer_counted", 200_000], ["back", "count", "ok", 0], ["pay out", "back", "ERR_VERSION_CONFLICT:drawer_short", 0], ["back", "pay out", "ERR_VERSION_CONFLICT:drawer_short", 0],
  ])("change that is taken back meets a count or cash that is paid out (%s first, then %s): the second waits for the clinic and sees the first", async (first, second, says, holds) => {
    const { b, people: [ani, budi] } = await desk("Ani", "Budi");
    await w.as(budi, (db) => countPettyCash(db, key(), b, { counted: 300_000, start: true }));
    const s1 = await open(budi, 0); const { moveId } = await w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount: 200_000, date: dayAt(), drawerOf: budi.staffId })); // all the cash there is
    const apt = await booking(b); await open(ani, 0, { from: null });
    const dp = (await w.as(ani, async (db) => { await db.query(`select set_config('app.cash_drawer', 'own', true)`); return receiveDeposit(db, key(), apt, { method: "cash", cashTendered: 200_000 }); })).deposit_id; // into the drawer of Ani
    const go: Record<string, [string, () => Promise<string>]> = {
      count: ["insert on cash_shift_counts", () => why(count(budi, s1, 200_000))], back: ["insert on cash_moves", () => why(w.as(budi, (db) => reverseMove(db, key(), moveId, "Salah laci")))],
      "pay out": ["update on booking_deposits", () => why(w.as(budi, (db) => refundDepositForClinic(db, key(), dp, { method: "cash", reason: "Dokter sakit" })))],
    };
    const clinic = `((classid::bigint << 32) | objid::bigint) = hashtextextended('staff_access:${w.A.tenantId}', 0)`;
    await w.owner.query(`create or replace function public.a_test_pause() returns trigger language plpgsql as $f$ begin perform pg_advisory_xact_lock(40677); return new; end $f$`);
    await w.owner.query(`create trigger a_test_pause before ${go[first][0]} for each row execute function public.a_test_pause()`);
    const gate = await w.owner.connect();
    try {
      await gate.query("select pg_advisory_lock(40677)");
      const one = go[first][1](); await until(async () => await waiting("objid = 40677") === 1);
      const two = go[second][1](); await until(async () => await waiting(clinic) === 1); // the clinic lock and no other
      await gate.query("select pg_advisory_unlock(40677)");
      expect(await Promise.all([one, two])).toEqual(["ok", says]);
    } finally {
      await gate.query("select pg_advisory_unlock_all()"); gate.release();
      await w.owner.query(`drop trigger a_test_pause on ${go[first][0].split(" on ")[1]}`); await w.owner.query(`drop function public.a_test_pause()`);
    }
    expect(await expected(s1)).toBe(holds); // never below nothing
    if ([first, second].includes("count")) expect(Number((await sql(`select expected_cash n from cash_shift_counts where shift_id = $1`, [s1]))[0].n)).toBe(holds); // what the count compared with is what lies there
  });

  // What the second one hears; every pair that is not named here goes through, one after the other.
  const REFUSED: Record<string, Record<string, string>> = {
    "open: this float": { "open: this float": "shift_open", "open: take over (before 0677)": "shift_open", "cash brings this float into the open shift": "drawer_taken" },
    "open: take over (before 0677)": { "open: this float": "shift_open", "open: take over (before 0677)": "shift_open", "cash brings this float into the open shift": "drawer_taken" },
    "cash opens a shift on this float": { "open: this float": "shift_open", "open: take over (before 0677)": "shift_open", "cash brings this float into the open shift": "drawer_taken" },
    "cash opens a shift by itself": { "open: this float": "shift_open", "open: take over (before 0677)": "shift_open", "cash brings this float into the open shift": "drawer_taken" },
    "cash brings this float into the open shift": { "open: this float": "drawer_taken", "open: take over (before 0677)": "drawer_taken", "cash opens a shift on this float": "drawer_taken" },
    "cash into the own open shift": { "cash brings this float into the open shift": "drawer_decided" },
    "cash into the colleague's shift": { "cash brings this float into the open shift": "drawer_decided" },
    "divide the shift before": { "open: take over (before 0677)": "drawer_waits", "divide the shift before": "handed_over" },
    "count the open shift": { "cash into the own open shift": "drawer_closed", "cash into the colleague's shift": "drawer_closed", "count the open shift": "shift_closed" },
    "decide a count": { "decide a count": "approval already decided" },
  };
  // Every pair of writers on the three tables, in both orders: the first has written and not committed, the second must wait for it.
  it.each(Object.keys(WRITERS))("two at once, first: %s", async (first) => {
    const seen: Record<string, string> = {};
    for (const second of Object.keys(WRITERS)) {
      const x = await busy();
      const [a, b] = [await WRITERS[first](x), await WRITERS[second](x)];
      let go = () => {}; const hold = new Promise<void>((res) => { go = res; });
      let wrote = () => {}; const written = new Promise<void>((res) => { wrote = res; });
      const one = why(w.as(a[0], async (db) => { await a[1](db); wrote(); await hold; }));
      await Promise.race([written, one]);
      const two = why(w.as(b[0], b[1]));
      await until(async () => await waiting("true") === 1).finally(go);
      seen[second] = (await Promise.all([one, two])).map((y) => y.replace(/^ERR_[A-Z_]+:/, "")).join(" / ");
      await floatsHold(x.b, x.budi, `${first} + ${second}`);
      for (const [p, s] of [[x.ani, x.s2], ...(await shiftsOf(x.sari)).map((s) => [x.sari, s.id])] as [P, string][]) await w.as(p, (db) => shiftCash(db, s));
    }
    expect(seen).toEqual(Object.fromEntries(Object.keys(WRITERS).map((second) => [second, `ok / ${REFUSED[first]?.[second] ?? "ok"}`])));
  }, 120_000);

  it("the database itself refuses a second shift for a float", async () => {
    const x = await busy();
    await w.as(...(await payIn(x.ani, `float:${x.h0}`)));
    const second = `insert into cash_shifts (tenant_id, branch_id, cashier_id, cashier_role, state, opening_float, auto_opened, open_key, opened_by, opened_as, opened_at, float_from)
       values ('${w.A.tenantId}', '${x.b}', '${x.sari.staffId}', 'fo_cashier', 'open', 300000, false, '${key()}', '${x.sari.staffId}', 'fo_cashier', clock_timestamp(), '${x.h0}')`;
    expect(await w.owner.query(second).then(() => "ok", (e: { code: string }) => e.code)).toBe("23505");
    await floatsHold(x.b, x.budi);
  });

  // ── the tenth outside review ──
  it("only change that was put in leaves the drawer during a shift, each once: what is taken back is never more than what lay in it", async () => {
    const { b, people: [ani, budi] } = await desk("Ani", "Budi");
    const s1 = await open(ani, 100_000); await count(ani, s1, 100_000);
    await w.as(budi, (db) => countPettyCash(db, key(), b, { counted: 300_000, start: true }));
    const fill = (amount: number) => w.as(budi, (db) => recordMove(db, key(), null, { kind: "drawer", amount, date: dayAt(), drawerOf: ani.staffId })).then((m) => m.moveId); const back = (id: string) => why(w.as(budi, (db) => reverseMove(db, key(), id, "Salah laci")));
    const big = await fill(50_000); const small = await fill(10_000); expect(await back(big)).toBe("ok"); // Rp10.000 of change lies in it at the opening
    const s2 = await open(ani, 0); await w.as(ani, async (db) => topUpBalance(db, key(), await w.patient(w.A, b), null, { method: "cash", amount: 100_000, cashTendered: 100_000 }));
    expect(await expected(s2)).toBe(110_000);
    // Rp40.000 more out of the drawer: no kind of move does it, and the table refuses it under every description
    for (const kind of ["drawer_out", "return_drawer", "deposit_drawer"]) expect(await why(w.as(budi, (db) => recordMove(db, key(), null, { kind, amount: 40_000, date: dayAt(), drawerOf: ani.staffId } as never)))).toMatch(/^ERR_INVALID_INPUT/);
    const out = (to: string, of: string | null, shift: string | null) => why(sql(`insert into cash_moves (tenant_id, branch_id, from_place, to_place, amount, moved_on, shift_id, reversal_of, note, drawer_of, command_key, recorded_by, recorded_as) values ($1, $2, 'drawer', $3, 40000, current_date, $4, $5, 'Keluar laci', $6, $7, $8, 'manager')`, [w.A.tenantId, b, to, shift, of, ani.staffId, key(), budi.staffId]));
    for (const [to, of, shift] of [["petty_cash", null, null], ["bank", null, null], ["transit", null, null], ["petty_cash", null, s2], ["petty_cash", big, null]] as const) expect(await out(to, of, shift), `${to} ${of} ${shift}`).toMatch(/cash_moves_(check|drawer_of_check|reversal_key)/);
    expect(await back(small)).toBe("ok"); expect(await expected(s2)).toBe(100_000); // the same cash as was paid in
    expect(await back(small)).toBe("ERR_VERSION_CONFLICT:reversed"); await count(ani, s2, 100_000);
    expect(await why(w.as(ani, (db) => handOver(db, key(), s1, { toBank: 100_000, toPetty: 0, receivedBy: budi.staffId, note: null })))).toBe("ok"); // all of it to the bank
    expect(await expected(s2)).toBe(100_000);
  });
  it("a drawer of before the start date: no screen offers it; named all the same it is only a row, and no amount of it is counted or shown", async () => {
    for (const how of ["cash", "Buka Kasir"]) {
      const { people: [ani, nia, dewi] } = await desk("Ani", "Nia", "Dewi");
      const s1 = await open(ani, 500_000); await count(ani, s1, 500_000); await moved(s1, "2026-12-20T01:00:00Z"); await leaves(nia, 300_000); await leaves(dewi, 200_000, null);
      expect((await options(ani)).floats.map((f) => f.undivided)).toEqual([null, null]);
      await shiftsPage(ani); const d = await loadShifts({}); if (d.kind !== "ok") throw new Error(d.kind);
      expect(JSON.stringify(d.drawers)).not.toContain(s1);
      const inv = await issued(ani); expect((await takeBill(ani, inv)).drawers!.map((x) => x.value).join()).not.toContain(s1);
      if (how === "cash") expect((await takeBill(ani, inv, { drawer: `last:${s1}` })).opened).toMatchObject({ amount: 0, undivided: null });
      else await open(ani, 0, { from: `last:${s1}` });
      const s2 = (await shiftsOf(ani)).at(-1)!.id as string;
      expect(await expected(s2)).toBe(how === "cash" ? 850_000 : 0);
      expect(await w.as(ani, (db) => shiftCash(db, s2))).toMatchObject({ late_float: 0, undivided: null });
      expect(await why(divide(ani, s1))).toBe("ERR_VERSION_CONFLICT:before_start");
    }
  });
  it("Buka Kasir: a drawer that is named and take_over together are refused, nothing is opened, and it is no repeat of the first", async () => {
    const { people: [ani, nia] } = await desk("Ani", "Nia"); const h = await leaves(nia, 300_000); const k = key();
    const call = (o: object, k1 = key()) => why(w.as(ani, (db) => openShift(db, k1, { openingFloat: 300_000, ...o })));
    for (const from of [null, h, `last:${key()}`]) expect(await call({ from, takeOver: true }), String(from)).toBe("ERR_INVALID_INPUT:drawer");
    expect(await shiftsOf(ani)).toEqual([]);
    expect(await call({ from: h }, k)).toBe("ok"); expect(await call({ from: h, takeOver: true }, k)).toBe("ERR_INVALID_INPUT:drawer"); expect(await call({ from: h, takeOver: false }, k)).toBe("ok");
    expect(await shiftsOf(ani)).toHaveLength(1);
  });
  // Generated days at two branches against a second book, kept here from the rule alone: which drawer every shift goes on with, which floats wait, what each drawer
  // must hold. The database is compared after every step. Even seeds move change from petty cash; odd seeds move the clocks: any time of any shift, count or
  // hand-over is set back or made equal to another one, and no float and no rupiah may change its place. DRAWER_SEEDS=60 DRAWER_FIRST=61 runs seeds 61 to 120.
  const met = new Map<string, number>();
  type S = { id: string; b: string; who: string; auto: boolean; typed: number; f: number; back: number; /** some of the change went back before it opened */ less: boolean; fill: number; flow: number; seen: boolean; last: number | null; lastExp: number; seq: number; state: string; sent: boolean; from: S[]; at: number; old?: boolean; h?: { id: string; left: number; at: number; /** counted as nothing and divided while the next shift had begun: it says nothing about what lay in that one */ nil: boolean } };
  it.each(Array.from({ length: Number(process.env.DRAWER_SEEDS ?? 24) }, (_, i) => i + Number(process.env.DRAWER_FIRST ?? 1)))("generated days, seed %i", async (seed) => {
    const clocks = seed % 2 === 1;
    const [one, two] = [(await desk()).b, (await desk()).b];
    const [ani, dewi, boss] = [await w.person(w.A, "fo_cashier", one, two), await w.person(w.A, "fo_cashier", one, two), await w.person(w.A, "manager", one, two)];
    if (!clocks) for (const b of [one, two]) await w.as({ ...boss, branch: b }, (db) => countPettyCash(db, key(), b, { counted: 5_000_000, start: true }));
    let x = seed * 2_654_435_761 >>> 0;
    const roll = (m: number) => { x = (x + 0x6d2b79f5) >>> 0; let q = Math.imul(x ^ (x >>> 15), x | 1); q ^= q + Math.imul(q ^ (q >>> 7), q | 61); return ((q ^ (q >>> 14)) >>> 0) % m; };
    const pick = <T,>(list: readonly T[]) => list[roll(list.length)];
    const did: string[] = [];
    const told = () => `seed ${seed}, step ${did.length}: ${did.join(", ")}`;
    const all: S[] = []; const loose = new Map<string, number>(); // change put into the drawer of somebody without an open shift
    const taken = new Set<string>();
    const fills: { id: string; amount: number; who: string; b: string; s: S | null; pre: boolean }[] = [];
    const receipts: { id: string; by: P }[] = []; const payouts: { id: string; b: string }[] = []; const deposits: { id: string; b: string }[] = [];
    let money = 0; // what came into all drawers less what went out, and every difference by its name
    const after1 = (s: S) => all.find((y) => y.from.includes(s));
    const floatsAt = (b: string) => all.filter((s) => s.b === b && s.h && s.h.left > 0 && !after1(s)).sort((p, q) => q.h!.at - p.h!.at || (p.h!.id < q.h!.id ? -1 : 1));
    const tells = (y: S) => !!y.h && !y.h.nil;
    const begins = (s: S) => { const l = s.from.filter(tells); return l.length ? l.reduce((m, y) => m + y.h!.left, 0) + s.f : s.auto ? s.f : s.typed >= s.f ? s.typed : Math.max(s.typed, s.f - s.back) + s.back; };
    const holds = (s: S) => begins(s) + s.flow + s.fill - s.back;
    const own = (s: S) => begins(s) - s.f; // typed at the opening, without the change
    const typedIn = (s: S, but?: S) => (s.from.some((y) => y !== but && tells(y)) ? 0 : own(s)); // a float that came in is counted at its own drawer, also beside one that brings nothing
    const same = (s: S) => { const u = s.from.find((y) => !y.h); return u ? Math.min(typedIn(s), u.last!) : 0; }; // typed money that is the undivided money of the drawer before
    // a first count without a reason can still change; one that was sent back is only explained once a shift goes on with that drawer
    const loosely = (s: S) => s.state === "recount" && !s.h && !(s.sent && after1(s));
    const has = (s: S) => (s.h ? s.h.left > 0 : !s.old && (s.last! > 0 || loosely(s))); // old: of before the start date, never divided
    const fixedNow = (s: S) => ["closed", "pending_approval"].includes(s.state) || s.state === "recount" && !loosely(s);
    const reached = (what: string) => { met.set(what, (met.get(what) ?? 0) + 1); };
    /** The rule: the drawer a new shift goes on with. */
    function sees(who: string, b: string) {
      const mine = floatsAt(b).filter((s) => s.who === who);
      const last = all.filter((s) => s.b === b && s.who === who && s.state !== "open").sort((p, q) => q.at - p.at || (p.id > q.id ? -1 : 1))[0] as S | undefined;
      const whole = last && !last.h && !after1(last) ? last : null; const undivided = whole && has(whole) ? whole : null; // idle: it brings nothing, and still goes on
      return { mine, undivided, idle: whole && !undivided ? [whole] : [], empty: last?.h?.left === 0 && !after1(last) ? last : null, others: undivided ? [] : floatsAt(b).filter((s) => s.who !== who) };
    }
    function goesOn(p: P, how: string): S[] {
      const { mine, undivided, idle, empty, others } = sees(p.staffId, p.branch!);
      if (how === "apart") return [];
      if (undivided) return [undivided];
      if (mine.length) return [mine[0]];
      if (others.length === 1 && (loose.get(p.staffId + p.branch) ?? 0) <= 0) return how !== "auto" ? (empty ? [empty] : idle) : p.role === "fo_cashier" ? others : idle; // typed beside an emptied drawer is a difference (P13)
      return empty ? [empty] : idle;
    }
    /** The same for a shift that does open now, nothing chosen among the floats. */
    function opens(p: P, how: string): S[] {
      const { mine, undivided, idle } = sees(p.staffId, p.branch!);
      if (idle[0]?.state === "pending_approval" && !idle[0].old && how !== "apart") reached("counted as nothing, waits for the approval");
      if (idle[0]?.old && mine.length + floatsAt(p.branch!).length > 0) reached("a drawer of before the start beside a float");
      if (undivided?.last === 0 && how !== "apart") reached("counted as nothing, can still change");
      if (undivided && mine.length && ["plain", "auto"].includes(how)) reached("an own float waits beside it");
      return goesOn(p, how);
    }
    /** Takes over what the step wrote, compares it with the rule, and keeps the sum. `next`: the drawers a new shift must go on with; null: two at once, either may have won. */
    async function look(next: S[] | null) {
      const db = await sql(`select s.id, s.branch_id b, s.cashier_id who, s.state, tax_local_date(s.tenant_id, s.closed_at, s.branch_id) < ledger_rule_since('cash_drawer') old, s.auto_opened auto, s.opening_float::float8 typed, (extract(epoch from s.opened_at) * 1000000)::float8 at,
          array(select k.from_shift_id from cash_float_links k where k.shift_id = s.id) goes_on,
          (coalesce((select sum(y.amount) from payments y where y.shift_id = s.id and y.method = 'cash'), 0) - coalesce((select sum(r.paid_cash) from refunds r where r.shift_id = s.id), 0) - coalesce((select sum(d.amount) from booking_deposits d where d.shift_id = s.id), 0))::float8 flow,
          exists (select 1 from payments y where y.shift_id = s.id and y.method = 'cash') or exists (select 1 from refunds r where r.shift_id = s.id) or exists (select 1 from booking_deposits d where d.shift_id = s.id) seen,
          c.approval_id is not null sent, c.seq, c.counted_cash::float8 counted, c.expected_cash::float8 expected, h.id h, h.float_left::float8 l, (h.to_bank + h.to_petty)::float8 gone, h.counted::float8 divided, (extract(epoch from h.handed_at) * 1000000)::float8 h_at,
          (select e.expected from cash_shift_expected(s.tenant_id, s.id) e where e.method = 'cash')::float8 now, (select count(*) from cash_floats_of(s.tenant_id, s.id) f where f.holds)::int holding
        from cash_shifts s left join lateral (select * from cash_shift_counts q where q.shift_id = s.id order by q.seq desc limit 1) c on true left join cash_shift_handovers h on h.shift_id = s.id where s.branch_id = any($1) order by s.id`, [[one, two]]);
      const of = (id: string) => all.find((s) => s.id === id)!;
      for (const d of db.filter((y) => !of(y.id))) {
        const s: S = { id: d.id, b: d.b, who: d.who, auto: d.auto, typed: d.auto ? 0 : d.typed, f: loose.get(d.who + d.b) ?? 0, back: 0, less: taken.delete(d.who + d.b), fill: 0, flow: 0, seen: false, last: null, lastExp: 0, seq: 0, state: "open", sent: false, from: [], at: d.at };
        s.from = next ?? (d.goes_on as string[]).map(of);
        for (const y of s.from) expect(after1(y), `a drawer that goes on twice, ${told()}`).toBeUndefined();
        all.push(s); loose.delete(d.who + d.b);
        for (const y of fills) if (!y.s && y.who === s.who && y.b === s.b) { y.s = s; y.pre = true; }
        if (!s.from.some((y) => y.h)) money += own(s) - same(s);
      }
      for (const d of db) {
        const s = of(d.id); s.at = d.at; s.sent = d.sent; s.old = !!d.old;
        if (next === null) for (const y of (d.goes_on as string[]).map(of)) if (!s.from.includes(y)) { expect(floatsAt(s.b), `goes on with a float that did not wait, ${told()}`).toContain(y); s.from.push(y); }
        expect([...d.goes_on].sort(), `the drawer this shift goes on with, ${told()}`).toEqual(s.from.map((y) => y.id).sort());
        money += d.flow - s.flow; s.flow = d.flow; s.seen ||= d.seen;
      }
      for (const d of db.filter((y) => y.h)) {
        const s = of(d.id);
        if (s.h) { s.h.at = d.h_at; continue; }
        const n = after1(s); const c = s.last!;
        expect([d.divided, d.l + d.gone], told()).toEqual([c, c]);
        money -= d.gone;
        // typed at the opening of a shift that is still open: replaced by what was left. Counted already: that much of its surplus was this money.
        if (n && c > 0) money -= n.state === "open" ? Math.max(0, typedIn(n, s) - c) : d.l - Math.min(typedIn(n, s), c);
        s.h = { id: d.h, left: d.l, at: d.h_at, nil: !!n && c === 0 }; if (s.h.nil && n!.typed > 0) reached("counted as nothing, divided after an amount was typed in the next one");
      }
      for (const d of db) {
        const s = of(d.id);
        if ((d.seq ?? 0) !== s.seq) {
          expect(d.expected, `what the count expected, ${told()}`).toBe(holds(s));
          if (s.h) expect(d.counted, `the count of a divided shift changed, ${told()}`).toBe(s.last);
          else {
            const n = after1(s); const lent = (c: number) => (n ? Math.min(typedIn(n), c) : 0);
            money += s.last === null ? d.counted - holds(s) : d.counted - lent(d.counted) - (s.last - lent(s.last));
          }
          s.last = d.counted; s.lastExp = d.expected; s.seq = d.seq;
        }
        s.state = d.state;
        expect(s.from.filter(has).length, `two drawers with money behind one shift, ${told()}`).toBeLessThanOrEqual(1);
        expect(d.holding, `drawers with money behind one shift, as the database reads it, ${told()}`).toBe(s.from.filter(has).length);
        if (d.state === "open") expect(d.now, `what the open drawer expects, ${told()}`).toBe(holds(s));
      }
      const listedNow = await w.as(w.OWN, (c) => floats(c, null)).then((l) => l.filter((f) => [one, two].includes(f.branch_id)));
      for (const d of db.filter((y) => y.l > 0)) expect(listedNow.filter((f) => f.handover_id === d.h).length + db.filter((y) => y.goes_on.includes(d.id)).length, `one fate for each float, ${told()}`).toBe(1);
      for (const b of [one, two]) {
        expect(listedNow.filter((f) => f.branch_id === b).map((f) => [f.handover_id, f.left]).sort(), `the floats that wait, ${told()}`).toEqual(floatsAt(b).map((s) => [s.h!.id, s.h!.left]).sort());
        const other = (await sql(`select (cash_transit_open($1, $2) > 0)::int + coalesce(petty_cash_book($1, $2) > 0, false)::int n`, [w.A.tenantId, b]))[0].n;
        expect(await moneyLeft(b) - other, `the closing of the branch counts what is listed, ${told()}`).toBe(floatsAt(b).length);
      }
      const inDrawers = db.reduce((m, d) => m + (d.h ? 0 : d.state === "open" ? d.now : d.counted), 0) + listedNow.reduce((m, f) => m + f.left, 0) + [...loose.values()].reduce((m, y) => m + y, 0);
      expect(inDrawers - all.reduce((m, s) => m + same(s), 0), `the money of all drawers, ${told()}`).toBe(money);
    }

    // the first steps of each seed: a rare day that chance seldom makes; the steps after them are drawn
    const start: readonly (readonly [typeof ani, string, string])[] = [
      [[ani, "open", "plain"], [ani, "count", "all"], [ani, "divide", "all"], [ani, "open", "apart"], [ani, "count", "all"], [ani, pick(["open", "card", "cash"]), "plain"]], // an own float beside an own drawer that is not divided
      [[ani, "card", ""], [dewi, "open", "plain"], [dewi, "count", "all"], [dewi, "divide", "all"], [ani, "cash", "float"]], // a float into a shift that is open
      [[ani, "open", "plain"], [ani, "count", "nothing"], [ani, pick(["open", "card"]), "plain"]], // counted as nothing, no reason yet
      [[ani, "open", "plain"], [ani, "count", "off"], [ani, "open", "apart"], [ani, "decide", "refuse"], [ani, "explain", ""]], // refused beside another drawer: counted anew
      [[ani, "open", "plain"], [ani, "count", "all"], [ani, "petty", ""], [ani, "open", "with change"], [ani, "count", "all"], [ani, "divide", ""]], // half went to the bank, and change came in between
      [[dewi, "open", "plain"], [dewi, "count", "all"], [dewi, "divide", "all"], [ani, "open", "plain"], [ani, "count", "all"], [ani, "before", ""], [ani, pick(["card", "cash"]), "plain"]], // a drawer of before the start date
      [[ani, "open", "plain"], [ani, "count", "refused"], [ani, "card", ""], [ani, "decide", "refuse"]], // counted as nothing, refused after the next shift opened
      [[ani, "open", "plain"], [ani, "count", "all"], [ani, "open", "plain"], [ani, "count", "off"], [ani, "open", "plain"], [ani, "decide", "refuse"], [ani, "divide", ""]], // the next one is fixed and counted again
      [[ani, "open", "plain"], [ani, "count", "refused"], [ani, "open", "plain"], [ani, "divide", "all"]], // counted as nothing, divided after the next one began with an amount
      [[ani, "open", "plain"], [ani, "count", "all"], [ani, "open", "apart"], [ani, "count", "all"], [ani, "cash", "older"]], // two drawers that are not divided, the earlier one named
      [[dewi, "open", "plain"], [dewi, "count", "all"], [dewi, "divide", "all"], [ani, "open", "plain"], [ani, "count", "all"], [ani, "divide", "none"], [ani, "open", "plain"]], // emptied, beside a float of a colleague
      [[ani, "open", "plain"], [ani, "count", "all"], [ani, "open", "apart"], [ani, "count", "all"], [ani, "card", "own"], [ani, "cash", "older"]], // the earlier one comes into a shift that opened beside both
    ][seed % 12] as never; // the one with change from petty cash stands at an even place: change belongs to a shift by its time, and the odd seeds move the clocks
    for (let i = 0; i < 40; i++) {
      const [actor, act1, detail] = start[i] ?? [];
      const b = actor ? one : pick([one, one, one, one, one, two]); const who = actor ?? pick([ani, ani, ani, ani, ani, dewi, dewi, boss]); const p: P = { ...who, branch: b }; const chief: P = who === boss ? w.OWN : { ...boss, branch: b };
      const mine = all.filter((s) => s.b === b && s.who === p.staffId); const open1 = mine.find((s) => s.state === "open"); const at = p.staffId + b;
      const undivided = mine.filter((s) => !s.h && !s.old && ["closed", "pending_approval"].includes(s.state));
      const wrong = mine.filter((s) => s.state === "recount"); const asked = mine.filter((s) => s.state === "pending_approval");
      const older = mine.filter((s) => s.state !== "open" && !s.h && !s.old && !after1(s) && !s.from.length); const cancels = receipts.filter((r) => r.by.staffId === p.staffId && r.by.branch === b); const back = fills.filter((y) => y.who === p.staffId && y.b === b && (!y.s || y.s.state === "open"));
      // what the pages offer and whether they ask, by the rule
      const o = await w.as(p, (db) => drawerOptions(db, { kind: "branch", id: null }));
      const eye = sees(p.staffId, b); const holder = !!open1?.from.some(has);
      const free = !open1 || open1.auto && !open1.seen && !open1.from.some((y) => y.h && y.h.left > 0);
      const offered = holder || !free ? [] : [...eye.mine, ...eye.others]; const last = holder || !free ? null : eye.undivided; const silent = open1 ? [] : goesOn(p, "auto").filter(has);
      const bare = mine.filter((s) => s.state !== "open" && !s.h && !s.old && !after1(s)); // each can be named, also one that is not offered any more
      const helpers = all.filter((s) => s.b === b && s.state === "open" && s.who !== p.staffId);
      expect(o.takes, told()).toBe(silent.length > 0);
      expect([o.undecided, o.floats.map((f) => f.handover_id ?? `last:${f.undivided} ${f.left}`).sort(), o.ask], `what is asked, ${told()}`).toEqual([free, [...offered.map((s) => s.h!.id), ...(last ? [`last:${last.id} ${last.last}`] : [])].sort(), free && (helpers.length > 0 || offered.length + (last ? 1 : 0) > silent.length)]);
      const op = act1 ?? pick([...(open1 && free ? ["count", "card", "card", "cash"] : open1 ? ["count", "count", "count", "cash", "cash", "card", "topup", "dp"] : ["open", "open", "open", "card", "card", "cash", "cash"]), ...(open1 && free ? offered.length ? ["cash", "cash", "cash", "cash"] : ["card", "card"] : []), ...(!open1 && eye.undivided && (eye.mine.length || eye.undivided.last === 0) ? ["open", "open", "card", "card", "cash", "cash"] : []), ...(!open1 && eye.undivided && undivided.length && !eye.mine.length ? ["divide", "divide", "divide", "divide", "divide"] : []), ...(eye.mine.length ? open1 ? ["count", "count"] : ["open", "open"] : []), ...undivided.flatMap(() => (undivided.length === 1 && eye.undivided && eye.mine.length ? [] : ["divide", "divide"])), ...wrong.flatMap(() => ["explain", "explain"]), ...asked.flatMap(() => ["decide", "withdraw"]),
        ...(cancels.length && open1 ? ["cancel"] : []), ...(offered.length && free ? ["race"] : []), ...(open1 && payouts.some((y) => y.b === b) && holds(open1) >= 100_000 ? ["payout", "payout"] : []),
        ...(open1 && who === boss && deposits.some((y) => y.b === b) && holds(open1) >= 200_000 ? ["dp back", "dp back"] : []), ...(clocks ? [...(mine.some((s) => !s.old) ? ["clock", "clock"] : []), ...(older.length ? ["before"] : [])] : ["petty", ...(back.length ? ["petty back"] : [])])]);
      did.push(`${who === ani ? "Ani" : who === dewi ? "Dewi" : "Budi"} ${b === one ? 1 : 2} ${op}`);
      const say = (more: string) => { did[did.length - 1] += ` (${more})`; };
      let next: S[] | null = [];
      const refused = async (run: Promise<unknown>, no: string) => { say(no); expect(await why(run), told()).toContain(no); };
      /** The owner decides on a cancelled payment; its cash may be gone to a patient meanwhile, then it cannot be given back. */
      const cancelled = async (approval: string, yes: boolean) => {
        const decide = (y: boolean) => why(w.as(w.OWN, (db) => db.query(`select approval_decide($1, $2, 'Diperiksa')`, [approval, y])));
        const no = await decide(yes);
        if (no === "ok") return;
        expect(no, told()).toContain("cancel_drawer_short");
        expect(await expected((await sql(`select shift_id from payment_cancellations where approval_id = $1`, [approval]))[0].shift_id), told()).toBeLessThan(850_000);
        expect(await decide(false), told()).toBe("ok");
      };
      /** The cashier or a manager counts; a difference with a reason waits for the owner, one without goes back. */
      const counts = async (s: S, amount: number, first: boolean, reason: string | null) => {
        for (const c of await sql(`select approval_id from payment_cancellations where shift_id = $1 and state = 'pending'`, [s.id])) await cancelled(c.approval_id, roll(2) === 0);
        if (first) amount = Math.max(0, amount - holds(s) + await expected(s.id));
        say(`${amount}`);
        await w.as(who === boss ? p : pick([p, p, chief]), (db) => submitShiftCount(db, key(), s.id, { countedCash: amount, reason, ...(first ? { first: true } : {}) }));
      };
      if (op === "open") {
        const how = detail === "with change" ? "plain" : detail ?? pick(["plain", "plain", "take", "apart", ...(eye.undivided && eye.mine.length ? ["plain", "plain", "plain"] : eye.mine.length ? ["apart", "apart", "apart", "apart"] : eye.undivided ? ["apart"] : []), ...offered.map(() => "float"), ...bare.map(() => "last")]); const u = how === "last" ? pick(bare) : null; const f = how === "float" ? pick(offered) : null;
        const typed = f ? pick([f.h!.left, f.h!.left, f.h!.left + 10_000]) : detail === "with change" ? Math.floor(undivided.at(-1)!.last! / 2) + loose.get(at)! : detail === "apart" || detail === "plain" ? 100_000 : pick([0, 100_000, undivided.at(-1)?.last ?? 0, undivided.at(-1)?.last ?? 0, (undivided.at(-1)?.last ?? 0) + (loose.get(at) ?? 0), Math.floor((undivided.at(-1)?.last ?? 0) / 2) + (loose.get(at) ?? 0)]);
        const go = () => w.as(p, (db) => openShift(db, key(), { openingFloat: typed, ...(how === "take" ? { takeOver: true } : how === "apart" ? { from: null } : f ? { from: f.h!.id } : u ? { from: `last:${u.id}` } : {}) }));
        say(`${how} ${typed}`);
        if (how === "take" && eye.others.length !== 1) await refused(go(), eye.others.length ? "drawer_waits" : "drawer_taken");
        else { next = f ? [f] : u ? [u] : how === "take" ? eye.others : opens(p, how); await go(); }
      } else if (op === "card" || op === "cash") {
        const choice = detail === "own" ? "own" : op === "card" || detail === "plain" ? null : detail === "older" ? `last:${bare[0].id}` : detail === "float" ? `float:${offered[0].h!.id}` : pick([null, null, "own", ...(open1 ? [`shift:${open1.id}`] : []), ...o.helpers.map((y) => `shift:${y.shift_id}`), ...(eye.mine.length ? ["own", "own"] : []), ...bare.flatMap((y) => [`last:${y.id}`, "own", ...(open1 && !free ? [] : [`last:${y.id}`])]), ...(free ? [...offered, ...(open1 ? [...offered, ...offered] : [])].map((y) => `float:${y.h!.id}`) : [])]);
        const u = choice?.startsWith("last:") ? bare.find((y) => choice.endsWith(y.id))! : null;
        const f = choice?.startsWith("float:") ? offered.find((y) => choice.endsWith(y.h!.id))! : null;
        say(choice?.split(":")[0] ?? "no choice");
        if (u && u !== eye.undivided) reached("a drawer that is not divided is named, not the one counted last");
        if (choice === "own" && holder || u && open1 && (holder || !free)) { await refused(pay(p, choice), "drawer_decided"); reached("another drawer said, the open shift holds the money of one"); await look([]); continue; }
        if (!open1) next = f ? [f] : choice?.startsWith("shift:") ? [] : u ? [u] : opens(p, choice === "own" ? "apart" : "auto"); else if (f) { open1.from.push(f); reached("a float into an open shift"); } else if (u) { open1.from.push(u); reached("a drawer that is not divided into an open shift"); }
        receipts.push({ id: (await pay(p, choice, [op === "card" ? edc(850_000) : cash(850_000)])).receipt_id, by: p });
      } else if (op === "topup") { // in as balance, and later out again as cash of whichever drawer pays it
        const pid = await w.patient(w.A, b);
        await w.as(p, (db) => topUpBalance(db, key(), pid, null, { method: "cash", amount: 100_000, cashTendered: 100_000 }));
        const r = await w.as(p, (db) => requestPayout(db, key(), pid, null, { amount: 100_000, cause: "patient", reason: "Pasien pindah kota" }));
        await w.as(w.OWN, (db) => decideApproval(db, r.approval_id, true)); payouts.push({ id: r.refund_id, b });
      } else if (op === "payout") {
        const r = payouts.splice(payouts.findIndex((y) => y.b === b), 1)[0]; await w.as(p, (db) => payRefund(db, key(), r.id, "cash"));
      } else if (op === "dp") {
        const apt = await booking(b); deposits.push({ id: (await w.as(p, (db) => receiveDeposit(db, key(), apt, { method: "cash", cashTendered: 200_000 }))).deposit_id, b });
      } else if (op === "dp back") {
        const d = deposits.splice(deposits.findIndex((y) => y.b === b), 1)[0]; await w.as(p, (db) => refundDepositForClinic(db, key(), d.id, { method: "cash", reason: "Dokter sakit" }));
      } else if (op === "petty") {
        const amount = pick([30_000, 50_000]);
        const { moveId } = await w.as({ ...boss, branch: b }, (db) => recordMove(db, key(), null, { kind: "drawer", amount, date: dayAt(), drawerOf: p.staffId }));
        fills.push({ id: moveId, amount, who: p.staffId, b, s: open1 ?? null, pre: false }); money += amount;
        if (open1) { open1.fill += amount; open1.seen = true; } else loose.set(at, (loose.get(at) ?? 0) + amount);
      } else if (op === "petty back") {
        const y = pick(back); const go = () => w.as({ ...boss, branch: b }, (db) => reverseMove(db, key(), y.id, "Salah laci"));
        if (y.s) {
          const had = holds(y.s); if (y.pre) y.s.back += y.amount; else y.s.fill -= y.amount;
          if (holds(y.s) < 0) { if (y.pre) y.s.back -= y.amount; else y.s.fill += y.amount; await refused(go(), "drawer_short"); }
          else { await go(); if (y.pre && y.s.less) reached("change taken back before the opening, and more during the shift"); expect(y.s.back, told()).toBeLessThanOrEqual(y.s.f); y.s.seen = true; money += holds(y.s) - had; fills.splice(fills.indexOf(y), 1); }
        } else { await go(); money -= y.amount; taken.add(at); loose.set(at, loose.get(at)! - y.amount); fills.splice(fills.indexOf(y), 1); }
      } else if (op === "clock" || op === "before") {
        const s = pick(op === "before" ? older : mine.filter((y) => !y.old)); const other = op === "before" ? null : pick(all.filter((y) => y.b === b && !y.old)); say("set back");
        const c = await w.owner.connect();
        try {
          await c.query("begin");
          const T = ["cash_shifts", "cash_shift_counts", "cash_shift_handovers"];
          for (const t of T) await c.query(`alter table ${t} disable trigger user`);
          const t = !other ? "2026-12-20T03:00:00Z" : (await c.query(`select coalesce(closed_at, opened_at) - $2::interval t from cash_shifts where id = $1`, [other.id, pick(["0", "0", "20 minutes", "2 hours"])])).rows[0].t;
          await c.query(`update cash_shifts set opened_at = $2, closed_at = case when closed_at is not null then $2::timestamptz end, settled_at = case when settled_at is not null then $2::timestamptz end where id = $1`, [s.id, t]);
          if (roll(2)) await c.query(`update cash_shift_counts set counted_at = $2 where shift_id = $1`, [s.id, t]);
          if (roll(2)) await c.query(`update cash_shift_handovers set handed_at = $2 where shift_id = $1`, [s.id, t]);
          for (const { t: on, g } of (await c.query(`select tgrelid::regclass::text t, tgname g from pg_trigger where tgrelid = any($1::regclass[]) and not tgisinternal`, [T])).rows) await c.query(`alter table ${on} enable always trigger ${g}`);
          await c.query("commit");
        } finally { c.release(); }
      } else if (op === "count") {
        await counts(open1!, detail === "all" ? holds(open1!) : detail === "off" ? holds(open1!) + 10_000 : detail ? 0 : Math.max(0, holds(open1!) + pick([0, 0, 0, 0, -10_000, 5_000, 100_000, undivided.at(-1)?.last ?? 0, -9_000_000, -9_000_000])), true, detail === "refused" || detail === "off" ? "Laci kosong" : detail ? null : pick([null, "Selisih saat dihitung"]));
      } else if (op === "explain") {
        const s = pick(wrong); const fixed = (await sql(`select cash_shift_explain_only($1, $2)::float8 n`, [w.A.tenantId, s.id]))[0].n as number | null;
        const sent = (await sql(`select approval_id is not null back from cash_shift_counts where shift_id = $1 order by seq desc limit 1`, [s.id]))[0].back as boolean; // refused or withdrawn: only explained once more
        if (sent && !s.h && !after1(s) && mine.some((y) => y.at > s.at)) reached("refused beside another drawer");
        expect(fixed, `the amount that is only explained, ${told()}`).toBe(sent && (s.h || after1(s)) ? s.last : null);
        await counts(s, fixed ?? pick([s.last!, holds(s), s.last! + 50_000, 0]), false, "Dijelaskan setelah dihitung lagi");
      } else if (op === "decide" || op === "withdraw") {
        const a = (await sql(`select c.approval_id from cash_shift_counts c where c.shift_id = $1 and c.approval_id is not null order by c.seq desc limit 1`, [pick(asked).id]))[0].approval_id as string;
        const mineToo = (await sql(`select requested_by from approvals where id = $1`, [a]))[0].requested_by === p.staffId;
        if (op === "withdraw" && mineToo) await w.as(p, (db) => db.query(`select approval_cancel($1)`, [a])); else await w.as(w.OWN, (db) => decideApproval(db, a, detail !== "refuse" && roll(2) > 0, "Diperiksa bersama kasir"));
      } else if (op === "cancel") {
        const r = receipts.splice(receipts.indexOf(pick(cancels)), 1)[0];
        const no = await why(w.as(p, (db) => cancelPayment(db, key(), r.id, "Masuk ke tagihan yang salah")));
        if (no === "ok") {
          const a = (await sql(`select c.approval_id from payment_cancellations c where c.receipt_id = $1`, [r.id]))[0].approval_id as string;
          if (roll(3) > 0) await cancelled(a, roll(3) > 0); // else it waits until the shift is counted
        } else say(no); // that shift was counted
      } else if (op === "race") { // two people want one float at once, or it comes in while the shift before is divided
        next = null;
        const f = pick(offered); const q: P = { ...(who === ani ? dewi : ani), branch: b };
        const take = async (y: P): Promise<Write> => roll(2) === 0 ? [y, (db) => openShift(db, key(), { openingFloat: f.h!.left, from: f.h!.id })] : payIn(y, `float:${f.h!.id}`);
        const jobs = [await take(p), open1 && undivided.length === 1 ? divideIn(p, undivided[0].id) : await take(q)];
        for (const y of await Promise.all(jobs.map((z) => why(w.as(z[0], z[1]))))) expect(y, told()).toMatch(/^ok$|:(drawer_taken|drawer_decided|shift_open|second_person|counted_again|next_counted|next_without)$/);
      } else {
        const s = pick(undivided); const n = after1(s); const c = s.last!;
        const q = (await sql(`select c.counted_by, greatest(abs(c.counted_cash - c.expected_cash), coalesce((select a.amount_rupiah from approvals a where a.id = c.approval_id), 0)) > c.threshold big from cash_shift_counts c where c.shift_id = $1 order by c.seq desc limit 1`, [s.id]))[0];
        const by = q.big ? (q.counted_by === p.staffId ? chief : p) : pick([p, p, chief]);
        const give = (left: number) => { const gone = c - left; const petty = roll(4) === 0 ? gone : 0; say(`leaves ${left} of ${c}, next ${n?.state ?? "none"}`);
          return w.as(by, (db) => handOver(db, key(), s.id, { toBank: gone - petty, toPetty: petty, receivedBy: gone > 0 ? boss.staffId : null, note: null, ...(q.big ? { countedAgain: c } : {}) })); };
        const left = detail === "none" ? 0 : detail ? c : pick([c, c, Math.floor(c / 2), 0]); const typed = n ? own(n) : 0;
        if (n && fixedNow(n) && n.f > 0) reached("change between two shifts, divided when the next one is counted");
        if (n?.state === "recount" && fixedNow(n)) reached("the next one is counted again, its amount fixed");
        const no = !n || !fixedNow(n) ? "" : c - left > Math.max(c - typed, 0) ? "next_counted" : left > typed + Math.max(0, n.last! - n.lastExp) ? "next_without" : "";
        if (no) { await refused(give(left), no); await look([]); await give(Math.min(c, typed)); } else await give(left);
      }
      await look(next);
    }
  }, 120_000);
  it("the generated days met the rare situations, else they prove nothing about them", (c) => {
    if (process.env.DRAWER_FIRST || !met.size) { console.log(JSON.stringify([...met])); return c.skip(); } // another range of seeds, or not run (-t)
    for (const x of ["counted as nothing, can still change", "an own float waits beside it", "a float into an open shift", "counted as nothing, waits for the approval", "a drawer of before the start beside a float", "change between two shifts, divided when the next one is counted", "the next one is counted again, its amount fixed", "refused beside another drawer", "counted as nothing, divided after an amount was typed in the next one", "another drawer said, the open shift holds the money of one", "a drawer that is not divided is named, not the one counted last", "a drawer that is not divided into an open shift"]) expect(met.get(x) ?? 0, x).toBeGreaterThan(1);
  });
});

it.each(["payment", "count"])("count and payment at the same moment, the %s first: the payment is in the expected cash, or it is refused", async (first) => {
  const { people: [dewi, sari] } = await desk("Dewi", "Sari");
  const s = await open(dewi);
  const inv = await issued(sari);
  // both wait for the clinic, in this order
  const queued = async (n: number) => { while ((await sql(`select count(*)::int c from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`))[0].c < n) await new Promise((r) => setTimeout(r, 10)); };
  const jobs = [() => why(pay(sari, `shift:${s}`, undefined, inv)), () => why(count(dewi, s, 0))];
  if (first === "count") jobs.reverse();
  const gate = await w.owner.connect();
  await gate.query("begin");
  await gate.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))`, [w.A.tenantId]);
  const one = jobs[0](); await queued(1);
  const two = jobs[1](); await queued(2);
  await gate.query("commit");
  gate.release();
  const got = await Promise.all([one, two]);
  const booked = (await sql(`select count(*)::int c from payments where shift_id = $1`, [s]))[0].c;
  const seen = Number((await sql(`select expected_cash from cash_shift_counts where shift_id = $1`, [s]))[0].expected_cash);
  expect([got, booked, seen]).toEqual(first === "payment" ? [["ok", "ok"], 1, 850_000] : [["ok", "ERR_VERSION_CONFLICT:drawer_closed"], 0, 0]);
});
