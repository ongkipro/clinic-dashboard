// Tenant list and locked onboarding checklist, rendered without a database: what a role is offered and what is left out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
import { ChecklistEditor, ChecklistTable, GoLive } from "../../src/app/vendor/onboarding/[id]/checklist-actions";
import { clinicNames, openClinics, type TenantRow, TenantList } from "../../src/app/vendor/tenant/tenant-list";
import { ClosureSection, type Handover } from "../../src/app/vendor/tenant/[id]/closure";
import { TeamView } from "../../src/app/vendor/tim/team-view";
import { moveNote, readMove } from "../../src/modules/vendor/checklist/labels";
import type { ChecklistItem } from "../../src/modules/vendor/checklist/checklist";

const row = (x: Partial<TenantRow>): TenantRow => ({ id: "a", state: "live", name: "PT Sintetis", branches: 2, fee: 1_000_000, fee_source: "default", go_live: null, payment: "none", health: "ok",
  health_reasons: [], stage: null, used_days_7: 3, created_at: "2026-12-01T00:00:00Z", branch_code: "PST", ...x });
const item = (x: Partial<ChecklistItem>): ChecklistItem => ({
  item: "catalog", branch_id: null, branch_code: null, branch_name: null, status: "done", note: null, owner_id: null, owner: null, updated_by: null, updated_at: "2026-12-01T00:00:00Z", ...x,
});

describe("Tenant list", () => {
  const rows = [row({ health: "alert" }), row({ id: "b", health: "ok", state: "suspended" })];
  const links = (html: string) => html.split('href="/vendor/kesehatan"').length - 1;

  it("links a health problem to Kesehatan Sistem only for a role that may open it, and never a healthy tenant", () => {
    expect(links(renderToStaticMarkup(TenantList({ rows })))).toBe(0);
    const html = renderToStaticMarkup(TenantList({ rows, healthLink: true }));
    // the one problem, once in the table and once in the rows of a narrow page (the last list; DataTable's own list is never shown here)
    expect([links(html.slice(0, html.indexOf("</table>"))), links(html.slice(html.lastIndexOf('<ul aria-label="Daftar klinik"')))]).toEqual([1, 1]);
  });

  it("says why, never only that something is wrong, and tells two clinics of one name apart", () => {
    const html = renderToStaticMarkup(TenantList({ rows: [row({ go_live: "2026-12-01", health: "alert", health_reasons: [{ code: "whatsapp_waiting", tone: "alert", count: 12, oldest_seconds: 7200 }] }), row({ id: "b", branch_code: "KMG" })] }));
    expect(html).toContain("12 pesan WhatsApp belum terkirim, paling lama 2 jam");
    expect(html).toContain("Kode KMG, ditambahkan 1 Des 2026");
    expect(html).toContain("Dipakai 3 dari 7 hari terakhir");
  });

  it("a choice of clinics tells two of one name apart and offers no closed one (AU-growth-vendor-29)", () => {
    const two = [row({ id: "a" }), row({ id: "b", branch_code: "KMG", state: "closed" }), row({ id: "c", name: "PT Lain" }), row({ id: "d", name: null, branch_code: null })];
    expect([...clinicNames(two).values()]).toEqual(["PT Sintetis (PST)", "PT Sintetis (KMG)", "PT Lain", "Belum ada nama badan usaha"]);
    expect(openClinics(two)).toEqual([{ id: "a", name: "PT Sintetis (PST)" }, { id: "c", name: "PT Lain" }, { id: "d", name: "Belum ada nama badan usaha" }]);
  });

  it("shows step, progress and turn before the opening; no money for a role that may not read it", () => {
    const stage = { step: "preparing" as const, total: 15, open: 7, clinic_open: 6, vendor_open: 1, blockers: ["vendor:profile_missing", "checklist:catalog"], changed_at: "2026-12-01T00:00:00Z", still_days: 9 };
    const rows = [row({ state: "onboarding", stage, fee: null, fee_source: null, payment: null })];
    const html = renderToStaticMarkup(TenantList({ rows, status: "perlu-dicek" }));
    expect(html).toContain("8 dari 15 selesai");
    expect(html).toContain("Menunggu Klinik: Katalog layanan belum selesai");
    expect(html).toContain("Tidak ada perubahan 9 hari");
    expect(html).not.toMatch(/Rp|Biaya bulanan/i);
  });

  it("the search finds by name or code and escapes what was typed", () => {
    const two = [row({ name: "PT Ayu" }), row({ id: "b", name: "PT Bunga", branch_code: "KMG" })];
    expect(renderToStaticMarkup(TenantList({ rows: two, search: "kmg" }))).not.toContain("PT Ayu");
    expect(renderToStaticMarkup(TenantList({ rows: two, search: "<b>x" }))).toContain("&lt;b&gt;x");
  });

  it("says each count once: in its tab", () => {
    const html = renderToStaticMarkup(TenantList({ rows }));
    expect(html.split('href="/vendor/tenant?status=ditangguhkan"').length - 1).toBe(1);
    expect(html).toContain("2 klinik, 4 cabang");
  });
});

describe("a clinic that leaves", () => {
  const h = (x: Partial<Handover> = {}): Handover => ({ since: "1 Des 2026", days: 24, taken: false, running: false, openBills: null, export: null, ...x });
  const copy = { at: "3 Des 2026", files: 12, downloads: 0, checksum: true, available: true };
  const html = (x: Partial<Handover>, canAsk = true) => renderToStaticMarkup(createElement(ClosureSection, { tenantId: "a", h: h(x), today: "2026-12-25", sinceDay: "2026-12-01", canAsk }));

  it("offers the closure at once only when the clinic took its data; otherwise the exception must be chosen first", () => {
    for (const x of [{}, { running: true }, { export: copy }]) {
      expect(html(x)).toContain("Tutup tanpa salinan data");
      expect(html(x)).not.toContain("Ajukan Penutupan");
    }
    const taken = html({ taken: true, export: { ...copy, downloads: 2 } });
    expect(taken).toContain("Ajukan Penutupan</button>");
    expect(taken).not.toMatch(/Tutup tanpa salinan data|type="submit"/); // asks first, never at one press
    expect(taken).toContain("2 kali");
  });

  it("nothing to press for who may not ask, no bill count for who may not read it, and says that nothing is deleted", () => {
    expect(html({ taken: true, export: copy }, false)).not.toMatch(/<button|<form/);
    expect(html({})).not.toContain("Tagihan server terbuka");
    expect(html({ openBills: 2 })).toContain("2 tagihan, tidak menghalangi penutupan");
    expect(html({})).toContain("tidak menghapus apa pun");
  });
});

describe("editable checklist", () => {
  it("names the branch in Ubah, so two Data cabang cards are told apart", () => {
    const at = (id: string, name: string) => item({ item: "branch_setup", branch_id: id, branch_code: id, branch_name: name, status: "open" });
    const html = renderToStaticMarkup(createElement(ChecklistEditor, { tenantId: "a", staff: [], facts: null, label: "Ceklis", items: [item({}), at("b1", "Klinik Kemang"), at("b2", "Klinik Menteng")] }));
    expect([...html.matchAll(/aria-label="(Ubah [^"]*)"/g)].map((m) => m[1])).toEqual(["Ubah Katalog layanan", "Ubah Data cabang Klinik Kemang", "Ubah Data cabang Klinik Menteng"]);
  });
});

describe("one press where the clinic's data already fits (AU-growth-vendor-28)", () => {
  const facts = { branches: [], services: 12, services_no_price: 0, services_no_staff: 0, staff: 4, credentials_waiting: 1, credentials_ok: 2, tax_set: false, payment_methods_set: true, whatsapp: false, satusehat: false, papers: {} };
  const card = (i: Partial<ChecklistItem>, f: typeof facts | null = facts) =>
    renderToStaticMarkup(createElement(ChecklistEditor, { tenantId: "a", staff: [], facts: f, roles: ["Owner"], label: "Ceklis", items: [item({ status: "open", ...i })] }));
  it("Tandai Selesai stands only on an open point whose counts fit; the reason of Tidak Dipakai is one press away", () => {
    expect(card({ item: "catalog" })).toContain("Tandai Selesai</button>");
    expect(card({ item: "money_settings" })).toContain("Tandai Selesai</button>");
    for (const no of [card({ item: "entity_tax" }), card({ item: "staff_credentials" }), card({ item: "catalog", status: "done" }), card({ item: "catalog" }, null), card({ item: "payment_port" })]) expect(no).not.toContain("Tandai Selesai");
    expect(card({ item: "waba" })).toContain("Tidak Dipakai</button>");
    expect(card({ item: "catalog" })).not.toContain("Tidak Dipakai</button>");
    expect(card({ item: "data_move" })).toContain("Tidak Ada Data Lama</button>");
    expect(card({ item: "training" })).toContain('aria-label="Catat Pelatihan tim klinik"');
  });
  it("what was typed cannot break the note apart", () => {
    const m = { file: "a · 5 baris.xlsx", rows: "1240", by: "Owner · Admin" };
    expect(readMove(moveNote(m))).toEqual({ file: "a 5 baris.xlsx", rows: "1240", by: "Owner Admin" });
    expect(readMove("Selesai bersama Owner")).toEqual({ file: "", rows: "", by: "" });
  });
});

describe("before the clinic is opened (d-start)", () => {
  it("Mulai Beroperasi asks first: no button sends the form at one press or by Enter", () => {
    const html = renderToStaticMarkup(createElement(GoLive, { tenantId: "a", ready: true }));
    expect(html).toContain("Mulai Beroperasi</button>");
    expect(html).not.toContain('type="submit"');
  });

  it("each point the clinic fills in says what the Owner shows before it is ticked", () => {
    for (const i of ["branch_setup", "staff_credentials", "catalog", "entity_tax", "money_settings"] as const)
      expect(renderToStaticMarkup(createElement(ChecklistEditor, { tenantId: "a", staff: [], facts: null, label: "Ceklis", items: [item({ item: i, status: "open" })] })), i).toContain("Minta Owner membuka ");
  });
});

describe("locked checklist", () => {
  const items = [item({ note: "Sudah dicek" }), item({ item: "branch_setup", branch_id: "b1", branch_code: "KMG", branch_name: "Klinik Kemang", status: "not_applicable" })];

  it("is one table with the branch named and nothing to change; Penanggung jawab only when someone was recorded", () => {
    const html = renderToStaticMarkup(createElement(ChecklistTable, { items }));
    for (const text of ["Katalog layanan", "Seluruh klinik", "Klinik Kemang", "Tidak dipakai", "Sudah dicek"]) expect(html, text).toContain(text);
    expect(html).not.toMatch(/<button|<form|Penanggung jawab/);
    const owned = renderToStaticMarkup(createElement(ChecklistTable, { items: [item({ owner: "Rani Sintetis" }), items[1]] }));
    expect(owned).toContain("Rani Sintetis");
    expect(owned).toContain("Tidak dicatat");
  });
});

describe("Tim Vendor rows", () => {
  const member = (id: string, state: "active" | "suspended" | "exited") => ({ id, name: `Staf ${id}`, email: `${id}@vendor-sintetis.test`, state, totp: true, roles: ["support" as const],
    since: "2026-01-01T00:00:00Z", last_seen: null, reviewed_at: null, reviewed_by: null, review_due: state === "active", seen: "Belum pernah", reviewed: "Belum pernah", unused: true });
  const html = renderToStaticMarkup(createElement(TeamView, { title: "Tim", lead: "Orang KlinikMu.", me: "a", invitations: [], staff: [member("a", "active"), member("b", "active"), member("c", "suspended"), member("d", "exited")] }));
  // each row stands in the table and in the rows of a narrow page (the last list; DataTable's own list is never shown here)
  const shown = html.slice(0, html.indexOf("</table>")) + html.slice(html.lastIndexOf('<ul aria-label="Anggota tim"'));
  const times = (x: string) => shown.split(x).length - 1;

  it("offers a menu only for another member who has not left, with the one state change that fits", () => {
    expect([times('aria-label="Aksi untuk Staf b"'), times('aria-label="Aksi untuk Staf c"')]).toEqual([2, 2]);
    expect(html).not.toMatch(/Aksi untuk Staf (a|d)/);
    expect(times("Periksa Akses</button>")).toBe(2); // only an active member
    expect([times("Ubah Peran</button>"), times("Nonaktifkan</button>"), times("Aktifkan Kembali</button>")]).toEqual([4, 2, 2]);
  });

  it("asks nothing and opens no role editor before a choice, and renders no style attribute (SEC-21)", () => {
    expect(html).not.toMatch(/tidak bisa masuk|<fieldset| style=/);
  });
});
