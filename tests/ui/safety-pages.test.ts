// The pages of 0227 and 0231 rendered with fake page data (RULES-BUILD P22, GAPS N15): Pelimpahan Tindakan, Surat Kompetensi, the notes of Ceklis Tindakan,
// the logbook tabs with their pages, and the two printed versions of an incident. What the database decides is in tests/safety and tests/treatment.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RoomNotes } from "../../src/modules/safety/delegation";

const io = vi.hoisted(() => ({ del: {} as unknown, comp: {} as unknown, log: {} as unknown, print: {} as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); }, usePathname: () => "/logbook", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/app/(app)/pelimpahan/data", () => ({ loadDelegations: async () => io.del }));
vi.mock("../../src/app/(app)/staf/kompetensi/data", () => ({ loadCompetence: async () => io.comp }));
vi.mock("../../src/app/(app)/logbook/data", () => ({ loadLogbook: async () => io.log }));
vi.mock("../../src/app/(app)/keluhan/insiden/data", () => ({ loadPrint: async () => io.print }));

type El = { type: (p: unknown) => Promise<unknown>; props: { children: El } };
const T = "2026-12-24";
const ctx = { t: "t", r: "facility_head", b: "b" };
async function body(page: Promise<{ default: unknown }>, props: Record<string, unknown> = {}) {
  const el = ((await page).default as (p: unknown) => El)(props).props.children;
  return renderToStaticMarkup((await el.props.children.type(el.props.children.props)) as never);
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const q = (o: Record<string, string>) => ({ searchParams: Promise.resolve(o) });

describe("Pelimpahan Tindakan", () => {
  const row = { id: "d1", staff_id: "s1", staff_name: "Lina", category: "peeling_chemical", doctor_name: "dr. Ayu", valid_from: "2026-01-05", valid_until: "2027-01-10", paper_ref: "Map 3", state: "ending" };
  const o = { role: "facility_head", today: T, can_write: true, can_hold: true, hold_from: null, staff: [{ id: "s1", name: "Lina", categories: ["peeling_chemical"] }], doctors: [{ id: "s2", name: "dr. Ayu" }], delegations: [row], to_confirm: [] };
  const page = () => body(import("../../src/app/(app)/pelimpahan/page"));
  it("the facility head records, withdraws and sets the rule; the doctor confirms; the nurse only reads", async () => {
    io.del = { kind: "ok", ctx, o };
    const fh = text(await page());
    for (const w of ["Catat Pelimpahan", "Hampir habis", "Cabut", "Ubah Aturan", "tindakan tetap bisa dimulai"]) expect(fh).toContain(w);
    expect(fh).not.toContain("Menunggu konfirmasi dokter");
    io.del = { kind: "ok", ctx, o: { ...o, role: "doctor", can_hold: false, hold_from: "2027-01-01", to_confirm: [{ execution_id: "e", visit_id: "v", treatment: "Peeling Ringan", patient_name: "Sari", patient_mrn: "RM-1", performer_name: "Lina", mine: true, finished_at: `${T}T03:00:00Z`, outcome: "completed" }] } };
    const doc = text(await page());
    for (const w of ["Supervisi Anda", "Konfirmasi", "tindakan dengan supervisi menunggu sampai suratnya dicatat"]) expect(doc).toContain(w);
    expect(doc).not.toContain("Ubah Aturan");
    io.del = { kind: "ok", ctx, o: { ...o, role: "nurse", can_write: false, can_hold: false, staff: [], doctors: [] } };
    const nur = text(await page());
    expect(nur).toContain("Surat pelimpahan saya");
    for (const w of ["Catat Pelimpahan", "Cabut", "Bila surat tidak ada"]) expect(nur).not.toContain(w);
  });
});

describe("Surat Kompetensi Dokter", () => {
  it("names a missing letter, more than three places and a shared head", async () => {
    io.comp = { kind: "ok", ctx, o: { today: T, shared_heads: [{ name: "dr. Ayu", branches: ["Depok", "Bekasi"] }],
      doctors: [{ staff_id: "s", name: "dr. Bima", branches: ["Depok"], letter: null, state: "missing", outside: 3, stated_on: T, places: 4, too_many: true }] } };
    const t = text(await body(import("../../src/app/(app)/staf/kompetensi/page")));
    for (const w of ["Belum ada", "Lebih dari 3 tempat", "Satu orang memimpin lebih dari satu cabang", "dr. Ayu: Depok, Bekasi", "Catat Surat", "tidak menghentikan pelayanan"]) expect(t).toContain(w);
  });
});

describe("notes of Ceklis Tindakan", () => {
  const notes: RoomNotes = { rescue: null, advice: null, hold: false, away: ["dr. Citra"], devices: [{ id: "x", label: "Laser 1", overdue: true }],
    items: [{ plan_item_id: "i", category: "laser_non_ablative", uses_device: true, confirmed: null, delegations: [{ staff_id: "s1", name: "Lina", state: "missing" }, { staff_id: "s3", name: "Rudi", state: "valid" }],
      lines: [{ id: "l", device_id: "x", device: "Laser 1", area: "Pipi", settings: "12 J/cm2", by: "Lina", at: `${T}T03:00:00Z` }], previous: [] }] };
  const e = { id: "e", started_at: `${T}T03:00:00Z` } as never;
  it("says which paper is missing and who is away, links only the doctor, and stays quiet when all is well", async () => {
    const { StartNotes } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (n: RoomNotes | null, role: string) => text(renderToStaticMarkup(createElement(StartNotes, { notes: n, item: "i", role })));
    expect(of(notes, "nurse")).toContain("Bila dikerjakan Lina: surat pelimpahannya belum dicatat.");
    expect(of(notes, "nurse")).toContain("dr. Citra");
    expect(of(notes, "nurse")).not.toMatch(/Rudi|Buka Pelimpahan/);
    expect(of(notes, "doctor")).toContain("Buka Pelimpahan Tindakan");
    expect(of({ ...notes, hold: true }, "nurse")).toContain("menunggu sampai dokter mencatat suratnya");
    // every letter is there and only a doctor is away: nothing asks for a letter, also not when the branch holds the start
    for (const hold of [false, true]) {
      const away = of({ ...notes, hold, items: [{ ...notes.items[0], delegations: [notes.items[0].delegations[1]] }] }, "nurse");
      expect(away).toContain("dr. Citra");
      expect(away).toContain("Pilih dokter supervisi yang masuk.");
      expect(away).not.toMatch(/surat/i);
    }
    expect(of({ ...notes, away: [], items: [{ ...notes.items[0], delegations: [notes.items[0].delegations[1]] }] }, "nurse").trim()).toBe("");
    expect(of(null, "nurse").trim()).toBe("");
  });
  it("shows the device line with Koreksi for seven days, and says so when it cannot be read", async () => {
    const { DeviceLines } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (n: RoomNotes | null, now: string) => text(renderToStaticMarkup(createElement(DeviceLines, { notes: n, item: "i", execution: e, name: "Laser Wajah", ctx: ctx as never, now })));
    expect(of(notes, `${T}T04:00:00Z`)).toMatch(/Laser 1, Pipi: 12 J\/cm2.*dicatat Lina.*Koreksi.*Catat Alat dan Setelan/);
    expect(of(notes, "2027-01-24T04:00:00Z")).not.toMatch(/Koreksi|Catat Alat/);
    expect(of(null, `${T}T04:00:00Z`)).toContain("belum dapat ditampilkan");
  });
  it("shows who confirmed a delegated treatment and what was written", async () => {
    const { Confirmed } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (confirmed: RoomNotes["items"][number]["confirmed"]) => text(renderToStaticMarkup(createElement(Confirmed, { notes: { ...notes, items: [{ ...notes.items[0], confirmed }] }, item: "i" })));
    expect(of({ by: "dr. Bima", at: `${T}T03:00:00Z`, note: "Sesuai rencana" })).toMatch(/Dikonfirmasi dr\. Bima.*Sesuai rencana/);
    expect(of(null).trim()).toBe("");
  });
});

describe("Tanam benang (CLINICAL-32)", () => {
  it("the service form names the confirmation of the health office for this category only", async () => {
    const { ServiceForm } = await import("../../src/app/(app)/layanan/forms");
    const of = (category: string) => text(renderToStaticMarkup(createElement(ServiceForm, { ctx: ctx as never, itemId: null, staff: [], cancelHref: "/layanan", baseline: { clinical: {}, eligibility: [], recipe: [] } as never,
      initial: { category, indications: "", contraindications: "", consent_template: "", delegation: "", aftercare_text: "", before_text: "", before_days: "", commission_scope: [], resources: [], eligibility: [], recipe: [] } as never })));
    expect(of("threads")).toContain("minta konfirmasi tertulis dinas kesehatan");
    expect(of("facial")).not.toContain("dinas kesehatan");
  });
});

describe("Logbook", () => {
  const entry = { id: "e1", performed_on: T, corrected: false, recorded_name: "Lina", recorded_as: "nurse", recorded_at: `${T}T03:00:00Z` };
  const ov = { role: "pharmacist", can_write: true, can_schedule: false, today: T, devices: [], rooms: [], entries: [], total: 120, page_size: 50, can_place: true, can_decide: false,
    kit: { checked: true, checked_on: "2026-11-01", due_on: "2026-12-01", problems: ["late"] }, kit_list: null, places: [{ id: "p", name: "Kulkas obat", kind: "fridge", low: 20, high: 80, active: true }],
    stored: [{ id: "w", category: "infectious", grams: 1500, stored_on: "2026-12-20", store_until: "2026-12-22", storage: "normal" }] };
  const open = (o: object, query: Record<string, string>) => { io.log = { kind: "ok", ctx, branch: { id: "b", name: "Kemang" }, branches: [{ id: "b", name: "Kemang" }], wide: false, patients: [], ov: { ...ov, ...o } }; return body(import("../../src/app/(app)/logbook/page"), q(query)); };
  it("temperatures out of range, waste past its day, a late kit, and page 2 of 120 entries", async () => {
    const heat = await open({ entries: [{ ...entry, kind: "temperature", place_id: "p", place_name: "Kulkas obat", slot: "morning", temp_low: 30, temp_high: 95, temp_now: 90, limit_low: 20, limit_high: 80, out_of_range: true }] }, { tab: "temperature" });
    expect(text(heat)).toMatch(/Kulkas obat/);
    expect(heat).toContain("hal=2");
    expect(text(await open({ entries: [{ ...entry, kind: "waste_stored", waste_category: "infectious", quantity_grams: 1500, storage: "normal", store_until: "2026-12-22" }] }, { tab: "b3_waste" }))).toContain("Lewat batas simpan");
    expect(text(await open({ entries: [{ ...entry, kind: "emergency_kit", kit_event: "opened", items: "Adrenalin 1 ampul" }] }, { tab: "emergency_kit" }))).toMatch(/Pemeriksaan bulanan terlambat[\s\S]*Adrenalin 1 ampul/);
  });
  it("the correction of a handover shows the waste it took ticked, beside the waste that still waits", async () => {
    const took = { id: "w9", category: "infectious", grams: 900, stored_on: "2026-12-19", store_until: "2026-12-21", storage: "normal" };
    const html = await open({ entries: [{ ...entry, kind: "b3_waste", waste_category: "infectious", quantity_grams: 900, handler_name: "PT Berizin", handover_ref: "MNF-1", closes: [took] }] }, { tab: "b3_waste" });
    expect(text(html)).toContain("1 catatan limbah disimpan ikut diserahkan");
  });
  it("a failed sterilisation says to do it again, until it is corrected; a passed one says nothing", async () => {
    const said = async (o: object) => text(await open({ entries: [{ ...entry, kind: "sterilization", items: "Pinset", method: "autoclave", ...o }] }, { tab: "sterilization" })).includes("Sterilkan ulang");
    expect([await said({ passed: false }), await said({ passed: true }), await said({ passed: false, corrected: true })]).toEqual([true, false, false]);
  });
  it("a page past the end goes back to the first", async () => {
    await expect(open({ entries: [] }, { tab: "temperature", hal: "9" })).rejects.toThrow("redirect /logbook?tab=temperature");
  });
});

describe("Cetak Insiden", () => {
  it("the version for outside says who it is for and holds no name line of the patient or the reporter", async () => {
    const doc = { id: "00000000-0000-4000-8000-000000000001", classification: "ktd", occurred_at: `${T}T03:00:00Z`, reported_at: `${T}T04:00:00Z`, reported_as: "nurse", state: "closed", summary: "Luka", immediate_response: "Kompres", has_patient: true,
      outside: true, clinic: "Klinik", branch: "Kemang", reports: [{ id: "l", channel: "bpom_obat", recipient: "BPOM", batch_no: "LD-22" }] };
    const open = (d: object, query: Record<string, string>) => { io.print = { kind: "ok", ctx, doc: d }; return body(import("../../src/app/(app)/keluhan/insiden/[id]/cetak/page"), { params: Promise.resolve({ id: doc.id }), ...q(query) }); };
    const out = text(await open(doc, { untuk: "luar" }));
    for (const w of ["Ada, identitas disamarkan", "batch LD-22", "tidak semua data pasien dapat dikenali otomatis"]) expect(out).toContain(w);
    const inside = text(await open({ ...doc, outside: false, patient_name: "Sari", patient_mrn: "RM-1", reported_name: "Lina", reviewer_name: "dr. Bima" }, {}));
    for (const w of ["Sari, RM-1", "Lina", "dr. Bima", "tempat terkunci"]) expect(inside).toContain(w);
  });
});
