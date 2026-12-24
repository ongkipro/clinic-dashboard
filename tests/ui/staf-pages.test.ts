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
  it("says why a row has no credential badge: ended, clinical at another branch, or not clinical", async () => {
    io.page = base;
    const html = await render({});
    expect(row(html, "Putri")).toContain("Belum ada kredensial");
    expect(row(html, "dr. Lama")).toContain("Keanggotaan berakhir");
    expect(row(html, "Terapis Menteng")).toContain("Klinis di cabang lain");
    expect(row(html, "Rina")).toContain("Bukan staf klinis");
  });
  it("Undangan: Undang is there also when the list is empty, and no segment row repeats Data Staf", async () => {
    io.page = base;
    const html = await render({ segmen: "undangan" });
    expect(html).toContain("Belum ada undangan.");
    expect(html).toMatch(/<button[^>]*>(?:<svg.*?<\/svg>)?Undang<\/button>/);
    expect(html).not.toContain("segmen=staf");
  });
});

describe("beside the list of Data Staf", () => {
  const beside = async (q: Record<string, string>) => {
    io.page = base;
    const { default: Page } = await import("../../src/app/(app)/staf/page");
    const choose = Page({ searchParams: Promise.resolve(q) }) as unknown as { props: { children: El } };
    const body = choose.props.children.props.children;
    return renderToStaticMarkup((await body.type(body.props)) as never);
  };
  it("the credential states that have someone, each opening the filtered list", async () => {
    const html = await beside({});
    expect(html).toContain('href="/staf?segmen=kredensial&amp;status=perlu"');
    expect(html).not.toContain("status=aktif"); // nobody is verified: no row that opens an empty list
    expect(html).not.toContain('aria-current="page"');
  });
  it("the state chosen in the filter is the current one", async () => {
    expect(await beside({ segmen: "kredensial", status: "aktif" })).toMatch(/aria-current="page"[^>]*href="[^"]*status=aktif"|href="[^"]*status=aktif"[^>]*aria-current="page"/);
  });
});
