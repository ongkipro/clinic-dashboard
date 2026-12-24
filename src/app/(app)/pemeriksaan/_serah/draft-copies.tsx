// The unchangeable copies of an unsigned draft (rules 110, 111; P20): who handed it to whom and why, and what stood there when the visit closed. Oldest first.
import { Disclosure } from "../../../../components/ui/disclosure";
import type { DraftCopy, SafetyQuestion } from "../../../../modules/clinical/exam/exam";
import { formatVital, SECTION_LABEL, TEMPLATE_FIELDS, TEMPLATE_LABEL, VITALS } from "../labels";
import { ANSWER_LABEL, DOCTOR_QUESTION } from "../safety";
import { PART } from "../section";

const at = (iso: string) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso))} WIB`;
const TITLE: Record<DraftCopy["kind"], (c: DraftCopy) => string> = {
  handed: (c) => `Dipindahkan dari ${c.author_name} ke ${c.to_name}`,
  taken: (c) => `Diambil alih ${c.to_name} dari ${c.author_name}`,
  visit_closed: () => "Isi saat kunjungan ditutup, belum ditandatangani",
  unfinished: (c) => `Ditutup sebagai tidak diselesaikan oleh ${c.by_name}`,
};

export function DraftCopies({ copies }: { copies: DraftCopy[] }) {
  if (copies.length === 0) return null;
  return (
    <section aria-labelledby="salinan-draf-h" className={PART}>
      <h3 id="salinan-draf-h" className="m-0 text-sm font-semibold text-foreground">Riwayat sebelum tanda tangan</h3>
      <ol className="m-0 grid min-w-0 list-none gap-2 p-0">
        {copies.map((c) => {
          const text = (Object.keys(SECTION_LABEL) as (keyof typeof SECTION_LABEL)[]).filter((k) => c.content[k]);
          const tpl = c.content.template_key;
          const vitals = VITALS.filter((v) => c.content.vitals[v.key] != null);
          const answers = (Object.keys(DOCTOR_QUESTION) as SafetyQuestion[]).filter((q) => c.content.safety_answers?.[q]);
          const empty = text.length === 0 && !tpl && vitals.length === 0 && answers.length === 0 && c.content.icd10_codes.length === 0 && c.content.marks.length === 0;
          return (
            <li key={c.id} className="min-w-0">
              <Disclosure summary={<>{TITLE[c.kind](c)}<span className="font-normal text-muted-foreground">{` · ${at(c.created_at)}`}</span></>}>
                <div className="grid min-w-0 gap-2 pb-2 pt-1 [&>p]:m-0 [&>p]:[overflow-wrap:anywhere]">
                  {c.reason && <p><strong>{c.kind === "unfinished" ? "Catatan:" : "Alasan:"}</strong> {c.reason}</p>}
                  {c.contact_note && <p><strong>Usaha menghubungi:</strong> {c.contact_note}</p>}
                  {tpl && <p><strong>Templat:</strong> {[TEMPLATE_LABEL[tpl], TEMPLATE_FIELDS[tpl]?.filter((x) => c.content.template_values[x.key]).map((x) => `${x.label} ${c.content.template_values[x.key]}`).join(", ")].filter(Boolean).join(" · ")}</p>}
                  {text.map((k) => <p key={k}><strong>{SECTION_LABEL[k]}:</strong> {c.content[k]}</p>)}
                  {vitals.length > 0 && <p className="tabular-nums"><strong>Tanda vital:</strong> {vitals.map((v) => `${v.label} ${formatVital(v.key, c.content.vitals[v.key])} ${v.unit}`).join(" · ")}</p>}
                  {answers.map((q) => <p key={q}><strong>{DOCTOR_QUESTION[q]}</strong> {[ANSWER_LABEL[c.content.safety_answers![q]!.a], c.content.safety_answers![q]!.note].filter(Boolean).join(" · ")}</p>)}
                  {c.content.icd10_codes.length > 0 && <p><strong>ICD-10:</strong> {c.content.icd10_codes.join(", ")}</p>}
                  {c.content.marks.length > 0 && <p><strong>Peta:</strong> {c.content.marks.map((m) => m.label).join(", ")}</p>}
                  {empty && <p className="text-sm text-muted-foreground">Belum ada isi yang tersimpan saat itu.</p>}
                </div>
              </Disclosure>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
