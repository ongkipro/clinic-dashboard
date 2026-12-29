// The drawn picture of a shared link (B12): only a published clinic's own name and colour, never a call to a font service.
import { afterEach, expect, it, vi } from "vitest";

const published = vi.hoisted(() => ({ site: {} as unknown }));
vi.mock("../../src/modules/public-site/db", () => ({ resolvePublicSiteBySlug: async () => published.site }));
vi.mock("../../src/modules/public-site/media", () => ({ readPublicMedia: async () => null }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({}) }));
const { sharePicture, sharePictureRef } = await import("../../src/modules/public-site/share-picture");
const { handlePublicMediaGet, MEDIA_CACHE } = await import("../../src/app/(public)/media/public/[slug]/[file]/handler");

const look = { slug: "senja", brand: "Klinik Estetika Senja", accent: "#8C4A5B" };
const site = (o: object = {}) => ({ state: "published", slug: "senja", dto: { brand: look.brand }, look: { accent: look.accent }, ...o });
const get = (ref: string, slug = "senja") => handlePublicMediaGet(slug, ref.split("/").at(-1)!, { db: {} as never });
afterEach(() => vi.unstubAllGlobals());

it("draws 1200 by 630 without asking anybody for a font", async () => {
  const real = globalThis.fetch;
  const fetched: string[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, o?: RequestInit) => {
    if (String(url).startsWith("data:")) return real(url, o); // the library's own module, carried in its file
    fetched.push(String(url).slice(0, 80));
    throw new Error("outside call");
  });
  for (const brand of [look.brand, "Klinik Kulit d’Été & Co.", "K".repeat(120)]) {
    const png = Buffer.from(await sharePicture({ ...look, brand }));
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  }
  expect(fetched).toEqual([]);
});
it("a name the font does not hold gets no picture", () => {
  for (const brand of ["Klinik 美", "Klinik ✨", ""]) expect(sharePictureRef({ ...look, brand })).toBeNull();
});
it("is served for the published clinic's name and colour only", async () => {
  const ref = sharePictureRef(look)!;
  expect(ref).toMatch(/^\/media\/public\/senja\/[0-9a-f]{64}\.png$/);
  published.site = site();
  const ok = await get(ref);
  expect([ok.status, ok.headers.get("content-type"), ok.headers.get("cache-control")]).toEqual([200, "image/png", MEDIA_CACHE]);
  expect((await get(`x/${"a".repeat(64)}.png`)).status).toBe(404);
  published.site = site({ slug: "lain", dto: { brand: "Klinik Lain" } });
  expect((await get(ref, "lain")).status).toBe(404);
  published.site = { state: "not_found" };
  expect((await get(ref)).status).toBe(404);
});
it("is drawn once for a name and colour, whatever query a visitor adds", async () => {
  published.site = site();
  const { GET } = await import("../../src/app/(public)/media/public/[slug]/[file]/route");
  const file = sharePictureRef(look)!.split("/").at(-1)!;
  const first = await sharePicture(look);
  for (const q of ["", "?a=1", "?a=2"]) {
    const r = await GET(new Request(`https://senja.test/media/public/senja/${file}${q}`), { params: Promise.resolve({ slug: "senja", file }) } as never);
    expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(first))).toBe(true);
  }
  expect(await sharePicture({ ...look })).toBe(first); // the same bytes in memory, not drawn again
});
