// PIM-01 on the screen, without a database: the words and the order of what waits at the desk, the bill with a waiting request, and the payment sheet that keeps
// what was typed when the answer comes. Synthetic data (MIG-2).
import { createElement as h, type ReactElement, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ bill: null as unknown, waiting: [] as unknown[], asked: 0, inbox: null as unknown, cancel: null as Error | null, cancelled: [] as string[], refuse: null as Error | null, fresh: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.fresh.push(p); } }));
vi.mock("next/navigation", async (real) => ({ ...(await real<object>()), useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("../../src/components/ui/worklist-refresh", () => ({ WorklistRefresh: () => h("i", null, "SEGAR") }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "fo_cashier", activeBranchId: "b1", tenantId: "t" } } }) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (real) => ({ ...(await real<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => { io.asked++; return { rows: [{ r: io.waiting }] }; } }) }));
vi.mock("../../src/modules/approvals/approvals", async (real) => ({ ...(await real<object>()), cancelApproval: async (_db: unknown, id: string) => { if (io.cancel) throw io.cancel; io.cancelled.push(id); } }));
vi.mock("../../src/modules/cashier/kasir/kasir", async (real) => ({ ...(await real<object>()), receivePayment: async () => { throw io.refuse; } }));
vi.mock("../../src/app/(app)/kasir/data", async (real) => ({ ...(await real<object>()), loadInvoice: async () => io.bill }));
vi.mock("../../src/app/(app)/jadwal/permintaan-pasien/asked", () => ({ AskedBill: () => null }));
vi.mock("../../src/app/(app)/persetujuan/data", () => ({ loadInbox: async () => io.inbox, loadDecided: async () => ({ kind: "ok", rows: [], more: false, month: "2026-12", now: "2026-12", type: null, types: [] }) }));

import InvoicePage from "../../src/app/(app)/kasir/[invoiceId]/page";
import { type Drawn, redrawn, standing } from "../../src/app/(app)/kasir/[invoiceId]/withdraw";
import { receiveAction } from "../../src/app/(app)/kasir/actions";
import { FindPatient } from "../../src/app/(app)/kasir/find-patient";
import { withdrawRequestAction } from "../../src/app/(app)/kasir/request-actions";
import Daftar from "../../src/app/(app)/persetujuan/@daftar/page";
import { CommandError } from "../../src/lib/command";
import { KasirError } from "../../src/modules/cashier/kasir/kasir";
import { queueOrder, waitingText } from "../../src/modules/approvals/desk";
import { nextInQueue } from "../../src/modules/approvals/inbox";

const ID = "0197f0a0-0000-7000-8000-000000000001", ASK = "0197f0a0-0000-7000-8000-000000000002";
const ctx = { t: ID, r: "fo_cashier", b: "b1" } as never;
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
beforeEach(() => { Object.assign(io, { waiting: [], asked: 0, cancel: null, cancelled: [], fresh: [] }); });

describe("the words", () => {
  const now = new Date("2026-12-30T05:00:00Z"); // 12.00 WIB
  const at = (m: number) => new Date(+now - m * 60_000);
  it("say how long somebody waits, today only", () => {
    expect([0, 1, 6, 59, 60, 65, 121].map((m) => waitingText("manual_discount", at(m), now))).toEqual(["Ditunggu di kasir, baru saja", "Ditunggu di kasir, 1 menit", "Ditunggu di kasir, 6 menit", "Ditunggu di kasir, 59 menit",
      "Ditunggu di kasir, 1 jam", "Ditunggu di kasir, 1 jam 5 menit", "Ditunggu di kasir, 2 jam 1 menit"]);
    expect(waitingText("cash_shift_variance", at(6), now)).toBe("Kasir menunggu untuk menutup shift, 6 menit");
    expect(waitingText("invoice_void", at(-1), now)).toBe("Ditunggu di kasir, baru saja"); // the clock of the database is a little ahead
    expect([waitingText("invoice_void", at(12 * 60 + 1), now), waitingText("purchase_order", at(6), now)]).toEqual([null, null]); // 23.59 yesterday; no desk request
  });
  it("the next request follows the order of the list: the desk first, then the longest wait", () => {
    const r = (id: string, type: string, m: number, own = false) => ({ id, type, requestedAt: at(m), own });
    const q = [r("e", "purchase_order", 90), r("d", "purchase_order", 3_000), r("a", "manual_discount", 9), r("c", "manual_discount", 2_000), r("b", "invoice_void", 5)].sort((x, y) => queueOrder(x, y, now));
    expect(q.map((x) => x.id)).toEqual(["a", "b", "d", "c", "e"]);
    const next = (id: string, rows = q) => nextInQueue(rows, q.find((x) => x.id === id)!, now);
    expect(["a", "b", "d", "c", "e"].map((x) => next(x))).toEqual(["b", "d", "c", "e", "a"]);
    expect(["a", "b", "d", "c", "e"].map((x) => next(x, q.filter((y) => y.id !== x)))).toEqual(["b", "d", "c", "e", "a"]); // decided: it has left the list
    expect(next("a", q.map((x) => ({ ...x, own: x.id === "b" })))).toBe("d");
    expect(next("a", [q[0]])).toBeNull();
  });
});

describe("the list of Persetujuan", () => {
  const render = async (rows: object[], q: object = {}, more = false) => {
    io.inbox = { kind: "ok", rows, more, type: null, types: [], lateCorrections: 0, copies: null };
    const b = (Daftar({ searchParams: Promise.resolve(q) as never }) as ReactElement<{ children: ReactElement }>).props.children;
    return text(renderToStaticMarkup(h(Suspense, null, await (b.type as (p: unknown) => Promise<ReactElement>)(b.props))));
  };
  const row = (type: string, requestedAt: Date) => ({ id: ASK, type, typeLabel: "Diskon manual", state: "pending", requestedAt, requesterName: "Rina", requestedAs: "fo_cashier", reason: null, amountRupiah: 50_000, branchId: "b1", branchName: "Kemang", subjectKind: "invoice_line", own: false, what: null });
  it("says who waits at the desk, renews in Menunggu only, and tells the order at the limit", async () => {
    const out = await render([row("manual_discount", new Date())], {}, true);
    expect(out.match(/Ditunggu di kasir, baru saja/g)).toHaveLength(3); // the two shapes of the table, and the row of a phone
    expect(out).toContain("Menampilkan 200 permintaan: yang ditunggu di kasir dulu, lalu yang paling lama menunggu.");
    expect(out.match(/SEGAR/g)).toHaveLength(1);
    expect(await render([row("purchase_order", new Date())])).not.toContain("Ditunggu di kasir");
    expect(await render([], { status: "diputuskan" })).not.toContain("SEGAR");
  });
});

describe("the bill", () => {
  const line = { id: "l1", item_id: "i1", name: "Serum", quantity: 1, unit_price: 150_000, discount: 0, line_total: 150_000, paid: 0, tax_category: "non_object", vat_amount: 0, promo_code: null, dispensing: null, discount_requested: null as number | null };
  const page = async (o: { outstanding?: number } & object = {}, l: object = {}, payable = o.outstanding ?? 150_000) => {
    io.bill = { kind: "ok", payable, role: "fo_cashier", ctx, branches: [], platforms: [], short: [], why: {}, listed: {}, due: [], lost: [], minDp: 0, voidOwnerOnly: false, attribution: null, bcs: [], next: null, onSale: null, useToday: null, bundle: false, stopped: [], back: [], taken: {},
      refunds: [], moves: [], packaged: [], atDesk: [], care: false,
      inv: { id: ID, number: "INV-1", state: "issued", counter: true, visit_id: null, issued_at: "2026-12-28T03:00:00Z", patient: { id: ID, name: "Dewi", mrn: "RM-1" }, branch: { id: "b1", name: "Kemang" }, total: 150_000, outstanding: 150_000, received: 0, void_pending: false, void: null,
        can_pay: true, patient_balance: null, port: null, tenders: [{ method: "cash", available: true, blocked: null }], charges: [], receipts: [], lines: [{ ...line, ...l }], ...o } };
    const b = (InvoicePage({ params: Promise.resolve({ invoiceId: ID }) }) as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
    return text(renderToStaticMarkup(await (b.type as (p: unknown) => Promise<ReactElement>)(b.props)));
  };
  const w = (o: object) => ({ approval_id: ASK, line: "l1", mine: true, requested_at: minutesAgo(0).toISOString(), manager_decides: true, ...o });
  const asks = { discount_requested: 15_000 };
  const voids = { void_pending: true, void: { approval_id: ASK, state: "pending", requested_at: "2026-12-28T03:00:00Z", requested_by: null, reason: null } };
  it("without a waiting request it stays still and asks nothing", async () => {
    const out = await page();
    expect(out).toContain("Terima Pembayaran");
    expect(out).not.toMatch(/SEGAR|Tarik Permintaan|memutuskan/);
    expect(io.asked).toBe(0);
  });
  it("a waiting discount: who decides, since when, and the way back for who asked only", async () => {
    io.waiting = [w({})];
    const mine = await page({}, asks);
    for (const x of ["SEGAR", "Manajer cabang atau Owner memutuskan. Ditunggu di kasir, baru saja", "Tarik Permintaan"]) expect(mine).toContain(x);
    io.waiting = [w({ mine: false, approval_id: null, requested_at: null, manager_decides: false })];
    const other = await page({}, asks);
    expect(other).toContain("belum bisa dibayar. Owner memutuskan");
    expect(other).toContain("SEGAR");
    expect(other).not.toMatch(/Tarik Permintaan|Ditunggu/);
  });
  it("the sheet proposes what can be paid now, and says why that is less than the balance", async () => {
    io.waiting = [w({})];
    const out = await page({ outstanding: 555_000 }, asks, 222_000);
    expect(out).toContain("Baru Rp222.000 yang bisa dibayar: diskon di tagihan ini masih menunggu persetujuan.");
    expect(out).toContain("Terima Rp222.000");
    expect(out).toMatch(/Sisa setelah pembayaran ini Rp333\.000/);
    expect(out).not.toMatch(/Terima Rp555\.000|melebihi/);
    expect(await page()).not.toContain("yang bisa dibayar");
  });
  it("nothing can be paid yet: a sentence, and no button that must fail", async () => {
    io.waiting = [w({})];
    const out = await page({}, asks, 0);
    expect(out).toContain("Belum ada yang bisa dibayar: diskon di tagihan ini masih menunggu persetujuan.");
    expect(out).not.toMatch(/Terima Rp|Isi jumlah|Bagi Pembayaran|Sisa setelah/);
  });
  it("a waiting cancellation the same", async () => {
    io.waiting = [w({ line: null })];
    const mine = await page(voids);
    for (const x of ["SEGAR", "Pembatalan tagihan sedang diajukan. Manajer cabang atau Owner memutuskan di Persetujuan.", "Ditunggu di kasir, baru saja", "Tarik Permintaan"]) expect(mine).toContain(x);
    io.waiting = [w({ line: null, mine: false, approval_id: ASK })];
    expect(await page(voids)).not.toContain("Tarik Permintaan");
  });
});

describe("the payment sheet when the answer comes", () => {
  // `payable`: what kasir_payable counts, so the line that waits is not in it
  const drawn: Drawn = { waits: "l1", payable: 200_000, n: 0, note: false };
  it("keeps what was typed and says that another amount can be paid", () => {
    expect(redrawn(drawn, "", 550_000, true)).toEqual({ waits: "", payable: 550_000, n: 0, note: true });
  });
  it("goes on saying it while the sheet holds the old amount: a second answer without a new amount, or another amount", () => {
    const first = redrawn({ ...drawn, waits: "l1 l2" }, "l2", 500_000, true);
    expect(first).toEqual({ waits: "l2", payable: 500_000, n: 0, note: true });
    expect(redrawn(first, "", 500_000, true)).toEqual({ waits: "", payable: 500_000, n: 0, note: true });
    expect(redrawn(first, "l2", 400_000, true)).toEqual({ waits: "l2", payable: 400_000, n: 0, note: true });
  });
  it("starts with the new amount while nobody typed, after a yes, a no and a withdrawal alike", () => {
    expect(redrawn(drawn, "", 550_000, false)).toEqual({ waits: "", payable: 550_000, n: 1, note: false });
    expect(redrawn(drawn, "", 600_000, false)).toEqual({ waits: "", payable: 600_000, n: 1, note: false }); // the balance is the same, the line can be paid now
  });
  it("an answer that changes no amount, an own payment and a refresh without news leave it alone", () => {
    for (const touched of [true, false]) {
      expect(redrawn(drawn, "", 200_000, touched)).toMatchObject({ n: 0, note: false }); // the whole line given away
      expect(redrawn(drawn, "l1", 50_000, touched)).toMatchObject({ n: 0, note: false });
      expect(redrawn(drawn, "l1", 200_000, touched)).toBe(drawn);
    }
  });
});

describe("a refusal about the balance", () => {
  it("leaves when the balance or what can be paid is another one than at the press; every other answer stays", () => {
    const no = { error: "Jumlah melebihi yang bisa dibayar sekarang.", at: "555000:222000" };
    expect(standing(no, "555000:222000")).toBe(no);
    expect(standing(no, "522000:522000")).toEqual({}); // yes
    expect(standing(no, "555000:555000")).toEqual({}); // no
    for (const other of [{ error: "Nomor referensi sudah dipakai." }, { ok: "Pembayaran diterima." }]) expect(standing<{ at?: string; ok?: string; error?: string }>(other, "522000:522000")).toBe(other);
  });
  it("the action marks only that refusal with the bill of the press", async () => {
    const press = (reason: string | null, before: { at?: string } = {}) => {
      io.refuse = reason ? new KasirError("ERR_INVALID_INPUT", reason) : new Error("putus");
      const f = new FormData();
      for (const [k, v] of Object.entries({ invoice: ID, key: ASK, left: "555000", at: "555000:222000", "m:0": "cash", "a:0": "555.000", ctx_t: ID })) f.set(k, v);
      return receiveAction(before, f);
    };
    expect(await press("overpayment")).toMatchObject({ error: expect.stringContaining("yang bisa dibayar sekarang"), at: "555000:222000" });
    expect(await press("discount_pending")).toMatchObject({ at: "555000:222000" });
    for (const r of ["bill_moved", "min_dp"]) expect(await press(r)).toEqual({ error: expect.any(String), n: 1 });
    const unsure = await press(null, { at: "555000:222000" }); // perhaps recorded: this one never leaves by itself
    expect(unsure.error).toContain("belum pasti");
    expect(unsure.at).toBeUndefined();
  });
});

describe("Tarik Permintaan", () => {
  const press = (o: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries({ approval: ASK, invoice: ID, what: "discount", ...o })) f.set(k, v); return withdrawRequestAction({}, f); };
  it("answers what became of the bill, and a bill that was quicker", async () => {
    expect(await press()).toEqual({ over: "Permintaan diskon ditarik. Baris ini kembali ke harga normal." });
    expect(await press({ what: "void" })).toEqual({ over: "Permintaan pembatalan ditarik. Tagihan tetap berlaku." });
    expect([io.cancelled, io.fresh]).toEqual([[ASK, ASK], ["/kasir", "/persetujuan", "/kasir", "/persetujuan"]]);
    io.cancel = new CommandError("ERR_NOT_FOUND");
    io.fresh = [];
    expect(await press()).toEqual({ over: "Permintaan ini sudah diputuskan atau ditarik. Lihat tagihannya." });
    expect(io.fresh).toEqual(["/kasir", "/persetujuan"]);
  });
  it("an id that is none, and a failure, change nothing on the page", async () => {
    expect((await press({ approval: "x" })).error).toContain("Muat ulang");
    io.cancel = new Error("putus");
    expect((await press()).error).toContain("belum pasti tersimpan");
    expect([io.cancelled, io.fresh]).toEqual([[], []]);
  });
});

it("Kasir: the lists stand in one place with and without work, so a refresh drops nothing typed in them", () => {
  const out = (of: string[]) => renderToStaticMarkup(h(FindPatient, { of, open: "/kasir/terbuka", children: h("b") }));
  expect(out([])).not.toContain("<input");
  expect(out(["Dewi RM-1"])).toContain("<input");
  for (const of of [[], ["Dewi RM-1"]]) expect(out(of)).toContain('<div class="contents"><b></b></div>');
});
