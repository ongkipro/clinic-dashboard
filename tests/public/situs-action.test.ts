// Situs Klinik actions: a refusal by the database arrives as a plain error ("ERR_CODE: detail", or a constraint) and is always rolled back,
// so the form says why; only an outcome nobody knows says "Belum pasti tersimpan".
import { beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.hoisted(() => vi.fn());
const field = vi.hoisted(() => vi.fn());
const approve = vi.hoisted(() => vi.fn());
const removeMedia = vi.hoisted(() => vi.fn());
const view = vi.hoisted(() => vi.fn(async () => ({ site: null as { slug: string; accentHex?: string } | null, services: [] as object[] })));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "owner", tenantId: "00000000-0000-7000-8000-0000000000aa" } } })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/public-site", async (real) => ({ ...(await real<object>()), saveSiteSettings: save, savePublicWebField: field, approvePublicWebReview: approve, getSiteAdminView: view }));
vi.mock("../../src/modules/public-site/media", async (real) => ({ ...(await real<object>()), removeSiteMedia: removeMedia }));

const { approveWebReviewAction, removeSiteMediaAction, saveSiteSettingsAction, saveWebFieldAction } = await import("../../src/app/(app)/situs/actions");
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const db = (message: string, more: object = {}) => Object.assign(new Error(message), more);
const itemId = "00000000-0000-7000-8000-0000000000c1";
const site = { slug: "klinik-a", brandName: "Klinik A", accentHex: "#007AFF" };
const text = { itemId, publicSlug: "facial", purpose: "Membersihkan pori.", performedBy: "Dokter" };

beforeEach(() => { save.mockReset(); field.mockReset(); approve.mockReset(); removeMedia.mockReset(); });

describe("a refusal names its reason", () => {
  it("site address taken, or fixed since the first publish", async () => {
    save.mockRejectedValueOnce(db("ERR_SLUG_TAKEN: slug already taken", { code: "23505" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/sudah digunakan klinik lain/);
    save.mockRejectedValueOnce(db("ERR_SLUG_IMMUTABLE: slug is immutable after first publish", { code: "55000" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/tidak dapat diubah/);
  });
  it("a clinic that is suspended or not open yet reads that, not that the person has no right", async () => {
    save.mockRejectedValueOnce(db("ERR_FORBIDDEN: tenant lifecycle blocks capability public_site", { code: "42501" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/klinik belum dibuka, sedang ditangguhkan/);
    save.mockRejectedValueOnce(db("ERR_FORBIDDEN: role not permitted for public site", { code: "42501" }));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/tidak memiliki akses/);
  });
  it("a name already saved is not put back by a form left open: it changes only in Alamat Situs", async () => {
    view.mockResolvedValueOnce({ site: { slug: "klinik-baru" }, services: [] });
    expect((await saveSiteSettingsAction({}, form(site))).ok).toBeTruthy();
    expect(save.mock.calls[0][1]).toMatchObject({ slug: "klinik-baru" });
  });
  it("treatment address used by another treatment, a value the table refuses", async () => {
    field.mockRejectedValueOnce(db("duplicate key value", { code: "23505", constraint: "public_web_fields_tenant_slug_key" }));
    expect((await saveWebFieldAction({}, form(text))).error).toMatch(/dipakai perawatan lain/);
    field.mockRejectedValueOnce(db("violates check constraint", { code: "23514" }));
    expect((await saveWebFieldAction({}, form(text))).error).toMatch(/^Isian belum benar/);
  });
  it("words a clinic's site may not carry are named with their field, at save and at the review; nothing is written", async () => {
    const r = await saveWebFieldAction({}, form({ ...text, purpose: "Klinik nomor 1, hasil dijamin permanen.", downtime: "Tanpa risiko" }));
    expect(r.error).toMatch(/^Belum tersimpan/);
    expect(r.violations).toEqual(['Tujuan tindakan: "nomor 1" (kata superlatif atau "satu-satunya")', 'Tujuan tindakan: "dijamin" (janji atau jaminan hasil)', 'Masa pemulihan: "tanpa risiko" (janji atau jaminan hasil)']);
    expect((await saveWebFieldAction({}, form({ ...text, publishPrice: "on", priceNote: "Mulai dari Rp350.000" }))).violations?.[0]).toMatch(/^Catatan harga: "rp350\.000"/);
    expect(field).not.toHaveBeenCalled();
    const webField = { purpose: "Membersihkan pori.", performedBy: "Dokter", downtime: null, heroAlt: null, caption: null, priceNote: null, publishPrice: false };
    view.mockResolvedValueOnce({ site: null, services: [{ itemId, name: "Facial Terbaik", contraindications: null, webField }] });
    const v = await approveWebReviewAction({}, form({ itemId, expectedVersion: "1", expectedArtifactSha: "a".repeat(64) }));
    expect([v.violations, approve.mock.calls.length]).toEqual([['Nama perawatan: "terbaik" (kata superlatif atau "satu-satunya")'], 0]);
  });
  it("a photo needs words for a screen reader; taking it away empties its words too", async () => {
    const heroPhoto = `/media/public/klinik-a/${"b".repeat(64)}.webp`;
    expect((await saveWebFieldAction({}, form({ ...text, heroPhoto }))).error).toMatch(/pembaca layar/i);
    expect((await saveWebFieldAction({}, form({ ...text, heroPhoto, heroAlt: "Ruang tindakan" }))).ok).toBeTruthy();
    expect((await saveWebFieldAction({}, form({ ...text, heroPhoto, heroAlt: "Ruang tindakan", removePhoto: "on" }))).ok).toBeTruthy();
    expect(field.mock.calls.map((c) => [c[1].heroPhoto, c[1].heroAlt, c[1].caption])).toEqual([[heroPhoto, "Ruang tindakan", ""], ["", "", ""]]);
  });
  it("text changed while it was reviewed", async () => {
    approve.mockRejectedValueOnce(db("ERR_CONFLICT: reviewed content changed before approval", { code: "55000" }));
    expect((await approveWebReviewAction({}, form({ itemId, expectedVersion: "1", expectedArtifactSha: "a".repeat(64) }))).error).toMatch(/Muat ulang halaman, lalu periksa lagi/);
  });
  it("Identitas keeps the colour chosen in Tampilan, whatever an old form posts", async () => {
    view.mockResolvedValueOnce({ site: { slug: "klinik-a", accentHex: "#8C4A5B" }, services: [] });
    await saveSiteSettingsAction({}, form({ ...site, accentHex: "#007AFF" }));
    expect(save.mock.calls[0][1]).toMatchObject({ accentHex: "#8C4A5B" });
  });
  it("a lost connection stays unknown", async () => {
    save.mockRejectedValueOnce(db("Connection terminated unexpectedly"));
    expect((await saveSiteSettingsAction({}, form(site))).error).toMatch(/Belum pasti tersimpan/);
  });
  it("G4: saving settings with an old heroPhoto in FormData passes null so a removed photo never returns; removeSiteMediaAction handles conflict and ok", async () => {
    view.mockResolvedValueOnce({ site: { slug: "klinik-a" }, services: [] });
    await saveSiteSettingsAction({}, form({ ...site, heroPhoto: `/media/public/klinik-a/${"d".repeat(64)}.webp` }));
    expect(save.mock.calls[0][1]).toMatchObject({ heroPhoto: null });

    removeMedia.mockResolvedValueOnce({ removed: true });
    expect(await removeSiteMediaAction({}, form({ kind: "hero", seen: "/media/public/klinik-a/a.webp" }))).toEqual({
      ok: "Foto utama dihapus. Situs berubah setelah diterbitkan lagi.",
    });
    removeMedia.mockResolvedValueOnce({ removed: true });
    expect(await removeSiteMediaAction({}, form({ kind: "logo", seen: "/media/public/klinik-a/b.png" }))).toEqual({
      ok: "Logo dihapus. Situs berubah setelah diterbitkan lagi.",
    });
    const { PublicMediaError } = await import("../../src/modules/public-site/media");
    removeMedia.mockRejectedValueOnce(new PublicMediaError("ERR_CONFLICT", "picture changed"));
    expect(await removeSiteMediaAction({}, form({ kind: "hero", seen: "stale" }))).toEqual({
      error: "Gambar ini sudah diganti. Muat ulang halaman, lalu periksa lagi.",
    });
  });
});
