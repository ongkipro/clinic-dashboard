// Telepon Pasien (rulebook 139): who to call today after a treatment, a tab of Keluhan. Name, number and "tindak lanjut pasca kunjungan"; the treatment only
// for the clinical roles. The calls come from the days the responsible doctor confirmed per service; without them this list stays empty.
import type { Metadata } from "next";
import { Phone } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CallView, FollowUpCall } from "../../../../modules/treatment/calls";
import { day } from "../../ruang/record-text";
import { loadCalls } from "./data";
import { phoneText, STATE, VIEW } from "./labels";

export const metadata: Metadata = { title: "Telepon Pasien — Clinic Dashboard" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const HEAD = { title: "Telepon Pasien", subtitle: "Tindak lanjut pasca kunjungan. Telepon pasien, lalu catat hasilnya." };
const EMPTY: Record<CallView, string> = {
  due: "Tidak ada pasien yang perlu ditelepon hari ini. Telepon muncul bila dokter penanggung jawab sudah mengisi hari tindak lanjut di layanannya.",
  next: "Tidak ada telepon untuk 14 hari ke depan.", closed: "Belum ada telepon yang selesai dalam 30 hari terakhir.",
};

async function Body({ searchParams }: { searchParams: SP }) {
  const { tab } = await searchParams;
  const view: CallView = tab === "next" || tab === "closed" ? tab : "due";
  const d = await loadCalls(view);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "telepon pasien", page: "/keluhan/telepon", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const state = (c: FollowUpCall) => <StatusBadge tone={STATE[c.state].tone}>{c.state === "open" && c.missed >= 2 && !c.message_sent ? "Kirim pesan" : STATE[c.state].label}</StatusBadge>;
  const phone = (c: FollowUpCall) => (c.phone ? <a href={`tel:${c.phone}`} className="tabular whitespace-nowrap">{phoneText(c.phone)}</a> : "Belum ada nomor");
  const tries = (c: FollowUpCall) => (c.missed > 0 ? `${c.missed} kali tidak terhubung` : "Belum ditelepon");
  const open = (c: FollowUpCall) => <Link href={`/keluhan/telepon/${c.id}`} prefetch={false} aria-label={`${view === "closed" ? "Lihat" : "Catat"} telepon ${c.patient_name}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>{view === "closed" ? "Lihat" : "Catat Hasil"}</Link>;
  const clinical = d.role !== "fo_cashier";
  const columns: [DataColumn<FollowUpCall>, ...DataColumn<FollowUpCall>[]] = [
    { id: "pasien", label: "Pasien", cell: (c) => <PersonCell name={c.patient_name} detail={c.patient_mrn} href={`/keluhan/telepon/${c.id}`} /> },
    { id: "telepon", label: "Telepon", cell: phone },
    { id: "kunjungan", label: "Kunjungan", cell: (c) => <span className="grid min-w-0 [overflow-wrap:anywhere]"><span>{day(c.treated_on)}</span>{clinical && c.treatments && <span className="text-xs text-muted-foreground">{c.treatments}</span>}</span> },
    { id: "tanggal", label: "Ditelepon", cell: (c) => <span className="tabular">{day(c.due_on)}</span> },
    { id: "status", label: "Status", cell: (c) => <span className="grid min-w-0 justify-items-start gap-0.5">{state(c)}{c.state === "open" && <span className="text-xs text-muted-foreground">{tries(c)}</span>}</span> },
    { id: "aksi", label: "Aksi", numeric: true, cell: open },
  ];
  return (
    <ListPage as="section" {...HEAD} filters={(Object.keys(VIEW) as CallView[]).map((k) => ({ label: VIEW[k], href: k === "due" ? "/keluhan/telepon" : `/keluhan/telepon?tab=${k}`, active: k === view }))}
      state={d.calls.length === 0 ? { kind: "empty", message: EMPTY[view], art: <Phone aria-hidden="true" strokeWidth={1.75} className="size-8 text-muted-foreground" /> } : { kind: "rows" }}>
      <TableOrRows label="Telepon tindak lanjut" from="48em" columns={columns} rows={d.calls} rowKey={(c) => c.id} row={(c) => (
        <WorkRow key={c.id} person name={c.patient_name} href={`/keluhan/telepon/${c.id}`} badge={state(c)} lead={day(c.due_on)}
          detail={[c.patient_mrn, `kunjungan ${day(c.treated_on)}`, clinical && c.treatments, c.state === "open" && tries(c).toLowerCase()].filter(Boolean).join(" · ")} next={open(c)}>
          <p className="m-0 text-sm">{phone(c)}</p>
        </WorkRow>
      )} />
    </ListPage>
  );
}

export default function TeleponPage({ searchParams }: { searchParams: SP }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" {...HEAD} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
