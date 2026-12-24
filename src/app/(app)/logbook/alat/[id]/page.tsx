// One device (/logbook/alat/[id]; migration 0367): its state, the open reports with "Sudah Bisa Dipakai", its card, its schedules and its history of calibration,
// maintenance and repairs. The manager changes card and schedules.
import type { Metadata } from "next";
import { CalendarX2, Cpu, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../../components/templates/rows";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { DeviceEntry, DeviceReport } from "../../../../../modules/safety/devices";
import { WRITERS as BOOKERS } from "../../../jadwal/data";
import { ScheduleForm } from "../../forms";
import { date, DEVICE_TYPE, KIND_LABEL, RESULT, roleLabel, when } from "../../labels";
import { loadDevice } from "../data";
import { CardForm, RepairForm } from "../forms";
import { DeviceState, WarrantyText } from "../parts";

export const metadata: Metadata = { title: "Kartu Alat" };
const TITLE = "Kartu Alat";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const by = (name: string, role: string) => `${name} (${roleLabel(role)})`;

const Report = ({ r }: { r: DeviceReport }) => (
  <li className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <StatusBadge tone={r.closed_at ? "neutral" : r.usable ? "warning" : "danger"}>{r.usable ? "Masih bisa dipakai" : "Tidak bisa dipakai"}</StatusBadge>
      {r.closed_at && <StatusBadge tone="success">Selesai</StatusBadge>}
    </span>
    <span className="text-sm text-foreground [overflow-wrap:anywhere]">{r.problem}</span>
    <span className={muted}>{`Dilaporkan ${by(r.reported_name, r.reported_as)}, ${when(r.reported_at)}`}</span>
    {r.closed_at && <span className={muted}>{`Diperbaiki ${r.repaired_by}. Ditutup ${by(r.closed_name!, r.closed_as!)}, ${when(r.closed_at)}`}</span>}
  </li>
);
const Reports = ({ rows }: { rows: DeviceReport[] }) => <ul className="m-0 grid list-none divide-y divide-border p-0">{rows.map((r) => <Report key={r.id} r={r} />)}</ul>;

const Marks = ({ e }: { e: DeviceEntry }) => (
  <span className="flex min-w-0 flex-wrap gap-1"><StatusBadge tone={RESULT[e.result].tone}>{RESULT[e.result].label}</StatusBadge>{e.corrected && <StatusBadge tone="warning">Dikoreksi</StatusBadge>}</span>
);
const detail = (e: DeviceEntry) => [e.note, e.certificate_no && `sertifikat ${e.certificate_no}`].filter(Boolean).join(" · ");
const HISTORY: [DataColumn<DeviceEntry>, ...DataColumn<DeviceEntry>[]] = [
  { id: "tanggal", label: "Tanggal", cell: (e) => <span className="whitespace-nowrap">{date(e.performed_on)}</span> },
  { id: "jenis", label: "Jenis", cell: (e) => KIND_LABEL[e.kind] },
  { id: "hasil", label: "Hasil", cell: (e) => <Marks e={e} /> },
  { id: "isi", label: "Catatan", fill: true, cell: (e) => <span className="grid min-w-0 gap-0.5"><span className="[overflow-wrap:anywhere]">{e.performer_name}</span>{detail(e) && <span className={muted}>{detail(e)}</span>}</span> },
];

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, q] = [await params, await searchParams];
  const p = await loadDevice(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "not-found") notFound();
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kartu alat", page: "/logbook/alat", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const { d, ctx } = p;
  const x = d.device;
  const open = d.reports.filter((r) => !r.closed_at);
  const closed = d.reports.filter((r) => r.closed_at);
  const c = x.card;
  const facts: [string, React.ReactNode][] = [
    ["Nomor seri", c?.serial_no], ["Nomor izin edar", c?.permit_no], ["Tanggal beli", c?.bought_on && date(c.bought_on)], ["Garansi", c?.warranty_until && <WarrantyText key="g" d={x} today={d.today} />],
    ["Teknisi", c?.technician_name], ["Telepon teknisi", c?.technician_phone && <a key="t" href={`tel:${c.technician_phone.replace(/[ -]/g, "")}`} className="font-medium text-primary underline underline-offset-2">{c.technician_phone}</a>],
  ];
  const known = facts.filter(([, v]) => v);
  const repair = d.can_report && (x.down || open.length > 0);
  return (
    <DetailPage as="section" title={x.label} subtitle={`${DEVICE_TYPE[x.type] ?? "Alat"} · ${d.branch_name}`} avatar={<Cpu aria-hidden="true" />}
      back={{ label: TITLE, href: `/logbook/alat${p.wide ? `?cabang=${x.branch_id}` : ""}` }} meta={<DeviceState d={x} />}
      actionSlot={d.can_report && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {x.active && <Button asChild variant="outline"><Link href={`/logbook/alat/lapor?alat=${x.id}`}><TriangleAlert aria-hidden="true" />Laporkan Alat Bermasalah</Link></Button>}
          {repair && <RepairForm ctx={ctx} device={x} open={open} />}
        </div>
      )}
      sections={[
        ...(q.baru === "lapor" && open.length > 0 ? [{ id: "baru", label: "Laporan disimpan", bare: true, content: <SuccessNotice message={d.role === "manager" ? "Laporan disimpan." : "Laporan disimpan. Manajer cabang sudah diberi tahu."} /> }] : []),
        ...(open.length > 0 || x.down ? [{
          id: "masalah", label: "Masalah yang belum selesai",
          content: (
            <div className="grid min-w-0 gap-3">
              {open.length > 0 ? <Reports rows={open} /> : <p className="m-0 text-sm">Catatan terakhir di logbook menyatakan alat ini tidak dipakai.</p>}
              {x.down && BOOKERS.includes(ctx.r) && (
                <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href={`/jadwal/terdampak?cabang=${x.branch_id}`}><CalendarX2 aria-hidden="true" />Lihat Janji Terdampak</Link></Button>
              )}
            </div>
          ),
        }] : []),
        {
          id: "riwayat", label: "Riwayat kalibrasi, perawatan, dan perbaikan",
          content: d.entries.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada catatan untuk alat ini.</p> : (
            <TableOrRows label="Riwayat alat" columns={HISTORY} rows={d.entries} rowKey={(e) => e.id} row={(e) => (
              <WorkRow key={e.id} name={`${KIND_LABEL[e.kind]}, ${date(e.performed_on)}`} detail={e.performer_name} badge={<Marks e={e} />}>{detail(e) && <p className={muted}>{detail(e)}</p>}</WorkRow>
            )} />
          ),
        },
        ...(closed.length > 0 ? [{ id: "selesai", label: "Laporan yang sudah selesai", content: <Reports rows={closed} /> }] : []),
        {
          id: "kartu", label: "Data alat", side: true,
          content: (
            <div className="grid min-w-0 gap-3">
              {known.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum diisi.</p> : (
                <dl className="m-0 grid min-w-0 gap-2 text-sm">{known.map(([k, v]) => <div key={k} className="grid min-w-0 gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
              )}
              {d.can_edit && <CardForm ctx={ctx} device={x} today={d.today} />}
            </div>
          ),
        },
        {
          id: "jadwal", label: "Jadwal", side: true,
          content: (
            <dl className="m-0 grid min-w-0 gap-4 text-sm">
              {(["calibration", "maintenance"] as const).map((kind) => {
                const s = x.schedules.find((v) => v.kind === kind);
                return (
                  <div key={kind} className="grid min-w-0 justify-items-start gap-1.5">
                    <dt className="text-xs text-muted-foreground">{KIND_LABEL[kind]}</dt>
                    <dd className="m-0 grid min-w-0 justify-items-start gap-1.5">
                      <span className={s ? undefined : "text-muted-foreground"}>{s ? `Tiap ${s.interval_days} hari, berikutnya ${date(s.next_due_on)}` : "Belum ada jadwal"}</span>
                      {s?.overdue && <StatusBadge tone="danger">Lewat jatuh tempo</StatusBadge>}
                      {s && !s.active && <StatusBadge tone="neutral">Jadwal nonaktif</StatusBadge>}
                      {d.can_edit && x.active && <ScheduleForm ctx={ctx} branch={x.branch_id} today={d.today} device={x.id} label={x.label} kind={kind} s0={s} />}
                    </dd>
                  </div>
                );
              })}
            </dl>
          ),
        },
      ]} />
  );
}

export default function DevicePage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer><Announcement />
      <Suspense fallback={<LoadingList label="Memuat kartu alat" />}><Body {...props} /></Suspense></Announcer>
    </main>
  );
}
