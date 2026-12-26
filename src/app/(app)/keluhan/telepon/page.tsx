// Telepon Pasien (rulebook 139): who to call today after a treatment, a tab of Keluhan. Name, number and "tindak lanjut pasca kunjungan"; the treatment only
// for the clinical roles. The calls come from the days the responsible doctor confirmed per service; without them this list stays empty.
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
import type { CallView, FollowUpCall } from "../../../../modules/treatment/calls";
import { day } from "../../ruang/record-text";
import { when } from "../../templat/labels";
import { lastText, wishParts } from "../../../../modules/patients/contact/words";
import { loadCalls } from "./data";
import { AHEAD, callState, phoneText, VIEW, waits } from "./labels";

export const metadata: Metadata = { title: "Telepon Pasien" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const HEAD = { title: "Telepon Pasien", subtitle: "Tindak lanjut pasca kunjungan. Telepon pasien, lalu catat hasilnya." };
const EMPTY: Record<CallView, string> = {
  due: "Tidak ada pasien yang perlu ditelepon hari ini. Telepon untuk hari lain ada di Berikutnya.",
  next: "Tidak ada telepon untuk 14 hari ke depan. Telepon muncul bila dokter penanggung jawab sudah mengisi hari tindak lanjut di layanannya.", closed: "Belum ada telepon yang selesai dalam 30 hari terakhir.",
};

async function Body({ searchParams }: { searchParams: SP }) {
  const { tab } = await searchParams;
  const view: CallView = tab === "next" || tab === "closed" ? tab : "due";
  const d = await loadCalls(view);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" {...HEAD} state={{ kind: "permission", object: "telepon pasien", page: "/keluhan/telepon", role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" {...HEAD} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const state = (c: FollowUpCall) => <StatusBadge tone={callState(c, d.today).tone}>{c.state === "open" && c.missed >= 2 && !c.message_sent ? "Kirim pesan" : callState(c, d.today).label}</StatusBadge>;
  const phone = (c: FollowUpCall) => (c.phone ? <a href={`tel:${c.phone}`} className="tabular whitespace-nowrap">{phoneText(c.phone)}</a> : "Belum ada nomor");
  const tries = (c: FollowUpCall) => (c.missed > 0 ? `${c.missed} kali tidak terhubung` : "Belum ditelepon");
  const read = (c: FollowUpCall) => view === "closed" || waits(c, d.today);
  const open = (c: FollowUpCall) => <Link href={`/keluhan/telepon/${c.id}`} prefetch={false} aria-label={`${read(c) ? "Lihat" : "Catat"} telepon ${c.patient_name}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>{read(c) ? "Lihat" : "Catat Hasil"}</Link>;
  // her wishes, and who spoke to her last: nobody calls a patient a colleague just had on the phone (FF-6)
  const about = (c: FollowUpCall) => { const w = d.about.wish[c.patient_id]; return [w?.special && "Tamu khusus", ...wishParts(w), lastText(d.about.last[c.patient_id], (iso) => when(iso, d.tz))].filter(Boolean).join(" · "); };
  const clinical = d.role !== "fo_cashier";
  const columns: [DataColumn<FollowUpCall>, ...DataColumn<FollowUpCall>[]] = [
    { id: "pasien", label: "Pasien", cell: (c) => <PersonCell name={c.patient_name} detail={c.patient_mrn} href={`/keluhan/telepon/${c.id}`} /> },
    { id: "telepon", label: "Telepon", cell: (c) => <span className="grid min-w-0 gap-0.5">{phone(c)}{about(c) && <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{about(c)}</span>}</span> },
    { id: "kunjungan", label: "Kunjungan", cell: (c) => <span className="grid min-w-0 [overflow-wrap:anywhere]"><span>{day(c.treated_on)}</span>{clinical && c.treatments && <span className="text-xs text-muted-foreground">{c.treatments}</span>}</span> },
    { id: "tanggal", label: "Jadwal telepon", cell: (c) => <span className="tabular">{day(c.due_on)}</span> },
    { id: "status", label: "Status", cell: (c) => <span className="grid min-w-0 justify-items-start gap-0.5">{state(c)}{c.state === "open" && !waits(c, d.today) && <span className="text-xs text-muted-foreground">{tries(c)}</span>}{c.ahead && <span className="text-xs text-warning">{AHEAD}</span>}</span> },
    { id: "aksi", label: "Aksi", numeric: true, cell: open },
  ];
  return (
    <ListPage noun="pasien" as="section" {...HEAD} filters={(Object.keys(VIEW) as CallView[]).map((k) => ({ label: VIEW[k], href: k === "due" ? "/keluhan/telepon" : `/keluhan/telepon?tab=${k}`, active: k === view }))}
      state={d.calls.length === 0 ? { kind: "empty", message: EMPTY[view], ...(view === "due" && { action: "Lihat Berikutnya", actionHref: "/keluhan/telepon?tab=next" }) } : { kind: "rows" }}>
      <TableOrRows label="Telepon tindak lanjut" from="48em" columns={columns} rows={d.calls} rowKey={(c) => c.id} row={(c) => (
        <WorkRow key={c.id} person name={c.patient_name} href={`/keluhan/telepon/${c.id}`} badge={state(c)} lead={day(c.due_on)}
          detail={[c.patient_mrn, `kunjungan ${day(c.treated_on)}`, clinical && c.treatments, c.state === "open" && !waits(c, d.today) && tries(c).toLowerCase()].filter(Boolean).join(" · ")} next={open(c)}>
          <p className="m-0 text-sm">{phone(c)}</p>
          {about(c) && <p className="m-0 text-sm text-muted-foreground">{about(c)}</p>}
          {c.ahead && <p className="m-0 text-sm text-warning">{AHEAD}</p>}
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
