import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderPdf } from "../../src/modules/clinical/records/pdf";
import { letterLines, letterPdf, letterSignature, type LetterDetail } from "../../src/modules/documents/documents";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const io = vi.hoisted(() => ({
  data: null as unknown,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: () => {},
  notFound: () => { throw new Error("not-found"); },
  usePathname: () => "/templat/surat",
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/app/(app)/templat/data", () => ({
  loadLetter: async () => io.data,
}));
vi.mock("../../src/app/(app)/templat/forms", () => ({
  LetterBodyForm: () => null,
  SignLetter: () => null,
}));

const { default: SuratDetailPage } = await import("../../src/app/(app)/templat/surat/[id]/page");

const draw = async (node: ReactNode) => {
  const s = await renderToReadableStream(node, { progressiveChunkSize: 1e9 });
  await s.allReady;
  return await new Response(s).text();
};

const baseLetter: LetterDetail = {
  id: U(1),
  visit_id: U(2),
  patient_id: U(3),
  letter_type: "surat_keterangan",
  state: "signed",
  patient_name: "Sari Uji",
  patient_mrn: "RM-000123",
  author_id: U(4),
  author_name: "dr. Ayu Uji",
  template_name: "Surat Keterangan Istirahat",
  created_at: "2026-12-28T03:00:00Z",
  signed_at: "2026-12-28T03:15:00Z",
  version: 1,
  branch_name: "Kemang",
  timezone: "Asia/Jakarta",
  updated_at: "2026-12-28T03:15:00Z",
  own: true,
  body: "PT Klinik Uji\nPasien memerlukan istirahat.\nKembali kontrol 3 hari lagi.",
  correctable_direct: true,
  pending_correction: false,
  versions: [{ id: U(5), version: 1, kind: "original", body: "PT Klinik Uji\nPasien memerlukan istirahat.\nKembali kontrol 3 hari lagi.", reason: null, created_at: "2026-12-28T03:15:00Z", approved: false }],
};

beforeEach(() => {
  io.data = {
    kind: "ok",
    ctx: { tenantId: U(10), actingRole: "doctor", activeBranchId: U(11), staffId: U(4) },
    letter: baseLetter,
    head: { clinic: "Klinik Uji", legal: "PT Klinik Uji", branch: "Kemang", address: "Jl. Kemang Raya 1", phone: "+6281100000999" },
    by: "dr. Ayu Uji",
  };
});

describe("signed letter as a printable clinic sheet", () => {
  it("renders signed letter inside PrintDocument with clinic, branch, phone, body with line breaks, signature, and Cetak Surat button", async () => {
    const html = await draw(h(SuratDetailPage, { params: Promise.resolve({ id: U(1) }) }));
    expect(html).toContain('data-print="a4"');
    expect(html).toContain("Cetak Surat");
    expect(html).toContain("Unduh PDF");
    const start = html.indexOf('data-print="a4"');
    const paper = html.slice(start, html.indexOf("</article>", start));
    expect(paper).toContain("Klinik Uji");
    expect(paper).toContain("Kemang");
    expect(paper).toContain("+62 811-0000-0999");
    expect(paper).toContain("whitespace-pre-wrap");
    expect(paper).toContain("Pasien memerlukan istirahat.\nKembali kontrol 3 hari lagi.");
    expect(paper).toContain("Ditandatangani secara elektronik oleh dr. Ayu Uji");
    expect(paper).not.toContain("<p>PT Klinik Uji</p>");
  });

  it("shows muted phone hint below the sheet when branch phone is missing", async () => {
    (io.data as { head: { phone: string | null } }).head = { clinic: "Klinik Uji", legal: "PT Klinik Uji", branch: "Kemang", address: "Jl. Kemang Raya 1", phone: null } as never;
    const html = await draw(h(SuratDetailPage, { params: Promise.resolve({ id: U(1) }) }));
    const endPaper = html.indexOf("</article>");
    expect(html.slice(endPaper)).toContain("Nomor telepon cabang belum diisi");
  });

  it("renders no PrintDocument and no Cetak Surat button for a draft letter", async () => {
    (io.data as { letter: LetterDetail }).letter = { ...baseLetter, state: "draft", signed_at: null, versions: [], own: false };
    const html = await draw(h(SuratDetailPage, { params: Promise.resolve({ id: U(1) }) }));
    expect(html).not.toContain("data-print");
    expect(html).not.toContain("Cetak Surat");
  });

  it("letterPdf keeps legacy bytes without head, prepends head before title, and letterLines strips exact line matches only", () => {
    const plain = letterPdf(baseLetter);
    const legacy = renderPdf([
      { text: "SURAT KETERANGAN", bold: true },
      { text: "" },
      { text: baseLetter.body },
      { text: "" },
      { text: letterSignature(baseLetter) },
    ]);
    expect(plain.equals(legacy)).toBe(true);
    const withHead = letterPdf(baseLetter, ["Klinik Uji", "Kemang"]).toString("latin1");
    expect(withHead.indexOf("Klinik Uji")).toBeGreaterThan(-1);
    expect(withHead.indexOf("Klinik Uji")).toBeLessThan(withHead.indexOf("SURAT KETERANGAN"));
    expect(withHead).toContain("Pasien memerlukan istirahat.");

    const head = { clinic: "Klinik Uji", legal: "PT Klinik Uji", branch: "Kemang", address: "Jl. Kemang Raya 1", phone: "+6281100000999" };
    expect(letterLines(head, "PT Klinik Uji\nKemang\nJl. Kemang Raya 1\nIsi")).toEqual({
      clinic: "Klinik Uji", legal: null, branch: null, address: null, phone: "+6281100000999",
    });
    expect(letterLines(head, "PT Klinik Uji\nJl. Kemang Raya 1\nIsi")).toEqual({
      clinic: "Klinik Uji", legal: null, branch: "Kemang", address: null, phone: "+6281100000999",
    });
  });
});
