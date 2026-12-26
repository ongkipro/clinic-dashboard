// HYG-AUDIT-22 /situs/promo "Simpan Kode Promo", by behaviour. The key was `promo-create-${useId()}-${n}`, the same on every page load,
// so a later visit re-sent a used key and was refused. Now the form posts a per-mount UUID (remounted when n moves) and the action
// keeps n after an unknown outcome (the retry replays) or a refusal before the database, moves n after every answer of the database and requires a UUID key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
const version = vi.hoisted(() => vi.fn());
const set = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// redirect throws in Next.js: the code after it never runs
const redirect = vi.hoisted(() => vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "marketing", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/promo/promo", () => ({ createPromoCode: create, setPromoCode: set, versionPromoCode: version }));

const { CommandError } = await import("../../src/lib/command");
const { createPromoAction, quotaPromoAction, togglePromoAction, versionPromoAction } = await import("../../src/app/(app)/situs/promo/actions");

const PROMO = "00000000-0000-7000-8000-0000000000dd";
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

beforeEach(() => { create.mockReset(); version.mockReset(); set.mockReset(); });

describe("Simpan Kode Promo key rule (HYG-AUDIT-22)", () => {
  it("sends the form key, keeps n after an unknown outcome, opens the saved code, moves n after a refusal", async () => {
    const key = crypto.randomUUID();
    create.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s1 = await createPromoAction({ n: 1 }, form(key));
    expect(s1).toMatchObject({ n: 1 });
    expect(s1.error).toMatch(/Belum pasti tersimpan/);
    expect(create.mock.calls[0][1]).toBe(key);

    // AU-money-21: the save opens the code; a second press sends the same key and lands on the same code
    create.mockResolvedValue(PROMO);
    for (const call of [1, 2]) {
      await expect(createPromoAction(s1, form(key))).rejects.toThrow(`REDIRECT /situs/promo/${PROMO}?tersimpan=1`);
      expect(create.mock.calls[call][1]).toBe(key);
    }

    create.mockRejectedValueOnce(Object.assign(new CommandError("ERR_VERSION_CONFLICT"), { reason: "promo_code_taken" }));
    const s3 = await createPromoAction(s1, form(crypto.randomUUID()));
    expect(s3).toMatchObject({ n: 2 });
    expect(s3.error).toBe("Kode promo ini sudah dipakai. Pilih kode lain.");
    // review L3: the form's values come back with an unknown outcome and a refusal (to fill the form again), never with a save
    expect(s1.values).toMatchObject({ code: ["MEMBER10"], quota: ["50"], itemIds: ["00000000-0000-7000-8000-0000000000cc"], branchIds: [] });
    expect(s3.values?.code).toEqual(["MEMBER10"]);
  });

  it("refuses a form without a UUID key (the old useId key) before any command", async () => {
    const s = await createPromoAction({ n: 4 }, form("promo-create-_R_abc_-0"));
    expect(s).toMatchObject({ n: 5 });
    expect(s.error).toBeDefined();
    expect(create).not.toHaveBeenCalled();
  });
});

// Outside review 029: after an unclear sending the key is the one to keep, whatever the form says next.
it("a refusal before the database keeps n in every promo form", async () => {
  const bad = (k: string, v: string) => { const f = form(crypto.randomUUID()); f.set("promoId", PROMO); f.set(k, v); return f; };
  for (const [act, f] of [[createPromoAction, bad("quota", "0")], [createPromoAction, bad("code", "x")], [createPromoAction, bad("discountValue", "0")],
    [versionPromoAction, bad("discountValue", "0")], [quotaPromoAction, bad("quota", "0")]] as const) {
    const s = await act({ n: 3 }, f);
    expect(s).toMatchObject({ n: 3, error: expect.any(String), values: { validFrom: ["2026-12-01"] } });
    expect(s).not.toHaveProperty("unknown");
  }
  expect([create, version, set].flatMap((x) => x.mock.calls)).toEqual([]);
});

// HYG-AUDIT-48: Ubah Syarat (a new version), Ubah Kuota and Aktifkan/Nonaktifkan follow the same key rule, and each answer is shown.
describe("Ubah Syarat, Ubah Kuota, Aktifkan (HYG-AUDIT-48)", () => {
  it("Ubah Syarat sends the terms as a new version under the form key; an unknown outcome keeps n", async () => {
    const key = crypto.randomUUID();
    const f = form(key);
    f.set("promoId", PROMO);
    f.set("maxDiscount", "25000");
    version.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s1 = await versionPromoAction({ n: 3 }, f);
    expect(s1).toMatchObject({ n: 3 });
    expect(version.mock.calls[0].slice(1, 3)).toEqual([key, PROMO]);
    expect(version.mock.calls[0][3]).toMatchObject({ validFrom: "2026-12-01", validTo: "2026-12-31", discountKind: "percent", discountValue: 10, maxDiscount: 25000 });
    version.mockResolvedValueOnce("v2");
    const s2 = await versionPromoAction(s1, f);
    expect(s2).toMatchObject({ n: 4, ok: expect.stringMatching(/Syarat baru tersimpan/) });
  });

  it("Ubah Syarat refuses bad terms with n moved and no command", async () => {
    const f = form(crypto.randomUUID());
    f.set("promoId", PROMO);
    f.set("validTo", "2026-11-01");
    const s = await versionPromoAction({ n: 1 }, f);
    expect(s).toMatchObject({ n: 1, error: "Tanggal terakhir tidak boleh sebelum tanggal mulai." });
    expect(version).not.toHaveBeenCalled();
  });

  it("an amount that is no whole rupiah is refused, never read as another one", async () => {
    for (const [field, value] of [["maxDiscount", "50000.00"], ["maxDiscount", "50.00"], ["maxDiscount", "."], ["minSpend", "50000.5"], ["discountValue", "1.5"]]) {
      const f = form(crypto.randomUUID());
      f.set("promoId", PROMO);
      f.set(field, value);
      expect((await versionPromoAction({ n: 1 }, f)).error, `${field} ${value}`).toBeDefined();
    }
    expect(version).not.toHaveBeenCalled();
    const f = form(crypto.randomUUID());
    f.set("promoId", PROMO);
    f.set("maxDiscount", "50.000");
    version.mockResolvedValueOnce("v2");
    await versionPromoAction({ n: 1 }, f);
    expect(version.mock.calls[0][3]).toMatchObject({ maxDiscount: 50_000, minSpend: null });
  });

  it("Ubah Kuota sends only the quota; below the uses answers the copy", async () => {
    const f = new FormData();
    f.set("idempotencyKey", crypto.randomUUID());
    f.set("promoId", PROMO);
    f.set("quota", "120");
    set.mockResolvedValueOnce(undefined);
    expect(await quotaPromoAction({}, f)).toMatchObject({ n: 1, ok: "Kuota diubah menjadi 120." });
    expect(set.mock.calls[0][3]).toEqual({ quota: 120 });
    set.mockRejectedValueOnce(Object.assign(new CommandError("ERR_INVALID_INPUT"), { reason: "quota_below_used" }));
    expect(await quotaPromoAction({ n: 1 }, f)).toMatchObject({ n: 2, error: "Kuota tidak boleh di bawah jumlah yang sudah terpakai." });
    f.set("quota", "0");
    expect(await quotaPromoAction({ n: 2 }, f)).toMatchObject({ n: 2, error: "Kuota harus 1 sampai 1.000.000." });
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("Aktifkan returns its success and needs the form key", async () => {
    const f = new FormData();
    f.set("promoId", PROMO);
    f.set("nextActive", "true");
    const refused = await togglePromoAction({ n: 1 }, f);
    expect(refused.error).toBeDefined();
    expect(set).not.toHaveBeenCalled();
    f.set("idempotencyKey", crypto.randomUUID());
    set.mockResolvedValueOnce(undefined);
    expect(await togglePromoAction({ n: 1 }, f)).toMatchObject({ n: 2, ok: "Kode promo diaktifkan." });
    expect(set.mock.calls[0][3]).toEqual({ active: true });
  });

  it("ERR_IDEMPOTENCY_CONFLICT keeps n (and the key) on create, Ubah Syarat and Ubah Kuota (review M1)", async () => {
    const conflict = () => new CommandError("ERR_IDEMPOTENCY_CONFLICT");
    create.mockRejectedValueOnce(conflict());
    const c = await createPromoAction({ n: 2 }, form(crypto.randomUUID()));
    expect(c).toMatchObject({ n: 2, error: expect.stringMatching(/Muat ulang/) });
    const f = form(crypto.randomUUID());
    f.set("promoId", PROMO);
    version.mockRejectedValueOnce(conflict());
    expect(await versionPromoAction({ n: 5 }, f)).toMatchObject({ n: 5, error: expect.stringMatching(/Muat ulang/) });
    f.set("quota", "20");
    set.mockRejectedValueOnce(conflict());
    expect(await quotaPromoAction({ n: 7 }, f)).toMatchObject({ n: 7 });
  });
});
