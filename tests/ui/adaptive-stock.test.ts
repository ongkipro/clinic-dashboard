// Purchasing and stock on tablet and desktop (ADAPTIVE.md section 13): the first rows behind the figures of two homes, the filter of the PO list, and
// the figures of Utang Pemasok on either side of its list.
import { createElement as h } from "react";
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { poStateOf, runs } from "../../src/app/(app)/pembelian/labels";
import { nothing } from "../../src/app/(app)/pembelian/utang/totals";
import { apotekLists, pembelianLists } from "../../src/app/(app)/ringkasan/peran/lists";
import { RoleHomeView } from "../../src/app/(app)/ringkasan/peran/role-home-view";
import type { ApotekWaiting, PembelianWaiting } from "../../src/app/(app)/ringkasan/peran/waiting";
import { KpiRow, ListPage, Row, RowList } from "../../src/components/templates/templates";
import type { RoleHome } from "../../src/modules/reporting/dashboards/dashboards";

const TODAY = "2026-12-24";
const invoice = (id: string, due_date: string, x = {}) => ({ id, number: `INV-${id}`, supplier_name: "PT Uji", due_date, outstanding: 900_000, state: "open", overdue: false, blocked: null, branch_id: "b1", ...x });
const buying = { branches: new Map([["b1", "Kemang"], ["b2", "Menteng"]]),
  low: [{ kind: "low", branch_id: "b2", item_id: "i1", name: "Sunscreen", unit: "tube", quantity: 8, min_qty: 10 }],
  pos: [{ id: "p1", number: "PO-1", supplier_name: "PT Uji", branch_id: "b1", state: "sent", expected_date: null }],
  invoices: [invoice("a", "2026-12-31"), invoice("b", "2027-01-01"), invoice("c", "2026-12-01", { overdue: true })] } as unknown as PembelianWaiting;
const home = { home: "pembelian", today: TODAY, below_min_by_branch: { b2: 1 }, po_open: 1, payables_due: { outstanding: 1_800_000, count: 2 } } as unknown as RoleHome;

describe("Ringkasan Pembelian", () => {
  it("the invoices are those of the figure: up to seven days ahead, the late ones too", () => {
    expect(pembelianLists(buying, TODAY)[2]!.rows.map((r) => r.key)).toEqual(["a", "c"]);
  });
  it("a row names its branch only while the figures cover several, and opens the item at that branch", () => {
    const low = (w: PembelianWaiting) => pembelianLists(w, TODAY)[0]!.rows[0];
    expect([low(buying).subtitle, low(buying).href]).toEqual(["Sisa 8 tube dari minimum 10 tube · Menteng", "/stok/item/i1?cabang=b2"]);
    expect(low({ ...buying, branches: new Map([["b2", "Menteng"]]) }).subtitle).toBe("Sisa 8 tube dari minimum 10 tube");
  });
  it("a list the role may not read is absent; with and without rows the figures fill the frame", () => {
    expect(pembelianLists({ ...buying, invoices: undefined }, TODAY)[2]).toBeUndefined();
    const [rows, none] = [html(h(RoleHomeView, { data: home, waiting: buying })), html(h(RoleHomeView, { data: home }))];
    expect(rows).toContain("PO terbuka (1)");
    for (const out of [rows, none]) expect(out).not.toMatch(/max-w-\[\d+em\]/);
    expect(none).not.toContain("Lihat semua");
  });
});

describe("Ringkasan Apotek", () => {
  it("vials past or within a day of their limit, no other, and no row for what names a patient", () => {
    const at = Date.parse("2026-12-24T03:00:00Z");
    const vial = (id: string, use_by: string, lapsed = false) => ({ id, item_id: "i", name: "Toksin", batch_no: "T1", use_by, lapsed });
    const w = { watch: { batches: [], vials: [vial("lewat", "2026-12-23T03:00:00Z", true), vial("besok", "2026-12-25T02:00:00Z"), vial("nanti", "2026-12-26T03:00:00Z")] } } as unknown as ApotekWaiting;
    const lists = apotekLists(w, at);
    expect(lists.find((l) => l?.id === "ra-vial")!.rows.map((r) => r.key)).toEqual(["lewat", "besok"]);
    expect(lists.filter(Boolean).map((l) => l!.href).some((x) => x.startsWith("/apotek/"))).toBe(false);
  });
  it("a transfer sent after midnight WIB carries the clinic's day, as on Transfer Antar Cabang (A4 F05)", () => {
    const w = { onTheWay: [{ id: "t", from_branch: "Kemang", created_at: "2026-12-24T18:30:00Z", lines: [{}, {}] }] } as unknown as ApotekWaiting;
    expect(apotekLists(w).find((l) => l?.id === "ra-transfer")!.rows[0].subtitle).toBe("Dikirim 25 Des 2026 · 2 item");
  });
  it("a temperature outside its limits is a card of its own, also when every place was read; else no card", () => {
    const d = { home: "apotek", today: TODAY, to_prepare: 0, to_hand_over: 0, returns_waiting: 0, near_expiry: 0, vials_lapsed: 0, vials_due_24h: 0, po_received_today: 0, batches_held: { recalled: 0, quarantined: 0 } } as unknown as RoleHome;
    const at = (missing: number, out: number) => html(h(RoleHomeView, { data: d, waiting: { cold: { missing, out } } }));
    expect(at(0, 1)).toContain("Suhu di luar batas");
    expect(at(0, 1)).not.toContain("Suhu belum dicatat");
    expect(at(2, 1).match(/id="kpi-/g)).toHaveLength(2);
    expect(at(2, 0)).not.toContain("Suhu di luar batas");
  });
});

describe("the PO list and Utang Pemasok", () => {
  it("?status= takes only a state of a PO; what still runs stands first", () => {
    expect([poStateOf("sent"), poStateOf("toString"), poStateOf(["sent"]), poStateOf(undefined)]).toEqual(["sent", undefined, undefined, undefined]);
    expect((["draft", "sent", "partially_received", "received", "cancelled"] as const).filter((state) => runs({ state }))).toEqual(["draft", "sent", "partially_received"]);
  });
  it("nothing at all is one sentence, one open part is not", () => {
    const o = { invoices: [], uninvoiced: [], expected_credits: [], credit_notes: [], payments: [] };
    expect([nothing(o), nothing({ ...o, payments: [1] })]).toEqual([true, false]);
  });
  it("figures over a list stand between title and list, and leave it only beside an open record", () => {
    const page = (kind: "rows" | "empty") => html(h(ListPage, { pane: true, title: "Utang", figures: h(KpiRow, { items: [{ label: "Sisa", value: "Rp0", basis: "x" }] }),
      state: kind === "rows" ? { kind } : { kind, message: "Belum ada faktur." } }, h(RowList, { label: "Faktur", children: h(Row, { href: "/a", title: "INV-1" }) })));
    expect(page("rows")).toMatch(/data-slot="list-figures" class="[^"]*beside:hidden/);
    expect(page("empty")).not.toMatch(/data-slot="list-figures" class="[^"]*beside:hidden/);
    expect(page("rows").indexOf("list-figures")).toBeLessThan(page("rows").indexOf("INV-1"));
  });
});
