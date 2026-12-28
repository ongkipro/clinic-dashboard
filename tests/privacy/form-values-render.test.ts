// HYG-AUDIT-22 review L3: after an unknown outcome (or a refusal) React resets the form, so "Catat Permintaan" (/privasi/permintaan) and
// "Simpan Kode Promo" (/situs/promo) fill their fields again from the answer's values; with the kept key the retry is the same request
// and replays. Rendered on the server with useActionState stubbed to such an answer (no DOM library in this repo); the actions'
// side (values returned, every value of a repeated field) is form-key-rule.test.ts and promo-action-key.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const answer = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [answer.current, () => undefined, false] };
});
vi.mock("../../src/components/patients/search-action", () => ({ patientSearchAction: vi.fn() }));
vi.mock("../../src/app/(app)/privasi/permintaan/actions", () => ({
  logDsrAction: vi.fn(), bindSubjectAction: vi.fn(), verifyIdentityAction: vi.fn(), assignDsrAction: vi.fn(), confirmCopyHandoffAction: vi.fn(),
  linkEvidenceAction: vi.fn(), closeDsrAction: vi.fn(),
}));
vi.mock("../../src/app/(app)/situs/promo/actions", () => ({ createPromoAction: vi.fn(), togglePromoAction: vi.fn(), versionPromoAction: vi.fn() }));

const { LogDsrForm } = await import("../../src/app/(app)/privasi/permintaan/forms");
const { CreatePromoForm } = await import("../../src/app/(app)/situs/promo/forms");
const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: null } as never;
const ITEM = "00000000-0000-7000-8000-0000000000c1";
const OTHER = "00000000-0000-7000-8000-0000000000c2";

const PLACE = "00000000-0000-7000-8000-0000000000c3";

describe("forms fill again from the answer's values (review L3)", () => {
  it("Catat Permintaan: the patient id and the receipt confirmation come back; a success clears them", () => {
    const pid = "00000000-0000-7000-8000-0000000000dd";
    answer.current = { n: 2, error: "Perubahan belum pasti tersimpan.", values: { right: "access", requester_kind: "guardian", channel: "phone", received_at: "2026-12-01T09:00", patient_id: pid, confirm_received_at: "on" } };
    const out = renderToStaticMarkup(createElement(LogDsrForm, { ctx }));
    expect(out).toMatch(new RegExp(`name="patient_id"[^>]*value="${pid}"`));
    expect(out).toMatch(/name="confirm_received_at"[^>]*checked=""/);
    answer.current = { n: 3, ok: "Permintaan dicatat." };
    const cleared = renderToStaticMarkup(createElement(LogDsrForm, { ctx }));
    expect(cleared).not.toContain(pid);
    expect(cleared).not.toMatch(/name="confirm_received_at"[^>]*checked=""/);
  });

  it("Simpan Kode Promo: code, quota, value, per-patient limit and the chosen items come back", () => {
    answer.current = { n: 1, saved: 0, error: "Belum pasti tersimpan.", values: { code: ["MEMBER10"], quota: ["75"], discountKind: ["percent"], discountValue: ["15"], itemIds: [ITEM], branchIds: [], perPatientLimit: ["2"], validFrom: ["2026-12-01"], validTo: ["2026-12-31"] } };
    const out = renderToStaticMarkup(createElement(CreatePromoForm, { ctx, items: [{ id: ITEM, name: "Facial", kind: "service" }, { id: OTHER, name: "Peeling", kind: "service" }], branches: [] }));
    for (const [name, value] of [["code", "MEMBER10"], ["quota", "75"], ["discountValue", "15"], ["perPatientLimit", "2"]]) {
      expect(out, name).toMatch(new RegExp(`name="${name}"[^>]*value="${value}"|value="${value}"[^>]*name="${name}"`));
    }
    expect(out).toMatch(new RegExp(`value="${ITEM}"[^>]*checked=""|checked=""[^>]*value="${ITEM}"`));
    expect(out).not.toMatch(new RegExp(`value="${OTHER}"[^>]*checked=""|checked=""[^>]*value="${OTHER}"`));
  });

  it("Simpan Kode Promo: a refusal stands at each of its fields, also at the lists (A10-24)", () => {
    const at = ["code", "discountValue", "maxDiscount", "minSpend", "payBank", "minItems", "fromTime", "toTime", "itemIds", "withItemIds", "quota", "perPatientLimit", "branchIds"];
    answer.current = { n: 0, error: "Ada 15 isian yang perlu diperbaiki.", fields: Object.fromEntries([...at, "validFrom", "validTo"].map((k) => [k, `Salah ${k}.`])), values: { discountKind: ["percent"], payMethod: ["edc"] } };
    const out = renderToStaticMarkup(createElement(CreatePromoForm, { ctx, items: [{ id: ITEM, name: "Facial", kind: "service" }, { id: OTHER, name: "Peeling", kind: "service" }], branches: [{ id: PLACE, name: "Kemang" }, { id: OTHER, name: "Menteng" }] }));
    for (const k of at) expect(out.match(new RegExp(`<p id="[^"]+-e"[^>]*>(?:<svg.*?</svg>)?Salah ${k}\\.</p>`, "g")), k).toHaveLength(1);
    expect(out).toMatch(/<p id="[^"]+-e"[^>]*>(?:<svg.*?<\/svg>)?Salah validFrom\. Salah validTo\.<\/p>/); // one field for the period, with what is wrong at both dates
    expect(out).toMatch(/name="validTo"/);
    expect(out).not.toMatch(/ (aria-)?required=/); // the browser would stop at the first of them
    expect(out.match(/<input type="checkbox"[^>]*aria-invalid="true"/g)).toHaveLength(3); // the first box of each list takes the focus and says it
  });

  it("Ubah Syarat names what the new terms leave out or keep unseen: an item of the pair, a branch that is not listed", () => {
    answer.current = {};
    const edit = { promoId: PLACE, code: "PAKET10", validFrom: "2026-12-01", validTo: "2026-12-31", discountKind: "percent", discountValue: 10, itemIds: [ITEM], branchIds: [PLACE], withItemIds: [OTHER], onDays: [] };
    const page = (items: object[], branches: object[]) => renderToStaticMarkup(createElement(CreatePromoForm, { ctx, items, branches, edit } as never));
    const [facial, peeling] = [{ id: ITEM, name: "Facial", kind: "service" }, { id: OTHER, name: "Peeling", kind: "service" }];
    expect(page([facial], [])).toContain("Bila tidak ada item yang dipilih di sini, promo berlaku tanpa item lain.");
    expect(page([facial], [])).toContain("1 cabang lain di syarat ini");
    expect(page([facial, peeling], [{ id: PLACE, name: "Kemang" }])).not.toMatch(/role="note"/);
    // a package is never offered as the pair, so it drops out as well
    expect(page([facial, { ...peeling, kind: "package" }], [{ id: PLACE, name: "Kemang" }])).toContain("berupa paket");
    // the refused form no longer posts the missing item: the note stays until the terms are saved
    answer.current = { error: "Periksa tanggal.", values: { itemIds: [ITEM], branchIds: [PLACE], withItemIds: [] } };
    expect(page([facial], [])).toContain("Bila tidak ada item yang dipilih di sini, promo berlaku tanpa item lain.");
  });
});
