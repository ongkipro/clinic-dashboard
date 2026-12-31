// Kasir ▸ Tagihan (UX-12): lines with the frozen price and tax badge, totals, the remaining amount, the tender sheet
// (Terima Rp…), receipts, and the void request (secondary; unpaid tagihan only). HYG-AUDIT-2 R3: a discount waiting for approval
// per line (E1-02), Kirim Tagihan WhatsApp on an unpaid visit tagihan (E1-04), and the Atribusi BC card (E1-17).
import { tenderNote } from "../../../../modules/cashier/kasir/tender";
import type { Metadata } from "next";
import { CalendarCheck, ListX, Printer, Receipt, Undo2 } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { NotActive } from "../../../../components/ui/not-active";
import { Notice } from "../../../../components/ui/notice";
import { BlockedState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { type Waiting, waitingText } from "../../../../modules/approvals/desk";
import { whatsappSending } from "../../../../lib/sending";
import { CONTROL_ROLES } from "../../jadwal/kontrol/labels";
import { PROFILE_READERS } from "../../../../modules/patients/profile";
import { AskedBill } from "../../jadwal/permintaan-pasien/asked";
import { loadInvoice } from "../data";
import { AttributionForm, BillForm, PortPanel, TakeOffPromoForm, TenderSheet, VoidForm } from "../forms";
import { BranchFirst, Main, muted, NotOkState, PackageLine, pair, PatientCell } from "../frame";
import { MoneyText } from "../../money-text";
import { BILL_SENDERS, FLAG, PAYERS, payState, rp, TAX_BADGE, TENDER, VOIDERS, when } from "../labels";
import { shortLine } from "../short-line";
import { Split } from "../split";
import { Steps } from "../steps";
import { nameParts } from "../tutup/labels";
import { VisitDeposit } from "../dp/visit-deposit";
import { VisitNextCard } from "../visit-next-card";
import { loadWaiting } from "./waiting";
import { KeepTyped, WithdrawRequest } from "./withdraw";

const REFUND_STEP: Record<string, string> = { requested: "Menunggu persetujuan", approved: "Disetujui, belum dibayarkan", paid: "Sudah dibayarkan" };
type Asked = Extract<Awaited<ReturnType<typeof loadInvoice>>, { kind: "ok" }>["refunds"][number];
// Batalkan Item: what paid for the other items of this bill, then what went back to the patient (AU-money-13).
const refundRows = (r: Asked): [string, number][] => {
  const covered = Math.min(r.covered, r.amount);
  const rest = r.amount - covered;
  return [...(covered > 0 ? [["Dipindah ke item lain", covered] as [string, number]] : []),
    ...(rest > 0 ? [[r.state === "paid" && r.destination === "balance" ? "Masuk saldo pasien" : REFUND_STEP[r.state] ?? "Buka refund", rest] as [string, number]] : [])];
};

export const metadata: Metadata = { title: "Tagihan · Kasir" };
type Line = Extract<Awaited<ReturnType<typeof loadInvoice>>, { kind: "ok" }>["inv"]["lines"][number] & { taken?: number; why?: string; listed?: string; atDesk?: boolean; owed?: boolean; asked?: React.ReactNode };
const decides = (w: Waiting) => `${w.managerDecides ? "Manajer cabang atau Owner" : "Owner"} memutuskan`;
const since = (w: Waiting, type: string) => w.requestedAt && waitingText(type, w.requestedAt, new Date());
const bcName = (b: { name: string } | null | undefined) => (b ? nameParts(b.name)[0] : "Belum ditentukan");
const HANDOVER: Record<string, string> = { handed: "Sudah diserahkan", cancelled: "Penyerahan dibatalkan" };
// As the items of Volum's order page: what, how many, the price of one, the total.
const LINES: [DataColumn<Line>, ...DataColumn<Line>[]] = [
  { id: "item", label: "Item", cell: (l) => (
    <span className="grid min-w-0 gap-0.5">
      <span className="[overflow-wrap:anywhere]">{l.name}</span>
      <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
        {[l.tax_category.startsWith("taxable") && !Number(l.vat_amount) ? "" : TAX_BADGE[l.tax_category], Number(l.discount) ? `diskon ${rp(l.discount)}` : "", l.promo_code ? `kode promo ${l.promo_code}` : ""].filter(Boolean).join(" · ")}
      </span>
      {l.why && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{`Alasan diskon: ${l.why}`}</span>}
      {l.listed && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{l.listed}</span>}
      {!!l.taken && <span className="text-xs font-normal text-muted-foreground">{l.taken >= l.quantity ? "Dibatalkan" : `${l.taken} dari ${l.quantity} dibatalkan`}</span>}
      {l.dispensing && <span className="text-xs font-normal text-muted-foreground">{HANDOVER[l.dispensing.state] ?? (l.atDesk ? "Menunggu diserahkan di sini" : l.owed ? "Diserahkan setelah lunas" : "Menunggu penyerahan apoteker")}</span>}
      {l.discount_requested != null && Number(l.discount_requested) > 0 && (
        <span className="grid min-w-0 justify-items-start gap-1 pt-1">
          <StatusBadge tone="warning">Diskon menunggu persetujuan</StatusBadge>
          <span className="text-xs font-normal tabular-nums text-muted-foreground">{`Diminta ${rp(l.discount_requested)}; baris ini belum bisa dibayar.`}</span>
          {l.asked}
        </span>
      )}
    </span>
  ) },
  { id: "jumlah", label: "Jumlah", numeric: true, cell: (l) => l.quantity },
  { id: "harga", label: "Harga", numeric: true, cell: (l) => <span className="whitespace-nowrap">{rp(l.unit_price)}</span> },
  { id: "total", label: "Total", numeric: true, cell: (l) => <span className="whitespace-nowrap font-medium">{rp(l.line_total)}</span> },
];

async function Body({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const d = await loadInvoice(invoiceId);
  if (d.kind !== "ok") return <NotOkState d={d} title="Tagihan" />;
  const tz = d.tz ?? "Asia/Jakarta";
  const i = d.inv;
  // A discount or a cancellation waits for its answer: who decides, since when, and the bill follows by itself (PIM-01). Without one it stays still.
  const asking = i.lines.filter((l) => Number(l.discount_requested ?? 0) > 0).map((l) => l.id);
  const waits = asking.length > 0 || i.void?.state === "pending";
  const waiting = waits ? await loadWaiting(i.id) : [];
  const voiding = waiting.find((w) => w.line === null);
  // Received on the lines, not total − outstanding: a remainder made a receivable, or cancelled with its package, leaves the outstanding
  // amount without a payment (kasir_outstanding), and "Lunas" or "Dibayar" would claim money nobody paid.
  const paid = i.lines.reduce((t, l) => t + Number(l.paid), 0);
  // 0250: total is without the items taken off; what was paid for them moved to another item, the balance or a payout.
  const off = Object.values(d.taken).reduce((t, x) => ({ cancelled: t.cancelled + x.cancelled, moved: t.moved + x.moved }), { cancelled: 0, moved: 0 });
  const kept = paid - off.moved;
  const moved = i.state === "issued" ? Math.max(0, i.total - i.outstanding - kept) : 0;
  const st = payState({ ...i, received: kept });
  const vat = i.lines.reduce((t, l) => t + Number(l.vat_amount), 0);
  const owed = i.state === "issued" && i.outstanding > 0;
  const methods = [...new Set(i.receipts.filter((r) => !r.cancelled && !d.moves.includes(r.id)).flatMap((r) => r.payments.map((p) => TENDER[p.method])))].join(" + ");
  const opensProfile = (PROFILE_READERS as readonly string[]).includes(d.role); // the auditor reads the tagihan masked
  const last = i.receipts.filter((r) => !d.moves.includes(r.id)).at(-1) ?? i.receipts.at(-1);
  const onlyPackage = i.lines.length > 0 && i.lines.every((l) => d.packaged.includes(l.id)); // neither Batalkan Item nor Ajukan Refund can do anything with it
  // N01: an owner or finance working in another active branch reads this bill, but its BC and void requests belong to the bill's branch.
  const elsewhere = d.ctx.b !== "" && d.ctx.b !== i.branch.id;
  const fillOnly = d.role === "owner"; // may set a missing BC, not ask to replace one
  const attributable = !(fillOnly && d.attribution?.closing && d.attribution.guiding);
  const edits = !!d.attribution && !d.attribution.pending && PAYERS.has(d.role) && !elsewhere && attributable;
  // A BC who left the branch is not in the list, so the fields cannot name them.
  const named = [d.attribution?.closing, d.attribution?.guiding].every((b) => !b || d.bcs.some((x) => x.id === b.id));
  // A paid tagihan: the next steps of the cashier (the refund lives in Piutang & Refund).
  const takeOff = owed && paid > 0 && !i.void_pending && i.patient && PAYERS.has(d.role) && !onlyPackage;
  // q-market-2: a code comes off while no payment stands on this bill (a DP of the booking may already be on it)
  const coded = owed && !i.void_pending && i.receipts.every((r) => r.cancelled) && PAYERS.has(d.role) && !i.charges.some((c) => c.state === "pending") ? i.lines.filter((l) => l.promo_code && Number(l.discount) > 0) : [];
  const refund = i.state === "issued" && i.outstanding === 0 && i.total > 0 && i.receipts.some((r) => !r.cancelled) && i.patient && PAYERS.has(d.role) && !onlyPackage;
  const asked = (w: Waiting | undefined) => w && (
    <>
      <span className="text-xs font-normal text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{[decides(w), since(w, "manual_discount")].filter(Boolean).join(". ")}</span>
      {w.mine && w.approvalId && <WithdrawRequest ctx={d.ctx} approval={w.approvalId} invoice={i.id} what="discount" />}
    </>
  );
  return (
    <Announcer>
      {waits && <WorklistRefresh />}
      <PageTitle title={i.number ?? "Tagihan draf"} status={st} back={{ label: "Kasir", href: "/kasir" }}
        subtitle={[i.patient ? i.patient.name ?? "Pasien" : "Penjualan langsung", i.branch.name, i.issued_at && when(i.issued_at, tz)].filter(Boolean).join(" · ")}
        secondary={refund ? [{ label: "Ajukan Refund", href: `/piutang/refund/baru?tagihan=${i.id}`, icon: <Undo2 aria-hidden="true" /> }]
          : owed ? [...(takeOff ? [{ label: "Batalkan Item", href: `/kasir/${i.id}/batalkan-item`, icon: <ListX aria-hidden="true" /> }] : []), { label: "Cetak Tagihan", href: `/kasir/${i.id}/cetak`, icon: <Printer aria-hidden="true" />, download: true /* a plain link: opening writes an audit row, so nothing prefetches it */ }] : []}
        actionSlot={last && <Link href={`/kasir/struk/${last.id}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}><Receipt aria-hidden="true" /> Buka Struk</Link>} />
      <Announcement />
      <Split pay={owed}
        side={(
          <>
            {d.atDesk.length > 0 && (
              <FormSection title="Serahkan produk" stacked>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`${d.atDesk.map((x) => x.name).join(", ")} sudah dibayar dan boleh diserahkan di sini.`}</p>
                <Link href="/apotek/produk" className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>Buka Serahkan Produk</Link>
              </FormSection>
            )}
            {d.stopped.length > 0 && (
              <BlockedState reason={`Apoteker membatalkan ${d.stopped.map((x) => x.name).join(", ")}`}
                unblock={paid > 0 ? "Item ini tidak akan diserahkan. Keluarkan dari tagihan ini lewat Batalkan Item" : "Batalkan tagihan ini, lalu tagih ulang tanpa item itu"} />
            )}
            {d.back.length > 0 && (
              <FormSection title="Uang yang perlu dikembalikan" stacked>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Apoteker membatalkan ${d.back.map((x) => `${x.name} (sudah dibayar ${rp(x.room)})`).join(", ")}. Barangnya tidak diserahkan, jadi uangnya dikembalikan ke pasien.`}</p>
                {refund ? <Link href={`/piutang/refund/baru?tagihan=${i.id}&baris=${d.back[0].id}`} className={`${buttonVariants({ variant: "default" })} justify-self-start no-underline`}>Ajukan Refund</Link>
                  : <p className={muted}>Kasir mengajukannya dari tagihan ini.</p>}
              </FormSection>
            )}
            {d.refunds.length > 0 && (
              <FormSection title={d.refunds.every((r) => r.covered >= r.amount) ? "Item yang dibatalkan" : "Refund"} stacked>
                <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
                  {d.refunds.flatMap((r) => refundRows(r).map(([step, amount]) => (
                    <li key={`${r.id}${step}`} className={`${pair} min-w-0 py-2 first:pt-0 last:pb-0`}>
                      <Link href={`/piutang/refund/${r.id}`} prefetch={false} className="-my-2 py-2 text-foreground underline underline-offset-2">{step}</Link>
                      <span className="tabular-nums">{rp(amount)}</span>
                    </li>
                  )))}
                </ul>
              </FormSection>
            )}
            <FormSection title="Ringkasan" stacked>
              <dl className="m-0 grid min-w-0 gap-2 text-sm tabular-nums">
                {owed && <div className={pair}><dt className="text-muted-foreground">Total</dt><dd className="m-0 font-medium">{rp(i.total)}</dd></div>}
                {off.cancelled + off.moved > 0 && <div className={pair}><dt className="text-muted-foreground">Item dibatalkan</dt><dd className="m-0">{rp(off.cancelled + off.moved)}</dd></div>}
                {vat > 0 && <div className={pair}><dt className="text-muted-foreground">Harga termasuk PPN</dt><dd className="m-0">{rp(vat)}</dd></div>}
                <div className={pair}><dt className="text-muted-foreground">{methods ? `Dibayar · ${methods}` : "Dibayar"}</dt><dd className="m-0">{rp(kept)}</dd></div>
                {moved > 0 && <div className={pair}><dt className="text-muted-foreground">Jadi piutang atau batal</dt><dd className="m-0">{rp(moved)}</dd></div>}
                {/* The last line carries the weight, as in Volum: what is still owed, else the total. */}
                <div className={`${pair} border-t border-border pt-3`}>
                  <dt className="font-medium">{owed ? "Sisa" : "Total"}</dt>
                  <dd className={`m-0 font-bold ${owed ? "text-2xl leading-8" : "text-lg"}`}>{rp(owed ? i.outstanding : i.total)}</dd>
                </div>
              </dl>
            </FormSection>
            {/* before the money: this patient still waits for an answer */}
            {i.counter && i.patient && i.state === "issued" && <Suspense fallback={null}><AskedBill ctx={d.ctx} invoice={i.id} /></Suspense>}
            {/* GF-1: somebody else may have paid for the last one since this bill was made */}
            {d.short.length > 0 && i.state === "issued" && <Notice tone="todo" role="status">{`Stok tidak cukup. ${d.short.map(shortLine).join(" ")} Beri tahu pasien bahwa barangnya diambil nanti.`}</Notice>}
            {i.state === "void" ? <BlockedState reason="Tagihan dibatalkan" unblock="Buat tagihan baru bila perlu" />
              : i.void?.state === "pending" ? (
                <div className="grid min-w-0 gap-2">
                  <BlockedState reason="Pembatalan tagihan sedang diajukan" unblock={voiding ? `${decides(voiding)} di Persetujuan` : "Keputusannya di Persetujuan"} />
                  {voiding && since(voiding, "invoice_void") && <p className={`${muted} tabular-nums`}>{since(voiding, "invoice_void")}</p>}
                  {voiding?.mine && voiding.approvalId && <WithdrawRequest ctx={d.ctx} approval={voiding.approvalId} invoice={i.id} what="void" />}
                </div>
              )
              // A pending port charge first (one prominent action): pay another way only after Batalkan (no double payment).
              : i.state === "issued" && i.can_pay && PAYERS.has(d.role) && !i.charges.some((c) => c.state === "pending")
                ? <KeepTyped waits={asking.join(" ")} payable={d.payable}><TenderSheet ctx={d.ctx} invoice={i.id} outstanding={i.outstanding} payable={d.payable} tenders={i.tenders} platforms={d.platforms} due={d.due} lost={d.lost} minDp={d.minDp} balance={i.patient_balance} patient={i.patient && !i.counter && !d.next && !d.onSale ? i.patient.id : null} course={!i.visit_id} anonymous={!i.patient} helping={d.helping} /></KeepTyped>
              : null}
            {coded.length > 0 && (
              <FormSection title="Kode promo" description="Pasien tidak jadi memakai promo? Lepas kodenya sebelum menerima pembayaran." stacked>
                <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                  {coded.map((l) => (
                    <li key={l.id} className="grid min-w-0 gap-2 py-3 first:pt-0 last:pb-0">
                      <ItemCell name={l.name} code={`${l.promo_code} · diskon ${rp(l.discount)}`} />
                      <TakeOffPromoForm ctx={d.ctx} line={l.id} code={l.promo_code!} name={l.name} full={Number(l.discount)} invoiceTotal={i.total} />
                    </li>
                  ))}
                </ul>
              </FormSection>
            )}
            {i.visit_id && <Suspense fallback={null}><VisitDeposit visit={i.visit_id} /></Suspense>}
            {d.next && PAYERS.has(d.role) && <VisitNextCard ctx={d.ctx} next={d.next} refund={d.back.length > 0} />}
            {d.onSale && PAYERS.has(d.role) && <VisitNextCard ctx={d.ctx} next={d.onSale} reserve={!d.onSale.reserved} use={d.useToday} />}
            {i.state === "issued" && i.can_pay && PAYERS.has(d.role) && !i.void_pending && i.port && (i.outstanding > 0 || i.charges.some((c) => c.state === "pending")) && (
              <PortPanel tz={tz} ctx={d.ctx} invoice={i.id} outstanding={i.outstanding} simulated={i.port.simulated}
                channels={i.tenders.filter((t) => ["qris", "va", "payment_link"].includes(t.method) && t.available).map((t) => t.method as "qris" | "va" | "payment_link")}
                pending={i.charges.find((c) => c.state === "pending") ?? null} />
            )}
            {i.charges.filter((c) => c.review_flag).map((c) => (
              <p key={c.id} className={`${muted} tabular-nums`}>{`${c.channel.toUpperCase()} ${rp(c.amount)}: perlu ditinjau (${FLAG[c.review_flag!] ?? c.review_flag})${c.balance_pending ? ` · ${rp(c.balance_pending)} menunggu saldo pasien` : ""}.`}</p>
            ))}
            <FormSection title="Pasien" stacked>
              <PatientCell p={i.patient} href={i.patient && opensProfile ? `/pasien/${i.patient.id}` : undefined} />
              {owed && i.patient && i.number && PAYERS.has(d.role) && <Suspense fallback={null}><MoneyText invoice={i.id} bill={{ number: i.number, owed: i.outstanding }} /></Suspense>}
              {i.patient_balance !== null && i.state === "issued" && (
                <dl className="m-0 border-t border-border pt-3 text-sm tabular-nums"><div className={pair}><dt className="text-muted-foreground">Saldo pasien</dt><dd className="m-0 font-medium">{rp(i.patient_balance)}</dd></div></dl>
              )}
            </FormSection>
          </>
        )}
        rest={(
          <>
            {i.receipts.length > 0 && (
              <FormSection title="Struk" stacked>
                <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                  {i.receipts.map((r) => (
                    <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
                      <ItemCell name={r.number} href={`/kasir/struk/${r.id}`} code={`${r.is_simulated ? "Simulasi · " : ""}${d.moves.includes(r.id) ? "Dipindah dari item yang dibatalkan" : r.payments.map((p) => `${TENDER[p.method]}${tenderNote(p)} ${rp(p.amount)}`).join(" + ")} · ${when(r.issued_at, tz)}`} />
                      {r.cancelled && <StatusBadge tone="danger">Dibatalkan</StatusBadge>}
                      <span className={`ml-auto text-sm font-medium tabular-nums ${r.cancelled ? "text-muted-foreground line-through" : ""}`}>{rp(r.total)}</span>
                    </li>
                  ))}
                </ul>
              </FormSection>
            )}
            {owed && i.visit_id && !i.void_pending && BILL_SENDERS.has(d.role) && (
              <FormSection title="Kirim Tagihan" description="Link tagihan lewat WhatsApp klinik, tanpa nama tindakan. Terkirim hanya bila pasien setuju menerima pesan." stacked>
                {!whatsappSending() && <NotActive>Kirim pesan WhatsApp belum aktif. Tagihan hanya disimpan di antrean dan belum sampai ke pasien.</NotActive>}
                <BillForm ctx={d.ctx} visit={i.visit_id} />
              </FormSection>
            )}
            {d.attribution && (
              <FormSection title="BC Penjualan Ini" description="Beauty Consultant (BC) yang membantu penjualan ini. Dipakai untuk menghitung komisi." stacked>
                {/* The form names both BCs in its fields; the plain facts stand where they cannot. */}
                {(!edits || fillOnly || !named) && (
                  <dl className="m-0 grid min-w-0 gap-2 text-sm">
                    <div className={pair}><dt className="text-muted-foreground">BC Closing</dt><dd className="m-0 font-medium">{bcName(d.attribution.closing)}</dd></div>
                    <div className={pair}><dt className="text-muted-foreground">BC Pembimbing</dt><dd className="m-0 font-medium">{bcName(d.attribution.guiding)}</dd></div>
                  </dl>
                )}
                {d.attribution.pending ? <StatusBadge tone="warning">Menunggu persetujuan koreksi</StatusBadge>
                  : PAYERS.has(d.role) && (elsewhere ? <BranchFirst branch={i.branch.name} what="mengubah BC" />
                    : attributable ? <AttributionForm ctx={d.ctx} invoice={i.id} bcs={d.bcs} closing={d.attribution.closing?.id ?? null} guiding={d.attribution.guiding?.id ?? null} paid={paid > 0} fillOnly={fillOnly} />
                    : null)}
                {fillOnly && !d.attribution.pending && (d.attribution.closing || d.attribution.guiding) && <p className={muted}>BC yang sudah tercatat diganti atas pengajuan kasir, manajer, atau Keuangan. Anda yang menyetujui.</p>}
                {PAYERS.has(d.role) && d.bcs.length === 0 && <p className={muted}>Belum ada staf BC di cabang ini.</p>}
              </FormSection>
            )}
            {/* the whole total still owed: a tagihan with a receivable or a cancelled part offers no void either */}
            {i.state === "issued" && i.outstanding === i.total && !i.void_pending && VOIDERS.has(d.role) && (elsewhere
              ? <FormSection title="Batalkan tagihan" stacked><BranchFirst branch={i.branch.name} what="mengajukan pembatalan" /></FormSection>
              : <VoidForm ctx={d.ctx} invoice={i.id} ownerOnly={d.voidOwnerOnly} />)}
            {/* AU-money-10: who asked, who decided and why, also after a refusal */}
            {i.void && (
              <FormSection title="Pembatalan tagihan" stacked>
                <Steps items={[
                  { label: "Diajukan", done: true, note: when(i.void.requested_at, tz), by: i.void.requested_by, reason: i.void.reason },
                  i.void.state === "pending" ? { label: "Disetujui", done: false }
                    : { label: i.void.state === "approved" ? "Disetujui, tagihan dibatalkan" : i.void.state === "rejected" ? "Ditolak, tagihan tetap berlaku" : "Ditarik, tagihan tetap berlaku", done: true,
                        note: i.void.decided_at && when(i.void.decided_at, tz), by: i.void.decided_by, reason: i.void.decision_reason },
                ]} />
              </FormSection>
            )}
          </>
        )}>
        <FormSection title="Item" description={d.bundle ? `Satu paket dengan produk, total ${rp(i.total)}. Harganya dibagi per bagian menurut harga normal, supaya produk diserahkan dan dikembalikan sendiri.` : `${i.lines.length} item di tagihan ini`} stacked>
          {i.state === "issued" && !owed && i.patient && d.care && CONTROL_ROLES.includes(d.role) && (
            <Link href={`/jadwal/kontrol/gratis?pasien=${i.patient.id}`} prefetch={false} className={`${buttonVariants({ variant: "outline", size: "sm" })} justify-self-start no-underline`}><CalendarCheck aria-hidden="true" /> Jadwalkan Kontrol</Link>
          )}
          <DataTable caption="Item" rows={i.lines.map((l) => ({ ...l, asked: asked(waiting.find((w) => w.line === l.id)), taken: d.taken[l.id]?.quantity, why: d.why[l.id], listed: d.listed[l.id], atDesk: d.atDesk.some((x) => x.id === l.dispensing?.id), owed: i.outstanding > 0 && Number(l.paid) < Number(l.line_total) }))} rowKey={(l) => l.id} columns={LINES} from="32em" />
          {onlyPackage && paid > 0 && i.state === "issued" && PAYERS.has(d.role) && <p className={muted}><PackageLine patient={i.patient?.id} role={d.role} /></p>}
        </FormSection>
      </Split>
    </Announcer>
  );
}

export default function TagihanPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
