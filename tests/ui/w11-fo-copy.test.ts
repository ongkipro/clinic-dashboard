// HYG-AUDIT-48 review m1/m3: the no-show question names the held DP amount; Ubah Syarat never drops a branch outside the list (that
// would widen the code to every branch) and names services no longer offered. Server-rendered with useActionState stubbed.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [{}, () => undefined, false] };
});
vi.mock("../../src/app/(app)/situs/promo/actions", () => ({
  createPromoAction: vi.fn(), togglePromoAction: vi.fn(), versionPromoAction: vi.fn(), quotaPromoAction: vi.fn(),
}));
const { noShowQuestion } = await import("../../src/app/(app)/jadwal/labels");
const { CreatePromoForm } = await import("../../src/app/(app)/situs/promo/forms");

describe("Tandai Tidak Datang question", () => {
  it("names the held DP amount, else the rule, else that it is final", () => {
    expect(noShowQuestion("Sinta Pasien 09.00", { amount: 150000 }, true)).toBe("Tandai Sinta Pasien 09.00 tidak datang? DP Rp150.000 hangus, menjadi hak klinik.");
    expect(noShowQuestion("Sinta", { amount: 150000, opening: true }, true)).toBe("Tandai Sinta tidak datang? DP Rp150.000 dari data awal klinik masuk saldo pasien, tidak hangus."); // 0262
    expect(noShowQuestion("Sinta", null, true)).toMatch(/DP yang ditahan \(bila ada\) hangus/);
    expect(noShowQuestion("Sinta", null, false)).toMatch(/tidak bisa dibatalkan\.$/);
  });
});

describe("Ubah Syarat keeps what the lists cannot show", () => {
  it("keeps an unlisted branch as a hidden value and names a dropped service", () => {
    const ctx = { tenantId: "00000000-0000-7000-8000-0000000000aa", actingRole: "owner", branchId: null } as never;
    const ITEM = "00000000-0000-7000-8000-0000000000c1", GONE = "00000000-0000-7000-8000-0000000000c9";
    const B1 = "00000000-0000-7000-8000-0000000000b1", BX = "00000000-0000-7000-8000-0000000000bf";
    const out = renderToStaticMarkup(createElement(CreatePromoForm, {
      ctx, items: [{ id: ITEM, name: "Facial", kind: "service" }], branches: [{ id: B1, name: "Kemang" }],
      edit: { promoId: "00000000-0000-7000-8000-0000000000dd", code: "MEMBER10", validFrom: "2026-12-01", validTo: "2026-12-31", discountKind: "percent",
        discountValue: 10, itemIds: [ITEM, GONE], branchIds: [BX], perPatientLimit: null, maxDiscount: null, minSpend: null, payMethod: null, payBank: null, birthdayMonth: false, onDays: [], fromTime: null, toTime: null, firstTime: false, withItemIds: [], minItems: null },
    }));
    expect(out).toMatch(new RegExp(`type="hidden" name="branchIds" value="${BX}"`));
    expect(out).toContain("1 item di syarat lama sudah tidak aktif");
    expect(out).not.toContain(GONE);
  });
});
