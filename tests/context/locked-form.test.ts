// HYG-AUDIT-120: a form sent after the idle lock (IAM-7, SET-35) keeps what was typed. The lock itself does not change: nothing reaches
// the database. Pendaftaran Pasien and every form of the Pemeriksaan sheet answer in place with the locked message (the sheet's other
// forms may hold unsaved text too); the typed fields come back, never the identity number, and the idempotency key stays, since it may
// belong to an earlier attempt whose outcome is unknown. Every other session redirect still leaves the page.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PanelPhoto } from "../../src/app/(app)/pemeriksaan/_media/photos";

const io = vi.hoisted(() => ({ to: "/terkunci", rc: null as unknown, poolCalls: 0, answer: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: (to: string) => { throw new Error(`redirect ${to}`); }, useRouter: () => ({}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined }), headers: async () => new Headers() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => io.rc ?? { kind: "redirect", to: io.to },
  appPool: async () => { io.poolCalls++; throw new Error("reached the database"); },
}));
vi.mock("../../src/auth/instance", () => ({ getAuth: async () => ({ stepUp: async () => null, freshStepUp: async () => ({}) }) }));
vi.mock("react", async (orig) => {
  const r = await orig<typeof import("react")>();
  return { ...r, useActionState: () => [io.answer, () => undefined, false] };
});

const { SESSION_LOCKED } = await import("../../src/modules/org/context/context");
const pasien = await import("../../src/app/(app)/pasien/baru/actions");
const exam = await import("../../src/app/(app)/pemeriksaan/actions");
const foto = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const { NewPlan, SoapForm } = await import("../../src/app/(app)/pemeriksaan/forms");
const { PhotoPanel } = await import("../../src/app/(app)/pemeriksaan/_media/photos");
const { RegisterForm } = await import("../../src/app/(app)/pasien/baru/forms");

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const NIK = "3171010101010001";
const PATIENT = { full_name: "Pasien Uji", birth_date: "1990-01-01", sex: "female", phone: "081234567890", identity_type: "nik", religion: "islam",
  occupation: "Karyawan", education: "s1", marital_status: "kawin", address: "Jalan Uji 1" };
const SHEET = { key: U(1), visit: U(2), exam: U(3) };
const PHOTO = { key: U(1), path: `/pemeriksaan/${U(2)}`, media: U(4), reason: "Foto buram" };
type S = { n?: number; error?: string; values?: Record<string, string> };
type Act = (p: S, f: FormData) => Promise<S>;
// [name, action, posted fields, the typed fields that must come back]
const SHEET_ACTIONS: [string, Act, Record<string, string>, Record<string, string>?][] = [
  ["Simpan Pemeriksaan", exam.saveAction, { ...SHEET, subjective: "Teks uji S", assessment: "Teks uji A", vital_suhu_c10: "36,5", icd: "L70.0" },
    { subjective: "Teks uji S", assessment: "Teks uji A", vital_suhu_c10: "36,5", icd: "L70.0" }],
  ["Simpan Koreksi", exam.correctAction, { ...SHEET, plan_note: "Teks uji P", reason: "Salah ketik" }, { plan_note: "Teks uji P", reason: "Salah ketik" }],
  ["Koreksi fakta", exam.verifyAction, { ...SHEET, fact: U(5), decision: "corrected", value: "Koreksi uji", shown: "2026-10-01T00:00:00.000+00:00" }, { value: "Koreksi uji" }],
  ["Tambah Titik", exam.markAction, { ...SHEET, template: "face_front", layer: "keluhan", x: "10", y: "20", label: "Titik uji" }, { label: "Titik uji", x: "10", y: "20" }],
  ["Buat Rencana", exam.planAction, { ...SHEET, title: "Rencana uji", condition: "Kondisi uji" }, { title: "Rencana uji", condition: "Kondisi uji" }],
  ["Tambah ke Rencana", exam.itemAction, { ...SHEET, plan: U(6), version: U(7), stage: "1", qty: "2", note: "Catatan uji" }, { version: U(7), qty: "2", note: "Catatan uji" }],
  ["Tanda Tangani", exam.signAction, { ...SHEET, shown: "2026-10-01T00:00:00.000+00:00", parts: "a".repeat(64) }],
  ["Tambah Adendum", exam.addendumAction, { ...SHEET, body: "Isi adendum uji", reason: "Alasan uji" }], // its fields are controlled: the text stays in the browser
  ["Buat Resep", exam.createRxAction, { ...SHEET, acute: "1" }, { acute: "1" }],
  ["Tambah ke Resep", exam.addRxItemAction, { ...SHEET, rx: U(8), version: U(7), qty: "2", dose: "1 pump", freq: "malam" }, { version: U(7), qty: "2", dose: "1 pump", freq: "malam" }],
  ["Kirim ke Kasir", exam.sendToKasirAction, { ...SHEET, item: U(9), [`qty_${U(9)}`]: "2" }, { [`item_${U(9)}`]: "1", [`qty_${U(9)}`]: "2" }],
  ["Hapus Foto", foto.removeAction, PHOTO, { reason: "Foto buram" }],
];

beforeEach(() => {
  io.to = "/terkunci";
  io.rc = null;
  io.poolCalls = 0;
  io.answer = {};
});

describe("a form sent after the idle lock", () => {
  it("Pendaftaran Pasien: the typed fields come back without the identity number; nothing reaches the database", async () => {
    const r = await pasien.registerAction({}, fd({ ...PATIENT, identity_number: NIK }));
    expect(r).toEqual({ error: SESSION_LOCKED, values: PATIENT });
    expect(JSON.stringify(r)).not.toContain(NIK);
    expect(await pasien.searchAction({}, fd({ by: "nik", q: NIK }))).toEqual({ error: SESSION_LOCKED, values: { by: "nik" } }); // same page
    expect(io.poolCalls).toBe(0);
  });

  for (const [name, act, fields, typed] of SHEET_ACTIONS) {
    it(`Pemeriksaan, ${name}: answered in place, the key and the typed fields kept`, async () => {
      const r = await act({ n: 4 }, fd(fields));
      expect(r).toMatchObject({ error: SESSION_LOCKED, n: 4 });
      if (typed) expect(r.values).toMatchObject(typed);
      expect(io.poolCalls).toBe(0);
    });
  }

  it("Bandingkan too; Mulai Pemeriksaan sits on the list, with nothing typed, and still goes to the lock screen", async () => {
    expect(await foto.compareAction({}, fd({ a: U(1), b: U(2) }))).toEqual({ error: SESSION_LOCKED, values: { a: U(1), b: U(2) } });
    await expect(exam.openAction({}, fd(SHEET))).rejects.toThrow("redirect /terkunci");
  });

  it("a session that ended is still sent to sign in", async () => {
    io.to = "/masuk";
    await expect(pasien.registerAction({}, fd({ ...PATIENT, identity_number: NIK }))).rejects.toThrow("redirect /masuk");
    await expect(pasien.searchAction({}, fd({ by: "name", q: "Uji" }))).rejects.toThrow("redirect /masuk");
    for (const [name, act, fields] of SHEET_ACTIONS) await expect(act({}, fd(fields)), name).rejects.toThrow("redirect /masuk");
  });
});

// Outside review of 24 Dec 2026 (r-clinical): the key moves only after an answer of the database.
describe("the sheet's key stays until the database answered", () => {
  const CTX = { ctx_t: U(1), ctx_r: "doctor", ctx_b: U(2) };
  const active = { kind: "active", active: { context: { tenantId: U(1), actingRole: "doctor", activeBranchId: U(2) } } };
  const ACTIONS = [...SHEET_ACTIONS.filter(([name]) => name !== "Hapus Foto"), ["Mulai Pemeriksaan", exam.openAction, SHEET] as (typeof SHEET_ACTIONS)[number]];
  for (const [name, act, fields] of ACTIONS) {
    it(`${name}: another branch, no access, and an unknown outcome`, async () => {
      io.rc = active;
      expect(await act({ n: 4 }, fd({ ...fields, ...CTX, ctx_b: U(7) }))).toMatchObject({ error: expect.any(String), n: 4 });
      expect(io.poolCalls).toBe(0);
      expect(await act({ n: 4 }, fd({ ...fields, ...CTX }))).toMatchObject({ error: expect.stringMatching(/pasti tersimpan/), n: 4 });
      expect(io.poolCalls).toBe(1);
      io.rc = { kind: "blocked" };
      expect(await act({ n: 4 }, fd({ ...fields, ...CTX }))).toMatchObject({ error: expect.any(String), n: 4 });
    });
  }
  it("a wrong field or code keeps it, a malformed key does not", async () => {
    io.rc = active;
    expect(await exam.planAction({ n: 4 }, fd({ ...SHEET, ...CTX, title: "x", condition: "" }))).toMatchObject({ n: 4 });
    expect(await exam.addRxItemAction({ n: 4 }, fd({ ...SHEET, ...CTX, rx: U(8), version: U(7), qty: "2", dose: "1", freq: "1x", days: "0" }))).toMatchObject({ n: 4 });
    expect(await exam.signAction({ n: 4 }, fd({ ...SHEET, ...CTX, shown: "2026-10-01T00:00:00.000+00:00", parts: "a".repeat(64), totp_code: "000000" }))).toMatchObject({ n: 4 });
    expect(await exam.planAction({ n: 4 }, fd({ ...SHEET, ...CTX, key: "x", title: "Rencana uji", condition: "Kondisi uji" }))).toMatchObject({ n: 5 });
  });
});

describe("the forms show what came back", () => {
  const ids = { ctx: { t: U(1), r: "doctor", b: U(2) }, visit: U(2), exam: U(3) };
  it("SOAP and Rencana baru", () => {
    io.answer = { error: SESSION_LOCKED, values: { subjective: "Teks uji S" } };
    const empty = { subjective: "Lama", objective: null, assessment: null, plan_note: null, template_key: null, template_values: {}, vitals: {}, icd10_codes: [], updated_at: "2026-10-01T00:00:00.000Z" };
    const soap = renderToStaticMarkup(createElement(SoapForm, { ids, exam: empty }));
    expect(soap).toContain("Teks uji S");
    expect(soap).toContain(SESSION_LOCKED);
    io.answer = { error: SESSION_LOCKED, values: { title: "Rencana uji", condition: "Kondisi uji" } };
    const plan = renderToStaticMarkup(createElement(NewPlan, { ids, assessment: "Lentigo" }));
    expect(plan).toContain('value="Rencana uji"');
    expect(plan).toContain('value="Kondisi uji"');
  });
  // The reset after the answer returns every field to its default: without these a resend had no reason, or compared another pair.
  it("Hapus Foto keeps the reason, Bandingkan the chosen pair", () => {
    const photo = (n: number) => ({ id: U(n), kind: "photo" as const, angle: "depan" as const, width: 10, height: 10, thumb_width: null, thumb_height: null,
      taken_at: `2026-12-0${n}T03:00:00Z`, removable: n === 1, thisVisit: true }) as unknown as PanelPhoto;
    const html = (answer: Record<string, unknown>) => {
      io.answer = answer;
      return renderToStaticMarkup(createElement(PhotoPanel, { ctx: ids.ctx, path: PHOTO.path, photos: [1, 2, 3].map(photo), documents: [], upload: null, consent: null,
        compare: true, initial: null, treatments: [] }));
    };
    const pair = (h: string) => ["a", "b"].map((k) => h.match(new RegExp(`<input type="hidden" name="${k}" value="([^"]*)"`))?.[1]);
    expect(pair(html({}))).toEqual([U(1), U(3)]);
    expect(pair(html({ error: SESSION_LOCKED, values: { a: U(2), b: U(1) } }))).toEqual([U(2), U(1)]);
    expect(html({ error: SESSION_LOCKED, values: { reason: "Foto buram" } }).match(/<input[^>]*name="reason"[^>]*>/)?.[0]).toContain('value="Foto buram"');
  });
  it("Pekerjaan takes the 80 characters the database accepts, no more", () => {
    io.answer = { n: 0 };
    const html = renderToStaticMarkup(createElement(RegisterForm, { ctx: ids.ctx, branches: [], needsBranch: false }));
    expect(html.match(/<input[^>]*name="occupation"[^>]*>/)?.[0]).toMatch(/maxlength="80"/i);
  });
});
