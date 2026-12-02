// Kasir ▸ Buat Tagihan for a visit (UX-12): the confirmed selection as lines (editable quantities, removable), the
// branch prices now, then Terbitkan Tagihan (prices locked at issue). A visit that already has its tagihan shows it instead.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { PROFILE_READERS } from "../../../../../modules/patients/profile";
import { loadVisit } from "../../data";
import { IssueForm } from "../../forms";
import { card, Main, muted, NotOkState, wide } from "../../frame";
import { PAYERS, payState, rp, when } from "../../labels";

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
              ? <Link href={`/pasien/${v.patient.id}`} className="font-semibold text-[var(--tint)]">{name}</Link>
              : <span>{name}</span>}
            <span className="whitespace-nowrap">{v.patient.mrn}</span>
          </>
        ) : <span>Pasien</span>}
        {d.arrived && <span className="whitespace-nowrap">{`Kunjungan ${when(d.arrived)}`}</span>}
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
    </>
  );
}

export default function BuatTagihanPage({ params }: { params: Promise<{ visitId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body params={params} /></Suspense></Main>;
}
