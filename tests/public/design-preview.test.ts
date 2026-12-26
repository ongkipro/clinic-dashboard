// Pictures inside a preview of a custom design (/pratinjau/<token>/berkas/...): only the clinic the token names, nothing without a valid token.
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { previewToken } from "../../src/modules/public-site/design-preview";

const asked: unknown[][] = [];
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => ({ query: async (_sql: string, args: unknown[]) => { asked.push(args); return { rows: [] }; } }) }));
vi.stubEnv("BETTER_AUTH_SECRET", "x".repeat(32));
const { GET } = await import("../../src/app/(public)/pratinjau/[token]/berkas/[...ref]/route");

const FILE = `${"a".repeat(64)}.webp`, V = "b".repeat(24);
const get = async (token: string, ref: string, query = "") =>
  (await GET({ nextUrl: new URL(`https://b.test/x${query}`) } as unknown as NextRequest, { params: Promise.resolve({ token, ref: ref.split("/") }) })).status;

describe("preview pictures", () => {
  beforeEach(() => { asked.length = 0; });
  const token = previewToken({ slug: "klinik-a", key: "contoh-studio", contract: 1 });
  it("asks for a picture of the clinic in the token", async () => {
    await get(token, `media/public/klinik-a/${FILE}`);
    await get(token, "api/v1/public/doctor-photo/klinik-a/dr-maya", `?v=${V}`);
    expect(asked.map((a) => a[0])).toEqual(["klinik-a", "klinik-a"]);
  });
  it("answers 404 without a question for another clinic, another path, an ended or changed token", async () => {
    const ended = previewToken({ slug: "klinik-a", key: "contoh-studio", contract: 1 }, Date.now() - 31 * 60_000);
    for (const [t, ref] of [[token, `media/public/klinik-b/${FILE}`], [token, "api/v1/public/doctor-photo/klinik-b/dr-maya"], [token, "media/private/klinik-a/x"], [token, "x"], [ended, `media/public/klinik-a/${FILE}`], [`${token}x`, `media/public/klinik-a/${FILE}`]]) {
      expect(await get(t, ref, `?v=${V}`)).toBe(404);
    }
    expect(asked).toEqual([]);
  });
});
