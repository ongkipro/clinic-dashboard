// Under a signed examination: a part that could not be read is never told as "ready" or "nothing to pay". No database.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ additions: null as Set<string> | null, blockers: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/app/(app)/pemeriksaan/own-read", () => ({
  ownRead: async (reader: string) => (reader === "additions" ? io.additions : {
    closed: false, steps: { selection: "done", payment: "done" },
    items: [{ plan_item_id: "a", name: "Facial", stage: 1, blockers: [] }, { plan_item_id: "b", name: "Peeling", stage: 1, blockers: io.blockers }],
  }),
}));
const { BeforeStart } = await import("../../src/app/(app)/pemeriksaan/after-sign");
const page = async (additions: Set<string> | null, blockers: string[]) => {
  io.additions = additions; io.blockers = blockers;
  return renderToStaticMarkup((await BeforeStart({ visit: "v", role: "doctor", held: [] })) as ReactElement);
};

it("an unpaid treatment on a paid bill: left out, added later, or not known", async () => {
  expect(await page(new Set(), ["payment_unpaid"])).toContain("Tindakan dapat dimulai");
  expect(await page(new Set(["b"]), ["payment_unpaid"])).toContain("Pembayaran belum selesai");
  const unknown = await page(null, ["payment_unpaid"]);
  expect(unknown).toContain("Belum dapat ditampilkan");
  expect(unknown).not.toContain("Tindakan dapat dimulai");
  expect(await page(null, ["consent_missing"])).toContain("Tindakan belum dapat dimulai"); // nothing hangs on the additions here
});
