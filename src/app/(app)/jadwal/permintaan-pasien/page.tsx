// Permintaan Pasien (VF-3): what patients asked from their own page (move, cancel, a question, a complaint, products again), oldest first. The change itself is made on the
// appointment, a complaint in Laporkan Keluhan; here the request is finished with the answer the patient reads.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { outline, TwoLines } from "../daftar/view";
import { loadRequests } from "./data";
import { AnswerForm } from "./forms";
import { BILL, goods, KIND, shownBills, when, wish } from "./labels";

export const metadata: Metadata = { title: "Permintaan Pasien" };
type Q = { status?: string };
const HREF = "/jadwal/permintaan-pasien";
const HEAD = { title: "Permintaan Pasien", subtitle: "Dikirim pasien dari Halaman Pasien." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const done = (await searchParams).status === "selesai";
  const p = await loadRequests(done);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "permintaan pasien", page: HREF, role: p.role }} />;
  type Row = (typeof p.rows)[number];
  const badge = (r: Row) => <StatusBadge tone={r.kind === "keluhan" ? "danger" : r.kind === "tanya" ? "neutral" : "warning"}>{KIND[r.kind]}</StatusBadge>;
  const about = (r: Row) => (r.starts_at ? `${r.service ?? "Janji"}, ${when(r.starts_at, r.timezone)}` : null);
  const words = (r: Row) => [goods(r), wish(r), r.note && `"${r.note}"`].filter(Boolean).join(" · ") || (r.kind === "datang" ? "Dari Cek Kondisi Online. Hubungi pasien untuk membuat jadwal." : "Tanpa pesan");
  const primary = cn(buttonVariants(), "no-underline");
  // where the request is carried out: the open appointment, the complaint form, else the patient
  const billed = (r: Row) => p.bills.some((b) => b.request_id === r.id && b.live);
  const sell = (r: Row) => <Link href={`/kasir/jual-cepat?permintaan=${r.id}`} prefetch={false} className={done || billed(r) ? outline : primary}>{billed(r) ? "Jual Lagi" : "Jual di Kasir"}<span className="sr-only">{` ${r.patient_name}`}</span></Link>;
  const next = (r: Row) => r.kind === "produk" && p.role !== "central_cs" ? sell(r) : r.kind === "keluhan" ? <Link href={`/keluhan/lapor?pasien=${r.patient_id}`} prefetch={false} className={primary}>Laporkan Keluhan<span className="sr-only">{` ${r.patient_name}`}</span></Link>
    : r.kind === "datang" ? <Link href={`/jadwal/baru?pasien=${r.patient_id}`} prefetch={false} className={primary}>Buat Jadwal<span className="sr-only">{` ${r.patient_name}`}</span></Link>
    : r.appointment_id && r.appointment_open ? <Link href={`/jadwal/${r.appointment_id}${r.kind === "pindah" ? "?aksi=ubah" : r.kind === "batal" ? "?aksi=batal" : ""}`} prefetch={false} className={primary}>{r.kind === "pindah" ? "Ubah Jadwal" : r.kind === "batal" ? "Batalkan Janji" : "Buka Janji"}<span className="sr-only">{` ${r.patient_name}`}</span></Link>
    : <Link href={`/pasien/${r.patient_id}`} prefetch={false} className={outline}>Buka Profil<span className="sr-only">{` ${r.patient_name}`}</span></Link>;
  const finish = (r: Row) => <AnswerForm ctx={p.ctx} id={r.id} name={r.patient_name} products={r.kind === "produk"} />;
  // 0656: the bill of the sale; only the answer finishes the request (DEC-375), so a bill beside an open one says what is still to do
  const bills = (r: Row) => {
    const own = shownBills(p.bills, r.id);
    if (own.length === 0) return null;
    return (
      <div className="grid min-w-0 justify-items-start gap-1 text-sm">
        {own.map((b) => (
          <div key={b.number} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {b.id ? <Link href={`/kasir/${b.id}`} prefetch={false} className="inline-flex min-h-[var(--target)] items-center font-medium whitespace-nowrap text-primary underline-offset-2 hover:underline"><span className="sr-only">Buka tagihan </span>{b.number}</Link> : <span className="whitespace-nowrap">{b.number}</span>}
            <StatusBadge tone={BILL[b.state].tone}>{BILL[b.state].label}</StatusBadge>
          </div>
        ))}
        {!done && billed(r) && <span className="text-xs text-muted-foreground">Pasien belum dijawab.</span>}
      </div>
    );
  };
  const ended = (r: Row) => `${r.done_by ?? "Staf"}, ${when(r.done_at!, r.timezone)}`;
  const place = p.role === "central_cs";
  const sells = !place && p.rows.some((r) => r.kind === "produk");
  const columns: [DataColumn<Row>, ...DataColumn<Row>[]] = [
    { id: "waktu", label: "Dikirim", cell: (r) => <TwoLines main={when(r.at, r.timezone)} sub={place ? r.branch : ""} /> },
    { id: "pasien", label: "Pasien", cell: (r) => <div className="@t4/page:min-w-[13rem]"><PersonCell name={r.patient_name} detail={r.patient_mrn} href={`/pasien/${r.patient_id}`} /></div> },
    { id: "jenis", label: "Permintaan", cell: badge },
    { id: "isi", label: "Isi", fill: true, cell: (r) => <TwoLines main={words(r)} sub={about(r) ?? ""} /> },
    // an answered request keeps its sale button under its bills: a column of its own would leave no room for the answer
    ...(p.bills.length > 0 || (done && sells) ? [{ id: "tagihan", label: "Tagihan", cell: (r: Row) => <div className="grid justify-items-start gap-2 @t4/page:min-w-[9.5rem]">{bills(r)}{done && sells && r.kind === "produk" && sell(r)}</div> }] : []),
    ...(done ? [{ id: "jawaban", label: "Jawaban", cell: (r: Row) => <div className="@t4/page:min-w-[11rem]"><TwoLines main={r.answer ?? "Tanpa jawaban"} sub={ended(r)} /></div> }]
      : [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: Row) => <div className="flex min-w-0 flex-wrap items-center justify-end gap-2 @t4/page:flex-nowrap">{next(r)}{finish(r)}</div> }]),
  ];
  return (
    <>
      {!done && <WorklistRefresh />}
      <ListPage noun="permintaan" as="section" {...HEAD} sortLabel="Status"
        sort={[{ label: "Perlu dijawab", href: HREF, active: !done }, { label: "Selesai", href: `${HREF}?status=selesai`, active: done }]}
        state={p.rows.length === 0 ? { kind: "empty", message: done ? "Belum ada permintaan yang selesai." : "Tidak ada permintaan pasien yang menunggu." } : { kind: "rows" }}>
        <TableOrRows label={done ? "Permintaan selesai" : "Permintaan yang menunggu"} from={p.bills.length > 0 ? "64em" : "48em"} columns={columns} rows={p.rows} rowKey={(r) => r.id} row={(r) => (
          <WorkRow key={r.id} person name={r.patient_name} href={`/pasien/${r.patient_id}`} lead={when(r.at, r.timezone)} badge={badge(r)}
            detail={[r.patient_mrn, place && r.branch, about(r), words(r), done && `Jawaban: ${r.answer ?? "tanpa jawaban"} (${ended(r)})`].filter(Boolean).join(" · ")} next={done ? (r.kind === "produk" && p.role !== "central_cs" ? sell(r) : undefined) : next(r)} more={done ? undefined : finish(r)}>{bills(r)}</WorkRow>
        )} />
      </ListPage>
    </>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
