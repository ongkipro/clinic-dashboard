// Laporan Audit page (19 §2.13, UX-53; Auditor & Owner).
// Reuses the exact Audit Internal core reader (zero duplication, zero patient identity).
// HYG-AUDIT-1: the approvals list and the export have no auditor reader yet (an R3 definer), so their permanent "Belum tersedia" cards
// are not rendered. One table for the period; the stock count has its own line because its reader looks back 60 days at most.
import { History, SearchCheck } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, ReportTable } from "../../../../components/templates/templates";
import { READ_LIMIT, todayJakarta, UUID } from "../../audit/internal/data";
import { rp } from "../../audit/internal/labels";
import { loadAuditInternalPage } from "../../audit/internal/server";
import { day } from "../../keuangan/kewajiban/labels";
import { ReportFilter } from "../_components/report-filter";
import { BACK, REPORT_NOTE } from "../notes";

export const metadata: Metadata = { title: "Laporan Audit — Clinic Dashboard" };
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
        toolbar={<ReportFilter path="/laporan/audit" from={`${t.slice(0, 8)}01`} to={t} max={t} branchId={branchId} />} />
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
  const cashVarSum = d.totals.cashVarianceTotal;

  return (
    <ListPage
      as="section"
      title={TITLE}
      back={BACK}
      subtitle={`${REPORT_NOTE["laporan-audit"]}.`}
      state={{ kind: "rows" }}
      secondary={[
        { label: "Audit Internal", icon: <SearchCheck aria-hidden="true" />, href: `/audit/internal?${new URLSearchParams({ dari: d.from, sampai: d.to, ...(d.branchId ? { cabang: d.branchId } : {}) })}` },
        { label: "Log Audit", icon: <History aria-hidden="true" />, href: "/audit" },
      ]}
      toolbar={<ReportFilter path="/laporan/audit" from={d.from} to={d.to} max={todayJakarta()} branches={d.branches} branchId={d.branchId} keep={{ dari: d.from, sampai: d.to }}
        note={`Periode ${d.from === d.to ? day(d.from) : `${day(d.from)} – ${day(d.to)}`}`} />}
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
            { kategori: "Refund", jumlah: jumlah(d.refunds, (r) => !r.payout), nilai: rp(refundSum) },
            ...(d.refunds.some((r) => r.payout) || d.totals.payoutTotal !== 0 ? [{ kategori: "Saldo dicairkan", jumlah: jumlah(d.refunds, (r) => r.payout), nilai: rp(d.totals.payoutTotal) }] : []),
            { kategori: "Hapus buku piutang", jumlah: jumlah(d.writeOffs), nilai: rp(writeOffSum) },
            { kategori: "Selisih kas shift", jumlah: jumlah(d.cashVariances), nilai: rp(cashVarSum) },
          ]}
        />
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">Jumlah diskon dan refund termasuk yang ditolak atau belum disetujui. Nilainya hanya dari diskon pada tagihan yang berlaku dan refund yang sudah dibayar.</p>
      </section>
      <section aria-labelledby="h-selisih-stok" className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-[var(--radius-group)] border border-border bg-card p-4">
        <div className="grid min-w-0 flex-[1_1_16rem] gap-0.5">
          <h2 id="h-selisih-stok" className="m-0 text-base font-semibold text-foreground">Selisih hitung stok</h2>
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Hitung stok pada periode ini, termasuk yang belum diterapkan, paling lama 60 hari terakhir.</p>
        </div>
        <p className="m-0 text-sm font-medium tabular-nums">{d.stockVariances.length === 0 ? "Tidak ada" : `${d.stockVariances.length} batch`}</p>
      </section>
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
