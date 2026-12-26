// A new plan starts with what the doctor wrote in Asesmen (AU-clinical-7). The name is a plain program name, never the diagnosis itself: the front office, the
// Beauty Consultant and the patient's own paper show it.
const NAMES: [RegExp, string][] = [
  [/bekas jerawat|parut|scar|bopeng/i, "Program Bekas Jerawat"],
  [/jerawat|akne|acne|komedo/i, "Program Jerawat"],
  [/melasma|kloasma|flek|pigmen|hiperpig|lentigo/i, "Program Flek"],
  [/penuaan|menua|kerut|kendur|aging/i, "Program Peremajaan"],
];
/** The first line of the assessment, without a closing point; at most the 200 letters the field takes. */
export const conditionFrom = (assessment: string): string => (assessment.trim().split("\n")[0] ?? "").trim().replace(/[.;,]+$/, "").slice(0, 200).trim();
export const planTitle = (condition: string): string => (condition.trim() === "" ? "" : NAMES.find(([re]) => re.test(condition))?.[1] ?? "Program Perawatan");
