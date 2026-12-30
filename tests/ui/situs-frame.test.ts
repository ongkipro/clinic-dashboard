// Row 4: SitusFrame warning notices for booking availability across roles and parts (no database).
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Role } from "../../src/auth/policy";
import type { BookingAvailability } from "../../src/app/(app)/situs/data";
import { SitusFrame, type SitusOk, type SitusPart } from "../../src/app/(app)/situs/frame";

vi.mock("server-only", () => ({}));

const ALL_PARTS: SitusPart[] = ["identitas", "tampilan", "perawatan", "dokter", "alamat", "tautan", "sambungan-api", "penerbitan"];
const NOTICE_PARTS = new Set<SitusPart>(["identitas", "penerbitan", "tautan"]);

function fakeOk(o: { role?: Role; booking?: BookingAvailability; waiting?: string[] } = {}): SitusOk {
  const role = o.role ?? "owner";
  return {
    kind: "ok",
    ctx: { tenantId: "t1", role, branchId: null } as unknown as SitusOk["ctx"],
    role,
    canEdit: role !== "facility_head",
    canApprove: role === "owner" || role === "facility_head",
    address: "https://klinik.test",
    booking: o.booking ?? "open",
    waiting: o.waiting ?? [],
    view: {
      site: { slug: "klinik", brandName: "Klinik Uji", state: "published", showTreatments: true, showBranches: true, showDoctors: true },
      counselApproved: true,
      branches: [{ slug: "pusat", name: "Pusat", inPublishWindow: true }],
      services: [],
    } as unknown as SitusOk["view"],
  };
}

const render = (d: SitusOk, part: SitusPart) =>
  renderToStaticMarkup(h(SitusFrame, { d, part, children: h("div", null, "Isi halaman") }));

describe("SitusFrame booking notices (Row 4)", () => {
  it("shows no notice when booking is open on any part", () => {
    for (const part of ALL_PARTS) {
      expect(render(fakeOk({ booking: "open" }), part), part).not.toContain('data-slot="notice"');
    }
  });

  it("shows no_code notice only on identitas, penerbitan, tautan for editors", () => {
    for (const part of ALL_PARTS) {
      const html = render(fakeOk({ booking: "no_code" }), part);
      if (NOTICE_PARTS.has(part)) {
        expect(html, part).toContain("Booking online belum dibuka. KlinikMu masih menyiapkan cara mengirim kode. Sementara itu tombol di situs membuka WhatsApp cabang.");
      } else {
        expect(html, part).not.toContain("Booking online belum dibuka.");
      }
    }
  });

  it("shows hidden notice only on identitas, penerbitan, tautan", () => {
    for (const part of ALL_PARTS) {
      const html = render(fakeOk({ booking: "hidden" }), part);
      if (NOTICE_PARTS.has(part)) {
        expect(html, part).toContain("Booking online tertutup karena halaman Perawatan tidak ditampilkan. Centang Tampilkan halaman Perawatan di Identitas, lalu terbitkan lagi.");
      } else {
        expect(html, part).not.toContain("Booking online tertutup karena halaman Perawatan");
      }
    }
  });

  it("no_service gives owner and admin_pusat the link to /layanan, marketing gets no link, facility_head gets no notice", () => {
    for (const role of ["owner", "admin_pusat"] as const) {
      const html = render(fakeOk({ role, booking: "no_service" }), "identitas");
      expect(html, role).toContain("Belum ada layanan yang bisa dibooking online. Tandai di Master Layanan.");
      expect(html, role).toContain('href="/layanan"');
      expect(html, role).toContain("Buka Master Layanan");
    }
    const marketing = render(fakeOk({ role: "marketing", booking: "no_service" }), "tautan");
    expect(marketing).toContain("Belum ada layanan yang bisa dibooking online. Minta Owner atau Admin Pusat menandainya di Master Layanan.");
    expect(marketing).not.toContain('href="/layanan"');
    expect(marketing).not.toContain("Buka Master Layanan");

    for (const booking of ["no_code", "hidden", "no_service"] as const) {
      for (const part of ALL_PARTS) {
        expect(render(fakeOk({ role: "facility_head", booking }), part), `${booking}-${part}`).not.toContain('data-slot="notice"');
      }
    }
  });

  it("no_page: says that nothing can be booked yet and leads to Perawatan", () => {
    const html = render(fakeOk({ role: "marketing", booking: "no_page" }), "tautan");
    expect(html).toContain("Booking online belum bisa dipakai. Belum ada layanan yang tampil di situs, sudah ditinjau, dan bisa dibooking di cabang yang tayang.");
    expect(html).toContain("Buka Perawatan");
    expect(render(fakeOk({ role: "facility_head", booking: "no_page" }), "tautan")).not.toContain("Booking online belum bisa dipakai");
  });

  it("Row 8: waiting notice appears on every part with link outside penerbitan, without link on penerbitan, and after row 4 notice", () => {
    const waiting = ["Identitas", "Perawatan"];
    for (const part of ALL_PARTS) {
      const html = render(fakeOk({ waiting }), part);
      expect(html, part).toContain("Perubahan di Identitas dan Perawatan belum tampil di situs.");
      if (part === "penerbitan") {
        expect(html, part).not.toContain("Buka Penerbitan");
      } else {
        expect(html, part).toContain("Buka Penerbitan");
        expect(html, part).toContain('href="/situs?bagian=penerbitan"');
      }
    }
    const both = render(fakeOk({ booking: "no_code", waiting: ["Identitas"] }), "identitas");
    expect(both.indexOf("Booking online belum dibuka.")).toBeGreaterThan(-1);
    expect(both.indexOf("Perubahan di Identitas belum tampil di situs.")).toBeGreaterThan(both.indexOf("Booking online belum dibuka."));
    expect(render(fakeOk({ role: "facility_head", waiting: ["Identitas"] }), "perawatan")).not.toContain("belum tampil di situs");
  });
});
