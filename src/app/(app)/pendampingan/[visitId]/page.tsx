// Pendampingan flow (UX-7, 17:115, PR-9, CLIN-001; T-051): one visit. Step header Intake & Foto → Dokter →
// Diskusi Pilihan → Konfirmasi from the visit's own step columns. Once the doctor is done, steps 3–4: the plan items
// with live prices, chosen by toggle, confirmed once and sent to Kasir ▸ Siap ditagih (C-01). Step 1: the intake form (draft, BC Pembimbing only) or the locked view once sent; the Foto
// panel (HYG-AUDIT-43): the BC takes photos by angle on this open visit and sees the patient's photos (_media/panel.tsx). History: a column at ≥ 1180 px, "Riwayat Singkat"
// disclosure below that (the form stays mounted, so edits are kept).
import type { Metadata } from "next";
import { Check, Info } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FocusMode } from "../../../../components/shell/shell";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type Fact, NO_ALLERGY } from "../../../../modules/clinical/intake/intake";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { loadVisit } from "../data";
import { GuidingForm, IntakeForm, OpenIntake, SelectionForm } from "../forms";
import { CHIP_LABEL, FACT_LABEL, FACT_ORDER, STEP_STATE } from "../labels";

export const metadata: Metadata = { title: "Pendampingan — Clinic Dashboard" };

// lazy: history dates are calendar days in Jakarta (a WITA/WIT day boundary may differ by one near midnight); no time is shown.
const date = (d: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(d);
const muted = "m-0 text-sm text-muted-foreground";
function whereNow(v: { closed: boolean; doctor: string; selection: string; payment: string }): string {
  if (v.closed) return "Kunjungan sudah selesai.";
  if (v.doctor === "not_started") return "Sekarang: menunggu pemeriksaan dokter.";
  if (v.doctor === "in_progress") return "Sekarang: sedang diperiksa dokter.";
  if (v.selection !== "done" && v.selection !== "not_needed") return "Sekarang: dokter selesai; pasien belum memilih rencana perawatan.";
  if (v.payment !== "done" && v.payment !== "not_needed") return "Sekarang: pilihan pasien diteruskan ke Kasir; menunggu pembayaran.";
  return "Sekarang: pembayaran selesai.";
}

function History({ facts, visits }: { facts: Fact[]; visits: { visitId: string; sentAt: Date; complaint: string | null }[] }) {
  if (facts.length === 0 && visits.length === 0) return <p className={muted}>Belum ada kunjungan sebelumnya.</p>;
  return (
    <div className="grid min-w-0 gap-3">
      {facts.length > 0 && (
        <dl className="m-0 grid min-w-0 gap-2">
          {FACT_ORDER.filter((k) => facts.some((f) => f.kind === k)).map((k) => {
            const f = facts.find((x) => x.kind === k)!;
            return (
              <div key={k} className="grid min-w-0 gap-0.5">
                <dt className="font-semibold">{FACT_LABEL[k]}</dt>
                <dd className="m-0 [overflow-wrap:anywhere]">{f.value} <span className={muted}>· {f.sentAt ? date(f.sentAt) : ""} · belum diverifikasi dokter</span></dd>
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
  if (d.kind === "forbidden") return <><PageTitle title="Pendampingan" /><PermissionState object="pendampingan" /></>;
  if (d.kind === "not-found") notFound();
  const { visit, patient, intake, history, visitsBefore } = d.page;
  const steps: { label: string; state: string; done: boolean }[] = [
    { label: "Intake & Foto", state: STEP_STATE[visit.intake] ?? visit.intake, done: visit.intake === "done" },
    { label: "Dokter", state: visit.intake === "done" && visit.doctor === "not_started" ? "Menunggu pemeriksaan dokter" : STEP_STATE[visit.doctor] ?? visit.doctor, done: visit.doctor === "done" },
    { label: "Diskusi Pilihan", state: STEP_STATE[visit.selection] ?? visit.selection, done: visit.selection === "done" },
    { label: "Konfirmasi", state: STEP_STATE[visit.payment] ?? visit.payment, done: visit.payment === "done" },
  ];
  const activeIdx = Math.max(0, steps.findIndex((st) => !st.done));
  const mine = intake?.authorId === d.staffId;
  const history_ = <History facts={history} visits={visitsBefore} />;
  return (
    <>
      <PageTitle title={patient.name} subtitle={`${patient.mrn}${intake ? ` · BC Pembimbing: ${intake.authorId === d.staffId ? "Anda" : intake.authorName}` : ""}`} />
      <ol aria-label="Langkah pendampingan" className="m-0 grid min-w-0 list-none grid-cols-1 gap-2 p-0 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((st, i) => {
          const isCurrent = !st.done && i === activeIdx;
          return (
            <li
              key={st.label}
              aria-current={isCurrent ? "step" : undefined}
              className={`grid min-h-[52px] min-w-0 content-center gap-0.5 rounded-[var(--radius-group)] border px-3.5 py-2.5 shadow-xs ${
                isCurrent
                  ? "border-primary/40 bg-accent text-foreground"
                  : st.done
                    ? "border-success/30 bg-success-soft/60 text-foreground"
                    : "border-border bg-card text-foreground"
              }`}
            >
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                {st.done && <Check aria-hidden="true" className="size-3.5 shrink-0 text-success" />}
                <span>{i + 1}. {st.label}</span>
              </span>
              <span className="text-xs text-muted-foreground">{st.state}</span>
            </li>
          );
        })}
      </ol>
      {/* After the intake: where the patient is now, in one line (the steps above give each state; this says what comes next). */}
      {visit.intake === "done" && <p role="status" className="m-0 text-sm text-foreground">{whereNow(visit)}</p>}
      {/* Two panes when the content column (not the viewport) leaves the intake ≥ 480 px: 480 + 20 gap + 320 = 820 px; the container
          query's em is the body's 14 px, so 59em = 826 px (H-23, NAV-7; the same rule as the examination workspace). */}
      <div className="grid min-w-0 gap-5 @min-[59em]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-5">
          <details className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-3 @min-[59em]:hidden shadow-xs">
            <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">{`Riwayat Singkat (${visitsBefore.length} kunjungan)`}</summary>
            <div className="pt-2">{history_}</div>
          </details>
          <section aria-labelledby="intake-h" className="grid min-w-0 gap-3">
            <h2 id="intake-h" className="m-0 flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">Intake
              <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground"><Info aria-hidden="true" className="size-3.5 shrink-0 text-primary" />Intake awal oleh BC — belum diverifikasi dokter. Bukan diagnosis.</span>
            </h2>
            {visit.closed && !intake && <p className={muted}>Kunjungan sudah selesai.</p>}
            {!visit.closed && !intake && <OpenIntake ctx={d.ctx} visit={visit.id} label={patient.name} />}
            {intake && intake.state === "draft" && mine && !visit.closed && (
              <IntakeForm ctx={d.ctx} visit={visit.id} intake={intake.id} history={history} cautions={d.cautions} noAllergy={NO_ALLERGY}
                draft={{ complaint: intake.complaint, facts: intake.facts, reviewedPrior: intake.reviewedPrior, chips: intake.observation?.chips ?? [], note: intake.observation?.note ?? null }} />
            )}
            {intake && intake.state === "draft" && !mine && <p className={muted}>Intake ini sedang diisi {intake.authorName}. Hanya BC pembimbingnya yang mengubah.</p>}
            {intake && intake.state === "sent" && (
              <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                <StatusBadge tone="success" className="justify-self-start">Terkirim ke dokter · terkunci</StatusBadge>
                <p className="m-0 [overflow-wrap:anywhere]"><strong>Keluhan:</strong> {intake.complaint}</p>
                {intake.facts.length > 0 && (
                  <ul className="m-0 grid list-none gap-1 p-0" aria-label="Fakta baru atau berubah">
                    {intake.facts.map((f) => <li key={f.id} className="[overflow-wrap:anywhere]"><strong>{FACT_LABEL[f.kind]}:</strong> {f.value} <span className={muted}>· belum diverifikasi</span></li>)}
                  </ul>
                )}
                {intake.reviewedPrior.length > 0 && <p className={muted}>{intake.reviewedPrior.length} riwayat dikonfirmasi sama seperti kunjungan lalu.</p>}
                {intake.observation && <p className="m-0"><strong>Observasi Kulit:</strong> {intake.observation.chips.map((c) => CHIP_LABEL[c]).join(", ")}{intake.observation.note ? ` · ${intake.observation.note}` : ""}</p>}
              </div>
            )}
          </section>
          {d.plans === null ? (
            <p className={muted}>Rencana perawatan belum dapat ditampilkan. Muat ulang halaman.</p>
          ) : d.plans.length > 0 || (!visit.closed && visit.doctor === "done" && visit.selection !== "done" && visit.selection !== "not_needed") ? (
            <section aria-labelledby="pilihan-h" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
              <h2 id="pilihan-h" className="m-0 text-base font-semibold text-foreground">Diskusi Pilihan</h2>
              {d.plans.some((p) => p.items.length > 0)
                ? <><p className={muted}>Centang yang dibeli pasien dan sesuaikan jumlahnya, lalu kirim ke Kasir.</p><SelectionForm ctx={d.ctx} visit={visit.id} plans={d.plans} /></>
                : <p className={muted}>Dokter belum menambahkan item ke rencana perawatan pasien ini.</p>}
            </section>
          ) : null}
          {d.guiding === null ? (
            <p className={muted}>BC Pendamping belum dapat ditampilkan. Muat ulang halaman.</p>
          ) : d.guiding.length > 0 && (
            <section aria-labelledby="pendamping-h" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
              <h2 id="pendamping-h" className="m-0 text-base font-semibold text-foreground">BC Pendamping</h2>
              {d.guiding.map((p) => <GuidingForm key={p.plan_id} ctx={d.ctx} visit={visit.id} plan={p} />)}
            </section>
          )}
          <section aria-labelledby="foto-h" className="grid min-w-0 gap-2">
            <h2 id="foto-h" className="m-0 text-base font-semibold text-foreground">Foto</h2>
            <Suspense fallback={<LoadingList rows={2} label="Memuat foto" />}>
              <MediaPanel patientId={patient.id} visit={{ id: visit.id, branchId: visit.branchId, open: !visit.closed }} path={`/pendampingan/${visit.id}`} compare={false} />
            </Suspense>
          </section>
          <Link href="/pendampingan" className="inline-flex min-h-[44px] items-center text-[var(--tint)]">Kembali ke daftar pasien</Link>
        </div>
        <aside aria-labelledby="riwayat-h" className="hidden min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 @min-[59em]:grid shadow-xs">
          <h2 id="riwayat-h" className="m-0 text-base font-semibold text-foreground">{`Riwayat (${visitsBefore.length} kunjungan)`}</h2>
          {history_}
        </aside>
      </div>
    </>
  );
}

export default function PendampinganVisitPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="@container mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {/* H-23 / NAV-7: the sidebar starts as the 48 px rail below 1440 px on the accompaniment workspace. */}
      <FocusMode />
      <Suspense fallback={<><PageTitle title="Pendampingan" /><LoadingList rows={4} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
