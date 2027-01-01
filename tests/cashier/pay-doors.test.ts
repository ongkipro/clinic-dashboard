// Two rules every door that takes money keeps, sent through the server actions. Terima Pembayaran of a debt asks for the drawer as the other doors do (DEC-437), and a
// repeat of a payment leaves the machine of the first answer as it is (0538). Synthetic data (MIG-2); no bank is called.
import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown, jar: new Map<string, string>() }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({
  get: (k: string) => (io.jar.has(k) ? { name: k, value: io.jar.get(k) } : undefined), set: (k: string, v: string) => { io.jar.set(k, v); }, delete: (k: string) => { io.jar.delete(k); } }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw Object.assign(new Error(`redirect ${to}`), { digest: "NEXT_REDIRECT" }); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/piutang", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => io.pool, requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }) }));
process.env.DEPLOY_ENV = "local";

const { handOver } = await import("../../src/modules/accounting/cash/cash");
const { decideApproval } = await import("../../src/modules/approvals/approvals");
const { issueKasirInvoice, openKasirInvoice } = await import("../../src/modules/cashier/kasir/kasir");
const { addMachine, shiftMachines } = await import("../../src/modules/cashier/machines/machines");
const { openShift, submitShiftCount } = await import("../../src/modules/cashier/shifts/shifts");
const { publish } = await import("../../src/modules/catalog/catalog");
const { resolveContext } = await import("../../src/modules/org/identity");
const { createLevel } = await import("../../src/modules/promo/members");
const { changeSetting } = await import("../../src/modules/settings/settings");
const kasir = await import("../../src/app/(app)/kasir/actions");
const paket = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const tutup = await import("../../src/app/(app)/kasir/tutup/actions");
const piutang = await import("../../src/app/(app)/piutang/actions");
const { default: DebtPage } = await import("../../src/app/(app)/piutang/[receivableId]/page");
const { SENT_BEFORE } = await import("../../src/lib/refusal-text");
const { key, packageWorld } = await import("../packages/package-world");
type P = import("../packages/package-world").P;
type State = import("../../src/app/(app)/piutang/actions").PiutangState & { go?: string };

let w: Awaited<ReturnType<typeof packageWorld>>;
let dp: string, level: string;
let n = 0;
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
beforeAll(async () => {
  w = await packageWorld();
  io.pool = w.app;
  const v = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "PD-DP" }, {
    name: "Konsultasi DP", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    booking_dp_enabled: true, booking_dp_amount: 200_000 } as never, "Layanan baru"));
  if (v.approvalId) await w.as(w.FH, (db) => decideApproval(db, v.approvalId!, true));
  dp = v.versionId;
  await w.as(w.OWN, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  level = await w.as(w.OWN, (db) => createLevel(db, key(), { name: "Gold", deposit: 100_000, percent: 5, days: 365, itemIds: [] }));
}, 300_000);
afterAll(() => w?.close());
beforeEach(() => { io.jar.clear(); });

/** A branch of its own with its cashiers, so no float of another test waits there. */
async function desk(...names: string[]) {
  const b = (await sql(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [w.A.tenantId, `PD${++n}`]))[0].id as string;
  const people: P[] = [];
  for (const name of names) {
    const p = await w.person(w.A, "fo_cashier", b);
    await sql(`update staff set display_name = $2 where id = $1`, [p.staffId, name]);
    people.push(p);
  }
  return { b, people };
}
const open = (p: P, float = 0) => w.as(p, (db) => openShift(db, key(), { openingFloat: float })).then((r) => r.shiftId);
const count = (p: P, shift: string, cash: number) => w.as(p, (db) => submitShiftCount(db, key(), shift, { countedCash: cash, first: true }));
async function leaves(p: P, cash: number) { const s = await open(p, cash); await count(p, s, cash); return w.as(p, (db) => handOver(db, key(), s, { toBank: 0, toPetty: 0, receivedBy: null, note: null })).then((r) => r.handoverId); }
/** A debt of 150.000 of a patient at this branch. */
async function debt(b: string, by: P, patient?: string) {
  const t = by.tenantId === w.A.tenantId ? w.A : w.B, pid = patient ?? await w.patient(t, b);
  const visit = (await sql(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t.tenantId, b, pid, by.staffId]))[0].id as string;
  return (await sql(`insert into receivables (tenant_id, branch_id, patient_id, visit_id, amount, command_key, created_by, created_as) values ($1, $2, $3, $4, 150000, $5, $6, 'fo_cashier') returning id`, [t.tenantId, b, pid, visit, key(), by.staffId]))[0].id as string;
}
async function act(p: P, action: unknown, fields: Record<string, string>, prev: State = {}): Promise<State> {
  io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return (action as (s: State, f: FormData) => Promise<State>)(prev, f).catch((e: Error) => { if (/^redirect /.test(e.message)) return { go: e.message.slice(9) }; throw e; });
}
const collect = (p: P, receivable: string, o: Record<string, string> = {}, prev?: State) => act(p, piutang.collectAction, { receivable, method: "cash", amount: "50.000", ...o }, prev);
const paidOn = (receivable: string) => sql(`select y.shift_id, y.received_by, y.amount::int amount from receivable_collections c join payments y on y.tenant_id = c.tenant_id and y.receipt_id = c.receipt_id where c.receivable_id = $1 order by y.received_at, y.id`, [receivable]);
const shiftsOf = (p: P) => sql(`select id, float_from from cash_shifts where cashier_id = $1 order by opened_at, id`, [p.staffId]);
/** What both clinics and all branches hold. A refusal of the command itself may keep its own record (runCommand), so only the answered keys are counted. */
const book = async () => (await sql(`select (select count(*) from payments)::int p, (select count(*) from receipts)::int r, (select count(*) from receivable_collections)::int c, (select count(*) from payment_machine_uses)::int m,
  (select count(*) from cash_shifts)::int s, (select count(*) from cash_float_links)::int l, (select count(*) from idempotency_records where status = 'succeeded')::int k`))[0];
const drawerOfShift = async (handover: string) => sql(`select shift_id as from_shift_id from cash_shift_handovers where id = $1`, [handover]);
const goesOnWith = (shift: string) => sql(`select from_shift_id from cash_float_links where shift_id = $1`, [shift]);
async function debtForm(p: P, receivable: string) {
  io.ctx = await resolveContext(w.app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch } as never);
  const s = await renderToReadableStream(createElement(DebtPage as never, { params: Promise.resolve({ receivableId: receivable }) }), { onError: (e: unknown) => { throw e; } });
  await s.allReady;
  const h = (await new Response(s).text()).replace(/<!--.*?-->/g, "");
  return { posts: /name="drawer" value="([^"]*)"/.exec(h)?.[1] ?? null, says: /Uang tunai masuk ke laci ([^.<]+)\./.exec(h)?.[1] ?? null };
}

describe("a debt paid in cash at /piutang/[id] (DEC-437)", () => {
  it("asks as the other doors do, stores nothing, books it on the answer, and the next form shows that drawer", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari), k = key(), before = await book();
    const q = await collect(sari, d, { key: k }, { n: 3 });
    expect(q).toMatchObject({ n: 3, drawers: [{ value: `shift:${s}`, label: "Laci Dewi (saya membantu)" }, { value: "own", label: "Laci saya sendiri" }] });
    expect(q.error).toBeUndefined();
    expect(await collect(sari, d, { key: k, drawer: "" }, { n: 3 })).toMatchObject({ n: 3, error: "Pilih laci dulu.", drawers: [{}, {}] });
    expect(await book()).toEqual(before);
    expect(await debtForm(sari, d)).toEqual({ posts: null, says: null });
    const done = await collect(sari, d, { key: k, drawer: `shift:${s}` }, { n: 3 });
    expect(done).toMatchObject({ n: 4, ok: expect.stringContaining("Pembayaran piutang diterima"), drawer: "Dewi" });
    expect(await paidOn(d)).toEqual([{ shift_id: s, received_by: sari.staffId, amount: 50_000 }]);
    expect(await shiftsOf(sari)).toEqual([]);
    expect(await debtForm(sari, d)).toEqual({ posts: `shift:${s}`, says: "Dewi" });
    // paid in full: the receipt opens, the drawer that was shown has the money and is remembered
    io.jar.clear();
    expect((await collect(sari, d, { amount: "100.000", drawer: `shift:${s}` })).go).toContain("/kasir/struk/");
    expect((await paidOn(d)).map((x) => x.shift_id)).toEqual([s, s]);
    expect(io.jar.get("kasir_laci")).toBe([sari.staffId, b, s].join("."));
  });
  it("one cashier with one drawer is not asked", async () => {
    const { b, people: [ani] } = await desk("Ani");
    const r = await collect(ani, await debt(b, ani));
    expect(r).toMatchObject({ ok: expect.any(String) });
    expect([r.drawers, r.drawer]).toEqual([undefined, undefined]);
  });
  it("two floats of colleagues: both are offered, and the one that is named, the last of the list, is gone on with", async () => {
    const { b, people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const older = await leaves(nia, 300_000), newer = await leaves(dewi, 200_000), d = await debt(b, sari);
    expect((await collect(sari, d)).drawers!.map((x) => x.value)).toEqual([`float:${newer}`, `float:${older}`, "own"]);
    expect(await collect(sari, d, { drawer: `float:${older}` })).toMatchObject({ ok: expect.any(String) });
    const shifts = await shiftsOf(sari);
    expect(shifts).toMatchObject([{ float_from: older }]);
    expect(await goesOnWith(shifts[0].id)).toEqual(await drawerOfShift(older));
    expect(await paidOn(d)).toEqual([{ shift_id: shifts[0].id, received_by: sari.staffId, amount: 50_000 }]);
  });
  it("finance is asked too, at the branch of the debt, and not about a transfer", async () => {
    const { b, people: [dewi] } = await desk("Dewi");
    const s = await open(dewi), d = await debt(b, dewi);
    expect((await collect(w.FIN, d)).drawers?.map((x) => x.value)).toEqual([`shift:${s}`, "own"]);
    expect(await collect(w.FIN, d, { method: "transfer" })).toMatchObject({ ok: expect.any(String) });
    expect((await paidOn(d))[0].shift_id).not.toBe(s);
  });
  it("the same key again, with another drawer: one payment, the first drawer, no question", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari), k = key();
    const first = await collect(sari, d, { key: k, drawer: `shift:${s}` });
    for (const o of [{}, { drawer: "own" }] as Record<string, string>[]) expect(await collect(sari, d, { key: k, ...o })).toMatchObject({ receipt: first.receipt, drawer: "Dewi" });
    expect(await paidOn(d)).toHaveLength(1);
    expect(await shiftsOf(sari)).toEqual([]);
  });
  it("cash went into a colleague's drawer and she closed it: the same key gives the first receipt, whatever drawer is posted, and the page shows that drawer no more", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari), k = key();
    const first = await collect(sari, d, { key: k, drawer: `shift:${s}` });
    expect(first.receipt).toBeTruthy();
    await count(dewi, s, 50_000);
    expect((await sql(`select state from cash_shifts where id = $1`, [s]))[0].state).toBe("closed");
    const before = await book();
    for (const o of [{ drawer: `shift:${s}` }, { drawer: "own" }, {}] as Record<string, string>[]) {
      const again = await collect(sari, d, { key: k, ...o });
      expect([again.error, again.drawers, again.receipt, again.drawer]).toEqual([undefined, undefined, first.receipt, "Dewi"]);
    }
    expect(await book()).toEqual(before);
    expect(await debtForm(sari, d)).toEqual({ posts: null, says: null });
  });
  it("cash went on with a float, which is used then: the same key gives the first receipt, also after that shift is closed", async () => {
    const { b, people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const f = await leaves(nia, 300_000), other = await leaves(dewi, 200_000), d = await debt(b, sari), k = key();
    const first = await collect(sari, d, { key: k, drawer: `float:${f}` });
    expect(first.receipt).toBeTruthy();
    const [own] = await shiftsOf(sari);
    const repeats = async () => { const before = await book(); for (const o of [{ drawer: `float:${f}` }, { drawer: `float:${other}` }, { drawer: "own" }, {}] as Record<string, string>[]) {
      const again = await collect(sari, d, { key: k, ...o });
      expect([again.error, again.drawers, again.receipt]).toEqual([undefined, undefined, first.receipt]);
    } expect(await book()).toEqual(before); };
    await repeats();
    await count(sari, own.id, 350_000);
    expect((await sql(`select state from cash_shifts where id = $1`, [own.id]))[0].state).toBe("closed");
    await repeats();
    expect(await paidOn(d)).toHaveLength(1);
    expect(await goesOnWith(own.id)).toEqual(await drawerOfShift(f));
  });
  it.each(["cash, then QRIS", "QRIS, then cash"])("the same key with another way of paying is another request: a conflict, no second payment, the remembered drawer stays (%s)", async (order) => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari), k = key(), cookie = [sari.staffId, b, s].join(".");
    const ways: Record<string, string>[] = [{ method: "cash", drawer: `shift:${s}` }, { method: "qris_manual", reference: `RRN${Date.now()}${++n}` }];
    if (order.startsWith("QRIS")) ways.reverse();
    io.jar.set("kasir_laci", cookie);
    expect((await collect(sari, d, { key: k, ...ways[0] })).receipt).toBeTruthy();
    expect(io.jar.get("kasir_laci")).toBe(cookie);
    const before = await book();
    const again = await collect(sari, d, { key: k, ...ways[1] });
    expect(again).toMatchObject({ error: SENT_BEFORE }); expect([again.receipt, again.drawer, again.drawers]).toEqual([undefined, undefined, undefined]);
    expect(await book()).toEqual(before); expect(await paidOn(d)).toHaveLength(1);
    expect(io.jar.get("kasir_laci")).toBe(cookie);
  });
  it("counted while she types: refused with the words of the other doors, and the next press books on her own drawer", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari); await count(dewi, s, 0);
    expect(await collect(sari, d, { drawer: `shift:${s}` })).toMatchObject({ n: 1, error: "Laci itu baru saja ditutup. Terima lagi, uangnya masuk ke laci Anda.", drawers: [] });
    expect([await paidOn(d), await shiftsOf(sari)]).toEqual([[], []]);
    expect(await collect(sari, d)).toMatchObject({ ok: expect.any(String) });
    expect((await paidOn(d))[0].shift_id).toBe((await shiftsOf(sari))[0].id);
  });
  it("without cash, while her own float and that of a colleague wait: asked which one the shift goes on with, never offered a colleague's drawer, and booked on the one that is named", async () => {
    const { b, people: [nia, tia, sari] } = await desk("Nia", "Tia", "Sari");
    const left = [await leaves(nia, 300_000), await leaves(sari, 200_000)]; // her own one is what the shift would go on with in silence
    const other = await open(tia), d = await debt(b, sari), k = key(), before = await book();
    const send = (o: Record<string, string> = {}) => collect(sari, d, { method: "transfer", key: k, ...o }, { n: 3 });
    const q = await send();
    expect(q).toMatchObject({ n: 3, shift: true }); expect(q.error).toBeUndefined();
    expect(q.drawers!.map((x) => x.value).sort()).toEqual([...left.map((f) => `float:${f}`), "own"].sort());
    expect(await send({ drawer: "" })).toMatchObject({ n: 3, shift: true, error: "Pilih laci dulu." });
    const forged = await collect(sari, d, { method: "transfer", drawer: `shift:${other}` });
    expect(forged.error).toBe("Laci itu tidak bisa dipakai di sini. Pilih laci lain."); expect(forged.drawers!.some((x) => x.value.startsWith("shift:"))).toBe(false);
    expect(await book()).toEqual(before);
    const done = await send({ drawer: `float:${left[0]}` });
    expect(done).toMatchObject({ n: 4, ok: expect.any(String) }); expect(done.drawer).toBeUndefined();
    const shifts = (await shiftsOf(sari)).slice(1); // the first one is last night's
    expect(shifts).toMatchObject([{ float_from: left[0] }]);
    expect(await sql(`select from_shift_id from cash_float_links where shift_id = $1`, [shifts[0].id])).toEqual(await sql(`select shift_id as from_shift_id from cash_shift_handovers where id = $1`, [left[0]]));
    expect(await paidOn(d)).toEqual([{ shift_id: shifts[0].id, received_by: sari.staffId, amount: 50_000 }]);
  });
  it("without cash, while only the floats of two colleagues wait: none is gone on with, so nothing is asked; the first cash asks, and the open shift goes on with the named one", async () => {
    const { b, people: [nia, dewi, sari] } = await desk("Nia", "Dewi", "Sari");
    const left = [await leaves(nia, 300_000), await leaves(dewi, 200_000)], d = await debt(b, sari);
    expect((await collect(sari, d, { method: "transfer" })).ok).toBeTruthy();
    const [own] = await shiftsOf(sari), links = () => sql(`select from_shift_id from cash_float_links where shift_id = $1`, [own.id]);
    expect([own.float_from, await links()]).toEqual([null, []]);
    const q = await collect(sari, d);
    expect(q.shift).toBeFalsy(); expect(q.drawers!.map((x) => x.value).sort()).toEqual([...left.map((f) => `float:${f}`), `shift:${own.id}`].sort());
    expect((await collect(sari, d, { drawer: `float:${left[0]}` })).ok).toBeTruthy();
    expect(await links()).toEqual(await sql(`select shift_id as from_shift_id from cash_shift_handovers where id = $1`, [left[0]]));
    expect((await paidOn(d)).map((x) => x.shift_id)).toEqual([own.id, own.id]);
  });
  it("a drawer, a float or a debt of another branch or another clinic: refused both ways, and nothing is stored on either side", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const far = await desk("Rina", "Maya"), [BFO, BFO2] = [await w.person(w.B, "fo_cashier", w.B.b1), await w.person(w.B, "fo_cashier", w.B.b1)];
    const mine = await open(dewi), other = await open(far.people[0]), foreign = await open(BFO);
    const floats = [await leaves(far.people[1], 300_000), await leaves(BFO2, 300_000)];
    const d = await debt(b, sari), farDebt = await debt(far.b, far.people[0]), foreignDebt = await debt(w.B.b1, BFO);
    const before = await book(), NO = "Laci ini tidak ada di cabang ini. Pilih laci lain.", GONE = "Data tidak ditemukan. Muat ulang halaman.";
    for (const x of [`shift:${other}`, `shift:${foreign}`, ...floats.map((f) => `float:${f}`)]) expect((await collect(sari, d, { drawer: x })).error, x).toBe(NO);
    for (const x of [farDebt, foreignDebt]) for (const o of [{}, { drawer: "own" }] as Record<string, string>[]) {
      const r = await collect(sari, x, o);
      expect(r.error).toBe(GONE); expect(r.drawers).toBeUndefined();
    }
    // from the other side: the drawer of this clinic for a debt there, and this debt with any drawer
    for (const p of [BFO2, w.BOWN]) expect((await collect(p, foreignDebt, { drawer: `shift:${mine}` })).error, p.role).toBe(NO);
    for (const o of [{}, { drawer: `shift:${foreign}` }, { drawer: `shift:${mine}` }] as Record<string, string>[]) expect((await collect(w.BOWN, d, o)).error).toBe(GONE);
    expect((await collect(far.people[1], farDebt, { drawer: `shift:${mine}` })).error).toBe(NO);
    expect(await book()).toEqual(before);
  });
});

// Every command that takes money and names a machine: how the form is sent, and a colleague who sends the same.
type Sent = { action: unknown; fields: Record<string, string>; machine: string };
const DOORS: Record<string, (b: string, p: P) => Promise<Sent>> = {
  "a bill": async (b, p) => {
    const { invoiceId } = await w.as(p, async (db) => openKasirInvoice(db, key(), { patientId: await w.patient(w.A, b) }));
    await w.as(p, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.facial, quantity: 1 }]));
    return { action: kasir.receiveAction, fields: { invoice: invoiceId, "m:0": "edc", "a:0": "600.000", "d:0:bank": "BCA" }, machine: "d:0:machine" };
  },
  "a DP": async (b) => {
    const at = new Date(Math.ceil((Date.now() + 72 * 3_600_000) / 900_000) * 900_000);
    const patient = await w.patient(w.A, b);
    // set back to ENABLE ALWAYS, as 0061 made it
    await sql(`alter table appointments disable trigger appointments_guard`);
    const id = (await sql(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $5, 'fo_cashier') returning id`, [w.A.tenantId, b, patient, dp, w.DOC.staffId, at, new Date(at.getTime() + 1_800_000)])
      .finally(() => sql(`alter table appointments enable always trigger appointments_guard`)))[0].id as string;
    return { action: kasir.receiveDepositAction, fields: { appointment: id, method: "edc", amount: "200000", bank: "BCA" }, machine: "machine" };
  },
  "Isi Saldo": async (b) => ({ action: paket.topUpAction, fields: { patient: await w.patient(w.A, b), branch: b, method: "edc", amount: "100.000" }, machine: "machine" }),
  "a member deposit": async (b) => ({ action: paket.memberAction, fields: { patient: await w.patient(w.A, b), branch: b, level, method: "edc", amount: "100.000" }, machine: "machine" }),
  "a debt of another branch": async (b) => {
    const far = await desk("Rina"), pid = await w.patient(w.A, b);
    return { action: paket.elsewhereAction, fields: { kind: "receivable", target: await debt(far.b, far.people[0], pid), patient: pid, owed: "150000", branch: b, method: "edc", amount: "100.000" }, machine: "machine" };
  },
  "a debt": async (b, p) => ({ action: piutang.collectAction, fields: { receivable: await debt(b, p), method: "edc", amount: "50.000" }, machine: "machine" }),
};
const machines = async (b: string) => Promise.all(["EDC BCA", "EDC Mandiri"].map((name) => w.as(w.FIN, (db) => addMachine(db, key(), { kind: "edc", branchId: b, name, bank: null, usualDays: 1, feePercent: 0.7 }))));
const uses = async (b: string) => (await sql(`select machine_id from payment_machine_uses where branch_id = $1 order by chosen_at, id`, [b])).map((x) => x.machine_id as string);
const taken = async (b: string) => (await sql(`select count(*)::int c from payments where branch_id = $1 and method = 'edc'`, [b]))[0].c as number;
const receiptOf = (s: State) => s.receipt ?? /struk\/([0-9a-f-]{36})/.exec(s.go ?? "")?.[1];

describe.each(Object.keys(DOORS))("a repeat of the payment of %s (0538)", (door) => {
  it("names another machine: the first answer comes back and its machine stays", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [bca, mandiri] = await machines(b);
    const x = await DOORS[door](b, ani), k = key(), send = (m: string) => act(ani, x.action, { ...x.fields, key: k, [x.machine]: m });
    const first = await send(bca);
    expect(receiptOf(first)).toBeTruthy(); expect(await uses(b)).toEqual([bca]);
    for (const m of [mandiri, bca, ""]) expect(receiptOf(await send(m)), m).toBe(receiptOf(first));
    expect([await uses(b), await taken(b)]).toEqual([[bca], 1]);
  });
  it("names a machine the first one left out: it stays left out, before and after the shift is closed, and the shift still asks for it", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [bca] = await machines(b);
    const x = await DOORS[door](b, ani), k = key(), send = (m: string) => act(ani, x.action, { ...x.fields, key: k, [x.machine]: m });
    const first = await send("");
    expect(first.error).toBeUndefined(); expect(receiptOf(first)).toBeTruthy(); expect(await taken(b)).toBe(1);
    const shift = (await shiftsOf(ani))[0].id as string, unnamed = async () => (await w.as(ani, (db) => shiftMachines(db, shift))).unnamed.map((y) => y.receipt_id);
    const same = async () => { const r = await send(bca); expect([r.error, receiptOf(r)]).toEqual([undefined, receiptOf(first)]); expect([await uses(b), await taken(b), await unnamed()]).toEqual([[], 1, [receiptOf(first)]]); };
    await same();
    await count(ani, shift, 0);
    expect((await sql(`select state from cash_shifts where id = $1`, [shift]))[0].state).toBe("closed");
    await same();
  });
  it("first sent with a machine of another branch or another clinic: refused, and no payment is left", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [far] = await machines((await desk("Rina")).b);
    const foreign = await w.as(w.BOWN, (db) => addMachine(db, key(), { kind: "edc", branchId: w.B.b1, name: `EDC ${++n}`, bank: null, usualDays: 1, feePercent: 0.7 }));
    const x = await DOORS[door](b, ani), before = await book();
    for (const m of [far, foreign]) { const r = await act(ani, x.action, { ...x.fields, [x.machine]: m }); expect([typeof r.error, receiptOf(r)]).toEqual(["string", undefined]); }
    expect(await book()).toEqual(before);
  });
  it("after the shift is closed: the first answer, not a refusal", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [bca, mandiri] = await machines(b);
    const x = await DOORS[door](b, ani), k = key(), send = (m: string) => act(ani, x.action, { ...x.fields, key: k, [x.machine]: m });
    const first = await send(bca);
    const shift = (await shiftsOf(ani))[0].id as string; await count(ani, shift, 0);
    expect((await sql(`select state from cash_shifts where id = $1`, [shift]))[0].state).toBe("closed");
    for (const m of [bca, mandiri]) { const r = await send(m); expect([r.error, receiptOf(r)]).toEqual([undefined, receiptOf(first)]); }
    expect([await uses(b), await taken(b)]).toEqual([[bca], 1]);
  });
  it("sent by a colleague, another branch or another clinic under the same key: refused, and the machine stays", async () => {
    const { b, people: [ani, budi] } = await desk("Ani", "Budi"); const [bca, mandiri] = await machines(b);
    const far = await desk("Rina");
    const x = await DOORS[door](b, ani), k = key();
    expect(receiptOf(await act(ani, x.action, { ...x.fields, key: k, [x.machine]: bca }))).toBeTruthy();
    const before = await book(); // every branch and clinic: the side that is refused writes nothing at home either
    for (const p of [budi, far.people[0], w.BOWN]) {
      const r = await act(p, x.action, { ...x.fields, key: k, [x.machine]: mandiri });
      expect([typeof r.error, receiptOf(r)], p.role).toEqual(["string", undefined]);
    }
    expect([await uses(b), await taken(b)]).toEqual([[bca], 1]); expect(await book()).toEqual(before);
  });
});
describe("a member deposit in cash", () => {
  it("into a colleague's drawer: the answer names the colleague and this browser keeps the drawer, also when it is sent again", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), fields = { patient: await w.patient(w.A, b), branch: b, level, method: "cash", amount: "100.000", key: key() };
    let receipt: string | undefined;
    for (const o of [{ drawer: `shift:${s}` }, { drawer: `shift:${s}` }, { drawer: "own" }, {}] as Record<string, string>[]) {
      io.jar.clear();
      const r = await act(sari, paket.memberAction, { ...fields, ...o });
      expect(r).toMatchObject({ ok: expect.stringContaining("Pasien menjadi member"), drawer: "Dewi" });
      expect(io.jar.get("kasir_laci")).toBe([sari.staffId, b, s].join("."));
      expect(r.receipt).toBeTruthy(); expect(r.receipt).toBe(receipt ??= r.receipt);
    }
    expect(await sql(`select shift_id, received_by from payments where branch_id = $1`, [b])).toEqual([{ shift_id: s, received_by: sari.staffId }]);
    expect(await shiftsOf(sari)).toEqual([]);
  });
});
describe("one key sent twice at the same moment", () => {
  /** The clinic is locked by a third connection until both requests stand in its queue, each on its own connection. Every command takes that lock alone and keeps it to its end, so the first in the queue is the first answer. */
  async function together(first: () => Promise<State>, second: () => Promise<State>) {
    const gate = await w.owner.connect();
    const queued = async (n: number) => { for (let i = 0; i < 200; i++) { if ((await sql(`select count(distinct pid)::int c from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`))[0].c === n) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error(`not ${n} waiting`); };
    const sent: Promise<State>[] = [];
    try {
      await gate.query("begin"); await gate.query(`select pg_advisory_xact_lock(hashtextextended('staff_access:' || $1::text, 0))`, [w.A.tenantId]);
      sent.push(first()); await queued(1);
      sent.push(second()); await queued(2);
    } finally { await gate.query("rollback"); gate.release(); }
    const [x, y] = await Promise.all(sent);
    expect([x.error, y.error]).toEqual([undefined, undefined]);
    expect(x.receipt).toBeTruthy(); expect(y.receipt).toBe(x.receipt);
    return [x, y];
  }
  it("each names another machine: one receipt and one machine, of the one that came first", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [bca, mandiri] = await machines(b);
    const d = await debt(b, ani), k = key(), send = (machine: string) => () => collect(ani, d, { method: "edc", key: k, machine });
    await together(send(bca), send(mandiri));
    expect([await uses(b), await taken(b), (await paidOn(d)).length]).toEqual([[bca], 1, 1]);
  });
  it("cash, each names another drawer: one receipt, in the drawer of the one that came first, and both answers name it", async () => {
    const { b, people: [dewi, sari] } = await desk("Dewi", "Sari");
    const s = await open(dewi), d = await debt(b, sari), k = key(), send = (drawer: string) => () => collect(sari, d, { key: k, drawer });
    expect((await together(send(`shift:${s}`), send("own"))).map((x) => x.drawer)).toEqual(["Dewi", "Dewi"]);
    expect(await paidOn(d)).toEqual([{ shift_id: s, received_by: sari.staffId, amount: 50_000 }]);
    expect(await shiftsOf(sari)).toEqual([]);
  });
});
describe("the machine of a payment changed on purpose", () => {
  it("is a new row after the first one, and a later repeat of the payment does not undo it", async () => {
    const { b, people: [ani] } = await desk("Ani"); const [bca, mandiri] = await machines(b);
    const d = await debt(b, ani), k = key(), send = () => act(ani, piutang.collectAction, { receivable: d, method: "edc", amount: "50.000", key: k, machine: bca });
    const first = await send();
    expect(await act(ani, tutup.nameMachinesAction, { [`m:${first.receipt}:1`]: mandiri })).toMatchObject({ ok: "Mesinnya disimpan." });
    expect(await uses(b)).toEqual([bca, mandiri]);
    expect((await send()).receipt).toBe(first.receipt);
    expect(await uses(b)).toEqual([bca, mandiri]);
  });
});
