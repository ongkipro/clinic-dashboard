// Tambah Lead: a phone number as people say it (0812…) is stored in the +62 form, another text is refused with the typed values kept, and the source is
// chosen by the person, never filled in as "Datang langsung". Context, pool and command are stubbed; the SQL is proven in leads.test.ts.
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ create: vi.fn<(...args: unknown[]) => Promise<{ leadId: string }>>(async () => ({ leadId: "l1" })) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "central_cs" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/crm/leads/leads", async (real) => ({ ...(await real<object>()), createLead: m.create }));
vi.mock("../../src/modules/privacy/contacts/contacts", async (real) => ({ ...(await real<object>()), askedToBeRemoved: vi.fn(async () => false) }));
const { createLeadAction } = await import("../../src/app/(app)/lead/actions");

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ctx_t: "t", key: "00000000-0000-4000-8000-0000000000dd", contact_name: "Sari Sintetis", source: "phone", ...o })) f.set(k, v); return f; };
beforeEach(() => m.create.mockClear());

it.each([["0812-9001-0077", "+6281290010077"], ["6281290010077", "+6281290010077"], ["+62 812 9001 0077", "+6281290010077"], ["", undefined]])("the number %s is stored as %s", async (typed, stored) => {
  await createLeadAction({}, form({ contact_phone: typed }));
  expect(m.create.mock.calls[0]?.[2]).toMatchObject({ contactPhone: stored, source: "phone" });
});
it("refuses what is no phone number, and a lead without a source, keeping what was typed", async () => {
  expect(await createLeadAction({}, form({ contact_phone: "12" }))).toMatchObject({ n: 1, error: expect.stringContaining("Contoh: 081234567890"), values: { contact_phone: "12" } });
  expect(await createLeadAction({}, form({ source: "" }))).toMatchObject({ n: 1, error: "Pilih sumber lead.", values: { contact_name: "Sari Sintetis" } });
  expect(m.create).not.toHaveBeenCalled();
});
