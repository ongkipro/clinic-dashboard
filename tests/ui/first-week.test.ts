// The first week of a new clinic (d-start): before KlinikMu opens it, the shell says so once and a page of patient work gives that reason instead of
// an error; the texts and papers an owner has to start from open as drafts and cannot be published as they stand.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ path: "/", ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), usePathname: () => io.path }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.ctx, appPool: async () => { throw new Error("no database for a refused role"); } }));

const { NotOpenArea, WhenOpen } = await import("../../src/components/shell/not-open");
const { CLINIC_CLOSED } = await import("../../src/lib/refusal-text");
const { beforeLive, heldState } = await import("../../src/components/shell/context");
const { ErrorState } = await import("../../src/components/ui/states");
const { ListPage } = await import("../../src/components/templates/templates");
const { NAV } = await import("../../src/components/shell/nav");
const { SAMPLES } = await import("../../src/app/(app)/kepatuhan/samples");
const { loadSampleHead } = await import("../../src/app/(app)/kepatuhan/data");
const { nextStep } = await import("../../src/app/(app)/kepatuhan/wording");
const { consentTextStarter } = await import("../../src/modules/privacy/consent-text-starters");
const { draftRefusal } = await import("../../src/modules/catalog/service/consent-starters");
const { roleChoices } = await import("../../src/app/(app)/staf/roles");
const { RolesAndBranches } = await import("../../src/app/(app)/staf/forms");
const { trendFinding } = await import("../../src/app/(app)/ringkasan/owner/model");
const { OPENING_SHEETS, templateOf } = await import("../../src/modules/import/opening-sheet");

const { roomsToCallTo } = await import("../../src/modules/visits/queue/queue");

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const FAIL = "Keluhan belum dapat ditampilkan.";
const page = (notOpen: boolean, role: "owner" | "fo_cashier" | "facility_head" = "fo_cashier") =>
  text(renderToStaticMarkup(h(NotOpenArea, { notOpen, role, children: h(ErrorState, { message: FAIL }) })));

describe("a clinic that is not open yet", () => {
  beforeEach(() => { io.path = "/keluhan"; });
  it("one line above every page, and patient work says what it waits for; a live clinic keeps the page's own words", () => {
    expect(page(false)).toBe(`${FAIL} Coba Lagi`);
    expect(page(true)).toBe("Klinik belum dibuka. Pasien belum bisa dilayani. Owner dan KlinikMu masih menyiapkannya. Halaman ini baru terisi setelah klinik dibuka."); // nothing failed, so no "Coba Lagi"
    const list = h(ListPage, { title: "Ekspor", state: { kind: "error", message: FAIL, retryHref: "/ekspor" } });
    io.path = "/ekspor";
    expect(text(renderToStaticMarkup(h(NotOpenArea, { notOpen: true, role: "owner", children: list })))).toContain("Halaman ini baru terisi setelah klinik dibuka.");
  });
  it("the room home of a nurse shows that one line and none of its cards; a page outside patient work keeps them", () => {
    const home = h(WhenOpen, { before: "Halaman ini baru terisi setelah klinik dibuka.", ended: "Tidak dipakai lagi.", children: "Jadwal ruang belum dapat ditampilkan." });
    const at = (path: string, notOpen: boolean) => { io.path = path; return text(renderToStaticMarkup(h(NotOpenArea, { notOpen, role: "nurse", children: home }))); };
    expect(at("/ringkasan/peran", true)).not.toContain("belum dapat ditampilkan");
    expect(at("/ringkasan/peran", false)).toBe("Jadwal ruang belum dapat ditampilkan.");
    expect(at("/stok", true)).toContain("belum dapat ditampilkan");
  });
  it("a leaving clinic: a page the database shuts says so, without a second try; records, a hold and a live clinic keep the failure", () => {
    const at = (path: string, held?: "suspended" | "exit") => { io.path = path; return text(renderToStaticMarkup(h(NotOpenArea, { held, role: "doctor", children: h(ErrorState, { message: "Belum dapat ditampilkan." }) }))); };
    for (const p of ["/ruang", "/keluhan/telepon", "/permintaan/baru", "/logbook/kartu-reaksi", "/kasir/jual-cepat", "/stok/nilai", "/situs/promo"]) {
      expect(at(p, "exit"), p).toContain("tidak bisa dipakai lagi karena klinik berhenti");
      expect(at(p, "exit"), p).not.toContain("Coba Lagi");
      for (const held of ["suspended", undefined] as const) expect(at(p, held), p).toContain("Coba Lagi");
    }
    for (const p of ["/pasien", "/pemeriksaan", "/ekspor", "/salinan-rekam-medis", "/privasi/permintaan", "/permintaan"]) expect(at(p, "exit"), p).toContain("Coba Lagi");
  });
  it("from the first sign-in of the owner until it is live, not when it is suspended or closed", () => {
    expect(["provisioning", "onboarding", "live", "suspended", "exit", "closed", undefined].filter(beforeLive)).toEqual(["provisioning", "onboarding"]);
  });
  it("a clinic on hold, leaving or closed has its own line; only the owner is told to call KlinikMu about a hold", () => {
    expect(["provisioning", "live", "suspended", "exit", "closed", undefined].map(heldState)).toEqual([undefined, undefined, "suspended", "exit", "closed", undefined]);
    const line = (held: "suspended" | "exit" | "closed", role: "owner" | "fo_cashier") => text(renderToStaticMarkup(h(NotOpenArea, { held, role, children: "isi" })));
    expect(line("suspended", "fo_cashier")).toContain("Klinik sedang ditangguhkan.");
    expect(line("suspended", "fo_cashier")).not.toContain("Hubungi KlinikMu");
    expect(line("suspended", "owner")).toContain("Hubungi KlinikMu");
    // tenant_capability refuses new patients, leads and every setting too: the hold names them
    expect(line("suspended", "fo_cashier")).toContain("Booking, pasien, dan lead baru, pesan promosi, serta perubahan pengaturan berhenti dulu.");
    expect(line("exit", "fo_cashier")).toContain("Klinik ini berhenti memakai KlinikMu.");
    expect(line("exit", "owner")).toContain("Unduh datanya di Ekspor Data Klinik");
    expect(line("closed", "fo_cashier")).toContain("Klinik ini sudah ditutup");
    // The shared refusal of the forms sends the reader to this line (src/lib/refusal-text.ts): every state it names has one.
    expect(CLINIC_CLOSED).toMatch(/belum dibuka, sedang ditangguhkan, atau sudah berhenti.*di bagian atas/);
    expect(CLINIC_CLOSED).not.toContain("Owner");
  });
  it("a failure on a page of the preparation stays a failure", () => {
    for (const p of ["/pengaturan/pajak", "/staf", "/stok/item", "/layanan", "/pasien/impor", "/kepatuhan"]) {
      io.path = p;
      expect(page(true), p).toContain(FAIL);
    }
  });
  it("the owner is led to the list and the facility head to the papers, not on the page itself", () => {
    const link = (role: "owner" | "facility_head") => /href="([^"]+)"/.exec(renderToStaticMarkup(h(NotOpenArea, { notOpen: true, role, children: null })))?.[1];
    expect(link("owner")).toBe("/ringkasan/owner");
    expect(link("facility_head")).toBe("/kepatuhan");
    io.path = "/ringkasan/owner";
    expect(link("owner")).toBeUndefined();
    const pages = NAV.flatMap((g) => g.pages);
    for (const [role, href] of [["owner", "/ringkasan/owner"], ["admin_pusat", "/ringkasan/admin-pusat"], ["facility_head", "/kepatuhan"]] as const) expect(pages.find((x) => x.href === href)?.roles, href).toContain(role);
  });
});

describe("something to start from", () => {
  it("each consent purpose has a starting text that cannot be published before it is completed", () => {
    for (const p of ["care_notice", "clinical_photo", "marketing_wa", "publication"]) {
      const t = consentTextStarter(p)!;
      expect(draftRefusal(t), p).toContain("nama klinik");
      expect(draftRefusal(t.replace(/\[isi: [^\]]+\]/g, "Klinik Contoh")), p).toContain("draf");
      expect(t).not.toMatch(/—/);
    }
    expect(consentTextStarter("procedure")).toBeNull();
  });
  it("the action refuses a text with a draft mark or a blank before it reaches the database, and keeps what was typed", async () => {
    const { publishTextAction } = await import("../../src/app/(app)/privasi/actions");
    for (const [body, why] of [[consentTextStarter("care_notice")!, "Masih ada bagian yang belum ditulis"], [consentTextStarter("care_notice")!.replace(/\[isi: [^\]]+\]/g, "Klinik Contoh"), "bertanda draf"]]) {
      const f = new FormData();
      f.set("purpose", "care_notice"); f.set("body", body);
      const r = await publishTextAction({}, f);
      expect(r.error).toContain(why);
      expect(r.values?.body).toBe(body);
    }
  });
  it("the eight papers of the list have a sample, without a store word or a long dash", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual(["appointment_dpo", "appointment_pharmacist", "appointment_responsible_person", "clinical_authority_matrix", "dpia", "sop_downtime", "sop_incident", "sop_waste"]);
    expect(JSON.stringify(SAMPLES)).not.toMatch(/—|keranjang|checkout|pesanan|pembeli|pengiriman/i);
  });
  it("the sheet's heading is for the readers of the register only", async () => {
    for (const role of ["fo_cashier", "nurse", "therapist", "manager"]) {
      io.ctx = { kind: "ok", active: { context: { actingRole: role } } };
      expect(await loadSampleHead("sop_waste")).toEqual({ kind: "forbidden", role });
    }
  });
  it("a paper of the clinic itself is not asked from an expert", () => {
    const row = { scope: "tenant" as const, status: "missing" as const, mayAct: true, mayDecide: false };
    expect(nextStep({ ...row, area: "clinical" })).toMatch(/^Unggah dokumen yang sudah ditandatangani/);
    expect(nextStep({ ...row, area: "tax" })).toMatch(/^Unggah bukti dari ahlinya/);
    expect(nextStep({ ...row, area: "privacy", obligationKey: "dpia" })).toMatch(/^Cetak contohnya, lengkapi, tanda tangani, lalu unggah\. Setelah itu Owner menyetujuinya/);
    expect(nextStep({ ...row, area: "privacy", obligationKey: "processor_agreement_signed" })).toMatch(/^Minta naskahnya ke KlinikMu, tanda tangani, lalu unggah\. Setelah itu Owner menyetujuinya/);
    expect(nextStep({ ...row, area: "privacy", obligationKey: "processor_agreement_signed" }, false, true)).toMatch(/^Unduh naskahnya di bawah, tanda tangani, lalu unggah\./);
  });
  it("every role that can be invited says what it does; the import template carries the clinic's own branch code; an empty chart claims nothing", () => {
    const roles = roleChoices(true);
    for (const r of roles) expect(r.hint, r.value).toBeTruthy();
    const hint = (role: string) => roles.find((r) => r.value === role)!.hint;
    for (const role of ["owner", "manager", "facility_head", "records_officer", "doctor", "finance", "admin_pusat", "central_cs", "auditor"]) expect(hint(role), role).toContain("Masuk memakai aplikasi autentikator");
    for (const role of ["nurse", "therapist"]) expect(hint(role), role).toContain("untuk menandatangani catatan tindakan");
    for (const role of ["fo_cashier", "bc", "pharmacist", "purchasing", "marketing"]) expect(hint(role), role).not.toContain("autentikator");
    for (const s of OPENING_SHEETS) { expect(templateOf(s, "BDG")).toContain("BDG"); expect(templateOf(s, "BDG")).not.toContain("CAB01"); }
    const nil = { state: "value" as const, rp: 0 };
    expect(trendFinding([{ label: "a", k1: nil, k2: nil }] as never)).toBe("Belum ada uang masuk atau layanan selesai");
  });
});

describe("Undang Staf: the roles of a branch, then those of the whole clinic", () => {
  const form = (isOwner: boolean) => renderToStaticMarkup(h(RolesAndBranches, { roles: roleChoices(isOwner), branches: [{ id: "b", name: "Cabang Uji" }] }));
  const offered = (html: string) => [...html.matchAll(/name="roles"[^>]*value="([a-z_]+)"/g)].map((m) => m[1]);
  it("the Owner sees all sixteen, the central ones once under Pusat", () => {
    const [branch, central, ...rest] = form(true).split(">Pusat<");
    expect(rest).toEqual([]);
    expect(offered(branch)).toEqual(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"]);
    expect(offered(central)).toEqual(["owner", "admin_pusat", "central_cs", "finance", "marketing", "purchasing", "auditor"]);
  });
  it("Admin Pusat sees the seven of a branch and no heading above nothing", () => {
    expect(form(false)).not.toContain("Pusat<");
    expect(offered(form(false))).toHaveLength(7);
  });
});

describe("the vendor console sends one request per press", () => {
  it("two presses of the same button share one request and its answer; the next press asks again", async () => {
    const { post } = await import("../../src/app/vendor/_lib/post");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => { const nth = sent.push(`${url} ${init.body}`); await new Promise((r) => setTimeout(r, 5)); return Response.json({ ok: true, link: `l${nth}` }); });
    try {
      const [a, b, c] = await Promise.all([post("owner-invite-approve", { invitationId: "i" }), post("owner-invite-approve", { invitationId: "i" }), post("owner-invite-approve", { invitationId: "j" })]);
      expect(a).toEqual({ ok: true, data: { ok: true, link: "l1" } });
      expect(b).toBe(a);
      expect(c).not.toBe(a);
      expect(sent).toHaveLength(2);
      await post("owner-invite-approve", { invitationId: "i" });
      expect(sent).toHaveLength(3);
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("the first patient called", () => {
  it("the room list opens on a doctor's room, not on Farmasi because F comes first", () => {
    const rooms = ["Farmasi", "Ruang Baru", "Ruang Dokter", "Ruang Tindakan"].map((name) => ({ id: name, name }));
    const kinds = [{ id: "Farmasi", kind: "pharmacy" }, { id: "Ruang Tindakan", kind: "treatment" }, { id: "Ruang Dokter", kind: "consultation" }];
    expect(roomsToCallTo(rooms, kinds).map((r) => r.name)).toEqual(["Ruang Dokter", "Ruang Tindakan", "Ruang Baru", "Farmasi"]);
  });
});
