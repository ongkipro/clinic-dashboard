// Situs Klinik actions: a refusal by the database arrives as a plain error ("ERR_CODE: detail", or a constraint) and is always rolled back,
// so the form says why; only an outcome nobody knows says "Belum pasti tersimpan".
import { beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const field = vi.hoisted(() => vi.fn());
const approve = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "owner", tenantId: "00000000-0000-7000-8000-0000000000aa" } } })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/public-site", async (real) => ({ ...(await real<object>()), saveSiteSettings: save, savePublicWebField: field, approvePublicWebReview: approve }));

const { approveWebReviewAction, saveSiteSettingsAction, saveWebFieldAction } = await import("../../src/app/(app)/situs/actions");
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const db = (message: string, more: object = {}) => Object.assign(new Error(message), more);
const itemId = "00000000-0000-7000-8000-0000000000c1";
const site = { slug: "klinik-a", brandName: "Klinik A", accentHex: "#007AFF" };
const text = { itemId, publicSlug: "facial", purpose: "Membersihkan pori.", performedBy: "Dokter" };

beforeEach(() => { save.mockReset(); field.mockReset(); approve.mockReset(); });

describe("a refusal names its reason", () => {
  it("site address taken, or fixed since the first publish", async () => {
    save.mockRejectedValueOnce(db("ERR_SLUG_TAKEN: slug already taken", { code: "23505" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/sudah digunakan klinik lain/);
    save.mockRejectedValueOnce(db("ERR_SLUG_IMMUTABLE: slug is immutable after first publish", { code: "55000" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/tidak dapat diubah/);
  });
  it("treatment address used by another treatment, a value the table refuses", async () => {
    field.mockRejectedValueOnce(db("duplicate key value", { code: "23505", constraint: "public_web_fields_tenant_slug_key" }));
    expect((await saveWebFieldAction({}, form(text))).error).toMatch(/dipakai perawatan lain/);
    field.mockRejectedValueOnce(db("violates check constraint", { code: "23514" }));
    expect((await saveWebFieldAction({}, form(text))).error).toMatch(/^Isian belum benar/);
  });
  it("text changed while it was reviewed", async () => {
    approve.mockRejectedValueOnce(db("ERR_CONFLICT: reviewed content changed before approval", { code: "55000" }));
    expect((await approveWebReviewAction({}, form({ itemId, expectedVersion: "1", expectedArtifactSha: "a".repeat(64) }))).error).toMatch(/Muat ulang halaman, lalu periksa lagi/);
  });
  it("a colour without # is refused before the database", async () => {
    expect((await saveSiteSettingsAction({}, form({ ...site, accentHex: "007AFF" }))).error).toMatch(/Warna aksen/);
    expect(save).not.toHaveBeenCalled();
  });
  it("a lost connection stays unknown", async () => {
    save.mockRejectedValueOnce(db("Connection terminated unexpectedly"));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/Belum pasti tersimpan/);
  });
});
