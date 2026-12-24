// Konsol Vendor › Tagihan Server (UX-43, P28): what the two pages say, without a database. The gate and the pool are replaced; the pages
// and the shell are the real ones. The rules themselves are tested on PostgreSQL in tests/vendor/billing.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ roles: [] as string[], answer: {} as unknown }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => ({ kind: "ok", caller: { token: "t", ip: "203.0.113.7" }, user: { staffId: "s", name: "Staf Vendor", roles: h.roles } }),
  vendorPool: async () => ({ query: async () => ({ rows: [{ r: h.answer }] }) }),
}));
vi.mock("../../src/app/vendor/_lib/sign-out", () => ({ VendorSignOut: () => null }));

import ListPage from "../../src/app/vendor/tagihan/page";
import DetailPage from "../../src/app/vendor/tagihan/[id]/page";

const T = "0193a000-0000-7000-8000-000000000001";
const OPEN = { settlement_confirmed: false, fee_bearer: null, tax_treatment_set: false, vendor_tax_status_set: false };
const tenant = { id: T, name: "PT Klinik Sintetis", state: "live", issued: 1, outstanding: 1_110_000, reviews: 1, pending_requests: 1 };
const main = (html: string) => /<main[^>]*>([\s\S]*)<\/main>/.exec(html)![1];
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const list = async (gates: object, tenants: object[] = [tenant]) => {
  h.answer = { ok: true, role: "platform_owner", gates, tenants };
  return main(renderToStaticMarkup(await ListPage()));
};
const invoice = {
  id: "0193a000-0000-7000-8000-0000000000a1", number: "VND-202612-0001", kind: "first", period: "2026-12", service_from: "2026-12-11", service_to: "2026-12-31",
  issue_date: "2026-12-11", due_date: "2026-12-21", fee_amount: 1_000_000, fee_source: "default", proration: { days: 21, days_in_month: 31 }, amount: 677_419, vat: 74_516,
  total: 751_935, state: "issued", outstanding: 751_935, reminders: [{ kind: "due", sent_at: "2026-12-21T02:00:00Z" }],
  attempts: [{ id: "0193a000-0000-7000-8000-0000000000b1", reff_id: "KM-0001", channel: "VABNI", amount: 751_935, state: "unknown", rc: "05", closed_by: null,
    expires_at: "2026-12-12T02:00:00Z", advice_count: 1, observations: [{ at: "2026-12-11T03:00:00Z", interpreted: "settled_unconfirmed", rc: "00", status: "PAID" }],
    notes: [{ at: "2026-12-11T04:00:00Z", evidence_ref: "CS-1", reason: "Sedang diperiksa" }] }],
};
const request = (over: object) => ({ id: "0193a000-0000-7000-8000-0000000000c1", kind: "server_fee_change", payload: { amount_rupiah: 1_250_000, effective_month: "2027-01" },
  reason: "Penyesuaian biaya sesuai kontrak", state: "pending", requested_by: "Rina", requested_at: "2026-12-12T02:00:00Z", decided_by: null, decided_at: null, consumed: false, mine: false, ...over });
const full = { invoices: [invoice], fee_versions: [{ amount: 1_250_000, effective_month: "2027-01", reason: "x", created_at: "2026-12-12T02:00:00Z" }],
  credits: [{ kind: "credit", amount: 100_000, remaining: 40_000, reason: "x", created_at: "2026-12-12T02:00:00Z" }],
  reviews: [{ kind: "advice_unconfirmed", subject_id: null, period: "2026-12", created_at: "2026-12-12T02:00:00Z" }],
  requests: [request({}), request({ id: "0193a000-0000-7000-8000-0000000000c2", state: "approved", decided_by: "Budi" })] };
const detail = async (over: object = {}, state = "live") => {
  h.answer = { ok: true, role: "x", tenant: { id: T, name: "PT Klinik Sintetis", state }, fee_versions: [], invoices: [], credits: [], reviews: [], requests: [], ...over };
  return main(renderToStaticMarkup(await DetailPage({ params: Promise.resolve({ id: T }), searchParams: Promise.resolve({}) })));
};

beforeEach(() => { h.roles = ["platform_owner"]; });

describe("the list: figures, clinics, then the decisions, each said once", () => {
  it("open decisions: one notice, who decides and how to proceed once, no form", async () => {
    const html = await list(OPEN);
    expect(html.indexOf("PT Klinik Sintetis")).toBeLessThan(html.indexOf('id="keputusan"'));
    expect(html.match(/data-done="false"/g)).toHaveLength(4);
    expect(text(html).match(/Diputuskan oleh/g)).toHaveLength(1);
    expect(text(html)).toContain("Penagihan tertahan: 4 keputusan belum diambil.");
    expect(html).toContain('href="#keputusan"');
    expect(html).not.toMatch(/<form|<button/);
  });
  it("a decided row shows its answer and nothing held; with all four decided the notice is gone", async () => {
    const html = await list({ settlement_confirmed: true, fee_bearer: "tenant", tax_treatment_set: true, vendor_tax_status_set: true });
    expect(html.match(/data-done="true"/g)).toHaveLength(4);
    expect(/data-decision="fee-bearer"[\s\S]*?<\/li>/.exec(html)![0]).toContain("Klinik</span>");
    expect(text(html)).not.toMatch(/tertahan|belum bisa|Diputuskan oleh|Belum diputuskan/);
  });
  it("the answer Vendor still says that clinics cannot pay: the database takes payments only when the clinic bears the fee", async () => {
    const html = await list({ settlement_confirmed: true, fee_bearer: "vendor", tax_treatment_set: true, vendor_tax_status_set: true });
    const row = text(/data-decision="fee-bearer"[\s\S]*?<\/li>/.exec(html)![0]);
    expect(row).toContain("Klinik belum bisa membayar lewat QRIS/VA");
    expect(row).toMatch(/Vendor\s*$|Vendor </);
  });
});

describe("the clinic page", () => {
  it("the header holds the clinic status and Terbitkan Tagihan, only for the roles that may issue; no invented next date", async () => {
    for (const [role, may] of [["platform_owner", true], ["vendor_finance", true], ["vendor_auditor", false]] as const) {
      h.roles = [role];
      const html = await detail();
      const header = html.slice(0, html.indexOf('aria-label="Data tenant"'));
      expect(header, role).toContain("Aktif");
      expect(header.includes("Terbitkan Tagihan"), role).toBe(may);
      expect(text(html), role).not.toMatch(/Tagihan berikutnya|2027/);
    }
    expect(await detail({}, "suspended")).toContain("Ditangguhkan");
  });
  it("invoices, requests, fee and credits read in plain words", async () => {
    const t = text(await detail(full));
    for (const x of ["Terbit 11 Des 2026", "Jatuh tempo 21 Des 2026", "PPN Rp74.516", "Total Rp751.935", "21 dari 31 hari", "Pengajuan Perubahan Biaya dan Kredit", "Biaya Bulanan",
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
        return t.slice(t.indexOf("Pengajuan Perubahan Biaya dan Kredit")).split(/(?=Perubahan biaya server|Pembebasan \/ kredit tagihan)/).slice(1);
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
  it("a request is decided by another platform owner and cancelled by its requester only", async () => {
    expect(await detail({ requests: [request({})] })).toContain("Setujui");
    expect(await detail({ requests: [request({ mine: true })] })).not.toContain("Setujui");
    h.roles = ["vendor_finance"];
    expect(await detail({ requests: [request({ mine: true })] })).toContain("Batalkan Pengajuan");
    h.roles = ["vendor_auditor"];
    expect(await detail(full)).not.toMatch(/<form|<button/);
  });
});
