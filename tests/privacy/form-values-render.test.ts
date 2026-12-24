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
vi.mock("../../src/app/(app)/situs/promo/actions", () => ({ createPromoAction: vi.fn(), togglePromoAction: vi.fn() }));

const { LogDsrForm } = await import("../../src/app/(app)/privasi/permintaan/forms");
const { CreatePromoForm } = await import("../../src/app/(app)/situs/promo/forms");
const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: null } as never;
const ITEM = "00000000-0000-7000-8000-0000000000c1";
const OTHER = "00000000-0000-7000-8000-0000000000c2";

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
});
