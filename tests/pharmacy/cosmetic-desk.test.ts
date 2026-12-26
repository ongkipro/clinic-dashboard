// Serahkan Produk on screen (P3B, 0328): the real page against PostgreSQL. A cosmetic that still waits for its payment has a next step for the
// front office, none for the doctor; a sale without a patient says so once. Synthetic data.
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ pool: null as unknown, ctx: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }), usePathname: () => "/apotek/produk", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  appPool: async () => io.pool, requestContext: async () => (io.ctx ? { kind: "ok", active: { context: io.ctx } } : { kind: "blocked" }),
}));
process.env.DEPLOY_ENV = "local";

const { setKekRingForTests } = await import("../../src/lib/keys/runtime");
const { issueKasirInvoice, openKasirInvoice } = await import("../../src/modules/cashier/kasir/kasir");
const { setProfile } = await import("../../src/modules/inventory/groups");
const { resolveContext } = await import("../../src/modules/org/identity");
const { setCosmeticHandover } = await import("../../src/modules/pharmacy/cosmetics");
const { confirmSelection } = await import("../../src/modules/pharmacy/pharmacy");
const { clinic, key } = await import("./clinic");
type Clinic = Awaited<ReturnType<typeof clinic>>;

let c: Clinic; let visit: string;
beforeAll(async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.alloc(32, 7)]]) });
  c = await clinic("PT Meja Kosmetik");
  io.pool = c.app;
  const sun = await c.product("Tabir Surya Meja", 60_000, "NA18210100021");
  await c.as(c.PH, (db) => setProfile(db, key(), sun.stock, { group: "cosmetic" }));
  await c.sipa(c.PH, c.t.b1);
  await c.as(c.PH, (db) => setCosmeticHandover(db, key(), true));
  visit = (await c.visit("Pasien Belum Ditagih")).v;
  const [planItemId] = await c.plan(visit, [sun]);
  await c.as(c.FO, (db) => confirmSelection(db, key(), visit, { items: [{ planItemId }] }));
  const { invoiceId } = await c.as(c.FO, (db) => openKasirInvoice(db, key(), { patientId: null, counter: true }));
  await c.as(c.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: sun.item, quantity: 1 }]));
}, 300_000);
afterAll(async () => { setKekRingForTests(undefined); await c?.close(); });

async function page(who: Clinic["FO"]) {
  io.ctx = await resolveContext(c.app, who.acc, { tenantId: who.tenantId, actingRole: who.role, activeBranchId: who.branch });
  const { default: Page } = await import("../../src/app/(app)/apotek/produk/page");
  const stream = await renderToReadableStream(Page(), { onError: (e) => { throw e; } });
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!--.*?-->/g, "");
}

it("what is not billed or not paid leads the front office to the bill; the doctor sees only why it waits", async () => {
  const fo = await page(c.FO);
  expect(fo).toContain(`href="/kasir/kunjungan/${visit}"`);
  expect(fo).toContain('href="/kasir/terbuka"');
  expect(fo).toContain("Tanpa nama pasien");
  const doc = await page(c.DOC);
  expect(doc).toContain("Belum ditagih kasir");
  expect(doc).not.toContain('href="/kasir/');
});

it("the bill page offers the desk only what the front office may hand over: not with an allergy, a blocker or before it is switched on", async () => {
  const { atDeskNow } = await import("../../src/modules/pharmacy/cosmetics");
  const row = (allergy: string, blocker: string | null = null) => ({ allergy, blocker }) as never;
  const rows = [row("none"), row("ask"), row("recorded"), row("unknown"), row("none", "payment_unpaid")];
  expect(atDeskNow({ active: true, waiting: rows })).toEqual([rows[0], rows[1]]);
  expect(atDeskNow({ active: false, waiting: rows })).toEqual([]);
});
