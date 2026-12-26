// Rule 126 (P20): which safety questions the BC and the doctor are asked, and that "Tidak tahu" never reads as a "no". Pure.
import { describe, expect, it } from "vitest";
import { answerOf, asksPregnancy, doctorQuestions, intakeQuestions, NO_TEXT, YES } from "../../src/app/(app)/pemeriksaan/safety";
import { isNegated } from "../../src/app/(app)/pemeriksaan/labels";
import { NO_ALLERGY } from "../../src/modules/clinical/intake/intake";

const on = "2027-01-05T03:00:00Z";
const woman = { sex: "female", birthDate: "1990-01-01", on };

describe("the BC's questions", () => {
  it("three before a medical treatment and for a walk-in; before an ordinary facial allergy, pregnancy (women 15 to 49) and what changed", () => {
    expect(intakeQuestions({ ...woman, category: "peeling_chemical", before: true })).toEqual(["allergy", "medication", "pregnancy"]);
    expect(intakeQuestions({ ...woman, category: null, before: false })).toEqual(["allergy", "medication", "pregnancy"]);
    expect(intakeQuestions({ ...woman, category: "facial", before: true })).toEqual(["allergy", "pregnancy", "change"]);
    expect(intakeQuestions({ ...woman, birthDate: "1960-01-01", category: "facial", before: true })).toEqual(["allergy", "change"]);
    expect(intakeQuestions({ ...woman, sex: "male", category: "facial", before: false })).toEqual(["allergy"]);
    expect(intakeQuestions({ ...woman, category: "facial", before: false })).toEqual(["allergy", "pregnancy"]);
    expect(intakeQuestions({ ...woman, sex: "male", category: null, before: true })).toEqual(["allergy", "medication"]);
  });
  it.each([["2012-01-06", false], ["2012-01-05", true], ["1977-01-06", true], ["1977-01-05", false], [null, true]])("pregnancy for a woman born %s: %s", (birthDate, want) => {
    expect(asksPregnancy({ sex: "female", birthDate }, on)).toBe(want);
  });
  it("an answer is read back from its stored text", () => {
    expect(NO_TEXT.allergy).toBe(NO_ALLERGY);
    for (const k of ["allergy", "medication", "pregnancy", "change"] as const) {
      expect([answerOf(k, NO_TEXT[k]), answerOf(k, "Tidak tahu"), answerOf(k, YES), answerOf(k, undefined)]).toEqual(["no", "unknown", "yes", ""]);
    }
    expect([isNegated("Tidak"), isNegated("Tidak tahu")]).toEqual([true, false]);
  });
});

describe("the doctor's questions", () => {
  const q = (x: Partial<Parameters<typeof doctorQuestions>[0]>) => doctorQuestions({ ...woman, intake: ["allergy", "medication", "pregnancy"], booked: null, planned: [], answered: {}, ...x });
  it("the three when no intake was sent; the shared ones before peel, laser, needles and threads, sun before peel and light, nerves before toxin; an answered one stays", () => {
    expect(q({})).toEqual([]);
    expect(q({ intake: null })).toEqual(["allergy", "medication", "pregnancy"]);
    for (const c of ["peeling_chemical", "laser_ablative", "laser_non_ablative", "microneedling", "injection", "filler", "toxin", "threads"]) {
      expect(q({ planned: [null, c] })).toEqual(q({ booked: c }));
      expect(q({ booked: c })).toEqual(["isotretinoin", "blood_thinner", "thick_scar", "cold_sore", "infection", "other_clinic",
        ...(["peeling_chemical", "laser_ablative", "laser_non_ablative"].includes(c) ? ["sunburn"] : []), ...(c === "toxin" ? ["nerve_muscle"] : [])]);
    }
    expect(q({ planned: ["facial", "consultation", undefined] })).toEqual([]);
    expect(q({ answered: { cold_sore: { a: "no" } } })).toEqual(["cold_sore"]);
    for (const d of ["rf", "hifu"]) expect(q({ devices: [d] })).toEqual(["other_clinic", "implant"]); // no category of their own
    expect(q({ devices: ["ipl"] })).toEqual(["sunburn"]);
    expect(q({ devices: ["facial_machine"] })).toEqual([]);
    expect(q({ booked: "peeling_chemical", intake: ["allergy", "medication"] })).toContain("pregnancy"); // always together with isotretinoin
  });
  it("a facial that becomes a medical treatment: the doctor asks what the short intake did not; a facial that stays one asks nothing", () => {
    const facial = { booked: "facial", intake: ["allergy", "change"] };
    expect(q({ ...facial, planned: ["infusion"] })).toEqual(["medication", "pregnancy"]);
    expect(q({ ...facial, intake: ["allergy", "medication"], planned: ["infusion"] })).toEqual(["pregnancy"]);
    expect(q({ ...facial, planned: ["peeling_chemical"] }).slice(0, 3)).toEqual(["medication", "pregnancy", "isotretinoin"]);
    expect(q({ ...facial, planned: ["facial", "consultation", null, undefined] })).toEqual([]);
    // outside review 040: radiofrequency, HIFU and light have no category of their own, the device says what the treatment is
    for (const d of ["rf", "hifu", "ipl"]) expect(q({ ...facial, planned: [null], devices: [d] }).slice(0, 2)).toEqual(["medication", "pregnancy"]);
    expect(q({ ...facial, planned: ["facial"], devices: ["facial_machine"] })).toEqual([]);
    // An intake sent before the questions existed is not marked incomplete.
    expect(q({ intake: [], booked: "infusion", planned: ["infusion"] })).toEqual([]);
  });
});
