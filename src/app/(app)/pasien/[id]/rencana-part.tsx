// Rencana on the profile (CF-4, 0499): the running plans of the patient for the doctor, BC and front office: the next step and Buat Janji, what is done, paid
// and left per stage, what the patient hopes for, "Pikir Dulu" and "Jangan ditawari lagi". The condition stands only for the doctor.
import { CalendarDays, CalendarPlus, Printer } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { stateText } from "../../../../modules/clinical/exam/plan-state";
import { patientPlans } from "../../../../modules/clinical/plans/plans";
import { type Goals, goalLines, shortDay, nextStep, planSessions, type PlanPart, type PlanSession, planTotal, plusDays, rupiah, stageDay, stagesOf, tooClose, unitWord } from "../../../../modules/clinical/plans/words";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { ownRead } from "../../pemeriksaan/own-read";
import { when } from "../../templat/labels";
import { PlanTimeline } from "../../pemeriksaan/plan-timeline";
import { SilentItem, ThinkFirst } from "./rencana-forms";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";

export async function PlansPart({ ctx, patient, books }: { ctx: RenderedContext; patient: string; books: boolean }) {
  const d = await ownRead("patient-plans", (db) => patientPlans(db, patient));
  if (!d) return <p className={muted}>Belum bisa dimuat. Rencana dibaca di cabang tempat pasien pernah datang atau punya janji.</p>;
  if (d.plans.length === 0) return <p className={muted}>Belum ada rencana yang berjalan. Dokter membuatnya di lembar pemeriksaan.</p>;
  return (
    <div className="grid min-w-0 gap-6">
      {d.goals && <ul aria-label="Harapan pasien" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">{goalLines(d.goals).map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}</ul>}
      {d.next && <p className="m-0 text-sm">{`Janji berikutnya ${when(d.next.starts_at, d.timezone)}, ${d.next.branch}.`}</p>}
      {d.plans.map((p) => <OnePlan key={p.id} p={p} ctx={ctx} patient={patient} today={d.today} goals={d.goals} sessions={planSessions(p, d.given, d.booked, d.today)} />)}
      <div className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-4">
        {/* outline: the strong Buat Janji stands in the head of the profile, for the same people and to the same page */}
        {books && !d.next && d.plans.some((p) => nextStep(p)) && <Button asChild variant="outline"><Link href={`/jadwal/baru?pasien=${patient}`} className="no-underline"><CalendarPlus aria-hidden="true" />Buat Janji Tahap Berikutnya</Link></Button>}
        {books && d.plans.some((p) => nextStep(p)?.items.some((i) => i.kind === "service" && i.qty - (i.state?.done ?? 0) > 1)) && <Button asChild variant="outline"><Link href={`/jadwal/rangkaian?pasien=${patient}`} prefetch={false} className="no-underline"><CalendarDays aria-hidden="true" />Jadwalkan Rangkaian</Link></Button>}
        <Button asChild variant="outline"><Link href={`/pasien/${patient}/rencana`} prefetch={false} className="no-underline"><Printer aria-hidden="true" />Lembar Rencana</Link></Button>
      </div>
    </div>
  );
}

/** What comes next in a plan, in one sentence; also on the overview. */
export function stepText(p: PlanPart, today: string): string {
  const step = nextStep(p);
  if (!step) return "Semua item di rencana ini sudah diberikan atau tidak ditawarkan. Dokter dapat menyelesaikan rencananya.";
  return `Langkah berikutnya, tahap ${step.stage}${step.day ? (step.day <= today ? ", sudah waktunya" : `, mulai ${shortDay(step.day)}`) : ""}: ${step.items.map((i) => i.name).join(", ")}`;
}

function OnePlan({ p, ctx, patient, today, goals, sessions }: { p: PlanPart; ctx: RenderedContext; patient: string; today: string; goals: Goals | null; sessions: PlanSession[] }) {
  const step = nextStep(p);
  const total = planTotal(p);
  const close = tooClose(p, goals);
  return (
    <section aria-label={p.title} className="grid min-w-0 gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <div className="grid min-w-0 gap-1">
        <h3 className="m-0 text-base font-semibold [overflow-wrap:anywhere]">{p.title}</h3>
        <p className={muted}>{`Dibuat ${shortDay(p.extra.from)}, ${p.extra.branch}`}</p>
        {p.condition && <p className={muted}>{`Kondisi: ${p.condition}`}</p>}
        {p.extra.expected_result && <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Hasil yang masuk akal: ${p.extra.expected_result}`}</p>}
      </div>
      <p className="m-0 rounded-md bg-muted/40 p-3 text-sm font-medium [overflow-wrap:anywhere]" data-slot="langkah-berikutnya">
        {stepText(p, today)}
      </p>
      {close.length > 0 && <ul aria-label="Jarak tahap" className="m-0 grid list-none gap-1 p-0 text-sm text-warning">{close.map((x) => <li key={x}>{x}</li>)}</ul>}
      <PlanTimeline sessions={sessions} />
      {stagesOf(p).map((s) => {
        const day = stageDay(p.extra, s);
        return (
          <div key={s} className="grid min-w-0 gap-1">
            <p className="m-0 text-xs font-medium text-muted-foreground">{`Tahap ${s}${day ? `, mulai ${shortDay(day)}` : ""}`}</p>
            <ul className="m-0 grid min-w-0 list-none p-0">
              {p.items.filter((i) => i.stage === s).map((i) => {
                const silent = !!p.extra.silent?.includes(i.id);
                const has = stateText(i);
                return (
                  <li key={i.id} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2 text-sm">
                    <span className="min-w-0 grow basis-[14rem] [overflow-wrap:anywhere]">{`${i.name}, ${i.qty} ${unitWord(i.kind)}`}{has && <span className="block text-xs text-muted-foreground first-letter:uppercase">{has}</span>}</span>
                    {i.refused && <StatusBadge tone="neutral">Ditolak pasien</StatusBadge>}
                    {i.held && <StatusBadge tone="danger">Ditahan dokter</StatusBadge>}
                    {silent && <StatusBadge tone="neutral">Tidak ditawarkan lagi</StatusBadge>}
                    {i.line_total != null && <span className="tabular-nums whitespace-nowrap">{rupiah(i.line_total)}</span>}
                    {!i.refused && !i.held && (silent || (i.state?.rest ?? i.qty) > 0) && <SilentItem ctx={ctx} patient={patient} plan={p.id} item={i.id} name={i.name} silent={silent} />}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <p className="m-0 flex flex-wrap justify-between gap-x-4 border-t border-border pt-3 text-sm font-semibold"><span>Belum dibayar</span><span className="tabular-nums">{total === null ? "Harga belum lengkap" : rupiah(total)}</span></p>
      {p.extra.think_until && <p className="m-0 text-sm">{`Pasien masih berpikir sampai ${shortDay(p.extra.think_until)}.`}</p>}
      {step && total !== 0 && <ThinkFirst ctx={ctx} patient={patient} plan={p.id} min={plusDays(today, 1)} max={plusDays(today, 180)} />}
    </section>
  );
}
