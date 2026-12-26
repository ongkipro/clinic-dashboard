// Piutang & Kewajiban for one clinic, or up to a past day: the reader gives the staff debt without a check then (subledger_rollforward, 0269).
// The page read the check anyway and fell to its error screen as a whole.
import { renderToReadableStream } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { LEDGERS, type LedgerRoll, type Rollforward } from "../../src/modules/accounting/subledgers/subledgers";

const io = vi.hoisted(() => ({ d: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/keuangan/kewajiban", useSearchParams: () => new URLSearchParams(), redirect: () => undefined, notFound: () => undefined }));
vi.mock("../../src/app/(app)/keuangan/kewajiban/data", async (original) => ({ ...(await original<object>()), loadKewajiban: async () => ({ kind: "ok", ctx: { t: "t", b: "", r: "owner", s: "s" }, d: io.d, age: { total: 0, ages: [], old_patients: [] } }) }));
vi.mock("../../src/modules/org/context/store", () => ({ appPool: async () => null, requestContext: async () => ({ kind: "blocked" }) }));
const { default: Page } = await import("../../src/app/(app)/keuangan/kewajiban/page");

const roll = (closing: number): LedgerRoll => ({ opening: 0, closing, opening_complete: true, closing_complete: true, known_before_cutover: null, terms: {}, by_dim: {}, by_branch: {} });
const answer = (branch: string | null): Rollforward => ({
  role: "owner", from: "2026-11-01", to: "2026-11-30", branch_id: branch, can_record_vat: false, can_export: false, branches: [], staff: {}, aging: null,
  ledgers: { ...(Object.fromEntries(LEDGERS.map((l) => [l, roll(0)])) as Record<(typeof LEDGERS)[number], LedgerRoll>), staff_receivable: roll(125_000) },
  checks: { ...Object.fromEntries(LEDGERS.map((l) => [l, { level: "identity" }])), receipts: { level: "identity", received: 0, allocated: 0, unallocated: 0, mismatches: 0, ledger_mismatch: false } } as Rollforward["checks"],
  packages_expiring_30: 0,
  vat: { pkp_ever: false, cutover_at: null, closing_complete: true, opening_complete: true, periods: [], input_credits: [], payments: [] },
});

it.each([["b1", "Belum dicocokkan (tampilan cabang)"], [null, "Belum dicocokkan (tanggal lampau)"]])("staff debt without a check says it was not compared (clinic %s)", async (branch, said) => {
  io.d = answer(branch);
  const failed: unknown[] = [];
  const stream = await renderToReadableStream(Page({ searchParams: Promise.resolve({}) } as never), { onError: (e) => void failed.push(e) });
  await stream.allReady;
  const html = await new Response(stream).text();
  expect(failed).toEqual([]);
  expect(html).toContain("Rp125.000");
  expect(html).toContain(said);
});
