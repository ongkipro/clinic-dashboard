// PAGE-FIXES P16: SATUSEHAT's answer in plain words, and one save for every practitioner's IHS number (the action writes changed numbers only,
// all in one transaction, and says why when it writes nothing).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { explain, issuesOf, noResend, visitName } from "../../../src/app/(app)/satusehat/labels";

const link = vi.fn<(...a: unknown[]) => Promise<object>>(async () => ({ ok: true }));
const transactions = vi.fn();
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;push;${to};303;`, to }); }, unstable_rethrow: (e: { digest?: string }) => { if (e?.digest) throw e; } }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, refresh: () => undefined }));
vi.mock("../../../src/modules/org/context/store", () => ({ appPool: async () => ({}), requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "facility_head" } } }) }));
vi.mock("../../../src/modules/org/context/context", async (o) => ({ ...(await o<object>()), staleContext: () => false }));
vi.mock("../../../src/db/rls/context", async (o) => ({ ...(await o<object>()), withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => { transactions(); return fn({}); } }));
vi.mock("../../../src/modules/integrations/satusehat/satusehat", async (o) => ({ ...(await o<object>()), linkPractitioner: link }));

describe("a rejected answer in plain words", () => {
  const body = (...issue: object[]) => ({ resourceType: "OperationOutcome", issue });
  it("names the part, the cause and what to do; the provider's own text never appears", () => {
    const out = issuesOf(body({ severity: "error", code: "invalid", diagnostics: "Period end before start", expression: ["Encounter.period"] }), null, null);
    expect(out).toEqual([{ part: "Waktu kunjungan", cause: "Isinya tidak sesuai dengan aturan SATUSEHAT.", todo: expect.stringContaining("Kirim Ulang") }]);
    expect(JSON.stringify(out)).not.toMatch(/Period|invalid/);
  });
  it("an unknown code falls back to the support line; an unknown field has no part", () => {
    expect(explain("x-baru", "Encounter.xyz")).toEqual({ part: null, cause: "SATUSEHAT menolak data ini.", todo: "Hubungi dukungan." });
    expect(explain(null, "constructor.constructor").part).toBeNull();
  });
  it("the same summary once, errors before warnings, indexes in the path ignored", () => {
    expect(issuesOf(body({ severity: "error", code: "required", expression: ["Encounter.participant[0].individual"] }, { severity: "error", code: "required", expression: ["Encounter.participant[1].individual"] },
      { severity: "warning", code: "code-invalid", expression: ["Encounter.class"] }), null, null).map((x) => x.part)).toEqual(["Tenaga kesehatan"]);
  });
  it("another shape is read by the recorded code and path", () => {
    for (const b of [null, "teks", { issue: "x" }, { issue: [null, 3] }]) expect(issuesOf(b, "not-found", "Encounter.location[0]")[0].part).toBe("Ruang periksa");
  });
  it("without Kirim Ulang the page says why, by the data's state now", () => {
    expect(noResend("confirmed")).toContain("sudah diterima");
    expect(noResend("queued")).toContain("antrean");
    expect(noResend(null)).toContain("mode SATUSEHAT yang lain");
    for (const s of ["exception", "held", "withdrawal_pending"]) expect(noResend(s)).toContain("tidak bisa dikirim ulang");
  });
  it("a visit is named by patient and time, never by an id", () => {
    expect(visitName({ patient_name: "Siti", visit_at: "2026-12-01T03:00:00Z" })).toMatch(/^Siti · .*2026/);
    expect(visitName({})).toBe("Kunjungan");
  });
});

describe("one save for every practitioner", () => {
  const S = ["00000000-0000-7000-8000-000000000001", "00000000-0000-7000-8000-000000000002", "00000000-0000-7000-8000-000000000003"];
  const KEY = "00000000-0000-4000-8000-00000000000a";
  const send = async (now: string[], was: string[]) => {
    const { practitionersAction } = await import("../../../src/app/(app)/satusehat/actions");
    const f = new FormData();
    f.set("key", KEY);
    S.forEach((s, i) => { f.set(`ihs:${s}`, now[i]); f.set(`was:${s}`, was[i]); });
    return practitionersAction({ n: 4 }, f).catch((e: { to?: string }) => { if (e.to) return { to: e.to }; throw e; });
  };
  beforeEach(() => { link.mockClear(); transactions.mockClear(); });
  it("writes the changed numbers only, in one transaction, each with its own key", async () => {
    expect(await send(["N10000001", "", "N10000009"], ["N10000001", "", "N10000003"])).toMatchObject({ to: expect.stringContaining("ok=nakes") });
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(link.mock.calls.map((c) => c.slice(1))).toEqual([[`${KEY}:${S[2]}`, { staffId: S[2], ihs: "N10000009" }]]);
  });
  it("nothing changed, a cleared number and a wrong number write nothing, say why and keep what was typed", async () => {
    expect(await send(["", "", ""], ["", "", ""])).toMatchObject({ error: "Belum ada nomor yang diisi atau diubah.", n: 5 });
    expect(await send(["", "", ""], ["N10000001", "", ""])).toMatchObject({ fields: { [`ihs:${S[0]}`]: expect.stringContaining("tidak bisa dikosongkan") } });
    expect(await send(["N10000001", "x!", ""], ["", "", ""])).toMatchObject({ fields: { [`ihs:${S[1]}`]: expect.stringContaining("3 sampai 64") }, values: { [`ihs:${S[0]}`]: "N10000001" } });
    // every wrong number is marked at once, not one per press
    expect(await send(["x!", "ok-1", "y!"], ["", "", ""])).toMatchObject({ fields: { [`ihs:${S[0]}`]: expect.any(String), [`ihs:${S[2]}`]: expect.any(String) } });
    expect(link).not.toHaveBeenCalled();
  });
});
