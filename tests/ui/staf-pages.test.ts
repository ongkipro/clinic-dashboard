// Data Staf and Undangan (UX-3, package 13a), rendered with fake page data: the Kredensial column never calls a clinical person "Bukan
// staf klinis", and Undangan stands beside the menu's own tabs without a second tab row and offers Undang. The real path is staf.spec.ts.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ page: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, usePathname: () => "/staf", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/modules/org/staff/page-data", async (orig) => ({ ...(await orig<object>()), loadStaffPage: async () => io.page }));

const B = "00000000-0000-4000-8000-0000000000b1";
const person = (id: string, name: string, role: string, active = true) => ({ staffId: id, name, roles: [{ role, branchIds: [B] }], active, from: new Date("2026-01-01"), to: active ? null : new Date("2026-11-01") });
const nurse = person("s1", "Putri", "nurse");
const base = { kind: "ok", role: "owner", canManage: true, isOwner: true, roleRequests: [], invitations: [], credentials: [], clinical: [nurse], today: "2026-12-23",
  branches: [{ id: B, name: "Kemang" }], ctx: { t: "t", r: "owner", b: "" },
  staff: [nurse, person("s2", "dr. Lama", "doctor", false), person("s3", "Terapis Menteng", "therapist"), person("s4", "Rina", "fo_cashier")] };
type El = { type: (p: unknown) => Promise<unknown>; props: { children: El } };
async function render(q: Record<string, string>) {
  const { default: Page } = await import("../../src/app/(app)/staf/@daftar/page");
  const body = (Page({ searchParams: Promise.resolve(q) }) as unknown as El).props.children;
  return renderToStaticMarkup((await body.type(body.props)) as never);
}
const row = (html: string, name: string) => /<table[\s\S]*<\/table>/.exec(html)![0].split("<tr").find((r) => r.includes(name))!.replace(/<[^>]+>/g, " ");

describe("Data Staf", () => {
  it("says why a row has no credential badge: it left, it is clinical at another branch, or it needs none", async () => {
    io.page = base;
    const html = await render({ status: "semua" });
    expect(row(html, "Putri")).toContain("Belum ada kredensial");
    expect(row(html, "dr. Lama")).toMatch(/Tidak perlu\s+Berakhir/);
    expect(row(html, "Terapis Menteng")).toContain("Klinis di cabang lain");
    expect(row(html, "Rina")).toContain("Tidak perlu");
  });
  it("the list of who works here has no status column and is cut into pages of 25", async () => {
    io.page = { ...base, staff: Array.from({ length: 30 }, (_, i) => person(`p${i}`, `Orang ${String(i).padStart(2, "0")}`, "fo_cashier")) };
    const html = await render({});
    expect(html).not.toMatch(/<th[^>]*>Status/);
    expect(html).toContain("Orang 24");
    expect(html).not.toContain("Orang 25");
    expect(html).toContain("Baris 1 sampai 25 dari 30.");
    expect(await render({ hal: "2" })).toContain("Orang 29");
    io.page = base;
    expect(await render({ status: "semua" })).toMatch(/<th[^>]*>Status/);
  });
  it("Undangan: Undang is there also when the list is empty, and no segment row repeats Data Staf", async () => {
    io.page = base;
    const html = await render({ segmen: "undangan" });
    expect(html).toContain("Belum ada undangan.");
    expect(html).toMatch(/<button[^>]*>(?:<svg.*?<\/svg>)?Undang<\/button>/);
    expect(html).not.toContain("segmen=staf");
  });
});

describe("filters (AU-people-settings-25)", () => {
  const C = "00000000-0000-4000-8000-0000000000b2";
  const invited = (name: string, state: string) => ({ id: name, email: `${name}@x.id`, name, roles: ["nurse"], branchIds: [B], state, expiresAt: new Date("2026-12-30"), returns: null });
  it("Data Staf opens on who works here; who left and one branch are a filter; a search says somebody left", async () => {
    io.page = { ...base, branches: [...base.branches, { id: C, name: "Menteng" }], staff: [...base.staff, { ...person("s5", "Dewi", "bc"), roles: [{ role: "bc", branchIds: [C] }] }] };
    const html = await render({});
    expect(html).toContain("Putri");
    expect(html).not.toContain("dr. Lama");
    const left = await render({ status: "berakhir" });
    expect(left).toContain("dr. Lama");
    expect(left).not.toContain("Putri");
    const there = await render({ cabang: C });
    expect(there).toContain("Dewi");
    expect(there).not.toContain("Putri");
    expect(await render({ cari: "lama" })).toContain("ada 1 yang sudah berhenti");
  });
  it("Undangan opens on what still waits or lapsed; the accepted ones are behind the filter", async () => {
    io.page = { ...base, invitations: [invited("Tunggu", "pending"), invited("Lewat", "expired"), invited("Sudah", "accepted")] };
    const html = await render({ segmen: "undangan" });
    expect([html.includes("Tunggu"), html.includes("Lewat"), html.includes("Sudah@x.id")]).toEqual([true, true, false]);
    expect(await render({ segmen: "undangan", status: "accepted" })).toContain("Sudah@x.id");
    io.page = { ...base, invitations: [invited("Sudah", "accepted")] };
    expect(await render({ segmen: "undangan" })).toContain("Semua undangan sudah selesai");
  });
  it("the manager on ?segmen=undangan reads who may see invitations", async () => {
    io.page = { ...base, role: "manager", canManage: false, isOwner: false };
    const html = await render({ segmen: "undangan" });
    expect(html).toContain("Anda tidak memiliki akses ke undangan staf");
    expect(html).toContain("Owner");
    expect(html).not.toContain("Putri");
  });
});

describe("Kredensial", () => {
  // The states stood beside the list too until the list got the full width (r-parts, K1); the filter keeps every state with its count.
  it("the filter names each state with its count and keeps the chosen one", async () => {
    io.page = base;
    const html = await render({ segmen: "kredensial", status: "aktif" });
    expect(html).toContain("Tidak ada staf klinis dengan status ini.");
    expect(await render({ segmen: "kredensial" })).toContain("Putri");
  });
});
