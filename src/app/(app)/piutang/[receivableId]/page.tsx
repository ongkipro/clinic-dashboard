// Piutang detail (UX-14), beside the list from t4 (../layout.tsx is its <main>): the patient with the amounts, the tagihan it came from (Asal utang) beside Terima Pembayaran, the visit's other tagihan, collection history, the reminder
// schedule (PR-96), a ready reminder text for roles that collect (copy/WhatsApp only; nothing sent or recorded), then Ajukan Hapus Buku (FO/finance) or Hapus Buku (owner).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { PageTitle } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { ReadyText } from "../../../../components/ui/ready-text";
import { LoadingList } from "../../../../components/ui/states";
import { mayOpen } from "../../../../lib/may-open";
import { ScheduleBlock } from "../../kasir/paket-saldo/forms";
import { Split } from "../../kasir/split";
import { nameParts } from "../../kasir/tutup/labels";
import { loadReceivable } from "../data";
import { CollectForm, WriteOffForm } from "../forms";
import { date, link, METHOD, muted, NotOkState, pair, Pane, RECEIVABLE_STATE, rp, when } from "../frame";

export const metadata: Metadata = { title: "Piutang" };

function Bills({ bills, tz }: { bills: { id: string; number: string | null; issued_at: string | null }[]; tz: string }) {
  return bills.map((i) => (
    <div key={i.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <ItemCell name={i.number ?? "Tagihan"} code={i.issued_at ? when(i.issued_at, tz) : undefined} href={`/kasir/${i.id}`} />
      <Link href={`/kasir/${i.id}`} aria-label={`Lihat tagihan ${i.number ?? ""}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Lihat Tagihan</Link>
    </div>
  ));
}

const rows = "m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm";

async function Body({ params }: { params: Promise<{ receivableId: string }> }) {
  const { receivableId } = await params;
  const d = await loadReceivable(receivableId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Piutang" />;
  const { r, tz } = d;
  const writer = d.role !== "auditor";
  const name = r.patient.name ?? "Pasien";
  const collects = writer && r.state === "open";
  return (
    <>
      <PageTitle
        title={`Piutang ${name}`}
        avatar={name}
        back={{ label: "Piutang & Refund", href: "/piutang" }}
        status={{ tone: RECEIVABLE_STATE[r.state][1], label: RECEIVABLE_STATE[r.state][0] }}
        subtitle={`${r.patient.mrn} · ${r.billed_on && r.age_days > 0 ? `Ditagih ${date(`${r.billed_on}T12:00:00+07:00`)} · ` : ""}Jadi piutang ${date(r.created_at, tz)}`}
        facts={[
          ["Sisa", rp(r.open)], ["Total", rp(r.amount)], ["Terbayar", rp(r.collected)],
          ...(r.written_off > 0 ? [["Dihapus buku", rp(r.written_off)] as [string, string]] : []),
          ...(r.state === "open" ? [["Umur", `${r.age_days} hari`] as [string, string]] : []),
          ...(r.collector ? [["Yang menagih", nameParts(r.collector)[0]] as [string, string]] : []),
        ]}
      />
      <Split
        side={collects ? <FormSection title="Terima Pembayaran" stacked><CollectForm ctx={d.ctx} receivable={r.id} open={r.open} balance={d.balance} office={d.role === "finance"} paylater={d.paylater} helping={d.helping} /></FormSection> : undefined}
        rest={(
          <>
            {(r.state === "open" || d.schedule.schedules.length > 0) && (
              <FormSection title="Jadwal pengingat" stacked>
                <ScheduleBlock ctx={d.ctx} target={{ receivableId: r.id }} data={writer ? d.schedule : { ...d.schedule, can_set: false }} prominent={false} />
              </FormSection>
            )}
            {d.reminder && (
              <FormSection title="Teks pengingat" stacked>
                <ReadyText bare name="Teks pengingat" text={d.reminder.text} phone={d.reminder.phone}
                  note={d.reminder.phone ? "Teks ini tidak terkirim sendiri." : "Nomor HP pasien belum dicatat. Teks ini tidak terkirim sendiri."} />
              </FormSection>
            )}
            {collects && (d.role === "owner" || d.role === "fo_cashier" || d.role === "finance") && (
              <FormSection title="Hapus Buku" description={r.write_off_pending ? undefined : `Untuk piutang yang tidak mungkin tertagih lagi.${d.role === "owner" ? "" : " Owner yang memutuskan."}`} stacked>
                {r.write_off_pending ? <p className={muted}>Hapus buku sudah diajukan. Owner memutuskannya di {mayOpen(d.role, "/persetujuan") ? <Link href="/persetujuan" className={link}>Persetujuan</Link> : "Persetujuan"}. Bila pasien melunasi lebih dulu, pengajuan ini batal sendiri.</p>
                  : <WriteOffForm ctx={d.ctx} receivable={r.id} open={r.open} owner={d.role === "owner"} />}
              </FormSection>
            )}
          </>
        )}>
        <FormSection title="Asal utang" stacked>
          <Bills bills={d.source.bills} tz={tz} />
          {!d.source.known && (r.visit_id === null ? <p className={muted}>Piutang ini berasal dari data awal klinik, jadi tidak ada tagihannya di sini.</p>
            : <p className={muted}>Tagihan asalnya tidak tercatat. Cari di <Link href="/kasir#cari-tagihan" prefetch={false} className={link}>Tagihan selesai</Link>.</p>)}
          {d.lines.length > 0 && (
            <ul className={`${rows} border-t border-border pt-3`}>{d.lines.map((l, i) => <li key={i} className={`${pair} py-2.5 tabular-nums`}><span className="min-w-0 [overflow-wrap:anywhere]">{l.name}</span><span className="font-medium">{rp(l.amount)}</span></li>)}</ul>
          )}
        </FormSection>
        {d.invoices.length > 0 && (
          <FormSection title={d.source.known ? "Tagihan lain di kunjungan ini" : "Tagihan kunjungan"} stacked><Bills bills={d.invoices} tz={tz} /></FormSection>
        )}
        {d.collections.length > 0 && (
          <FormSection title="Riwayat pembayaran" stacked>
            <ul className={rows}>
              {d.collections.map((c) => (
                <li key={c.number} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0">
                  <ItemCell name={`${c.number} · ${METHOD[c.method]}`} code={date(c.at, tz)} href={`/kasir/struk/${c.receiptId}?dari=${r.id}`} />
                  <span className="ml-auto font-medium tabular-nums">{rp(c.amount)}</span>
                </li>
              ))}
            </ul>
          </FormSection>
        )}
      </Split>
    </>
  );
}

export default function ReceivablePage({ params }: { params: Promise<{ receivableId: string }> }) {
  return <Pane><Suspense fallback={<LoadingList rows={4} record />}><Body params={params} /></Suspense></Pane>;
}
