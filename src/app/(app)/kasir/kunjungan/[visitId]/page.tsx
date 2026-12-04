// Kasir ▸ Buat Tagihan for a visit (UX-12): the confirmed selection as lines (editable quantities, removable), the
// branch prices now, then Terbitkan Tagihan (prices locked at issue). A visit that already has its tagihan shows it instead.
// Tindakan Tambahan (E1-05, PR-15, BILL-22): each approved addition not yet billed — Izinkan Mulai Sebelum Bayar (FO/cashier, manager:
// a collector named) and Buat Tagihan Tambahan (its own all-addition tagihan at the approved quantities).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { PROFILE_READERS } from "../../../../../modules/patients/profile";
import { loadVisit } from "../../data";
import { IssueForm, ReleaseAdditionForm } from "../../forms";
import { card, Main, muted, NotOkState, wide } from "../../frame";
import { PAYERS, payState, RELEASERS, rp, when } from "../../labels";

export const metadata: Metadata = { title: "Buat Tagihan — Kasir — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ visitId: string }> }) {
  const { visitId } = await params;
  const d = await loadVisit(visitId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Buat Tagihan" />;
  const v = d.v;
  const name = v.patient ? v.patient.name ?? "Pasien" : null;
  const st = d.issued ? payState(d.issued.total, d.issued.outstanding, d.issued.state) : null;
  return (
    <>
      <PageTitle title="Buat Tagihan" />
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {v.patient && name ? (
          <>
            {(PROFILE_READERS as readonly string[]).includes(d.role)
              ? <Link href={`/pasien/${v.patient.id}`} className="inline-flex min-h-[32px] max-md:min-h-[44px] items-center font-semibold text-[var(--tint)]">{name}</Link>
              : <span>{name}</span>}
            <span className="whitespace-nowrap">{v.patient.mrn}</span>
          </>
        ) : <span>Pasien</span>}
        {/* Wraps between words: kept on one line it overflowed 390 px at 200 % text by 6 px (HYG-AUDIT-42). */}
        {d.arrived && <span className="min-w-0 [overflow-wrap:anywhere]">{`Kunjungan ${when(d.arrived)}`}</span>}
      </p>
      {v.closed ? <BlockedState reason="Kunjungan sudah ditutup" unblock="Buka kunjungan baru dari Hari Ini" />
        : d.issued && st ? (
          <section aria-label="Tagihan kunjungan" className={`${card} max-w-3xl`}>
            <p className="m-0 text-sm font-semibold">Kunjungan ini sudah ditagih.</p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Link href={`/kasir/${d.issued.id}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">{`${d.issued.number ?? "Tagihan"} ›`}</Link>
              <span className="text-sm tabular-nums">{rp(d.issued.total)}</span>
              <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            </div>
          </section>
        )
        : !PAYERS.has(d.role) ? <BlockedState reason="Peran ini hanya dapat melihat" unblock="Kasir, manajer, finance, atau owner dapat menerbitkan tagihan" />
        : (
          <IssueForm ctx={d.ctx} branch={wide(d.role) ? v.branch_id : null} visit={v.visit_id} patient={v.patient?.id ?? null} label="Buat tagihan kunjungan"
            initial={v.lines.filter((l) => !l.billed).map((l) => ({ item_id: l.item_id, name: l.name, price: l.price, quantity: Math.max(1, l.quantity), selection_item_id: l.selection_item_id }))} />
        )}
      {!v.closed && !d.issued && <p className={muted}>Tagihan berisi pilihan pasien di kunjungan ini. Produk lain dijual di Jual Cepat.</p>}
      {d.additions.length > 0 && (
        <section aria-label="Tindakan tambahan" className={`${card} max-w-3xl`}>
          <h2 className="m-0 text-base font-semibold text-foreground">Tindakan Tambahan</h2>
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
            {d.additions.map((a) => {
              const st = a.invoice_line_id ? (a.paid ? { label: "Lunas", tone: "success" as const } : { label: "Sudah ditagih", tone: "warning" as const })
                : a.counted ? { label: "Selesai, belum ditagih", tone: "warning" as const } : a.release ? { label: "Boleh mulai sebelum bayar", tone: "neutral" as const }
                : { label: "Menunggu bayar", tone: "warning" as const };
              return (
                <li key={a.plan_item_id} className="grid min-w-0 gap-1.5 border-b border-[var(--separator)] pb-2 last:border-b-0">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold [overflow-wrap:anywhere]">{`${a.name} × ${a.quantity}`}</span>
                    <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                  </div>
                  <span className={`${muted} tabular-nums`}>
                    {[a.price == null ? "Harga belum ada" : rp(a.price * a.quantity), a.authorized_by && `disetujui ${a.authorized_by}`,
                      a.release && `diizinkan ${a.release.released_by ?? "staf"}, penagih ${a.release.collector ?? "—"}`, !a.consent_active && "persetujuan pasien belum aktif"]
                      .filter(Boolean).join(" · ")}
                  </span>
                  {a.invoice_id && <Link href={`/kasir/${a.invoice_id}`} className="font-semibold text-[var(--tint)]">Lihat tagihannya ›</Link>}
                  {!v.closed && !a.invoice_line_id && !a.release && RELEASERS.has(d.role) && (
                    <ReleaseAdditionForm ctx={d.ctx} plan={a.plan_item_id} name={a.name} collectors={d.collectors} />
                  )}
                </li>
              );
            })}
          </ul>
          {!v.closed && PAYERS.has(d.role) && d.additions.some((a) => !a.invoice_line_id) && (
            <IssueForm ctx={d.ctx} branch={wide(d.role) ? v.branch_id : null} visit={v.visit_id} patient={v.patient?.id ?? null} label="Buat tagihan tindakan tambahan"
              initial={d.additions.filter((a) => !a.invoice_line_id).map((a) => ({ item_id: a.item_id, name: a.name, price: a.price, quantity: a.quantity, plan_item_id: a.plan_item_id }))} />
          )}
        </section>
      )}
    </>
  );
}

export default function BuatTagihanPage({ params }: { params: Promise<{ visitId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} /></Suspense></Main>;
}
