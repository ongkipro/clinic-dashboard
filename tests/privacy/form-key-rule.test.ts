// HYG-AUDIT-22 stale idempotency keys, by behaviour: /ekspor "Mulai Ekspor", /privasi/permintaan "Catat Permintaan" and
// /privasi "Terbitkan Versi Baru". Each form keys its hidden key input on the answer's n (a Key child remounted when n moves),
// so the rule lives in the action: it posts the form's key to the command, keeps n after an unknown outcome (the retry re-sends
// the same key and replays) and moves n after every known answer (success, replay or refusal: the next request gets a new key).
// Request context, pools and commands are stubbed; the SQL replay is proven in consent-publish-key.test.ts and the modules' tests.
import { beforeEach, describe, expect, it, vi } from "vitest";

const exportCmd = vi.hoisted(() => vi.fn());
const logDsr = vi.hoisted(() => vi.fn());
const publish = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("../../src/auth/instance", () => ({ getAuth: vi.fn(async () => ({ stepUp: async () => ({ at: 1 }), freshStepUp: async () => ({ at: 1 }) })) }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({
    kind: "ok",
    active: { context: { actingRole: "owner", tenantId: "00000000-0000-7000-8000-0000000000aa", staffId: "00000000-0000-7000-8000-0000000000bb" } },
  })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", async (orig) => ({ ...(await orig<object>()), withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/export/tenant.export", () => ({ requestTenantExport: exportCmd }));
vi.mock("../../src/modules/privacy/requests", async (orig) => ({ ...(await orig<typeof import("../../src/modules/privacy/requests")>()), logDsr }));
vi.mock("../../src/app/(app)/privasi/publish", () => ({ publishConsentTextKeyed: publish }));

const { CommandError } = await import("../../src/lib/command");
const { requestExportAction } = await import("../../src/app/(app)/ekspor/actions");
const { logDsrAction } = await import("../../src/app/(app)/privasi/permintaan/actions");
const { publishTextAction } = await import("../../src/app/(app)/privasi/actions");

const dropped = () => new Error("Connection terminated unexpectedly");
const form = (key: string, fields: Record<string, string> = {}) => {
  const f = new FormData();
  f.set("key", key);
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  exportCmd.mockReset();
  logDsr.mockReset();
  publish.mockReset();
});

describe("/ekspor Mulai Ekspor key rule", () => {
  it("sends the form key, keeps n after an unknown outcome and moves n after known answers", async () => {
    const key = crypto.randomUUID();
    exportCmd.mockRejectedValueOnce(dropped());
    const s1 = await requestExportAction({ n: 3 }, form(key, { totp_code: "123456" }));
    expect(s1.n).toBe(3);
    expect(s1.ok).toBeUndefined();
    expect(s1.error).toMatch(/belum pasti tersimpan/);
    expect(exportCmd.mock.calls[0][1]).toBe(key);

    exportCmd.mockResolvedValueOnce({ id: "e1", replayed: true });
    const s2 = await requestExportAction(s1, form(key, { totp_code: "123456" }));
    expect(exportCmd.mock.calls[1][1]).toBe(key);
    expect(s2.n).toBe(4);
    expect(s2.ok).toMatch(/sudah tercatat/);

    const refusal = Object.assign(new CommandError("ERR_RATE_LIMITED"), { reason: "exports" });
    exportCmd.mockRejectedValueOnce(refusal);
    const s3 = await requestExportAction(s2, form(crypto.randomUUID(), { totp_code: "123456" }));
    expect(s3.n).toBe(5);
    expect(s3.error).toMatch(/Terlalu banyak/);
  });
});

describe("/privasi/permintaan Catat Permintaan key rule", () => {
  const fields = { right: "access", requester_kind: "patient", channel: "in_person", received_at: "2026-12-01T09:00", confirm_received_at: "on" };
  it("keeps n after an unknown outcome, moves n after success, replay and refusal", async () => {
    const key = crypto.randomUUID();
    logDsr.mockRejectedValueOnce(dropped());
    const s1 = await logDsrAction({ n: 1 }, form(key, fields));
    expect(s1.n).toBe(1);
    expect(s1.error).toMatch(/belum pasti tersimpan/);
    expect(logDsr.mock.calls[0][1]).toBe(key);

    logDsr.mockResolvedValueOnce({ id: "d1", replayed: true });
    const s2 = await logDsrAction(s1, form(key, fields));
    expect(logDsr.mock.calls[1][1]).toBe(key);
    expect(s2).toMatchObject({ n: 2, createdId: "d1" });
    expect(s2.ok).toMatch(/sudah tercatat sebelumnya/);

    logDsr.mockResolvedValueOnce({ id: "d2", replayed: false });
    expect((await logDsrAction(s2, form(crypto.randomUUID(), fields))).n).toBe(3);

    logDsr.mockRejectedValueOnce(new CommandError("ERR_IDEMPOTENCY_CONFLICT"));
    const s4 = await logDsrAction({ n: 3 }, form(key, fields));
    expect(s4.n).toBe(3); // the key was used with other values, so the first sending may be stored: kept (kasir/retry.ts)
    expect(s4.ok).toBeUndefined();
  });

  it("returns the form's values with an unknown outcome (every restriction purpose), none with a success (review L3)", async () => {
    const f = form(crypto.randomUUID(), { ...fields, right: "restriction", patient_id: "" });
    f.append("requested_purposes", "marketing_wa");
    f.append("requested_purposes", "publication");
    logDsr.mockRejectedValueOnce(dropped());
    const s1 = await logDsrAction({ n: 1 }, f);
    expect(s1.values).toMatchObject({ right: "restriction", received_at: "2026-12-01T09:00", confirm_received_at: "on", requested_purposes: "marketing_wa,publication" });
    expect(s1.values).not.toHaveProperty("key");
    logDsr.mockResolvedValueOnce({ id: "d3", replayed: true });
    expect((await logDsrAction(s1, f)).values).toBeUndefined();
  });
});

describe("/privasi Terbitkan Versi Baru key rule", () => {
  const fields = { purpose: "marketing_wa", body: "Saya setuju menerima pesan WhatsApp promosi." };
  it("passes the form key to the keyed publish, keeps n after an unknown outcome, moves n after known answers", async () => {
    const key = crypto.randomUUID();
    publish.mockRejectedValueOnce(dropped());
    const s1 = await publishTextAction({ n: 5 }, form(key, fields));
    expect(s1.n).toBe(5);
    expect(publish.mock.calls[0][1]).toBe(key);
    expect(publish.mock.calls[0][2]).toEqual({ purpose: "marketing_wa", body: fields.body });

    publish.mockResolvedValueOnce({ id: "t1", version: 2, replayed: true });
    const s2 = await publishTextAction(s1, form(key, fields));
    expect(publish.mock.calls[1][1]).toBe(key);
    expect(s2.n).toBe(6);
    expect(s2.ok).toMatch(/Versi 2 sudah diterbitkan sebelumnya/);

    // The question said "versi 2"; somebody else's text became version 2 first, so this one (version 3) is undone and stays in the field.
    publish.mockResolvedValueOnce({ id: "t2", version: 3, replayed: false });
    const late = await publishTextAction(s2, form(crypto.randomUUID(), { ...fields, latest: "1" }));
    expect(late.ok).toBeUndefined();
    expect(late.error).toContain("Orang lain baru saja menerbitkan");
    expect(late.values?.body).toBe(fields.body);
    publish.mockResolvedValueOnce({ id: "t2", version: 3, replayed: false });
    expect((await publishTextAction(s2, form(crypto.randomUUID(), { ...fields, latest: "2" }))).ok).toBe("Versi 3 diterbitkan.");

    publish.mockRejectedValueOnce(new CommandError("ERR_FORBIDDEN"));
    const s3 = await publishTextAction(s2, form(crypto.randomUUID(), fields));
    expect(s3.n).toBe(7);
    expect(s3.error).toBeDefined();
  });
});
