// Permintaan Kontrol (GAPS N04 (6)): patients the treatment room wants to see again, for the front desk and Central CS. Name, record number, the
// treatment and the day a person chose; no note and no finding. Buat Janji opens Janji Baru with the patient; Selesaikan closes the request.
// Buat Janji carries the request along: the saved appointment settles it, and a cancelled or missed one puts it back here (0280).
import { CalendarCheck, CalendarPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { RowMenu, TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { CONTACT_MASKED } from "../../pasien/[id]/tabs";
import { addDays } from "../daftar/data";
import { outline, TwoLines } from "../daftar/view";
import { dateText } from "../labels";
import { AskBranch } from "../../pembelian/frame";
import { loadKontrol } from "./data";
import { CloseForm } from "./forms";
import { AGAIN } from "./labels";

export const metadata: Metadata = { title: "Permintaan Kontrol" };
type Q = { cabang?: string };
const HEAD = { title: "Permintaan Kontrol", subtitle: "Pasien yang diminta kembali oleh ruang tindakan." };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const p = await loadKontrol(await searchParams);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "permintaan kontrol", page: "/jadwal/kontrol", role: p.role }} />;
  if (p.kind === "choose") return <ListPage as="section" {...HEAD} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/kontrol" ask="Cabang mana yang ingin dilihat?" about="Belum ada pasien yang menunggu. Daftar ini dibaca per cabang." /></ListPage>;
  type Row = (typeof p.requests)[number];
  const week = addDays(p.today, 7);
  const due = p.requests.filter((r) => r.wanted_on <= week).length; // the number of the menu (control_requests_due)
  const state = (r: Row) => r.next_on ? <StatusBadge tone="success">{`Sudah ada janji ${dateText(r.next_on)}`}</StatusBadge> : r.again ? <StatusBadge tone="warning">{AGAIN[r.again]}</StatusBadge>
    : r.wanted_on < p.today ? <StatusBadge tone="warning">Tanggal sudah lewat</StatusBadge> : <StatusBadge tone="neutral">Belum ada janji</StatusBadge>;
  const of = (r: Row) => <span className="sr-only">{` ${r.patient_name}`}</span>;
  // with an appointment: look whether it is the control, then close the request; another one is the second choice, in the row's menu
  const book = (r: Row) => `/jadwal/baru?cabang=${p.branch.id}&tanggal=${r.wanted_on < p.today ? p.today : r.wanted_on}&pasien=${r.patient_id}&kontrol=${r.id}`;
  const next = (r: Row) => r.next_id ? <Link href={`/jadwal/${r.next_id}`} prefetch={false} className={outline}>Buka Janji{of(r)}</Link> : <Link href={book(r)} prefetch={false} className={outline}>Buat Janji{of(r)}</Link>;
  const close = (r: Row) => {
    const others = [
      ...(r.next_id ? [{ label: "Buat Janji Lain", href: book(r), icon: <CalendarPlus /> }] : []),
      // the free control is planned apart from the appointment: without it the consultation fee is charged (rulebook 25)
      ...(p.free.includes(r.patient_id) ? [{ label: "Kontrol Gratis", href: `/jadwal/kontrol/gratis?pasien=${r.patient_id}`, icon: <CalendarCheck /> }] : []),
    ];
    return <><CloseForm ctx={p.ctx} id={r.id} name={r.patient_name} />{others.length > 0 && <RowMenu label={`Aksi lain untuk ${r.patient_name}`} links={others} />}</>;
  };
  const columns: [DataColumn<Row>, ...DataColumn<Row>[]] = [
    { id: "tanggal", label: "Diminta kembali", cell: (r) => <span className="tabular">{dateText(r.wanted_on)}</span> },
    { id: "pasien", label: "Pasien", cell: (r) => <PersonCell name={r.patient_name} detail={r.patient_mrn} href={`/pasien/${r.patient_id}`} /> },
    { id: "tindakan", label: "Tindakan", cell: (r) => <TwoLines main={r.treatment} sub={`${dateText(r.treated_on)} · diminta ${r.asked_by}`} /> },
    { id: "status", label: "Status", cell: state },
    { id: "aksi", label: "Aksi", numeric: true, cell: (r) => <div className="flex w-max items-center justify-end gap-2">{next(r)}{close(r)}</div> },
  ];
  return (
    <>
      <WorklistRefresh />
      <ListPage noun="pasien" as="section" {...HEAD} branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/kontrol" />}
        toolbar={p.requests.length > 0 && <p className="m-0 text-sm text-muted-foreground">{`${due > 0 ? `${due} pasien diminta kembali dalam 7 hari ini atau tanggalnya sudah lewat. ` : ""}${CONTACT_MASKED.includes(p.role) ? "Nomor pasien disamarkan untuk Anda: hubungi lewat Pesan, atau minta front office cabang meneleponnya." : "Nomor pasien ada di profilnya: tekan namanya."} Sudah ada janji untuk kontrol ini? Tekan Selesaikan.`}</p>}
        state={p.requests.length === 0 ? { kind: "empty", message: `Tidak ada permintaan kontrol yang menunggu di ${p.branch.name}.` } : { kind: "rows" }}>
        <TableOrRows label="Pasien yang diminta kembali" from="64em" columns={columns} rows={p.requests} rowKey={(r) => r.id} row={(r) => (
          <WorkRow key={r.id} person name={r.patient_name} href={`/pasien/${r.patient_id}`} lead={dateText(r.wanted_on)} badge={state(r)}
            detail={`${r.patient_mrn} · ${r.treatment} ${dateText(r.treated_on)} · diminta ${r.asked_by}`} next={next(r)} more={close(r)} />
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
