// Paket & Saldo ▸ Isi Paket (spec 19 §2.8 Templat Paket; T-076): the services and session counts of a package version;
// editable while the version is unsold (CLIN-011), else read only. Owner and admin pusat. Reached from Paket & Promo ›
// Templat Paket (the template list links here per version) and from Paket & Saldo.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { BlockedState, EmptyState, LoadingList } from "../../../../../components/ui/states";
import { Main, muted, NotOkState, pair } from "../../frame";
import { loadContents } from "../data";
import { ContentsForm } from "../forms";
import { PackagePicker } from "../package-picker";
import { TooShort } from "../../../layanan/paket/too-short";

export const metadata: Metadata = { title: "Isi Paket · Kasir" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadContents(typeof sp.versi === "string" ? sp.versi : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Isi Paket" page="/layanan/paket" missing="Paket tidak ditemukan." object="isi paket" />;
  const c = d.contents;
  const shown = d.packages.find((x) => x.id === c?.version_id); // none: a version that a newer one replaced
  return (
    <section className="grid min-w-0 gap-4">
      <PageTitle title="Isi Paket" back={{ label: "Templat Paket", href: "/layanan/paket" }} subtitle="Layanan, jumlah sesi, dan produk dalam satu templat paket." />
      {d.packages.length === 0 ? (
        <EmptyState message="Belum ada paket. Buat paketnya dulu di Katalog." />
      ) : (
        <>
          <PackagePicker value={c?.version_id ?? d.packages[0]?.id} packages={d.packages} />
          {c && c.rows.length === 0 && c.can_edit && !c.sold && d.services.length > 0 && (
            <BlockedState reason="Isi paket ini belum diatur" unblock="Pilih layanan dan jumlah sesinya, lalu simpan agar paket bisa dijual" />
          )}
          {shown?.state === "pending_review" && <BlockedState reason="Paket ini masih menunggu review, jadi belum bisa dijual" unblock="Isinya sudah bisa diatur sekarang" />}
          {c && shown && <TooShort rows={c.rows} gaps={d.gaps} validity={shown.validity} />}
          {c && !shown && !c.sold ? (
            <BlockedState reason="Paket ini sudah punya versi baru" unblock="Pilih lagi paketnya di atas untuk mengatur isi yang berlaku" />
          ) : c && (c.sold || !c.can_edit ? (
            <FormSection title="Layanan di paket ini" stacked
              description={c.sold ? "Paket ini sudah terjual: isinya tidak dapat diubah. Untuk isi yang berbeda, ubah dulu paketnya di Katalog supaya ada versi baru, lalu atur isinya di sini." : undefined}>
              {c.rows.length === 0 ? <p className={muted}>Belum ada isi.</p> : (
                <ol className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
                  {c.rows.map((r) => (
                    <li key={r.seq} className={`${pair} py-3 first:pt-0 last:pb-0`}>
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{`${r.seq}. ${r.service ?? "Layanan"}`}</span>
                      <span className="tabular-nums text-muted-foreground">{`${r.count} sesi`}</span>
                    </li>
                  ))}
                  {c.products.map((r) => (
                    <li key={r.item_id} className={`${pair} py-3 last:pb-0`}>
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{r.name ?? "Produk"}</span>
                      <span className="tabular-nums text-muted-foreground">{`${r.quantity} produk`}</span>
                    </li>
                  ))}
                </ol>
              )}
            </FormSection>
          ) : d.services.length === 0 ? <EmptyState message="Belum ada layanan aktif di Katalog." /> : (
            <ContentsForm key={c.version_id} ctx={d.ctx} version={c.version_id} rows={c.rows} products={c.products} services={d.services} choices={d.products} />
          ))}
          {shown && <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href={`/katalog/${shown.item}`} className="no-underline">Lihat Paket di Katalog</Link></Button>}
        </>
      )}
    </section>
  );
}

export default function IsiPaketPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
