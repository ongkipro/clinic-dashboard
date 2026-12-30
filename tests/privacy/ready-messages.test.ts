// The ready messages (q-privacy-7, -8, -9, -12, -13, -14): what the clinic knows is filled in, what it does not know stays a visible blank, and no message
// carries clinical content, a store word or a dash that reads like a machine. The breach letters print no draft mark.
import { ACTIVITIES, contactKeep, PERIODS } from "../../src/app/(app)/privasi/kebijakan/text";
import { OUTCOME_BASES, RESTRICTION_PURPOSE_LABEL } from "../../src/modules/privacy/requests/requests";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import * as M from "../../src/lib/ready-messages";
import { consentTextStarter } from "../../src/modules/privacy/consent-text-starters";
import { DEFAULT_LEGAL_TEMPLATES, KEEP_ON_REQUEST, renderLegalTemplate } from "../../src/modules/public-site/legal-templates";
import { promoWarnings } from "../../src/modules/public-site/rules/promo-message";
import { hasStopLine, withStopLine } from "../../src/modules/public-site/rules/promotion";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
const f = { clinic: "Klinik Sintetis", contact: "WhatsApp +62 811-0000-0001" };
const D = new Date("2026-12-24T17:30:00Z"); // 25 December in Jakarta

describe("ready messages", () => {
  it("dates are Jakarta dates, and the clearing messages name the period, the day and the contact", () => {
    expect(M.clearingBefore(f, 18, D)).toContain("sudah 18 bulan tidak ada kontak, data itu akan kami hapus pada 25 Desember 2026");
    expect(M.clearingAfter(f, D)).toContain("sudah kami hapus pada 25 Desember 2026");
    expect(M.clearingAsked(f, new Date("2026-12-20T03:00:00Z"), D)).toContain("permintaan Anda pada 20 Desember 2026");
    for (const t of [M.stopReply(f), M.leadReply(f, "Instagram", null), M.adultText(f, "Sari"), M.demoBefore("Klinik A", D), M.demoAfter(D)]) expect(t).not.toMatch(/undefined|null|\{|—/);
  });
  it("the first answer names the source and offers a way out; the privacy link only when the site is there", () => {
    expect(M.leadReply(f, "Instagram", "https://booking.test/klinik/kebijakan-privasi")).toContain("Cara kami menjaga data: https://booking.test/klinik/kebijakan-privasi.");
    expect(M.leadReply(f, "Instagram", null)).not.toContain("Cara kami menjaga data");
    expect(M.leadReply(f, "Instagram", null)).toMatch(/dari Instagram.*balas BERHENTI\.$/);
  });
  it("ten replies to a request: an unknown value stays a visible blank, never an empty place", () => {
    const keys = Object.keys(M.REQUEST_REPLIES) as M.ReplyKey[];
    expect(keys).toHaveLength(10);
    for (const k of keys) expect(M.requestReply(k, {}), k).not.toMatch(/undefined|null|—|diagnosis|alergi/);
    expect(M.requestReply("copy", {})).toContain("[isi: tanggal]");
    expect(M.requestReply("copy", { ready: "5 Januari 2027", branch: "Cabang Kemang" })).toBe("Permintaan salinan Anda sudah kami periksa. Salinan siap pada 5 Januari 2027 dan dapat diambil di Cabang Kemang dengan kartu identitas.");
  });
  it("a branch named after the clinic is not said twice", () => {
    const text = (branch: string | null) => M.billText({ ...f, bookingLink: null } as never, { name: "Sari", branch, booking: null }, { number: "INV-1", owed: 10_000 });
    expect(text("Klinik Sintetis Kemang")).toMatch(/^Halo Sari, ini Klinik Sintetis Kemang\./);
    expect(text("Kemang")).toMatch(/^Halo Sari, ini Klinik Sintetis Kemang\./);
    expect(text(null)).toMatch(/^Halo Sari, ini Klinik Sintetis\./);
  });
  it("debtText names open amount, bill numbers and agreed date, never clinical content or em dashes", () => {
    const p = { name: "Sari", branch: "Kemang", booking: null };
    const two = M.debtText(f, p, { numbers: ["INV-1", "INV-2"], owed: 400_000, on: "25 Desember 2026", more: true });
    expect(two).toBe("Halo Sari, ini Klinik Sintetis Kemang. Sisa pembayaran Anda Rp400.000 untuk tagihan INV-1 dan INV-2. Cicilan terdekat yang disepakati 25 Desember 2026. Pembayaran bisa dilakukan di kasir. Pertanyaan: WhatsApp +62 811-0000-0001.");
    const one = M.debtText(f, p, { numbers: ["INV-1"], owed: 250_000, on: "25 Desember 2026", more: false });
    expect(one).toBe("Halo Sari, ini Klinik Sintetis Kemang. Sisa pembayaran Anda Rp250.000 untuk tagihan INV-1. Tanggal bayar yang disepakati 25 Desember 2026. Pembayaran bisa dilakukan di kasir. Pertanyaan: WhatsApp +62 811-0000-0001.");
    const none = M.debtText(f, p, { numbers: [], owed: 150_000, on: null, more: false });
    expect(none).toBe("Halo Sari, ini Klinik Sintetis Kemang. Sisa pembayaran Anda Rp150.000. Pembayaran bisa dilakukan di kasir. Pertanyaan: WhatsApp +62 811-0000-0001.");
    const noDate = M.debtText(f, p, { numbers: ["INV-3"], owed: 300_000, on: null, more: true });
    expect(noDate).toBe("Halo Sari, ini Klinik Sintetis Kemang. Sisa pembayaran Anda Rp300.000 untuk tagihan INV-3. Pembayaran bisa dilakukan di kasir. Pertanyaan: WhatsApp +62 811-0000-0001.");
    for (const t of [two, one, none, noDate]) expect(t).not.toMatch(/undefined|null|—/);
  });
  it("the likely reply stands first for each right", () => {
    const at = (right: string, verified = true, closed = false) => M.repliesFor({ right, verified, closed })[0];
    expect([at("access", false), at("access"), at("correction"), at("consent_withdrawal"), at("erasure"), at("restriction")]).toEqual(["received", "copy", "corrected", "withdrawn", "partly", "restricted"]);
    expect(M.repliesFor({ right: "access", verified: true, closed: true })).not.toContain("received");
  });
  it("a closed request gets the words of its own result: a refusal text only for a refusal, with a reason that reads in the sentence", () => {
    const closed = (right: string, outcome: string) => M.repliesFor({ right, verified: true, closed: true, outcome });
    expect(closed("correction", "refused")).toEqual(["refused"]);
    expect(closed("access", "partially_fulfilled")).toEqual(["some"]);
    expect(closed("erasure", "partially_fulfilled")).toEqual(["partly", "withdrawn"]);
    for (const right of ["access", "correction", "consent_withdrawal", "restriction"]) expect(closed(right, "fulfilled"), right).not.toContain("refused");
    expect(closed("access", "withdrawn")).toEqual([]);
    expect(M.requestReply("refused", { reason: M.REFUSED_BECAUSE.refused_no_matching_data, contact: "0811" })).toMatch(/karena kami tidak menemukan data yang Anda maksud\. Bila/);
    for (const code of OUTCOME_BASES.filter((b) => b.startsWith("refused_") && b !== "refused_demographic_edit_unavailable")) expect(M.REFUSED_BECAUSE[code], code).toBeTruthy();
  });
});

describe("texts and promotion", () => {
  it("the starting texts take the clinic's name, number and system provider", () => {
    const facts = { clinic: "Klinik Sintetis", contact: "WhatsApp 0811", vendor: "PT Sistem Sintetis" };
    expect(consentTextStarter("care_notice", facts)).toContain("Klinik Sintetis memakai data diri dan data kesehatan saya");
    expect(consentTextStarter("marketing_wa", facts)).toContain("disediakan PT Sistem Sintetis");
    expect(consentTextStarter("care_notice", facts)).not.toContain("[isi:");
    // the picture, the places and the last day are recorded for each picture (CF-11), so the text for every patient names them and leaves no blank
    expect(consentTextStarter("publication", facts)).toMatch(/Untuk setiap gambar[^]*tempat lain yang saya izinkan[^]*tanggal izinnya berakhir/);
    expect(consentTextStarter("publication", facts)).not.toContain("[isi:");
  });
  it("the privacy page promises a period only when the clinic's own rule is in force", () => {
    const vars = { "klinik.nama": "N", "klinik.alamat": "A", "klinik.kontak": "0811234567", "klinik.email": "E", "vendor.nama": "V" };
    const page = (keep?: string) => renderLegalTemplate(DEFAULT_LEGAL_TEMPLATES["kebijakan-privasi"], { ...vars, "klinik.masa_kontak": keep });
    expect(page("24 bulan sejak kontak terakhir")).toContain("belum pernah menjadi pasien: 24 bulan sejak kontak terakhir.");
    for (const none of [undefined, ""]) expect(page(none)).toContain(`belum pernah menjadi pasien: ${KEEP_ON_REQUEST}.`);
  });
  it("a campaign warns on discount and promise words and on a missing way to stop, and never blocks", () => {
    expect(promoWarnings("Diskon 20% untuk facial")).toEqual(expect.arrayContaining([expect.stringMatching(/Diskon/i), expect.stringContaining("untuk berhenti")]));
    expect(promoWarnings(withStopLine("Jadwal dokter bulan ini sudah tersedia."))).toEqual([]);
    expect(hasStopLine(withStopLine("Halo"))).toBe(true);
    expect(withStopLine("Balas STOP untuk berhenti")).toBe("Balas STOP untuk berhenti");
    expect(withStopLine("Ketik “STOP” bila tidak mau")).toBe("Ketik “STOP” bila tidak mau");
    // the bare word is not an instruction, and it hides no claim in its line
    for (const body of ["Stop jerawat dengan promo perawatan terbaik, dijamin permanen!", "Jangan berhenti merawat kulit Anda."]) expect(withStopLine(body), body).toContain("Balas BERHENTI");
    expect(promoWarnings(withStopLine("Stop jerawat dengan promo perawatan terbaik!")).join()).toMatch(/terbaik/i);
    expect(promoWarnings("Halo. Balas STOP agar tidak menerima promo terbaik kami").join()).toMatch(/terbaik/i);
  });
});

describe("the breach letters (C14a, C14b)", () => {
  it("the patient's letter says what to do, prints no draft mark and names nobody who checked it", async () => {
    const { BreachLetter } = await import("../../src/app/(app)/privasi/kebocoran/[id]/surat/letter");
    const html = renderToStaticMarkup(createElement(BreachLetter, { legal: "PT Sintetis", clinic: "Klinik Sintetis", address: "Jl. Uji 1", by: "Rani", at: "24 Des 2026", today: "24 Desember 2026", aware: "24 Desember 2026 pukul 10.00 WIB",
      data: "nomor HP", how: "Laptop hilang", affected: "12 orang", officer: "Rani", contact: "WhatsApp 0811" }));
    const paper = html.slice(html.indexOf('data-print="a4"'));
    for (const x of ["Pada 24 Desember 2026 pukul 10.00 WIB kami mengetahui", "Yang dapat Anda lakukan", "Jangan memberikan kode OTP", "Petugas Pelindungan Data Klinik Sintetis"]) expect(paper).toContain(x);
    expect(paper).not.toMatch(/Draf|penasihat hukum|advokat|undefined/);
  });
});

describe("the retention paper (/privasi/kebijakan)", () => {
  const cells = (months: number | null) => [...PERIODS, ...ACTIVITIES].map((x) => contactKeep(x.keep, months));
  it("prints the clinic's own period for people who are no patient, and promises no number without one", () => {
    expect(cells(12).filter((c) => c.includes("12 bulan sejak kontak terakhir"))).toHaveLength(3);
    expect(cells(null).filter((c) => c.includes("belum ditetapkan klinik"))).toHaveLength(3);
    expect([...cells(12), ...cells(null)].join(" ")).not.toMatch(/24 bulan|sementara|[{}]/);
  });
  it("names no testimonials (Permenkes 1787/2010 Pasal 5)", () => {
    expect([...PERIODS.map((p) => p.data), ...Object.values(RESTRICTION_PURPOSE_LABEL)].join(" ")).not.toMatch(/testimoni/i);
  });
});
