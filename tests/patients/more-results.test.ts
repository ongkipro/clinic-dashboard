// Wave 37 (row 4): five searches of a patient show 20 rows at most; when the database has a 21st, the page says so. The read is replaced;
// the 21st row itself is proven in tests/patients and tests/cashier with the functions of 0667.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ ctx: null as unknown, hits: [] as unknown[], answers: {} as Record<string, object> }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: (run: { name: string }) => [io.answers[run.name] ?? {}, () => undefined, false] };
});
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, replace: () => {} }), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: () => { throw new Error("redirect"); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: io.ctx } }), appPool: async () => ({}) }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<typeof import("../../src/db/rls/context")>()), withTenantContext: async () => io.hits }));

vi.mock("../../src/app/(app)/kasir/kept", async (orig) => ({ ...(await orig<typeof import("../../src/app/(app)/kasir/kept")>()), useOpener: () => ({ open: true, toggle: () => {}, form: null, button: null }) })); // drawn open

const { renderedContext } = await import("../../src/modules/org/context/context");
const { MORE_PATIENTS } = await import("../../src/components/patients/label");
const { searchAction } = await import("../../src/app/(app)/pasien/baru/actions");
const { Registration } = await import("../../src/app/(app)/pasien/baru/forms");
const { findPatientAction: jadwalFind } = await import("../../src/app/(app)/jadwal/actions");
const { FindPatient } = await import("../../src/app/(app)/jadwal/forms");
const { findPatientAction: kasirFind } = await import("../../src/app/(app)/kasir/actions");
const { IssueForm } = await import("../../src/app/(app)/kasir/forms");
const { AddBeneficiaryForm } = await import("../../src/app/(app)/kasir/paket-saldo/forms");
const { balanceSearchAction } = await import("../../src/app/(app)/kasir/paket-saldo/search-action");
const { BalanceSearch } = await import("../../src/app/(app)/kasir/paket-saldo/search");

const U = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
io.ctx = { tenantId: U(1), actingRole: "fo_cashier", activeBranchId: U(2), staffId: U(3) };
const ctx = renderedContext(io.ctx as never);
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ctx_t: ctx.t, ctx_r: ctx.r, ctx_b: ctx.b, ...o })) f.set(k, v);
  return f;
};
const people = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: U(100 + i), fullName: `Sari ${i}`, name: `Sari ${i}`, mrn: `RM-${String(i).padStart(6, "0")}`, birthYear: 1990, maskedPhone: null, balance: 0, active_packages: 0,
}));
type Answer = { matches?: unknown[]; hits?: unknown[]; more?: boolean };
beforeEach(() => { io.answers = {}; });

describe.each<[string, (f: FormData) => Promise<object>, string, () => string]>([
  ["Pendaftaran Pasien", (f) => searchAction({}, f), "searchAction", () => renderToStaticMarkup(createElement(Registration, { ctx, branches: [], needsBranch: false }))],
  ["Jadwal", (f) => jadwalFind({}, f), "findPatientAction", () => renderToStaticMarkup(createElement(FindPatient, { ctx, onPick: () => {} } as never))],
  ["Jual Cepat", (f) => kasirFind({}, f), "findPatientAction", () => renderToStaticMarkup(createElement(IssueForm, { ctx, branch: U(2), initial: [], options: [], label: "Terbitkan", tz: "Asia/Jakarta" }))],
  ["Penerima Manfaat", (f) => kasirFind({}, f), "findPatientAction", () => renderToStaticMarkup(createElement(AddBeneficiaryForm, { ctx, pkg: U(9) }))],
  ["Paket & Saldo", (f) => balanceSearchAction({}, f), "balanceSearchAction", () => renderToStaticMarkup(createElement(BalanceSearch, { ctx }))],
])("%s", (_name, run, action, page) => {
  it.each([[20, false], [21, true]])("%i found", async (found, more) => {
    io.hits = people(found);
    const s = await run(form({ q: "sari", by: "name" })) as Answer;
    expect([(s.matches ?? s.hits)?.length, s.more]).toEqual([20, more]);
    io.answers = { [action]: s };
    const html = page();
    expect(html).toContain("Sari 19");
    expect(html.includes(MORE_PATIENTS)).toBe(more);
  });
});
