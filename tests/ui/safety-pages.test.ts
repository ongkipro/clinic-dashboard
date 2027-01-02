// The pages of 0227 and 0231 rendered with fake page data (RULES-BUILD P22, GAPS N15): Pelimpahan Tindakan, Surat Kompetensi, the notes of Ceklis Tindakan,
// the logbook tabs with their pages, and the two printed versions of an incident. What the database decides is in tests/safety and tests/treatment.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { RoomNotes } from "../../src/modules/safety/delegation";

const io = vi.hoisted(() => ({ del: {} as unknown, comp: {} as unknown, log: {} as unknown, print: {} as unknown, question: null as unknown, queue: {} as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect ${to}`); }, notFound: () => { throw new Error("not found"); }, usePathname: () => "/logbook", useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("../../src/app/(app)/pelimpahan/data", () => ({ loadDelegations: async () => io.del }));
vi.mock("../../src/app/(app)/staf/kompetensi/data", () => ({ loadCompetence: async () => io.comp }));
vi.mock("../../src/app/(app)/logbook/data", () => ({ loadLogbook: async () => io.log }));
vi.mock("../../src/app/(app)/pendampingan/data", () => ({ loadQueue: async () => io.queue }));
vi.mock("../../src/app/(app)/keluhan/insiden/data", () => ({ loadPrint: async () => io.print, loadQuestion: async () => io.question }));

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
  it("a letter that ends can be renewed until a later one is recorded", async () => {
    const draw = async (delegations: unknown[], extra = {}) => { io.del = { kind: "ok", ctx, o: { ...o, delegations, ...extra } }; return text(await page()); };
    expect(await draw([row])).toContain("Perpanjang");
    expect(await draw([{ ...row, state: "valid" }])).not.toContain("Perpanjang");
    expect(await draw([row, { ...row, id: "d2", valid_from: "2027-01-11", valid_until: "2027-12-31", state: "future" }])).not.toContain("Perpanjang");
    // the staff member may no longer take this kind of treatment here
    expect(await draw([row], { staff: [{ id: "s1", name: "Lina", categories: [] }] })).not.toContain("Perpanjang");
    expect(await draw([row], { can_write: false })).not.toContain("Perpanjang");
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
  it("the start form speaks of the letter of the performer chosen there and of nobody else (AU-clinical-9)", async () => {
    const { lettersOf } = await import("../../src/app/(app)/ruang/room-notes");
    const { StartForm } = await import("../../src/app/(app)/ruang/forms");
    const people = [{ staff_id: "s1", name: "Lina", mode: "delegated" }, { staff_id: "s3", name: "Rudi", mode: "delegated" }, { staff_id: "s5", name: "Tia", mode: "supervised" }];
    const of = (n: RoomNotes | null, me: string, role = "nurse") => text(renderToStaticMarkup(createElement(StartForm, { ctx: { ...ctx, r: role }, visit: "v", item: { id: "i", name: "Laser" }, performers: people,
      supervisors: [{ staff_id: "s9", name: "dr. Bima" }], assistants: [], requests: [], me, assigned: null, early: false, category: null, letters: lettersOf(n, "i") } as never)));
    expect(lettersOf(notes, "i")).toEqual({ open: [{ staff_id: "s1", state: "missing" }], away: ["dr. Citra"], hold: false });
    expect(lettersOf(null, "i")).toBeNull();
    expect(of(notes, "s1")).toContain("Surat pelimpahan Lina belum dicatat.");
    expect(of(notes, "s1")).toContain("Tindakan tetap bisa dimulai.");
    expect(of({ ...notes, hold: true }, "s1")).toContain("Tindakan menunggu sampai dokter mencatat suratnya");
    expect(of(notes, "s1")).not.toContain("Buka Pelimpahan");
    expect(of(notes, "s1", "doctor")).toContain("Buka Pelimpahan Tindakan");
    for (const quiet of [of(notes, "s3"), of(null, "s1"), of({ ...notes, items: [] }, "s1")]) expect(quiet).not.toMatch(/Surat pelimpahan|dr\. Citra/);
    expect(of(notes, "s5")).toContain("Tidak masuk hari ini: dr. Citra.");
    expect(of(notes, "s5")).not.toContain("Surat pelimpahan");
  });
  it("two treatments of one visit ask for the identity and the room once, and each start posts both (AU-clinical-9)", async () => {
    const { VisitStartCard, VisitStartProvider } = await import("../../src/app/(app)/ruang/visit-start");
    const { StartForm } = await import("../../src/app/(app)/ruang/forms");
    const start = (id: string, name: string) => createElement(StartForm, { key: id, ctx, visit: "v", item: { id, name }, performers: [], supervisors: [], assistants: [], requests: [], me: "s1" } as never);
    const html = renderToStaticMarkup(createElement(VisitStartProvider, { planned: "r2" } as never, createElement(VisitStartCard, { key: "c", rooms: [{ id: "r1", name: "Ruang A" }, { id: "r2", name: "Ruang B" }], follows: false }), start("i1", "Laser"), start("i2", "Peeling")));
    expect(html.match(/type="checkbox"/g)).toHaveLength(1);
    expect(html.match(/name="room" value="r2"/g)).toHaveLength(2);
    expect(html.match(/name="identity" value=""/g)).toHaveLength(2); // not ticked yet: nothing claims a matched patient
    expect(html.match(/Cocokkan identitas pasien di atas/g)).toHaveLength(2);
  });
  it("shows the device line with Koreksi for seven days, and says so when it cannot be read", async () => {
    const { DeviceLines } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (n: RoomNotes | null, now: string) => text(renderToStaticMarkup(createElement(DeviceLines, { notes: n, item: "i", execution: e, name: "Laser Wajah", ctx: ctx as never, now, tz: "Asia/Jakarta" })));
    expect(of(notes, `${T}T04:00:00Z`)).toMatch(/Laser 1, Pipi: 12 J\/cm2.*dicatat Lina.*Koreksi.*Catat Alat dan Setelan/);
    expect(of(notes, "2027-01-24T04:00:00Z")).not.toMatch(/Koreksi|Catat Alat/);
    expect(of(null, `${T}T04:00:00Z`)).toContain("belum dapat ditampilkan");
  });
  it("before the first shot the sheet says so, afterwards one button asks for the empty counts (ENG-03)", async () => {
    const { DeviceLines } = await import("../../src/app/(app)/ruang/room-notes");
    const line = { ...notes.items[0].lines[0], type: "laser", fields: { energi: "41" } as Record<string, string>, settings: "41 J/cm2", checked: { key: "energi", line: "p", was: "14", now: "41" } };
    const of = (lines: RoomNotes["items"][number]["lines"], state = "running") => text(renderToStaticMarkup(createElement(DeviceLines, { notes: { ...notes, items: [{ ...notes.items[0], lines }] }, item: "i", execution: { ...(e as object), state } as never, name: "Laser Wajah", ctx: ctx as never, now: `${T}T04:00:00Z`, tz: "Asia/Jakarta" })));
    expect(of([])).toContain("Catat Setelan Dulu");
    expect(of([], "finished")).toContain("Catat Alat dan Setelan");
    expect(of([line])).toMatch(/dicatat Lina, energi 41 J\/cm² sudah dicek, sesi lalu 14 J\/cm².*Isi Tembakan.*Catat Alat dan Setelan/);
    expect(of([{ ...line, checked_by: "Rudi" }])).toContain("dicatat Lina, energi 41 J/cm² sudah dicek Rudi, sesi lalu 14 J/cm²"); // another person confirmed it
    expect(of([{ ...line, type: "hifu" }])).toContain("41 sudah dicek, sesi lalu 14)"); // filed as another type since: no unit is invented
    expect(of([{ ...line, type: "hifu", settings: "41 J" }])).toContain("Isi Garis");
    expect(of([{ ...line, type: "hifu" }])).not.toMatch(/Isi (Tembakan|Garis)/); // filed as another type since: the count would be refused
    for (const x of [{ fields: { energi: "41", tembakan: "9" } }, { type: "rf", fields: { daya: "30" } }, { fields: null }] as Partial<typeof line>[]) expect(of([{ ...line, ...x }])).not.toMatch(/Isi (Tembakan|Garis)/);
    expect(of([line], "running")).not.toContain("Catat Setelan Dulu");
  });
  it("tells the room what the patient told the doctor, and sends a doctor to nobody (ENG-05)", async () => {
    const { ToldDoctor } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (role: string, said: RoomNotes["said"], running = false) => text(renderToStaticMarkup(createElement(ToldDoctor, { notes: { ...notes, said }, items: [{ plan_item_id: "i", name: "Laser" }], role, running })));
    const sun = { sunburn: { a: "yes" as const, note: "Kamis, di pantai" } };
    expect(of("nurse", sun)).toMatch(/Kata pasien ke dokter hari ini:.*baru berjemur \(Kamis, di pantai\).*Pastikan dengan dokter sebelum mulai\./);
    expect(of("therapist", sun, true)).toContain("sebelum melanjutkan");
    expect(of("doctor", sun)).not.toContain("Pastikan dengan dokter");
    expect(of("nurse", {}).trim()).toBe("");
    // one box for the visit: with several open treatments each answer names its own, without any there is nothing
    const many = (items: { plan_item_id: string; name: string }[]) => text(renderToStaticMarkup(createElement(ToldDoctor, { notes: { ...notes, said: sun, items: [...notes.items, { ...notes.items[0], plan_item_id: "x", category: "facial", device_types: ["hifu"] }] }, items, role: "nurse" })));
    expect(many([{ plan_item_id: "i", name: "Laser" }, { plan_item_id: "x", name: "HIFU" }])).toMatch(/pantai\), untuk Laser\s/);
    expect(many([{ plan_item_id: "x", name: "HIFU" }]).trim()).toBe("");
    expect(many([]).trim()).toBe("");
    expect(text(renderToStaticMarkup(createElement(ToldDoctor, { notes: null, items: [{ plan_item_id: "i", name: "Laser" }], role: "nurse" })))).toContain("belum dapat ditampilkan"); // never silence
  });
  it("shows an answer only where the question belongs to the treatment", async () => {
    const { toldLines } = await import("../../src/app/(app)/ruang/room-notes");
    const of = (category: string, device_types: string[] = [], said: RoomNotes["said"] = { sunburn: { a: "yes", note: "Kamis" }, implant: { a: "yes" }, thick_scar: { a: "yes" } }) =>
      toldLines({ said, items: [{ plan_item_id: "i", category, device_types }] } as unknown as RoomNotes, "i").join("; ");
    const [sun, metal, scar] = ["Kulit terbakar matahari atau baru berjemur (Kamis)", "Alat atau logam yang ditanam di tubuh", "Bekas luka menebal"];
    expect(of("laser_non_ablative", ["laser"])).toBe([scar, sun].join("; "));
    expect(of("peeling_chemical")).toBe([scar, sun].join("; "));
    expect(of("microneedling")).toContain(metal); // none named: it may be RF microneedling
    expect(of("facial", ["ipl"])).toBe(sun);
    expect(of("facial", ["rf"])).toBe(metal);
    expect(of("facial", ["hifu"])).toBe(metal);
    expect(of("facial")).toBe("");
    expect(of("laser_non_ablative")).toContain(metal); // no machine named: it may be RF or HIFU
    expect(of("microneedling", ["microneedling_device"])).toBe(scar);
    expect(of("laser_non_ablative", ["laser"], {})).toBe("");
    expect(toldLines(null, "i")).toEqual([]);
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
  const open = (o: object, query: Record<string, string>) => { io.log = { kind: "ok", ctx, branch: { id: "b", name: "Kemang" }, tz: "Asia/Jakarta", branches: [{ id: "b", name: "Kemang" }], wide: false, patients: [], ov: { ...ov, ...o } }; return body(import("../../src/app/(app)/logbook/page"), q(query)); };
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

describe("Catat sebagai insiden?", () => {
  it("a question that could not be read says so; a reader it is not for sees nothing (outside review 039)", async () => {
    const { IncidentQuestion } = await import("../../src/app/(app)/keluhan/insiden/question");
    const open = async (d: unknown) => { io.question = d; const el = await IncidentQuestion({ task: "t" }); return el ? text(renderToStaticMarkup(el)) : ""; };
    expect(await open(null)).toBe("");
    expect(await open("failed")).toContain("Pertanyaan insiden belum bisa dibaca");
  });
});

describe("a part that could not be read (outside review 041)", () => {
  it("vials of another patient: said, not left out", async () => {
    const { VialNotices } = await import("../../src/app/(app)/ruang/[visitId]/vial");
    const open = (vials: [] | null) => text(renderToStaticMarkup(createElement(VialNotices, { ctx: ctx as never, vials })));
    expect(open([])).toBe("");
    expect(open(null)).toContain("belum bisa dibaca");
  });
  it("Pendampingan: who still has to choose", async () => {
    const page = (await import("../../src/app/(app)/pendampingan/page")).default as unknown as (p: unknown) => { props: { children: El[] } };
    const open = async (choosing: Set<string> | null) => {
      io.queue = { kind: "ok", ctx, staffId: "s", tz: "Asia/Jakarta", choosing, queue: { branchName: "Kemang", visits: [{ id: "v1", patientName: "Sari", patientMrn: "RM-1", intakeState: "sent", doctor: "done", closed: false, checkedInAt: new Date(`${T}T03:00:00Z`), authorName: null, authorId: null }] } };
      const inner = page(q({})).props.children[0].props.children;
      return text(renderToStaticMarkup((await inner.type(inner.props)) as never));
    };
    expect(await open(new Set())).not.toMatch(/belum bisa dibaca|Belum pasti/);
    const unread = await open(null);
    expect(unread).toContain("belum bisa dibaca");
    expect(unread).toContain("Belum pasti"); // the row itself is not called finished either
  });
});
