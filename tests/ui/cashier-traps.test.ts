// Traps on the pages of the cashier (A15), without a database: a control that can only be refused is not offered, a row that would come back is not
// "deleted", one button makes the second bill, and Piutang takes money the way Kasir does. Synthetic data (MIG-2).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, isValidElement, type ReactElement, type ReactNode, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ visitPage: null as unknown, bill: null as unknown, receipt: null as unknown, patient: null as unknown, answer: null as unknown, receivable: {} as Record<string, unknown>, source: { known: false, bills: [] } as { known: boolean; bills: { id: string; number: string; issued_at: string }[] }, queue: { open: [], recent: [] } as Record<string, unknown>, visit: {} as unknown, asked: 0, balance: 0, role: "fo_cashier", zone: "Asia/Jakarta" }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath() {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set() {}, delete() {} }) })); // which drawer this browser shows
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect() {}, notFound() {} }));
vi.mock("@/components/ui/button", () => import("../../src/components/ui/button"));
vi.mock("react", async (real) => { const r = await real<typeof import("react")>(); return { ...r, useActionState: (_a: unknown, first: unknown) => [io.answer ?? first, () => {}, false] }; });
vi.mock("../../src/app/(app)/active-zone", () => ({ activeZone: async () => "Asia/Jakarta", branchZones: async () => () => io.zone }));
vi.mock("../../src/modules/privacy/contacts/contacts", async (real) => ({ ...(await real<object>()), readyFacts: async () => ({ clinic: "Klinik Sintetis", contact: "WhatsApp 0811", vendor: "KlinikMu", privacyLink: null, bookingLink: null, officer: null }) }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: { actingRole: io.role, activeBranchId: "b1", tenantId: "t" } } }) }));
vi.mock("../../src/db/rls/context", async (real) => ({ ...(await real<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => ({ rows: [] }) }) }));
vi.mock("../../src/app/(app)/kasir/paket-saldo/data", async (real) => ({ ...(await real<object>()), loadPatient: async () => io.patient }));
vi.mock("../../src/app/(app)/kasir/data", async (real) => ({ ...(await real<object>()), loadVisit: async () => io.visitPage, loadInvoice: async () => io.bill, loadReceipt: async () => io.receipt }));
vi.mock("../../src/app/(app)/jadwal/permintaan-pasien/asked", () => ({ AskedBill: ({ invoice }: { invoice: string }) => `Pasien belum dijawab: ${invoice}` })); // what it reads: tests/crm/request-bill.test.ts
vi.mock("../../src/modules/cashier/receivables/receivables", async (real) => ({ ...(await real<object>()), piutang: async () => ({ receivables: [io.receivable], refunds: [], convertible: [] }), receivableSource: async () => io.source }));
vi.mock("../../src/modules/cashier/kasir/kasir", async (real) => ({ ...(await real<object>()), kasirQueue: async () => io.queue, kasirVisitLines: async () => { io.asked++; return io.visit; } }));
vi.mock("../../src/modules/balance/balance", async (real) => ({ ...(await real<object>()), patientBalance: async () => ({ balance: io.balance }) }));
vi.mock("../../src/modules/packages/schedules/schedules", async (real) => ({ ...(await real<object>()), instalmentSchedules: async () => ({ schedules: [], open: 0, can_set: false }) }));
vi.mock("../../src/modules/cashier/kasir/methods", async (real) => ({ ...(await real<object>()), takesPaylater: async () => false }));

import { IssueForm } from "../../src/app/(app)/kasir/forms";
import InvoicePage from "../../src/app/(app)/kasir/[invoiceId]/page";
import VisitPage from "../../src/app/(app)/kasir/kunjungan/[visitId]/page";
import PatientPage from "../../src/app/(app)/kasir/paket-saldo/[patientId]/page";
import StrukPage from "../../src/app/(app)/kasir/struk/[receiptId]/page";
import CancelPaymentPage from "../../src/app/(app)/kasir/struk/[receiptId]/batal/page";
import { receiptZone } from "../../src/app/(app)/kasir/data";
import ReceivablePage from "../../src/app/(app)/piutang/[receivableId]/page";
import { CollectForm } from "../../src/app/(app)/piutang/forms";
import { ScheduleBlock } from "../../src/app/(app)/kasir/paket-saldo/forms";
import { FormInput } from "../../src/components/ui/form-input";
import { Field } from "../../src/components/ui/field";
import { MethodChips } from "../../src/app/(app)/kasir/method-chips";

const INVOICE = readFileSync(join(import.meta.dirname, "../../src/app/(app)/kasir/[invoiceId]/page.tsx"), "utf8");
const ID = "0197f0a0-0000-7000-8000-000000000001";
const ctx = { t: ID, r: "fo_cashier", b: "b1" } as never;
const html = (e: ReactElement) => renderToStaticMarkup(e);
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The async body of a page inside its Main and Suspense. */
async function body(el: ReactElement) {
  const b = (el as ReactElement<{ children: ReactElement<{ children: ReactElement }> }>).props.children.props.children;
  return html(await (b.type as (p: unknown) => Promise<ReactElement>)(b.props));
}
beforeEach(() => { io.answer = null; io.role = "fo_cashier"; io.asked = 0; io.balance = 0; io.zone = "Asia/Jakarta"; });

describe("the bill of a visit", () => {
  const bill = (rows: object[], over: object = {}) => html(h(IssueForm, { tz: "Asia/Jakarta", ctx, branch: null, visit: ID, patient: ID, label: "Buat tagihan kunjungan", initial: rows as never, ...over }));
  const laser = { item_id: "i1", name: "Laser", price: 400_000, quantity: 3, kind: "service" };
  it("a treatment with Tidak Jadi on the page has no second way out that a reload undoes", () => {
    const out = bill([laser], { undo: ["Laser"] });
    expect(out).not.toContain('aria-label="Hapus Laser"');
    expect(out).toContain("Tandai di Tindakan yang dipilih");
    expect(bill([laser])).toContain('aria-label="Hapus Laser"'); // a role without Tidak Jadi keeps it
  });
  it("what waits for the next bill is put off, not deleted", () => {
    for (const link of [{ selection_item_id: "s1" }, { dispensing_id: "d1" }, { plan_item_id: "p1" }]) {
      const out = bill([{ item_id: "i2", name: "Serum", price: 150_000, quantity: 1, kind: "product", ...link }]);
      expect(out).toContain('aria-label="Tagih nanti Serum"');
      expect(out).not.toContain('aria-label="Hapus Serum"');
    }
  });
  it("chosen more than once on a package: the quantity is not the way to use the session, and the row says what is", () => {
    const out = bill([laser], { packaged: { i1: "Paket Laser 6x" } });
    expect(out).not.toContain("Kurangi jumlah Laser");
    expect(out).toMatch(/<input[^>]*aria-label="Jumlah Laser"[^>]*readOnly=""/i);
    const box = (o: string) => /<input[^>]*aria-label="Jumlah Laser"[^>]*>/.exec(o)![0];
    expect(box(out)).toMatch(/bg-muted text-muted-foreground shadow-none/); // it cannot be typed in and does not look as if it could (NH-18)
    expect(box(bill([laser]))).not.toMatch(/bg-muted text-muted-foreground shadow-none/);
    expect(out).toContain("tidak memakai sesi Paket Laser 6x");
    expect(out).toContain('value="3"'); // it can still be billed as chosen
    expect(bill([laser])).toContain("Kurangi jumlah Laser");
  });
  it("Buat Tagihan tells the form which treatments have Tidak Jadi and which a package holds", async () => {
    const line = (item_id: string, name: string, quantity: number) => ({ item_id, name, kind: "service", quantity, price: 400_000, selection_item_id: null, billed: false, session: false });
    const item = (id: string, name: string, state: string) => ({ id, name, kind: "service", quantity: 1, price: 400_000, state });
    io.visitPage = { kind: "ok", role: "fo_cashier", ctx, branches: [], stock: {}, issued: null, arrived: null, packages: [], offers: [], touchUps: [], former: {}, additions: [], collectors: [], covered: false, next: null,
      uses: [{ kind: "times", service: "i1", name: "Laser", package: "Paket Laser 6x", times: 3 }], made: { fixed: null, items: [item("m1", "Laser", "chosen"), item("m2", "Peeling", "started")] },
      v: { visit_id: ID, branch_id: "b1", closed: false, patient: { id: ID, name: "Dewi", mrn: "RM-1" }, issued: null, lines: [line("i1", "Laser", 3), line("i2", "Peeling", 1)], later: [], products: [], rebill: [], stopped: [] } };
    const out = await body(VisitPage({ params: Promise.resolve({ visitId: ID }) }) as ReactElement);
    expect(out).not.toContain('aria-label="Hapus Laser"');
    expect(out).toContain('aria-label="Hapus Peeling"'); // started: Tidak Jadi is not offered for it
    expect(out).toContain("tidak memakai sesi Paket Laser 6x");
  });
  it("while it asks about a second bill, only one button makes a bill", () => {
    const counter = { visit: undefined };
    expect(bill([laser], counter)).toContain("Terbitkan Tagihan");
    io.answer = { n: 1, billed: { bill: { id: ID, number: "INV-1", state: "unpaid" }, later: "" } };
    const out = bill([laser], counter);
    expect(out).toContain("Tetap Buat Tagihan Kedua");
    expect(out).not.toContain("Terbitkan Tagihan");
  });
});

describe("Terima pembayaran piutang", () => {
  const form = (o: object) => html(h(CollectForm, { ctx, receivable: ID, open: 400_000, ...o }));
  const saldo = (out: string) => /<button[^>]*>(?:(?!<\/button>).)*Saldo<\/button>/.exec(out)![0];
  it("names the amount, and Saldo is closed with its reason while the patient has none", () => {
    const out = form({ balance: 0 });
    expect(out).toContain("Terima Rp400.000");
    expect(out).toContain('name="method" value="cash"');
    expect(saldo(out)).toContain("disabled");
    expect(out).toContain("Pasien ini belum punya saldo. Muat ulang halaman setelah saldo diisi.");
    expect(saldo(form({ balance: 50_000 }))).not.toMatch(/disabled=""/);
  });
  // The form over several states of the page, without a browser: it is called inside one component, so its choices live on from step to step.
  type Step = { balance: number; open?: number; paid?: boolean; pick?: string; type?: string };
  const find = (node: ReactNode, hit: (e: ReactElement) => boolean): ReactElement | undefined => {
    if (Array.isArray(node)) { for (const x of node) { const e = find(x, hit); if (e) return e; } return undefined; }
    if (!isValidElement(node)) return undefined;
    return hit(node) ? node : find((node as ReactElement<{ children?: ReactNode }>).props.children, hit);
  };
  const steps = (...list: Step[]) => {
    const answers = list.map((x) => (x.paid ? { ok: "Diterima" } : null));
    let last: object = {};
    const states = answers.map((a) => (last = a ?? last));
    const Probe = () => {
      const [n, setN] = useState({ at: 0, done: false });
      const step = list[n.at]!;
      io.answer = states[n.at];
      const out = CollectForm({ ctx, receivable: ID, open: step.open ?? 400_000, balance: step.balance });
      if (!n.done) {
        if (step.pick) (find(out, (e) => e.type === MethodChips) as ReactElement<{ onPick: (m: string) => void }>).props.onPick(step.pick);
        if (step.type) {
          const amount = find(out, (e) => e.type === Field && String((e.props as { label: string }).label).startsWith("Jumlah")) as ReactElement<{ children: (c: object) => ReactElement<{ onChange: (e: unknown) => void }> }>;
          const box = amount.props.children({});
          expect(box.type).toBe(FormInput);
          box.props.onChange({ target: { value: step.type } });
        }
        setN({ at: n.at, done: true });
      } else if (n.at < list.length - 1) setN({ at: n.at + 1, done: false });
      return out;
    };
    const out = html(h(Probe));
    return { method: /name="method" value="(\w+)"/.exec(out)![1], button: /<button[^>]*type="submit"[^>]*>/.exec(out)![0], text: text(out) };
  };
  it("an amount above the balance of the page warns and can still be sent: the balance may have been filled since", () => {
    const out = steps({ balance: 100_000, pick: "balance", type: "200.000" });
    expect([out.method, out.text]).toEqual(["balance", expect.stringContaining("Terima Rp200.000")]);
    expect(out.text).toContain("Saldo pasien Rp100.000. Kurangi jumlahnya, sisanya diterima dengan cara lain.");
    expect(out.button).not.toContain('aria-disabled="true"');
    expect(steps({ balance: 100_000, type: "400.001" }).button).toContain('aria-disabled="true"'); // above the debt stays closed
  });
  it("an emptied balance moves the choice away once; a later balance does not choose Saldo by itself", () => {
    expect(steps({ balance: 100_000, pick: "balance" }).method).toBe("balance");
    expect(steps({ balance: 100_000, pick: "balance" }, { balance: 0, open: 300_000, paid: true }).method).toBe("cash");
    const out = steps({ balance: 100_000, pick: "balance" }, { balance: 0, open: 300_000, paid: true }, { balance: 250_000, open: 300_000 });
    expect([out.method, out.text]).toEqual(["cash", expect.stringContaining("Terima Rp300.000")]);
  });
  it("after a part paid from the balance, the next amount offered is what the balance still holds", () => {
    const out = steps({ balance: 150_000, pick: "balance", type: "100.000" }, { balance: 50_000, open: 300_000, paid: true });
    expect([out.method, out.text]).toEqual(["balance", expect.stringContaining("Terima Rp50.000")]);
    expect(out.text).not.toContain("Kurangi jumlahnya");
  });
  it("Keuangan starts at transfer", () => expect(form({ office: true })).toContain('name="method" value="transfer"'));
});

describe("Asal tagihan of a piutang", () => {
  const row = { id: ID, branch_id: "b1", patient: { id: ID, name: "Sinta", mrn: "RM-1" }, visit_id: "v1", amount: 400_000, collected: 0, written_off: 0, open: 400_000, state: "open", age_days: 40, billed_on: null, created_at: "2026-11-18T03:00:00Z", collector: null, write_off_pending: false, lines: [] };
  const page = async () => body(ReceivablePage({ params: Promise.resolve({ receivableId: ID }) }) as ReactElement);
  it("names a bill settled long ago, once", async () => {
    io.receivable = row;
    io.visit = { issued: { id: "inv9", number: "INV-9", issued_at: "2026-11-18T03:00:00Z" }, later: [{ id: "inv9", number: "INV-9", issued_at: "2026-11-18T03:00:00Z" }] };
    expect((await page()).match(/aria-label="Lihat tagihan INV-9"/g) ?? []).toHaveLength(1);
  });
  it("the bill the debt came from stands first and once, the other bills of the visit after it", async () => {
    io.receivable = row;
    const bill = (id: string) => ({ id, number: id.toUpperCase(), issued_at: "2026-11-18T03:00:00Z" });
    io.source = { known: true, bills: [bill("inv-fee")] };
    io.visit = { issued: bill("inv-9"), later: [bill("inv-fee")] };
    const out = await page();
    expect([...out.matchAll(/aria-label="Lihat tagihan ([\w-]+)"/g)].map((m) => m[1])).toEqual(["INV-FEE", "INV-9"]);
    const at = ["Asal utang", "INV-FEE", "Tagihan lain di kunjungan ini", "INV-9"].map((x) => out.indexOf(x));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    io.visit = { issued: bill("inv-fee"), later: [] };
    expect(await page()).not.toContain("Tagihan lain di kunjungan ini"); // no empty section
  });
  it("when the origin is not recorded, the bills of the visit are not called its origin", async () => {
    io.source = { known: false, bills: [] };
    io.visit = { issued: { id: "inv9", number: "INV-9", issued_at: "2026-11-18T03:00:00Z" }, later: [] };
    const out = await page();
    expect(out.indexOf("Tagihan asalnya tidak tercatat")).toBeLessThan(out.indexOf("INV-9"));
    expect([out.includes(">Tagihan kunjungan<"), out.includes("Tagihan lain di kunjungan ini")]).toEqual([true, false]);
  });
  it("without a bill it says why, and never stands empty", async () => {
    io.visit = { issued: null, later: [] };
    expect(await page()).toContain("Tagihan asalnya tidak tercatat");
    io.receivable = { ...row, visit_id: null };
    io.asked = 0;
    expect(await page()).toContain("berasal dari data awal klinik");
    expect(io.asked).toBe(0);
  });
  it("schedule wording follows the target: debt says Pengingat saja, package keeps Sesi terbuka", async () => {
    io.receivable = row;
    io.source = { known: false, bills: [] };
    io.visit = { issued: null, later: [] };
    const debt = await page();
    expect(debt).toContain("Pengingat saja. Jumlah piutang tidak berubah.");
    expect(debt).not.toContain("Sesi terbuka");
    const pkg = html(h(ScheduleBlock, { ctx, target: { packageId: ID }, data: { paid: 0, open: 400_000, today: "2026-12-23", can_set: false, schedules: [] } }));
    expect(pkg).toContain("Hanya pengingat, bukan utang. Sesi terbuka setelah pasien membayar.");
  });
  it("hides Yang menagih when no collector exists and prints bill time in the branch timezone", async () => {
    io.receivable = { ...row, collector: null };
    io.source = { known: true, bills: [{ id: "inv-wit", number: "INV-WIT", issued_at: "2026-12-22T16:30:00Z" }] };
    io.visit = { issued: null, later: [] };
    io.zone = "Asia/Jayapura";
    const raw = await page();
    const out = text(raw);
    const header = text(raw.slice(0, raw.indexOf("</header>")));
    expect(out).not.toContain("Yang menagih");
    expect(out).not.toContain("Belum ada yang menagih");
    expect(header).not.toContain("Belum ada");
    expect(out).toContain("23 Des 2026, 01.30 WIT");
    io.receivable = { ...row, collector: "Rina Kasir (FO)" };
    const withCollector = text(await page());
    expect(withCollector).toContain("Yang menagih");
    expect(withCollector).toContain("Rina Kasir");
  });
});

describe("a receipt that leaves something to pay", () => {
  const page = async (is_simulated: boolean, payment: object = {}) => {
    io.receipt = { kind: "ok", role: "fo_cashier", ctx, card: null, survey: null, owes: 400_000, next: null,
      r: { id: ID, number: "KW-1", invoice_id: ID, total: 400_000, paper: "80mm", body: "Struk", issued_at: "2026-12-28T03:00:00Z", is_simulated, payments: [{ seq: 1, method: "qris", amount: 400_000, change: null, ...payment }] } };
    return text(await body(StrukPage({ params: Promise.resolve({ receiptId: ID }), searchParams: Promise.resolve({}) }) as ReactElement));
  };
  it("names no cash taken and no change on a simulation", async () => {
    const [practice, real] = [await page(true, { method: "cash", change: 100_000 }), await page(false, { method: "cash", change: 100_000 })];
    for (const word of ["Uang diterima", "Kembalian"]) { expect(real).toContain(word); expect(practice).not.toContain(word); }
  });
  it("says that no money was received when it was a simulation, and only then", async () => {
    const [practice, real] = [await page(true), await page(false)];
    for (const out of [practice, real]) expect(out).toContain("Sisa tagihan Rp400.000");
    expect(practice).toContain("Uangnya belum diterima");
    expect(real).not.toContain("Uangnya belum diterima");
  });
});

describe("the bill of a request", () => {
  const page = async (o: object = {}) => {
    io.bill = { kind: "ok", role: "fo_cashier", ctx, branches: [], platforms: [], short: [], why: {}, listed: {}, due: [], lost: [], minDp: 0, voidOwnerOnly: false, attribution: null, bcs: [], next: null, onSale: null, useToday: null, bundle: false, stopped: [], back: [], taken: {},
      refunds: [], moves: [], packaged: [], atDesk: [], care: false,
      inv: { id: ID, number: "INV-1", state: "issued", counter: true, visit_id: null, issued_at: "2026-12-28T03:00:00Z", patient: { id: ID, name: "Dewi", mrn: "RM-1" }, branch: { id: "b1", name: "Kemang" }, total: 150_000, outstanding: 0, received: 150_000, void_pending: false, void: null,
        can_pay: false, patient_balance: null, port: null, tenders: [], charges: [], receipts: [], lines: [{ id: "l1", item_id: "i1", name: "Serum", quantity: 1, unit_price: 150_000, discount: 0, line_total: 150_000, paid: 150_000, tax_category: "non_object", vat_amount: 0, promo_code: null, dispensing: null, discount_requested: null }], ...o } };
    return body(InvoicePage({ params: Promise.resolve({ invoiceId: ID }) }) as ReactElement);
  };
  it("carries the card of the request; a cancelled bill and one of a visit do not", async () => {
    expect(await page()).toContain(`Pasien belum dijawab: ${ID}`);
    const [sum, ask, who] = await page().then((x) => ["Ringkasan", "Pasien belum dijawab", ">Pasien<"].map((w) => x.indexOf(w)));
    expect([sum < ask, ask < who]).toEqual([true, true]);
    expect(INVOICE.indexOf("<AskedBill")).toBeLessThan(INVOICE.indexOf("<TenderSheet")); // before the money is taken (NH-26)
    expect(await page({ state: "void" })).not.toContain("Pasien belum dijawab");
    expect(await page({ counter: false, visit_id: ID })).not.toContain("Pasien belum dijawab");
  });
});

describe("a package on Paket & Saldo", () => {
  const session = (seq: number) => ({ id: `s${seq}`, seq, state: "available", service_item_id: "i1", service: "Facial", value: 500_000, patient: null });
  const pkg = { id: "k1", name: "Paket Facial", state: "active", invoice_id: "inv1", price: 1_000_000, paid: 500_000, outstanding: 500_000, min_dp: 500_000, reserved: 0, sold_branch: { id: "b1", name: "Kemang" }, last_day: "2027-12-01", sold_on: "2026-12-01", unlocked_value: 500_000, next_need: 0, sessions: [session(1), session(2)], beneficiaries: [], can_share: false, can_cancel: false };
  const data = (role: string, k: object = {}) => ({ kind: "ok", role, ctx, member: null, elsewhere: [], receipts: {}, takesPaylater: false, paylater: 0, vatPaid: 0, taxed: [], schedules: {}, deposits: [], opening: [], packages: [], offers: [], bcs: [], dpDue: [], subs: [], names: {},
    swap: [{ id: "i2", name: "Peeling", price: 600_000 }], b: { balance: 0, entries: [] },
    p: { patient: { id: ID, name: "Dewi", mrn: "RM-1" }, can_reserve: true, can_top_up: false, can_sell: false, packages: [{ ...pkg, ...k }], shared_packages: [], visits: [], interrupted: [] } });
  const page = async () => text(await body(PatientPage({ params: Promise.resolve({ patientId: ID }), searchParams: Promise.resolve({}) }) as ReactElement));
  const swaps = (out: string) => (out.match(/Tukar Sesi/g) ?? []).length;
  it("Tukar Sesi stands only where the money already covers the session (0348)", async () => {
    io.patient = data("fo_cashier");
    expect(swaps(await page())).toBe(2);
    io.patient = data("fo_cashier", { unlocked_value: 400_000, next_need: 100_000 });
    expect(swaps(await page())).toBe(0);
    io.patient = data("fo_cashier", { unlocked_value: 0, sessions: [{ ...session(1), state: "reserved" }, session(2)] });
    expect(swaps(await page())).toBe(1); // reserved: its money was checked when it was set aside
  });
  it("a DP whose import was cancelled is named in words", async () => {
    io.patient = { ...data("manager"), deposits: [{ id: "d1", amount: 300_000, state: "opening_reversed", received_at: "2026-12-01T03:00:00Z", receipt_id: null, method: "cash", inDrawer: false }] };
    const out = await page();
    expect(out).toContain("Impor dibatalkan");
    expect(out).not.toContain("opening_reversed");
  });
  it("without a package DP Booking fills the main column, else it stands in the side (NH-23)", async () => {
    const aside = async () => (await body(PatientPage({ params: Promise.resolve({ patientId: ID }), searchParams: Promise.resolve({}) }) as ReactElement)).split("<aside")[1];
    io.patient = data("fo_cashier");
    expect(await aside()).toContain("DP Booking");
    const none = data("fo_cashier");
    io.patient = { ...none, p: { ...none.p, packages: [] } };
    expect(await aside()).toContain("Saldo");
    expect(await aside()).not.toContain("DP Booking");
  });
  it("who only reads is not offered to pay", async () => {
    io.patient = data("fo_cashier");
    expect(await page()).toContain("Bayar Cicilan · sisa Rp500.000");
    io.patient = data("auditor");
    const out = await page();
    expect(out).toContain("Lihat Tagihan · sisa Rp500.000");
    expect(out).not.toContain("Bayar Cicilan");
  });
});

describe("branch timezone on Kasir invoice and receipt pages (over midnight WIT vs WIB)", () => {
  it("a Jayapura invoice and receipt show WIT and the next calendar day even when the viewer's activeZone is Jakarta", async () => {
    // 2026-12-28T16:30:00Z = 28 Des 2026 23.30 WIB, 29 Des 2026 01.30 WIT
    const at = "2026-12-28T16:30:00Z";
    io.bill = { kind: "ok", role: "owner", tz: "Asia/Jayapura", ctx, branches: [], platforms: [], short: [], why: {}, listed: {}, due: [], lost: [], minDp: 0, voidOwnerOnly: false, attribution: null, bcs: [], next: null, onSale: null, useToday: null, bundle: false, stopped: [], back: [], taken: {},
      refunds: [], moves: [], packaged: [], atDesk: [], care: false,
      inv: { id: ID, number: "INV-WIT", state: "issued", counter: false, visit_id: null, issued_at: at, patient: { id: ID, name: "Dewi", mrn: "RM-1" }, branch: { id: "b-wit", name: "Jayapura" }, total: 150_000, outstanding: 0, received: 150_000, void_pending: false, void: null,
        can_pay: false, patient_balance: null, port: null, tenders: [], charges: [], receipts: [{ id: ID, number: "KW-WIT", total: 150_000, issued_at: at, cancelled: false, is_simulated: false, payments: [{ method: "cash", amount: 150_000 }] }], lines: [{ id: "l1", item_id: "i1", name: "Serum", quantity: 1, unit_price: 150_000, discount: 0, line_total: 150_000, paid: 150_000, tax_category: "non_object", vat_amount: 0, promo_code: null, dispensing: null, discount_requested: null }] } };
    const invText = text(await body(InvoicePage({ params: Promise.resolve({ invoiceId: ID }) }) as ReactElement));
    expect(invText).toContain("29 Des 2026");
    expect(invText).toContain("WIT");
    expect(invText).not.toContain("28 Des 2026");
    expect(invText).not.toContain("WIB");
    io.receipt = { kind: "ok", role: "owner", tz: "Asia/Jayapura", ctx, card: null, survey: null, owes: 0, next: null,
      r: { id: ID, number: "KW-WIT", invoice_id: ID, total: 150_000, paper: "80mm", body: "Struk Jayapura", issued_at: at, is_simulated: false,
        cancel: { state: "approved", approval_id: ID, requested_at: at, decided_at: "2026-12-28T16:40:00Z", decided_by: "Owner", reason: "Salah", decision_reason: null, mine: false },
        cancel_blocked: "cancelled", taken_by: { name: "Kasir", mine: false },
        payments: [{ seq: 1, method: "transfer", first_method: "cash", corrected_at: "2026-12-28T16:35:00Z", amount: 150_000, change: null }] } };
    const strukText = text(await body(StrukPage({ params: Promise.resolve({ receiptId: ID }), searchParams: Promise.resolve({}) }) as ReactElement));
    expect(strukText).toContain("DIBATALKAN 29 Des 2026");
    expect(strukText).toContain("Metode dikoreksi 29 Des 2026");
    expect(strukText).toContain("WIT");
    expect(strukText).not.toContain("28 Des 2026");
    expect(strukText).not.toContain("WIB");
    const batalText = text(await body(CancelPaymentPage({ params: Promise.resolve({ receiptId: ID }) }) as ReactElement));
    expect(batalText).toContain("29 Des 2026");
    expect(batalText).toContain("WIT");
    expect(batalText).not.toContain("28 Des 2026");
    expect(batalText).not.toContain("WIB");
    const seen = await receiptZone({ query: async () => ({ rows: [{ tz: "Asia/Jayapura" }] }) } as never, ID);
    expect(seen).toBe("Asia/Jayapura");
    const fallback = await receiptZone({ query: async () => ({ rows: [] }) } as never, ID);
    expect(fallback).toBe("Asia/Jakarta");
  });
});
