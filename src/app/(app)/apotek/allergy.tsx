// The allergy answers on Rincian Penyerahan (PR-18, CD-19): red only for a real allergy; an answer that only says "no" is a quiet line
// (isNegated, the rule the examination sheet and Ruang use). Text that is not clearly a "no" stays red. Nothing recorded is said too: an
// empty list also means "Tidak ada alergi" was chosen (exam_cautions leaves that value out). `history` (0221) tells the two empty lists apart: a
// patient nobody asked, and one who does not know, are said as such, also after the hand-over.
import { OctagonAlert } from "lucide-react";
import { allergiesInName, isNegated } from "../pemeriksaan/labels";

const quiet = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

const NOTHING = { never: "Riwayat alergi belum ditanyakan.", unknown: "Pasien tidak tahu riwayat alerginya.", asked: "Tidak ada alergi yang tercatat." } as const;

export function AllergyPanel({ cautions, open, history, item, children }: { cautions: readonly { fact_id: string; value: string }[]; open: boolean; history: keyof typeof NOTHING; item: string; children?: React.ReactNode }) {
  const real = cautions.filter((c) => !isNegated(c.value));
  const denied = cautions.filter((c) => isNegated(c.value)).map((c) => c.value).join("; ");
  if (real.length === 0) {
    return (
      <section aria-label="Alergi" data-allergy="none" className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-border bg-card p-[16px] @t4/page:p-[24px] print:hidden">
        <h2 className="m-0 text-base font-semibold text-foreground">Alergi</h2>
        <p className={quiet}>{denied ? `Jawaban tercatat: ${denied}` : `${NOTHING[history]}${open ? " Tanyakan ke pasien sebelum menyerahkan." : ""}`}</p>
        {children}
      </section>
    );
  }
  return (
    <section aria-label="Alergi" data-allergy="recorded" className="grid min-w-0 gap-2 print:hidden">
      <div className="grid min-w-0 gap-1 rounded-[var(--radius-group)] border border-destructive/30 bg-danger-soft p-[16px] @t4/page:p-[24px] text-destructive">
        <h2 className="m-0 flex items-center gap-2 text-base font-semibold"><OctagonAlert aria-hidden="true" className="size-4 shrink-0" />Alergi tercatat</h2>
        <ul className="m-0 grid list-disc gap-1 pl-5 font-semibold">{real.map((c) => <li key={c.fact_id} className="[overflow-wrap:anywhere]">{c.value}</li>)}</ul>
        {/* by name only, as on the doctor's prescription: no line here is never "safe" */}
        {open && allergiesInName(real.map((c) => c.value), item).length > 0 && <p role="alert" className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{`${item} mungkin memicu alergi ini. Tanyakan ke dokter sebelum menyerahkan.`}</p>}
        {children}
      </div>
      {denied && <p className={quiet}>{`Jawaban lain yang tercatat: ${denied}`}</p>}
    </section>
  );
}
