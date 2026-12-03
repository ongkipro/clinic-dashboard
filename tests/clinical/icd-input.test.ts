// HYG-AUDIT-39 (NEEDS-REVIEW L4): the exam form accepts any ICD-10 code typed in `icd_lain` besides the short picker.
// The parser keeps the database pattern (examinations_icd10_check) and the 10-code cap; a bad token is named back.
import { describe, expect, it } from "vitest";
import { ICD10, ICD10_LIST_PATTERN, ICD10_MAX, parseIcd10List } from "../../src/app/(app)/pemeriksaan/labels";

const DB_PATTERN = /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/; // drizzle/0070_examinations.sql exam_save

describe("ICD-10 free entry", () => {
  it("normalises, splits and de-duplicates", () => {
    expect(parseIcd10List(" l63.9, z41.1;L63.9\nL80 ")).toEqual({ codes: ["L63.9", "Z41.1", "L80"] });
    expect(parseIcd10List("")).toEqual({ codes: [] });
  });
  it("names the first token that is not an ICD-10 code", () => {
    expect(parseIcd10List("L70.0, jerawat")).toEqual({ bad: "jerawat" });
    expect(parseIcd10List("L7")).toEqual({ bad: "L7" });
    expect(parseIcd10List("L70.")).toEqual({ bad: "L70." });
  });
  it("the browser pattern accepts exactly what the parser accepts", () => {
    const html = new RegExp(`^(?:${ICD10_LIST_PATTERN})$`, "v"); // HTML pattern semantics: whole value, v flag
    for (const ok of ["L70.0", "l63.9, z41.1", "L80;L82 D22.9", "Z41.1,"]) {
      expect(html.test(ok), ok).toBe(true);
      expect("codes" in parseIcd10List(ok), ok).toBe(true);
    }
    for (const bad of ["jerawat", "L70.0, jerawat", "L7", "L70.", "L70.12345"]) {
      expect(html.test(bad), bad).toBe(false);
      expect("bad" in parseIcd10List(bad), bad).toBe(true);
    }
  });
  it("the short picker only holds codes the database accepts, each once", () => {
    for (const [c] of ICD10) expect(c, c).toMatch(DB_PATTERN);
    expect(new Set(ICD10.map(([c]) => c)).size).toBe(ICD10.length);
    expect(ICD10_MAX).toBe(10);
  });
});
