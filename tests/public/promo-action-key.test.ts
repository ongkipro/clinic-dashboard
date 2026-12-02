// HYG-AUDIT-22 /situs/promo "Simpan Kode Promo", by behaviour. The key was `promo-create-${useId()}-${n}`, the same on every page load,
// so a later visit re-sent a used key and was refused. Now the form posts a per-mount UUID (remounted when n moves) and the action
// keeps n after an unknown outcome (the retry replays), moves n after every known answer and requires a UUID key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "marketing", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/promo/promo", () => ({ createPromoCode: create, setPromoCode: vi.fn() }));

const { CommandError } = await import("../../src/lib/command");
const { createPromoAction } = await import("../../src/app/(app)/situs/promo/actions");

const form = (key: string) => {
  const f = new FormData();
  f.set("idempotencyKey", key);
  f.set("code", "MEMBER10");
  f.set("quota", "50");
  f.set("validFrom", "2026-12-01");
  f.set("validTo", "2026-12-31");
  f.set("discountKind", "percent");
  f.set("discountValue", "10");
  f.append("itemIds", "00000000-0000-7000-8000-0000000000cc");
  return f;
};

beforeEach(() => create.mockReset());

describe("Simpan Kode Promo key rule (HYG-AUDIT-22)", () => {
  it("sends the form key, keeps n after an unknown outcome, moves n (and saved) after known answers", async () => {
    const key = crypto.randomUUID();
    create.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s1 = await createPromoAction({ n: 1, saved: 0 }, form(key));
    expect(s1).toMatchObject({ n: 1, saved: 0 });
    expect(s1.error).toMatch(/Belum pasti tersimpan/);
    expect(create.mock.calls[0][1]).toBe(key);

    create.mockResolvedValueOnce(undefined);
    const s2 = await createPromoAction(s1, form(key));
    expect(create.mock.calls[1][1]).toBe(key);
    expect(s2).toMatchObject({ n: 2, saved: 1 });
    expect(s2.ok).toMatch(/MEMBER10 tersimpan/);

    create.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "promo_code_taken" }));
    const s3 = await createPromoAction(s2, form(crypto.randomUUID()));
    expect(s3).toMatchObject({ n: 3, saved: 1 });
    expect(s3.error).toBe("Kode promo ini sudah dipakai. Pilih kode lain.");
    // review L3: the form's values come back with an unknown outcome and a refusal (to fill the form again), never with a save
    expect(s1.values).toMatchObject({ code: ["MEMBER10"], quota: ["50"], itemIds: ["00000000-0000-7000-8000-0000000000cc"], branchIds: [] });
    expect(s2.values).toBeUndefined();
    expect(s3.values?.code).toEqual(["MEMBER10"]);
  });

  it("refuses a form without a UUID key (the old useId key) before any command", async () => {
    const s = await createPromoAction({ n: 4, saved: 2 }, form("promo-create-_R_abc_-0"));
    expect(s).toMatchObject({ n: 5, saved: 2 });
    expect(s.error).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });
});
