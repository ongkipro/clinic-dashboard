// Cek Kondisi Online (VF-4, d-patient 8): what patients sent from their Halaman Pasien, a sign of danger first because it is phoned, then what waits for a
// doctor by its time limit. The desk and the manager see whom to phone and whether it is answered, never what it is about.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, UntilTier } from "../../../components/templates/data-table";
import { PersonCell } from "../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../components/templates/rows";
import { ListPage } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { StatusBadge } from "../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { OUTCOME } from "../../../modules/clinical/online/words";
import { TwoLines } from "../jadwal/daftar/view";
import { phoneText } from "../keluhan/telepon/labels";
import { loadChecks } from "./data";
import { CallForm } from "./forms";
import { HREF, OPENERS, rowState, stamp, toldText } from "./labels";

export const metadata: Metadata = { title: "Cek Kondisi Online" };
type Q = { status?: string };
const HEAD = { title: "Cek Kondisi Online", subtitle: "Dikirim pasien dari Halaman Pasien. Tanda bahaya ditelepon dulu, sisanya dijawab dokter." };
const DESK = { ...HEAD, subtitle: "Dikirim pasien dari Halaman Pasien. Telepon yang bertanda bahaya, lalu kabari pasien setelah dokter menjawab." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const done = (await searchParams).status === "selesai";
  const p = await loadChecks(done);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (p.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "cek kondisi online", page: HREF, role: p.role }} />;
  type Row = (typeof p.rows)[number];
  const opens = OPENERS.includes(p.role);
  const href = (r: Row) => (opens ? `${HREF}/${r.id}` : `/pasien/${r.patient_id}`);
  const badge = (r: Row) => <StatusBadge tone={rowState(r).tone}>{rowState(r).label}</StatusBadge>;
  const phone = (r: Row) => (r.phone ? <a href={`tel:${r.phone}`} className="tabular whitespace-nowrap">{phoneText(r.phone)}</a> : "Belum ada nomor");
  const limit = (r: Row) => r.answered_at ? `Dijawab ${stamp(r.answered_at, r.timezone)}${r.answered_by ? `, ${r.answered_by}` : ""}` : `${r.call ? "Telepon" : "Jawab"} sebelum ${stamp(r.due_at, r.timezone)}`;
  const tried = (r: Row) => (r.call && r.tries > 0 ? `${r.tries} kali tidak terhubung` : "");
  const about = (r: Row) => [r.complaint, r.outcome && OUTCOME[r.outcome]].filter(Boolean).join(" · ");
  const next = (r: Row) => (
    <>
      {r.call && <CallForm ctx={p.ctx} id={r.id} name={r.patient_name} />}
      {opens && <Link href={href(r)} prefetch={false} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{!done && p.role === "doctor" && !r.answered_at ? "Jawab" : "Lihat"}<span className="sr-only">{` cek ${r.patient_name}`}</span></Link>}
      {!opens && r.answered_at && <CopyText text={toldText(r.patient_name)} name={`pesan untuk ${r.patient_name}`} label="Salin Pesan" />}
    </>
  );
  const columns: [DataColumn<Row>, ...DataColumn<Row>[]] = [
    { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient_name} detail={<>{r.patient_mrn}<UntilTier at="t4">{r.phone ? phoneText(r.phone) : "Belum ada nomor"}</UntilTier></>} href={href(r)} /> },
    { id: "telepon", label: "Telepon", at: "t4", cell: phone },
    { id: "dikirim", label: "Dikirim", cell: (r) => <span className="@t4/page:whitespace-nowrap"><TwoLines main={stamp(r.at, r.timezone)} sub={limit(r)} /></span> },
    ...(p.role === "doctor" || p.role === "nurse" || p.role === "facility_head" ? [{ id: "isi", label: "Keluhan", fill: true, cell: (r: Row) => <span className="line-clamp-2 [overflow-wrap:anywhere]">{about(r)}</span> }] : []),
    { id: "status", label: "Status", cell: (r) => <span className="grid min-w-0 justify-items-start gap-0.5">{badge(r)}{tried(r) && <span className="text-xs text-muted-foreground">{tried(r)}</span>}</span> },
    // the desk has a step only for a call or an answer; a head over empty cells says nothing
    ...(opens || p.rows.some((r) => r.call || r.answered_at) ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: Row) => <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{next(r)}</div> }] : []),
  ];
  const off = !p.on && !done;
  return (
    <ListPage noun="cek" as="section" {...(opens ? HEAD : DESK)} sortLabel="Status"
      sort={[{ label: "Perlu ditangani", href: HREF, active: !done }, { label: "Selesai", href: `${HREF}?status=selesai`, active: done }]}
      state={p.rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: done ? "Belum ada cek yang selesai." : off ? "Cek Kondisi Online belum dibuka. Pemilik klinik membukanya di Pengaturan, bagian Klinis." : "Tidak ada cek yang menunggu." }}>
      <TableOrRows label="Daftar Cek Kondisi Online" columns={columns} rows={p.rows} rowKey={(r) => r.id} row={(r) => (
        <WorkRow key={r.id} person name={r.patient_name} href={href(r)} lead={stamp(r.at, r.timezone)} badge={badge(r)} detail={[r.patient_mrn, r.phone ? phoneText(r.phone) : "Belum ada nomor", limit(r), tried(r), about(r)].filter(Boolean).join(" · ")} next={next(r)} />
      )} />
    </ListPage>
  );
}

export default function CekOnlinePage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
      <WorklistRefresh />
    </main>
  );
}
