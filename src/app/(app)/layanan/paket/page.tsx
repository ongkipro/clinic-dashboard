// Templat Paket (19 §2.8, UX-25 ▸ Paket; HYG-NAV-2): every active package template — price, validity, minimum DP, instalments, contents
// (service × sessions), family sharing — for Admin Pusat and Owner. A new version is made in Katalog, contents in Isi Paket; the owner
// switches family sharing here. Compact: one card per template; regular: two columns.
import type { Metadata } from "next";
import { ListChecks, Pencil, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { ListPage } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { Facts } from "../../../../components/templates/facts";
import { RefusedPage } from "../../katalog/page-parts";
import { loadPaket } from "./data";
import { TooShort } from "./too-short";
import { SaleForm, SharingForm } from "./forms";
import { packageTerms } from "../../../../modules/packages/terms";
import { minDp, rupiah, sessions, sharingLabel } from "./model";

export const metadata: Metadata = { title: "Templat Paket" };
const dayFmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });

async function Body() {
  const p = await loadPaket();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <RefusedPage title="Templat Paket" object="templat paket" page="/layanan/paket" role={p.role} />;
  const none = p.templates.length === 0;
  return (
    <ListPage noun="paket"
      title="Templat Paket"
      subtitle="Paket yang dijual klinik: isi sesi, masa berlaku, dan harganya."
      primaryAction={none ? undefined : { label: "Buat Paket", href: "/katalog/baru?jenis=package", icon: <Plus /> }}
      state={none ? { kind: "empty", art: <RakKosongScene />, message: "Belum ada paket aktif.", action: "Buat Paket", actionHref: "/katalog/baru?jenis=package" } : { kind: "rows" }}
    >
      <ul aria-label="Templat paket" className="m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] gap-4 p-0 @t2/page:grid-cols-2 @t5/page:grid-cols-3">
        {p.templates.map((t) => {
          const terms = packageTerms(t.row, p.defaults);
          const dp = minDp(t.row.normalPrice, terms.dpPct);
          const rows = t.contents?.rows ?? [];
          return (
            <li key={t.row.itemId} data-package={t.row.itemId} className="@container flex min-w-0 flex-col gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[700px]:p-[24px]">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
                  <h2 className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{t.row.name}</h2>
                  <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{t.row.code}</p>
                </div>
                <span className="tabular text-base font-semibold">{rupiah(t.row.normalPrice)}</span>
              </div>
              {t.stopped && (
                <div className="grid min-w-0 gap-1">
                  <StatusBadge tone="locked" className="justify-self-start">Tidak dijual</StatusBadge>
                  <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {t.stopped.since && t.stopped.by_name && t.stopped.reason
                      ? `Dihentikan ${dayFmt.format(new Date(t.stopped.since))} oleh ${t.stopped.by_name}: ${t.stopped.reason}`
                      : "Paket ini tidak dijual."}
                  </p>
                </div>
              )}
              {t.contents === null ? <p className="m-0 text-sm text-muted-foreground">Isi paket tidak dapat dibaca.</p> : rows.length === 0
                ? <StatusBadge tone="warning" className="self-start">Isi paket belum diatur</StatusBadge>
                : (
                  <div className="grid min-w-0 gap-2">
                    <ol aria-label={`Isi ${t.row.name}`} className="m-0 grid list-none divide-y divide-border rounded-md border border-border p-0">
                      {rows.map((r) => <li key={r.seq} className="flex min-w-0 justify-between gap-2 px-3 py-2 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">{r.service ?? "Layanan"}</span><span className="tabular shrink-0 whitespace-nowrap font-medium">× {r.count}</span></li>)}
                      {t.contents.products.map((r) => <li key={r.item_id} className="flex min-w-0 justify-between gap-2 px-3 py-2 text-sm"><span className="min-w-0 [overflow-wrap:anywhere]">{r.name ?? "Produk"}</span><span className="tabular shrink-0 whitespace-nowrap font-medium">{r.quantity} produk</span></li>)}
                    </ol>
                    <p className="m-0 flex min-h-6 flex-wrap items-center gap-2 text-sm text-muted-foreground">Total {sessions(rows)} sesi{t.contents.products.length > 0 && " dan produk"}{t.contents.sold && <StatusBadge tone="locked">Isi terkunci (sudah terjual)</StatusBadge>}</p>
                  </div>
                )}
              <TooShort rows={rows} gaps={p.gaps} validity={terms.days} />
              <Facts rows={[
                ["Masa berlaku", terms.validity],
                ["DP minimal", dp === null ? "Tidak ada" : `${rupiah(dp)} (${terms.dpPct}%)${terms.dpRule}`],
                ["Cicilan", terms.instalments],
                // Only the Owner reads the sharing switch: left out for the others rather than shown as a dash.
                ...(t.sharing ? [["Berbagi keluarga", sharingLabel(t.sharing)] as [string, string]] : []),
              ]} />
              <div className="mt-auto flex min-w-0 flex-wrap items-start gap-2 border-t border-border pt-4">
                <Button asChild variant="outline" size="sm"><Link href={`/katalog/${t.row.itemId}`} className="no-underline"><Pencil />Ubah di Katalog</Link></Button>
                <Button asChild variant={t.contents && rows.length === 0 ? "default" : "outline"} size="sm"><Link href={`/kasir/paket-saldo/isi-paket?versi=${t.row.versionId}`} className="no-underline"><ListChecks />{t.contents?.sold ? "Lihat Isi Paket" : "Isi Paket"}</Link></Button>
                <SaleForm ctx={p.ctx} item={t.row.itemId} name={t.row.name} onSale={!t.stopped} />
                {p.role === "owner" && t.sharing?.can_change && <SharingForm ctx={p.ctx} item={t.row.itemId} enabled={t.sharing.enabled} name={t.row.name} />}
              </div>
            </li>
          );
        })}
      </ul>
    </ListPage>
  );
}

export default function TemplatPaketPage() {
  return <Suspense fallback={<LoadingList rows={4} label="Memuat templat paket" />}><Body /></Suspense>;
}
