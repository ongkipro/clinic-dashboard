// Branch phone number on the three patient-facing printable papers: Perawatan di Rumah, Kartu Filler, and Petunjuk Sebelum Tindakan.
import { createElement as h, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { beforeEach, describe, expect, it, vi } from "vitest";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const io = vi.hoisted(() => ({
  contact: { address: "Jl. Kemang 1", phone: "+6281100000999" } as { address: string | null; phone: string | null } | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => {}, notFound: () => { throw new Error("not-found"); }, usePathname: () => "/", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => null,
  requestContext: async () => ({
    kind: "ok",
    active: { staffName: "dr. Uji", context: { tenantId: U(1), actingRole: "doctor", activeBranchId: U(2), staffId: U(3) } },
  }),
}));
vi.mock("../../src/app/(app)/pemeriksaan/own-read", () => ({
  ownRead: async () => io.contact,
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
