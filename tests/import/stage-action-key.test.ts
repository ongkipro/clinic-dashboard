// HYG-AUDIT-5 review F3: the "Simpan untuk Persetujuan" action's key rule, by behaviour. The action posts the form's
// key as the staging command key; an unknown outcome keeps n (the view keys its hidden key input on n and the edit
// count, so the same key is re-sent on retry), and every known answer (success, replay, refusal) moves n (a new key).
// The request context, pools and executor are stubbed; the SQL replay itself is proven in executor-path.test.ts.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const stage = vi.hoisted(() => vi.fn());
const page = vi.hoisted(() => ({ stale: false }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "owner", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => page.stale }));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) =>
    fn({ query: async () => ({ rows: [{ id: "00000000-0000-7000-8000-0000000000cc", code: "jkt" }] }) })),
}));
vi.mock("../../src/app/(app)/pasien/impor/executor", () => ({
  ExecutorUnavailableError: class extends Error {},
  executorPool: vi.fn(async () => ({})),
  importDek: vi.fn(async () => ({ dek: Buffer.alloc(32, 7), version: 1 })),
}));
vi.mock("../../src/modules/import", async (orig) => ({
  ...(await orig<typeof import("../../src/modules/import")>()),
  assertImportStagingGate: vi.fn(async () => undefined),
  importHmacKey: () => Buffer.alloc(32, 1),
  stageForApproval: stage,
}));

const { executorPool, ExecutorUnavailableError } = await import("../../src/app/(app)/pasien/impor/executor");
const { stageImportBatchAction } = await import("../../src/app/(app)/pasien/impor/actions");

const form = (key: string) => {
  const f = new FormData();
  f.set("key", key);
  f.set("cutover", "2026-11-25");
  return f;
};
const ok = { batchId: randomUUID(), state: "validated", validationRevision: 1, rowCount: 1, validatedManifestSha256: "a".repeat(64) };

describe("stageImportBatchAction key rule (HYG-AUDIT-5 F3)", () => {
  beforeEach(() => stage.mockReset());

  it("sends the form key, keeps n after an unknown outcome and moves n after known answers", async () => {
    const key = randomUUID().toUpperCase();
    // Unknown outcome (e.g. the connection dropped around commit): n stays, so the view keeps the same key.
    stage.mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s1 = await stageImportBatchAction({ n: 4 }, form(key));
    expect(s1.n).toBe(4);
    expect(s1.error).toMatch(/belum pasti tersimpan/);
    expect(stage.mock.calls[0][1].commandKey).toBe(key.toLowerCase());

    // The retry re-sends that key; the server answers the staged batch (replay): a known answer, n moves.
    stage.mockResolvedValueOnce({ ...ok, replayed: true });
    const s2 = await stageImportBatchAction(s1, form(key));
    expect(stage.mock.calls[1][1].commandKey).toBe(key.toLowerCase());
    expect(s2.n).toBe(5);
    expect(s2.ok).toMatch(/sudah tersimpan sebelumnya, jadi tidak ada batch baru/);

    // A fresh stage is a known answer too.
    stage.mockResolvedValueOnce(ok);
    expect((await stageImportBatchAction(s2, form(randomUUID()))).n).toBe(6);

    // A known refusal (rolled back in SQL) moves n, and a content conflict is told to the Owner, never shown as saved.
    stage.mockRejectedValueOnce(new Error("ERR_IDEMPOTENCY_CONFLICT: an import batch with this key exists"));
    const s4 = await stageImportBatchAction({ n: 6 }, form(key));
    expect(s4.n).toBe(7);
    expect(s4.ok).toBeUndefined();
    expect(s4.error).toMatch(/berbeda dari batch yang sudah tersimpan/);
  });

  it("takes the CSV files only: a posted JSON payload is not read (owner question 20)", async () => {
    stage.mockResolvedValue(ok);
    const f = form(randomUUID());
    f.set("payload_json", JSON.stringify({ patients: [{ externalId: "X1" }] }));
    f.set("sheet_patients", "kode_pasien,nama,tanggal_lahir,jenis_kelamin,kode_cabang\nA1,Satu Contoh,1990-05-17,perempuan,JKT\n");
    await stageImportBatchAction({}, f);
    expect(stage.mock.calls[0][1].input).toMatchObject({ cutoverDate: "2026-11-25", patients: [{ externalId: "A1" }], packages: [] });
    stage.mockClear();
    f.set("sheet_patients", "nama\nSatu Contoh\n");
    expect((await stageImportBatchAction({}, f)).error).toMatch(/belum bisa dibaca/);
    expect(stage).not.toHaveBeenCalled();
  });

  it("a refusal before staging keeps n: after an unknown outcome the key is the one to keep (HYG-AUDIT-96)", async () => {
    page.stale = true;
    expect(await stageImportBatchAction({ n: 4 }, form(randomUUID()))).toMatchObject({ n: 4, error: "stale" });
    page.stale = false;
    const f = form(randomUUID());
    f.set("sheet_patients", "nama\nSatu Contoh\n");
    expect(await stageImportBatchAction({ n: 4 }, f)).toMatchObject({ n: 4, error: expect.stringMatching(/belum bisa dibaca/) });
    vi.mocked(executorPool).mockRejectedValueOnce(new ExecutorUnavailableError());
    expect(await stageImportBatchAction({ n: 4 }, form(randomUUID()))).toMatchObject({ n: 4, error: expect.stringMatching(/belum disiapkan/) });
    expect(stage).not.toHaveBeenCalled();
  });

  it("refuses a form without a valid key before staging anything", async () => {
    const s = await stageImportBatchAction({ n: 1 }, form("not-a-key"));
    expect(s.n).toBe(2);
    expect(s.error).toBeDefined();
    expect(stage).not.toHaveBeenCalled();
  });
});
