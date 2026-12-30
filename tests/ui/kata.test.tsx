// Wave 39 lane kata: pure / renderToStaticMarkup tests without a database (rows 2, 3, 4, 5, 6, 7, 8).
import { readFileSync } from "node:fs";
import { createElement as el } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), connection: async () => {} }));
vi.mock("../../src/modules/org/context/store", async (real) => ({ ...(await real<object>()), appPool: async () => ({}) }));
vi.mock("../../src/lib/icons/app.svg", () => ({ default: { src: "/app.svg", width: 64, height: 64 } }));
vi.spyOn(console, "error").mockImplementation(() => {});

import { EntryFrame } from "../../src/app/(auth)/entry-frame";
import KlinikMuAjukanDemo from "../../src/app/klinikmu/ajukan-demo/page";
import { SentCard } from "../../src/app/klinikmu/ajukan-demo/demo-form";
import KlinikMuStart from "../../src/app/klinikmu/cara-mulai/page";
import { Jadwal } from "../../src/app/klinikmu/fitur/_jadwal";
import { Rekam } from "../../src/app/klinikmu/fitur/_rekam";
import { otpSender } from "../../src/modules/public-site/booking/model";
import { siteLinks } from "../../src/modules/public-site/links";
import { normalizeLook } from "../../src/modules/public-site/look";
import { buildPage, type SiteInput } from "../../src/modules/public-site/pages";
import type { PublicBranchDto, PublicSiteDto, PublicTreatmentDto } from "../../src/modules/public-site/snapshot";

const branch = (slug: string): PublicBranchDto => ({
  slug, name: `Cabang ${slug}`, city: "Bandung", timezone: "Asia/Jakarta", address: `Jl. ${slug} No. 1, Bandung`, mapUrl: "https://maps.test/x",
  whatsapp: "6281234567890", hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: "09:00", closes: "18:00" })), closures: [],
}) as unknown as PublicBranchDto;

const treatment = (slug: string): PublicTreatmentDto => {
  const tariff = { kind: "consult", text: "Harga dijelaskan saat konsultasi" };
  return {
    slug, name: `Perawatan ${slug}`, category: "facial", purpose: "Membersihkan pori.", performedBy: "Dokter", duration: "45 menit",
    downtime: null, sessions: null, contraindications: "Infeksi aktif di wajah.", bookable: true, heroPhoto: null, heroAlt: null, caption: null,
    branchSlugs: ["dago"], branchTariffs: [{ branchSlug: "dago", tariff }], tariff,
  } as unknown as PublicTreatmentDto;
};

const legal = Object.fromEntries(["kebijakan-privasi", "syarat-ketentuan", "kebijakan-pembatalan"].map((kind) => [kind, { kind, version: 1, templateSha256: "", body: "Isi." }]));

const siteInput = (): SiteInput => ({
  dto: {
    brand: "Klinik Senja", slug: "senja", accent: null, heroPhoto: null, logo: null, oneLine: "Perawatan kulit.",
    builtAt: "2026-12-20T00:00:00Z", legalPages: legal, doctors: [],
    sections: { treatments: true, branches: true, doctors: true }, branches: [branch("dago")], treatments: [treatment("facial")],
  } as unknown as PublicSiteDto,
  look: normalizeLook(null),
  licences: {},
  doctors: [],
  links: siteLinks(),
  bookingOpen: true,
  now: new Date("2026-12-25T03:00:00Z"),
});

describe("wave 39 lane kata", () => {
  it("row 2: booking OTP sender names KlinikMu on steps 3 and 4", () => {
    expect(otpSender("Klinik A")).toBe("Kode dikirim lewat WhatsApp dari KlinikMu, sistem yang dipakai Klinik A.");
    expect(otpSender("Klinik A", "•••• 7890")).toBe("Kode dikirim lewat WhatsApp ke •••• 7890 dari KlinikMu, sistem yang dipakai Klinik A.");
  });

  it("row 3: /fitur/rekam-medis shows the neutral examination point map instead of a before/after face", () => {
    const html = renderToStaticMarkup(el(Rekam));
    expect(html).toContain("Kanan pasien");
    expect(html.match(/<circle[^>]*r="26"/g)).toHaveLength(3);
    expect(html).not.toContain("Hasil perawatan terlihat");
    expect(html).not.toContain("Perbandingan dua kunjungan");
  });

  it("row 4: /fitur/jadwal-booking quotes the real taken-slot refusal from jadwal/actions.ts", () => {
    const real = "Slot itu baru saja terisi. Pilih slot lain.";
    const html = renderToStaticMarkup(el(Jadwal));
    expect(html).toContain(real);
    expect(html).not.toContain("Jam ini tidak bisa dipilih. Pilih jam lain.");
    expect(readFileSync("src/app/(app)/jadwal/actions.ts", "utf8")).toContain(real);
  });

  it("row 5: /cara-mulai states the real onboarding order and responsibilities", async () => {
    const html = renderToStaticMarkup(await KlinikMuStart());
    const invite = html.indexOf("mengirim undangan akun kepada Owner");
    const agreement = html.indexOf("Perjanjian data");
    const train = html.indexOf("Melatih tim Anda");
    expect(invite).toBeGreaterThan(-1);
    expect(agreement).toBeGreaterThan(invite);
    expect(train).toBeGreaterThan(agreement);
    expect(html).toContain("Kami tidak menerima berkas pasien"); // ATURAN-2 R6: KlinikMu never receives patient files
    for (const old of ["Menyiapkan cabang", "dirapikan bersama kami", "merapikan berkas", "Langsung bisa dipilih", "tidak perlu dikirim kepada kami"]) {
      expect(html).not.toContain(old);
    }
  });

  it("row 6: Ajukan Demo thank-you card names the WhatsApp number and ?terkirim=1 links back to an empty form", async () => {
    const card = renderToStaticMarkup(el(SentCard, { number: "+6281234567890", scene: null }));
    const cardText = card.replace(/<[^>]+>/g, " ");
    expect(card).toContain("+62 812-3456-7890");
    expect(card).toContain("Perbaiki Nomor");
    expect(card).not.toContain("<form");
    expect(cardText).not.toMatch(/\d+\s*(?:jam|hari|menit|minggu)|segera|secepatnya/i);

    const serverThanks = renderToStaticMarkup(await KlinikMuAjukanDemo({ searchParams: Promise.resolve({ terkirim: "1" }) }));
    const thanksMain = (/<main[\s\S]*?<\/main>/.exec(serverThanks)?.[0] ?? serverThanks).replace(/<[^>]+>/g, " ");
    expect(serverThanks).toContain("Kami menghubungi nomor WhatsApp yang Anda tulis di formulir. Bila nomor itu mungkin salah, kirim formulirnya sekali lagi dengan nomor yang benar.");
    expect(serverThanks).toMatch(/<a[^>]*href="\/ajukan-demo"[^>]*>Isi Formulir Lagi<\/a>/);
    expect(serverThanks).not.toContain("<form");
    expect(thanksMain).not.toMatch(/\d+\s*(?:jam|hari|menit|minggu)|segera|secepatnya/i);
  });

  it("row 7: EntryFrame uses app.svg on app without clinic, clinic initials without logo, and shield (no img) on vendor", () => {
    const appPlain = renderToStaticMarkup(el(EntryFrame, { surface: "app", scene: null, title: "Masuk", children: null }));
    expect(appPlain).toContain('src="/app.svg"');
    expect(appPlain).not.toContain("markIcon");

    const clinicNoLogo = renderToStaticMarkup(el(EntryFrame, {
      surface: "app",
      clinic: { name: "Klinik Cantik", accent: null, logo: null },
      scene: null,
      title: "Masuk",
      children: null,
    }));
    expect(clinicNoLogo).toContain(">CA</span>");
    expect(clinicNoLogo).toContain("markIcon");
    expect(clinicNoLogo).not.toContain('src="/app.svg"');
    expect(clinicNoLogo).not.toContain("<svg");

    const vendor = renderToStaticMarkup(el(EntryFrame, { surface: "vendor", scene: null, title: "Masuk", children: null }));
    expect(vendor).toContain("markIcon");
    expect(vendor).not.toContain("<img");
  });

  it("row 8: clinic home booking steps list all four required fields including jenis kelamin", () => {
    const page = buildPage(siteInput(), { page: "home" });
    expect(page?.page).toBe("home");
    if (page?.page !== "home") throw new Error("unreachable");
    expect(page.steps[1].text).toBe("Nama, nomor WhatsApp, tanggal lahir, dan jenis kelamin.");
  });
});
