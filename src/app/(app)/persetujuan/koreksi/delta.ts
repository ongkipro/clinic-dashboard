// HYG-AUDIT-22 (button sweep P1, 19:94–95, PR-13): what a late record correction changes, field by field, so the
// records officer or facility head decides on the content and not blind. Pure: the caller reads the record through
// the audited clinical reader (record_get) and passes the base content and the correction's net delta (CLIN-023:
// only the keys whose value changes). Nothing here is logged.
import type { RecordContent } from "../../../../modules/clinical/records/records";
import { formatVital, ICD10, SECTION_LABEL, templateNames, templateValues, VITALS } from "../../pemeriksaan/labels";

export type DeltaRow = { label: string; before: string; after: string };
type Base = Partial<RecordContent>;

const dash = (s: string | null | undefined) => (s && s.trim() ? s : "Belum diisi");
const vitalsText = (v: Record<string, number> | null | undefined) =>
  dash(VITALS.filter((x) => v?.[x.key] != null).map((x) => `${x.label} ${formatVital(x.key, v![x.key])} ${x.unit}`).join(" · "));
const icdText = (codes: string[] | null | undefined) =>
  dash((codes ?? []).map((c) => `${c} ${ICD10.find((x) => x[0] === c)?.[1] ?? ""}`.trim()).join(", "));

// The rows in the sheet's order. A key absent from the delta is unchanged and not listed.
export function correctionRows(base: Base, delta: Base): DeltaRow[] {
  const rows: DeltaRow[] = [];
  for (const k of Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]) {
    if (k in delta) rows.push({ label: SECTION_LABEL[k], before: dash(base[k]), after: dash(delta[k]) });
  }
  const tplAfter = "template_key" in delta ? delta.template_key : base.template_key;
  const after = "template_values" in delta ? delta.template_values : base.template_values;
  const names = [templateNames(base.template_key, base.template_values), templateNames(tplAfter, after)]; // a second template can come or go without a new key
  if (names[0] !== names[1]) rows.push({ label: "Templat", before: dash(names[0]), after: dash(names[1]) });
  if ("template_values" in delta) {
    rows.push({ label: "Isian templat", before: dash(templateValues(base.template_key, base.template_values)), after: dash(templateValues(tplAfter, after)) });
  }
  if ("vitals" in delta) rows.push({ label: "Tanda vital", before: vitalsText(base.vitals), after: vitalsText(delta.vitals) });
  if ("icd10_codes" in delta) rows.push({ label: "ICD-10", before: icdText(base.icd10_codes), after: icdText(delta.icd10_codes) });
  return rows;
}
