// Data izin of a branch (d-lead check): a wrong field is named, before the database is asked, and what was typed comes back. No database.
import { expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
vi.mock("../../src/modules/org/branches/branches", async (orig) => ({ ...(await orig<object>()), updateProfile: m.update }));
const { profileAction } = await import("../../src/app/(app)/pengaturan/cabang/actions");

it("names the NIB, the licence number and the facility code", async () => {
  const say = async (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ branch: "00000000-0000-7000-8000-0000000000c1", section: "izin", nib: "1234567890123", ...o })) f.set(k, v);
    return profileAction({}, f);
  };
  expect(await say({ nib: "123" })).toMatchObject({ error: "NIB terdiri dari 13 digit.", values: { nib: "123" } });
  expect((await say({ licence_number: "x".repeat(101) })).error).toBe("Nomor izin paling panjang 100 huruf.");
  expect((await say({ facility_code: "x".repeat(51) })).error).toBe("Kode fasyankes paling panjang 50 huruf.");
  expect(m.update).not.toHaveBeenCalled();
});
