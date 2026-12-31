// One shift (UX-15; T-085): the shift summary (K23: sales vs money received), what should be in hand per payment method (cash
// counted; EDC/transfer against slips and bank; QRIS/VA/link by Finance; balance not drawer money), the count form for the cashier or
// a branch manager while open or in recount, the counts with their approval state, the payments in the shift and the branch's open
// tagihan. Until the first count is stored, whoever may count this drawer sees no cash amount (0197, blind count); the finished visits
// without a tagihan are named before the count, as a warning. Cetak Ringkasan prints the summary without the app shell (19:118).
import type { Metadata } from "next";
import { ClipboardList, ReceiptText } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../../components/templates/data-table";
import { FormSection } from "../../../../../components/templates/form-page";
import { ItemCell } from "../../../../../components/templates/person";
import { KpiRow, ListPage, PageTitle } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList, PermissionState, SuccessNotice } from "../../../../../components/ui/states";
import { localDate } from "../../../../../modules/tax/policy";
import { Main, Moment, muted, PatientCell } from "../../frame";
import { NoneYet, Split } from "../../split";
import { loadShift } from "../data";
import { BlindCountForm, ReviewedCountForm } from "../count-blind";
import { ExplainForm } from "../cash";
import { DpTomorrow, floatText, HandOverCard } from "../cash-cards";
import { CountForm } from "../forms";
import { HandoverCard } from "../handover";
import { nameParts, ROLE, rp, SHIFT_STATE, signed, TENDER, TENDER_NOTE, undividedText, undividedWay, when } from "../labels";
import { slipsMissing } from "../../../../../modules/cashier/machines/model";
import { MachineSection } from "../machines";
import { PrintSummary } from "../print";
import { UnbilledVisits } from "../unbilled";

export const metadata: Metadata = { title: "Shift Kasir" };
const APPROVAL: Record<string, string> = { pending: "Menunggu persetujuan", approved: "Disetujui", rejected: "Ditolak", cancelled: "Dibatalkan" };
const LATER = "Tampil setelah uang di laci dihitung";

async function Body({ params, searchParams }: { params: Promise<{ shiftId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { shiftId } = await params;
  const sp = await searchParams;
  const sent = sp.dikirim === "1";
  const r = await loadShift(shiftId);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <PermissionState title="Shift Kasir" object="tutup kasir" page="/kasir/tutup" role={r.role} />;
  if (r.kind !== "ok") return <ListPage as="section" title="Shift Kasir" state={{ kind: "empty", message: "Shift tidak ditemukan.", action: "Kembali ke Shift Kasir", actionHref: "/kasir/tutup" }} />;
  const { d, tz } = r;
  const s = d.shift;
  const before = r.cash.undivided, whose = s.cashier.id === d.staff_id ? null : s.cashier.name; // the drawer this shift goes on with, not divided yet
  const start = floatText(r.cash, whose);
  const cash = d.expected.find((e) => e.method === "cash");
  const last = d.counts[d.counts.length - 1];
  const first = d.undecided == null ? undefined : d.counts.find((c) => !c.approval && c.variance !== 0); // a first count no reviewer has decided on
  const waitingOwner = s.state === "pending_approval" && last?.escalated;
  // K23 reconciliation line: payments without a tagihan in this shift (balance top-ups, receivable collections, booking deposits —
  // their writers insert payments with invoice_id NULL) are money received but not sales; sales are also counted without PPN.
  const noInvoice = d.payments.filter((p) => !p.invoice_id && p.method !== "balance").reduce((t, p) => t + (p.amount ?? 0), 0);
  // K23 nets the money given back in this shift, so the card says so.
  const out = d.expected.reduce((t, e) => t + (e.paid_out ?? 0), 0);
  const lessOut = out > 0 ? `, sudah dikurangi ${rp(out)} yang dikembalikan` : "";
  const [cashier, role] = nameParts(s.cashier.name);
  const others = d.payments.flatMap((p) => p.received_by ?? []);
  const payments = (
    <FormSection id="pembayaran" title="Pembayaran di shift ini" description={d.payments.length > 0 ? `${d.payments.length} pembayaran` : undefined} stacked>
      {others.length > 0 && <p className={muted}>{[...new Set(others)].map((n) => `Diterima ${nameParts(n)[0]}: ${others.filter((o) => o === n).length} pembayaran`).join(". ")}</p>}
      {d.payments.length === 0 ? <NoneYet message="Belum ada pembayaran." /> : (
        // The row links to the receipt by the patient's name: ten rows of "Tunai" say nothing to a screen reader or in a hurry.
        <DataTable caption="Pembayaran di shift ini" from="32em" rows={d.payments} rowKey={(p) => p.id} columns={[
          { id: "pasien", label: "Pasien", cell: (p) => (
            <span className="grid min-w-0">
              <PatientCell p={p.patient} href={`/kasir/struk/${p.receipt_id}`} />
              {p.received_by && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Diterima ${nameParts(p.received_by)[0]}`}</span>}
            </span>
          ) },
          // what it was for: a payment without a bill is money received and no sale (the first figure above)
          { id: "untuk", label: "Untuk", cell: (p) => (p.invoice_id ? "Tagihan" : "Saldo, piutang, atau DP") },
          { id: "metode", label: "Metode", cell: (p) => (
            <span className="grid min-w-0">
              <span>{TENDER[p.method] ?? p.method}</span>
              {p.cancelled && <span className="text-xs text-muted-foreground">Pembatalan pembayaran</span>}
              {p.first_method && <span className="text-xs text-muted-foreground">{`Dikoreksi dari ${TENDER[p.first_method] ?? p.first_method}`}</span>}
              {p.reference && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.reference}</span>}
            </span>
          ) },
          { id: "waktu", label: "Waktu", cell: (p) => <Moment tz={tz} iso={p.received_at} /> },
          { id: "jumlah", label: "Jumlah", numeric: true, cell: (p) => (p.amount == null ? "Setelah dihitung" : <span className="whitespace-nowrap font-medium">{rp(p.amount)}</span>), off: (p) => p.amount == null },
        ]} />
      )}
    </FormSection>
  );
  return (
    <>
      <PageTitle back={{ label: "Shift Kasir", href: "/kasir/tutup" }} title={`Shift ${cashier}`} subtitle={[role, s.branch.name].filter(Boolean).join(" · ")}
        status={{ tone: SHIFT_STATE[s.state].tone, label: SHIFT_STATE[s.state].label }}
        avatar={cashier}
        actionSlot={<PrintSummary />} secondary={[{ label: "Rekap Harian", href: `/kasir/rekap?${new URLSearchParams({ ...(r.role === "manager" || r.role === "fo_cashier" ? {} : { cabang: s.branch.id }), hari: localDate(new Date(s.closed_at ?? s.opened_at), tz) })}`, icon: <ClipboardList aria-hidden="true" /> }, { label: "Tagihan Terbuka", href: "/kasir/terbuka", icon: <ReceiptText aria-hidden="true" /> }]}
        facts={[
          ["Dibuka", when(s.opened_at, tz)], [s.closed_at && s.state !== "closed" ? "Mulai ditutup" : "Ditutup", s.closed_at ? when(s.closed_at, tz) : "Belum ditutup"],
          ["Modal awal", `${before && s.auto_opened ? "Menunggu pembagian uang" : rp(s.opening_float)}${s.auto_opened ? " (dibuka otomatis)" : ""}`], ...(start ? [["Dari shift sebelumnya", start] as [string, string]] : []),
          ["Tagihan terbuka di cabang", `${d.open_tagihan.count} (${rp(d.open_tagihan.total)})`],
        ]} />
      {sent && <SuccessNotice message={s.state === "closed" ? "Hitungan dikirim. Kasir ditutup." : s.state === "recount" ? "Hitungan tersimpan. Uang di laci berbeda dengan jumlah menurut sistem." : "Hitungan dikirim. Menunggu persetujuan."} />}
      {sp.dibagi === "1" && r.cash.handover && <SuccessNotice message="Pembagian uang disimpan." />}
      <KpiRow items={[
        { label: "Penjualan (tanpa PPN)", value: d.k23.sales == null ? "Belum tampil" : rp(d.k23.sales), basis: d.k23.sales == null ? LATER : "Tagihan yang diterbitkan kasir ini di shift" },
        { label: "Uang diterima", value: d.k23.received == null ? "Belum tampil" : rp(d.k23.received),
          basis: d.k23.received == null ? LATER : noInvoice > 0 ? `Termasuk ${rp(noInvoice)} tanpa tagihan (isi saldo, pelunasan piutang, DP) dan PPN${lessOut}` : `Semua metode kecuali saldo; termasuk PPN${lessOut}` },
        { label: "Selisih uang di laci", value: last ? (last.variance === 0 ? "Rp0" : `${last.variance < 0 ? "−" : "+"}${rp(Math.abs(last.variance))}`) : "Belum dihitung", basis: last ? `Dihitung ${rp(last.counted_cash)}` : LATER },
      ]} />
      {s.state === "closed" && <p className={muted}>Shift sudah ditutup. Pembayaran baru masuk ke shift berikutnya.</p>}
      <Split wide
        rest={(
          <>
            <HandoverCard tz={tz} ctx={r.ctx} h={r.handover} branch={r.role === "manager" || r.role === "fo_cashier" ? null : s.branch.id} />
            <DpTomorrow tz={tz} rows={r.cash.dp_tomorrow} />
            {d.counts.length > 0 && (
              <FormSection id="riwayat" title="Riwayat hitungan" stacked>
                <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                  {d.counts.map((c) => (
                    <li key={c.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
                      <span className="text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{`Hitungan ${c.seq} · ${rp(c.counted_cash)} · ${signed(c.variance)}`}</span>
                      <span className={muted}>{`${nameParts(c.counted_by)[0]} (${ROLE[c.counted_as] ?? c.counted_as}) · ${when(c.counted_at, tz)}${c.reason ? ` · ${c.reason}` : ""}`}</span>
                      {c.approval && (
                        <span className={muted}>{`${APPROVAL[c.approval.state]}${c.approval.decided_by ? ` oleh ${c.approval.decided_by} sebagai ${ROLE[c.approval.decided_as ?? ""] ?? c.approval.decided_as}` : ""}`}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </FormSection>
            )}
            {payments}
          </>
        )}
        side={(
          <>
            {d.can_count && cash && (
              <FormSection id="hitung" title={r.cash.explain_only !== null ? "Jelaskan selisih" : s.state === "recount" ? "Hitung ulang" : "Tutup kasir"} stacked>
                {before && (
                  <p role="note" className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">
                    {`Shift ini ${undividedText(before, whose)}`}
                    {undividedWay(before) && <>{" "}<Link href={`/kasir/tutup/${before.shift}`} className="text-primary underline underline-offset-2">{undividedWay(before)}</Link></>}
                  </p>
                )}
                {!!d.correction_pending && <p role="status" className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">Ada koreksi metode atau pembatalan pembayaran yang belum diputuskan. Uang di laci dihitung setelah itu.</p>}
                {s.state === "open" && !d.correction_pending && d.payments.length > 0 && <p className={muted}>Ada pembayaran yang salah? Betulkan dulu sebelum menghitung: buka struknya dari daftar pembayaran, lalu pilih Salah Metode atau Batalkan Pembayaran.</p>}
                {slipsMissing(r.machines) > 0 && <p role="note" className={muted}>{`${slipsMissing(r.machines)} mesin belum dicocokkan dengan slipnya. `}<a href="#mesin" className="font-medium text-primary underline underline-offset-2">Isi total slip</a>. Kasir tetap bisa ditutup.</p>}
                {s.state === "recount" && last?.approval?.state === "rejected" && (
                  <p role="status" className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{`Hitungan ditolak${last.approval.decision_reason ? `: ${last.approval.decision_reason}` : ""}. ${r.cash.explain_only !== null ? "Tulis penjelasan yang lebih lengkap." : "Hitung ulang uang di laci."}`}</p>
                )}
                {s.state === "recount" && first && (
                  <p role="status" className="m-0 text-sm tabular-nums [overflow-wrap:anywhere]">{`Hitungan pertama ${rp(first.counted_cash)}, menurut sistem ${rp(first.expected_cash)}. ${signed(first.variance)}. Hitung ulang uang di laci dan tulis alasannya. Shift selesai setelah disetujui.`}</p>
                )}
                {r.cash.explain_only !== null ? <ExplainForm ctx={r.ctx} shift={s.id} counted={r.cash.explain_only} />
                  : cash.expected == null ? <BlindCountForm ctx={r.ctx} shift={s.id} />
                  : d.undecided != null ? <ReviewedCountForm ctx={r.ctx} shift={s.id} expected={cash.expected} threshold={d.threshold} undecided={d.undecided} />
                  : <CountForm ctx={r.ctx} shift={s.id} expected={cash.expected} threshold={d.threshold} />}
                {r.cash.explain_only === null && <p className={muted}>Uang laci terpakai untuk belanja? Ganti dulu dari kas kecil, lalu catat biayanya di Kas Kecil. Bila tidak diganti, tulis belanjanya di alasan selisih dan jangan catat lagi sebagai biaya.</p>}
              </FormSection>
            )}
            {!d.can_count && (s.state === "open" || s.state === "recount") && (
              <FormSection id="hitung" title="Uang di laci belum dihitung" stacked>
                <p className={muted}>{s.cashier.id === d.staff_id ? "Dihitung oleh Manajer cabang ini. Serahkan uang di laci Anda kepadanya, lalu ia menutup shift ini." : "Dihitung oleh Manajer cabang ini atau kasir shift ini."}</p>
              </FormSection>
            )}
            {s.state === "pending_approval" && (
              <FormSection id="persetujuan" title="Persetujuan" stacked>
                <div className="grid min-w-0 gap-1">
                  <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{waitingOwner ? "Menunggu persetujuan Owner." : "Menunggu persetujuan manajer atau Owner."}</p>
                  {r.role === "manager" && !d.manager_decides ? <p className={muted}>Di atas batas Anda, diteruskan ke Owner.</p>
                    : waitingOwner && <p className={`${muted} tabular-nums`}>{`Selisih di atas ${rp(last.threshold)} diteruskan ke Owner.`}</p>}
                </div>
                {(r.role === "owner" || (r.role === "manager" && d.manager_decides)) && last?.approval && (
                  <Link href={`/persetujuan/${last.approval.id}`} className={`${buttonVariants({ variant: "default" })} w-full no-underline print:hidden`}>Buka di Persetujuan</Link>
                )}
              </FormSection>
            )}
            <HandOverCard tz={tz} ctx={r.ctx} shift={s.id} c={r.cash} closedAt={s.closed_at} />
          </>
        )}>
        <FormSection id="metode" title="Seharusnya per metode bayar" description="Tunai sudah termasuk modal awal." stacked>
          <DataTable caption="Seharusnya per metode bayar" rows={d.expected} rowKey={(e) => e.method} from="32em" columns={[
            { id: "metode", label: "Metode", cell: (e) => (
              <ItemCell name={TENDER[e.method] ?? e.method} code={e.method === "cash"
                ? [e.paid_out ? `keluar ${rp(e.paid_out)}` : "", e.counted != null ? `dihitung ${rp(e.counted)}` : TENDER_NOTE.cash].filter(Boolean).join(" · ")
                : TENDER_NOTE[e.method]} />
            ) },
            { id: "pembayaran", label: "Pembayaran", numeric: true, cell: (e) => e.payments },
            { id: "seharusnya", label: "Seharusnya", numeric: true, cell: (e) => (e.expected == null ? "Setelah dihitung" : <span className="whitespace-nowrap font-medium">{rp(e.expected)}</span>), off: (e) => e.expected == null },
          ]} />
        </FormSection>
        <MachineSection ctx={r.ctx} shift={s.id} d={r.machines} tz={tz} />
        {r.unbilled.length > 0 && (
          <FormSection id="belum-ditagih" title="Kunjungan belum ditagih" stacked>
            <UnbilledVisits tz={tz} visits={r.unbilled} branch={r.role === "manager" || r.role === "fo_cashier" ? null : s.branch.id} />
          </FormSection>
        )}
      </Split>
    </>
  );
}

export default function ShiftPage(props: { params: Promise<{ shiftId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense></Main>;
}
