// Branch phone number on the three patient-facing printable papers: Perawatan di Rumah, Kartu Filler, and Petunjuk Sebelum Tindakan.
import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { beforeEach, describe, expect, it, vi } from "vitest";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const io = vi.hoisted(() => ({
  contact: { address: "Jl. Kemang 1", phone: "+6281100000999" } as { address: string | null; phone: string | null } | null,
  byBranch: {} as Record<string, { address: string | null; phone: string | null } | null>,
  billBranchId: `00000000-0000-4000-8000-${String(2).padStart(12, "0")}`,
  billBranchName: "Kemang",
  billAddress: "Jl. Kemang 1",
  consentBranchId: `00000000-0000-4000-8000-${String(2).padStart(12, "0")}` as string | null,
  activeBranchId: `00000000-0000-4000-8000-${String(2).padStart(12, "0")}` as string | null,
  role: "doctor" as string,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => ({}),
  requestContext: async () => ({
    kind: "ok",
    active: {
      staffName: "dr. Uji",
      clinic: { name: "Klinik Uji" },
      branches: [{ id: U(2), name: "Kemang" }, { id: U(9), name: "Senopati" }],
      context: { tenantId: U(1), actingRole: io.role, activeBranchId: io.activeBranchId, staffId: U(3) },
    },
  }),
}));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: async (_pool: unknown, _ctx: unknown, fn: (db: unknown) => Promise<unknown>) => fn({
    query: async (sql: string) => {
      if (sql.includes("procedure_consents")) return { rows: io.consentBranchId ? [{ branch_id: io.consentBranchId }] : [] };
      return { rows: [] };
    },
  }),
}));
vi.mock("../../src/app/(app)/pemeriksaan/own-read", () => ({
  ownRead: async (label: string, fn?: (db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) => {
    if (label === "branch-contact" && fn) {
      return fn({
        query: async (_sql: string, params?: unknown[]) => {
          const bid = typeof params?.[0] === "string" ? params[0] : "";
          const found = Object.prototype.hasOwnProperty.call(io.byBranch, bid) ? io.byBranch[bid] : io.contact;
          return { rows: found ? [found] : [] };
        },
      });
    }
    if (label === "plan-sheet") {
      return {
        clinic: "Klinik Uji", legal: "PT Klinik Uji", branch: "Kemang", address: "Jl. Kemang 1",
        patient: { name: "Sari Uji", mrn: "RM-000123" }, reader: "dr. Uji", timezone: "Asia/Jakarta", today: "2026-12-28",
        plans: [{ id: U(40), title: "Rencana Jerawat", extra: {}, items: [{ id: U(41), kind: "service", name: "Peeling", qty: 1, done: 0, billed: 0, paid: 0, stage: 1, unit_price: 250000, stopped: false, declined: false }] }],
      };
    }
    return io.contact;
  },
}));
vi.mock("../../src/app/(app)/pasien/[id]/rutinitas-part", () => ({
  loadRoutine: async () => ({
    clinic: "Klinik Uji", legal: "PT Klinik Uji", branch: "Kemang", address: "Jl. Kemang 1",
    patient: { name: "Sari Uji", mrn: "RM-000123" }, reader: "dr. Uji", timezone: "Asia/Jakarta", today: "2026-12-28",
    versions: [{ at: "2026-12-28T03:00:00Z" }], next: null,
    lines: [{ id: U(50), part: "pagi", name: "Sunscreen SPF 50", use: "2 ruas jari", stopped: false, recalled: false, expired: false, notes: [] }],
  }),
}));
vi.mock("../../src/app/(app)/kasir/data", () => ({
  loadBillPrint: async () => ({
    kind: "ok", open: true, clinic: "Klinik Uji", legal: "PT Klinik Uji", address: io.billAddress, tax: null, packages: [], tz: "Asia/Jakarta", by: "Sari FO",
    inv: {
      id: U(60), number: "INV-001", state: "issued", total: 250000, outstanding: 250000, received: 0, taken_off: 0, issued_at: "2026-12-28T03:00:00Z",
      branch: { id: io.billBranchId, name: io.billBranchName }, patient: { name: "Sari Uji", mrn: "RM-000123" }, receipts: [],
      lines: [{ id: U(61), item_id: U(62), name: "Peeling", quantity: 1, unit_price: 250000, line_total: 250000, discount: 0, vat_amount: 0, tax_category: "taxable" }],
    },
  }),
}));
vi.mock("../../src/modules/clinical/consent/refusal", () => ({
  consentDocument: async () => ({
    clinic: "PT Klinik Uji", branch_name: "Kemang", timezone: "Asia/Jakarta", visit_id: U(70), refusal: false,
    version: 1, state: "signed", signer: "patient", guardian_name: null, guardian_relation: null,
    captured_at: "2026-12-28T03:00:00Z", explained_by_name: "dr. Uji", explained_at: "2026-12-28T02:55:00Z",
    witness: false, captured_by_name: "dr. Uji", captured_as: "doctor", superseded_at: null, withdrawn_at: null, withdraw_reason: null,
    patient: { name: "Sari Uji", mrn: "RM-000123" }, reader_name: "dr. Uji", text: "Saya menyetujui tindakan.", withdrawal: null,
  }),
}));
vi.mock("../../src/modules/clinical/consent/consent", () => ({
  consentSignature: async () => Uint8Array.from([137, 80, 78, 71]),
}));
vi.mock("../../src/modules/patients/patients", () => ({
  getPatient: async () => ({ fullName: "Sari Uji" }),
}));
vi.mock("../../src/modules/promo/vouchers", () => ({
  patientVouchers: async () => ({ vouchers: [{ id: U(80), code: "VCR-1", state: "active", branches: ["Kemang", "Senopati"] }] }),
  voucherTerms: () => ["Potongan Rp50.000"],
}));
vi.mock("../../src/app/(app)/ruang/record-sections", () => ({
  loadRecord: async () => ({
    clinic: "Klinik Uji",
    legal: "PT Klinik Uji",
    branch: "Kemang",
    address: "Jl. Kemang 1",
    patient: "Sari Uji",
    mrn: "RM-000123",
    reader: "dr. Uji",
    timezone: "Asia/Jakarta",
    items: [
      {
        execution_id: U(20),
        plan_item_id: U(21),
        name: "Filler Bibir",
        finished_at: "2026-12-28T03:00:00Z",
        performer: "dr. Uji",
        aftercare: "Kompres dingin 10 menit.",
        control: null,
        materials: [],
      },
    ],
  }),
}));
vi.mock("../../src/app/(app)/ruang/intervals", () => ({
  loadIntervals: async () => ({ filler: [U(21)] }),
}));
vi.mock("../../src/app/(app)/jadwal/janji", () => ({
  loadJanji: async () => ({
    kind: "ok",
    day: "2026-12-30",
    today: "2026-12-28",
    a: {
      id: U(30),
      branch: { id: U(2), name: "Kemang", timezone: "Asia/Jakarta" },
      now: new Date("2026-12-28T03:00:00Z"),
      startsAt: new Date("2026-12-30T03:00:00Z"),
      patientName: "Sari Uji",
      patientMrn: "RM-000123",
    },
    before: { clinic: "Klinik Uji", name: "Facial Brightening", days: 1, text: "Hentikan krim malam." },
  }),
}));

const { phoneHint, withPhone } = await import("../../src/app/(app)/ruang/clinic-phone");
const { default: PerawatanPage } = await import("../../src/app/(app)/ruang/[visitId]/perawatan/page");
const { default: KartuFillerPage } = await import("../../src/app/(app)/ruang/[visitId]/kartu-filler/page");
const { default: SebelumPage } = await import("../../src/app/(app)/jadwal/[id]/sebelum/page");
const { default: RencanaPage } = await import("../../src/app/(app)/pasien/[id]/rencana/page");
const { default: RutinitasPage } = await import("../../src/app/(app)/pasien/[id]/rutinitas/page");
const { default: CetakTagihanPage } = await import("../../src/app/(app)/kasir/[invoiceId]/cetak/page");
const { default: DokumenPersetujuanPage } = await import("../../src/app/(app)/persetujuan-tindakan/dokumen/[consentId]/page");
const { default: CetakVoucherPage } = await import("../../src/app/(app)/pasien/[id]/voucher/[voucher]/page");

const draw = async (node: ReactNode) => {
  const s = await renderToReadableStream(node, { progressiveChunkSize: 1e9 });
  await s.allReady;
  return await new Response(s).text();
};
const paperOf = (html: string) => {
  const start = html.indexOf('data-print="a4"');
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf("</article>", start);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
};
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => {
  io.contact = { address: "Jl. Kemang 1", phone: "+6281100000999" };
  io.byBranch = {};
  io.billBranchId = U(2);
  io.billBranchName = "Kemang";
  io.billAddress = "Jl. Kemang 1";
  io.consentBranchId = U(2);
  io.activeBranchId = U(2);
  io.role = "doctor";
});

describe("withPhone and phoneHint (pure)", () => {
  it("joins address and formatted phone and omits missing parts", () => {
    expect(withPhone("Jl. Kemang 1", "+6281100000999")).toBe("Jl. Kemang 1 · Telepon atau WhatsApp: +62 811-0000-0999");
    expect(withPhone(null, "+6281100000999")).toBe("Telepon atau WhatsApp: +62 811-0000-0999");
    expect(withPhone("Jl. Kemang 1", null)).toBe("Jl. Kemang 1");
    expect(withPhone(null, null)).toBeNull();
  });

  it("returns false with a number, an unread notice for null, and a settings hint when empty", () => {
    expect(phoneHint({ phone: "+6281100000999" })).toBe(false);
    expect(phoneHint(null)).toBe("Nomor telepon cabang belum dapat dibaca. Muat ulang halaman sebelum mencetak.");
    expect(phoneHint({ phone: null })).toBe("Nomor telepon cabang belum diisi, jadi tidak ada di kertas ini. Isinya di Pengaturan, Data Cabang, bagian Nomor WhatsApp.");
    expect(phoneHint({ phone: "  " })).toBe("Nomor telepon cabang belum diisi, jadi tidak ada di kertas ini. Isinya di Pengaturan, Data Cabang, bagian Nomor WhatsApp.");
  });
});

describe("three patient papers", () => {
  it("include the formatted branch phone number in the header and body when filled", async () => {
    const perawatan = await draw(h(PerawatanPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(paperOf(perawatan)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");
    expect(paperOf(perawatan)).toContain("Ada keluhan atau pertanyaan");
    expect(paperOf(perawatan)).toContain("Hubungi klinik di +62 811-0000-0999.");
    expect(plain(perawatan)).not.toContain("Nomor telepon cabang belum diisi");

    const filler = await draw(h(KartuFillerPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(paperOf(filler)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");
    expect(paperOf(filler)).toContain("Setelah itu kabari klinik di +62 811-0000-0999.");
    expect(paperOf(filler)).toContain("119");

    const sebelum = await draw(h(SebelumPage, { params: Promise.resolve({ id: U(30) }) }));
    expect(paperOf(sebelum)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");
    expect(paperOf(sebelum)).toContain("Perlu bertanya atau mengubah janji");
    expect(paperOf(sebelum)).toContain("Hubungi klinik di +62 811-0000-0999.");
  });

  it("omit Telepon from each paper and show the settings hint in the preview when the phone is empty", async () => {
    io.contact = { address: "Jl. Kemang 1", phone: null };
    const hint = "Nomor telepon cabang belum diisi, jadi tidak ada di kertas ini. Isinya di Pengaturan, Data Cabang, bagian Nomor WhatsApp.";

    const perawatan = await draw(h(PerawatanPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(paperOf(perawatan)).not.toContain("Telepon");
    expect(paperOf(perawatan)).not.toContain("Ada keluhan atau pertanyaan");
    expect(plain(perawatan)).toContain(hint);

    const filler = await draw(h(KartuFillerPage, { params: Promise.resolve({ visitId: U(10) }) }));
    expect(paperOf(filler)).not.toContain("Telepon");
    expect(paperOf(filler)).toContain("Setelah itu kabari klinik.");
    expect(paperOf(filler)).not.toContain("kabari klinik di");
    expect(plain(filler)).toContain(hint);

    const sebelum = await draw(h(SebelumPage, { params: Promise.resolve({ id: U(30) }) }));
    expect(paperOf(sebelum)).not.toContain("Telepon");
    expect(paperOf(sebelum)).not.toContain("Perlu bertanya atau mengubah janji");
    expect(plain(sebelum)).toContain(hint);
  });
});

describe("rencana, rutinitas, cetak tagihan, dokumen persetujuan, and voucher papers", () => {
  it("include formatted branch phone on rencana, rutinitas, cetak, dokumen, and voucher", async () => {
    const rencana = await draw(h(RencanaPage, { params: Promise.resolve({ id: U(11) }), searchParams: Promise.resolve({}) }));
    expect(paperOf(rencana)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");

    const rutinitas = await draw(h(RutinitasPage, { params: Promise.resolve({ id: U(11) }) }));
    expect(paperOf(rutinitas)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");

    const cetak = await draw(h(CetakTagihanPage, { params: Promise.resolve({ invoiceId: U(60) }) }));
    expect(paperOf(cetak)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");

    const dokumen = await draw(h(DokumenPersetujuanPage, { params: Promise.resolve({ consentId: U(71) }) }));
    expect(paperOf(dokumen)).toContain("Klinik Uji");
    expect(paperOf(dokumen)).toContain("PT Klinik Uji");
    expect(paperOf(dokumen)).toContain("Telepon atau WhatsApp: +62 811-0000-0999");

    io.role = "fo_cashier";
    const voucher = await draw(h(CetakVoucherPage, { params: Promise.resolve({ id: U(11), voucher: U(80) }) }));
    expect(paperOf(voucher)).toContain("Diberikan di Kemang, Jl. Kemang 1 · Telepon atau WhatsApp: +62 811-0000-0999");

    io.activeBranchId = null;
    const voucherWide = await draw(h(CetakVoucherPage, { params: Promise.resolve({ id: U(11), voucher: U(80) }) }));
    expect(paperOf(voucherWide)).not.toContain("Diberikan di");
    expect(paperOf(voucherWide)).not.toContain("Telepon");
  });

  it("reads the bill branch's phone (branch B) even when branch A is active", async () => {
    io.activeBranchId = U(2);
    io.billBranchId = U(9);
    io.billBranchName = "Senopati";
    io.billAddress = "Jl. Senopati 9";
    io.byBranch = {
      [U(2)]: { address: "Jl. Kemang 1", phone: "+6281100000111" },
      [U(9)]: { address: "Jl. Senopati 9", phone: "+6281100000999" },
    };
    const cetak = await draw(h(CetakTagihanPage, { params: Promise.resolve({ invoiceId: U(60) }) }));
    expect(paperOf(cetak)).toContain("+62 811-0000-0999");
    expect(paperOf(cetak)).not.toContain("+62 811-0000-0111");
  });
});
