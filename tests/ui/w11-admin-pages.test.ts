// HYG-AUDIT-49 review m1: page-level guards that must fail on revert, rendered through react-dom/server with the loaders replaced.
// - Pengguna & Akses: Admin Pusat gets no "Cabut sesi…" control on an Owner / Level-2 holder (staff_admin_may_touch would refuse), the
//   Owner gets it on everyone; an Admin Pusat holding the data-protection duty gets the two privacy links, one without it does not.
// - Ringkasan Owner: "Ekspor" is a plain <a download> to the sales report CSV (never next/link: the route writes an export audit row and a
//   prefetch would write one).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ access: null as unknown, summary: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); } }));
vi.mock("../../src/modules/org/staff/page-data", () => ({ loadAccessPage: async () => io.access }));
vi.mock("../../src/modules/org/staff/actions", () => ({
  assignRoleAction: vi.fn(), cancelInviteAction: vi.fn(), decideRoleRequestAction: vi.fn(), dutyAction: vi.fn(), endMembershipAction: vi.fn(),
  inviteAction: vi.fn(), removeRoleAction: vi.fn(), revokeSessionAction: vi.fn(),
}));
vi.mock("../../src/app/(app)/ringkasan/owner/data", () => ({ loadSummary: async () => io.summary }));

type El = { type: unknown; props: { children?: unknown } };
// Pages are `<main>…<Suspense><Body/></Suspense></main>`: find the Suspense child and render its async Body.
async function render(mod: { default: (p: never) => unknown }, props: Record<string, unknown> = {}) {
  const el = mod.default(props as never) as El;
  const kids = ([] as unknown[]).concat(el.props.children);
  const susp = kids.find((k) => (k as El | null)?.props && typeof ((k as El).props.children as El | undefined)?.type === "function") as El;
  const body = susp.props.children as { type: (p: unknown) => Promise<unknown>; props: unknown };
  return renderToStaticMarkup((await body.type(body.props)) as never);
}

const T = "00000000-0000-4000-8000-000000000001";
const S = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const member = (n: number, name: string, role: string) => ({ staffId: S(n), name, roles: [{ role, branchIds: [] }], active: true, from: new Date(0), to: null });
const access = (isOwner: boolean, duties: { staffId: string; duty: string }[] = []) => ({
  kind: "ok", isOwner, selfId: S(1), branches: [], log: [], ctx: { t: T, r: isOwner ? "owner" : "admin_pusat", b: "" },
  staff: [member(1, "Saya Sendiri", isOwner ? "owner" : "admin_pusat"), member(2, "Olivia Owner", "owner"), member(3, "Fina Keuangan", "finance"), member(4, "Nadia Perawat", "nurse")],
  duties: duties.map((d) => ({ ...d, assignedAt: new Date(0) })),
});
// The staff row of one member: from its link to the next row.
const rowOf = (html: string, name: string) => html.slice(html.indexOf(name), html.indexOf("</li>", html.indexOf(name)));

describe("Pengguna & Akses (HYG-AUDIT-49)", () => {
  it("Admin Pusat: no revoke control on Owner or Finance holders (owner-only text instead); the control stays on a Level-3 member", async () => {
    io.access = access(false);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"));
    for (const n of ["Olivia Owner", "Fina Keuangan"]) {
      expect(rowOf(html, n)).not.toContain("Cabut sesi…");
      expect(rowOf(html, n)).toContain("hanya dapat dicabut oleh Owner");
    }
    expect(rowOf(html, "Nadia Perawat")).toContain("Cabut sesi…");
  });
  it("Owner: the control on every other member", async () => {
    io.access = access(true);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"));
    for (const n of ["Olivia Owner", "Fina Keuangan", "Nadia Perawat"]) expect(rowOf(html, n)).toContain("Cabut sesi…");
    expect(html).not.toContain("hanya dapat dicabut oleh Owner");
  });
  it("the privacy links show only to an Admin Pusat holding the data-protection duty", async () => {
    io.access = access(false, [{ staffId: S(1), duty: "data_protection" }]);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"));
    expect(html).toContain('href="/privasi"');
    expect(html).toContain('href="/privasi/permintaan"');
    io.access = access(false, [{ staffId: S(1), duty: "it_admin" }, { staffId: S(2), duty: "data_protection" }]);
    expect(await render(await import("../../src/app/(app)/pengguna-akses/page"))).not.toContain('href="/privasi"');
    io.access = access(true, [{ staffId: S(1), duty: "data_protection" }]); // the Owner has the menu rows
    expect(await render(await import("../../src/app/(app)/pengguna-akses/page"))).not.toContain('href="/privasi"');
  });
});

describe("Ringkasan Owner Ekspor (HYG-AUDIT-49)", () => {
  it("is a plain <a download> to /laporan/unduh/penjualan for the window and branch", async () => {
    const { periods } = await import("../../src/app/(app)/ringkasan/owner/period");
    const v = (rp: number) => ({ state: "value", rp });
    const p = periods("minggu", "2026-12-03");
    io.summary = {
      kind: "ok", periods: p, league: [], branch: null, scope: { label: "Cabang A", filtered: true },
      data: {
        attention: [], k1: { amount: v(1), previous: v(1), href: "/k1" }, k2: { amount: v(1), previous: v(1), href: "/k2" }, k3: { amount: v(1), previous: v(1), href: "/k3" },
        k4: { amount: v(0), href: "/k4", aging: { d0_30: v(0), d31_60: v(0), d61_90: v(0), d90: v(0) } }, k5: { amount: v(0), href: "/k5", packageExpiry30: v(0) },
        k6: { amount: v(0), href: "/k6" }, k17: { amount: v(0), href: "/k17" }, k18: { belowMin: 0, expiring30: 0, countVariance: 0, href: "/k18" },
        trend: [], mix: { state: "rows", rows: [] }, funnel: { state: "value", lead: 0, booked: 0, arrived: 0, paid: 0, sources: { state: "rows", rows: [] }, href: "/lead" },
      },
    };
    const html = await render(await import("../../src/app/(app)/ringkasan/owner/page"), { searchParams: Promise.resolve({ cabang: S(9) }) });
    const at = html.indexOf(">Ekspor<");
    expect(at).toBeGreaterThan(0);
    const a = html.slice(html.lastIndexOf("<a", at), at);
    expect(a).toContain(`href="/laporan/unduh/penjualan?dari=${p.cur.from}&amp;sampai=${p.cur.to}&amp;cabang=${S(9)}"`);
    expect(a).toMatch(/\sdownload(=""|\s|>)/);
    expect(html).not.toContain(">Laporan Penjualan<");
  });
});
