// The list of Pendampingan (HYG-AUDIT-109): one state per visit, so the filter counts add up, and the Beauty Consultant's own work stands first.
import { describe, expect, it } from "vitest";
import { type Stage, stageOf, stageOrder } from "../../src/app/(app)/pendampingan/stage";
import { STAGE } from "../../src/app/(app)/pendampingan/labels";

const v = (id: string, intakeState: "draft" | "sent" | null, doctor: string) => ({ id, intakeState, doctor, closed: false });
const visits = [
  v("done", "sent", "done"), v("at-doctor", "sent", "in_progress"), v("waiting", "sent", "not_started"), v("no-intake-doctor", null, "in_progress"),
  v("no-intake-done", null, "done"), v("new", null, "not_started"), v("draft", "draft", "not_started"), v("late-draft", "draft", "in_progress"), v("choose", "sent", "done"),
];
describe("pendampingan stage", () => {
  const choosing = new Set(["choose"]);
  it("every visit is under exactly one filter, also one the doctor saw without an intake", () => {
    const by = Object.fromEntries(visits.map((x) => [x.id, stageOf(x, choosing)]));
    expect(by).toEqual({ done: "selesai", "at-doctor": "terkirim", waiting: "terkirim", "no-intake-doctor": "terkirim", "no-intake-done": "selesai", new: "belum", draft: "draf", "late-draft": "terkirim", choose: "diskusi" });
    const counts = (Object.keys(STAGE) as Stage[]).map((s) => visits.filter((x) => stageOf(x, choosing) === s).length);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(visits.length);
  });
  it("what waits for the Beauty Consultant comes first, else the order of arrival", () => {
    expect(stageOrder(visits, choosing).map((x) => x.id)).toEqual(["choose", "draft", "new", "at-doctor", "waiting", "no-intake-doctor", "late-draft", "done", "no-intake-done"]);
  });
  it("without the reading of the choices nobody is said to have to choose", () => expect(stageOf(visits[8], null)).toBe("selesai"));
});
