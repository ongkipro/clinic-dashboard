// Transfer Antar Cabang: a difference that is not settled stays in sight although no transfer of the last 60 days is left to list (transfer_list ends
// there, transfer_difference_list does not). The Owner's home counts it and links here. The readers are replaced.
import { renderToReadableStream } from "react-dom/server";
import { expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ open: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/pembelian/transfer", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(), appPool: vi.fn() }));
vi.mock("../../src/app/(app)/pembelian/data", () => ({
  loadTransfers: async () => ({ kind: "ok", all: true, ctx: { t: "t", r: "owner", b: "" }, branch: { id: "b1", name: "S1" }, transfers: [], depots: [], holdings: [], open: m.open, medicine: [], today: "",
    p: { role: "owner", can_transfer: false, destinations: [], branches: [{ id: "b1", name: "S1" }, { id: "b2", name: "S2" }] } }),
}));
const { default: Page } = await import("../../src/app/(app)/pembelian/transfer/page");
async function show() {
  const s = await renderToReadableStream(Page({ searchParams: Promise.resolve({}) } as never), { onError: (e) => { throw e; } });
  await s.allReady;
  return (await new Response(s).text()).replace(/<!--.*?-->/g, "");
}

it("an old difference is listed; with nothing at all the page says so", async () => {
  expect(await show()).toContain("Belum ada transfer antar cabang.");
  m.open = [{ id: "11111111-1111-4111-8111-111111111111", from_branch: "S1", to_branch: "S2", received_at: "2026-09-01T03:00:00Z", due_on: "2026-09-04", late: true, open: 1, waiting: 0, to_destroy: 0 }];
  const html = await show();
  expect(html).toContain("Selisih (1)");
  expect(html).toContain("/pembelian/transfer/11111111-1111-4111-8111-111111111111");
  expect(html).not.toContain("Belum ada transfer antar cabang.");
});
