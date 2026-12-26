// What a page shows of the small decisions of 24 December (DECIDED-q-day): a count taken back stays in the list and out of the number (N5); the header's
// branch is where a page starts, only a branch picked on the page travels in its links (14); the number of an own follow-up on request (N1).
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/audit/internal", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
const { AuditInternalView } = await import("../../src/app/(app)/audit/internal/view");
const { FollowupItem } = await import("../../src/app/(app)/lead/forms");

const B1 = "11111111-1111-4111-8111-111111111111"; const B2 = "22222222-2222-4222-8222-222222222222";
const count = (id: string, cancelled: boolean) => ({ countId: id, cancelled, branchId: B1, branchName: "Kemang", countedAt: "2026-12-10T03:00:00Z", itemName: `Barang ${id}`, unit: "pcs", batchNo: "B-1", systemQty: 5, countedQty: 3, difference: -2 });
const audit = (branchId: string | null, header: string, rows = [count("c1", false), count("c2", true)]) => html(h(AuditInternalView, { header, today: "2026-12-24", data: {
  from: "2026-12-02", to: "2026-12-24", branchId, isCurrentMonth: false, branches: [{ id: B1, name: "Kemang" }, { id: B2, name: "Senopati" }], monthCounts: null,
  manualDiscounts: [], voids: [], refunds: [], writeOffs: [], stockVariances: rows, cashVariances: [],
  totals: { manualDiscountTotal: 0, voidTotal: 0, paidRefundTotal: 0, payoutTotal: 0, writeOffTotal: 0, cash: { over: 0, short: 0, count: 0 } },
} }));

describe("Audit Internal", () => {
  it("a count that was cancelled is listed with a mark and not counted (N5)", () => {
    const text = audit(null, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Barang c2");
    expect(text).toContain("Dibatalkan");
    expect(text).toContain("tidak dihitung di bagian atas");
    expect(text).toMatch(/Selisih stok & kas 1 |Selisih stok &amp; kas 1 /);
    expect(audit(null, "", [count("c1", false)])).not.toContain("Dibatalkan");
  });
  it("the header's branch is shown without a second choice; a branch picked here stays with the period filter (14)", () => {
    expect(audit(B1, B1)).not.toContain('data-slot="branch-select"');
    expect(audit(B1, B1)).not.toContain('name="cabang"');
    expect(audit(B2, B1)).toContain('data-slot="branch-select"');
    expect(audit(B2, B1)).toContain(`name="cabang" value="${B2}"`);
    expect(audit(null, "")).toContain("Semua Cabang");
  });
});

describe("Tindak Lanjut", () => {
  const row = (canPhone: boolean, contact: object = { conversation: null, phone: null, masked: true }) => html(h(FollowupItem, { ctx: {}, id: "f1", name: "Pasien Uji", detail: "", cells: [], me: "s1", assignee: null,
    snoozeMin: "2026-12-25", snoozeMax: "2027-03-24", view: "open", scope: "all", contact, canPhone } as never));
  it("offers the number of an own task to a role that sees it masked, and only then (N1)", () => {
    expect(row(true)).toContain("Tampilkan Nomor");
    expect(row(false)).not.toContain("Tampilkan Nomor");
    expect(row(true, { conversation: "c1", phone: null, masked: true })).not.toContain("Tampilkan Nomor"); // the chat is there
  });
});
