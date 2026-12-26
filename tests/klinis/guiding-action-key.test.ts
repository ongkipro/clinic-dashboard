// HYG-AUDIT-42 REVIEW-W8 m3: the "Saya BC Pembimbing" action's key rule, by behaviour. A known refusal (CommandError) moves n (the remounted
// form gets a new key); an unknown outcome and ERR_IDEMPOTENCY_CONFLICT keep n (the same key is re-sent, so a retry replays the stored answer);
// a success moves n. The request context, pool and command are stubbed; the SQL replay is in tests/commission/commission.test.ts.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import { CommissionError } from "../../src/modules/commission/commission";

const assign = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "bc", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/commission/commission", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/commission/commission")>()),
  assignGuidingBc: assign,
}));

const { guidingAction } = await import("../../src/app/(app)/pendampingan/actions");
const form = (key: string) => {
  const f = new FormData();
  f.set("key", key); f.set("visit", randomUUID()); f.set("plan", randomUUID());
  return f;
};
beforeEach(() => assign.mockReset());

describe("guidingAction key rule", () => {
  it("success: n moves; the acting BC's own staff id is sent with the form key", async () => {
    assign.mockResolvedValueOnce({ assignmentId: randomUUID(), state: "active", replayed: false });
    const k = randomUUID();
    const s = await guidingAction({ n: 3 }, form(k));
    expect(s).toMatchObject({ n: 4, ok: "Anda tercatat sebagai BC Pembimbing rencana ini." });
    expect(assign).toHaveBeenCalledWith({}, k, expect.any(String), "00000000-0000-7000-8000-0000000000bb");
  });
  it("known refusal: n moves (new key), the refusal is shown", async () => {
    assign.mockRejectedValueOnce(new CommissionError("ERR_INVALID_INPUT", "reason"));
    expect(await guidingAction({ n: 3 }, form(randomUUID()))).toMatchObject({ n: 4, error: "Rencana ini sudah punya BC Pembimbing lain. Muat ulang halaman." });
  });
  it("unknown outcome: n stays (same key on retry)", async () => {
    assign.mockRejectedValueOnce(new Error("connection lost"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await guidingAction({ n: 3 }, form(randomUUID()))).toMatchObject({ n: 3, error: "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya." });
  });
  it("ERR_IDEMPOTENCY_CONFLICT: n stays", async () => {
    assign.mockRejectedValueOnce(new CommandError("ERR_IDEMPOTENCY_CONFLICT"));
    expect((await guidingAction({ n: 3 }, form(randomUUID()))).n).toBe(3);
  });
});
