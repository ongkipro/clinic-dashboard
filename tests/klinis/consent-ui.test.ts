// GAPS N05 and P25 on screen: "Pasien Menolak" posts exactly the text that was shown, the examination names what still holds the start, a refused
// patient is not called next, the records officer gets no way into a draft, the words for current medicines, and the copy's consent date. No database.
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";
import type { RoomVisit } from "../../src/modules/treatment/treatment";

const m = vi.hoisted(() => ({ refuse: vi.fn(), end: vi.fn(), copy: vi.fn(), doc: vi.fn(), sig: vi.fn(), stale: vi.fn(() => false) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "doctor" }, clinic: { name: "Klinik Sintetis" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), STALE_CONTEXT: "stale", staleContext: m.stale }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async (sql: string) => { if (/^select branch_id from procedure_consents where id = \$1$/i.test(sql.trim())) return { rows: [] }; throw new Error("the document page has no other query of its own"); } })) }));
vi.mock("../../src/modules/clinical/consent/refusal", () => ({ refuseTreatment: m.refuse, endRefusal: m.end, consentDocument: m.doc }));
vi.mock("../../src/modules/clinical/consent/consent", async (real) => ({ ...(await real<object>()), consentSignature: m.sig }));
vi.mock("../../src/modules/clinical/records/records", async (real) => ({ ...(await real<object>()), requestRecordCopy: m.copy }));

const { refuseAction, endRefusalAction } = await import("../../src/app/(app)/persetujuan-tindakan/actions");
const { POST } = await import("../../src/app/(app)/pasien/[id]/salinan/route");
const { ConsentList } = await import("../../src/app/(app)/persetujuan-tindakan/consent-list");
const { documentState, isAgreed, needsConsent } = await import("../../src/app/(app)/persetujuan-tindakan/labels");
const { openPoints } = await import("../../src/app/(app)/pemeriksaan/open-points");
const { medicineLines } = await import("../../src/app/(app)/pemeriksaan/medicine-words");
const { UnsignedSection } = await import("../../src/app/(app)/pemeriksaan/unsigned");
const { nextPatient, roomOrder, waitWords } = await import("../../src/app/(app)/ruang/order");
const { withChoice } = await import("../../src/app/(app)/ruang/record-text");
const { default: DokumenPage } = await import("../../src/app/(app)/persetujuan-tindakan/dokumen/[consentId]/page");
const { RefuseForm } = await import("../../src/app/(app)/persetujuan-tindakan/[visitId]/menolak/form");
const { refusalText } = await import("../../src/modules/clinical/consent/refusal-text");

const ID = () => randomUUID();
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const form = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };
const refused = (code: CommandError["code"], reason: string) => Object.assign(new CommandError(code), { reason });
beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.stale.mockReturnValue(false); });

describe("Pasien Menolak", () => {
  const items = [ID(), ID()];
  const parts = { head: "PENOLAKAN", title: "Program", foot: "Akibat dijelaskan.", items: items.map((plan_item_id, i) => ({ plan_item_id, line: `Tindakan ${i + 1}` })) };
  const shown = refusalText(parts, [items[1]], " Ingin menunda ");
  const typed = { key: ID(), visit: ID(), plan: ID(), item: [items[1]], reason: "Ingin menunda", shown, signature: PNG, signer: "patient" };

  it("the text names the chosen items and the reason only", () => {
    expect(shown).toBe("PENOLAKAN\n\nProgram\n\nTindakan 2\n\nAkibat dijelaskan.\n\nAlasan: Ingin menunda");
  });
  it("sends the text as it was shown, also when the browser posts its line ends as CRLF; a new key follows every answer", async () => {
    m.refuse.mockResolvedValue({ consentId: ID() });
    const s = await refuseAction({ n: 1 }, form({ ...typed, shown: shown.replace(/\n/g, "\r\n") }));
    expect([s.n, s.ok]).toEqual([2, "Penolakan tercatat. Tindakan yang ditolak tidak dapat dimulai."]);
    expect(m.refuse.mock.calls[0].slice(1)).toEqual([typed.key, { visitId: typed.visit, planId: typed.plan, items: [items[1]], reason: "Ingin menunda", shown, signer: "patient", signature: Buffer.from("iVBORw0KGgo=", "base64") }]);
  });
  it("without an item, a reason or a signature nothing is sent, and each says what is missing", async () => {
    expect((await refuseAction({}, form({ ...typed, item: [] }))).error).toBe("Pilih tindakan yang ditolak.");
    expect((await refuseAction({}, form({ ...typed, reason: "x" }))).error).toContain("alasan");
    expect((await refuseAction({}, form({ ...typed, signature: "" }))).error).toContain("Tanda tangan");
    m.stale.mockReturnValueOnce(true);
    expect((await refuseAction({}, form(typed))).error).toBe("stale");
    expect(m.refuse).not.toHaveBeenCalled();
  });
  it("a treatment that has begun, and a refusal that has already ended, are said in words", async () => {
    m.refuse.mockRejectedValueOnce(refused("ERR_VERSION_CONFLICT", "item_started"));
    expect((await refuseAction({}, form(typed))).error).toContain("sudah dimulai");
    m.end.mockRejectedValueOnce(refused("ERR_VERSION_CONFLICT", "refusal_not_active"));
    expect((await endRefusalAction({}, form({ key: ID(), visit: ID(), consent: ID(), reason: "Setuju" }))).error).toContain("sudah berakhir");
  });
  it("a refused plan needs no signature; a refusal that ended is not a consent that was withdrawn", () => {
    expect(["none", "outdated", "active", "refused"].map(needsConsent)).toEqual([true, true, false, false]);
    expect([["refused"], ["refused", "active"], ["active", "none"], ["active"]].map(isAgreed)).toEqual([false, true, false, true]);
    expect(documentState({ state: "refused", refusal: true }).label).toBe("Menolak");
    expect(documentState({ state: "withdrawn", refusal: true }).label).toBe("Penolakan berakhir");
    expect(documentState({ state: "withdrawn", refusal: false }).label).toBe("Ditarik");
    const id = ID();
    expect(renderToStaticMarkup(createElement(ConsentList, { items: [{ id, version: 3, state: "refused", refusal: true, captured_at: "2026-12-24T03:00:00Z", title: "Program" }] })))
      .toMatch(new RegExp(`href="/persetujuan-tindakan/dokumen/${id}"[^>]*>Penolakan Program, versi 3`));
  });
});

describe("the pages", () => {
  // UI_OUT: a folder for the markup, to look at it inside the styled app.
  const keep = (name: string, html: string) => { if (process.env.UI_OUT) writeFileSync(join(process.env.UI_OUT, name), html); return html; };
  it("the document shows the stored text, who signed, the state and the signature as an image", async () => {
    m.doc.mockResolvedValue({ consent_id: ID(), visit_id: ID(), version: 1, state: "superseded", refusal: false, text: "PERSETUJUAN TINDAKAN KEDOKTERAN\n\nTeks lama templat.", content_hash: "x", signer: "guardian", guardian_name: "Ibu Dewi",
      guardian_relation: "ibu", captured_at: "2026-12-23T03:00:00Z", captured_as: "nurse", captured_by_name: "Ns. Ani", superseded_at: "2026-12-24T03:00:00Z", withdrawn_at: null, withdraw_reason: null,
      patient: { name: "Dewi Remaja", mrn: "RM-000009", birth_date: "2010-01-01" }, clinic: "PT Sintetis", branch_name: "Cabang A", timezone: "Asia/Jakarta", reader_name: "Ns. Ani" });
    m.sig.mockResolvedValue(Buffer.from("iVBORw0KGgo=", "base64"));
    const stream = await renderToReadableStream(createElement(DokumenPage, { params: Promise.resolve({ consentId: ID() }) }));
    await stream.allReady;
    const html = keep("dokumen.html", await new Response(stream).text());
    for (const x of ["Teks lama templat.", "Ibu Dewi, ibu pasien", "digantikan", PNG, "Dicetak oleh Ns. Ani", "Cetak", "Tidak ada konfirmasi dokter yang tercatat", "Dicatat oleh"]) expect(html).toContain(x);
    expect(html).not.toContain("Saksi");
  });
  it("the refusal form names every treatment and keeps the button waiting until there is something to sign", () => {
    const ctx = { t: ID(), r: "doctor", b: ID() } as never; const a = ID(); const b = ID();
    const parts = { head: "PENOLAKAN TINDAKAN", title: "Program", foot: "Akibat dijelaskan.", items: [{ plan_item_id: a, line: "Tahap 1, Peeling" }, { plan_item_id: b, line: "Tahap 1, Facial" }] };
    const html = keep("menolak.html", renderToStaticMarkup(createElement(RefuseForm, { ctx, visit: ID(), plan: ID(), parts, names: { [a]: "Peeling", [b]: "Facial" }, guardianRequired: true, back: "/persetujuan-tindakan/x" })));
    for (const x of ["Peeling", "Facial", "Nama wali", "Simpan Penolakan", "Pilih tindakan yang ditolak."]) expect(html).toContain(x);
    expect(html).toMatch(/aria-disabled="true"[^>]*>Simpan Penolakan/);
    expect(html).not.toContain('value="patient"');
  });
});

describe("what an examination still waits for", () => {
  const item = (blockers: string[]) => ({ plan_item_id: ID(), name: "Peeling", stage: 1, blockers });
  const d = (steps: { selection: string; payment: string }, ...list: string[][]) => ({ closed: false, steps, items: list.map(item) }) as never;
  it("ready only when nothing holds any item", () => {
    expect(openPoints(d({ selection: "done", payment: "done" }, []), withChoice)).toMatchObject({ ready: true, consent: false, payment: false });
    expect(openPoints(d({ selection: "done", payment: "done" }, [], ["contraindication_unresolved"]), withChoice)).toMatchObject({ ready: false, consent: true, payment: false });
    expect(openPoints(d({ selection: "done", payment: "not_started" }, ["payment_unpaid"]), withChoice)).toMatchObject({ ready: false, payment: true, choice: false });
    expect(openPoints(d({ selection: "not_started", payment: "not_started" }, ["payment_unpaid"]), withChoice)).toMatchObject({ ready: false, payment: false, choice: true });
    expect(openPoints(d({ selection: "done", payment: "done" }), withChoice).ready).toBe(false);
    expect(openPoints(d({ selection: "done", payment: "done" }, [], ["payment_unpaid"]), withChoice)).toMatchObject({ ready: true, payment: false }); // the second one was not chosen
    // A refused treatment is not "still missing": the other one is ready; refused alone, nothing is ready and nothing is asked.
    expect(openPoints(d({ selection: "done", payment: "done" }, [], ["consent_refused", "payment_unpaid"]), withChoice)).toMatchObject({ ready: true, consent: false, payment: false, refused: ["Peeling"] });
    expect(openPoints(d({ selection: "done", payment: "done" }, ["consent_refused"]), withChoice)).toMatchObject({ ready: false, items: [], refused: ["Peeling"] });
  });
  it("a treatment the doctor holds back is not something still missing, and does not hold the others back (0310)", () => {
    const both = d({ selection: "done", payment: "done" }, [], ["contraindication_unresolved", "consent_missing"]) as unknown as { items: { plan_item_id: string }[] };
    expect(openPoints(both as never, withChoice, [both.items[1].plan_item_id])).toMatchObject({ ready: true, consent: false, held: ["Peeling"], items: [{ codes: [] }] });
    const alone = d({ selection: "not_started", payment: "not_started" }, ["payment_unpaid"]) as unknown as { items: { plan_item_id: string }[] };
    expect(openPoints(alone as never, withChoice, [alone.items[0].plan_item_id])).toMatchObject({ ready: false, choice: false, items: [], held: ["Peeling"] });
  });
  it("an approved mid-visit addition on an already paid visit is never dropped as not chosen", () => {
    const added = d({ selection: "done", payment: "done" }, [], ["consent_mismatch", "payment_unpaid"]) as unknown as { items: { plan_item_id: string }[] };
    expect(openPoints(added as never, withChoice, [], new Set([added.items[1].plan_item_id]))).toMatchObject({
      ready: false, consent: true, payment: true, items: [{ codes: [] }, { codes: ["consent_mismatch", "payment_unpaid"] }],
    });
  });
});

describe("Ruang: a patient who refuses", () => {
  const room = (id: string, at: string) => ({ visit_id: id, closed: false, blocker: null, checked_in_at: `2026-12-24T${at}:00Z`, items: [{ execution: null }], steps: { selection: "done", payment: "in_progress" } }) as unknown as RoomVisit;
  it("is not called next, and stands below who still waits", () => {
    const all = [room("menolak", "01:00"), room("menunggu", "02:00")];
    const waits = new Map([["menolak", ["consent_refused"]], ["menunggu", ["payment_unpaid"]]]) as never;
    expect(roomOrder(all, waits).map((v) => v.visit_id)).toEqual(["menunggu", "menolak"]);
    expect(nextPatient([all[0]], waits)).toBeNull();
    expect(waitWords(["consent_refused"])).toBe("ditolak pasien");
  });
});

it("Belum Ditandatangani: the records officer reads the names without a way into the draft", () => {
  const draft = { patient_name: "Citra Sintetis", patient_mrn: "RM-000001", checked_in_at: "2026-12-23T03:00:00Z", author_name: "dr. Ayu", days: 1, exam_id: "e1" };
  const html = (x: object) => renderToStaticMarkup(createElement(UnsignedSection, { list: { exams: [x], total: 1, timezone: "Asia/Jakarta", elsewhere: [] } as never, isDoctor: false }));
  expect(html(draft)).toContain("Citra Sintetis");
  expect(html(draft)).not.toMatch(/\/pemeriksaan\/|undefined/);
  expect(html({ ...draft, visit_id: "v1" })).toContain("/pemeriksaan/v1");
});

describe("Obat yang sedang dipakai", () => {
  const at = "2026-12-20T03:00:00Z";
  const lines = (x: object) => medicineLines({ told: null, told_doctor: null, prescribed: [], ...x } as never);
  it("not asked, not known, nothing and a medicine are four different answers", () => {
    expect(lines({})).toEqual([{ text: "Obat lain yang dipakai pasien belum tercatat. Tanyakan ke pasien.", tone: "ask" }]);
    expect(lines({ told_doctor: { answer: "unknown", note: null, at } })[0].tone).toBe("ask");
    expect(lines({ told_doctor: { answer: "no", note: null, at } })[0]).toMatchObject({ tone: "plain" });
    expect(lines({ told: { value: "Isotretinoin 20 mg", at } })[0]).toMatchObject({ tone: "note", text: expect.stringContaining("Isotretinoin 20 mg") });
    // what the clinic prescribed does not answer what else the patient takes
    expect(lines({ prescribed: [{ name: "Krim Tretinoin", signa: "Oles malam", signed_at: at }] }).map((l) => l.tone)).toEqual(["note", "ask"]);
    // a prescription of today is not yet in use, and "no" beside it means nothing else
    const today = medicineLines({ told: null, told_doctor: { answer: "no", note: null, at }, prescribed: [{ name: "Krim Tretinoin", signa: "Oles malam", signed_at: at }] } as never, at);
    expect(today.map((l) => l.text)).toEqual([expect.stringMatching(/^Tidak memakai obat lain /), "Krim Tretinoin, Oles malam (resep klinik hari ini)"]);
  });
});

describe("Salinan Rekam Medis: records of the other branches", () => {
  const post = (o: Record<string, string>) => POST(new Request("http://klinik.test/x", { method: "POST", headers: { origin: "http://klinik.test", host: "klinik.test" }, body: form({ key: ID(), reason: "Berobat di tempat lain", ...o }) }),
    { params: Promise.resolve({ id: ID() }) } as never);
  it("go along only with the consent and its date", async () => {
    m.copy.mockResolvedValue({ requestId: ID(), recordCount: 1, pdf: Buffer.from("%PDF"), replayed: false });
    expect((await post({ consented_on: "2026-12-20" })).status).toBe(200); // a date without the consent counts for nothing
    expect(m.copy.mock.calls[0][4]).toBeNull();
    expect((await post({ all_branches: "1", consented_on: "2026-12-20" })).status).toBe(200);
    expect(m.copy.mock.calls[1][4]).toBe("2026-12-20");
    const r = await post({ all_branches: "1" });
    expect([r.status, (await r.json()).message]).toEqual([400, "Isi tanggal pasien menyetujui: tidak lebih dari hari ini dan tidak sebelum kunjungan pertamanya."]);
    expect((await post({ all_branches: "1", consented_on: "2026-02-31" })).status).toBe(400); // no such day
    expect(m.copy).toHaveBeenCalledTimes(2);
  });
});

describe("a refused treatment is not sold", () => {
  const item = (id: string, name: string, x: object = {}) => ({ id, stage: 1, item_id: ID(), version_id: ID(), name, kind: "service", qty: 1, unit_price: 100_000, line_total: 100_000, ...x });
  const plans = [{ id: ID(), title: "Program", condition: null, state: "active", created_at: "2026-12-24T03:00:00Z", items: [item("a", "Facial"), item("b", "Peeling", { refused: true })] }];
  const ctx = { tenantId: ID(), actingRole: "bc", branchId: ID() };
  it("in both forms that send the choice to the cashier it cannot be ticked and says why; the plan leaves it out of the total", async () => {
    const { SelectionForm } = await import("../../src/app/(app)/pendampingan/forms");
    const { PlanCard, SendToKasir } = await import("../../src/app/(app)/pemeriksaan/forms");
    for (const F of [SelectionForm, SendToKasir]) {
      const html = renderToStaticMarkup(createElement(F as never, { ctx, visit: ID(), plans } as never));
      const box = (id: string) => html.match(new RegExp(`<input[^>]*type="checkbox"[^>]*value="${id}"[^>]*>`))![0];
      expect(box("a")).toMatch(/checked/);
      expect(box("a")).not.toMatch(/disabled=""/);
      expect(box("b")).toMatch(/disabled=""/);
      expect(box("b")).not.toMatch(/checked/);
      expect(html.match(/ditolak pasien/g)).toHaveLength(1);
    }
    const card = renderToStaticMarkup(createElement(PlanCard, { ids: { ctx }, plan: plans[0], catalog: [], editable: false } as never));
    expect(card).toContain("Ditolak pasien");
    expect(card.slice(card.indexOf("Perkiraan total"))).toMatch(/100\.000/);
  });
});
