// Piutang detail (UX-14): amounts, source visit, collector, lines, collection history, the reminder schedule (PR-96); Terima
// Pembayaran, Ajukan Hapus Buku (FO/finance) or Hapus Buku (owner). Kirim Tagihan for a receivable is not built (wave 2).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { KpiRow } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ScheduleBlock } from "../../kasir/paket-saldo/forms";
import { loadReceivable } from "../data";
import { CollectForm, WriteOffForm } from "../forms";
import { Back, card, date, Main, METHOD, muted, NotOkState, RECEIVABLE_STATE, rp, when } from "../frame";

export const metadata: Metadata = { title: "Piutang — Clinic Dashboard" };

async function Body({ params }: { params: Promise<{ receivableId: string }> }) {
  const { receivableId } = await params;
  const d = await loadReceivable(receivableId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Piutang" />;
  const { r } = d;
  const writer = d.role !== "auditor";
  return (
    <>
      <Back href="/piutang" label="Piutang & Refund" />
      <header className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">{`Piutang ${r.patient.name ?? "Pasien"}`}</h1>
          <StatusBadge tone={RECEIVABLE_STATE[r.state][1]}>{RECEIVABLE_STATE[r.state][0]}</StatusBadge>
        </div>
        <p className={muted}>
          <span className="whitespace-nowrap">{r.patient.mrn}</span>
          {` · Dibuat ${date(r.created_at)}`}
          {r.state === "open" && ` · Umur ${r.age_days} hari (${r.bucket} hari)`}
          {r.collector && ` · Penanggung tagih: ${r.collector}`}
        </p>
      </header>
      <section aria-label="Ringkasan" className="grid min-w-0 gap-2">
        <KpiRow items={[
          { label: "Sisa", value: rp(r.open), basis: `dari total ${rp(r.amount)}` },
          { label: "Terbayar", value: rp(r.collected), basis: "Pembayaran piutang" },
          ...(r.written_off > 0 ? [{ label: "Dihapus buku", value: rp(r.written_off), basis: "Disetujui Owner" }] : []),
        ]} />
      </section>
      <section className={`${card} max-w-3xl`} aria-label="Asal tagihan">
        <h2 className="m-0 text-base font-semibold text-foreground">Asal tagihan</h2>
        {d.invoices.length > 0 && (
          <p className="m-0 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-sm">
            <span className="text-muted-foreground">Kunjungan asal:</span>
            {d.invoices.map((i) => (
              <Link key={i.id} href={`/kasir/${i.id}`} className="font-semibold text-[var(--tint)]">{`${i.number ?? "Tagihan"}${i.issued_at ? ` · ${when(i.issued_at)}` : ""}`}</Link>
            ))}
          </p>
        )}
        {d.lines.length > 0 && (
          <ul className="m-0 grid gap-1 p-0 [list-style:none]">{d.lines.map((l, i) => <li key={i} className="flex justify-between gap-3 tabular-nums"><span className="[overflow-wrap:anywhere]">{l.name}</span><span>{rp(l.amount)}</span></li>)}</ul>
        )}
      </section>
      {d.collections.length > 0 && (
        <section className={`${card} max-w-3xl`} aria-label="Riwayat pembayaran">
          <h2 className="m-0 text-base font-semibold text-foreground">Riwayat pembayaran</h2>
          <ul className="m-0 grid gap-1 p-0 [list-style:none]">{d.collections.map((c) => <li key={c.number} className="flex justify-between gap-3 tabular-nums"><span>{`${c.number} · ${METHOD[c.method]} · ${date(c.at)}`}</span><span>{rp(c.amount)}</span></li>)}</ul>
        </section>
      )}
      {(r.state === "open" || d.schedule.schedules.length > 0) && (
        <section className={`${card} max-w-3xl`} aria-label="Jadwal pengingat">
          <h2 className="m-0 text-base font-semibold text-foreground">Jadwal pengingat</h2>
          <ScheduleBlock ctx={d.ctx} target={{ receivableId: r.id }} data={writer ? d.schedule : { ...d.schedule, can_set: false }} />
        </section>
      )}
      {writer && r.state === "open" && (
        <>
          <section className={`${card} max-w-3xl`} aria-label="Terima pembayaran"><h2 className="m-0 text-base font-semibold text-foreground">Terima Pembayaran</h2><CollectForm ctx={d.ctx} receivable={r.id} open={r.open} /></section>
          <p className={muted}>Kirim tagihan piutang lewat WhatsApp belum tersedia.</p>
          {(d.role === "owner" || d.role === "fo_cashier" || d.role === "finance") && (
            <section className={`${card} max-w-3xl`} aria-label="Hapus buku">
              <h2 className="m-0 text-base font-semibold text-foreground">{d.role === "owner" ? "Hapus Buku" : "Ajukan Hapus Buku"}</h2>
              {r.write_off_pending ? <p className={muted}>Hapus buku sudah diajukan. Owner memutuskannya di <Link href="/persetujuan" className="font-semibold text-[var(--tint)]">Persetujuan</Link>.</p>
                : <WriteOffForm ctx={d.ctx} receivable={r.id} open={r.open} owner={d.role === "owner"} />}
            </section>
          )}
        </>
      )}
    </>
  );
}

export default function ReceivablePage({ params }: { params: Promise<{ receivableId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
