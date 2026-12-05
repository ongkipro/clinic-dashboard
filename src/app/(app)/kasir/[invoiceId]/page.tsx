// Kasir ▸ Tagihan (UX-12): lines with the frozen price and tax badge, totals, the remaining amount, the tender sheet
// (Terima Rp…), receipts, and the void request (secondary; unpaid tagihan only). HYG-AUDIT-2 R3: a discount waiting for approval
// per line (E1-02), Kirim Tagihan WhatsApp on an unpaid visit tagihan (E1-04), and the Atribusi BC card (E1-17).
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { loadInvoice } from "../data";
import { AttributionForm, BillForm, PortPanel, TenderSheet, VoidForm } from "../forms";
import { card, Main, muted, NotOkState } from "../frame";
import { BILL_SENDERS, FLAG, PAYERS, payState, rp, TAX_BADGE, TENDER, VOIDERS, when } from "../labels";

export const metadata: Metadata = { title: "Tagihan — Kasir — Clinic Dashboard" };
const link = "inline-flex min-h-[32px] max-md:min-h-[44px] items-center font-semibold text-[var(--tint)]";

async function Body({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const d = await loadInvoice(invoiceId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan" />;
  const i = d.inv;
  const st = payState(i.total, i.outstanding, i.state);
  const paid = i.total - i.outstanding;
  const vat = i.lines.reduce((t, l) => t + Number(l.vat_amount), 0);
  const owed = i.state === "issued" && i.outstanding > 0;
  const methods = [...new Set(i.receipts.flatMap((r) => r.payments.map((p) => TENDER[p.method])))].join(" + ");
  // The patient links to the profile for the roles that may open it (the auditor reads the tagihan masked).
  const patient = i.patient
    ? (PROFILE_READERS as readonly string[]).includes(d.role)
      ? <Link href={`/pasien/${i.patient.id}`} className={link}>{i.patient.name ?? "Pasien"}</Link>
      : <span>{i.patient.name ?? "Pasien"}</span>
    : null;
  return (
    <>
      <PageTitle title={i.number ?? "Tagihan draf"} subtitle="Tagihan" />
      <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
        {patient ? <>{patient}<span className="whitespace-nowrap">{i.patient!.mrn}</span></> : <span>Penjualan langsung</span>}
        <span>{i.branch.name}</span>
        {i.issued_at && <span className="whitespace-nowrap">{when(i.issued_at)}</span>}
      </p>
      {/* The invoice reads like a receipt: one narrow column, so labels and amounts stay close at 1440 px. */}
      <section aria-label="Item" className={`${card} max-w-3xl`}>
        <h2 className="m-0 text-base font-semibold text-foreground">Item</h2>
        <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
          {i.lines.map((l) => (
            <li key={l.id} className="grid min-w-0 border-b border-[var(--separator)] pb-2 last:border-b-0">
              {/* Two wrapping rows (HYG-AUDIT-70): at 390 px with 200 % text the amount drops under the name instead of
                  squeezing it to one syllable per line. */}
              <span className="flex min-w-0 flex-wrap justify-between gap-x-3">
                <span className="min-w-0 flex-[1_1_9rem] font-semibold [overflow-wrap:anywhere]">{l.name}</span>
                <span className="ml-auto text-right font-semibold tabular-nums">{rp(l.line_total)}</span>
              </span>
              <span className="flex min-w-0 flex-wrap justify-between gap-x-3">
                <span className={`${muted} min-w-0 flex-[1_1_9rem] tabular-nums`}>{`${rp(l.unit_price)} × ${l.quantity}${Number(l.discount) ? ` − diskon ${rp(l.discount)}` : ""}`}</span>
                <span className="ml-auto"><StatusBadge tone="neutral">{TAX_BADGE[l.tax_category]}</StatusBadge></span>
              </span>
              {l.discount_requested != null && Number(l.discount_requested) > 0 && (
                <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-2">
                  <StatusBadge tone="warning">Diskon menunggu persetujuan</StatusBadge>
                  <span className={`${muted} tabular-nums`}>{`Diminta ${rp(l.discount_requested)}; baris ini belum bisa dibayar.`}</span>
                </span>
              )}
              {l.promo_code && <span className={`${muted} col-span-2`}>{`Kode promo ${l.promo_code}`}</span>}
              {l.dispensing && <span className={`${muted} col-span-2`}>{l.dispensing.state === "handed" ? "Sudah diserahkan apoteker" : l.dispensing.state === "cancelled" ? "Penyerahan dibatalkan" : "Menunggu penyerahan apoteker"}</span>}
            </li>
          ))}
        </ul>
        <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 tabular-nums">
          <dt>Total</dt><dd className={`m-0 text-right font-semibold ${owed ? "" : "text-2xl font-bold leading-8"}`}>{rp(i.total)}</dd>
          {vat > 0 && <><dt className={muted}>Termasuk PPN</dt><dd className={`${muted} text-right`}>{rp(vat)}</dd></>}
          <dt>{methods ? `Dibayar · ${methods}` : "Dibayar"}</dt><dd className="m-0 text-right">{rp(paid)}</dd>
        </dl>
        {/* The hero figure is what is still owed; once paid, the total above carries the weight. */}
        {owed && <p className="m-0 text-2xl font-bold leading-8 tabular-nums">{`Sisa ${rp(i.outstanding)}`}</p>}
        {i.patient_balance !== null && i.state === "issued" && <p className={`${muted} tabular-nums`}>{`Saldo pasien ${rp(i.patient_balance)}`}</p>}
      </section>
      {i.state === "void" ? <BlockedState reason="Tagihan dibatalkan" unblock="Buat tagihan baru bila perlu" />
        : i.void?.state === "pending" ? <BlockedState reason="Void sedang diajukan" unblock={d.voidOwnerOnly ? "Owner memutuskan di Persetujuan" : "Manajer (hari yang sama) atau owner memutuskan di Persetujuan"} />
        // A pending port charge first (one prominent action): pay another way only after Batalkan (no double payment).
        : i.state === "issued" && i.can_pay && PAYERS.has(d.role) && !i.charges.some((c) => c.state === "pending")
          ? <TenderSheet ctx={d.ctx} invoice={i.id} outstanding={i.outstanding} tenders={i.tenders} patient={i.patient && !i.counter ? i.patient.id : null} />
        : null}
      {i.state === "issued" && i.can_pay && PAYERS.has(d.role) && !i.void_pending && i.port && (i.outstanding > 0 || i.charges.some((c) => c.state === "pending")) && (
        <PortPanel ctx={d.ctx} invoice={i.id} outstanding={i.outstanding} simulated={i.port.simulated}
          channels={i.tenders.filter((t) => ["qris", "va", "payment_link"].includes(t.method) && t.available).map((t) => t.method as "qris" | "va" | "payment_link")}
          pending={i.charges.find((c) => c.state === "pending") ?? null} />
      )}
      {i.charges.filter((c) => c.review_flag).map((c) => (
        <p key={c.id} className={`${muted} tabular-nums`}>{`${c.channel.toUpperCase()} ${rp(c.amount)}: perlu ditinjau (${FLAG[c.review_flag!] ?? c.review_flag})${c.balance_pending ? ` · ${rp(c.balance_pending)} menunggu saldo pasien` : ""}.`}</p>
      ))}
      {i.receipts.length > 0 && (
        <section aria-label="Struk" className={`${card} max-w-3xl`}>
          <h2 className="m-0 text-base font-semibold text-foreground">Struk</h2>
          <ul className="m-0 grid min-w-0 list-none gap-1 p-0">
            {i.receipts.map((r) => (
              <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <Link href={`/kasir/struk/${r.id}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">{r.number}</Link>
                <span className={`${muted} tabular-nums`}>{`${r.is_simulated ? "SIMULASI · " : ""}${r.payments.map((p) => `${TENDER[p.method]} ${rp(p.amount)}`).join(" + ")} · ${when(r.issued_at)}`}</span>
              </li>
            ))}
          </ul>
          {/* A paid tagihan: the next hops of the cashier (refund lives in Piutang & Refund). */}
          {i.state === "issued" && i.outstanding === 0 && i.patient && PAYERS.has(d.role) && (
            <Link href={`/piutang/refund/baru?tagihan=${i.id}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-semibold text-[var(--tint)]">Ajukan Refund</Link>
          )}
        </section>
      )}
      {owed && i.visit_id && !i.void_pending && BILL_SENDERS.has(d.role) && (
        <section aria-label="Kirim tagihan" className={`${card} max-w-3xl`}>
          <h2 className="m-0 text-base font-semibold text-foreground">Kirim Tagihan</h2>
          <p className={muted}>Link tagihan lewat WhatsApp klinik, tanpa nama tindakan. Terkirim hanya bila pasien setuju menerima pesan.</p>
          <BillForm ctx={d.ctx} visit={i.visit_id} />
        </section>
      )}
      {d.attribution && (
        <section aria-label="Atribusi BC" className={`${card} max-w-3xl`}>
          <h2 className="m-0 text-base font-semibold text-foreground">Atribusi BC</h2>
          <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-sm">
            <dt>BC penutup</dt><dd className="m-0 text-right font-semibold">{d.attribution.closing?.name ?? "Belum ditentukan"}</dd>
            <dt>BC pendamping</dt><dd className="m-0 text-right font-semibold">{d.attribution.guiding?.name ?? "Belum ditentukan"}</dd>
          </dl>
          {d.attribution.pending ? <p className="m-0 flex items-center gap-2"><StatusBadge tone="warning">Menunggu persetujuan koreksi</StatusBadge></p>
            : PAYERS.has(d.role) && (
              <AttributionForm ctx={d.ctx} invoice={i.id} bcs={d.bcs} closing={d.attribution.closing?.id ?? null} guiding={d.attribution.guiding?.id ?? null} />
            )}
          {PAYERS.has(d.role) && d.bcs.length === 0 && <p className={muted}>Belum ada staf BC di cabang ini.</p>}
        </section>
      )}
      {i.state === "issued" && paid === 0 && !i.void_pending && VOIDERS.has(d.role) && <VoidForm ctx={d.ctx} invoice={i.id} ownerOnly={d.voidOwnerOnly} />}
      {i.void && i.void.state !== "pending" && i.state !== "void" && <p className={muted}>{`Pengajuan void ${i.void.state === "rejected" ? "ditolak" : "dibatalkan"}.`}</p>}
    </>
  );
}

export default function TagihanPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
