// AU-money-3 (0559): one account opens its entries and equals its row of the trial balance (a month with over 200 entries, per page and per
// branch), the journal has pages, and Balik Jurnal turns a wrong manual journal back once: success, refusals, wrong role, other branch, other
// clinic, double press, locked month, and the months before the official start. Against PostgreSQL. Synthetic data (MIG-2).
import type pg from "pg";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import { APP_GROUP_ROLE, withTenantContext } from "../../src/db/rls/context";
import { openAppPool } from "../../src/db/rls/pool";
import { createHarness, type Harness, testPool } from "../rls/harness";
import { wibDay } from "../support/dates";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/keuangan/buku-besar", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";
const { accountLedger, journal, journalEntry, lockPeriod, postManual, report, reverseManual } = await import("../../src/modules/accounting/ledger/ledger");
const { documentOf, reversalDay } = await import("../../src/app/(app)/keuangan/buku-besar/labels");
const { assignBranch, assignRole, createMembership, resolveContext } = await import("../../src/modules/org/identity");
const actions = await import("../../src/app/(app)/keuangan/buku-besar/actions");
const accountPage = await import("../../src/app/(app)/keuangan/buku-besar/akun/[akun]/page");
const entryPage = await import("../../src/app/(app)/keuangan/buku-besar/jurnal/[id]/page");
const booksPage = await import("../../src/app/(app)/keuangan/buku-besar/page");

let h: Harness; let app: pg.Pool; let owner: pg.Pool;
let n = 0;
type T = { tenantId: string; b1: string; b2: string };
type P = { acc: string; tenantId: string; role: Role; branch?: string };
const WIDE = ["owner", "finance", "auditor"];
const key = () => crypto.randomUUID();
const today = wibDay(0);
const START = `${today.slice(0, 8)}01`;
const LAST = new Date(Date.parse(`${START}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const PREV = { from: `${LAST.slice(0, 8)}01`, to: LAST };
async function tenant(name: string): Promise<T> {
  const tenantId = (await h.admin.query(`insert into tenants_registry (lifecycle_state) values ('live') returning id`)).rows[0].id as string;
  await h.admin.query(`insert into tenants (id, legal_name, sak_framework) values ($1, $2, 'emkm')`, [tenantId, name]);
  const br = async (c: string) => (await h.admin.query(`insert into branches (tenant_id, code, name, timezone) values ($1, $2, $2, 'Asia/Jakarta') returning id`, [tenantId, c])).rows[0].id as string;
  return { tenantId, b1: await br("BB1"), b2: await br("BB2") };
}
async function person(t: T, role: Role): Promise<P> {
  const acc = (await h.admin.query(`insert into auth_user (name, email, two_factor_enabled) values ('X', $1, true) returning id`, [`al${++n}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(owner, { tenantId: t.tenantId, accountId: acc, displayName: `Staf Buku ${n}` });
  const rid = await assignRole(h.admin, { tenantId: t.tenantId, staffId, role });
  if (!WIDE.includes(role)) await assignBranch(h.admin, { tenantId: t.tenantId, staffRoleId: rid, branchId: t.b1 });
  return { acc, tenantId: t.tenantId, role, branch: WIDE.includes(role) ? undefined : t.b1 };
}
const contextOf = (p: P) => resolveContext(app, p.acc, { tenantId: p.tenantId, actingRole: p.role, activeBranchId: p.branch });
const as = async <R>(p: P, fn: (db: pg.PoolClient) => Promise<R>) => withTenantContext(app, await contextOf(p), fn);
const why = (x: Promise<unknown>) => x.then(() => "ok", (e: { code?: string; reason?: string }) => `${e.code}${e.reason ? `:${e.reason}` : ""}`);
async function act(p: P, action: typeof actions.reverseAction, fields: Record<string, string>, state: Parameters<typeof actions.reverseAction>[0] = {}) {
  io.ctx = await contextOf(p);
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: p.tenantId, ctx_r: p.role, ctx_b: p.branch ?? "", key: key(), ...fields })) f.set(k, v);
  return action(state, f).catch((e: Error) => ({ to: e.message.replace("redirect ", ""), error: undefined as string | undefined }));
}
async function page(p: P, Page: (x: never) => React.ReactElement, params: Record<string, string>, search: Record<string, string> = {}): Promise<{ text: string; html: string }> {
  io.ctx = await contextOf(p);
  const stream = await renderToReadableStream(Page({ params: Promise.resolve(params), searchParams: Promise.resolve(search) } as never), { onError: () => undefined });
  await stream.allReady;
  const html = (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "").replace(/&amp;/g, "&");
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}
const lines = (amount: number, branchId?: string | null) => [{ account: "branch_expense", branchId, debit: amount }, { account: "bank", branchId, credit: amount }];
const post = async (p: P, date: string, amount: number, branchId?: string | null, memo = "Biaya admin bank salah catat") => (await as(p, (db) => postManual(db, key(), { date, memo, lines: lines(amount, branchId) }))).entryId;
const closing = async (p: P, k: string, o: { from: string; to: string; branchId?: string }) => (await as(p, (db) => report(db, o))).trial_balance.find((x) => x.key === k)?.closing ?? 0;

let A: T; let B: T; let OWN: P; let FIN: P; let AUD: P; let MGR: P; let FO: P; let BFIN: P;
beforeAll(async () => {
  h = await createHarness();
  io.pool = app = await openAppPool({ connectionString: h.urlAs(await h.createLoginRole("", [APP_GROUP_ROLE])), max: 8 });
  owner = testPool({ connectionString: h.ownerUrl(), max: 2 });
  A = await tenant("PT Akun Sintetis"); B = await tenant("PT Akun Lain");
  OWN = await person(A, "owner"); FIN = await person(A, "finance"); AUD = await person(A, "auditor"); MGR = await person(A, "manager"); FO = await person(A, "fo_cashier");
  BFIN = await person(B, "finance");
  await post(FIN, PREV.from, 7_000, A.b1); // before the period: the opening balance of this month
  await as(FIN, async (db) => { for (let i = 1; i <= 230; i++) await postManual(db, key(), { date: START, memo: `Biaya kecil uji nomor ${i}`, lines: lines(1_000 + i, i % 2 ? A.b1 : A.b2) }); });
  await post(BFIN, START, 919_191, B.b1, "Jurnal rahasia klinik lain");
}, 300_000);
afterAll(async () => { await app?.end(); await owner?.end(); await h?.close(); });

describe("one account opens its entries", () => {
  it("over 200 entries in a month: opening, debit, credit and closing are its row of the trial balance; the pages hold every line once and the balance runs on", async () => {
    for (const branchId of [undefined, A.b1, A.b2]) {
      const o = { from: START, to: today, branchId };
      const row = (await as(FIN, (db) => report(db, o))).trial_balance.find((x) => x.key === "bank")!;
      const first = await as(FIN, (db) => accountLedger(db, { account: "bank", ...o }));
      expect(first).toMatchObject({ opening: row.opening, debit: row.debit, credit: row.credit, closing: row.closing, total: branchId ? 115 : 230, pages: branchId ? 3 : 5, page: 1 });
      const all = [first, ...(await Promise.all(Array.from({ length: first.pages - 1 }, (_, i) => as(FIN, (db) => accountLedger(db, { account: "bank", ...o, page: i + 2 })))))].flatMap((p) => p.rows);
      expect(new Set(all.map((r) => r.id)).size).toBe(first.total);
      let run = row.opening;
      for (const r of all) expect(r.balance).toBe((run += r.debit - r.credit));
      expect(run).toBe(row.closing);
      if (branchId) expect(all.every((r) => r.branch_id === branchId)).toBe(true);
    }
    expect((await as(FIN, (db) => accountLedger(db, { account: "bank", from: START, to: today }))).opening).toBe(-7_000);
    expect((await as(FIN, (db) => accountLedger(db, { account: "bank", from: START, to: today, page: 999 }))).page).toBe(5);
  });
  it("the journal has pages past 200, and the manual ones alone", async () => {
    const seen = new Set<string>();
    for (let p = 1; p <= 5; p++) for (const e of (await as(AUD, (db) => journal(db, { from: START, to: today, page: p, size: 50 }))).entries) seen.add(e.id);
    expect(seen.size).toBe(230);
    expect(await as(AUD, (db) => journal(db, { from: START, to: today, manual: true, size: 1 }))).toMatchObject({ total: 230, pages: 230 });
  });
  it("refuses an unknown account, a wrong period, another role, another clinic's branch; the other clinic reads only its own", async () => {
    const read = (p: P, o: object) => why(as(p, (db) => accountLedger(db, { account: "bank", from: START, to: today, ...o })));
    expect(await read(FIN, { account: "tidak_ada" })).toBe("ERR_NOT_FOUND:account");
    expect(await read(FIN, { from: today, to: START < today ? START : "2020-01-01" })).toBe("ERR_INVALID_INPUT:period");
    expect(await read(FIN, { page: 0 })).toBe("ERR_INVALID_INPUT:period");
    expect(await read(FIN, { branchId: B.b1 })).toMatch(/^ERR_NOT_FOUND/);
    for (const p of [MGR, FO]) {
      expect(await read(p, {}), p.role).toMatch(/^ERR_FORBIDDEN/);
      expect(await why(as(p, (db) => journal(db, { from: START, to: today }))), p.role).toMatch(/^ERR_FORBIDDEN/);
    }
    expect(await as(BFIN, (db) => accountLedger(db, { account: "bank", from: START, to: today }))).toMatchObject({ total: 1, closing: -919_191 });
  });
  it("the pages: a link on the account, the lines, the pager; a role without access is told so; an unusable address is not found", async () => {
    const neraca = await page(OWN, booksPage.default as never, {}, { bagian: "neraca", dari: START, sampai: today });
    expect(neraca.html).toContain(`href="/keuangan/buku-besar/akun/bank?dari=${START}&sampai=${today}"`);
    const bank = await page(AUD, accountPage.default as never, { akun: "bank" }, { dari: START, sampai: today, hal: "2" });
    for (const w of ["Saldo awal", "Saldo akhir", "Jurnal manual", "Baris 51 sampai 100 dari 230"]) expect(bank.text).toContain(w);
    expect(bank.text).not.toContain("919.191");
    expect((await page(MGR, accountPage.default as never, { akun: "bank" })).text).not.toContain("Saldo akhir");
    expect((await page(FIN, accountPage.default as never, { akun: "petty_cash" }, { dari: START, sampai: today })).text).toContain("Tidak ada jurnal untuk akun ini");
    expect((await page(FIN, accountPage.default as never, { akun: "tidak_ada" })).text).not.toContain("Saldo akhir");
    const list = await page(FIN, booksPage.default as never, {}, { dari: START, sampai: today, hal: "5" });
    expect(list.text).toContain("Jurnal 201 sampai 230 dari 230");
  });
  it("names a document by its number, links only where a page exists", () => {
    expect(documentOf({ kind: "receipt", id: "x", number: "KW-1" }, "finance")).toEqual({ text: "Struk KW-1", href: "/kasir/struk/x" });
    expect(documentOf({ kind: "settlement", id: null, number: "S-9" }, "finance")).toEqual({ text: "Setoran S-9" });
    expect(documentOf(null, "finance")).toBeNull();
    expect(documentOf({ kind: "cash_move", id: null, number: "SETOR-1" }, "finance")).toEqual({ text: "Bukti SETOR-1" });
    const transfer = { kind: "transfer", id: "x", number: null } as const;
    expect([documentOf(transfer, "owner")?.href, documentOf(transfer, "finance")?.href]).toEqual(["/pembelian/transfer/x", undefined]); // Pembelian shows finance Utang alone
    expect([reversalDay({ business_date: "2026-11-05" }, ["2026-11"], "2026-12-25"), reversalDay({ business_date: "2026-11-05" }, [], "2026-12-25")]).toEqual(["2026-12-25", "2026-11-05"]);
  });
});

describe("the number of a document without a page (0569)", () => {
  it("a payout shows its reference at the bank, not the count of attempts; money moved without a shift shows its slip", async () => {
    const document = async (kind: string, id: string) => (await h.admin.query(`select ledger_document($1, $2, $3) d`, [A.tenantId, kind, id])).rows[0].d;
    const { recordMove } = await import("../../src/modules/accounting/cash/cash");
    const paid = (await h.admin.query(`insert into gateway_settlements (tenant_id, branch_id, method, settled_on, gross, received, reference, command_key, recorded_by, recorded_as)
      select $1, $2, 'edc', $3, 90000, 89000, 'EDC-BANK-77', 'uji-setoran-77', id, 'finance' from staff where tenant_id = $1 limit 1 returning id`, [A.tenantId, A.b1, today])).rows[0].id;
    expect(await document("gateway_settlement", paid)).toEqual({ kind: "settlement", id: null, number: "EDC-BANK-77" });
    await as(FIN, (db) => recordMove(db, key(), A.b1, { kind: "fill", amount: 50_000, date: today, reference: "KAS-KECIL-77", note: "Isi kas kecil uji" }));
    const moved = (await h.admin.query(`select id from cash_moves where tenant_id = $1`, [A.tenantId])).rows[0].id;
    expect(await document("cash_move", moved)).toEqual({ kind: "cash_move", id: null, number: "KAS-KECIL-77" });
    expect((await h.admin.query(`select ledger_document($1, 'cash_move', $2) d`, [B.tenantId, moved])).rows[0].d).toBeNull();
  });
});

describe("Balik Jurnal", () => {
  const reason = "Salah pilih akun, seharusnya kas kecil";
  it("nets to zero in every account and branch, keeps both, once for a double press, and names who and why", async () => {
    const before = await as(FIN, (db) => report(db, { from: START, to: today }));
    const id = await post(FIN, START, 123_456, A.b1);
    const k = key();
    const [x, y] = await Promise.all([1, 2].map(() => as(FIN, (db) => reverseManual(db, k, { entryId: id, date: today, memo: reason }))));
    expect(x.entryId).toBe(y.entryId);
    const after = await as(FIN, (db) => report(db, { from: START, to: today }));
    expect(after.trial_balance.map((a) => [a.key, a.closing])).toEqual(before.trial_balance.map((a) => [a.key, a.closing]));
    expect(after.balanced).toBe(true);
    const old = (await as(AUD, (db) => journalEntry(db, id))).entry;
    const made = (await as(AUD, (db) => journalEntry(db, x.entryId))).entry;
    expect(old).toMatchObject({ reversed_by: x.entryId, reversed_on: today, reversible: false });
    expect(made).toMatchObject({ kind: "manual", event: "ManualJournalReversed", reverses_entry_id: id, memo: reason, reversible: false });
    expect(made.posted_by).toMatch(/^Staf Buku/);
    expect([old, made].map((e) => e.lines.map((l) => l.account))).toEqual([["branch_expense", "bank"], ["bank", "branch_expense"]]); // debit first
    expect(made.lines.map((l) => [l.account, l.branch_id, l.credit, l.debit]).reverse()).toEqual(old.lines.map((l) => [l.account, l.branch_id, l.debit, l.credit]));
    expect((await h.admin.query(`select count(*)::int c from audit_events where object_id = $1 and reason_code = 'manual_journal_reversed'`, [x.entryId])).rows[0].c).toBe(1);
    // a second person, another key; the counter entry itself; the same key with another reason
    expect(await why(as(FIN, (db) => reverseManual(db, key(), { entryId: id, date: today, memo: reason })))).toBe("ERR_VERSION_CONFLICT:already_reversed");
    expect(await why(as(FIN, (db) => reverseManual(db, key(), { entryId: x.entryId, date: today, memo: reason })))).toBe("ERR_NOT_AVAILABLE:not_manual");
    expect(await why(as(FIN, (db) => reverseManual(db, k, { entryId: id, date: today, memo: "Alasan yang berbeda" })))).toMatch(/^ERR_IDEMPOTENCY_CONFLICT/);
    // the database keeps it to one by itself, too
    await expect(h.admin.query(`insert into journal_entries (tenant_id, kind, posting_key, event, source_kind, source_id, business_date, period, original_period, reverses_entry_id) select tenant_id, 'reversal', 'uji-dua', 'TestReversed', 'test_fact', id, $2, $3, $3, id from journal_entries where id = $1`, [id, today, today.slice(0, 7)])).rejects.toThrow(/reversed once|journal_entries_reverses_key/);
  });
  it("finance alone, of its own clinic; a reason; a day from the journal to today; never an automatic entry", async () => {
    const id = await post(FIN, START, 5_000, A.b2);
    const go = (p: P, o: object = {}) => why(as(p, (db) => reverseManual(db, key(), { entryId: id, date: today, memo: reason, ...o })));
    for (const p of [OWN, AUD, MGR, FO]) expect(await go(p), p.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await go(BFIN)).toBe("ERR_NOT_FOUND:entry");
    expect(await why(as(BFIN, (db) => journalEntry(db, id)))).toBe("ERR_NOT_FOUND:entry");
    expect(await go(FIN, { memo: "pendek" })).toBe("ERR_INVALID_INPUT:reversal");
    expect(await go(FIN, { date: LAST })).toBe("ERR_INVALID_INPUT:reversal_date");
    expect(await go(FIN, { date: wibDay(1) })).toBe("ERR_INVALID_INPUT:reversal_date");
    const auto = (await h.admin.query(`with e as (select set_config('app.ledger_entry', '', false)) select ledger_post($1, 'auto', 'uji-otomatis', 'ExpenseRecorded', 'expense', gen_random_uuid(), null, $2, $3::jsonb, null, null, null) id from e`,
      [A.tenantId, START, JSON.stringify([{ account: "branch_expense", branch: A.b1, debit: 900 }, { account: "bank", branch: A.b1, credit: 900 }])])).rows[0].id as string;
    expect(await go(FIN, { entryId: auto })).toBe("ERR_NOT_AVAILABLE:not_manual");
    expect((await as(FIN, (db) => journalEntry(db, id))).entry.reversible).toBe(true);
  });
  it("through its form: the page says it, the answer opens the counter entry, a double press lands on the same one", async () => {
    const id = await post(FIN, START, 8_000);
    expect((await page(FIN, entryPage.default as never, { id })).text).toContain("Tanggal pembalik");
    for (const p of [OWN, AUD]) expect((await page(p, entryPage.default as never, { id })).text, p.role).not.toContain("Tanggal pembalik");
    expect((await page(MGR, entryPage.default as never, { id })).text).not.toContain("Rp8.000");
    expect((await page(BFIN, entryPage.default as never, { id })).text).not.toContain("Rp8.000");
    expect((await act(FIN, actions.reverseAction, { entry: id, date: today, memo: "pendek" })).error).toBe("Tulis alasan, 10 sampai 500 huruf.");
    expect((await act(OWN, actions.reverseAction, { entry: id, date: today, memo: reason })).error).toBe("Hanya Keuangan yang dapat mengubah buku besar.");
    const k = key();
    const [one, two] = [await act(FIN, actions.reverseAction, { entry: id, date: today, memo: reason, key: k }), await act(FIN, actions.reverseAction, { entry: id, date: today, memo: reason, key: k })];
    expect(one).toEqual(two);
    expect((one as { to: string }).to).toMatch(/^\/keuangan\/buku-besar\/jurnal\/[0-9a-f-]{36}\?baru=1$/);
    expect((await act(FIN, actions.reverseAction, { entry: id, date: today, memo: reason })).error).toBe("Jurnal ini sudah dibalik. Muat ulang halaman untuk melihat pembaliknya.");
    expect((await page(FIN, entryPage.default as never, { id })).text).toMatch(/Sudah dibalik.*Buka jurnal pembalik/);
  });
  it("a manual journal takes more than four lines, up to 20", async () => {
    io.ctx = await contextOf(FIN);
    const f: Record<string, string> = { date: today, memo: "Pembagian biaya sewa lima baris" };
    for (let i = 0; i < 5; i++) Object.assign(f, { [`account${i}`]: "branch_expense", [`debit${i}`]: "1.000" });
    Object.assign(f, { account5: "bank", credit5: "5.000" });
    expect((await act(FIN, actions.manualAction, f) as { ok?: string }).ok).toBe("Jurnal manual dicatat.");
    expect((await as(FIN, (db) => journal(db, { from: START, to: today, size: 1 }))).entries[0].lines).toHaveLength(6);
  });
  it("a locked month refuses the counter entry; today's month takes it and the locked month keeps its figures", async () => {
    const id = await post(FIN, PREV.to, 40_000, A.b1);
    await as(FIN, (db) => lockPeriod(db, key(), PREV.to.slice(0, 7)));
    const locked = await closing(FIN, "bank", PREV);
    expect(await why(as(FIN, (db) => reverseManual(db, key(), { entryId: id, date: PREV.to, memo: reason })))).toBe(`ERR_PERIOD_LOCKED:${PREV.to.slice(0, 7)}`);
    expect((await act(FIN, actions.reverseAction, { entry: id, date: PREV.to, memo: reason })).error).toBe("Periode itu sudah dikunci. Pilih tanggal di periode yang masih terbuka.");
    await as(FIN, (db) => reverseManual(db, key(), { entryId: id, date: today, memo: reason }));
    expect(await closing(FIN, "bank", PREV)).toBe(locked);
  });
});

describe("after the official start", () => {
  const reason2 = "Salah tanggal dan akun waktu mencatat";
  it("the account shows the official months alone, like the trial balance; a journal from before is not turned back, a correction of the opening on the first day only", async () => {
    const old = await post(FIN, START, 11_000, A.b1); // posted before the start, in the month that becomes official
    const before = await post(BFIN, PREV.to, 77_000, B.b1);
    for (const t of [A, B]) await h.admin.query(`with p as (select id from staff where tenant_id = $1 limit 1), d as (
        insert into ledger_opening_drafts (tenant_id, starts_on, lines, digest, source_note, command_key, prepared_by) select $1, $2, '[]', repeat('0', 64), 'Angka awal uji', 'uji-saldo-awal', id from p returning id)
      insert into ledger_activations (tenant_id, map_version, starts_on, activated_by, opening_draft_id, command_key) select $1, ledger_map_version(), $2, p.id, d.id, 'uji-mulai-buku' from p, d`, [t.tenantId, START]);
    const o = { from: PREV.from, to: today };
    const row = (await as(BFIN, (db) => report(db, o))).trial_balance.find((x) => x.key === "bank")!;
    expect(await as(BFIN, (db) => accountLedger(db, { account: "bank", ...o }))).toMatchObject({ from: START, official: true, opening: row.opening, closing: row.closing, total: 1 });
    expect(await why(as(BFIN, (db) => reverseManual(db, key(), { entryId: before, date: today, memo: reason2 })))).toBe("ERR_NOT_AVAILABLE:before_start");
    expect((await as(BFIN, (db) => journalEntry(db, before))).entry).toMatchObject({ official: false, reversible: false });
    expect((await as(FIN, (db) => journalEntry(db, old))).entry).toMatchObject({ official: true, reversible: true });
    const fix = (await as(FIN, (db) => postManual(db, key(), { date: START, memo: "Koreksi saldo awal bank uji", opening: true, lines: [{ account: "bank", debit: 3_000 }, { account: "opening_balance_equity", credit: 3_000 }] }))).entryId;
    const bank = () => as(FIN, (db) => accountLedger(db, { account: "bank", from: START, to: today }));
    const x = await bank();
    if (today !== START) expect(await why(as(FIN, (db) => reverseManual(db, key(), { entryId: fix, date: today, memo: reason2 })))).toBe("ERR_INVALID_INPUT:opening_date");
    await as(FIN, (db) => reverseManual(db, key(), { entryId: fix, date: START, memo: reason2 }));
    const y = await bank();
    expect([y.opening, y.total]).toEqual([x.opening - 3_000, x.total]); // it stands in the opening balance, not among the lines
  });
});
