// Harga Cabang item (UX-25, PR-42, T-035): one table of the branches with the price today and the next scheduled change, and one
// of the history; the Owner sets a price (or back to normal) from a date in the branch's timezone and
// cancels a scheduled change. Other roles read only. Not found for a material, another tenant's item
// or an item without an active version.
import type { Metadata } from "next";
import { SquareArrowOutUpRight } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../../components/templates/data-table";
import { DetailPage, type DetailPageProps } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge, type StatusTone } from "../../../../../components/ui/status-badge";
import type { PriceBranch, PriceRow } from "../../../../../modules/catalog/prices/prices";
import { ZONE } from "../../../hari-ini/labels";
import { KIND_LABEL, rupiah } from "../../labels";
import { KIND_ICON, RefusedPage } from "../../page-parts";
import { loadItemPrices } from "../data";
import { CancelScheduled, PriceForm } from "../forms";

export const metadata: Metadata = { title: "Harga Cabang" };
const when = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(d);
const today = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());

async function Body({ params }: { params: Promise<{ item: string }> }) {
  const { item: id } = await params;
  const p = await loadItemPrices(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Harga Cabang" object="harga cabang" page="/katalog" />;
  if (p.kind === "not-found") notFound();
  const now = new Date();
  const branchOf = (id: string) => p.branches.find((b) => b.id === id)!;
  const zone = (b: PriceBranch) => ZONE[b.timezone] ?? b.timezone;
  const priceText = (price: number | null) => (price === null ? "kembali ke harga normal" : rupiah(price));
  const history = p.rows.filter((r) => p.branches.some((b) => b.id === r.branchId));
  const scheduled = (r: PriceRow) => r.state === "active" && r.effectiveFrom > now;
  const past = (r: PriceRow) => history.some((x) => x.branchId === r.branchId && x.state === "active" && x.effectiveFrom <= now && x.effectiveFrom > r.effectiveFrom);
  const stateOf = (r: PriceRow): { tone: StatusTone; label: string } => (r.state === "cancelled" ? { tone: "neutral", label: "Dibatalkan" }
    : scheduled(r) ? { tone: "warning", label: "Terjadwal" } : past(r) ? { tone: "neutral", label: "Selesai" } : { tone: "success", label: "Berlaku" });
  const sections: DetailPageProps["sections"] = [{
    id: "cabang", label: "Harga per cabang", content: (
      <DataTable caption="Harga per cabang" rows={p.summary} rowKey={(s) => s.branchId} columns={[
        { id: "cabang", label: "Cabang", cell: (s) => <span className="font-medium">{branchOf(s.branchId).name}</span> },
        { id: "harga", label: "Harga hari ini", numeric: true, cell: (s) => <span className="font-semibold">{rupiah(s.now)}</span> },
        { id: "jenis", label: "Jenis harga", cell: (s) => (s.overridden ? "Harga khusus" : "Harga normal") },
        { id: "berikutnya", label: "Perubahan berikutnya", fill: true, cell: (s) => {
          const b = branchOf(s.branchId);
          return s.next ? `Mulai ${when(s.next.effectiveFrom, b.timezone)} ${zone(b)}: ${priceText(s.next.price)}` : "Tidak ada";
        } },
      ]} />
    ),
  }];
  if (p.canEdit && p.branches.length > 0) {
    sections.push({
      id: "atur",
      label: "Atur harga cabang",
      content: <PriceForm ctx={p.ctx} itemId={p.item.itemId} branches={p.branches} today={Object.fromEntries(p.branches.map((b) => [b.id, today(b.timezone)]))} />,
    });
  }
  if (history.length > 0) {
    const canCancel = p.canEdit && history.some(scheduled);
    const columns: [DataColumn<PriceRow>, ...DataColumn<PriceRow>[]] = [
      { id: "cabang", label: "Cabang", cell: (r) => <span className="font-medium">{branchOf(r.branchId).name}</span> },
      { id: "harga", label: "Harga", numeric: true, cell: (r) => (r.price === null ? "Harga normal" : rupiah(r.price)) },
      { id: "mulai", label: "Berlaku mulai", cell: (r) => `${when(r.effectiveFrom, branchOf(r.branchId).timezone)} ${zone(branchOf(r.branchId))}` },
      { id: "alasan", label: "Alasan", cell: (r) => <span className="[overflow-wrap:anywhere]">{r.reason}</span> },
      { id: "status", label: "Status", cell: (r) => (
        <span className="inline-grid justify-items-start gap-0.5">
          <StatusBadge tone={stateOf(r).tone}>{stateOf(r).label}</StatusBadge>
          {r.cancelledAt && <span className="text-xs text-muted-foreground">{when(r.cancelledAt, branchOf(r.branchId).timezone)}</span>}
        </span>
      ) },
    ];
    if (canCancel) columns.push({ id: "aksi", label: "Aksi", cell: (r) => {
      const b = branchOf(r.branchId);
      return scheduled(r) ? <CancelScheduled ctx={p.ctx} itemId={p.item.itemId} id={r.id} label={`${b.name}: ${r.price === null ? "harga normal" : rupiah(r.price)} mulai ${when(r.effectiveFrom, b.timezone)}`} /> : null;
    } });
    sections.push({ id: "riwayat", label: "Riwayat harga", content: <DataTable caption="Riwayat harga" rows={history} rowKey={(r) => r.id} columns={columns} /> });
  }
  const service = p.item.kind === "service" && p.opensServices;
  return (
    <DetailPage
      back={{ label: "Harga Cabang", href: "/katalog/harga-cabang" }}
      title={p.item.name}
      avatar={KIND_ICON[p.item.kind]}
      subtitle={`${KIND_LABEL[p.item.kind]} · ${p.item.code} · harga normal ${rupiah(p.item.normalPrice)}`}
      // Review r1 (Argon, P3): Master Layanan only for the roles that open it; everyone else goes to Katalog.
      secondary={[{ icon: <SquareArrowOutUpRight />, ...(service ? { label: "Buka di Master Layanan", href: `/layanan/${p.item.itemId}` } : { label: "Buka item di Katalog", href: `/katalog/${p.item.itemId}` }) }]}
      sections={p.branches.length ? sections : [{ id: "kosong", label: "Cabang", content: <p className="m-0">Belum ada cabang.</p> }]}
    >
      {!p.canEdit && <p className="m-0 text-sm text-muted-foreground">Harga cabang hanya dapat diubah oleh Owner.</p>}
    </DetailPage>
  );
}

export default function Page({ params }: { params: Promise<{ item: string }> }) {
  return (
    <Suspense fallback={<LoadingList label="Memuat harga cabang" record />}>
      <Body params={params} />
    </Suspense>
  );
}
