// CW-6: a branch in WITA or WIT read Jakarta's clock on Ruang Tindakan, Pemeriksaan and Persetujuan Tindakan. 23.30 in Jakarta is 00.30 of the next day there.
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ rc: { kind: "ok", active: { context: { activeBranchId: "b2" }, branches: [{ id: "b1", name: "Kemang", timezone: "Asia/Jakarta" }, { id: "b2", name: "Denpasar", timezone: "Asia/Makassar" }] } } as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: async () => io.rc }));
const { activeZone } = await import("../../src/app/(app)/active-zone");
const { clockAt, dayAt, momentAt, todayAt } = await import("../../src/app/(app)/branch-time");
const { ConsentList } = await import("../../src/app/(app)/persetujuan-tindakan/consent-list");
const { DraftCopies } = await import("../../src/app/(app)/pemeriksaan/_serah/draft-copies");
const { medicineLines } = await import("../../src/app/(app)/pemeriksaan/medicine-words");

const { ageAt } = await import("../../src/app/(app)/pemeriksaan/labels");
const { intakeQuestions, doctorQuestions } = await import("../../src/app/(app)/pemeriksaan/safety");
const { medicineWords } = await import("../../src/app/(app)/daftar-cadangan/labels");
const { RxPrint } = await import("../../src/app/(app)/apotek/rx-print");
const { Compounded } = await import("../../src/app/(app)/apotek/compounded");
const { DetailPage } = await import("../../src/components/templates/templates");

const LATE = "2026-12-24T16:30:00Z";
describe("the clock of the branch", () => {
  it("comes from the branch the reader works in", async () => {
    expect(await activeZone()).toBe("Asia/Makassar");
    io.rc = { kind: "ok", active: { context: { activeBranchId: "b1" }, branches: [{ id: "b1", timezone: "Asia/Jakarta" }] } };
    expect(await activeZone()).toBe("Asia/Jakarta");
  });
  it("names the time, the day and the zone word of a WITA and a WIT branch", () => {
    expect([clockAt(LATE, "Asia/Makassar"), dayAt(LATE, "Asia/Makassar"), momentAt(LATE, "Asia/Jayapura"), todayAt("Asia/Makassar", new Date(LATE))]).toEqual(["00.30 WITA", "25 Des 2026", "25 Des 2026, 01.30 WIT", "2026-12-25"]);
    expect(momentAt(LATE, "Asia/Jakarta")).toBe("24 Des 2026, 23.30 WIB");
  });
  it("reaches the consents, the copies of a draft and the medicines", () => {
    const consent = { plan_id: "p", title: "Program Uji", state: "active", captured_at: LATE, items: [], signer: "patient" };
    expect(renderToStaticMarkup(h(ConsentList, { items: [consent] as never, tz: "Asia/Makassar" }))).toContain("25 Des 2026, 00.30 WITA");
    const copy = { id: "c", kind: "visit_closed", created_at: LATE, content: { icd10_codes: [], marks: [], vitals: {}, template_values: {} } };
    expect(renderToStaticMarkup(h(DraftCopies, { copies: [copy] as never, tz: "Asia/Makassar" }))).toContain("25 Des 2026, 00.30 WITA");
    const m = { told: null, told_doctor: null, prescribed: [{ name: "Tretinoin", signa: "malam", signed_at: LATE }] };
    expect(medicineLines(m as never, "2026-12-25T01:00:00Z", "Asia/Makassar")[0].text).toContain("resep klinik hari ini");
  });
  it("asks the age-based questions from midnight on the patient's fifteenth birthday at the branch", () => {
    const p = { sex: "female", birthDate: "2011-12-25", on: LATE, tz: "Asia/Makassar" };
    expect(intakeQuestions({ ...p, category: "facial", before: false })).toContain("pregnancy");
    expect(doctorQuestions({ ...p, booked: null, planned: [], intake: null, answered: {} })).toContain("pregnancy");
    expect(ageAt(p.birthDate, LATE, p.tz)).toBe(15);
    expect(ageAt(p.birthDate, LATE, "Asia/Jakarta")).toBe(14);
  });
  it("dates the downtime medicine list at the branch", () => {
    const medicines = { prescribed: [{ name: "Krim Uji", signa: "malam", signed_at: LATE }] };
    expect(medicineWords({ medicines } as never, "2026-12-25T02:00:00Z", "Asia/Makassar")[0]).toContain("resep klinik hari ini");
  });
  it("dates both kinds of prescription print at the branch", () => {
    for (const role of ["doctor", "pharmacist"]) {
      const c = { role, patient: { name: "Contoh" }, id: "rx", items: [], signed_at: LATE, printed_at: LATE, weight_kg: null, age: 32 };
      const html = renderToStaticMarkup(h(RxPrint, { c: c as never, title: "Resep", tz: "Asia/Makassar" }));
      expect(html).toContain("Tanggal resep</th><td>25 Des 2026");
      expect(html).toContain("00.30 WITA");
    }
  });
  it("shows when a compound was made in the same time zone as the handover", () => {
    const c = { at: LATE, quantity: 1, ingredients: [], use_by: "2026-12-31", hand_by: "2026-12-26" };
    expect(renderToStaticMarkup(h(Compounded, { c: c as never, unit: "pot", tz: "Asia/Jayapura" }))).toContain("25 Des 2026, 01.30 WIT");
  });
  it("dates DetailPage timelines and pharmacy screens in the branch's time zone", () => {
    const html = renderToStaticMarkup(h(DetailPage, { title: "Resep", sections: [], timeline: [{ at: LATE, label: "Diserahkan 1 tube" }], timeZone: "Asia/Makassar" } as never));
    expect(html).toContain("25 Des 2026, 00.30");
    const root = join(import.meta.dirname, "../../src/app/(app)/apotek");
    const racik = readFileSync(join(root, "serahkan/[id]/racik/page.tsx"), "utf8");
    expect(racik).toMatch(/<Compounded\b[^>]*\btz=/);
    const resepDetail = readFileSync(join(root, "resep/[id]/page.tsx"), "utf8");
    expect(resepDetail).toContain("dayAt(x.signed_at, tz)");
    expect(resepDetail).toContain("dayAt(x.valid_until, tz)");
    expect(resepDetail).not.toMatch(/\bwhen\([^,)]+\)/);
    const resepList = readFileSync(join(root, "resep/page.tsx"), "utf8");
    expect(resepList).toContain("dayAt(x.valid_until, tz)");
    const returns = readFileSync(join(root, "pengembalian/page.tsx"), "utf8");
    expect(returns).toContain("when(r.proposed_at, tz)");
  });
  it("no page of the three areas writes Jakarta's clock by itself", () => {
    const root = join(import.meta.dirname, "../../src/app/(app)");
    const own = globSync(["pemeriksaan/**/*.ts*", "ruang/**/*.ts*", "persetujuan-tindakan/**/*.ts*"], { cwd: root })
      .flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").filter((l) => /timeZone: "Asia\/Jakarta"/.test(l)).map(() => f));
    expect(own).toEqual([]);
  });
});
