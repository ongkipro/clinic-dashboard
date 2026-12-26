// Outside review of 24 Dec 2026 (p-stock): what a refused form keeps. A code of the authenticator works once, so it is asked only after the session and the
// rendered context hold; ticks and quantities come back; a refusal before the database keeps the key; the questions of an intake are its own visit's. No database.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";

const io = vi.hoisted(() => ({ rc: null as unknown, codes: 0, confirm: vi.fn(), visit: vi.fn(), send: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc, appPool: async () => ({}) }));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => { io.codes++; return null; }, freshStepUp: async () => null }) }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
vi.mock("../../src/modules/pharmacy/pharmacy", async (real) => ({ ...(await real<object>()), confirmSelection: io.confirm }));
vi.mock("../../src/modules/clinical/intake/intake", async (real) => ({ ...(await real<object>()), saveIntake: async () => ({ ok: true }), sendIntake: io.send, visitIntake: io.visit }));
vi.mock("../../src/modules/clinical/plans/plans", async (real) => ({ ...(await real<object>()), setGoals: async () => {} }));

const { moveAction } = await import("../../src/app/(app)/pemeriksaan/_serah/actions");
const { sendToKasirAction } = await import("../../src/app/(app)/pemeriksaan/actions");
const { compareAction } = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const { finishAction } = await import("../../src/app/(app)/ruang/actions");
const { noteAction } = await import("../../src/app/(app)/ruang/record-actions");
const { performerAction } = await import("../../src/app/(app)/ruang/performer-actions");
const { endRefusalAction, refuseAction } = await import("../../src/app/(app)/persetujuan-tindakan/actions");
const { saveAction } = await import("../../src/app/(app)/pendampingan/actions");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CTX = { ctx_t: U(1), ctx_r: "doctor", ctx_b: U(2) };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ...CTX, key: U(9), ...o })) f.append(k, v); return f; };
type S = { n?: number; error?: string; values?: Record<string, string> };
type Act = (p: S, f: FormData) => Promise<S>;
beforeEach(() => {
  io.rc = { kind: "active", active: { context: { tenantId: U(1), staffId: U(3), actingRole: "doctor", activeBranchId: U(2) } } };
  io.codes = 0;
  for (const f of [io.confirm, io.visit, io.send]) f.mockReset();
});

describe("a code is asked only when the session and the page still hold", () => {
  const SIGNED: [string, Act, Record<string, string>][] = [
    ["Tutup Pemeriksaan", moveAction as Act, { visit: U(4), exam: U(5), from: U(6), move: "end", reason: "Dokter berhenti", totp_code: "123456" }],
    ["Selesai Tindakan", finishAction as Act, { execution: U(5), outcome: "completed", note: "Catatan uji", totp_code: "123456" }],
    ["Catatan Tindakan", noteAction as Act, { execution: U(5), body: "Catatan uji", sign: "on", totp_code: "123456" }],
    ["Koreksi Pelaksana", performerAction as Act, { execution: U(5), staff: U(6), reason: "Salah pilih", totp_code: "123456" }],
  ];
  it.each(SIGNED)("%s", async (_n, act, o) => {
    expect((await act({ n: 4 }, fd({ ...o, ctx_b: U(7) }))).error).not.toMatch(/autentikator/); // another branch meanwhile
    io.rc = { kind: "redirect", to: "/masuk" };
    await expect(act({ n: 4 }, fd(o))).rejects.toThrow("redirect /masuk");
    expect(io.codes).toBe(0);
  });
  it.each(SIGNED)("%s: a wrong code is said, the key stays", async (_n, act, o) => {
    expect(await act({ n: 4 }, fd(o))).toMatchObject({ error: expect.stringMatching(/autentikator/), n: 4 });
    expect(io.codes).toBe(1);
  });
});

describe("what was chosen comes back", () => {
  const two = { visit: U(4), item: U(10), [`qty_${U(10)}`]: "2", [`qty_${U(11)}`]: "7" };
  const kept = { [`item_${U(10)}`]: "1", [`qty_${U(10)}`]: "2", [`qty_${U(11)}`]: "7" };
  it("Kirim ke Kasir: refused by the database, a wrong quantity, nothing ticked", async () => {
    io.confirm.mockRejectedValue(new CommandError("ERR_INVALID_INPUT", "quantity"));
    expect(await sendToKasirAction({ n: 4 }, fd(two))).toMatchObject({ error: expect.any(String), n: 5, values: kept });
    expect(await sendToKasirAction({ n: 4 }, fd({ ...two, [`qty_${U(10)}`]: "abc" }))).toMatchObject({ n: 4, values: { ...kept, [`qty_${U(10)}`]: "abc" } });
    expect((await sendToKasirAction({ n: 4 }, fd({ visit: U(4), [`qty_${U(11)}`]: "7" }))).values).toEqual({ [`qty_${U(11)}`]: "7" });
  });
  it("Bandingkan: the same photo twice, another branch", async () => {
    expect((await compareAction({}, fd({ a: U(1), b: U(1) }))).values).toEqual({ a: U(1), b: U(1) });
    expect((await compareAction({}, fd({ a: U(1), b: U(2), ctx_b: U(7) }))).values).toEqual({ a: U(1), b: U(2) });
  });
});

it("Persetujuan: a refusal before the database keeps the key of an earlier attempt", async () => {
  expect(await refuseAction({ n: 4 }, fd({ visit: U(4), plan: U(5), shown: "teks", item: U(6), reason: "x" }))).toMatchObject({ error: expect.any(String), n: 4 });
  expect(await endRefusalAction({ n: 4 }, fd({ visit: U(4), consent: U(5), reason: "x" }))).toMatchObject({ error: expect.any(String), n: 4 });
  expect(await endRefusalAction({ n: 4 }, fd({ visit: U(4), consent: U(5), reason: "Setuju", ctx_b: U(7) }))).toMatchObject({ n: 4 });
});

it("Pendampingan: an intake sent with another visit's id is refused, not judged by that visit's questions", async () => {
  io.visit.mockResolvedValue({ visit: { serviceCategory: null, checkedInAt: new Date() }, patient: { sex: "male", birthDate: "1990-01-01" }, intake: { id: U(21) }, history: [], visitsBefore: [] });
  const s = await saveAction({ n: 4 }, fd({ intake: U(20), visit: U(4), intent: "send", send_key: U(8), complaint: "Keluhan uji", ans_allergy: "no", ans_medication: "no", ans_condition: "no", ans_pregnancy: "no" }));
  expect(s).toMatchObject({ error: expect.stringMatching(/tidak ditemukan/) });
  expect(io.send).not.toHaveBeenCalled();
});
