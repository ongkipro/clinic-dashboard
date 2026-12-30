// Persetujuan Dokter actions (PR-66): session, stale context and role are checked before anything of the form is read, so a refused caller
// never gets a field error and never makes the server read the photo.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestContext = vi.hoisted(() => vi.fn());
const stale = vi.hoisted(() => vi.fn(() => false));
const record = vi.hoisted(() => vi.fn(async () => ({ id: "x" })));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext, appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: stale, renderedContext: vi.fn() }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/public-site", async (original) => ({ ...(await original<object>()), recordDoctorConsent: record }));

const { DoctorListingError } = await import("../../src/modules/public-site");
const { saveDoctorConsentAction } = await import("../../src/app/(app)/situs/dokter/actions");

const DOC = "00000000-0000-7000-8000-0000000000d1", OTHER = "00000000-0000-7000-8000-0000000000d2";
const as = (actingRole: string, staffId = OTHER) => requestContext.mockResolvedValue({ kind: "ok", active: { context: { actingRole, staffId, tenantId: "t" } } });
const read = vi.spyOn(Blob.prototype, "arrayBuffer");
const form = (over: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ key: crypto.randomUUID(), staffId: DOC, agree: "on", showPhoto: "on", publicSlug: "!", displayName: "", ...over })) f.set(k, v);
  f.set("photo", new Blob([new Uint8Array(1000)]), "dokter.png");
  return f;
};
beforeEach(() => { read.mockClear(); record.mockClear(); stale.mockReturnValue(false); });

describe("Simpan Persetujuan checks the caller first", () => {
  it("no session: to sign-in, whatever the form holds", async () => {
    requestContext.mockResolvedValue({ kind: "redirect", to: "/masuk" });
    await expect(saveDoctorConsentAction({}, form({ agree: "" }))).rejects.toThrow("redirect:/masuk");
    expect(read).not.toHaveBeenCalled();
  });

  it("a stale context wins over a field error", async () => {
    as("owner");
    stale.mockReturnValue(true);
    expect(await saveDoctorConsentAction({}, form({ agree: "" }))).toMatchObject({ error: "stale" });
    expect(read).not.toHaveBeenCalled();
  });

  it.each(["marketing", "admin_pusat", "doctor"])("%s may not record this doctor's consent, and the photo is not read", async (role) => {
    as(role);
    expect((await saveDoctorConsentAction({}, form())).error).toMatch(/tidak dapat mencatat persetujuan/);
    expect(read).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it("an allowed caller gets the field errors, keeps the key, and a valid form is written", async () => {
    as("owner");
    expect(await saveDoctorConsentAction({ n: 2 }, form({ acknowledgementRef: "Formulir 1" }))).toMatchObject({ error: expect.stringMatching(/Foto tidak dapat dipakai/), n: 2 });
    expect((await saveDoctorConsentAction({}, form({ showPhoto: "" }))).error).toMatch(/bukti persetujuan/);
    const ok = form({ showPhoto: "", publicSlug: "dr-nadia", displayName: "dr. Nadia", acknowledgementRef: "Formulir 1" });
    await expect(saveDoctorConsentAction({}, ok)).rejects.toThrow(`redirect:/situs/dokter/${DOC}?ok=disetujui`);
    expect(record).toHaveBeenCalledWith(expect.anything(), ok.get("key"), expect.objectContaining({ staffId: DOC, acknowledgementRef: "Formulir 1" }), null);
    as("doctor", DOC);
    await expect(saveDoctorConsentAction({}, form({ showPhoto: "", publicSlug: "dr-nadia", displayName: "dr. Nadia", acknowledgementRef: "x" }))).rejects.toThrow("redirect:");
    expect(record).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ acknowledgementRef: null }), null);
  });

  it("a clinic that is suspended or closed reads that, not that the person may not record it", async () => {
    as("owner");
    for (const reason of ["tenant_not_live", "tenant_closed"]) {
      record.mockRejectedValueOnce(new DoctorListingError("ERR_FORBIDDEN", reason));
      expect((await saveDoctorConsentAction({}, form({ showPhoto: "", publicSlug: "dr-nadia", displayName: "dr. Nadia", acknowledgementRef: "Formulir 1" }))).error, reason).toMatch(/klinik belum dibuka, sedang ditangguhkan/);
    }
  });

  it("G5: keeps the stored photo when showPhoto is on without a new file, keepPhoto=ya and replaces set; maps photo_missing", async () => {
    as("owner");
    const priorId = crypto.randomUUID();
    const noFile = (over: Record<string, string> = {}) => {
      const f = form({ showPhoto: "on", publicSlug: "dr-nadia", displayName: "dr. Nadia", acknowledgementRef: "Formulir 1", ...over });
      f.delete("photo");
      return f;
    };
    // Without keepPhoto or replaces -> still refused
    expect((await saveDoctorConsentAction({}, noFile())).error).toBe("Pilih foto dokter, atau matikan Tampilkan foto.");
    expect((await saveDoctorConsentAction({}, noFile({ keepPhoto: "ya" }))).error).toBe("Pilih foto dokter, atau matikan Tampilkan foto.");

    // With keepPhoto=ya and replaces -> calls recordDoctorConsent with keepPhoto: true
    await expect(saveDoctorConsentAction({}, noFile({ keepPhoto: "ya", replaces: priorId }))).rejects.toThrow(`redirect:/situs/dokter/${DOC}?ok=disetujui`);
    expect(record).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ showPhoto: true, keepPhoto: true, photoBytes: null }), priorId);

    // Server photo_missing -> clear Indonesian refusal
    record.mockRejectedValueOnce(new DoctorListingError("ERR_INVALID_INPUT", "photo_missing"));
    expect((await saveDoctorConsentAction({}, noFile({ keepPhoto: "ya", replaces: priorId }))).error).toBe(
      "Foto yang tersimpan sudah tidak ada. Pilih foto dokter lagi, atau matikan Tampilkan foto.",
    );
  });
});
