// Pages that say why something was refused instead of leaving the reader with a bare text or the 404 page: Laporan Audit with a period the
// reader refuses, and Jurnal & Buku Besar / Pajak after a refused export (?ekspor=, tests/accounting/export-refusals.test.ts). The request
// layer and the loaders are replaced; no database.
import type { ReactElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => { throw new Error(`redirect ${to}`); },
  notFound: () => { throw new Error("404"); },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({ kind: "ok", active: { context: { tenantId: "t", actingRole: "auditor" } } }),
  appPool: async () => { throw new Error("no database here"); },
}));
const ZERO = { n: 0, base: 0, vat: 0, bounds_exceeded: false };
vi.mock("../../src/app/(app)/keuangan/pajak/data", async (orig) => ({ ...(await orig<object>()), loadPajak: async (p: string) => ({ kind: "ok", role: "finance", profile: null,
  s: { period: p, role: "finance", is_pkp: false, pkp_effective_from: null, npwp_set: true, gate_open: false, missing: [], block: "not_pkp", history: [],
    docs: { retail: { ...ZERO, pending: 0, mismatch: 0 }, faktur: ZERO, retur: ZERO, pembatalan: ZERO } },
  saldo: { on: false, value: 0, vat: 0, pending: [], decided: [], can_decide: false }, free: null, lost: [], ctx: {} }) }));
vi.mock("../../src/app/(app)/keuangan/buku-besar/data", async (orig) => ({ ...(await orig<object>()), loadBukuBesar: async () => ({ kind: "ok", role: "auditor", ctx: {}, branches: [],
  hx: { fractional: 0, unlinked: 0 }, j: { entries: [], accounts: [] },
  r: { status: { state: "preview", map_signed: false, map_version: "v", locked_periods: [] }, income: [], balance_sheet: [], retained: 0, trial_balance: [], net_income: 0, balanced: true, cash_flow: {} } }) }));

type Q = Record<string, string>;
type Page = (p: { searchParams: Promise<Q> }) => ReactElement<{ children: ReactElement<{ children: ReactElement<{ searchParams: Promise<Q> }, (p: { searchParams: Promise<Q> }) => Promise<ReactElement>> }> }>;
// The body of the page without its Suspense boundary, so a 404 or a redirect is thrown to the test.
async function open(page: Page, q: Q): Promise<string> {
  const body = page({ searchParams: Promise.resolve(q) }).props.children.props.children;
  const stream = await renderToReadableStream(await body.type(body.props));
  await stream.allReady;
  return new Response(stream).text();
}

describe("Laporan Audit", () => {
  const at = async (q: Q) => open((await import("../../src/app/(app)/laporan/audit/page")).default as unknown as Page, q);
  it("a period of more than 366 days: the limit in words, with the filter and its branch still there", async () => {
    const branch = "0193a000-0000-7000-8000-000000000001";
    const html = await at({ dari: "2024-01-01", sampai: "2025-06-30", cabang: branch });
    expect(html).toContain("Periode ini tidak dapat dipakai. Pilih paling lama 366 hari, sampai hari ini.");
    expect(html).toContain('aria-label="Pilih periode laporan"');
    expect(html).toContain(`name="cabang" value="${branch}"`);
    expect(await at({ dari: "x" })).toContain("Pilih paling lama 366 hari");
  });
  it("a branch that is no branch stays the 404 page", async () => {
    await expect(at({ cabang: "x" })).rejects.toThrow("404");
  });
});

describe.each([
  ["Pajak", async () => (await import("../../src/app/(app)/keuangan/pajak/page")).default, "npwp_missing", "Ekspor tidak dibuat. NPWP klinik belum diisi."],
  ["Jurnal & Buku Besar", async () => (await import("../../src/app/(app)/keuangan/buku-besar/page")).default, "pemetaan", "Ekspor tidak dibuat: pemetaan akun belum disetujui penanggung jawab keuangan klinik."],
] as const)("%s after a refused export", (_name, page, code, words) => {
  const at = async (q: Q) => open((await page()) as unknown as Page, q);
  it("says why; an unknown code says nothing", async () => {
    expect(await at({ ekspor: code })).toMatch(new RegExp(`role="alert"[^>]*data-slot="form-error"[\\s\\S]*${words}`));
    for (const q of [{}, { ekspor: "toString" }, { ekspor: "<b>x</b>" }] as Q[]) expect(await at(q)).not.toContain("Ekspor tidak dibuat");
  });
});
