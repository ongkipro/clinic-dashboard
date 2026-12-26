// Ringkasan untuk Dokter Baru (/pemeriksaan/[visitId]/ringkasan, CF-9): everything a doctor who meets this patient for the first time asks, on one screen: the safety
// facts of every branch, the goal, the plan and what is left, the last sessions with settings and doses, the routine, photos and the last evaluation. Read only, and only
// with an open visit at the active branch (doctor_brief). What could not be read says so and is never shown as "none".
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { UUID } from "../../../../../lib/form";
import { doctorBrief, type DoctorBrief } from "../../../../../modules/clinical/doctors/doctors";
import { patientPlans } from "../../../../../modules/clinical/plans/plans";
import { goalLines, nextStep, unitWord } from "../../../../../modules/clinical/plans/words";
import { lastEvaluation, RESULT } from "../../../../../modules/clinical/progress/words";
import { linesOf, outLines, outText, PARTS } from "../../../../../modules/clinical/routine/words";
import { requestContext } from "../../../../../modules/org/context/store";
import { REACTION } from "../../../../../modules/treatment/note-fields";
import { dayAt, momentAt, todayAt } from "../../../branch-time";
import { CLASS_LABEL } from "../../../keluhan/insiden/labels";
import { loadProgress } from "../../../pasien/[id]/perkembangan-part";
import { loadRoutine } from "../../../pasien/[id]/rutinitas-part";
import { loadLast, loadSessionPhotos, RecentTreatments, skinText } from "../../../ruang/last-sessions";
import { answerOf, answerText, type Answer, DOCTOR_QUESTION } from "../../safety";
import { ageAt, FACT_LABEL, isNegated } from "../../labels";
import { medicineLines } from "../../medicine-words";
import { ownRead } from "../../own-read";
import { Section } from "../../section";

export const metadata: Metadata = { title: "Ringkasan untuk Dokter Baru", robots: { index: false, follow: false } };
type Props = { params: Promise<{ visitId: string }> };
const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground [overflow-wrap:anywhere]";
const UNREAD = "Belum dapat ditampilkan. Muat ulang halaman, atau tanyakan ke pasien.";
/** One short form for every date of the page. */
const shortDay = (day: string) => dayAt(`${day.slice(0, 10)}T00:00:00Z`, "UTC");
type Fact = { label: string; lines: { text: string; alarm?: boolean }[] };

function reactionText(r: DoctorBrief["reactions"][number]): string {
  const where = `${shortDay(r.on)}, ${r.branch}`;
  if (r.source === "note") return `${REACTION.options!.find(([k]) => k === r.what)?.[1] ?? r.what} setelah ${r.treatment} (${where})`;
  return r.source === "complaint" ? `Keluhan berat: ${r.what} (${where})` : `Insiden ${CLASS_LABEL[r.what]?.long ?? r.what} (${where}). Rinciannya di register insiden.`;
}
function safetyFacts(b: DoctorBrief): Fact[] {
  const told = (k: string) => b.told.filter((x) => x.kind === k);
  const asked = (q: string) => b.answers.find((x) => x.question === q);
  const pregnancy = [...told("pregnancy").map((x) => ({ on: x.on, text: `${x.value} (kata pasien ke Beauty Consultant, ${shortDay(x.on)}, ${x.branch})`, alarm: answerOf("pregnancy", x.value) !== "no" })),
    ...(asked("pregnancy") ? [asked("pregnancy")!].map((x) => ({ on: x.on, text: `${answerText({ a: x.answer as Answer, note: x.note })} (kata pasien ke dokter, ${shortDay(x.on)}, ${x.branch})`, alarm: x.answer === "yes" })) : [])].sort((x, y) => (x.on < y.on ? 1 : -1));
  const implant = asked("implant");
  return [
    { label: "Alergi", lines: b.allergies.map((x) => ({ text: `${x.value}${x.provenance === "clinician_verified" ? "" : " (belum diverifikasi)"}`, alarm: !isNegated(x.value) })) },
    { label: "Kehamilan atau menyusui", lines: pregnancy.map(({ text, alarm }) => ({ text, alarm })) },
    { label: "Reaksi berat sebelumnya", lines: b.reactions.map((r) => ({ text: reactionText(r), alarm: true })) },
    { label: "Implan, filler dan benang", lines: [...(implant ? [{ text: `${DOCTOR_QUESTION.implant} ${answerText({ a: implant.answer as Answer, note: implant.note })} (${shortDay(implant.on)})`, alarm: true }] : []), ...b.inside.map((x) => ({ text: `${x.name}, ${shortDay(x.on)}, ${x.branch}, ${x.doctor}` }))] },
    { label: "Obat yang sedang dipakai", lines: medicineLines(b.medicines, undefined, b.timezone).map((x) => ({ text: x.text, alarm: x.tone === "ask" })) },
    { label: "Kondisi dan perawatan lain", lines: [...[...told("condition"), ...told("prior_treatment")].map((x) => ({ text: `${FACT_LABEL[x.kind]}: ${x.value} (${shortDay(x.on)})` })),
      ...b.answers.filter((x) => !["pregnancy", "implant", "allergy", "medication"].includes(x.question)).map((x) => ({ text: `${DOCTOR_QUESTION[x.question as keyof typeof DOCTOR_QUESTION] ?? x.question} ${answerText({ a: x.answer as Answer, note: x.note })} (${shortDay(x.on)})` }))] },
  ];
}

async function Body({ params }: Props) {
  const { visitId } = await params;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const role = rc.kind === "ok" ? rc.active.context.actingRole : undefined;
  if (role !== "doctor") return <PermissionState title="Ringkasan untuk Dokter Baru" object="ringkasan pasien" roles={["doctor"] as Role[]} role={role} />;
  const b = UUID.test(visitId) ? await ownRead("doctor-brief", (db) => doctorBrief(db, visitId)) : null;
  if (!b) notFound();
  const id = b.patient.id;
  const [plans, progress, routine, last] = await Promise.all([ownRead("brief-plans", (db) => patientPlans(db, id)), loadProgress(id), loadRoutine(id), loadLast(visitId)]);
  const photos = await loadSessionPhotos(last, id);
  const age = b.patient.birth_date ? ageAt(b.patient.birth_date, todayAt(b.timezone)) : null;
  return (
    <>
      <PageTitle title="Ringkasan untuk Dokter Baru" back={{ label: "Lembar Pemeriksaan", href: `/pemeriksaan/${visitId}` }}
        subtitle={[b.patient.name, b.patient.mrn, age === null ? "" : `${age} tahun`].filter(Boolean).join(" · ")} />
      <div className="@container grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] items-start gap-4">
        <Section id="aman-h" title="Yang harus diketahui dulu" className="col-span-full" description="Dari semua cabang. Tanyakan lagi ke pasien sebelum tindakan.">
          <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4 text-sm">
            {safetyFacts(b).map((f) => (
              <div key={f.label} className="grid min-w-0 content-start gap-1"><dt className="font-semibold">{f.label}</dt>
                {f.lines.length === 0 ? <dd className="m-0 text-muted-foreground">Tidak ada yang tercatat</dd> : f.lines.map((l, i) => <dd key={i} className={`m-0 [overflow-wrap:anywhere] ${l.alarm ? "font-medium text-destructive" : ""}`}>{l.text}</dd>)}</div>
            ))}
          </dl>
        </Section>
        <Section id="rencana-h" title="Tujuan dan rencana">
          <p className={muted}>{[b.main ? `Dokter utama ${b.main}.` : "Dokter utama belum dipilih.", b.skin ? `${skinText(b.skin)}.` : "Jenis kulit belum dicatat."].join(" ")}</p>
          {!plans ? <p className={muted}>{UNREAD}</p> : (
            <>
              {plans.goals && <ul aria-label="Harapan pasien" className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm">{goalLines(plans.goals).map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}</ul>}
              {plans.plans.length === 0 && <p className={muted}>Belum ada rencana yang berjalan.</p>}
              {plans.plans.map((p) => {
                const step = nextStep(p);
                const left = p.items.filter((i) => !i.refused).map((i) => ({ ...i, rest: i.qty - (i.state?.done ?? 0) })).filter((i) => i.rest > 0);
                const e = progress && step ? lastEvaluation(progress, p.id, step.stage) ?? (progress.evaluations ?? []).filter((x) => x.plan_id === p.id).at(-1) : progress?.evaluations?.filter((x) => x.plan_id === p.id).at(-1);
                return (
                  <section key={p.id} aria-label={p.title} className="grid min-w-0 gap-1 border-t border-border pt-3 text-sm [overflow-wrap:anywhere]">
                    <h3 className="m-0 text-sm font-semibold">{p.title}</h3>
                    {p.condition && <p className="m-0">{`Kondisi: ${p.condition}`}</p>}
                    {p.extra.expected_result && <p className="m-0">{`Hasil yang masuk akal: ${p.extra.expected_result}`}</p>}
                    <p className="m-0">{left.length ? `Sisa: ${left.map((i) => `${i.name} ${i.rest} ${unitWord(i.kind)} (tahap ${i.stage})`).join(", ")}` : "Semua item sudah diberikan."}</p>
                    {e && <p className="m-0">{`Penilaian terakhir: ${RESULT[e.result]}, tahap ${e.stage}, ${e.doctor}, ${shortDay(e.on)}. ${e.next_step}`}</p>}
                  </section>
                );
              })}
              {plans.next && <p className={muted}>{`Janji berikutnya ${momentAt(plans.next.starts_at, b.timezone)} di ${plans.next.branch}.`}</p>}
            </>
          )}
        </Section>
        <Section id="rutinitas-h" title="Rutinitas di Rumah">
          {!routine ? <p className={muted}>{UNREAD}</p> : routine.lines.length === 0 ? <p className={muted}>Belum ditulis.</p> : (
            <>
              {outLines(routine.lines).map((l) => <p key={l.id} role="note" className="m-0 text-sm text-warning [overflow-wrap:anywhere]">{outText(l)}</p>)}
              {PARTS.map(({ key, label }) => linesOf(routine.lines, key).length > 0 && <p key={key} className="m-0 text-sm [overflow-wrap:anywhere]"><span className="font-medium">{`${label}: `}</span>{linesOf(routine.lines, key).map((l) => l.name).join(", ")}</p>)}
            </>
          )}
        </Section>
        <Section id="tindakan-h" title="Tindakan terakhir, setelan dan foto" className="col-span-full">
          {!last ? <p className={muted}>{UNREAD}</p> : last.recent.length === 0 ? <p className={muted}>Belum pernah mendapat tindakan di klinik ini.</p> : <RecentTreatments last={last} photos={photos} />}
          <Button asChild variant="outline" className="justify-self-start"><Link href={`/pasien/${id}/perkembangan`} prefetch={false} className="no-underline">Perkembangan dan Foto</Link></Button>
        </Section>
      </div>
    </>
  );
}

export default function RingkasanDokterPage(p: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Ringkasan untuk Dokter Baru" back={{ label: "Antrean Dokter", href: "/pemeriksaan" }} /><LoadingList rows={5} /></>}><Body {...p} /></Suspense>
    </main>
  );
}
