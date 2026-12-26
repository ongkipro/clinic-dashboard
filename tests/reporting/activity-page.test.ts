// Aktivitas Mencurigakan (rulebook 46): what the page says and where it links. The rows come from the reader in review-readers.test.ts.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
const gate = vi.hoisted(() => ({ rc: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  usePathname: () => "/audit/internal", useRouter: () => ({ push() {}, replace() {}, refresh() {} }), useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => gate.rc, appPool: async () => { throw new Error("read"); } }));
import { ROLES } from "../../src/auth/policy";
import { type ActivityData, activityHref, KIND_LABEL, MARK_LABEL, parseActivity, subjectHref } from "../../src/app/(app)/audit/internal/aktivitas/model";
import ActivityPage from "../../src/app/(app)/audit/internal/page";
import { READERS as COUNT } from "../../src/app/(app)/stok/labels";
import { ActivityView } from "../../src/app/(app)/audit/internal/aktivitas/view";
import { READERS as CASHIER } from "../../src/app/(app)/kasir/labels";
import { READERS as SHIFT } from "../../src/app/(app)/kasir/tutup/data";
import { READERS as REFUND } from "../../src/app/(app)/piutang/data";
import { NAV } from "../../src/components/shell/nav";
import { mayOpen } from "../../src/lib/may-open";
import { UNUSUAL_KINDS } from "../../src/modules/reporting/review/review";

const FO = { name: "Rina", role: "fo_cashier" }; const MGR = { name: "Budi", role: "manager" };
const id = (x: number) => `00000000-0000-7000-8000-00000000000${x}`;
const data = (o: Partial<ActivityData> = {}): ActivityData => ({
  role: "owner", from: "2026-12-01", to: "2026-12-24", branch_id: null, kinds: null, people_from: "2026-11-25", people_view: false, branches: [{ id: id(9), name: "Kemang" }],
  counts: { void: 1, unbilled_visit: 1 },
  rows: [
    { kind: "void", id: id(1), at: "2026-12-20T02:00:00Z", branch_id: id(9), amount: 800_000, by: FO, ok: MGR, reason: "Salah tindakan", marks: [], subject: "invoice", subject_id: id(2) },
    { kind: "unbilled_visit", id: id(3), at: "2026-12-21T02:00:00Z", branch_id: id(9), amount: null, by: FO, ok: null, reason: null, marks: [], subject: "visit", subject_id: id(3) },
  ],
  people: [{ side: "by", staff_id: id(4), name: "Rina", n: 3, amount: 805_000, unknown: 1, kinds: ["void", "cash_difference"], usual_n: 1, usual_amount: 200_000 }, { side: "ok", staff_id: id(5), name: "Budi", n: 1, amount: 800_000, unknown: 0, kinds: ["void"], usual_n: null, usual_amount: null }],
  ...o,
} as ActivityData);
const text = (d: ActivityData) => renderToStaticMarkup(h(ActivityView, { data: d, today: "2026-12-24" }));
const words = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Aktivitas Mencurigakan", () => {
  it("names each action with its value, who asked, who approved and the reason; an unknown value is said, never Rp0", () => {
    const out = text(data());
    for (const x of ["Tagihan batal", "Rp800.000", "Rina", "Budi", "Salah tindakan", "Kunjungan belum ditagih", "Belum diketahui", "Kemang"]) expect(words(out)).toContain(x);
    expect(words(out)).not.toMatch(/Rp0\b/);
    expect(out).toContain(`href="/kasir/${id(2)}"`);
    expect(out).toContain(`href="/kasir/kunjungan/${id(3)}"`); // where the visit is billed
  });
  it("per person: both sides over 30 days, and that unknown values are not in the sum", () => {
    const out = words(text(data({ people_view: true })));
    for (const x of ["Yang meminta atau melakukan", "Yang menyetujui", "Rp805.000", "Selisih kas", "tidak dalam total nilai", "Biasanya", "Rp200.000", "Di atas biasanya", "Belum ada pembanding"]) expect(out).toContain(x);
  });
  it("the auditor gets no filter by kind and is told why reasons are missing", () => {
    const out = text(data({ role: "auditor", rows: data().rows.map((r) => ({ ...r, reason: null })) }));
    expect(out).not.toContain('name="jenis"');
    expect(words(out)).toContain("Alasan tertulis hanya dilihat Owner karena bisa memuat nama pasien, kecuali alasan diskon dan jumlah bahan."); // every kind, not three of them
    expect(text(data())).toContain('name="jenis"');
  });
  it("plain words: a label for every kind and mark, no em dash, no internal code, no store word", () => {
    const said = [...Object.values(KIND_LABEL), ...Object.values(MARK_LABEL), words(text(data())), words(text(data({ people_view: true }))), words(text(data({ rows: [], counts: {} })))].join(" ");
    expect(UNUSUAL_KINDS.every((k) => KIND_LABEL[k])).toBe(true);
    expect(said).not.toMatch(/—|\b(SET|PR|OD|HYG)-\d|\bK\d+\b|Keranjang|Checkout|Pesanan|Pembeli|Pengiriman|manual_discount|unbilled/i);
  });
  it("both readers of the page may open every record it links to", () => {
    expect(subjectHref({ subject: "transfer", subject_id: null } as never, "owner")).toBeUndefined();
    for (const s of ["invoice", "refund", "stock_count", "shift", "receivable", "visit"] as const) expect(subjectHref({ subject: s, subject_id: id(1) }), s).toMatch(/^\/[a-z/]+\/0/);
    for (const role of ["owner", "auditor"]) { expect(SHIFT.has(role)).toBe(true); expect(REFUND.has(role)).toBe(true); expect(COUNT.has(role)).toBe(true); expect(CASHIER.has(role)).toBe(true); }
  });
  it("the address: an unknown kind means all, a bad branch and a bad period are refused, a link keeps the filter", () => {
    const now = new Date("2026-12-24T05:00:00Z");
    expect(parseActivity({ jenis: "lain", tampil: "orang" }, now)).toMatchObject({ ok: true, query: { kind: null, people: true } });
    expect(parseActivity({ jenis: "void" }, now)).toMatchObject({ ok: true, query: { kind: "void", people: false } });
    expect(parseActivity({ cabang: "x" }, now)).toMatchObject({ ok: false, reason: "bad-branch" });
    expect(parseActivity({ dari: "2026-12-30", sampai: "2026-12-01" }, now).ok).toBe(false);
    expect(activityHref({ jenis: "void", cabang: null })).toBe("/audit/internal?jenis=void");
  });
  it("only the owner and the auditor open it; every other role is refused before a read", async () => {
    expect(NAV.flatMap((g) => g.pages).some((p) => p.href === "/audit/internal")).toBe(true); // the menu item opens it
    expect(NAV.flatMap((g) => g.pages).some((p) => p.href === "/audit/internal/rincian")).toBe(false); // reached from there
    for (const role of ROLES) {
      expect(mayOpen(role, "/audit/internal/rincian"), role).toBe(role === "owner" || role === "auditor");
      if (role === "owner" || role === "auditor") continue;
      gate.rc = { kind: "ok", active: { context: { actingRole: role } } };
      const el = ActivityPage({ searchParams: Promise.resolve({}) }) as unknown as { props: { children: { props: { children: { type: (p: unknown) => Promise<{ props: { state: { kind: string } } }>; props: unknown } } } } };
      const body = el.props.children.props.children;
      expect((await body.type(body.props)).props.state.kind, role).toBe("permission");
    }
  });
  it("the former address keeps its filter (AU-people-settings-33)", async () => {
    const { default: Former } = await import("../../src/app/(app)/audit/internal/aktivitas/page");
    await expect(Former({ searchParams: Promise.resolve({ jenis: "void", dari: "2026-12-01", sampai: "2026-12-24", lain: "x" }) })).rejects.toThrow("NEXT_REDIRECT /audit/internal?dari=2026-12-01&sampai=2026-12-24&jenis=void");
  });
});
