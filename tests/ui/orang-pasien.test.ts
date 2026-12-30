// Wave 37 (orang-pasien): render and unit checks for rows 1 and 3 to 8.
import { readFileSync } from "node:fs";
import { Writable } from "node:stream";
import { createElement as h, type ReactNode } from "react";
import { renderToPipeableStream, renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ list: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error("not found"); },
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/keluhan",
  useSearchParams: () => new URLSearchParams(),
  useSelectedLayoutSegments: () => [],
}));
vi.mock("../../src/app/(app)/keluhan/data", () => ({ loadList: async () => io.list }));

import { Contacts } from "../../src/app/(app)/keluhan/followed-view";
import KeluhanDaftar from "../../src/app/(app)/keluhan/@daftar/page";
import { when as keluhanWhen } from "../../src/app/(app)/keluhan/labels";
import { missingPhoneUnblock } from "../../src/app/(app)/keluhan/telepon/labels";
import { when as logbookWhen } from "../../src/app/(app)/logbook/labels";
import { LifeNote } from "../../src/app/(app)/logbook/alat/parts";
import { TemplateMessagePreview } from "../../src/app/(app)/kampanye/forms";
import { surveyVisitLine } from "../../src/app/(app)/lead/survei/model";
import { HELP } from "../../src/app/(app)/otomasi/labels";
import { GuardianCard } from "../../src/app/(app)/pasien/[id]/wali-form";
import type { DetailData } from "../../src/app/(app)/keluhan/data";

type OkDetail = Extract<DetailData, { kind: "ok" }>;
const CTX = { t: "t1", r: "manager", b: "b1" };
const AT = "2026-12-22T16:30:00Z"; // 22 Des 2026, 23.30 WIB / 23 Des 2026, 00.30 WITA

const draw = (node: ReactNode) => new Promise<string>((done, fail) => {
  let out = "";
  const errors: unknown[] = [];
  const stream = renderToPipeableStream(node, {
    progressiveChunkSize: Infinity,
    onError: (e) => { errors.push(e); },
    onShellError: fail,
    onAllReady: () => {
      stream.pipe(new Writable({
        write(c, _, next) { out += c; next(); },
        final(next) { next(); if (errors.length > 0) fail(errors[0]); else done(out); },
      }));
    },
  });
});

function detail(over: {
  state?: "open" | "in_progress" | "resolved";
  contact?: { conversation: string | null; phone: string | null; masked: boolean };
  canAct?: boolean;
}): OkDetail {
  return {
    kind: "ok",
    ctx: CTX,
    role: "manager",
    staffId: "s1",
    nowMs: Date.parse("2026-12-24T05:00:00Z"),
    tz: "Asia/Jakarta",
    text: "Halo Sari, apa kabar?",
    contact: over.contact ?? { conversation: "conv-1", phone: "+6281234567890", masked: false },
    chat: [],
    control: null,
    task: {
      id: "k1", branch_id: "b1", branch_name: "Kemang", received_branch_id: null, received_branch_name: null, was_red: false,
      patient_id: "p1", patient_name: "Sari Dewi", patient_mrn: "RM-000001", visit_id: null, message_id: null,
      kind: "layanan", source: "staff_flag", triage: null, category: "waktu_tunggu",
      state: over.state ?? "open", due_at: AT, overdue: false, assigned_to: null, assigned_to_name: null,
      flagged_by: "s2", flagged_by_name: "Tiara", flagged_as: "fo_cashier", created_at: AT, resolved_at: null, escalated_at: null,
      content: true, summary: "Antre lama", handler: true, events: [],
    },
    followed: {
      today: "2026-12-24",
      can_act: over.canAct ?? true,
      can_subject: false,
      subject: null,
      options: [],
      contacts: [],
      next_on: null,
      next_late: false,
      unreached: 0,
      photo_count: 0,
      photo_reader: false,
      photo_consent: false,
      photos: [],
    },
  };
}

describe("Row 3: Call and WhatsApp links on complaints", () => {
  it("open complaint with phone and conversation renders tel: and /pesan/<id>", () => {
    const out = renderToStaticMarkup(h(Contacts, { d: detail({}) }));
    expect(out).toContain('href="tel:+6281234567890"');
    expect(out).toContain('href="/pesan/conv-1"');
  });

  it("masked role without conversation shows masked message and no digits of the number", () => {
    const out = renderToStaticMarkup(h(Contacts, {
      d: detail({ contact: { conversation: null, phone: null, masked: true } }),
    }));
    expect(out).toContain("Nomor pasien disamarkan");
    expect(out).not.toMatch(/tel:|81234567890/);
  });

  it("solved complaint renders no call or chat link", () => {
    const out = renderToStaticMarkup(h(Contacts, { d: detail({ state: "resolved" }) }));
    expect(out).not.toContain("tel:");
    expect(out).not.toContain("/pesan/");
  });
});

describe("Row 1: Kartu Wali", () => {
  const guardian = { id: "g1", name: "Ibu Sari", relation: "ibu", phone: null, document: null };
  const card = (canEdit: boolean, rows = [{ guardian, view: h("span", null, "Ibu Sari · Ibu") as ReactNode }]) =>
    renderToStaticMarkup(h(GuardianCard, { ctx: CTX, patient: "p1", rows, empty: "Tidak ada wali tercatat.", canEdit }));
  it("offers add, correct and end only to who may change patient data", () => {
    expect(card(true)).toMatch(/Ibu Sari · Ibu.*Ubah.*Ibu Sari.*Akhiri.*Ibu Sari.*Tambah Wali/);
    expect(card(false)).toContain("Ibu Sari · Ibu");
    expect(card(false)).not.toContain("<button");
    expect(card(true, [])).toMatch(/Tidak ada wali tercatat\..*Tambah Wali/);
  });
});

describe("Row 4: Catat Survei visit count and search status sentences", () => {
  it("renders all five status sentences verbatim", () => {
    const render = (total: number, searched: boolean) => renderToStaticMarkup(h("p", { role: "status" }, surveyVisitLine(total, searched)));
    expect(render(12, false)).toContain("12 kunjungan belum punya survei.");
    expect(render(63, false)).toContain("Menampilkan 50 kunjungan terbaru dari 63. Cari nama atau No. RM untuk yang lain.");
    expect(render(7, true)).toContain("Ditemukan 7 kunjungan.");
    expect(render(54, true)).toContain("Menampilkan 50 dari 54 yang cocok. Ketik lebih lengkap untuk mempersempit.");
    expect(render(0, true)).toContain("Tidak ada kunjungan yang cocok. Coba nama lain atau No. RM.");
  });
});

describe("Row 5: Branch clock on Keluhan and Logbook", () => {
  it("formats 2026-12-22T16:30:00Z in Asia/Makassar (WITA) and Asia/Jakarta (WIB)", () => {
    expect(keluhanWhen(AT, "Asia/Makassar")).toBe("23 Des 2026, 00.30 WITA");
    expect(keluhanWhen(AT, "Asia/Jakarta")).toBe("22 Des 2026, 23.30 WIB");
    expect(logbookWhen(AT, "Asia/Makassar")).toBe("23 Des 2026, 00.30\u00a0WITA");
    expect(logbookWhen(AT, "Asia/Jakarta")).toBe("22 Des 2026, 23.30\u00a0WIB");
  });

  it("LifeNote names 23 Des for Makassar and 22 Des for Jakarta", () => {
    const row = { out: true, back: AT, low: false, left: null };
    expect(renderToStaticMarkup(h(LifeNote, { x: row, tz: "Asia/Makassar" }))).toContain("23 Des 2026");
    expect(renderToStaticMarkup(h(LifeNote, { x: row, tz: "Asia/Jakarta" }))).toContain("22 Des 2026");
  });

  it("complaint list renders each row in its own branch zone", async () => {
    const base = {
      patient_id: "p", patient_mrn: "RM-000001", visit_id: null, message_id: null, kind: "layanan", source: "staff_flag",
      triage: null, category: "waktu_tunggu", state: "open", due_at: AT, overdue: false, assigned_to: null, assigned_to_name: null,
      flagged_by: "f", flagged_by_name: "Tiara", flagged_as: "fo_cashier", created_at: "2026-12-22T10:00:00Z", resolved_at: null,
      escalated_at: null, content: true, summary: "Antre", received_branch_id: null, received_branch_name: null, was_red: false,
    };
    const zones: Record<string, string> = { b_jkt: "Asia/Jakarta", b_bali: "Asia/Makassar" };
    io.list = {
      kind: "ok",
      ctx: { t: "t1", r: "owner", b: "" },
      role: "owner",
      nowMs: Date.parse("2026-12-22T12:00:00Z"),
      due: [],
      zoneOf: (id: string | null) => (id && zones[id]) || "Asia/Jakarta",
      list: {
        role: "owner",
        tasks: [
          { ...base, id: "k-jkt", branch_id: "b_jkt", branch_name: "Jakarta", patient_name: "Pasien Jakarta" },
          { ...base, id: "k-bali", branch_id: "b_bali", branch_name: "Bali", patient_name: "Pasien Bali" },
        ],
      },
    };
    const out = await draw(h(KeluhanDaftar, { searchParams: Promise.resolve({}) }));
    expect(out).toContain("22 Des 2026, 23.30 WIB");
    expect(out).toContain("23 Des 2026, 00.30 WITA");
  });
});

describe("Row 6: Kampanye template message preview", () => {
  it("renders placeholders in Indonesian words and fallback when missing", () => {
    const two = renderToStaticMarkup(h(TemplateMessagePreview, { body: "Halo {{1}}, promo di {{2}}." }));
    expect(two).toContain("Isi pesan");
    expect(two).toContain("Halo [nama pasien], promo di [cabang].");

    const one = renderToStaticMarkup(h(TemplateMessagePreview, { body: "Promo akhir tahun di {{1}}." }));
    expect(one).toContain("Promo akhir tahun di [cabang].");

    const missing = renderToStaticMarkup(h(TemplateMessagePreview, { body: null }));
    expect(missing).toContain("Isi pesan tidak bisa ditampilkan. Periksa di Templat WhatsApp.");
  });
});

describe("Row 7: Telepon tindak lanjut without phone copy", () => {
  it("tells patient editors to fill in Data Pasien and other roles to ask front office", () => {
    expect(missingPhoneUnblock("fo_cashier")).toBe("Lengkapi nomornya di Data Pasien, lalu telepon");
    expect(missingPhoneUnblock("doctor")).toBe("Lengkapi nomornya di Data Pasien, lalu telepon");
    expect(missingPhoneUnblock("nurse")).toBe("Minta front office melengkapi nomornya di Data Pasien, lalu telepon");
  });
});

describe("Row 8: Appointment reminder cross-references", () => {
  it("Skenario Pengingat janji and Pengingat Cabang name each other", () => {
    expect(HELP.pengingat).toContain("Pengingat Cabang");
    expect(HELP.pengingat).toContain("2 hari atau lebih");
    const otomasi = readFileSync("src/app/(app)/otomasi/page.tsx", "utf8");
    expect(otomasi).toContain("Pengingat yang lebih awal diatur di Skenario, baris Pengingat janji.");
  });
});
