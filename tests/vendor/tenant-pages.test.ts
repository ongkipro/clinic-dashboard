// Tenant list and locked onboarding checklist, rendered without a database: what a role is offered and what is left out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChecklistEditor, ChecklistTable, GoLive } from "../../src/app/vendor/onboarding/[id]/checklist-actions";
import { type TenantRow, TenantList } from "../../src/app/vendor/tenant/tenant-list";
import { TeamView } from "../../src/app/vendor/tim/team-view";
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
    expect(links(renderToStaticMarkup(TenantList({ rows, healthLink: true })))).toBe(2); // table and cards, the one problem
  });

  it("says why, never only that something is wrong, and tells two clinics of one name apart", () => {
    const html = renderToStaticMarkup(TenantList({ rows: [row({ go_live: "2026-12-01", health: "alert", health_reasons: [{ code: "whatsapp_waiting", tone: "alert", count: 12, oldest_seconds: 7200 }] }), row({ id: "b", branch_code: "KMG" })] }));
    expect(html).toContain("12 pesan WhatsApp belum terkirim, paling lama 2 jam");
    expect(html).toContain("Kode KMG, ditambahkan 1 Des 2026");
    expect(html).toContain("Dipakai 3 dari 7 hari terakhir");
  });

  it("shows step, progress and turn before the opening; no money for a role that may not read it", () => {
    const stage = { step: "preparing" as const, total: 15, open: 7, clinic_open: 6, vendor_open: 1, blockers: ["vendor:profile_missing", "checklist:catalog"], changed_at: "2026-12-01T00:00:00Z", still_days: 9 };
    const rows = [row({ state: "onboarding", stage, fee: null, fee_source: null, payment: null })];
    const html = renderToStaticMarkup(TenantList({ rows, status: "perlu-dicek" }));
    expect(html).toContain("8 dari 15 selesai");
    expect(html).toContain("Menunggu Klinik: Katalog layanan belum selesai");
    expect(html).toContain("Tidak ada perubahan 9 hari");
    expect(html).not.toMatch(/Rp|Status Bayar/);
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

describe("editable checklist", () => {
  it("names the branch in Ubah, so two Data cabang cards are told apart", () => {
    const at = (id: string, name: string) => item({ item: "branch_setup", branch_id: id, branch_code: id, branch_name: name, status: "open" });
    const html = renderToStaticMarkup(createElement(ChecklistEditor, { tenantId: "a", staff: [], facts: null, label: "Ceklis", items: [item({}), at("b1", "Klinik Kemang"), at("b2", "Klinik Menteng")] }));
    expect([...html.matchAll(/aria-label="(Ubah [^"]*)"/g)].map((m) => m[1])).toEqual(["Ubah Katalog layanan", "Ubah Data cabang Klinik Kemang", "Ubah Data cabang Klinik Menteng"]);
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
  const html = renderToStaticMarkup(createElement(TeamView, { me: "a", invitations: [], staff: [member("a", "active"), member("b", "active"), member("c", "suspended"), member("d", "exited")] }));
  const times = (x: string) => html.split(x).length - 1; // each row stands in the table and in the narrow list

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
