// Row 8 (G6): pure waitingParts comparison between saved preview and live published snapshot (no database).
import { describe, expect, it } from "vitest";
import type { PublicSiteDto } from "../../src/modules/public-site/snapshot";
import { waitingParts } from "../../src/modules/public-site/waiting";

const legal = Object.fromEntries(
  (["kebijakan-privasi", "syarat-ketentuan", "kebijakan-pembatalan"] as const).map((kind) => [
    kind,
    { kind, version: 1, templateSha256: "a".repeat(64), body: `Isi ${kind}.` },
  ]),
) as PublicSiteDto["legalPages"];

const base = (over: Partial<PublicSiteDto> = {}): PublicSiteDto => ({
  brand: "Klinik Uji",
  slug: "klinik-uji",
  accent: "#0A6E86",
  heroPhoto: null,
  logo: null,
  oneLine: "Perawatan kulit.",
  sections: { treatments: true, branches: true, doctors: false },
  branches: [
    { slug: "dago", name: "Dago", city: "Bandung", timezone: "Asia/Jakarta", address: "Jl. Dago 1", mapUrl: null, whatsapp: "6281234567890", hours: [{ weekday: 1, opens: "09:00", closes: "17:00" }], closures: [] },
    { slug: "kemang", name: "Kemang", city: "Jakarta", timezone: "Asia/Jakarta", address: "Jl. Kemang 2", mapUrl: null, whatsapp: "6281234567891", hours: [], closures: [] },
  ],
  treatments: [
    {
      slug: "facial", name: "Facial", category: "facial", purpose: "Membersihkan pori.", performedBy: "Dokter",
      duration: "45 menit", downtime: null, sessions: null, contraindications: null, heroPhoto: null, heroAlt: null, caption: null,
      tariff: { kind: "consultation", text: "Harga dijelaskan saat konsultasi" }, bookable: true, branchSlugs: ["dago", "kemang"],
      branchTariffs: [
        { branchSlug: "dago", tariff: { kind: "consultation", text: "Harga dijelaskan saat konsultasi" } },
        { branchSlug: "kemang", tariff: { kind: "consultation", text: "Harga dijelaskan saat konsultasi" } },
      ],
    },
  ],
  doctors: [],
  legalPages: legal,
  builtAt: "2026-12-20T00:00:00Z",
  ...over,
});

describe("waitingParts (Row 8 / G6)", () => {
  it("reports nothing for identical copies, null vs missing keys, reordered arrays/keys, closures, accent, doctors, slug, and builtAt", () => {
    const live = base();
    const withoutLogo = { ...live } as Record<string, unknown>;
    delete withoutLogo.logo;
    expect(waitingParts(live, withoutLogo as unknown as PublicSiteDto)).toEqual([]);

    const saved = base({
      slug: "other-slug",
      accent: "#FF0000",
      builtAt: "2026-12-30T12:00:00Z",
      doctors: [{ slug: "dr-x" }] as unknown as PublicSiteDto["doctors"],
      sections: { doctors: false, branches: true, treatments: true },
      branches: [
        { ...live.branches[1], closures: [{ date: "2026-12-31", opens: null, closes: null }] },
        live.branches[0],
      ],
      treatments: [{
        ...live.treatments[0],
        branchSlugs: ["kemang", "dago"],
        branchTariffs: [live.treatments[0].branchTariffs[1], live.treatments[0].branchTariffs[0]],
      }],
    });
    expect(waitingParts(saved, live)).toEqual([]);
  });

  it("reports each changed section in canonical order: Identitas, Data Cabang, Perawatan, Kebijakan", () => {
    const live = base();
    expect(waitingParts(base({ oneLine: "Baru." }), live)).toEqual(["Identitas"]);
    expect(waitingParts(base({ logo: `/media/public/klinik-uji/${"b".repeat(64)}.png` }), live)).toEqual(["Identitas"]);
    expect(waitingParts(base({ branches: [{ ...live.branches[0], address: "Jl. Baru 9" }, live.branches[1]] }), live)).toEqual(["Data Cabang"]);
    expect(waitingParts(base({ treatments: [{ ...live.treatments[0], purpose: "Tujuan baru." }] }), live)).toEqual(["Perawatan"]);
    expect(waitingParts(base({
      legalPages: { ...legal, "kebijakan-privasi": { ...legal["kebijakan-privasi"], body: "Isi baru." } },
    }), live)).toEqual(["Kebijakan"]);
    expect(waitingParts(base({
      brand: "Baru",
      branches: [{ ...live.branches[0], name: "Baru" }, live.branches[1]],
      treatments: [],
      legalPages: { ...legal, "syarat-ketentuan": { ...legal["syarat-ketentuan"], version: 2 } },
    }), live)).toEqual(["Identitas", "Data Cabang", "Perawatan", "Kebijakan"]);
  });
});
