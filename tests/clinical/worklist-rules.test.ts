// PLAN.md ranks 7 and 9, the pure rules: the order and minutes of Antrean Dokter, the next patient of Ruang Tindakan (only someone who checked in),
// the way back from Persetujuan Tindakan (only a listed page of this application), and the patient header that never reads an unread allergy
// list as "none".
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { defaultTab, groupOf, mineOrder, needsDoctor, queueOrder, tabsOf, waitMinutes, waitText } from "../../src/app/(app)/pemeriksaan/worklist";
import { PatientHeader } from "../../src/app/(app)/persetujuan-tindakan/patient-header";
import { UnsignedSection } from "../../src/app/(app)/pemeriksaan/unsigned";
import { finished, needsStart, nextPatient, roomOrder, roomReadiness, waitWords } from "../../src/app/(app)/ruang/order";
import { track } from "../../src/app/(app)/ruang/track";
import { returnTo } from "../../src/lib/return-to";
import type { QueueVisit } from "../../src/modules/clinical/exam/exam";
import type { RoomVisit } from "../../src/modules/treatment/treatment";

vi.mock("server-only", () => ({}));

const q = (id: string, at: string, o: Partial<QueueVisit> = {}) => ({ id, checked_in_at: `2026-12-23T${at}:00Z`, exam_id: null, exam_state: null, intake_state: "sent", ...o }) as QueueVisit;
const room = (id: string, at: string, o: Partial<RoomVisit> & { state?: string } = {}) => ({
  visit_id: id, checked_in_at: `2026-12-23T${at}:00Z`, closed: false, blocker: null, items: [{ plan_item_id: "i", name: "Facial", stage: 1, execution: o.state ? { state: o.state } : null }], ...o,
}) as unknown as RoomVisit;

describe("Antrean Dokter", () => {
  it("ready first, then being examined, waiting for the intake, signed; the earliest arrival first within each", () => {
    const list = [q("signed", "01:00", { exam_id: "e", exam_state: "signed" }), q("wait", "01:10", { intake_state: null }), q("draft", "01:20", { exam_id: "e", exam_state: "draft" }), q("ready2", "02:00"), q("ready1", "01:30")];
    expect(queueOrder(list).map((v) => v.id)).toEqual(["ready1", "ready2", "draft", "wait", "signed"]);
    expect(list[0].id).toBe("signed"); // the answer itself is not reordered
  });
  it("whole minutes, hours after sixty, never negative", () => {
    expect(waitMinutes("2026-12-23T01:00:00Z", "2026-12-23T01:12:59Z")).toBe(12);
    // both shown as 08.32: they wait equally long
    expect(waitMinutes("2026-12-23T01:32:05Z", "2026-12-23T02:12:30Z")).toBe(waitMinutes("2026-12-23T01:32:55Z", "2026-12-23T02:12:30Z"));
    expect(waitMinutes("2026-12-23T01:00:00Z", "2026-12-23T00:59:00Z")).toBe(0);
    expect([0, 12, 60, 125].map(waitText)).toEqual(["baru datang", "menunggu 12 menit", "menunggu 1 jam", "menunggu 2 jam 5 menit"]);
  });
});

describe("Antrean Dokter: whose patients (0673)", () => {
  const v = (id: string, doctor_id: string | null, o: Partial<QueueVisit> = {}) => q(id, "01:00", { closed: false, doctor: "not_started", doctor_id, ...o });
  it("own, free, a colleague's; without the doctor step nobody is missing", () => {
    expect([v("a", "me"), v("b", null), v("c", "you"), v("d", null, { doctor: "not_needed" }), v("e", null, { doctor: "done" })].map((x) => groupOf(x, "me"))).toEqual(["saya", "bebas", "lain", "lain", "lain"]);
    expect([v("a", null), v("b", null, { closed: true }), v("c", null, { doctor: "not_needed" })].map(needsDoctor)).toEqual([true, false, false]);
  });
  it("starts with her own, else the free ones, else all; a closed visit opens no tab", () => {
    expect(defaultTab([v("a", null), v("b", "me")], "me")).toBe("saya");
    expect(defaultTab([v("a", null), v("b", "me", { closed: true })], "me")).toBe("bebas");
    expect(defaultTab([v("a", "you")], "me")).toBe("semua");
    expect(defaultTab([], "me")).toBe("semua");
  });
  it("one doctor sees no tabs; the facility head has no own list unless she is a doctor too", () => {
    const r = { isDoctor: true, alsoDoctor: false, me: "me", doctors: [{ id: "me" }] };
    expect(tabsOf(r)).toEqual([]);
    expect(tabsOf({ ...r, doctors: [{ id: "me" }, { id: "you" }] })).toEqual(["saya", "bebas", "semua"]);
    expect(tabsOf({ ...r, doctors: [{ id: "you" }] })).toEqual(["saya", "bebas", "semua"]); // her licence lapsed: her own patients stay
    const head = { ...r, isDoctor: false, me: "head", doctors: [{ id: "me" }, { id: "you" }] };
    expect([tabsOf(head), tabsOf({ ...head, alsoDoctor: true }), tabsOf({ ...head, doctors: [{ id: "me" }] })]).toEqual([["bebas", "semua"], ["saya", "bebas", "semua"], []]);
  });
  it("her own list: by state, then by the hour of the booking, or of the arrival without one", () => {
    const list = [v("late", "me", { starts_at: "2026-12-23T04:00:00Z" }), v("walk", "me", { checked_in_at: "2026-12-23T03:00:00Z" }), v("early", "me", { checked_in_at: "2026-12-23T03:30:00Z", starts_at: "2026-12-23T02:00:00Z" }),
      v("draft", "me", { exam_id: "e", exam_state: "draft", starts_at: "2026-12-23T01:00:00Z" })];
    expect(mineOrder(list).map((x) => x.id)).toEqual(["early", "walk", "late", "draft"]);
  });
});

describe("Ruang Tindakan: pasien berikutnya", () => {
  const run = room("run", "01:00", { state: "started" }); const closed = room("closed", "00:30", { closed: true }); const done = room("done", "00:40", { state: "finished" });
  const held = room("held", "01:05", { blocker: "clinic_stop" }); const early = room("early", "01:10"); const late = room("late", "02:00"); const later = room("later", "02:10");
  const all = [done, later, held, closed, late, run, early];
  it("who can start now, the earliest arrival first; then who still waits; never under treatment, finished or closed; none is none", () => {
    const waits = new Map([["early", ["examination_unsigned", "consent_missing"]], ["late", []], ["later", []], ["held", []]]);
    expect(nextPatient(all, waits)?.visit_id).toBe("late");
    expect(nextPatient([run, closed, held, early], waits)?.visit_id).toBe("held"); // nobody ready: a visit on hold counts as still waiting, by arrival
    expect(nextPatient([run, closed, done], waits)).toBeNull();
    expect(nextPatient([], waits)).toBeNull();
    // a finished visit the cashier has not closed yet is below everyone who waits
    expect(roomOrder(all, waits).map((v) => v.visit_id)).toEqual(["run", "late", "later", "held", "early", "done", "closed"]);
  });
  it("the start rule could not be read: order of arrival, nobody is called ready", () => {
    expect(roomOrder(all, null).map((v) => v.visit_id)).toEqual(["run", "held", "early", "late", "later", "done", "closed"]);
  });
  it("what the patient did not take on the paid bill, or refuses, calls nobody in and is not under treatment (0624)", () => {
    const paid = { selection: "done", payment: "done" } as unknown as RoomVisit["steps"];
    const item = (state: string | null) => ({ plan_item_id: state ?? "rest", name: "Facial", stage: 1, execution: state ? { state } : null }) as unknown as RoomVisit["items"][number];
    const waits = new Map([["bought", ["payment_unpaid"]], ["over", ["payment_unpaid", "consent_missing"]], ["owes", ["payment_unpaid"]], ["refused", ["consent_refused"]]]);
    const bought = room("bought", "00:10", { steps: paid }); const over = room("over", "00:20", { steps: paid, items: [item("finished"), item(null)] });
    const owes = room("owes", "03:00", { steps: { ...paid, payment: "in_progress" } as RoomVisit["steps"] }); const no = room("refused", "00:30", { steps: paid });
    expect(nextPatient([bought, over, no, owes], waits)?.visit_id).toBe("owes");
    expect(nextPatient([bought, over, no], waits)).toBeNull();
    expect(roomOrder([bought, over, no, owes], waits).map((v) => v.visit_id)).toEqual(["owes", "bought", "over", "refused"]);
    expect(waitWords(["not_chosen"])).toBe("tidak dipilih pasien");
  });
  it("what a patient still waits for, in a word each", () => {
    expect(waitWords([])).toBe("");
    expect(waitWords(["payment_unpaid", "consent_mismatch"])).toBe("persetujuan, pembayaran");
    expect(waitWords(["examination_unsigned", "contraindication_unresolved", "consent_missing"])).toBe("pemeriksaan dokter, persetujuan");
    expect(waitWords(["contraindication_unresolved", "new_code"])).toBe("tinjauan dokter, syarat lain");
  });
  it("after a first treatment finishes, an added or second unstarted treatment still shows readiness and is not marked Selesai", () => {
    const steps = { intake: "done", doctor: "done", selection: "done", consent: "done", payment: "done", preparation: "not_needed", treatment: "done", dispensing: "not_needed" } as RoomVisit["steps"];
    const v = room("v2", "01:00", {
      steps,
      items: [
        { plan_item_id: "i1", name: "Facial", stage: 1, execution: { state: "finished" } } as unknown as RoomVisit["items"][number],
        { plan_item_id: "i2", name: "Peeling", stage: 1, execution: null },
      ],
    });
    const ready = new Map([["v2", [] as string[]]]);
    expect(needsStart(v, ready)).toBe(true);
    expect(roomReadiness(v, ready)).toEqual({ tone: "success", label: "Siap dimulai" });
    expect(track(v, [], true, true).at).toBe("Tindakan");
    const added = new Map([["v2", ["consent_mismatch", "payment_unpaid"]]]);
    const additions = new Set(["i2"]);
    // Approved mid-visit addition on an already-paid visit is never dismissed as not_chosen.
    expect(needsStart(v, added, additions)).toBe(true);
    expect(roomReadiness(v, added, additions)).toEqual({ tone: "neutral", label: "Belum siap: persetujuan, pembayaran" });
    expect(track(v, ["consent_mismatch", "payment_unpaid"], false, true).at).toBe("Persetujuan");
    // Unpaid second planned treatment while invoice is still open.
    const owing = room("v2", "01:00", { steps: { ...steps, payment: "in_progress" } as RoomVisit["steps"], items: v.items });
    expect(needsStart(owing, added)).toBe(true);
    expect(roomReadiness(owing, added)).toEqual({ tone: "neutral", label: "Belum siap: persetujuan, pembayaran" });
    // Refused or truly not-chosen second treatment leaves nothing more to start.
    const refused = new Map([["v2", ["consent_refused"]]]);
    expect(needsStart(v, refused)).toBe(false);
    expect(roomReadiness(v, refused)).toBeNull();
    expect(needsStart(v, new Map([["v2", ["payment_unpaid"]]]))).toBe(false);
    expect(track(v, [], false, false).at).toBe("Selesai");
  });
  it("a later stage of the plan does not call the patient back in after the treatment of today; an addition does", () => {
    const steps = { intake: "done", doctor: "done", selection: "not_needed", consent: "done", payment: "not_needed", preparation: "not_needed", treatment: "done", dispensing: "not_needed" } as RoomVisit["steps"];
    const at = (stage: number) => room("v3", "01:00", {
      steps,
      items: [
        { plan_item_id: "i1", name: "Laser", stage: 2, execution: { state: "finished" } } as unknown as RoomVisit["items"][number],
        { plan_item_id: "i2", name: "Peeling", stage, execution: null },
      ],
    });
    const ready = new Map([["v3", [] as string[]]]); // the package covers the next stage too, so nothing in the database holds it
    expect(needsStart(at(3), ready)).toBe(false);
    expect(roomReadiness(at(3), ready)).toBeNull();
    expect(needsStart(at(2), ready)).toBe(true);
    expect(needsStart(at(1), ready)).toBe(true);
    expect(needsStart(at(3), ready, new Set(["i2"]))).toBe(true);
    // Done for today, so not in the place of who is under treatment, whatever the later stage still waits for.
    for (const waits of [ready, new Map([["v3", ["consent_missing"]]])]) {
      expect(finished(at(3), waits)).toBe(true);
      expect(finished(at(2), waits)).toBe(false);
      expect(roomOrder([at(3), early], waits).map((v) => v.visit_id)).toEqual(["early", "v3"]);
    }
  });
  it("after a first treatment the next one is ready or waits like any other, never under treatment", () => {
    const item = (id: string, state: string | null) => ({ plan_item_id: id, name: "Facial", stage: 1, execution: state ? { state } : null }) as unknown as RoomVisit["items"][number];
    const second = (id: string, at: string) => room(id, at, { items: [item("a", "finished"), item("b", null)] });
    const run = room("run", "05:00", { state: "running" }); const go = room("go", "02:00"); const owes = room("owes", "01:30");
    const waits = new Map([["go", []], ["two-ready", []], ["two-waits", ["consent_missing"]], ["owes", ["consent_missing"]]]);
    expect(roomOrder([second("two-waits", "01:00"), owes, second("two-ready", "03:00"), go, run], waits).map((v) => v.visit_id)).toEqual(["run", "go", "two-ready", "two-waits", "owes"]);
  });
  it("additions that could not be read: an unpaid treatment is never called not chosen, done or put off", () => {
    const paid = { selection: "done", payment: "done" } as unknown as RoomVisit["steps"];
    const items = (stage: number) => [{ plan_item_id: "i1", name: "Laser", stage: 1, execution: { state: "finished" } }, { plan_item_id: "i2", name: "Peeling", stage, execution: null }] as unknown as RoomVisit["items"];
    const waits = new Map([["v4", ["payment_unpaid"]]]);
    for (const stage of [1, 2]) {
      const v = room("v4", "01:00", { steps: paid, items: items(stage) });
      expect([finished(v, waits, null), needsStart(v, waits, null)]).toEqual([false, true]);
      expect(roomReadiness(v, waits, null)).toEqual({ tone: "neutral", label: "Belum siap: pembayaran" });
      expect([finished(v, waits, new Set()), needsStart(v, waits, new Set())]).toEqual([true, false]); // read, and it is no addition
    }
  });
});

describe("Persetujuan Tindakan: the way back", () => {
  const id = "0192f0a0-0000-7000-8000-000000000001";
  it("accepts the room, the sheet and the request, exactly", () => {
    expect(returnTo(`/ruang/${id}`)).toEqual({ href: `/ruang/${id}`, label: "Kembali ke Ruang Tindakan" });
    expect(returnTo(`/pemeriksaan/${id}`)?.label).toBe("Kembali ke Lembar Pemeriksaan");
    expect(returnTo(`/permintaan/${id}`)?.label).toBe("Kembali ke Permintaan Klinis");
  });
  it("anything else is no origin", () => {
    for (const x of [undefined, "", "/", "/ruang", "/ruang/", "/kasir", `/pasien/${id}`, "//evil.example", `//evil.example/ruang/${id}`, `https://evil.example/ruang/${id}`, `/\\evil.example`, "javascript:alert(1)",
      `/ruang/${id}/`, `/ruang/${id}?x=1`, `/ruang/${id}#x`, `/ruang/${id}/../../keluar`, `/ruang/${id}\n`, `\t/ruang/${id}`, "%2F%2Fevil.example", `/ruang%2F${id}`, `/RUANG/${id}`, [`/ruang/${id}`, "//evil.example"]])
      expect([x, returnTo(x)]).toEqual([x, null]);
  });
});

describe("Persetujuan Tindakan: patient header", () => {
  const html = (p: Partial<Parameters<typeof PatientHeader>[0]>) => renderToStaticMarkup(createElement(PatientHeader, { birthDate: "1992-03-14", today: "2026-12-23", cautions: [], ...p }));
  it("birth date and age, and the allergies in red", () => {
    const x = html({ cautions: [{ factId: "f", kind: "allergy", value: "Lidokain", provenance: "clinician_verified", sentAt: new Date() }] });
    expect(x).toContain("Lahir 14 Maret 1992 (34 tahun)");
    expect(x).toMatch(/Alergi tercatat.*Lidokain \(diverifikasi\)/);
    expect(x).toContain('bg-danger-soft');
  });
  it("the age turns on the birthday, by the branch's date", () => {
    expect(html({ today: "2027-03-13" })).toContain("(34 tahun)");
    expect(html({ today: "2027-03-14" })).toContain("(35 tahun)");
  });
  it("an unread list is not 'none'; an empty one says so; a missing birth date is said", () => {
    expect(html({ cautions: null })).toContain("Alergi belum dapat ditampilkan. Tanyakan ke pasien sebelum tanda tangan.");
    expect(html({ cautions: null })).not.toContain("Tidak ada alergi");
    expect(html({})).toContain("Tidak ada alergi yang tercatat.");
    expect(html({ birthDate: null })).toContain("Tanggal lahir belum tercatat");
  });
});

describe("Belum Ditandatangani", () => {
  const exam = { visit_id: "v", exam_id: "e", checked_in_at: "2026-05-04T15:30:00Z", days: 1, patient_name: "Pasien", patient_mrn: "RM-1", author_id: "a", author_name: "dr. A" };
  const html = (o: object) => renderToStaticMarkup(createElement(UnsignedSection, { isDoctor: true, list: { today: "2026-05-06", timezone: "Asia/Jayapura", branch_name: "Jayapura", total: 1, exams: [exam], elsewhere: [], ...o } }));
  it("the date is the branch's, the same one the age counts from (WIT: Tuesday, though still Monday in WIB)", () => {
    expect(html({}).replace(/<[^>]*>/g, "")).toContain("diperiksa Selasa, 5 Mei");
    expect(html({})).toContain("Kemarin");
  });
  it("drafts at another branch are named even when none waits here; nothing anywhere is no section", () => {
    const x = html({ total: 0, exams: [], elsewhere: [{ branch_name: "Cabang Dua", total: 2 }] });
    expect(x).toContain("Draf Anda di cabang lain: Cabang Dua (2).");
    expect(x).not.toContain("(0)");
    expect(html({ total: 0, exams: [] })).toBe("");
  });
});
