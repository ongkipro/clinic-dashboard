// Rows 4 and 8: what loadSitus answers for `booking` and `waiting` (no database; the comparison itself is in tests/public/site-waiting.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicSiteDto } from "../../src/modules/public-site/snapshot";

const io = vi.hoisted(() => ({ role: "owner", view: null as unknown, preview: null as unknown, live: null as unknown, canSend: true, treatments: 1, previews: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/org/context/context", () => ({ renderedContext: () => ({}) }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: { actingRole: io.role } } }) }));
vi.mock("../../src/modules/public-site/hosts", () => ({ boundMainName: async () => null, mainOrigin: () => null }));
vi.mock("../../src/modules/public-site/booking/open", () => ({ codeRouteOpen: () => io.canSend, onlineBookingOpen: async () => io.canSend }));
vi.mock("../../src/modules/public-site/booking/db", () => ({ getPublicBookingCatalog: async () => ({ state: "open", treatments: Array(io.treatments).fill({}) }) }));
vi.mock("../../src/modules/public-site", async () => ({
  ...(await vi.importActual<object>("../../src/modules/public-site/snapshot")),
  ...(await vi.importActual<object>("../../src/modules/public-site/waiting")),
  getSiteAdminView: async () => io.view,
  previewPublicSite: async () => { io.previews++; return io.preview; },
  resolvePublicSiteBySlug: async () => io.live,
}));
const { loadSitus } = await import("../../src/app/(app)/situs/data");

const branch = (slug: string) => ({ slug, name: slug, city: "Bandung", timezone: "Asia/Jakarta", address: null, mapUrl: null, whatsapp: null, hours: [], closures: [] });
const dto = (over: Record<string, unknown> = {}) => ({
  brand: "Klinik Uji", slug: "klinik-uji", accent: null, heroPhoto: null, logo: null, oneLine: null, sections: { treatments: true, branches: true, doctors: false },
  branches: [branch("dago")], treatments: [], doctors: [], legalPages: {}, builtAt: "2026-12-20T00:00:00Z", ...over,
}) as unknown as PublicSiteDto;
const view = (site: Record<string, unknown> = {}, services: { published: boolean; bookable: boolean }[] = []) => ({
  site: { slug: "klinik-uji", state: "published", showTreatments: true, counselApprovalId: "e1", ...site }, counselGateOpen: true, currentCounselApprovalId: "e1", recentVersions: [],
  branches: [{ slug: "dago", inPublishWindow: true }, { slug: "lama", inPublishWindow: false }],
  services: services.map((s) => ({ onlineBookable: s.bookable, webField: { published: s.published } })),
});
const load = async () => { const d = await loadSitus(); if (d.kind !== "ok") throw new Error(d.kind); return d; };

beforeEach(() => { Object.assign(io, { role: "owner", view: view(), preview: { dto: dto(), left: [] }, live: { state: "published", dto: dto() }, canSend: true, treatments: 1, previews: 0 }); });

describe("loadSitus", () => {
  it("booking: the first cause that holds, in the order no_code, hidden, no_service", async () => {
    const none = [{ published: true, bookable: false }, { published: false, bookable: true }];
    io.view = view({ showTreatments: false }, none);
    expect((await load()).booking).toBe("hidden");
    io.canSend = false;
    expect((await load()).booking).toBe("no_code");
    io.canSend = true;
    io.view = view({}, none);
    expect((await load()).booking).toBe("no_service");
    io.view = view({}, [...none, { published: true, bookable: true }]);
    expect((await load()).booking).toBe("open");
  });

  it("booking: a site online on which nothing can be booked is not open", async () => {
    io.treatments = 0;
    expect((await load()).booking).toBe("no_page");
    io.view = view({}, [{ published: true, bookable: true }]); // marked, but its text waits for a review or no branch offers it
    expect((await load()).booking).toBe("no_page");
    io.view = view({ state: "draft" });
    expect((await load()).booking).toBe("open");
  });

  it("waiting: nothing when saved and live agree, also for a branch outside its window; the changed part otherwise", async () => {
    expect((await load()).waiting).toEqual([]);
    io.preview = { dto: dto({ branches: [branch("dago"), branch("lama")] }), left: [] };
    expect((await load()).waiting).toEqual([]);
    io.preview = { dto: dto({ oneLine: "Baru.", legalPages: { x: 1 } }), left: ["Facial"] };
    expect((await load()).waiting).toEqual(["Identitas", "Perawatan", "Kebijakan"]);
  });

  it("a treatment that waits for its review is no waiting change while the clinic hides its Perawatan page", async () => {
    const sections = { treatments: false, branches: true, doctors: false };
    io.view = view({ showTreatments: false });
    io.preview = { dto: dto({ sections }), left: ["Facial"] };
    io.live = { state: "published", dto: dto({ sections }) };
    expect((await load()).waiting).toEqual([]);
  });

  it("asks for no comparison for the facility head or a draft", async () => {
    io.role = "facility_head";
    await load();
    io.role = "owner";
    io.view = view({ state: "draft" });
    expect((await load()).waiting).toEqual([]);
    expect(io.previews).toBe(0);
  });
});
