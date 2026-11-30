// Pendampingan flow (UX-7, 17:115, PR-9, CLIN-001; T-051): one visit. Step header Intake & Foto → Dokter →
// Diskusi Pilihan → Konfirmasi from the visit's own step columns (steps 2–4 show their state; they are built by
// later tasks). Step 1: the intake form (draft, BC Pembimbing only) or the locked view once sent; the Foto
// panel is blocked until private clinical media (T-055). History: a column at ≥ 1180 px, "Riwayat Singkat"
// disclosure below that (the form stays mounted, so edits are kept).
import type { Metadata } from "next";
import { Check, Info } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Fact } from "../../../../modules/clinical/intake/intake";
import { loadVisit } from "../data";
import { IntakeForm, OpenIntake } from "../forms";
import { CHIP_LABEL, FACT_LABEL, FACT_ORDER, STEP_STATE } from "../labels";

export const metadata: Metadata = { title: "Pendampingan — Clinic Dashboard" };

const date = (d: Date) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(d);
const muted = "m-0 text-sm text-muted-foreground";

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
  if (d.kind === "forbidden") return <PermissionState object="pendampingan" />;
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
      <PageTitle title={patient.name} subtitle={`${patient.mrn}${intake ? ` · BC Pembimbing: ${intake.authorName}` : ""}`} />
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
      <p role="note" className="m-0 flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
        <span>Intake awal oleh BC — belum diverifikasi dokter. Bukan diagnosis.</span>
      </p>
      <div className="grid min-w-0 gap-5 min-[1180px]:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-5">
          <details className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card p-3 min-[1180px]:hidden shadow-xs">
            <summary className="flex min-h-[44px] cursor-pointer items-center font-semibold">Riwayat Singkat</summary>
            <div className="pt-2">{history_}</div>
          </details>
          <section aria-labelledby="foto-h" className="grid min-w-0 gap-2">
            <h2 id="foto-h" className="m-0 text-base font-semibold text-foreground">Foto</h2>
            <BlockedState reason="Foto klinis belum tersedia" unblock="Pengambilan dan perbandingan foto aktif bersama penyimpanan foto klinis yang aman" />
          </section>
          <section aria-labelledby="intake-h" className="grid min-w-0 gap-3">
            <h2 id="intake-h" className="m-0 text-base font-semibold text-foreground">Intake</h2>
            {visit.closed && !intake && <p className={muted}>Kunjungan sudah selesai.</p>}
            {!visit.closed && !intake && <OpenIntake ctx={d.ctx} visit={visit.id} label={patient.name} />}
            {intake && intake.state === "draft" && mine && !visit.closed && (
              <IntakeForm ctx={d.ctx} visit={visit.id} intake={intake.id} history={history}
                draft={{ complaint: intake.complaint, facts: intake.facts, reviewedPrior: intake.reviewedPrior, chips: intake.observation?.chips ?? [], note: intake.observation?.note ?? null }} />
            )}
            {intake && intake.state === "draft" && !mine && <p className={muted}>Intake ini sedang diisi {intake.authorName}. Hanya BC pembimbingnya yang mengubah.</p>}
            {intake && intake.state === "sent" && (
              <div className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                <StatusBadge tone="locked">Terkirim ke dokter · terkunci</StatusBadge>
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
          <Link href="/pendampingan" className="inline-flex min-h-[44px] items-center text-[var(--tint)]">Kembali ke daftar pasien</Link>
        </div>
        <aside aria-labelledby="riwayat-h" className="hidden min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 min-[1180px]:grid shadow-xs">
          <h2 id="riwayat-h" className="m-0 text-base font-semibold text-foreground">Riwayat</h2>
          {history_}
        </aside>
      </div>
    </>
  );
}

export default function PendampinganVisitPage({ params }: { params: Promise<{ visitId: string }> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
