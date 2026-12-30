// Rincian Penyerahan (UX-10 row → prescription detail; T-065): patient (name, MRN, birth date, allergy cautions),
// the item and quantity, the prescription (prescriber, signed, valid until, signa, KFA), the FEFO batches, the label
// (etiket biru for external use) and Serahkan with the seven checks, or the recorded handover. "Tandai Keluhan
// Klinis" opens T-057's report preset to this visit (CLIN-024). While the item waits, Siapkan is here too. Printing shows the label only.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { buttonVariants } from "../../../../../components/ui/button";
import { CopyText } from "../../../../../components/ui/copy-text";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import type { Blocker } from "../../../../../modules/pharmacy/pharmacy";
import { CLINICAL_CARD } from "../../../pemeriksaan/section";
import { activeZone } from "../../../active-zone";
import { momentAt, todayAt } from "../../../branch-time";
import { NoBranch } from "../../../ruang/no-branch";
import { amount } from "../../../ruang/sisa/labels";
import { AddAllergy } from "../../../pemeriksaan/_alergi/forms";
import { CurrentMedicines, MedicinesLoading } from "../../../pemeriksaan/current-medicines";
import { AllergyPanel } from "../../allergy";
import { loadDispensing } from "../../data";
import { endsBeforeUsed, endsBeforeUsedText, waitsFor } from "../../together";
import { CancelForm, HandOverForm, LabelForm, PrepareForm } from "../../forms";
import { ReleaseForm, SettleDeclineForm } from "../../release-forms";
import { Compounded } from "../../compounded";
import { batchText, BLOCKER_LABEL, CHECK_LABEL, CLASS_LABEL, date, parcelText, RELATION_LABEL, STATE_LABEL, STORE_LABEL } from "../../labels";
import { LabelPrint } from "../../label-print";
import { openedText } from "../../label-text";
import { DaysForm, SplitForm, UseForm } from "../../rx-forms";
import { RX_REASON } from "../../rx-reasons";

export const metadata: Metadata = { title: "Rincian Penyerahan" };
const TITLE = "Rincian Penyerahan";

const card = `${CLINICAL_CARD} gap-2`;
const h2 = "m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const GRADE: Record<string, string> = { merah: "merah", kuning: "kuning", hijau: "hijau" };
const INCIDENT: Record<string, string> = { knc: "nyaris cedera", ktc: "tidak cedera", ktd: "cedera", sentinel: "sentinel" };
const UNBLOCK: Partial<Record<Blocker, string>> = {
  payment_unpaid: "Kasir menyelesaikan pembayaran",
  not_billed: "Kasir membuat tagihannya, lalu pasien membayar",
  partly_billed: "Kasir menagih sisanya, atau menandai sisanya tidak diambil",
  not_taken: "Batalkan di bagian Tidak Diambil, atau minta kasir mencabut tandanya",
  refund_pending: "Tunggu refund diputuskan dan dibayar, atau ditolak",
  refunded: "Kasir menagihnya lagi bila pasien jadi mengambil, atau batalkan penyerahan ini",
  stock_unavailable: "Pilih depot lain atau lepaskan batch yang ditahan di Stok",
  needs_prescription: "Obat ini diserahkan dengan resep dokter klinik. Dokter menulis resepnya, atau kasir mengembalikan uangnya",
  product_incomplete: "Lengkapi golongan dan nomor izin edarnya di Golongan Produk",
  batch_too_short: "Pakai batch dengan kedaluwarsa lebih lama, atau serahkan sebagian",
  not_compounded: "Pakai racikan yang sudah ada, atau buat dulu",
};

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const r = await loadDispensing(id);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "apotek", page: "/apotek/serahkan", role: r.role }} />;
  if (r.kind === "no-branch") return <NoBranch title={TITLE} />;
  if (r.kind === "not-found") notFound();
  const d = r.d;
  const tz = await activeZone();
  const when = (iso: string) => momentAt(iso, tz);
  const open = d.state === "queued" || d.state === "prepared";
  const batches = d.state === "handed" ? d.batches : d.suggestion ?? [];
  // P17: a whole number above one can go in parts, not a made medicine, nor an unpaid product without a prescription
  const split = open && !(d.blocker === "not_billed" && !d.prescription) && !d.compounding && !d.declined && Number.isInteger(Number(d.quantity)) && Number(d.quantity) > 1;
  const hasVisit = d.has_visit ?? d.source !== "counter"; // an answer from before 0266 has no such field
  const cosmetic = d.group === "cosmetic";
  const short = open && endsBeforeUsed(d, todayAt(tz));
  const patient: [string, string][] = [
    ...(d.patient.mrn ? [["No. rekam medis", d.patient.mrn] as [string, string]] : []),
    ...(d.birth_date ? [["Tanggal lahir", date(d.birth_date)] as [string, string]] : []),
    ...(d.source === "counter" ? [["Asal", "Penjualan langsung"] as [string, string]] : []),
  ];
  const cases = !r.release || r.release.billed ? [] : [
    ...r.release.complaints.map((c) => ({ value: `complaint:${c.id}`, label: `Keluhan ${when(c.at)}, tingkat ${GRADE[c.triage] ?? c.triage} (gratis)` })),
    ...r.release.incidents.map((c) => ({ value: `incident:${c.id}`, label: `Insiden ${when(c.at)}${INCIDENT[c.classification] ? `, ${INCIDENT[c.classification]}` : ""} (gratis)` })),
  ];
  const readyTogether = waitsFor(d) === null ? 1 + r.others.filter((x) => waitsFor(x) === null).length : 0;
  return (
    <Announcer>
      <PageTitle avatar title={d.patient.name} subtitle={TITLE} back={d.state === "queued" ? { label: "Siapkan", href: "/apotek/siapkan" } : { label: "Serahkan", href: "/apotek/serahkan" }}
        status={{ tone: d.state === "handed" ? "success" : d.state === "cancelled" ? "locked" : "warning", label: STATE_LABEL[d.state] }} />
      <div className="contents print:hidden"><Announcement /></div>
      {/* The allergy stands above everything at every width, before any reason to wait. */}
      <AllergyPanel item={d.item.name} cautions={d.cautions} open={open} history={d.allergy_history}>
        {/* Rule 108: heard at the counter of the pharmacy; a counter sale, a rest or a repeat has no visit to record it on. */}
        {open && hasVisit && r.ctx.r === "pharmacist" && <AddAllergy ctx={r.ctx} visit={d.patient.visit_id} back={`/apotek/serahkan/${d.id}`} />}
      </AllergyPanel>
      {open && d.blocker && <div className="min-w-0 print:hidden"><BlockedState reason={BLOCKER_LABEL[d.blocker]} unblock={UNBLOCK[d.blocker] ?? "Hubungi dokter penulis resep"} /></div>}
      {/* The medicines in use and the patient come before the items (also on a phone and when read aloud); beside them from t3 of the page. */}
      {open && !d.group && (
        <p className={`${muted} print:hidden`}>{`Golongan produk ini belum dipilih saat masuk antrean${d.checks_needed.length < 7 ? ", tetapi nomor izin edarnya nomor kosmetik, jadi cek resep tidak ditanyakan" : d.prescription ? "" : ", jadi semua cek obat ditanyakan"}. `}<Link href="/stok/golongan" className="font-medium text-primary no-underline hover:underline">Buka Golongan Produk</Link></p>
      )}
      {open && !d.use_open && <LabelPrint d={d} head={r.label} storage={r.storage} opened={r.opened} />}
      <div className="@container min-w-0 print:hidden">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t3/page:grid-cols-[minmax(0,1fr)_22em] @t5/page:grid-cols-[minmax(0,1fr)_26em]">
          <div className="grid min-w-0 gap-4 @t2/page:@max-t3/page:grid-cols-2 @t2/page:@max-t3/page:[&>:last-child:nth-child(odd)]:col-span-2 @t3/page:col-start-2 @t3/page:row-start-1">
            {open && hasVisit && <Suspense fallback={<MedicinesLoading />}><CurrentMedicines visit={d.patient.visit_id} patient={d.patient.patient_id} /></Suspense>}
            {patient.length > 0 && (
              <section aria-label="Pasien" className={card}>
                <h2 className={h2}>Pasien</h2>
                <dl className="m-0 grid min-w-0 gap-1 text-sm">
                  {patient.map(([k, v]) => (
                    <div key={k} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="tabular m-0 font-medium [overflow-wrap:anywhere]">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
          </div>
          <div className="grid min-w-0 gap-4 @t3/page:col-start-1 @t3/page:row-start-1">
            <section aria-label="Etiket" className={card}>
              <h2 className={h2}>{`${d.item.name} · ${amount(Number(d.quantity), d.item.unit)}`}</h2>
              {d.class && <p className={`${muted} print:hidden`}>{`${CLASS_LABEL[d.class]}, dari nomor izin edarnya.`}</p>}
              {d.external_use && <p className="m-0 text-sm font-medium text-primary">Etiket biru: obat luar, tidak untuk diminum</p>}
              {d.use_own && !d.external_use && <p className="m-0 text-sm font-medium">Diminum</p>}
              {/* 0557: said by the doctor on the prescription, else here; a cosmetic is never asked */}
              {open && (d.use_open || d.use_own) && r.ctx.r === "pharmacist" && <UseForm ctx={r.ctx} dispensing={d.id} answer={d.use_open ? null : d.external_use} />}
              {open && d.label && !d.use_open && (d.label.kind === "external_use") !== d.external_use && (
                <p role="status" className="m-0 text-sm font-medium text-warning print:hidden [overflow-wrap:anywhere]">{d.external_use ? "Etiket yang sudah dicetak belum memuat OBAT LUAR. Cetak ulang dan ganti yang lama." : "Etiket yang sudah dicetak masih memuat OBAT LUAR. Cetak ulang dan ganti yang lama."}</p>
              )}
              {d.prescription && <p className="m-0 [overflow-wrap:anywhere]">{d.prescription.signa}</p>}
              {/* P17: a compounded medicine carries its own use-by date and storage on the label */}
              {d.compounding && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`Pakai sebelum ${date(d.compounding.use_by)}. ${STORE_LABEL[d.compounding.storage]}.`}</p>}
              {!d.compounding && r.opened && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`${openedText(r.opened)}. Sampaikan ke pasien.`}</p>}
              {!d.compounding && r.storage && r.storage !== "ruang" && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{`Simpan: ${STORE_LABEL[r.storage]}.`}</p>}
              {d.part > 1 && <p className={`${muted} print:hidden`}>{`Penyerahan ke-${d.part} dari tagihan yang sama.`}</p>}
              {batches.length > 0 && (
                <p className={muted}>{`${d.state === "handed" ? "Batch" : "Batch disarankan (kedaluwarsa terdekat)"}: ${batchText(batches, d.item.unit)}`}</p>
              )}
              {open && cosmetic && batches.length > 0 && <p className={`${muted} print:hidden`}>{`Beri tahu saat menyerahkan: kedaluwarsa ${[...new Set(batches.map((b) => date(b.expiry)))].join(" dan ")}.`}</p>}
              {short && <p className={`${muted} print:hidden`}>{endsBeforeUsedText(d.supply_days)}</p>}
              {open && d.compounding_old && <p className="m-0 text-sm font-medium text-warning print:hidden [overflow-wrap:anywhere]">Racikan yang sudah dibuat tidak boleh diserahkan lagi: lewat batas waktunya atau tidak cukup lama tahannya. Pisahkan untuk dimusnahkan, lalu buat yang baru.</p>}
              {d.blocker === "not_compounded" && open && <Link href={`/apotek/serahkan/${d.id}/racik`} className={cn(buttonVariants({ variant: "default" }), "justify-self-start no-underline print:hidden")}>Pilih atau Buat Racikan</Link>}
              {/* the label is stuck on before the seven checks, so its button stands above them */}
              {d.state === "prepared" && !d.use_open && <LabelForm ctx={r.ctx} dispensing={d.id} external={d.external_use} printed={d.label?.print_count ?? 0} all={r.others.length + 1} />}
              {d.label && <p className={`${muted} print:hidden`}>{`Etiket dicetak ${d.label.print_count}× · terakhir ${when(d.label.last_printed_at)}`}</p>}
              {d.state === "queued" && (d.blocker === null || d.blocker === "stock_unavailable") && (
                <div className="border-t border-border pt-4 print:hidden">
                  <PrepareForm ctx={r.ctx} dispensing={d.id} name={d.item.name} depots={r.depots} depot={d.depot?.id ?? null} main={d.prescription ? "Siapkan Obat" : "Siapkan Produk"} />
                </div>
              )}
            </section>
            {/* What the doctor wrote and how long it lasts, beside each other where there is room. */}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 empty:hidden @t5/page:grid-cols-2 [&>:only-child]:col-span-full">
            {d.prescription && (
              <section aria-label="Resep" className={`${card} print:hidden`}>
                <h2 className={h2}>Resep</h2>
                <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Penulis resep: ${d.prescription.prescriber}${d.prescription.is_acute ? " · resep akut" : ""}`}</p>
                <p className={muted}>{d.prescription.signed_at ? `Ditandatangani ${when(d.prescription.signed_at)} · berlaku sampai ${when(d.prescription.valid_until!)}` : "Belum ditandatangani"}</p>
                {(d.prescription.repeats > 0 || Number(d.prescription.handed) > 0) && <p className={muted}>{[d.prescription.repeats > 0 && `Boleh ditebus ulang ${d.prescription.repeats} kali`, Number(d.prescription.handed) > 0 && `sudah diserahkan ${amount(Number(d.prescription.handed), d.item.unit)}`].filter(Boolean).join(", ")}</p>}
                {(d.prescription.repeats > 0 || Number(d.quantity) < Number(d.prescription.quantity)) && <Link href={`/apotek/resep/${d.prescription.item_id}`} className="inline-flex min-h-[var(--target)] items-center justify-self-start font-medium text-primary no-underline hover:underline">Lihat sisa dan ulangannya</Link>}
                {d.prescription.signed_at && r.ctx.r === "pharmacist" && <Link href={`/apotek/serahkan/${d.id}/salinan`} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>Cetak Salinan Resep</Link>}
                {d.prescription.kfa_code && <p className={muted}>{`Kode KFA ${d.prescription.kfa_code}`}</p>}
              </section>
            )}
            {open && !cosmetic && d.group !== "device" && d.supply_days !== undefined && (
              <section aria-label="Lama pakai" className={`${card} print:hidden`}>
                <h2 className={h2}>Lama Pakai</h2>
                <DaysForm ctx={r.ctx} dispensing={d.id} days={d.supply_days} needed={d.days_needed} prescribed={!!d.prescription} />
              </section>
            )}
            </div>
            {d.compounding && <section aria-label="Racikan" className={`${card} print:hidden`}><h2 className={h2}>Racikan</h2><Compounded tz={tz} c={d.compounding} unit={d.item.unit} /></section>}
            {open && d.declined && (
              <section aria-label="Tidak diambil" className={`${card} print:hidden`}>
                <h2 className={h2}>Tidak Diambil</h2>
                <SettleDeclineForm ctx={r.ctx} dispensing={d.id} units={d.declined.units} total={Number(d.quantity)} unit={d.item.unit} prescribed={!!d.prescription} />
              </section>
            )}
            {d.release && d.state !== "cancelled" && <p className={`${muted} print:hidden`}>{d.release === "safety" ? "Diizinkan diserahkan sebelum dibayar, untuk keselamatan pasien." : "Gratis untuk pasien: untuk menangani keluhan atau insiden."}</p>}
            {/* P3 (0328): a medicine leaves by a pharmacist with a SIPA of this branch; before the clinic's start date it is only said. */}
            {open && d.sipa && (
              <p role="status" className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere] print:hidden">{d.sipa_stops ? RX_REASON[d.sipa === "own" ? "sipa_missing" : "no_pharmacist_here"] : "Nomor SIPA Anda untuk cabang ini belum tercatat atau sudah lewat. Lengkapi di Staf sebelum aturan golongan produk berlaku: setelah itu obat hanya diserahkan apoteker dengan SIPA berlaku."}</p>
            )}
            {d.state === "prepared" && (
              <section aria-label="Penyerahan" className={`${card} print:hidden`}>
                {readyTogether >= 2 && (
                  <Link href={`/apotek/serahkan/${d.id}/semua`} prefetch={false} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>
                    {`Serahkan Semua yang Siap (${readyTogether})`}
                  </Link>
                )}
                <HandOverForm ctx={r.ctx} dispensing={d.id} blocked={d.blocker && BLOCKER_LABEL[d.blocker]} needed={d.checks_needed} parcel={d.parcel} />
              </section>
            )}
            {d.state === "handed" && d.checks && (
              <section aria-label="Penyerahan tercatat" className={`${card} print:hidden`}>
                <h2 className={h2}>Penyerahan tercatat</h2>
                <p className={muted}>{`Diserahkan ${when(d.handed_at!)} oleh ${d.handed_by ?? "apoteker"}`}</p>
                {d.receiver && <p className={muted}>{`Diterima oleh ${d.receiver.name} (${RELATION_LABEL[d.receiver.relation].toLowerCase()})${d.receiver.reference ? `, nomor resi ${d.receiver.reference}` : ""}`}</p>}
                {d.receiver?.relation === "kurir" && <CopyText name="kabar pengiriman" label="Salin Kabar untuk Pasien" text={parcelText({ patient: d.patient.name, branch: r.label.branch, courier: d.receiver.name, reference: d.receiver.reference ?? null })} />}
                <ul className="m-0 grid list-none gap-1 p-0">
                  {(Object.keys(CHECK_LABEL) as (keyof typeof CHECK_LABEL)[]).filter((c) => d.checks![c] !== undefined).map((c) => <li key={c}>{`${d.checks![c] ? "✓" : "✗"} ${CHECK_LABEL[c]}`}</li>)}
                </ul>
                {d.exception_note && <p className="m-0 [overflow-wrap:anywhere]">{`Pengecualian: ${d.exception_note}`}</p>}
              </section>
            )}
            {d.state === "cancelled" && <p className={muted}>{`Dibatalkan: ${d.cancel_reason}`}</p>}
            {d.splits?.length > 0 && <p className={`${muted} print:hidden`}>{`Dibagi: ${d.splits.map((x) => `${amount(Number(x.now), d.item.unit)} dari ${amount(Number(x.before), d.item.unit)} pada ${when(x.at)}`).join("; ")}.${d.prescription ? " Ingatkan pasien untuk mengambil sisanya. Antibiotik harus dihabiskan." : ""}`}</p>}
            {(r.others.length > 0 || d.state === "handed") && (
              <section aria-label="Barang lain pasien ini" className={`${card} print:hidden`}>
                <h2 className={h2}>Barang lain pasien ini</h2>
                {r.others.length === 0 ? <p className={muted}>Tidak ada lagi yang menunggu untuk pasien ini.</p> : (
                  <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                    {r.others.map((x) => (
                      <li key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                        <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{`${x.item.name} · ${amount(Number(x.quantity), x.item.unit)}`}<span className="block text-xs text-muted-foreground">{x.blocker ? BLOCKER_LABEL[x.blocker] : STATE_LABEL[x.state]}</span></span>
                        <Link href={`/apotek/serahkan/${x.id}`} prefetch={false} aria-label={`Buka ${x.item.name}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{x.state === "prepared" && !x.blocker ? "Serahkan" : "Buka"}</Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            <section aria-label="Pilihan lain" className={`${card} print:hidden has-[>div:empty]:hidden`}>
            <h2 className={h2}>Pilihan lain</h2>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              {split && <SplitForm ctx={r.ctx} dispensing={d.id} name={d.item.name} total={Number(d.quantity)} unit={d.item.unit} paid={d.blocker !== "not_billed" && d.blocker !== "prescription_unsigned"} />}
              {d.state === "queued" && !d.use_open && <LabelForm ctx={r.ctx} dispensing={d.id} external={d.external_use} printed={d.label?.print_count ?? 0} all={r.others.length + 1} />}
              {hasVisit && <Link href={`/keluhan/baru?visit=${d.patient.visit_id}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Laporkan Keluhan</Link>}
              {r.release && <ReleaseForm ctx={r.ctx} dispensing={d.id} name={d.item.name} cases={cases} />}
              {open && <CancelForm ctx={r.ctx} dispensing={d.id} />}
            </div>
            </section>
          </div>
        </div>
      </div>
    </Announcer>
  );
}

export default function RincianPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Serahkan", href: "/apotek/serahkan" }} /><LoadingList rows={4} /></>}>
        <Body params={params} />
      </Suspense>
    </main>
  );
}
