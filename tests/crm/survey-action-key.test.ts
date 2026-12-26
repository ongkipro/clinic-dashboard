// HYG-AUDIT-22 /lead/survei "Catat Survei" action, by behaviour: posts the form's key and the chosen visit and score to recordSurvey,
// keeps n after an unknown outcome (the form keeps its key; the retry replays) and moves n after every known answer. Bad input is
// refused before any command. Context, pools and the command are stubbed; the SQL is proven in survey-record.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

const record = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "manager", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/crm/surveys/surveys", () => ({ recordSurvey: record }));

const { CommandError } = await import("../../src/lib/command");
const { surveyAction } = await import("../../src/app/(app)/lead/actions");

const VISIT = "00000000-0000-7000-8000-0000000000cc";
const form = (key: string, score: string, visit = VISIT) => {
  const f = new FormData();
  f.set("key", key);
  f.set("visit", visit);
  f.set("score", score);
  return f;
};

beforeEach(() => record.mockReset());

describe("Catat Survei key rule (HYG-AUDIT-22)", () => {
  it("keeps n after an unknown outcome and moves n after known answers", async () => {
    const key = crypto.randomUUID();
    record.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s1 = await surveyAction({ n: 2 }, form(key, "2"));
    expect(s1.n).toBe(2);
    expect(s1.error).toMatch(/belum pasti tersimpan/);
    expect(record.mock.calls[0][1]).toBe(key);
    expect(record.mock.calls[0][2]).toEqual({ visitId: VISIT, score: 2 });

    record.mockResolvedValueOnce({ surveyId: "s1", replayed: true });
    const s2 = await surveyAction(s1, form(key, "2"));
    expect(record.mock.calls[1][1]).toBe(key);
    expect(s2.n).toBe(3);
    expect(s2.ok).toMatch(/tindak lanjut dibuat/);

    record.mockRejectedValueOnce(Object.assign(new CommandError("ERR_IDEMPOTENCY_CONFLICT"), { reason: "visit_surveyed" }));
    const s3 = await surveyAction(s2, form(crypto.randomUUID(), "5"));
    expect(s3.n).toBe(3); // a conflict keeps the key (kasir/retry.ts): nothing is stored under it, pressing again asks the same
    expect(s3.error).toBe("Kunjungan ini sudah punya survei.");
  });

  it("refuses a bad score, visit or key before any command", async () => {
    // nothing reached the database, so the key stays with the form (HYG-AUDIT-96); only a broken key is replaced
    for (const [f, n] of [[form(crypto.randomUUID(), "6"), 0], [form(crypto.randomUUID(), "0"), 0], [form(crypto.randomUUID(), "4", "x"), 0], [form("not-a-key", "4"), 1]] as const) {
      const s = await surveyAction({ n: 0 }, f);
      expect(s.n).toBe(n);
      expect(s.error).toBeDefined();
    }
    expect(record).not.toHaveBeenCalled();
  });
});
