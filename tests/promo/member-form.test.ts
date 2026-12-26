// Buat Level Member (MF-5): every empty or wrong field is told beside itself, in one answer, and what was typed stays. No database: a wrong form never reaches it.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => { throw new Error("no database"); }, requestContext: async () => ({ kind: "blocked" }) }));
const { createLevelAction } = await import("../../src/app/(app)/katalog/member/actions");

const send = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ key: crypto.randomUUID(), scope: "all", ...o })) f.set(k, v);
  return createLevelAction({}, f);
};
describe("Buat Level Member", () => {
  it("names each wrong field and keeps what was typed", async () => {
    const all = await send({ name: "", deposit: "", percent: "", days: "" });
    expect(Object.keys(all.fields ?? {})).toEqual(["name", "deposit", "percent", "days"]);
    const one = await send({ name: "Gold", deposit: "5.000.000", percent: "100", days: "365" });
    expect(Object.keys(one.fields ?? {})).toEqual(["percent"]);
    expect(one.values?.name).toEqual(["Gold"]);
  });
  it("a right form goes on to the rights of the person", async () => {
    const r = await send({ name: "Gold", deposit: "5.000.000", percent: "10", days: "365" });
    expect(r.fields).toBeUndefined();
    expect(r.error).toContain("Hanya Owner");
  });
});
