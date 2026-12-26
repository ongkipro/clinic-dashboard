// What the patient answered on the Halaman Pasien before this visit (VF-3, 0507): the patient's own words, unverified until the intake is sent. Read on its
// own and only by the roles of the reader; each opening is in the audit log. It fills nothing in: the BC asks and writes the intake.
import { StatusBadge } from "../../../components/ui/status-badge";
import { previsitAnswers } from "../../../modules/crm/patient-page/links";
import type { AnswerKind } from "../../../modules/crm/patient-page/page";
import { activeZone } from "../active-zone";
import { dayAt } from "../branch-time";
import { FACT_LABEL } from "../pendampingan/labels";
import { ownRead } from "./own-read";

const ORDER: AnswerKind[] = ["allergy", "medication", "pregnancy", "condition", "skincare", "prior_treatment", "note"];
const READERS = ["bc", "doctor", "nurse", "facility_head"];

export async function PrevisitAnswersBox({ role, visit }: { role: string; visit: string }) {
  if (!READERS.includes(role)) return null;
  const r = await ownRead("previsit-answers", async (db) => ({ x: await previsitAnswers(db, visit) }));
  if (!r) return <p className="m-0 text-sm text-muted-foreground">Jawaban pasien sebelum datang belum bisa dibaca. Muat ulang halaman.</p>;
  if (!r.x) return null;
  const { answers, checked } = r.x;
  const tz = await activeZone();
  return (
    <section aria-label="Jawaban pasien sebelum datang" className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-2"><strong className="font-medium">Diisi pasien sebelum datang</strong><span className="text-muted-foreground">{dayAt(r.x.at, tz)}</span>
        <StatusBadge tone={checked ? "neutral" : "warning"}>{checked ? "Sudah ditanyakan saat intake" : "Belum diperiksa"}</StatusBadge></p>
      <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-6 gap-y-2">
        {ORDER.filter((k) => answers[k]).map((k) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{FACT_LABEL[k]}</dt><dd className="m-0 [overflow-wrap:anywhere]">{answers[k]}</dd></div>)}
      </dl>
      {!checked && <p className="m-0 text-xs text-muted-foreground">Tanyakan lagi ke pasien sebelum dipakai.</p>}
    </section>
  );
}
