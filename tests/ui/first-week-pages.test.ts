// The first week of a new clinic (d-start), pages the first patient passes: a bill nobody has paid is named on Kasir, an empty room name says so in words.
import { createElement as h, Suspense } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ q: {} as Record<string, unknown>, openTotal: undefined as number | undefined, refuse: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), usePathname: () => "/kasir", redirect: () => {}, useRouter: () => ({ refresh() {} }) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: {} } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (orig) => ({ ...(await orig<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: async () => { throw m.refuse; } }));
vi.mock("../../src/app/(app)/kasir/data", () => ({ loadQueue: async () => ({ kind: "ok", role: "fo_cashier", ctx: {}, branches: [], additions: [], pickups: 0, controls: {}, complaints: {}, q: m.q, openTotal: m.openTotal ?? ((m.q.open as unknown[] | undefined)?.length ?? 0) }) }));

const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

it("Kasir names a bill that was issued and not paid yet, and leads to it; without one it says nothing", async () => {
  const page = (await import("../../src/app/(app)/kasir/page")).default;
  const row = { id: "i1", number: "INV-DPS-1", total: 75_000, outstanding: 50_000, issued_at: "2026-12-24T02:00:00Z", void_pending: false, patient: null };
  const show = async (open: unknown[], openTotal?: number) => {
    m.openTotal = openTotal;
    m.q = { now: "2026-12-24T04:00:00Z", branch: { id: "b", name: "Cabang" }, role: "fo_cashier", ready: [], consultation_due: [], products: [], packages: [], open, recent: [] };
    const main = page({ searchParams: Promise.resolve({}) }) as { props: { children: { type: typeof Suspense; props: { children: { type: (p: unknown) => Promise<React.ReactNode>; props: unknown } } } } };
    const body = main.props.children.props.children;
    return renderToStaticMarkup(h("div", null, await body.type(body.props)));
  };
  const one = await show([row]);
  expect(text(one)).toContain("Tagihan belum lunas 1 tagihan sudah terbit dan menunggu pembayaran.");
  expect(text(one)).toMatch(/Sisa Rp50\.000 dari Rp75\.000 · INV-DPS-1/);
  expect(one).toMatch(/href="\/kasir\/i1"[^>]*>Terima Pembayaran|aria-label="Terima Pembayaran [^"]*"/);
  expect(text(one)).toContain("Tidak ada kunjungan yang menunggu tagihan."); // one line, the bill that waits is what the page opens with
  const asked = await show([{ ...row, void_pending: true }]);
  expect(asked).toContain("Pembatalan diajukan");
  expect(asked).not.toContain("Terima Pembayaran");
  expect(text(await show(Array.from({ length: 7 }, (_, i) => ({ ...row, id: `i${i}` }))))).toContain("Lihat Semua (7)");
  const many = text(await show(Array.from({ length: 200 }, (_, i) => ({ ...row, id: `m${i}` })), 243));
  expect(many).toContain("243 tagihan");
  expect(many).toContain("Lihat Semua (243)");
  expect(one).toContain('href="/kasir/terbuka"');
  expect(text(await show([]))).not.toContain("Tagihan belum lunas");
});

it("a room without a name is refused in words, not as a missing right", async () => {
  const { CommandError } = await import("../../src/lib/command");
  m.refuse = Object.assign(new CommandError("ERR_INVALID_INPUT"), { reason: "rooms_name_check" });
  const { roomAction } = await import("../../src/app/(app)/pengaturan/cabang/actions");
  const f = new FormData();
  f.set("branch", "00000000-0000-7000-8000-0000000000c1");
  f.set("name", " ");
  expect((await roomAction({}, f)).error).toBe("Isi nama ruang, 2–80 huruf.");
});
