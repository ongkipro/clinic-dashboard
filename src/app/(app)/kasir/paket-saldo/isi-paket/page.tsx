// Paket & Saldo ▸ Isi Paket (spec 19 §2.8 Templat Paket; T-076): the services and session counts of a package version;
// editable while the version is unsold (CLIN-011), else read only. Owner and admin pusat. Reached from Paket & Promo ›
// Templat Paket (the template list links here per version) and from Paket & Saldo.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { FormSelect } from "../../../../../components/ui/form-select";
import { LoadingList } from "../../../../../components/ui/states";
import { card, Main, muted, NotOkState } from "../../frame";
import { loadContents } from "../data";
import { ContentsForm } from "../forms";

export const metadata: Metadata = { title: "Isi Paket — Kasir — Clinic Dashboard" };
const back = "inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const d = await loadContents(typeof sp.versi === "string" ? sp.versi : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Isi Paket" />;
  const c = d.contents;
  return (
    <section className="grid min-w-0 gap-4">
      <Link href="/layanan/paket" className={back}>‹ Templat Paket</Link>
      <PageTitle title="Isi Paket" subtitle="Layanan dan jumlah sesi dalam satu templat paket" />
      {d.packages.length === 0 ? (
        <p role="status" className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
          Belum ada paket di Katalog. Buat paket di Katalog terlebih dahulu.
        </p>
      ) : (
        <>
          {/* A searchable picker (a clinic sells 10–30 packages); a GET form, so the choice is the URL (?versi=) as before. */}
          <form method="get" action="/kasir/paket-saldo/isi-paket" className="grid w-full max-w-3xl min-w-0 gap-1">
            <label htmlFor="isi-paket-versi">Paket</label>
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <div className="min-w-0 flex-[1_1_16rem]">
                <FormSelect id="isi-paket-versi" name="versi" defaultValue={c?.version_id ?? d.packages[0]?.id} searchPlaceholder="Cari paket…">
                  {d.packages.map((x) => <option key={x.id} value={x.id}>{x.sold ? `${x.name} (sudah terjual)` : x.name}</option>)}
                </FormSelect>
              </div>
              <Button type="submit" variant="secondary">Buka</Button>
            </div>
          </form>
          <p className={muted}>Isi berlaku untuk penjualan berikutnya. Paket yang sudah terjual tidak berubah: setelah versi ini terjual, isinya terkunci.</p>
          {c && (c.sold || !c.can_edit ? (
            <div className={`${card} max-w-3xl`}>
              {c.sold && <p className={muted}>Paket ini sudah terjual: isinya tidak dapat diubah. Terbitkan versi baru di Katalog untuk mengubah isi.</p>}
              {c.rows.length === 0 ? <p className={muted}>Belum ada isi.</p> : (
                <ol className="m-0 grid min-w-0 list-none gap-1 p-0">
                  {c.rows.map((r) => <li key={r.seq} className="border-b border-[var(--separator)] py-1">{`${r.seq}. ${r.service ?? "Layanan"} × ${r.count} sesi`}</li>)}
                </ol>
              )}
            </div>
          ) : d.services.length === 0 ? <p className={muted}>Belum ada layanan aktif di Katalog.</p> : (
            <ContentsForm ctx={d.ctx} version={c.version_id} rows={c.rows} services={d.services} />
          ))}
        </>
      )}
    </section>
  );
}

export default function IsiPaketPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
