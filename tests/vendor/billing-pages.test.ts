// Konsol Vendor › Tagihan Server (UX-43, P28): what the two pages say, without a database. The gate and the pool are replaced; the pages
// and the shell are the real ones. The rules themselves are tested on PostgreSQL in tests/vendor/billing.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ roles: [] as string[], answer: {} as unknown }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => ({ kind: "ok", caller: { token: "t", ip: "203.0.113.7" }, user: { staffId: "s", name: "Staf Vendor", roles: h.roles } }),
  vendorPool: async () => ({ query: async () => ({ rows: [{ r: { bills: {}, ...(h.answer as object) } }] }) }),
}));
vi.mock("../../src/app/vendor/_lib/sign-out", () => ({ VendorSignOut: () => null }));

import ListPage from "../../src/app/vendor/tagihan/page";
import DetailPage from "../../src/app/vendor/tagihan/[id]/page";
import SettingsPage from "../../src/app/vendor/tagihan/pengaturan/page";

const T = "0193a000-0000-7000-8000-000000000001";
const OPEN = { settlement_confirmed: false, fee_bearer: null, tax_treatment_set: false, vendor_tax_status_set: false, bank_account_set: false, income_tax_set: false, pending_decisions: 0 };
const ALL = { settlement_confirmed: true, fee_bearer: "vendor", tax_treatment_set: true, vendor_tax_status_set: true, bank_account_set: true, income_tax_set: true, pending_decisions: 0 };
const tenant = { id: T, name: "PT Klinik Sintetis", state: "live", issued: 1, outstanding: 1_110_000, reviews: 1, pending_requests: 1, first_bill: null as object | null, transfers_waiting: 0, slips_waiting: 0 };
const main = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)![1];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const list = async (gates: object, tenants: object[] = [tenant], over: object = {}) => {
  h.answer = { ok: true, role: "platform_owner", gates, tenants, billed_this_year: 0, is_pkp: false, ...over };
  return main(renderToStaticMarkup(await ListPage()));
};
const invoice = {
  id: "0193a000-0000-7000-8000-0000000000a1", number: "VND-202612-0001", kind: "first", period: "2026-12", service_from: "2026-12-11", service_to: "2026-12-31",
  issue_date: "2026-12-11", due_date: "2026-12-21", fee_amount: 1_000_000, fee_source: "default", proration: { days: 21, days_in_month: 31 }, amount: 677_419, vat: 74_516,
  total: 751_935, state: "issued", outstanding: 751_935, payable: 751_935, vat_status: "pkp", tax_invoice: null, withholding: null as object | null, transfers: [] as object[], reminders: [{ kind: "due", sent_at: "2026-12-21T02:00:00Z" }],
  attempts: [{ id: "0193a000-0000-7000-8000-0000000000b1", reff_id: "KM-0001", channel: "VABNI", amount: 751_935, state: "unknown", rc: "05", closed_by: null,
    expires_at: "2026-12-12T02:00:00Z", advice_count: 1, channel_cost: null, observations: [{ at: "2026-12-11T03:00:00Z", interpreted: "settled_unconfirmed", rc: "00", status: "PAID", amount: "500000.00" }],
    notes: [{ at: "2026-12-11T04:00:00Z", evidence_ref: "CS-1", reason: "Sedang diperiksa" }] }],
};
const request = (over: object) => ({ id: "0193a000-0000-7000-8000-0000000000c1", kind: "server_fee_change", payload: { amount_rupiah: 1_250_000, effective_month: "2027-01" },
  reason: "Penyesuaian biaya sesuai kontrak", state: "pending", requested_by: "Rina", requested_at: "2026-12-12T02:00:00Z", decided_by: null, decided_at: null, consumed: false, mine: false, ...over });
const full = { invoices: [invoice], fee_versions: [{ amount: 1_250_000, effective_month: "2027-01", reason: "x", created_at: "2026-12-12T02:00:00Z" }],
  credits: [{ kind: "credit", amount: 100_000, remaining: 40_000, reason: "x", created_at: "2026-12-12T02:00:00Z" }],
  reviews: [{ id: "0193a000-0000-7000-8000-0000000000e1", kind: "advice_unconfirmed", subject_id: null, period: "2026-12", created_at: "2026-12-12T02:00:00Z", step: 0, stands: null, events: [] }],
  requests: [request({}), request({ id: "0193a000-0000-7000-8000-0000000000c2", state: "approved", decided_by: "Budi" })] };
const detail = async (over: object = {}, state = "live") => {
  h.answer = { ok: true, role: "x", tenant: { id: T, name: "PT Klinik Sintetis", state }, plan: [], fee_versions: [], invoices: [], credits: [], reviews: [], requests: [], ...over };
  return main(renderToStaticMarkup(await DetailPage({ params: Promise.resolve({ id: T }), searchParams: Promise.resolve({}) })));
};

beforeEach(() => { h.roles = ["platform_owner"]; });

// The row of tabs carries a closed "more" menu for a narrow window: a way around, not an action of the page.
const actions = (x: string) => x.replace(/<span data-slot="tab-fold"[\s\S]*?<\/button><\/span>/g, "");
describe("the list: figures, clinics, then the billing values, each said once", () => {
  it("values still empty: one notice with the way to fill them, what each one holds, no form", async () => {
    const html = await list(OPEN);
    expect(html.indexOf("PT Klinik Sintetis")).toBeLessThan(html.indexOf('id="keputusan"'));
    expect(html.match(/data-done="false"/g)).toHaveLength(6);
    expect(text(html)).toContain("6 nilai penagihan belum lengkap.");
    expect(html).toContain('href="/vendor/tagihan/pengaturan"');
    expect(html).not.toMatch(/<form|<button|pengelola server/);
  });
  it("all values in force: nothing is said to be held", async () => {
    const html = await list(ALL);
    expect(html.match(/data-done="true"/g)).toHaveLength(6);
    expect(text(html)).not.toMatch(/tertahan|belum bisa|Belum diisi|belum lengkap/);
  });
  it("a live clinic without a bill waits for its first one, with the fee and whether it is the standard one; money to check is named", async () => {
    const first = { since: "2026-12-11", bills: 1, fee: 1_000_000, fee_default: true, held: false };
    const t = text(await list(ALL, [{ ...tenant, first_bill: first }, { ...tenant, id: T.replace(/1$/, "2"), transfers_waiting: 2, slips_waiting: 1 }]));
    expect(t).toContain("Beroperasi sejak 11 Des 2026. Biaya Rp1.000.000 sebulan, biaya standar. 1 tagihan siap terbit.");
    expect(t).toContain("Periksa dan Terbitkan");
    expect(t).toContain("2 transfer menunggu konfirmasi, 1 bukti potong perlu diperiksa");
    expect(text(await list(OPEN, [{ ...tenant, first_bill: { ...first, held: true } }]))).toContain("Tertahan: pajak belum lengkap");
  });
  it("requests that wait and reviews are each said with their own number, beside at most four figures (A15-26)", async () => {
    const html = await list(ALL, [{ ...tenant, reviews: 1, pending_requests: 2 }]);
    expect(text(html)).toContain("2 pengajuan perubahan biaya atau pembebasan menunggu persetujuan.");
    expect(text(html)).toContain("1 hal perlu ditinjau di PT Klinik Sintetis");
    expect(html).not.toContain("perlu-tinjauan");
  });
  it("near Rp4,8 miliar a vendor that is not PKP is warned, a PKP is not", async () => {
    expect(text(await list(ALL, [tenant], { billed_this_year: 3_900_000_000 }))).toContain("mendekati batas wajib PKP");
    expect(text(await list(ALL, [tenant], { billed_this_year: 3_800_000_000 }))).not.toContain("batas wajib PKP");
    expect(text(await list(ALL, [tenant], { billed_this_year: 3_900_000_000, is_pkp: true }))).not.toContain("batas wajib PKP");
  });
});

describe("Pajak & Rekening", () => {
  const none = { tax_status: null, tax_treatment: null, income_tax_bp: null, bank_account: null, fee_bearer: null, settlement_rules: [] };
  const ask = (over: object = {}) => ({ id: "0193a000-0000-7000-8000-0000000000d1", kind: "bank_account", payload: { bank: "Bank Uji", number: "1234567890", holder: "PT KlinikMu Uji" }, evidence_ref: "Buku tabungan",
    responsible_name: null, responsible_on: null, effective_from: "2026-12-23", reason: "Rekening utama", state: "pending", requested_by: "Rina", requested_at: "2026-12-23T02:00:00Z", decided_by: null,
    decided_at: null, decision_reason: null, mine: false, ...over });
  const page = async (sp: object = {}, over: object = {}) => {
    h.answer = { ok: true, role: "x", billed_this_year: 0, decisions: [], current: none, ...over };
    return main(renderToStaticMarkup(await SettingsPage({ searchParams: Promise.resolve(sp as never) })));
  };
  it("finance and platform owner may ask, the auditor only reads", async () => {
    for (const [role, n] of [["vendor_finance", 6], ["platform_owner", 6], ["vendor_auditor", 0]] as const) {
      h.roles = [role];
      expect((await page()).match(/\?ubah=/g)?.length ?? 0, role).toBe(n);
      expect(/<form/.test(await page({ ubah: "tax_status" })), role).toBe(n > 0);
    }
    h.roles = ["support"];
    expect(text(await page())).toContain("Anda tidak memiliki akses ke Pajak & Rekening".replace("&", "&amp;"));
  });
  it("the forms open with the researched proposal, and a tax value names who answers for it", async () => {
    const t = await page({ ubah: "income_tax" });
    expect(t).toContain('value="PMK 141/PMK.03/2015 Pasal 1"');
    expect(t).toContain('name="responsible"');
    expect(await page({ ubah: "tax_treatment" })).toContain('value="PMK 131/2024 Pasal 3; PER-11/PJ/2025 Pasal 129"');
    expect(await page({ ubah: "bank_account" })).not.toContain('name="responsible"');
  });
  it("a waiting request is decided by another platform owner only", async () => {
    expect(await page({}, { decisions: [ask()] })).toContain("Setujui");
    const mine = await page({}, { decisions: [ask({ mine: true })] });
    expect(mine).not.toContain("Setujui");
    expect(mine).toContain("Batalkan Pengajuan");
    h.roles = ["vendor_finance"];
    expect(await page({}, { decisions: [ask()] })).not.toMatch(/<button/);
    expect(text(await page({}, { decisions: [ask()] }))).toContain("Bank Uji 1234 5678 90 atas nama PT KlinikMu Uji");
  });
});

const review = (over: object = {}) => ({ id: "0193a000-0000-7000-8000-0000000000e1", kind: "attempt_unknown", subject_id: invoice.attempts[0].id, period: null, created_at: "2026-12-12T02:00:00Z", step: 0, stands: null as string | null, events: [] as object[], ...over });
const closed = { step: 1, events: [{ action: "close", reason: "AutoLaris: transaksi tidak ada", at: "2026-12-13T02:00:00Z", by: "Rina" }] };
describe("the clinic page", () => {
  it("only Keuangan closes a review; one that still stands says why and has no form (0660)", async () => {
    for (const [role, may] of [["vendor_finance", true], ["platform_owner", false], ["vendor_auditor", false]] as const) {
      h.roles = [role];
      expect((await detail({ invoices: [invoice], reviews: [review()] })).includes('aria-label="Tutup Tinjauan: VND-202612-0001"'), role).toBe(may);
      expect((await detail({ invoices: [invoice], reviews: [review(closed)] })).includes('aria-label="Buka Lagi: VND-202612-0001"'), role).toBe(may);
    }
    h.roles = ["vendor_finance"];
    for (const [stands, says] of [["review_checking", "Bisa ditutup 24 jam setelah batas bayarnya lewat"], ["review_held", "Bisa ditutup setelah status PKP"],
      ["review_holds_bill", "minta klinik membayar lewat transfer bank dan catat transfernya, atau ajukan pembebasan"]]) {
      const html = await detail({ invoices: [invoice], reviews: [review({ stands })] });
      expect(html).not.toContain("Tutup Tinjauan");
      expect(text(html)).toContain(says);
    }
  });
  it("the forms are folded but one: the review that can be closed, else the payment that AutoLaris must explain (V-03)", async () => {
    h.roles = ["vendor_finance"];
    const opened = (html: string) => [...html.matchAll(/<details open=""[^>]*>[\s\S]*?<\/details>/g)].flatMap((m) => /<form[^>]*aria-label="([^"]+)"/.exec(m[0])?.[1] ?? []);
    const about = { kind: "tax_status_unknown", subject_id: null, period: "2026-12" };
    expect(opened(await detail({ invoices: [invoice], reviews: [review({ stands: "review_holds_bill" }), review({ id: T, ...about })] }))).toEqual(["Tutup Tinjauan: Desember 2026"]);
    expect(opened(await detail({ invoices: [invoice], reviews: [review({ kind: "attempt_overdue", stands: "review_holds_bill" })] }))).toEqual(["Catat referensi dukungan"]);
    expect(opened(await detail({ invoices: [{ ...invoice, attempts: [] }] }))).toEqual([]);
  });
  it("nothing that waits is folded: a review that holds its bill, an approval, a transfer, and what is unpaid stand outside every fold; the facts come before the forms", async () => {
    const waiting = { ...invoice, transfers: [{ id: T, received_on: "2026-12-20", amount: 1, sender: "PT", reference: "TRF-1", state: "recorded", mine: false, decision_reason: null, recorded_by: "Rina", decided_by: null }] };
    for (const role of ["platform_owner", "vendor_finance", "vendor_auditor"]) {
      h.roles = [role];
      const html = await detail({ invoices: [waiting], reviews: [review({ kind: "attempt_overdue", stands: "review_holds_bill" })], requests: [request({})] });
      const seen = text(html.replace(/<details(?! open)[^>]*>[\s\S]*?<\/details>/g, ""));
      for (const x of ["Pembayaran belum pasti setelah kedaluwarsa", "minta klinik membayar lewat transfer bank", "Menunggu persetujuan", "Menunggu konfirmasi", "Sisa tagihan Rp751.935", "Jatuh tempo 21 Des 2026"]) expect(seen, role).toContain(x);
      if (role !== "vendor_auditor") expect(html.indexOf('id="ringkasan"'), role).toBeLessThan(html.search(/<form|Tulis alasan keputusan/));
    }
  });
  it("an answer of AutoLaris names its amount as it was written (0661)", async () => {
    expect(text(await detail({ invoices: [invoice] }))).toContain("status PAID · nominal 500000.00");
  });
  it("a payment still open a day after its expiry has its own words (0661)", async () => {
    h.roles = ["vendor_finance"];
    const t = text(await detail({ invoices: [invoice], reviews: [review({ kind: "attempt_overdue", stands: "review_holds_bill" })] }));
    expect(t).toContain("Pembayaran belum pasti setelah kedaluwarsa");
    expect(t).toContain("minta klinik membayar lewat transfer bank");
    expect(t).not.toContain("attempt_overdue");
  });
  it("a closed review leaves Perlu ditinjau, keeps who, when and why, and its settled bill folds away (0660)", async () => {
    const paid = { ...invoice, state: "paid", outstanding: 0, payable: 0, vat_status: "non_pkp" };
    const html = await detail({ invoices: [paid], reviews: [review(closed)] });
    expect(html).not.toContain("Perlu ditinjau");
    expect(text(html)).toContain("1 tinjauan ditutup");
    expect(text(html)).toMatch(/Ditutup oleh Rina, 13 Des 2026.*: AutoLaris: transaksi tidak ada/);
    expect(html).toContain("1 tagihan selesai");
    const back = text(await detail({ invoices: [paid], reviews: [review({ step: 2, events: [...closed.events, { action: "reopen", reason: null, at: "2026-12-14T02:00:00Z", by: null }] })] }));
    expect(back).toContain("Perlu ditinjau");
    expect(back).toMatch(/Dibuka lagi otomatis, 14 Des 2026.*: masalahnya muncul lagi/);
  });
  it("a review names its bill and payment and leads to the card, which stays outside the fold (A15-27)", async () => {
    const paid = { ...invoice, state: "paid", outstanding: 0, payable: 0, vat_status: "non_pkp" };
    const reviews = [review()];
    const html = await detail({ invoices: [paid], reviews });
    expect(html).toContain(`href="#tagihan-${paid.id}"`);
    expect(html).toContain(`id="tagihan-${paid.id}"`);
    expect(text(html)).toContain("VND-202612-0001 · KM-0001");
    expect(html).not.toContain("tagihan selesai");
    expect(await detail({ invoices: [paid] })).toContain("1 tagihan selesai");
  });
  it("the header holds the clinic status and Terbitkan Tagihan, only for the roles that may issue; no invented next date", async () => {
    for (const [role, may] of [["platform_owner", true], ["vendor_finance", true], ["vendor_auditor", false]] as const) {
      h.roles = [role];
      const html = await detail();
      const header = html.slice(0, html.indexOf('aria-label="Data klinik"'));
      expect(header, role).toContain("Aktif");
      expect(header.includes("Terbitkan Tagihan"), role).toBe(may);
      expect(text(html), role).not.toMatch(/Tagihan berikutnya|2027/);
    }
    expect(await detail({}, "suspended")).toContain("Ditangguhkan");
  });
  it("invoices, requests, fee and credits read in plain words", async () => {
    const t = text(await detail(full));
    for (const x of ["Terbit 11 Des 2026", "Jatuh tempo 21 Des 2026", "PPN Rp74.516", "Total Rp751.935", "21 dari 31 hari", "Pengajuan perubahan biaya dan kredit", "Biaya bulanan",
      "Mulai Januari 2027 Rp1.250.000", "Kredit Rp100.000, sisa Rp40.000", "Alasan: Penyesuaian biaya sesuai kontrak", "Tampak lunas, aturan belum dikonfirmasi"]) expect(t).toContain(x);
    expect(t).not.toMatch(/—|\brc \d/);
  });
  it("an approved request says that it is applied by itself, or why it was not (the rules of vendor_billing_apply_due, 0208)", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00Z"), toFake: ["Date"] });
    try {
      const approved = (over: object = {}) => request({ state: "approved", decided_by: "Budi", decided_at: "2026-12-23T02:58:00Z", ...over });
      const said = async (q: object, over: object = {}) => text(await detail({ requests: [q], ...over }));
      const waiver = (amount: number, over: object = {}) => approved({ kind: "invoice_waiver", payload: { invoice_id: invoice.id, amount_rupiah: amount }, ...over });
      const month = [{ amount: 1_500_000, effective_month: "2027-01", reason: "x", created_at: "2026-12-12T02:00:00Z" }];
      const cases: [string, () => Promise<string>][] = [
        ["Akan diterapkan otomatis dalam beberapa menit.", () => said(approved())],
        ["Sudah diterapkan.", () => said(approved({ consumed: true }), { fee_versions: month })],
        // the second approved change for the same month: never applied, and it said nothing
        ["Tidak diterapkan: biaya mulai Januari 2027 sudah diatur oleh perubahan lain.", () => said(approved(), { fee_versions: month })],
        ["Tidak diterapkan: tagihan Januari 2027 atau sesudahnya sudah terbit.", () => said(approved(), { invoices: [{ ...invoice, period: "2027-01" }] })],
        ["Tidak diterapkan: bulan mulai berlakunya sudah tiba.", () => said(approved({ payload: { amount_rupiah: 1_250_000, effective_month: "2026-12" } }))],
        ["Tidak diterapkan: sudah lewat 30 hari sejak disetujui.", () => said(approved({ decided_at: "2026-11-20T02:00:00Z" }))],
        ["Akan diterapkan otomatis dalam beberapa menit.", () => said(waiver(751_935), { invoices: [invoice] })],
        ["Tidak diterapkan: nominalnya lebih besar dari sisa tagihan Rp751.935.", () => said(waiver(751_936), { invoices: [invoice] })],
        ["Tidak diterapkan: tagihannya sudah tidak terbuka.", () => said(waiver(1), { invoices: [{ ...invoice, state: "paid", outstanding: 0 }] })],
        // no rule explains it: the approver may have lost the role, or the job does not run
        ["Belum diterapkan setelah lebih dari satu jam.", () => said(approved({ decided_at: "2026-12-23T01:00:00Z" }))],
      ];
      for (const [says, page] of cases) expect(await page()).toContain(says);
      // asked before the approval too, so nobody approves a change that cannot take effect
      expect(await said(request({}), { fee_versions: month })).toContain("Tidak akan diterapkan bila disetujui: biaya mulai Januari 2027 sudah diatur oleh perubahan lain.");
      expect(await said(request({}))).not.toContain("diterapkan bila disetujui");
    } finally { vi.useRealTimers(); }
  });
  it("two approvals the worker has not reached yet: the first is applied, the later one already says why it will not be", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T03:00:00Z"), toFake: ["Date"] });
    try {
      const at = (id: string, minute: string, over: object = {}) => request({ id, state: "approved", decided_by: "Budi", decided_at: `2026-12-23T02:${minute}:00Z`, ...over });
      const waiver = (amount: number) => ({ kind: "invoice_waiver", payload: { invoice_id: invoice.id, amount_rupiah: amount } });
      const cards = async (requests: object[]) => {
        const t = text(await detail({ requests, invoices: [invoice] }));
        return t.slice(t.indexOf("Pengajuan perubahan biaya dan kredit")).split(/(?=Perubahan biaya server|Pembebasan \/ kredit tagihan)/).slice(1);
      };
      const taken = "perubahan lain mulai Januari 2027 sudah disetujui lebih dulu.";
      const soon = "Akan diterapkan otomatis dalam beberapa menit.";
      // newest first, as the reader lists them
      const [later, first] = await cards([at("r2", "58"), at("r1", "57")]);
      expect([later.includes(`Tidak diterapkan: ${taken}`), first.includes(soon)]).toEqual([true, true]);
      expect((await cards([request({}), at("r1", "57")]))[0]).toContain(`Tidak akan diterapkan bila disetujui: ${taken}`);
      // another month is its own change; an approval the worker left alone for an hour takes no month
      expect((await cards([at("r2", "58"), at("r1", "57", { payload: { amount_rupiah: 1, effective_month: "2027-02" } })]))[0]).toContain(soon);
      expect((await cards([at("r2", "58"), at("r1", "57", { decided_at: "2026-12-23T01:00:00Z" })]))[0]).toContain(soon);
      // waivers of one invoice share what is open; one that is itself too large takes nothing
      expect((await cards([at("w2", "58", waiver(700_000)), at("w1", "57", waiver(100_000))]))[0]).toContain("Tidak diterapkan: nominalnya lebih besar dari sisa tagihan Rp651.935 setelah kredit lain yang sudah disetujui.");
      expect((await cards([at("w2", "58", waiver(651_935)), at("w1", "57", waiver(100_000))]))[0]).toContain(soon);
      expect((await cards([at("w2", "58", waiver(700_000)), at("w1", "57", waiver(900_000))]))[0]).toContain(soon);
    } finally { vi.useRealTimers(); }
  });
  it("no page text says that automatic application is off", async () => {
    h.roles = ["vendor_finance"];
    const t = text(await detail(full));
    expect(t).not.toMatch(/belum aktif|belum berubah/);
    expect(t.match(/Setelah disetujui, diterapkan otomatis dalam beberapa menit\./g)).toHaveLength(2);
  });
  it("0331: what would be issued is shown before the button: fee, days, VAT, and why it is held", async () => {
    const plan = { period: "2026-12", kind: "first", service_from: "2026-12-11", service_to: "2026-12-31", issue_date: "2026-12-11", due_date: "2026-12-21", fee_amount: 1_000_000, fee_default: true,
      days: 21, days_in_month: 31, amount: 677_419, vat: 74_516 };
    const t = text(await detail({ plan: [plan] }));
    expect(t).toContain("Siap diterbitkan: tagihan pertama");
    expect(t).toContain("Rp1.000.000 sebulan (biaya standar), 21 dari 31 hari = Rp677.419, PPN Rp74.516");
    const held = await detail({ plan: [{ ...plan, vat: null }] });
    expect(text(held)).toContain("Belum bisa terbit: status PKP atau cara menghitung PPN belum disetujui.");
    expect(held).toContain('href="/vendor/tagihan/pengaturan"');
  });
  it("0331: a transfer is confirmed by a platform owner who did not record it; a slip is checked by finance", async () => {
    const transfer = { id: "0193a000-0000-7000-8000-0000000000e1", received_on: "2026-12-20", amount: 751_935, sender: "PT Klinik Sintetis", reference: "TRF-1", state: "recorded", mine: false,
      decision_reason: null, recorded_by: "Rina", decided_by: null };
    const slip = { id: "0193a000-0000-7000-8000-0000000000e2", number: "BP-1", date: "2026-12-21", amount: 13_548, state: "submitted", file_name: "bukti.pdf", reason: null };
    const over = { invoices: [{ ...invoice, transfers: [transfer], withholding: { rate_bp: 200, amount: 13_548, held: 13_548, expected_by: "2027-01-20", ends_on: "2027-01-31", lapsed: false, slip } }] };
    const po = await detail(over);
    expect(po).toContain(">Konfirmasi</button>");
    expect(po).not.toContain("Terima Bukti Potong");
    expect(await detail({ invoices: [{ ...invoice, transfers: [{ ...transfer, mine: true }] }] })).not.toContain(">Konfirmasi</button>");
    h.roles = ["vendor_finance"];
    const fin = await detail(over);
    expect(fin).not.toContain(">Konfirmasi</button>");
    for (const x of ["Terima Bukti Potong", 'name="reference"', `href="/vendor/tagihan/bukti-potong/${slip.id}"`]) expect(fin).toContain(x);
    h.roles = ["vendor_auditor"];
    expect(actions(await detail(over))).not.toMatch(/<form|<button/);
  });
  it("a request is decided by another platform owner and cancelled by its requester only", async () => {
    expect(await detail({ requests: [request({})] })).toContain("Setujui");
    expect(await detail({ requests: [request({ mine: true })] })).not.toContain("Setujui");
    h.roles = ["vendor_finance"];
    expect(await detail({ requests: [request({ mine: true })] })).toContain("Batalkan Pengajuan");
    h.roles = ["vendor_auditor"];
    expect(actions(await detail(full))).not.toMatch(/<form|<button/);
  });
});
