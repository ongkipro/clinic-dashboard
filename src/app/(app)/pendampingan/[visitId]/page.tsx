// Pendampingan flow (UX-7, 17:115, PR-9, CLIN-001; T-051): one visit. Step header Intake & Foto → Dokter →
// Diskusi Pilihan → Bayar from the visit's own step columns. Once the doctor is done, steps 3–4: the plan items
// with live prices, chosen by toggle, confirmed once and sent to Kasir ▸ Siap ditagih (C-01). Step 1: the intake form (draft, BC Pembimbing only) or the locked view once sent; the Foto
// panel (HYG-AUDIT-43): the BC takes photos by angle on this open visit and sees the patient's photos (_media/panel.tsx). History: a column at ≥ 1180 px, "Riwayat Singkat"
// disclosure below that (the form stays mounted, so edits are kept).
import { RoutineAtIntake } from "../../pasien/[id]/rutinitas-part";
import type { Metadata } from "next";
import { Check } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusMode } from "../../../../components/shell/shell";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { visitLinks } from "../../../../components/templates/visit-links";
import { STICKY_PANE } from "../../../../components/templates/tiers";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import Link from "next/link";
import { Button } from "../../../../components/ui/button";
import { goalLines } from "../../../../modules/clinical/plans/words";
import { type Caution, type Fact, NO_ALLERGY } from "../../../../modules/clinical/intake/intake";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { AddAllergy } from "../../pemeriksaan/_alergi/forms";
import { PrevisitAnswersBox } from "../../pemeriksaan/previsit";
import { intakeQuestions } from "../../pemeriksaan/safety";
import { AllergyAnswer } from "../../pemeriksaan/allergy-answer";
import { CautionBox, Section } from "../../pemeriksaan/section";
import { loadVisit } from "../data";
import { GuidingForm, IntakeForm, OpenIntake, SelectionForm } from "../forms";
import { CHIP_LABEL, FACT_LABEL, FACT_ORDER, priorFact, STEP_STATE } from "../labels";
import { DiscussionEnd } from "../discussion";
import { MadeChoices } from "../made-choice";
import { NOTHING_LEFT, nothingLeft } from "../../../../modules/clinical/exam/plan-state";
import { OpenComplaint } from "../../keluhan/open-mark";

export const metadata: Metadata = { title: "Pendampingan" };

// lazy: history dates are calendar days in Jakarta (a WITA/WIT day boundary may differ by one near midnight); no time is shown.
const date = (d: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(d);
const muted = "m-0 text-sm text-muted-foreground";
// The four steps. The one that is open now says what it waits for in its own cell, so nothing below repeats it.
type VisitSteps = { closed: boolean; intake: string; late?: boolean; doctor: string; selection: string; payment: string };
const finished = (s: string) => s === "done" || s === "not_needed";
function stepsOf(v: VisitSteps, pack?: string): { label: string; state: string; done: boolean; current: boolean }[] {
  const all = [
    { label: "Intake & Foto", code: v.late ? "not_needed" : v.intake, now: undefined },
    { label: "Dokter", code: v.doctor, now: v.doctor === "in_progress" ? "Sedang diperiksa dokter" : "Menunggu pemeriksaan dokter" },
    { label: "Diskusi Pilihan", code: v.selection, now: pack ?? "Pasien belum memilih rencana perawatan" },
    { label: "Bayar", code: v.payment, now: "Menunggu pembayaran di Kasir" },
  ];
  const at = v.closed ? -1 : all.findIndex((s) => !finished(s.code));
  return all.map((s, i) => ({
    label: s.label, done: finished(s.code), current: i === at,
    state: i === at && s.now && s.code !== "blocked" ? s.now : v.closed && s.code === "not_started" ? "Tidak dilakukan" : STEP_STATE[s.code] ?? s.code,
  }));
}

// `cautions`: the allergies still recorded (null: unread). The allergy line is the latest fact only, so "Tidak ada alergi" names them.
function History({ facts, cautions, visits }: { facts: Fact[]; cautions: Caution[] | null; visits: { visitId: string; sentAt: Date; complaint: string | null }[] }) {
  if (facts.length === 0 && visits.length === 0) return <p className={muted}>Belum ada kunjungan sebelumnya.</p>;
  return (
    <div className="grid min-w-0 gap-3">
      {facts.length > 0 && (
        <dl className="m-0 grid min-w-0 gap-2">
          {FACT_ORDER.filter((k) => facts.some((f) => f.kind === k)).map((k) => {
            const f = facts.find((x) => x.kind === k)!;
            const { text, mark } = priorFact(f);
            return (
              <div key={k} className="grid min-w-0 gap-0.5">
                <dt className="text-xs font-medium text-muted-foreground">{FACT_LABEL[k]}</dt>
                <dd className="m-0 [overflow-wrap:anywhere]">{text} <span className={muted}>· {f.sentAt ? date(f.sentAt) : ""} · {mark}</span>
                  {k === "allergy" && text === NO_ALLERGY && (cautions === null
                    ? <p className={muted}>Alergi lain belum bisa dibaca. Muat ulang halaman.</p>
                    : cautions.length > 0 && <p className="m-0"><strong>Alergi yang masih tercatat:</strong> {cautions.map((c) => c.value).join(", ")}</p>)}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {visits.length > 0 && (
        <ul className="m-0 grid min-w-0 list-none gap-1 p-0" aria-label="Kunjungan sebelumnya">
          {visits.map((v) => <li key={v.visitId} className="[overflow-wrap:anywhere]"><span className={muted}>{date(v.sentAt)}</span> · {v.complaint}</li>)}
        </ul>
      )}
    </div>
  );
}

async function Body({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const d = await loadVisit(visitId);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Pendampingan" state={{ kind: "permission", object: "pendampingan", page: "/pendampingan", role: d.role }} />;
  if (d.kind === "not-found") notFound();
  const { visit, patient, intake, history, visitsBefore } = d.page;
  // The doctor has signed without an intake: a note from now on helps nobody any more.
  const late = !intake && visit.doctor === "done";
  const steps = stepsOf({ ...visit, late }, d.choices?.packages.some((x) => !x.sold) ? "Paket dipilih, menunggu Kasir" : d.choices?.sessions.length ? "Sesi paket dipesan" : d.choices?.packages.length ? "Paket sudah dijual, sesinya belum dipesan" : undefined);
  const noItems = !d.plans?.some((p) => p.items.some((i) => i.kind !== "package" && !i.refused && !i.held && !i.rx));
  const rxOnly = noItems && !!d.plans?.some((p) => p.items.some((i) => i.rx && !i.refused && !i.held));
  const heldAny = noItems && !!d.plans?.some((p) => p.items.some((i) => i.held));
  const refusedAll = noItems && !!d.plans?.some((p) => p.items.some((i) => i.refused));
  const mine = intake?.authorId === d.staffId;
  const history_ = <History facts={history} cautions={d.cautions} visits={visitsBefore} />;
  return (
    <>
      <PageTitle avatar title={patient.name} back={{ label: "Pendampingan", href: "/pendampingan" }} subtitle={`${patient.mrn}${intake ? ` · Intake oleh ${intake.authorId === d.staffId ? "Anda" : intake.authorName}` : ""}`}
        secondary={visitLinks("bc", visit.id, patient.id, "pendampingan")}
        actionSlot={!visit.closed && !intake && !late ? <OpenIntake ctx={d.ctx} visit={visit.id} label={patient.name} /> : undefined}
        status={visit.closed ? { tone: "neutral", label: "Kunjungan selesai" } : undefined} />
      <Suspense fallback={null}><OpenComplaint patient={patient.id} name={patient.name} /></Suspense>
      {/* Rule 108: every allergy on record, also one a nurse or the pharmacy wrote outside an intake. Heard after the intake was sent (or without
          one) it is added here; in an open draft it belongs in the answers below. */}
      <CautionBox cautions={d.cautions} none={<AllergyAnswer patient={patient.id} />} unread="Alergi belum dapat ditampilkan · tanyakan ke pasien"
        after={!visit.closed && intake?.state !== "draft" ? <AddAllergy ctx={d.ctx} visit={visit.id} back={`/pendampingan/${visit.id}`} /> : undefined} />
      {/* By the width of the content column: one column only when a step would be narrower than its words (200% text on a phone). */}
      <ol aria-label="Langkah pendampingan" className="m-0 grid min-w-0 list-none grid-cols-1 overflow-hidden rounded-[var(--radius-group)] border border-border bg-border gap-px p-0 @min-[20em]:grid-cols-2 @min-[48em]:grid-cols-4">
        {steps.map((st, i) => (
          <li key={st.label} aria-current={st.current ? "step" : undefined}
            className="flex min-h-[52px] min-w-0 items-start gap-2.5 bg-card px-[16px] py-3 text-foreground">
            <span aria-hidden="true" className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium ${st.current ? "border-transparent bg-primary text-primary-foreground" : st.done ? "border-success/25 bg-success-soft text-success" : "border-border text-muted-foreground"}`}>
              {st.done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className="grid min-w-0 gap-0.5">
              <span className="text-sm font-medium [overflow-wrap:anywhere]"><span className="sr-only">{i + 1}. </span>{st.label}</span>
              <span className={`text-xs [overflow-wrap:anywhere] ${st.current ? "text-foreground" : "text-muted-foreground"}`}>{st.state}</span>
            </span>
          </li>
        ))}
      </ol>
      {/* Two panes when the content column (not the viewport) leaves the intake ≥ 480 px: 480 + 20 gap + 320 = 820 px; the container
          query's em is the body's 14 px, so 59em = 826 px (H-23, NAV-7; the same rule as the examination workspace). */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @min-[59em]:grid-cols-[minmax(0,1fr)_320px] @t5/page:grid-cols-[minmax(0,1fr)_26em]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-4">
          <Disclosure summary={`Riwayat Singkat (${visitsBefore.length} kunjungan)`} tone="heading" className="rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-1 @t4/page:px-[24px] @min-[59em]:hidden">
            <div className="pb-2 pt-1">{history_}</div>
          </Disclosure>
          <Section id="intake-h" title="Intake" description="Intake adalah catatan awal dari BC. Belum diverifikasi dokter dan bukan diagnosis."
            action={intake?.state === "sent" && <StatusBadge tone="success">Terkirim ke dokter · terkunci</StatusBadge>}>
            <Suspense fallback={null}><PrevisitAnswersBox role={d.ctx.r} visit={visit.id} /></Suspense>
            {visit.closed && !intake && <p className={muted}>Tidak ada intake di kunjungan ini.</p>}
            {!visit.closed && late && <p className={muted}>Tidak perlu lagi: dokter sudah menandatangani pemeriksaan.</p>}
            {!visit.closed && !intake && !late && <p className={muted}>Belum dimulai. Tekan Mulai Pendampingan di bagian atas halaman.</p>}
            {intake && intake.state === "draft" && mine && !visit.closed && (
              <IntakeForm ctx={d.ctx} visit={visit.id} intake={intake.id} history={history} cautions={d.cautions ?? []} noAllergy={NO_ALLERGY} goals={d.running?.goals} today={d.today} male={patient.sex === "male"}
                asked={intakeQuestions({ category: visit.serviceCategory, sex: patient.sex, birthDate: patient.birthDate, on: visit.checkedInAt.toISOString(), tz: d.tz, before: visitsBefore.length > 0 })}
                draft={{ complaint: intake.complaint, facts: intake.facts, reviewedPrior: intake.reviewedPrior, chips: intake.observation?.chips ?? [], note: intake.observation?.note ?? null, version: intake.version, saved: intake.saved }} />
            )}
            {intake && intake.state === "draft" && !mine && <p className={muted}>Intake ini sedang diisi {intake.authorName}. Hanya BC itu yang mengubah.</p>}
            {intake && intake.state === "sent" && (
              <div className="grid min-w-0 gap-3">
                <p className="m-0 [overflow-wrap:anywhere]"><strong>Keluhan:</strong> {intake.complaint}</p>
                {intake.facts.length > 0 && (
                  <ul className="m-0 grid list-none gap-1 p-0" aria-label="Fakta baru atau berubah">
                    {intake.facts.map((f) => <li key={f.id} className="[overflow-wrap:anywhere]"><strong>{FACT_LABEL[f.kind]}:</strong> {priorFact(f).text} <span className={muted}>{`· ${priorFact(f).mark}`}</span></li>)}
                  </ul>
                )}
                {intake.reviewedPrior.length > 0 && <p className={muted}>{intake.reviewedPrior.length} riwayat dikonfirmasi sama seperti kunjungan lalu.</p>}
                {d.running?.goals && goalLines(d.running.goals).map((x) => <p key={x} className="m-0 [overflow-wrap:anywhere]">{x}</p>)}
                {intake.observation && <p className="m-0"><strong>Observasi Kulit:</strong> {intake.observation.chips.map((c) => CHIP_LABEL[c]).join(", ")}{intake.observation.note ? ` · ${intake.observation.note}` : ""}</p>}
              </div>
            )}
          </Section>
          <Section id="rutinitas-h" title="Rutinitas di Rumah" description={visit.closed ? undefined : "Tanyakan apakah produk ini masih dipakai."}>
            <Suspense fallback={<LoadingList rows={2} label="Memuat rutinitas" />}><RoutineAtIntake ctx={d.ctx} patient={patient.id} visit={visit.id} open={!visit.closed} /></Suspense>
          </Section>
          {d.plans === null ? (
            <p className={muted}>Rencana perawatan belum dapat ditampilkan. Muat ulang halaman.</p>
          ) : d.plans.length > 0 || (!visit.closed && visit.doctor === "done" && visit.selection !== "done" && visit.selection !== "not_needed") ? (
            <Section id="pilihan-h" title="Diskusi Pilihan" description={noItems ? undefined : nothingLeft(d.plans) ? NOTHING_LEFT : "Centang yang dibeli pasien dan sesuaikan jumlahnya, lalu kirim ke Kasir."}>
              {!noItems
                ? <SelectionForm ctx={d.ctx} visit={visit.id} plans={d.plans} sessions={d.choices?.sessions}
                    packages={d.offered.filter((o) => d.choices?.packages.some((x) => x.plan_item_id === o.id && !x.sold)).map((o) => ({ name: o.name, price: o.price }))}
                    taken={d.offered.filter((o) => d.choices?.packages.some((x) => x.plan_item_id === o.id && !x.sold))} />
                : d.offered.length === 0 && <p className={muted}>{rxOnly ? "Yang tersisa di rencana ini obat dengan resep dokter. Tidak ada yang dipilih di sini." : heldAny ? "Semua tindakan dalam rencana ini ditahan dokter atau ditolak pasien. Tidak ada yang perlu dikirim ke Kasir." : refusedAll ? "Pasien menolak semua tindakan dalam rencana ini. Tidak ada yang perlu dikirim ke Kasir." : "Dokter belum menambahkan item ke rencana perawatan pasien ini."}</p>}
            </Section>
          ) : !visit.closed && visit.selection === "done" ? (
            // The answer to Konfirmasi & Kirim ke Kasir, in the place of the form that left with it.
            <>
              <p role="status" className="m-0 rounded-[var(--radius-group)] border border-success/25 bg-success-soft p-4 text-sm font-medium text-success">Pilihan pasien sudah dikonfirmasi dan dikirim ke Kasir.</p>
              {d.made && d.made.items.length > 0 && (
                <Section id="terpilih-h" title="Pilihan Pasien" description={d.made.fixed ? "Tagihannya sudah terbit. Perubahan lewat Kasir." : "Bila pasien berubah pikiran, ubah di sini sebelum tagihan terbit. Produk yang tidak jadi ditandai di Kasir."}>
                  <MadeChoices ctx={d.ctx} visit={visit.id} made={d.made} />
                  {d.more.length > 0 && <Disclosure summary="Tambah Pilihan"><div className="pt-2"><SelectionForm ctx={d.ctx} visit={visit.id} plans={d.more} more /></div></Disclosure>}
                </Section>
              )}
            </>
          ) : null}
          {!!d.running?.plans.length && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button asChild variant="outline"><Link href={`/pasien/${patient.id}/rencana`} prefetch={false} className="no-underline">Lembar Rencana</Link></Button>
              <Button asChild variant="outline"><Link href={`/pasien/${patient.id}?bagian=rencana`} prefetch={false} className="no-underline">Pasien Pikir Dulu</Link></Button>
            </div>
          )}
          <DiscussionEnd ctx={d.ctx} visit={visit} choices={d.choices} offered={d.offered} tz={d.tz}
            planned={visit.selection === "done" || visit.selection === "not_needed" ? null : d.plans?.flatMap((p) => p.items.filter((i) => i.kind === "service").map((i) => i.item_id)) ?? null} />
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t5/page:grid-cols-2 [&>:only-child]:col-span-full">
          {d.guiding === null ? (
            <p className={muted}>BC Pembimbing belum dapat ditampilkan. Muat ulang halaman.</p>
          ) : d.guiding.length > 0 && (
            <Section id="pendamping-h" title="BC Pembimbing">
              {d.guiding.map((p) => <GuidingForm key={p.plan_id} ctx={d.ctx} visit={visit.id} plan={p} />)}
            </Section>
          )}
          <Section id="foto-h" title="Foto">
            <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}>
              <MediaPanel patientId={patient.id} visit={{ id: visit.id, branchId: visit.branchId, open: !visit.closed }} path={`/pendampingan/${visit.id}`} compare={false} />
            </Suspense>
          </Section>
          </div>
        </div>
        <Section as="aside" id="riwayat-h" title={`Riwayat (${visitsBefore.length} kunjungan)`} className={`hidden self-start @min-[59em]:grid ${STICKY_PANE}`}>{history_}</Section>
      </div>
    </>
  );
}

export default function PendampinganVisitPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="@container grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on the accompaniment workspace. */}
      <FocusMode />
      <Suspense fallback={<><PageTitle title="Pendampingan" back={{ label: "Pendampingan", href: "/pendampingan" }} /><LoadingList rows={4} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
