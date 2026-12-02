// Pemasok detail: contact, terms, the receipts (unit cost for cost readers) and returns at the branches the reader sees.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadSupplier } from "../../data";
import { SupplierForm } from "../../forms";
import { card, Main, muted, NotOkState } from "../../frame";
import { canSee, date, qty, RETURN_REASON, rp } from "../../labels";

export const metadata: Metadata = { title: "Pemasok — Pembelian — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadSupplier(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemasok" />;
  if (!canSee(d.p.role, "pemasok")) return <NotOkState d={{ kind: "forbidden" }} title="Pemasok" />;
  const s = d.supplier;
  return (
    <>
      <PageTitle title={s.name} />
      {/* Audit V3 P2: labelled supplier facts; phone and email tappable. */}
      <dl className={`${card} m-0 grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-4`}>
        {([
          ["Syarat bayar", `${s.payment_terms_days} hari`],
          ["Kontak", s.contact_name],
          ["Telepon", s.phone && <a href={`tel:${s.phone}`} className="font-semibold text-[var(--tint)]">{s.phone}</a>],
          ["Email", s.email && <a href={`mailto:${s.email}`} className="font-semibold text-[var(--tint)]">{s.email}</a>],
          ["Alamat", s.address],
          ["NPWP", s.npwp],
          ["Status", s.active ? null : "Nonaktif"],
        ] as [string, React.ReactNode][]).filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents"><dt className="text-[var(--label-2)]">{k}</dt><dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{v}</dd></div>
        ))}
      </dl>
      {d.p.can_supplier && <SupplierForm ctx={d.ctx} s0={s} />}
      <section aria-label="Penerimaan" className={card}>
        <h2 className="m-0 text-base font-semibold text-foreground">Penerimaan</h2>
        {s.receipts.length === 0 ? <p className={muted}>Belum ada penerimaan.</p> : (
          <ul className="m-0 grid list-none gap-1 p-0">
            {s.receipts.slice(0, 30).map((r) => <li key={r.id} className="[overflow-wrap:anywhere]">{`${date(r.received_at)} · ${r.item} · batch ${r.batch_no} · ${qty(r.quantity)} ${r.unit}${r.unit_cost != null ? ` · ${rp(r.unit_cost)}/${r.unit}` : ""}`}</li>)}
          </ul>
        )}
      </section>
      <section aria-label="Retur" className={card}>
        <h2 className="m-0 text-base font-semibold text-foreground">Retur</h2>
        {s.returns.length === 0 ? <p className={muted}>Belum ada retur.</p> : (
          <ul className="m-0 grid list-none gap-1 p-0">
            {s.returns.slice(0, 30).map((r) => <li key={r.id} className="[overflow-wrap:anywhere]">{`${date(r.returned_at)} · ${r.item} · batch ${r.batch_no} · ${qty(r.quantity)} ${r.unit} · ${RETURN_REASON[r.reason]}`}</li>)}
          </ul>
        )}
      </section>
      <Link href="/pembelian/pemasok" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Kembali ke Pemasok</Link>
    </>
  );
}

export default function PemasokDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
