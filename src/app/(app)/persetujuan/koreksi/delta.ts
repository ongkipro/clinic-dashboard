// HYG-AUDIT-22 (button sweep P1, 19:94–95, PR-13): what a late record correction changes, field by field, so the
// records officer or facility head decides on the content and not blind. Pure: the caller reads the record through
// the audited clinical reader (record_get) and passes the base content and the correction's net delta (CLIN-023:
// only the keys whose value changes). Nothing here is logged.
import type { RecordContent } from "../../../../modules/clinical/records/records";
import { formatVital, ICD10, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, VITALS } from "../../pemeriksaan/labels";

export type DeltaRow = { label: string; before: string; after: string };
type Base = Partial<RecordContent>;

const dash = (s: string | null | undefined) => (s && s.trim() ? s : "Belum diisi");
const templateText = (tpl: string | null | undefined, values: Record<string, string> | null | undefined) =>
  dash((tpl ? TEMPLATE_FIELDS[tpl] ?? [] : []).filter((f) => values?.[f.key]).map((f) => `${f.label} ${values![f.key]}`).join(", "));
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
  if ("template_key" in delta) {
    rows.push({ label: "Templat", before: dash(base.template_key ? TEMPLATE_LABEL[base.template_key] ?? base.template_key : null),
      after: dash(tplAfter ? TEMPLATE_LABEL[tplAfter] ?? tplAfter : null) });
  }
  if ("template_values" in delta) {
    rows.push({ label: "Isian templat", before: templateText(base.template_key, base.template_values), after: templateText(tplAfter, delta.template_values) });
  }
  if ("vitals" in delta) rows.push({ label: "Tanda vital", before: vitalsText(base.vitals), after: vitalsText(delta.vitals) });
  if ("icd10_codes" in delta) rows.push({ label: "ICD-10", before: icdText(base.icd10_codes), after: icdText(delta.icd10_codes) });
  return rows;
}
