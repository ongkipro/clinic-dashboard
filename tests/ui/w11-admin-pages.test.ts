// HYG-AUDIT-49 review m1: page-level guards that must fail on revert, rendered through react-dom/server with the loaders replaced.
// - Pengguna & Akses: Admin Pusat gets no "Cabut Semua Sesi" control on an Owner / Level-2 holder (staff_admin_may_touch would refuse), the
//   Owner gets it on everyone; an Admin Pusat holding the data-protection duty gets the two privacy links, one without it does not.
// - Ringkasan Owner: "Ekspor" is a plain <a> to the sales report CSV (never next/link: the route writes an export audit row and a
//   prefetch would write one).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ access: null as unknown, summary: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not-found"); } }));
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
  kind: "ok", isOwner, selfId: S(1), branches: [], log: [], ownerGrants: [], sessions: new Map(isOwner ? [[S(1), 1], [S(2), 2], [S(3), 1], [S(4), 1]] : [[S(4), 1]]), ctx: { t: T, r: isOwner ? "owner" : "admin_pusat", b: "" },
  staff: [member(1, "Saya Sendiri", isOwner ? "owner" : "admin_pusat"), member(2, "Olivia Owner", "owner"), member(3, "Fina Keuangan", "finance"), member(4, "Nadia Perawat", "nurse")],
  duties: duties.map((d) => ({ ...d, assignedAt: new Date(0) })),
});
// Every row of one member: in the table of a wide page and in the rows of a narrow one.
const rowsOf = (html: string, name: string) => {
  const rows = html.split(/<tr|<li/).filter((x) => x.includes(name)).map((x) => x.split(/<\/tr>|<\/li>/)[0]);
  expect(rows.length, name).toBeGreaterThan(1);
  return rows;
};

const sp = (q: Record<string, string> = {}) => ({ searchParams: Promise.resolve(q) });

describe("Pengguna & Akses (HYG-AUDIT-49)", () => {
  it("Admin Pusat: no revoke control on Owner or Finance holders (owner-only text instead); the control stays on a Level-3 member", async () => {
    io.access = access(false);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp());
    for (const n of ["Olivia Owner", "Fina Keuangan"]) {
      for (const row of rowsOf(html, n)) {
        expect(row).not.toContain("Cabut Semua Sesi");
        expect(row).toContain("hanya dapat dicabut oleh Owner");
      }
    }
    for (const row of rowsOf(html, "Nadia Perawat")) expect(row).toContain("Cabut Semua Sesi");
  });
  it("says on how many devices each person is signed in; nobody signed in, nothing to revoke", async () => {
    const a = access(true);
    a.sessions.set(S(4), 0);
    io.access = a;
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp());
    for (const row of rowsOf(html, "Olivia Owner")) expect(row).toContain("2 perangkat");
    for (const row of rowsOf(html, "Nadia Perawat")) expect(row).not.toContain("Cabut Semua Sesi");
    io.access = access(false);
    expect(rowsOf(await render(await import("../../src/app/(app)/pengguna-akses/page"), sp()), "Fina Keuangan")[0]).toContain("Hanya dilihat Owner");
  });
  it("Owner: the control on every other member", async () => {
    io.access = access(true);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp());
    for (const n of ["Olivia Owner", "Fina Keuangan", "Nadia Perawat"]) for (const row of rowsOf(html, n)) expect(row).toContain("Cabut Semua Sesi");
    expect(html).not.toContain("hanya dapat dicabut oleh Owner");
  });
  it("the privacy links show only to an Admin Pusat holding the data-protection duty", async () => {
    io.access = access(false, [{ staffId: S(1), duty: "data_protection" }]);
    const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp());
    expect(html).toContain('href="/privasi"');
    expect(html).toContain('href="/privasi/permintaan"');
    io.access = access(false, [{ staffId: S(1), duty: "it_admin" }, { staffId: S(2), duty: "data_protection" }]);
    expect(await render(await import("../../src/app/(app)/pengguna-akses/page"), sp())).not.toContain('href="/privasi"');
    io.access = access(true, [{ staffId: S(1), duty: "data_protection" }]); // the Owner has the menu rows
    expect(await render(await import("../../src/app/(app)/pengguna-akses/page"), sp())).not.toContain('href="/privasi"');
  });
  it("one part at a time: Sesi, Tugas, Riwayat, Matriks; the privacy links stand above every part; an unknown part opens Sesi", async () => {
    io.access = access(false, [{ staffId: S(1), duty: "data_protection" }]);
    const heads = { sesi: "Sesi per staf", tugas: "Tugas</h2>", riwayat: "Log perubahan akses", matriks: "Matriks hak akses" };
    for (const [bagian, head] of [...Object.entries(heads), ["lain", heads.sesi]]) {
      const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp({ bagian }));
      expect(Object.values(heads).filter((x) => html.includes(x)), bagian).toEqual([head]);
      expect(html, bagian).toContain('href="/privasi/permintaan"');
      for (const href of ["/pengguna-akses", "/pengguna-akses?bagian=tugas", "/pengguna-akses?bagian=riwayat", "/pengguna-akses?bagian=matriks"]) expect(html).toContain(`href="${href}"`);
    }
  });
  it("the matrix table holds the chosen roles, at most five; unknown roles are dropped and a sixth replaces the first", async () => {
    io.access = access(true);
    const table = async (q: Record<string, string>) => {
      const html = await render(await import("../../src/app/(app)/pengguna-akses/page"), sp({ bagian: "matriks", ...q }));
      return { html, heads: [...html.matchAll(/<th[^>]*scope="col"[^>]*>([^<]*)</g)].map((m) => m[1]) };
    };
    expect((await table({})).heads).toEqual(["Kemampuan", "Owner", "Manajer", "FO/Kasir", "Dokter", "Perawat"]);
    const two = await table({ peran: "nurse,bukan_peran,owner,nurse" });
    expect(two.heads).toEqual(["Kemampuan", "Perawat", "Owner"]);
    expect(two.html).toContain('href="/pengguna-akses?bagian=matriks&amp;peran=owner"'); // Perawat goes out
    expect((await table({ peran: "" })).heads).toHaveLength(6);
    expect((await table({})).html).toContain("peran=manager,fo_cashier,doctor,nurse,finance"); // Keuangan comes in for Owner
  });
});

describe("Privasi section bar", () => {
  it("links both pages for the data-protection officer, who has neither in the menu; the owner's data requests are in the shared tab bar", async () => {
    const { Segments, RequestListView } = await import("../../src/app/(app)/privasi/permintaan/view");
    const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const all = ["/privasi", "/privasi?bagian=pemroses", "/privasi?bagian=kebocoran", "/privasi/permintaan", "/privasi/kebijakan"];
    const list = (role: string) => renderToStaticMarkup(RequestListView({ rows: [], contacts: [], filter: { state: "open", right: null, from: "all" }, now: new Date(0), role }));
    expect(hrefs(renderToStaticMarkup(Segments({ active: "persetujuan", role: "admin_pusat" })))).toEqual(all);
    const nav = list("admin_pusat").match(/<nav[^>]*aria-label="Bagian"[\s\S]*?<\/nav>/)?.[0] ?? "";
    expect(hrefs(nav)).toEqual(all);
    expect(hrefs(renderToStaticMarkup(Segments({ active: "persetujuan", role: "owner" })))).toEqual(all.slice(0, 3));
    expect(list("owner")).not.toContain('aria-label="Bagian"');
  });
});

describe("Ringkasan Owner Ekspor (HYG-AUDIT-49)", () => {
  it("is a plain <a> to /laporan/unduh/penjualan for the window and branch", async () => {
    const { periods } = await import("../../src/app/(app)/ringkasan/owner/period");
    const v = (rp: number) => ({ state: "value", rp });
    const p = periods("minggu", "2026-12-03");
    io.summary = {
      kind: "ok", periods: p, league: [], branch: null, scope: { label: "Cabang A", filtered: true },
      data: {
        attention: [], k1: { amount: v(1), previous: v(1), href: "/k1" }, k2: { amount: v(1), previous: v(1), href: "/k2" }, k3: { amount: v(1), previous: v(1), href: "/k3" }, k10: { state: "value", newPatients: 1, returning: 0 }, k20: { state: "value", average: 1, invoices: 1 },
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
    expect(a).not.toMatch(/\sdownload(=""|\s|>)/); // the route sends an attachment; a refusal (5 downloads in 5 minutes) opens the report and says why
    expect(html).not.toContain(">Laporan Penjualan<");
  });
});
