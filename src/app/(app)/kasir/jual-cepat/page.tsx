// Kasir ▸ Jual Cepat (19:112): products without a visit (patient optional); every product is then handed over by the
// pharmacist (Serahkan), paid first. Products at the left, the bill at the right (IssueForm). The search filters the loaded products; the reader returns at
// most 50 (kasir_counter_items), so it asks the server instead when the list is full or a search is set.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../active-zone";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { BILL } from "../../jadwal/permintaan-pasien/labels";
import { loadCounter } from "../data";
import { IssueForm } from "../forms";
import { ListCard, Main, NotOkState, wide } from "../frame";
import { COUNTER, SEGMENTS } from "../labels";
import { WaitingPickups } from "../pickups";
import { ProductSearch } from "../product-search";
import { WaitList } from "../short-stock";

export const metadata: Metadata = { title: "Jual Cepat · Kasir" };
const CAP = 50; // kasir_counter_items LIMIT

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const cari = typeof sp.cari === "string" && sp.cari.trim() ? sp.cari.trim() : undefined;
  const d = await loadCounter(typeof sp.cabang === "string" ? sp.cabang : undefined, cari, typeof sp.permintaan === "string" ? sp.permintaan : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Jual Cepat" page="/kasir/jual-cepat" />;
  if (!COUNTER.has(d.role)) return <NotOkState d={{ kind: "forbidden", role: d.role }} title="Jual Cepat" page="/kasir/jual-cepat" />;
  const keep = wide(d.role) ? `?cabang=${d.branch.id}` : "";
  const narrow = !!cari || d.items.length >= CAP;
  const branch = wide(d.role) ? d.branch.id : null;
  const there = d.waits.filter((w) => w.state === "arrived");
  return (
    <ListPage as="section" title="Jual Cepat" subtitle="Jual produk tanpa kunjungan." tabs={SEGMENTS("jual-cepat", d.role, keep)}
      branch={wide(d.role) && <BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch.id} path="/kasir/jual-cepat" keep={{ cari }} />}
      state={d.items.length === 0 && !cari && d.pickups.length === 0 && d.waits.length === 0 ? { kind: "empty", message: "Belum ada produk yang dapat dijual. Produk perlu item stok aktif." } : { kind: "rows" }}>
      {/* P17: the rest or a repeat of a prescription, asked for by the pharmacist */}
      {d.pickups.length > 0 && <ListCard title="Resep menunggu tagihan" note="Sisa atau ulangan resep yang sudah diperiksa apoteker."><WaitingPickups key={d.branch.id} ctx={d.ctx} rows={d.pickups} /></ListCard>}
      {/* GF-1: what has come in is a task of now and stands above the products; who still waits stands folded under them */}
      {there.length > 0 && <div id="ditunggu" className="min-w-0 scroll-mt-20"><ListCard title="Barang yang ditunggu sudah ada" note="Kabari pasiennya, lalu tekan Sudah Dikabari."><WaitList ctx={d.ctx} rows={there} /></ListCard></div>}
      {d.request && (d.request.bill ? (
        <p role="status" className="m-0 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm [overflow-wrap:anywhere]">{`Permintaan ${d.request.patient.name} dari Halaman Pasien sudah punya tagihan `}<Link href={`/kasir/${d.request.bill.id}`} prefetch={false} className="font-medium text-tint-ink underline underline-offset-4">{d.request.bill.number}</Link>{` (${BILL[d.request.bill.state].label}). Terbitkan lagi hanya bila pasien memang membeli lagi.${d.request.gone.length ? ` Tidak bisa dijual di sini sekarang: ${d.request.gone.join(", ")}.` : ""}`}</p>
      ) : (
        <p role="status" className="m-0 rounded-lg border border-border bg-card px-4 py-3 text-sm [overflow-wrap:anywhere]">{`Permintaan ${d.request.patient.name} dari Halaman Pasien sudah masuk ke tagihan.${d.request.gone.length ? ` Tidak bisa dijual di sini sekarang: ${d.request.gone.join(", ")}.` : ""} Setelah tagihan terbit, jawab pasien di `}<Link href="/jadwal/permintaan-pasien" prefetch={false} className="font-medium text-tint-ink underline underline-offset-4">Permintaan Pasien</Link> supaya permintaannya selesai.</p>
      ))}
      {/* A bill of one branch: another branch starts an empty one. A search without a match keeps the chosen lines. */}
      <IssueForm tz={await activeZone()} key={`${d.branch.id}${d.request?.id ?? ""}`} buyer={d.request?.patient} request={d.request?.id} former={d.former} offers={d.offers} ctx={d.ctx} branch={branch} initial={d.request?.lines.map((l) => ({ item_id: l.item_id, name: l.name, price: l.price, ended: l.ended, stock: l.stock, kind: "product" as const, quantity: l.quantity })) ?? []} options={d.items} label="Jual cepat" cari={cari}
        finder={narrow ? <ProductSearch key={cari} branch={branch} cari={cari} request={d.request?.id} note={cari ? "Kosongkan kotak cari untuk melihat semua produk lagi." : `Tampil ${CAP} produk pertama. Cari untuk menemukan yang lain.`} /> : undefined} />
      {d.waits.length > there.length && <Disclosure summary={`Menunggu barang datang (${d.waits.length - there.length})`}><WaitList ctx={d.ctx} rows={d.waits.filter((w) => w.state === "waiting")} /></Disclosure>}
    </ListPage>
  );
}

export default function JualCepatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={3} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
