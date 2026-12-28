// Laporan Audit page (19 §2.13, UX-53; Auditor & Owner).
// Reuses the exact Audit Internal core reader (zero duplication, zero patient identity).
// HYG-AUDIT-1: the approvals list and the export have no auditor reader yet (an R3 definer), so their permanent "Belum tersedia" cards
// are not rendered. One table for the period; the stock count has its own line because its reader looks back 60 days at most.
import { cn } from "cn";
import { History } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, ReportTable } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { READ_LIMIT, todayJakarta, UUID } from "../../audit/internal/data";
import { overShort, rp } from "../../audit/internal/labels";
import { loadAuditInternalPage } from "../../audit/internal/server";
import { day } from "../../keuangan/kewajiban/labels";
import { ReportFilter } from "../_components/report-filter";
import { BACK, REPORT_NOTE } from "../notes";

export const metadata: Metadata = { title: "Laporan Audit" };
const TITLE = "Laporan Audit";
// The reader lists at most READ_LIMIT rows of a kind; the values are totals without that limit.
const jumlah = <T,>(rows: readonly T[], of: (r: T) => boolean = () => true) => `${rows.filter(of).length}${rows.length === READ_LIMIT ? " atau lebih" : ""}`;

async function Body({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const res = await loadAuditInternalPage(sp);
  if (res.kind === "redirect") redirect(res.to);
  // The picker offers a range of more than a year, which the reader refuses: the filter stays, back on this month, with the limit.
  if (res.kind === "not-found" && res.badPeriod) {
    const t = todayJakarta();
    const branchId = typeof sp.cabang === "string" && UUID.test(sp.cabang) ? sp.cabang : null;
    return (
      <ListPage as="section" title={TITLE} back={BACK}
        state={{ kind: "filtered-empty", message: "Periode ini tidak dapat dipakai. Pilih paling lama 366 hari, sampai hari ini.", clearHref: "/laporan/audit" }}
        toolbar={<ReportFilter path="/laporan/audit" from={`${t.slice(0, 8)}01`} to={t} max={t} branchId={branchId} refused />} />
    );
  }
  if (res.kind === "not-found") notFound();
  if (res.kind === "forbidden") {
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "laporan audit", page: "/laporan/audit" }} />;
  }

  const d = res.data;
  const discountSum = d.totals.manualDiscountTotal;
  const voidSum = d.totals.voidTotal;
  const refundSum = d.totals.paidRefundTotal;
  const writeOffSum = d.totals.writeOffTotal;
  const paidOut = d.refunds.some((r) => r.payout) || d.totals.payoutTotal !== 0; // balance paid out in cash: only then is it a row, and a word of the note

  // the amount holds paid refunds only, so the count says how many of them are
  const asked = (payout: boolean) => { const all = d.refunds.filter((r) => r.payout === payout), paid = all.filter((r) => r.state === "paid").length; return `${jumlah(d.refunds, (r) => r.payout === payout)}${paid < all.length ? ` (${paid} dibayar)` : ""}`; };
  const internal = `/audit/internal?${new URLSearchParams({ dari: d.from, sampai: d.to, ...(d.branchId ? { cabang: d.branchId } : {}) })}`;
  const side = "grid min-w-0 content-start gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 @t3/page:p-6";
  return (
    <ListPage
      as="section"
      title={TITLE}
      back={BACK}
      subtitle={`${REPORT_NOTE["laporan-audit"]}.`}
      state={{ kind: "rows" }}
      secondary={[
        { label: "Log Audit", icon: <History aria-hidden="true" />, href: "/audit" },
      ]}
      toolbar={<ReportFilter path="/laporan/audit" from={d.from} to={d.to} max={todayJakarta()} branches={d.branches} branchId={d.branchId} keep={{ dari: d.from, sampai: d.to }}
        note={<span className="hidden print:inline">{`Periode ${d.from === d.to ? day(d.from) : `${day(d.from)} – ${day(d.to)}`}`}</span>} />}
    >
      {/* from t4 the stock count stands beside the table */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,8fr)_minmax(0,4fr)]">
      <section aria-labelledby="h-ringkasan-audit" data-slot="list-card" className="grid min-w-0 gap-3 @t3/page:[&_th:first-child]:w-[30%] @t3/page:[&_th:nth-child(2)]:w-[26%]">
        <h2 id="h-ringkasan-audit" className="m-0 text-base font-semibold text-foreground">Yang perlu diperiksa</h2>
        <ReportTable
          caption="Yang perlu diperiksa pada periode ini"
          columns={[{ id: "kategori", label: "Kategori" }, { id: "jumlah", label: "Jumlah", numeric: true }, { id: "nilai", label: "Nilai", numeric: true }]}
          rows={[
            { kategori: "Diskon manual", jumlah: String(d.manualDiscounts.length), nilai: rp(discountSum) },
            { kategori: "Tagihan dibatalkan", jumlah: jumlah(d.voids), nilai: rp(voidSum) },
            { kategori: "Refund", jumlah: asked(false), nilai: rp(refundSum) },
            ...(paidOut ? [{ kategori: "Saldo dicairkan", jumlah: asked(true), nilai: rp(d.totals.payoutTotal) }] : []),
            { kategori: "Hapus buku piutang", jumlah: jumlah(d.writeOffs), nilai: rp(writeOffSum) },
            { kategori: "Selisih kas shift", jumlah: jumlah(d.cashVariances, (c) => !c.replaced), nilai: overShort(d.totals.cash) },
          ]}
        />
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">{paidOut ? "Jumlah diskon, refund, dan pencairan saldo" : "Jumlah diskon dan refund"} termasuk yang ditolak atau belum disetujui. Nilainya hanya dari diskon pada tagihan yang berlaku dan uang yang sudah dibayar.</p>
      </section>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t2/page:@max-t4/page:grid-cols-2">
        <section aria-labelledby="h-selisih-stok" className={side}>
          <h2 id="h-selisih-stok" className="m-0 text-base font-semibold text-foreground">Selisih hitung stok</h2>
          <p className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums text-foreground">{d.stockVariances.length === 0 ? "Tidak ada" : `${d.stockVariances.length} batch`}</p>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Hitung stok pada periode ini, termasuk yang belum diterapkan, paling lama 60 hari terakhir.</p>
        </section>
        <section aria-labelledby="h-rincian" className={side}>
          <h2 id="h-rincian" className="m-0 text-base font-semibold text-foreground">Lihat satu per satu</h2>
          <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">Siapa, kapan, dan alasannya ada di Audit Internal, untuk periode yang sama.</p>
          <Link href={internal} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}>Buka Audit Internal</Link>
        </section>
      </div>
      </div>
    </ListPage>
  );
}

export default function LaporanAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
