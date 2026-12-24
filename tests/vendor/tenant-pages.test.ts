// Tenant list and locked onboarding checklist, rendered without a database: what a role is offered and what is left out.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChecklistEditor, ChecklistTable } from "../../src/app/vendor/onboarding/[id]/checklist-actions";
import { type TenantRow, TenantList } from "../../src/app/vendor/tenant/tenant-list";
import { TeamView } from "../../src/app/vendor/tim/team-view";
import type { ChecklistItem } from "../../src/modules/vendor/checklist/checklist";

const row = (x: Partial<TenantRow>): TenantRow => ({ id: "a", state: "live", name: "PT Sintetis", branches: 2, fee: 1_000_000, fee_source: "default", go_live: null, payment: "none", health: "ok", ...x });
const item = (x: Partial<ChecklistItem>): ChecklistItem => ({
  item: "catalog", branch_id: null, branch_code: null, branch_name: null, status: "done", note: null, owner_id: null, owner: null, updated_by: null, updated_at: "2026-12-01T00:00:00Z", ...x,
});

describe("Tenant list", () => {
  const rows = [row({ health: "alert" }), row({ id: "b", health: "ok", state: "suspended" })];
  const links = (html: string) => html.split('href="/vendor/kesehatan"').length - 1;

  it("links a health problem to Kesehatan Platform only for a role that may open it, and never a healthy tenant", () => {
    expect(links(renderToStaticMarkup(TenantList({ rows })))).toBe(0);
    expect(links(renderToStaticMarkup(TenantList({ rows, healthLink: true })))).toBe(2); // table and cards, the one problem
  });

  it("says each count once: in its tab", () => {
    const html = renderToStaticMarkup(TenantList({ rows }));
    expect(html.split('href="/vendor/tenant?status=ditangguhkan"').length - 1).toBe(1);
    expect(html).toContain("2 tenant, 4 cabang");
  });
});

describe("editable checklist", () => {
  it("names the branch in Ubah, so two Data cabang cards are told apart", () => {
    const at = (id: string, name: string) => item({ item: "branch_setup", branch_id: id, branch_code: id, branch_name: name, status: "open" });
    const html = renderToStaticMarkup(createElement(ChecklistEditor, { tenantId: "a", staff: [], label: "Ceklis", items: [item({}), at("b1", "Klinik Kemang"), at("b2", "Klinik Menteng")] }));
    expect([...html.matchAll(/aria-label="(Ubah [^"]*)"/g)].map((m) => m[1])).toEqual(["Ubah Katalog layanan", "Ubah Data cabang Klinik Kemang", "Ubah Data cabang Klinik Menteng"]);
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
  const member = (id: string, state: "active" | "suspended" | "exited") => ({ id, name: `Staf ${id}`, email: `${id}@vendor-sintetis.test`, state, totp: true, roles: ["support" as const] });
  const html = renderToStaticMarkup(createElement(TeamView, { me: "a", invitations: [], staff: [member("a", "active"), member("b", "active"), member("c", "suspended"), member("d", "exited")] }));
  const times = (x: string) => html.split(x).length - 1; // each row stands in the table and in the narrow list

  it("offers a menu only for another member who has not left, with the one state change that fits", () => {
    expect([times('aria-label="Tindakan Staf b"'), times('aria-label="Tindakan Staf c"')]).toEqual([2, 2]);
    expect(html).not.toMatch(/Tindakan Staf (a|d)/);
    expect([times("Ubah Peran</button>"), times("Nonaktifkan</button>"), times("Aktifkan Kembali</button>")]).toEqual([4, 2, 2]);
  });

  it("asks nothing and opens no role editor before a choice, and renders no style attribute (SEC-21)", () => {
    expect(html).not.toMatch(/tidak bisa masuk|<fieldset| style=/);
  });
});
