// AU-growth-vendor-1: the lists CS Pusat keeps open all day show a new chat, a new lead and a new task by themselves. The refresh itself (30 s, never
// activity, typed text stays) is proven with the component; here: these pages carry it, and only the lists of /lead, not Kampanye.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFile(`src/app/(app)/${p}`, "utf8");
describe("pages that renew by themselves", () => {
  it("Pesan, an open conversation, Lead with Tindak Lanjut, and Ringkasan CS", async () => {
    for (const p of ["pesan/page.tsx", "pesan/[id]/thread.tsx", "lead/@daftar/page.tsx", "ringkasan/cs/body.tsx"]) expect((await src(p)).match(/<WorklistRefresh \/>/g), p).toHaveLength(1);
    expect(await src("lead/@daftar/page.tsx")).toMatch(/kampanye"\) return <Campaigns \/>;[\s\S]*<WorklistRefresh \/>/);
  });
});
