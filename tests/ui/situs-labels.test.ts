// Situs Klinik: how far a treatment's text is, what keeps the site offline and for whom it is a link, the promo table's facts, and the
// treatment form: no invented performer, photo words only where something is stored, and stored values are never dropped by a save.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/app/(app)/situs/actions", () => ({
  approveWebReviewAction: vi.fn(), publishSiteAction: vi.fn(), removeSiteMediaAction: vi.fn(), saveSiteSettingsAction: vi.fn(), saveWebFieldAction: vi.fn(), unpublishSiteAction: vi.fn(), uploadSiteMediaAction: vi.fn(),
}));
const { blockers, offline, textState } = await import("../../src/app/(app)/situs/labels");
const { promoFacts } = await import("../../src/app/(app)/situs/promo/labels");
const { PublishControls, ServiceReview, ServiceWebForm, SiteSettingsForm } = await import("../../src/app/(app)/situs/forms");
const { SiteMediaForms } = await import("../../src/app/(app)/situs/media-form");

const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: null } as never;
const SHA = "a".repeat(64);
type Web = NonNullable<import("../../src/modules/public-site").AdminServiceWebRow["webField"]>;
const field: Web = {
  publicSlug: "facial", published: true, publishPrice: false, purpose: "Membersihkan pori.", performedBy: "Dokter", downtime: null, sessions: null, intervalDays: null,
  priceNote: null, heroPhoto: null, heroAlt: null, caption: null, clinicalReviewedVersion: 2, clinicalReviewedArtifactSha: SHA, clinicalReviewedAt: null,
  currentArtifactSha: SHA, clinicalReviewCurrent: true,
};
const service = (webField: Partial<Web> | null) => ({
  itemId: "00000000-0000-7000-8000-0000000000c1", code: "FAC-1", name: "Facial", category: null, activeVersion: 2, onlineBookable: true, contraindications: null, durationMin: 45,
  webField: webField && { ...field, ...webField },
}) as Parameters<typeof textState>[0];

describe("status of a treatment's text", () => {
  it("is reviewed only for this text and this catalogue version", () => {
    expect(textState(service(null))).toBe("belum");
    expect(textState(service({}))).toBe("ditinjau");
    expect(textState(service({ clinicalReviewCurrent: false }))).toBe("menunggu");
    expect(textState(service({ clinicalReviewedVersion: 1 }))).toBe("menunggu");
    expect(textState(service({ clinicalReviewedVersion: null, clinicalReviewCurrent: false, published: false }))).toBe("draf"); // nobody asked for a check yet
    expect(textState(service({ currentArtifactSha: "b".repeat(64) }))).toBe("menunggu");
  });
});

describe("what keeps the site offline", () => {
  const site = { slug: "x" } as never;
  it("lists every reason, with a link only for a role that can open the page", () => {
    const view = { site: null, counselGateOpen: false, branches: [] };
    expect(blockers(view, "owner").map((b) => b.href)).toEqual(["/situs", "/kepatuhan/public_site_counsel", "/pengaturan/cabang"]);
    // Admin Pusat reads the register but cannot activate a text of this area (compliance_may_act)
    expect(blockers(view, "admin_pusat").map((b) => b.href)).toEqual(["/situs", undefined, "/pengaturan/cabang"]);
    expect(blockers(view, "marketing").map((b) => b.href)).toEqual(["/situs", undefined, undefined]);
    expect(blockers(view, "facility_head").map((b) => b.href)).toEqual([undefined, undefined, undefined]);
    for (const role of ["owner", "admin_pusat", "marketing", "facility_head"]) for (const b of blockers(view, role)) expect(Boolean(b.link) !== Boolean(b.who), `${role} ${b.text}`).toBe(true);
  });
  it("is empty when nothing blocks, and then the publish button is there", () => {
    expect(blockers({ site, counselGateOpen: true, branches: [{ inPublishWindow: true }] as never }, "owner")).toEqual([]);
    const at = (blocked: boolean, state: "draft" | "published") => renderToStaticMarkup(createElement(PublishControls, { ctx, state, address: "https://x.klinik.test", blocked, offline: null, last: null }));
    expect(at(false, "draft")).toContain("Terbitkan Situs");
    expect(at(true, "draft")).not.toContain("<button");
    expect(at(true, "published")).toContain("Turunkan Situs"); // a live site can always be taken down
  });
});

describe("a published site patients cannot open", () => {
  const view = (o: object) => ({ site: { state: "published", counselApprovalId: "old" }, counselGateOpen: true, currentCounselApprovalId: "old", branches: [{ inPublishWindow: true }], ...o }) as Parameters<typeof offline>[0];
  it("follows the public reader: a live branch and the opinion it was published under", () => {
    expect(offline(view({}))).toBeNull();
    expect(offline(view({ counselGateOpen: false, currentCounselApprovalId: null }))).toBe("blocked");
    expect(offline(view({ branches: [{ inPublishWindow: false }] }))).toBe("blocked");
    expect(offline(view({ currentCounselApprovalId: "new" }))).toBe("renewed");
    expect(offline(view({ site: { state: "draft" }, counselGateOpen: false }))).toBeNull();
  });
  it("never says the site is on air then; Buka Situs shows only when live, not offline, with address", () => {
    const at = (o: "blocked" | "renewed" | null, state: "draft" | "published" = "published", address: string | null = "https://x.klinik.test") =>
      renderToStaticMarkup(createElement(PublishControls, { ctx, state, address, blocked: o === "blocked", offline: o, last: null }));
    expect(at(null)).toContain("sedang tayang di x.klinik.test");
    expect(at(null)).toContain('href="https://x.klinik.test"');
    expect(at(null)).toContain("Buka Situs");
    expect(at(null, "draft")).not.toContain("Buka Situs");
    expect(at(null, "published", null)).not.toContain("Buka Situs");
    for (const o of ["blocked", "renewed"] as const) {
      expect(at(o)).not.toContain("sedang tayang");
      expect(at(o)).not.toContain("Buka Situs");
      expect(at(o)).toContain("tidak bisa dibuka calon pasien");
    }
    expect(at("renewed")).toContain("Terbitkan Versi Baru");
  });
});

describe("the treatment form", () => {
  const form = (w: Partial<Web> | null) => renderToStaticMarkup(createElement(ServiceWebForm, { ctx, service: service(w), tariffAllowed: false }));
  it("leaves the performer empty and hides the photo words when nothing is stored", () => {
    const out = form(null);
    expect(out).toMatch(/name="performedBy"[^>]*value=""|value=""[^>]*name="performedBy"/);
    expect(out).not.toContain('name="heroAlt"');
    expect(out).not.toContain('name="caption"');
  });
  it("posts a stored photo again and asks its words; the words of a photo that is not there are not asked", () => {
    const out = form({ heroPhoto: `/media/public/klinik-a/${"c".repeat(64)}.webp`, caption: "Ruang Kemang" });
    expect(out).toMatch(/type="hidden" name="heroPhoto" value="\/media\/public\/klinik-a\/c{64}\.webp"/);
    expect(out).toContain('value="Ruang Kemang"');
    expect(out).toMatch(/name="heroAlt"[^>]*required|required[^>]*name="heroAlt"/);
    expect(out).toContain(`/situs/pratinjau/berkas/${"c".repeat(64)}.webp`);
    expect(form({ caption: "Ruang Kemang" })).not.toContain('name="heroAlt"'); // saving empties words without a photo
  });
  it("a text with refused words names them and cannot be approved", () => {
    const s = service({});
    const out = renderToStaticMarkup(createElement(ServiceReview, { words: ['Tujuan tindakan: "dijamin" (janji atau jaminan hasil)'], ctx, service: s, webField: s.webField!, reviewed: false, primary: true }));
    expect(out).toContain("dijamin");
    expect(out).not.toContain("<button");
  });
  it("the review posts the version and fingerprint of the text it shows, and offers no button once reviewed", () => {
    const s = service({});
    const at = (reviewed: boolean) => renderToStaticMarkup(createElement(ServiceReview, { words: [], ctx, service: s, webField: s.webField!, reviewed, primary: true }));
    expect(at(false)).toMatch(new RegExp(`name="expectedVersion" value="2".*name="expectedArtifactSha" value="${SHA}"`));
    expect(at(true)).not.toContain("<button");
  });
  it("suggests an address from the name, never the catalogue code, and keeps a stored one", () => {
    expect(form(null)).toMatch(/name="publicSlug"[^>]*value="facial"|value="facial"[^>]*name="publicSlug"/);
    expect(form(null)).not.toContain("fac-1");
    expect(form({ publicSlug: "alamat-lama" })).toContain('value="alamat-lama"');
  });
  it("the review names every fact its fingerprint covers, also an interval without a number of sessions, and catalog preparation", () => {
    const s = service({ intervalDays: 14 });
    const out = renderToStaticMarkup(createElement(ServiceReview, { words: [], ctx, service: s, webField: s.webField!, reviewed: false, primary: true }));
    expect(out).toContain("14 hari");
    expect(out).toContain("Petunjuk sebelum tindakan di katalog");
    expect(out).not.toContain("Tidak ada"); // an empty contraindication field is not a statement that there is none
    const withPrep = { ...s, preparation: "Mulai 3 hari sebelumnya. Datang tanpa riasan." };
    const outPrep = renderToStaticMarkup(createElement(ServiceReview, { words: [], ctx, service: withPrep, webField: withPrep.webField!, reviewed: false, primary: true }));
    expect(outPrep).toContain("Mulai 3 hari sebelumnya. Datang tanpa riasan.");
  });
});

describe("promo facts", () => {
  const v = { id: "v", version: 1, valid_from: "2026-12-01", valid_to: "2026-12-31", discount_kind: "rupiah", discount_value: 50000, max_discount: null, item_ids: ["a", "b", "c", "gone"],
    branch_ids: [], per_patient_limit: 1, min_spend: null, pay_method: null, pay_bank: null, birthday_month: false, reserved: 0, consumed: 1, released: 0, discount_given: 50000 };
  const promo = (o: object = {}) => ({ id: "p", code: "MEMBER10", quota: 50, used: 1, active: true, versions: [v], ...o }) as never;
  const names = ["a", "b", "c"].map((id) => ({ id, name: `Layanan ${id}` }));
  it("reads the newest terms; the last day still counts, the day after is ended", () => {
    expect(promoFacts(promo(), names, [], "2026-12-31")).toMatchObject({
      status: { label: "Aktif" }, given: 50000, discount: "Rp50.000", terms: "Paling banyak 1 kali per pasien", items: "Layanan a, Layanan b, dan 2 item lain", where: "Semua cabang", period: "1 Des 2026 – 31 Des 2026",
    });
    expect(promoFacts(promo(), names, [], "2027-01-01").status.label).toBe("Berakhir");
    expect(promoFacts(promo({ active: false }), names, [], "2026-12-31").status.label).toBe("Nonaktif");
  });
});

describe("G4: stored main photo and logo with Ganti and Hapus", () => {
  const hero = `/media/public/klinik-a/${"a".repeat(64)}.webp`;
  const logo = `/media/public/klinik-a/${"b".repeat(64)}.png`;
  it("shows stored hero and logo with Ganti labels and separate Hapus forms; SiteSettingsForm posts no hidden heroPhoto", () => {
    const out = renderToStaticMarkup(createElement(SiteMediaForms, { ctx, heroPhoto: hero, logo }));
    expect(out).toContain(`/situs/pratinjau/berkas/${"a".repeat(64)}.webp`);
    expect(out).toContain('alt="Foto utama sekarang"');
    expect(out).toContain("Ganti Foto Utama");
    expect(out).toContain('aria-label="Hapus Foto Utama"');
    expect(out).toContain(`/situs/pratinjau/berkas/${"b".repeat(64)}.png`);
    expect(out).toContain('alt="Logo sekarang"');
    expect(out).toContain("Ganti Logo");
    expect(out).toContain('aria-label="Hapus Logo"');
    // No nested <form>
    const forms = out.match(/<\/?form\b/g) ?? [];
    let depth = 0;
    for (const tag of forms) {
      depth += tag === "<form" ? 1 : -1;
      expect(depth).toBeLessThanOrEqual(1);
    }
    expect(depth).toBe(0);

    const empty = renderToStaticMarkup(createElement(SiteMediaForms, { ctx, heroPhoto: null, logo: null }));
    expect(empty).not.toContain("Ganti Foto Utama");
    expect(empty).not.toContain("Hapus Foto Utama");

    const settingsHtml = renderToStaticMarkup(createElement(SiteSettingsForm, {
      ctx,
      site: { slug: "klinik-a", brandName: "Klinik A", heroPhoto: hero, logo, state: "draft", firstPublishedAt: null, publishedVersion: null, accentHex: null, oneLine: null, showTreatments: true, showBranches: true, showDoctors: false, tariffListAllowed: false, doctorTitlesAllowed: false, counselApprovalId: null, metaPixelId: null, gaMeasurementId: null },
      suggestedSlug: "klinik-a",
      counselGateOpen: false,
    }));
    expect(settingsHtml).not.toContain('name="heroPhoto"');
  });
});
