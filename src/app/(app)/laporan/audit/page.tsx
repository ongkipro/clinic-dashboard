// Laporan Audit page (19 §2.13, UX-53; Auditor & Owner).
// Reuses the exact Audit Internal core reader (zero duplication, zero patient identity).
// HYG-AUDIT-1: the approvals list and the export have no auditor reader yet (an R3 definer), so their permanent "Belum tersedia" cards
// are not rendered; the rows use the shared ReportTable (cards below 700 px, a focusable table region above).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { KpiRow, ListPage, ReportTable } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { todayJakarta } from "../../audit/internal/data";
import { rp, STOCK_COUNT_WINDOW_NOTE } from "../../audit/internal/labels";
import { loadAuditInternalPage } from "../../audit/internal/server";
import { day } from "../../keuangan/kewajiban/labels";
import { FormDateRangePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";

export const metadata: Metadata = { title: "Laporan Audit — Clinic Dashboard" };
const TITLE = "Laporan Audit";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";

async function Body({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const res = await loadAuditInternalPage(await searchParams);
  if (res.kind === "redirect") redirect(res.to);
  if (res.kind === "not-found") notFound();
  if (res.kind === "forbidden") {
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "laporan audit" }} />;
  }

  const d = res.data;
  const today = todayJakarta();
  const discountSum = d.totals.manualDiscountTotal;
  const voidSum = d.totals.voidTotal;
  const refundSum = d.totals.paidRefundTotal;
  const writeOffSum = d.totals.writeOffTotal;
  const cashVarSum = d.totals.cashVarianceTotal;

  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      <form
        method="get"
        action="/laporan/audit"
        aria-label="Filter periode laporan audit"
        className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs @min-[44em]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] @min-[44em]:items-end"
      >
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
          Periode
          <FormDateRangePicker defaultFrom={d.from} defaultTo={d.to} max={today} />
        </label>
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
          Cabang
          <FormSelect name="cabang" defaultValue={d.branchId ?? ""}>
            <option value="">Semua Cabang</option>
            {d.branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </FormSelect>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-[var(--target)] cursor-pointer items-center justify-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground shadow-xs hover:bg-secondary-pressed"
        >
          Terapkan
        </button>
      </form>

      <KpiRow
        items={[
          { label: "Diskon manual", value: String(d.manualDiscounts.length), basis: `Nilai ${rp(discountSum)}` },
          { label: "Tagihan dibatalkan", value: String(d.voids.length), basis: `Nilai ${rp(voidSum)}` },
          { label: "Refund", value: String(d.refunds.length), basis: `Nilai ${rp(refundSum)}` },
          { label: "Hapus buku piutang", value: String(d.writeOffs.length), basis: `Nilai ${rp(writeOffSum)}` },
        ]}
      />

      {/* the four tiles above already carry those counts and values: the table holds the variances (the stock count keeps its own window) */}
      <section aria-labelledby="h-ringkasan-audit" className={panel}>
        <h2 id="h-ringkasan-audit" className="m-0 text-base font-semibold text-foreground">
          {`Rekap audit · ${d.from === d.to ? day(d.from) : `${day(d.from)} – ${day(d.to)}`}`}
        </h2>
        <ReportTable
          caption="Selisih pada periode"
          columns={[{ id: "kategori", label: "Kategori" }, { id: "jumlah", label: "Jumlah", numeric: true }, { id: "nilai", label: "Nilai", numeric: true }]}
          rows={[
            { kategori: "Selisih kas shift", jumlah: String(d.cashVariances.length), nilai: rp(cashVarSum) },
            { kategori: `Selisih hitung stok (${STOCK_COUNT_WINDOW_NOTE.toLowerCase()})`, jumlah: String(d.stockVariances.length), nilai: "—" },
          ]}
        />
        <ul className="m-0 grid list-none gap-1 p-0 text-sm">
          <li>
            <Link href={`/audit/internal?${new URLSearchParams({ dari: d.from, sampai: d.to, ...(d.branchId ? { cabang: d.branchId } : {}) })}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Audit Internal</Link>
            <span className="text-muted-foreground"> — rincian per transaksi</span>
          </li>
          <li>
            <Link href="/audit" className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Log Audit</Link>
            <span className="text-muted-foreground"> — riwayat perubahan data</span>
          </li>
        </ul>
      </section>
    </ListPage>
  );
}

export default function LaporanAuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    // @container: the filter and grids below size by this page's own width (their @min-[..] classes had no container ancestor, so the
    // filter stayed a stacked three-row phone layout at 1440, V3)
    <main className="@container mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
