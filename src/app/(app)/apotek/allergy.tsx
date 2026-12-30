// The allergy answers on Rincian Penyerahan (PR-18, CD-19), in the one box of all pages (allergy-box.tsx). `history` (0221) tells the empty lists apart: a
// patient nobody asked, one who does not know (both in amber), and "Tidak ada alergi" (exam_cautions leaves that value out), also after the hand-over.
import { cn } from "cn";
import { AllergyBox } from "../../../components/patients/allergy-box";
import { allergiesInName, isNegated, NO_ALLERGY_SAID } from "../pemeriksaan/labels";

const NOTHING = { never: NO_ALLERGY_SAID.ask, unknown: NO_ALLERGY_SAID.unknown, asked: NO_ALLERGY_SAID.none } as const;

export function AllergyClash({ cautions, item }: { cautions: readonly { fact_id: string; value: string }[]; item: string }) {
  const real = cautions.filter((c) => !isNegated(c.value)).map((c) => c.value);
  if (!item || allergiesInName(real, item).length === 0) return null;
  return <p role="alert" className="m-0 text-sm font-semibold text-destructive [overflow-wrap:anywhere]">{`${item} mungkin memicu alergi ini. Tanyakan ke dokter sebelum menyerahkan.`}</p>;
}

export function AllergyPanel({ cautions, open, history, item, children }: { cautions: readonly { fact_id: string; value: string }[]; open: boolean; history: keyof typeof NOTHING; item: string; children?: React.ReactNode }) {
  return (
    <AllergyBox className="print:hidden" items={cautions.map((c) => ({ id: c.fact_id, value: c.value }))}
      none={<p className={cn("m-0 text-sm [overflow-wrap:anywhere]", history === "asked" ? "text-muted-foreground" : "text-warning")}>{`${NOTHING[history]}${open ? " Tanyakan ke pasien sebelum menyerahkan." : ""}`}</p>}>
      {/* by name only, as on the doctor's prescription: no line here is never "safe" */}
      {open && <AllergyClash cautions={cautions} item={item} />}
      {children}
    </AllergyBox>
  );
}
