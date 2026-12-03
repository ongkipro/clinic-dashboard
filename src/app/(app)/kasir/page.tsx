// Kasir ▸ Siap Ditagih (UX-12, 19:111): open visits with a confirmed selection and no issued tagihan, then the
// tagihan paid in the last two days. Row → Buat Tagihan (visit) or the tagihan. Also (HYG-AUDIT-2 R3): visits with an approved
// Tindakan Tambahan not yet billed (E1-05) and consultation visits owing the SET-6 fee (E1-08).
import type { Metadata } from "next";
import { Suspense } from "react";
import { ListPage, Row, RowList } from "../../../components/templates/templates";
import { LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { loadQueue } from "./data";
import { ConsultationForms } from "./forms";
import { BranchChips, Main, NotOkState, wide } from "./frame";
import { PAYERS, patientLabel, payState, rp, SEGMENTS, time, when } from "./labels";

export const metadata: Metadata = { title: "Kasir — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadQueue(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kasir" />;
  const q = d.q;
  const keep = wide(d.role) ? `?cabang=${q.branch.id}` : "";
  return (
    <ListPage as="section" title={`Kasir · ${q.branch.name}`} filters={SEGMENTS("kasir", d.role, keep)} state={{ kind: "rows" }}>
      {wide(d.role) && <BranchChips path="/kasir" branches={d.branches} active={q.branch.id} />}
      <div className="grid min-w-0 gap-6">
        {/* The tab's own list always renders, so "nothing waiting" is said, never inferred from an absent section. */}
        <section aria-label="Siap ditagih" className="grid min-w-0 gap-2">
          <h2 className="m-0 text-base font-semibold text-foreground">{`Siap ditagih (${q.ready.length})`}</h2>
          {q.ready.length === 0 ? (
            <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
              Tidak ada kunjungan yang menunggu tagihan.
            </p>
          ) : (
            <RowList label="Siap ditagih">
              {q.ready.map((r) => (
                <Row key={r.visit_id} href={r.draft_id ? `/kasir/${r.draft_id}` : `/kasir/kunjungan/${r.visit_id}`} title={patientLabel(r.patient)}
                  subtitle={`Datang ${time(r.checked_in_at)}`} />
              ))}
            </RowList>
          )}
        </section>
        {d.additions.length > 0 && (
          <section aria-label="Tindakan tambahan" className="grid min-w-0 gap-2">
            <h2 className="m-0 text-base font-semibold text-foreground">{`Tindakan tambahan (${d.additions.length})`}</h2>
            <RowList label="Tindakan tambahan">
              {d.additions.map((r) => (
                <Row key={r.visit_id} href={`/kasir/kunjungan/${r.visit_id}`} title={patientLabel(r.patient)}
                  subtitle={`${r.unbilled} belum ditagih${r.unreleased ? ` · ${r.unreleased} belum diizinkan mulai` : ""} · datang ${time(r.checked_in_at)}`}
                  trailing={r.counted ? <StatusBadge tone="warning">Tambahan belum ditagih</StatusBadge> : undefined} />
              ))}
            </RowList>
          </section>
        )}
        {q.consultation_due.length > 0 && (
          <section aria-label="Biaya konsultasi" className="grid min-w-0 gap-2">
            <h2 className="m-0 text-base font-semibold text-foreground">{`Biaya konsultasi (${q.consultation_due.length})`}</h2>
            <p className="m-0 text-xs text-muted-foreground">Kunjungan konsultasi tanpa pembelian. Tagih biaya konsultasi atau bebaskan dengan kontrol gratis atau keluhan kontrol gratis sebelum kunjungan ditutup.</p>
            <ul aria-label="Biaya konsultasi" className="m-0 grid min-w-0 list-none gap-2 p-0">
              {q.consultation_due.map((r) => (
                <li key={r.visit_id} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
                  <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold [overflow-wrap:anywhere]">{patientLabel(r.patient)}</span>
                    <span className="text-sm tabular-nums">{`${rp(r.amount)} · datang ${time(r.checked_in_at)}`}</span>
                  </div>
                  {PAYERS.has(d.role) && <ConsultationForms ctx={d.ctx} visit={r.visit_id} controls={d.controls[r.visit_id] ?? []} complaints={d.complaints[r.visit_id] ?? []} />}
                </li>
              ))}
            </ul>
          </section>
        )}
        {/* kasir_queue 'recent': issued in the last two days and nothing left to pay (paid, or voided). */}
        {q.recent.length > 0 && (
          <section aria-label="Lunas atau dibatalkan, 2 hari terakhir" className="grid min-w-0 gap-2">
            <h2 className="m-0 text-base font-semibold text-foreground">Lunas atau dibatalkan · 2 hari terakhir</h2>
            <RowList label="Lunas atau dibatalkan, 2 hari terakhir">
              {q.recent.map((r) => {
                const st = payState(r.total, r.outstanding, r.state);
                return (
                  <Row key={r.id} href={`/kasir/${r.id}`} title={patientLabel(r.patient)}
                    subtitle={`${r.number ?? "Draf"}${r.issued_at ? ` · terbit ${when(r.issued_at)}` : ""}`}
                    trailing={
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="text-sm font-semibold tabular-nums">{rp(r.total)}</span>
                        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                      </span>
                    } />
                );
              })}
            </RowList>
          </section>
        )}
      </div>
    </ListPage>
  );
}

export default function KasirPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
