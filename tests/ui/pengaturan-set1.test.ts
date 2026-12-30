// Row 12b (G19): SET-1 links to /situs for owner and admin_pusat (no static note text);
// Row 12c (G20): ChannelLinks lives in /situs/tautan, not in Penerbitan.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SETTING_BY_KEY } from "../../src/modules/settings/registry";
import { noteOf } from "../../src/app/(app)/pengaturan/wording";

const io = vi.hoisted(() => ({ group: null as unknown, situs: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error("not-found"); },
  usePathname: () => "/",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/app/(app)/pengaturan/data", () => ({ loadGroup: async () => io.group }));
vi.mock("../../src/app/(app)/pengaturan/editor", () => ({
  SettingEditor: ({ children }: { children: unknown }) => children,
  TaxProfileForm: ({ children }: { children: unknown }) => children,
  WithdrawDraft: () => null,
}));
vi.mock("../../src/app/(app)/pengaturan/frame", () => ({
  PengaturanFrame: ({ children }: { children: unknown }) => children,
  PengaturanRefused: () => null,
}));
vi.mock("../../src/app/(app)/pengaturan/tax-review", () => ({ TaxReview: () => null }));
vi.mock("../../src/app/(app)/situs/data", () => ({ loadSitus: async () => io.situs }));
vi.mock("../../src/app/(app)/situs/actions", () => ({
  approveWebReviewAction: vi.fn(), publishSiteAction: vi.fn(), removeSiteMediaAction: vi.fn(),
  saveSiteSettingsAction: vi.fn(), saveWebFieldAction: vi.fn(), unpublishSiteAction: vi.fn(), uploadSiteMediaAction: vi.fn(),
}));

const { SettingsGroup } = await import("../../src/app/(app)/pengaturan/group-view");
const { default: SitusPage } = await import("../../src/app/(app)/situs/page");
const { default: TautanPage } = await import("../../src/app/(app)/situs/tautan/page");

describe("Row 12b (G19): SET-1 link in SettingsGroup", () => {
  const renderFor = async (role: string) => {
    io.group = {
      kind: "ok",
      role,
      tenantWide: true,
      clinic: "Klinik Uji",
      ctx: { tenantId: "t1", role, branchId: null },
      group: { slug: "klinik", label: "Klinik" },
      branches: [],
      branch: null,
      live: {},
      tax: null,
      exempt: [],
      rows: [{
        def: SETTING_BY_KEY.get("SET-1")!,
        role,
        current: { nama: "Klinik Uji", aksen: "#0A6E86" },
        isDefault: true,
        inForce: null,
        scheduled: null,
        draft: null,
        history: [],
        access: { mode: "change" },
      }],
    };
    return renderToStaticMarkup(await SettingsGroup({ slug: "klinik" }));
  };

  it("shows Unggah logo di Situs Klinik link for owner and admin_pusat, hides it for other roles, and removes the old NOTE", async () => {
    expect(noteOf("SET-1")).toBeNull();
    for (const role of ["owner", "admin_pusat"]) {
      const html = await renderFor(role);
      expect(html, role).toContain('href="/situs"');
      expect(html, role).toContain("Unggah logo di Situs Klinik");
      expect(html, role).not.toContain("Logo diunggah di Situs Klinik.");
    }
    const marketing = await renderFor("marketing");
    expect(marketing).not.toContain("Unggah logo di Situs Klinik");
  });
});

describe("Row 12c (G20): ChannelLinks moved from Penerbitan to Tautan Booking", () => {
  type El = { type: string | ((p: unknown) => Promise<unknown>); props: { children: unknown } };
  const findAsync = (x: unknown): El | null => {
    if (Array.isArray(x)) return x.map(findAsync).find(Boolean) ?? null;
    if (typeof x !== "object" || x === null || !("props" in x)) return null;
    const e = x as El;
    return typeof e.type === "function" && e.type.constructor.name === "AsyncFunction" ? e : findAsync(e.props.children);
  };
  const renderPage = async (el: unknown) => {
    const a = findAsync(el);
    if (!a) throw new Error("missing async body");
    return renderToStaticMarkup(h("div", null, (await (a.type as (p: unknown) => Promise<never>)(a.props)) as never));
  };

  it("renders Tautan booking per saluran in /situs/tautan and not in Penerbitan; removes old guide line", async () => {
    io.situs = {
      kind: "ok",
      ctx: { tenantId: "t1", role: "owner", branchId: null },
      role: "owner",
      canEdit: true,
      canApprove: true,
      address: "https://klinik-uji.klinik.test",
      booking: "no_code",
      waiting: [],
      view: {
        site: { slug: "klinik-uji", brandName: "Klinik Uji", state: "published", accentHex: "#0A6E86", showTreatments: true, showBranches: true, showDoctors: false, counselApprovalId: "c1" },
        counselGateOpen: true,
        currentCounselApprovalId: "c1",
        branches: [{ slug: "dago", name: "Dago", inPublishWindow: true }],
        services: [],
        recentVersions: [],
      },
    };
    const penerbitan = await renderPage(SitusPage({ searchParams: Promise.resolve({ bagian: "penerbitan" }) }));
    expect(penerbitan).not.toContain("Tautan booking per saluran");

    const tautan = await renderPage(TautanPage());
    expect(tautan).toContain("Tautan booking per saluran");
    expect(tautan).toContain("https://klinik-uji.klinik.test/booking?sumber=instagram");
    expect(tautan).not.toContain("Tautan untuk Instagram, TikTok, Google, dan iklan ada di");
    // Row 4 check too: booking !== "open" omits the OTP guide line
    expect(tautan).not.toContain("menerima kode lewat WhatsApp");

    (io.situs as { booking: string }).booking = "open";
    const tautanOpen = await renderPage(TautanPage());
    expect(tautanOpen).toContain("menerima kode lewat WhatsApp");
  });
});
