// What a doctor, nurse or therapist meets on the way through a visit: the allergy that stands in a medicine's name, the photo consent on the
// photo card itself, the step the room is waiting for, and an account that cannot sign yet. Pure rendering, no database.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "../../src/app/(app)/ruang/track";
import { controlForPatient } from "../../src/app/(app)/ruang/record-text";
import { allergiesInName } from "../../src/app/(app)/pemeriksaan/labels";

const io = vi.hoisted(() => ({ paths: [] as string[], answer: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => { io.paths.push(p); } }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => ({ kind: "ok", active: { context: { actingRole: "doctor", activeBranchId: "b1" } } }), appPool: async () => ({}) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async () => ({ ok: true }) }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: (_a: unknown, first: object) => [Object.keys(io.answer).length ? io.answer : first, () => undefined, false] };
});
beforeEach(() => { io.paths.length = 0; io.answer = {}; });

const { ResepPanel } = await import("../../src/app/(app)/pemeriksaan/resep");
const { PhotoPanel } = await import("../../src/app/(app)/pemeriksaan/_media/photos");
const { FinishForm } = await import("../../src/app/(app)/ruang/forms");
const { NoteForm } = await import("../../src/app/(app)/ruang/record-forms");
const { finished, isReady, nextPatient } = await import("../../src/app/(app)/ruang/order");
const consent = await import("../../src/app/(app)/pasien/[id]/actions");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const ctx = { r: "doctor" } as never;

describe("an allergy in the name of a medicine", () => {
  it("is found by whole words, in any case, and never by a common word or a denied allergy", () => {
    expect(allergiesInName(["Klindamisin", "Lidokain"], "Gel KLINDAMISIN 1%")).toEqual(["Klindamisin"]);
    expect(allergiesInName(["alergi obat krim"], "Krim Tretinoin 0,05%")).toEqual([]);
    expect(allergiesInName(["Tidak ada alergi"], "Alergi Test")).toEqual([]);
    expect(allergiesInName(["Lido"], "Lidokain 2%")).toEqual([]);
    expect(allergiesInName([], "Lidokain 2%")).toEqual([]);
  });
  const rx = (state: "draft" | "signed") => ({ id: U(1), state, mine: true, prescriber: "dr. Uji", is_acute: false, signed_at: "2026-12-24T01:00:00Z", valid_until: null, valid_days: null, released: [], sentBack: {},
    items: [{ id: U(2), item: { id: U(3), name: "Gel Klindamisin 1%", unit: "tube" }, quantity: 1, signa: "Oles tipis", kfa_code: null, external_use: true, supply_days: null, repeats: 0, dispensing: null }] });
  const panel = (state: "draft" | "signed", allergies: string[]) => text(renderToStaticMarkup(createElement(ResepPanel, { ctx, visit: U(4), prescriptions: [rx(state)], catalog: [], planVersions: [], canWrite: true, allergies } as never)));
  it("stands on the line before the signature, stays on a signed one, and is absent without a match", () => {
    expect(panel("draft", ["Klindamisin"])).toContain("Pasien alergi Klindamisin. Periksa lagi sebelum menandatangani.");
    const signed = panel("signed", ["Klindamisin"]);
    expect(signed).toContain("Pasien alergi Klindamisin.");
    expect(signed).not.toContain("Periksa lagi");
    expect(panel("draft", ["Lidokain"])).not.toContain("Pasien alergi");
  });
});

describe("photo consent on the photo card", () => {
  const path = `/pemeriksaan/${U(4)}`;
  const card = (consentText: unknown) => renderToStaticMarkup(createElement(PhotoPanel, { ctx, path, photos: [], documents: [], upload: { patient: U(5), visit: U(4) }, consent: false, consentText, compare: false, initial: null, treatments: [] } as never));
  it("who may record it gets the text and the form there; a nurse is told whom to ask; without a published text nobody gets a form", () => {
    const open = card({ id: U(6), version: 2, body: "Teks foto klinis" });
    expect(open).toContain("Teks foto klinis");
    expect(open).toContain("Catat Persetujuan");
    expect(open).toContain(`value="${path}"`);
    const nurse = card(undefined);
    expect(text(nurse)).toContain("Minta dokter, Beauty Consultant, atau front office mencatatnya dulu.");
    expect(nurse).not.toContain("Catat Persetujuan");
    expect(card(null)).not.toContain("Catat Persetujuan");
  });
  it("refreshes the page it was recorded on, and no other address a form could post", async () => {
    const send = async (p: string) => {
      const f = new FormData();
      for (const [k, v] of Object.entries({ key: U(7), patient: U(5), purpose: "clinical_photo", channel: "in_person", text: U(6), version: "2", path: p })) f.append(k, v);
      io.paths.length = 0;
      await consent.grantAction({}, f);
      return [...io.paths];
    };
    expect(await send(path)).toEqual([`/pasien/${U(5)}`, path]);
    expect(await send("/kasir")).toEqual([`/pasien/${U(5)}`]);
  });
});

describe("the step the room waits for", () => {
  const steps = { intake: "not_started", doctor: "done", selection: "done", consent: "done", payment: "done", preparation: "not_needed", treatment: "not_started", dispensing: "in_progress" };
  const at = (x: object) => track({ steps: { ...steps, ...x } as never, closed: false, blocker: null }).states.Tindakan;
  it("is the treatment once everything before it is done, also while a medicine waits at the pharmacy", () => {
    expect(at({})).toBe("berjalan");
    expect(at({ payment: "in_progress" })).toBe("belum");
    expect(at({ consent: "not_started" })).toBe("belum");
    expect(at({ treatment: "done" })).toBe("selesai");
  });
});

describe("an account without an authenticator", () => {
  const r = (may: string) => ({ execution_id: "e1", name: "Peeling", may, notes: [] }) as never;
  it("may write the note and is shown where to set up the authenticator, not a code field that can never be right", () => {
    const html = renderToStaticMarkup(createElement(NoteForm, { ctx, r: r("sign"), factor: false }));
    expect(html).toContain('href="/saya/keamanan"');
    expect(text(html)).toContain("Tulis Tanpa Tanda Tangan");
    expect(text(html)).not.toContain("Tulis dan Tanda Tangani");
    expect(renderToStaticMarkup(createElement(NoteForm, { ctx, r: r("write"), factor: false }))).not.toContain("/saya/keamanan");
  });
  it("finishes a treatment without a code field", () => {
    io.answer = { error: "x" };
    const form = (factor: boolean) => renderToStaticMarkup(createElement(FinishForm, { ctx, execution: "e1", lines: [], signer: true, factor }));
    expect(form(true)).toContain('name="totp_code"');
    expect(form(false)).not.toContain('name="totp_code"');
    expect(form(false)).toContain('href="/saya/keamanan"');
  });
});

describe("the control visit on the aftercare print", () => {
  it("names the appointment once it is made, else the day the room asked for, and nothing when the patient does not want one", () => {
    const c = (x: object) => controlForPatient({ wanted_on: "2027-01-07", outcome: null, ...x }, "Asia/Jakarta");
    expect(c({})).toBe("Kontrol yang disarankan: 7 Jan 2027. Resepsionis menghubungi Anda untuk jamnya.");
    expect(c({ outcome: "booked", starts_at: "2027-01-08T03:00:00Z" })).toBe("Janji kontrol Anda: 8 Jan 2027, 10.00 WIB.");
    expect(c({ outcome: "dropped" })).toBe("");
    expect(c({ outcome: "withdrawn" })).toBe("");
    expect(controlForPatient(null, "Asia/Jakarta")).toBe("");
  });
});

describe("Ruang: a visit with one treatment done", () => {
  const visit = ({ visit_id: "v", checked_in_at: "2026-12-24T01:00:00Z", closed: false, blocker: null, steps: { treatment: "done" },
    items: [{ execution: { state: "finished" } }, { execution: null }] }) as never;
  it("is finished when the patient refused the rest, and not while one the doctor added is still to do; it is the next patient only while something is left to start", () => {
    const waits = (codes: string[]) => new Map([["v", codes]]) as never;
    expect(finished(visit, waits(["consent_refused"]))).toBe(true);
    expect(finished(visit, waits(["consent_mismatch", "payment_unpaid"]))).toBe(false);
    expect(finished(visit, null)).toBe(false);
    expect(isReady(visit, null)).toBe(false); // what could not be read calls nobody ready
    expect(nextPatient([visit], waits([]))?.visit_id).toBe("v"); // PRW-02: a finished facial and an open peeling: she waits for the peeling
    expect(nextPatient([visit], waits(["consent_refused"]))).toBeNull();
    expect(nextPatient([visit], waits(["not_chosen"]))).toBeNull();
  });
});

describe("Buat Surat", () => {
  it("opens the draft, which still has to be completed and signed", async () => {
    vi.doMock("../../src/db/rls/context", () => ({ withTenantContext: async () => ({ letterId: U(9) }) }));
    vi.resetModules();
    const { createLetterAction } = await import("../../src/app/(app)/templat/actions");
    const f = new FormData();
    for (const [k, v] of Object.entries({ key: U(1), visit: U(2), template_version: U(3) })) f.set(k, v);
    await expect(createLetterAction({}, f)).rejects.toThrow(`redirect /templat/surat/${U(9)}`);
  });
});

describe("Pasien Menolak", () => {
  it("keeps the page the consent was opened from, so the way back after a refusal still leads there", async () => {
    vi.resetModules();
    vi.doMock("../../src/app/(app)/persetujuan-tindakan/data", () => ({ loadPage: async () => ({ kind: "ok", ctx: { t: "t", r: "doctor", b: "b1" }, birthDate: "1992-05-12", today: "2026-12-24", cautions: [], risks: {}, texts: {},
      page: { visit: { id: U(1), closed: true }, patient: { id: U(2), name: "Uji", mrn: "RM-1", guardian_required: false }, plans: [{ plan_id: U(3), title: "Program", items: [], history: [] }] } }) }));
    const { default: Page } = await import("../../src/app/(app)/persetujuan-tindakan/[visitId]/menolak/page");
    const suspense = (Page as (p: object) => { props: { children: { props: { children: { type: (p: object) => Promise<React.ReactElement>; props: object } } } } })({
      params: Promise.resolve({ visitId: U(1) }), searchParams: Promise.resolve({ rencana: U(3), dari: `/ruang/${U(1)}` }) }).props.children;
    const body = suspense.props.children;
    expect(renderToStaticMarkup(await body.type(body.props))).toContain(`href="/persetujuan-tindakan/${U(1)}?dari=/ruang/${U(1)}"`);
  });
});

describe("Unggah Dokumen: date validation", () => {
  it("refuses impossible calendar dates and tomorrow, keeps typed values, and accepts today", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-24T07:00:00Z")); // 14:00 WIB on 24 Dec
      vi.doMock("../../src/db/rls/context", () => ({ withTenantContext: async () => null }));
      vi.resetModules();
      const { documentAction } = await import("../../src/app/(app)/pemeriksaan/_media/actions");
      const send = (takenOn: string) => {
        const f = new FormData();
        f.set("key", U(8));
        f.set("path", `/pemeriksaan/${U(4)}`);
        f.set("visit", U(4));
        f.set("name", "Analisis kulit");
        f.set("taken_on", takenOn);
        f.set("file", new Blob(["%PDF-1.4\n"], { type: "application/pdf" }), "hasil.pdf");
        return documentAction({}, f);
      };
      expect(await send("2026-02-31")).toMatchObject({ error: expect.stringContaining("paling akhir hari ini"), values: { name: "Analisis kulit", taken_on: "2026-02-31" } });
      expect(await send("2026-12-25")).toMatchObject({ error: expect.stringContaining("paling akhir hari ini"), values: { name: "Analisis kulit", taken_on: "2026-12-25" } });
      expect(await send("2026-12-24")).toMatchObject({ ok: "Dokumen tersimpan." });
    } finally {
      vi.useRealTimers();
    }
  });
});

