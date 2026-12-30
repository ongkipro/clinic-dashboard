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
import type { Head } from "../../../../../modules/safety/device-life";
import { rp } from "../../../keuangan/biaya/labels";
import { CardForm, RepairForm } from "../forms";
import { CounterSheet, HeadOffSheet, HeadSheet, MoveSheet, RepairNoteSheet, TripBack, TripSheet } from "../life-forms";
import { deviceState, headFacts, WarrantyText } from "../parts";

export const metadata: Metadata = { title: "Kartu Alat" };
const TITLE = "Kartu Alat";
const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const by = (name: string, role: string) => `${name} (${roleLabel(role)})`;

const Report = ({ r, tz }: { r: DeviceReport; tz: string }) => (
  <li className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      {r.closed_at ? <><StatusBadge tone="success">Selesai</StatusBadge><span className={muted}>{r.usable ? "Saat dilaporkan masih bisa dipakai" : "Saat dilaporkan tidak bisa dipakai"}</span></>
        : <StatusBadge tone={r.usable ? "warning" : "danger"}>{r.usable ? "Masih bisa dipakai" : "Tidak bisa dipakai"}</StatusBadge>}
    </span>
    <span className="text-sm text-foreground [overflow-wrap:anywhere]">{r.problem}</span>
    <span className={muted}>{`Dilaporkan ${by(r.reported_name, r.reported_as)}, ${when(r.reported_at, tz)}`}</span>
    {r.closed_at && <span className={muted}>{`Diperbaiki ${r.repaired_by}. Ditutup ${by(r.closed_name!, r.closed_as!)}, ${when(r.closed_at, tz)}`}</span>}
  </li>
);
const Reports = ({ rows, tz }: { rows: DeviceReport[]; tz: string }) => <ul className="m-0 grid list-none divide-y divide-border p-0">{rows.map((r) => <Report key={r.id} r={r} tz={tz} />)}</ul>;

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

const num = new Intl.NumberFormat("id-ID");
const unitOf = (type: string) => (type === "hifu" ? "garis" : "tembakan");
/** Devices whose sessions carry a number of shots or lines (C12). */
const COUNTS = new Set(["laser", "laser_ablative", "laser_non_ablative", "ipl", "hifu"]);
function HeadRow({ h, unit, tz, children }: { h: Head; unit: string; tz: string; children?: React.ReactNode }) {
  const left = h.rated === null ? null : Math.max(0, h.rated - h.used);
  return (
    <li className="grid min-w-0 gap-1.5 py-3 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-wrap items-center gap-2"><strong className="font-medium [overflow-wrap:anywhere]">{h.name}</strong>{h.low && <StatusBadge tone="warning">{left === 0 ? "Sudah habis" : "Hampir habis"}</StatusBadge>}{h.removed_at && <StatusBadge tone="neutral">Dilepas</StatusBadge>}</span>
      <span className="text-sm">{`Terpakai ${num.format(h.used)}${h.rated === null ? "" : ` dari ${num.format(h.rated)}`} ${unit}${left === null || h.removed_at ? "" : `, tinggal ${num.format(left)}`}`}</span>
      {h.rated !== null && !h.removed_at && <progress className="h-2 w-full max-w-md appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary" max={h.rated} value={Math.min(h.used, h.rated)} aria-label={`Pemakaian ${h.name}`} />}
      <span className={muted}>{headFacts(h, tz)}</span>
      {h.reading && <span className={muted}>{`Dicocokkan ${when(h.reading.at, tz)}: mesin ${num.format(h.reading.machine)}, aplikasi ${num.format(h.reading.counted)}${h.reading.reason ? `. ${h.reading.reason}` : ""}`}</span>}
      {h.removed_at && <span className={muted}>{`Dilepas ${when(h.removed_at, tz)}. ${h.removed_reason}`}</span>}
      {children}
    </li>
  );
}

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ id }, q] = [await params, await searchParams];
  const p = await loadDevice(id);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "not-found") notFound();
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kartu alat", page: "/logbook/alat", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const { d, ctx, life } = p;
  const x = d.device;
  const open = d.reports.filter((r) => !r.closed_at);
  const closed = d.reports.filter((r) => r.closed_at);
  const c = x.card;
  const facts: [string, React.ReactNode][] = [
    ["Nomor seri", c?.serial_no], ["Nomor izin edar", c?.permit_no], ["Tanggal beli", c?.bought_on && date(c.bought_on)], ["Garansi", c?.warranty_until && <WarrantyText key="g" d={x} today={d.today} />],
    ["Teknisi", c?.technician_name], ["Telepon teknisi", c?.technician_phone && <a key="t" href={`tel:${c.technician_phone.replace(/[ -]/g, "")}`} className="font-medium text-primary underline underline-offset-2">{c.technician_phone}</a>],
  ];
  const known = facts.filter(([, v]) => v);
  const of = { ctx, branch: x.branch_id, device: { id: x.id, label: x.label } }, unit = unitOf(x.type), on = life.heads.filter((h) => !h.removed_at), off = life.heads.filter((h) => h.removed_at);
  const tomorrow = new Date(Date.parse(`${d.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const expenses = p.expenses.map((e) => ({ id: e.id, name: `${date(e.on)}, ${e.description}, ${rp(e.amount)}` }));
  const RepairNote = ({ e }: { e: DeviceEntry }) => {
    const n = life.repairs[e.id];
    if (!n && !life.can_note) return null;
    return (
      <span className="grid min-w-0 justify-items-start gap-1">
        {n && <span className={muted}>{[n.parts && `Suku cadang: ${n.parts}`, n.cost !== null && `Biaya ${rp(n.cost)}`].filter(Boolean).join(" · ")}</span>}
        {n?.file_id && ["owner", "admin_pusat", "auditor", "manager", "facility_head"].includes(d.role) && <a className="text-sm font-medium text-primary underline underline-offset-2" href={`/logbook/alat/berkas/${n.file_id}`}>Unduh nota</a>}
        {life.can_note && <RepairNoteSheet {...of} entry={e.id} title={`${KIND_LABEL[e.kind]}, ${date(e.performed_on)}`} parts={n?.parts ?? null} expense={n?.expense_id ?? null} expenses={expenses} />}
      </span>
    );
  };
  const history: typeof HISTORY = [HISTORY[0], ...HISTORY.slice(1), ...(life.can_note || Object.keys(life.repairs).length > 0 ? [{ id: "rincian", label: "Suku cadang & biaya", cell: (e: DeviceEntry) => <RepairNote e={e} /> }] : [])];
  const repair = d.can_report && (x.down || open.length > 0);
  return (
    <DetailPage as="section" title={x.label} subtitle={`${DEVICE_TYPE[x.type] ?? "Alat"} · ${d.branch_name}`} avatar={<Cpu aria-hidden="true" />}
      back={{ label: TITLE, href: `/logbook/alat${p.wide ? `?cabang=${x.branch_id}` : ""}` }} status={deviceState(x)}
      actionSlot={d.can_report && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {x.active && <Button asChild variant="outline"><Link href={`/logbook/alat/lapor?alat=${x.id}`}><TriangleAlert aria-hidden="true" />Laporkan Alat Bermasalah</Link></Button>}
          {repair && <RepairForm ctx={ctx} device={x} open={open} />}
          {x.active && !life.trip && d.role === "manager" && d.can_edit && <TripSheet {...of} tomorrow={tomorrow} />}
        </div>
      )}
      sections={[
        ...(q.baru === "pindah" && !x.active ? [{ id: "pindah-ok", label: "Alat dipindahkan", bare: true, content: <SuccessNotice message={`Alat dipindahkan ke ${life.moves[0]?.to ?? "cabang lain"}. Di sini tinggal riwayatnya.`} /> }] : []),
        ...(life.trip ? [{ id: "servis", label: "Sedang dibawa servis", content: (
          <div className="grid min-w-0 gap-3 text-sm">
            <p className="m-0 [overflow-wrap:anywhere]">{`${life.trip.note ?? "Tidak bisa dipakai"}. Sejak ${when(life.trip.from, p.zone)}, ${life.trip.until ? `bisa dipakai lagi mulai ${when(life.trip.until, p.zone)}` : "belum tahu kapan kembali"}.`}</p>
            <div className="flex min-w-0 flex-wrap items-start gap-2">{d.can_edit && <TripBack {...of} trip={life.trip.id} />}{BOOKERS.includes(ctx.r) && <Button asChild variant="outline" size="sm"><Link href={`/jadwal/terdampak?cabang=${x.branch_id}`}><CalendarX2 aria-hidden="true" />Lihat Janji Terdampak</Link></Button>}</div>
          </div>
        ) }] : []),
        ...(q.baru === "lapor" && open.length > 0 ? [{ id: "baru", label: "Laporan disimpan", bare: true, content: <SuccessNotice message={d.role === "manager" ? "Laporan disimpan." : "Laporan disimpan. Manajer cabang sudah diberi tahu."} /> }] : []),
        ...(open.length > 0 || x.down ? [{
          id: "masalah", label: "Masalah yang belum selesai",
          content: (
            <div className="grid min-w-0 gap-3">
              {open.length > 0 ? <Reports rows={open} tz={p.zone} /> : <p className="m-0 text-sm">Catatan terakhir di logbook menyatakan alat ini tidak dipakai.</p>}
              {x.down && BOOKERS.includes(ctx.r) && (
                <Button asChild variant="outline" size="sm" className="justify-self-start"><Link href={`/jadwal/terdampak?cabang=${x.branch_id}`}><CalendarX2 aria-hidden="true" />Lihat Janji Terdampak</Link></Button>
              )}
            </div>
          ),
        }] : []),
        ...(COUNTS.has(x.type) || life.heads.length > 0 ? [{ id: "kepala", label: "Kepala dan kartrid", content: (
          <div className="grid min-w-0 gap-4">
            {on.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{`Belum ada yang dipasang. Setelah dicatat, ${unit} dihitung sendiri dari catatan sesi.`}</p>
              : <ul className="m-0 grid list-none divide-y divide-border p-0">{on.map((h) => <HeadRow key={h.id} h={h} unit={unit} tz={p.zone}>{life.can_head && <span className="flex min-w-0 flex-wrap gap-2"><CounterSheet {...of} head={h} unit={unit} /><HeadSheet {...of} head={h} today={d.today} unit={unit} hifu={x.type === "hifu"} /><HeadOffSheet {...of} head={h} /></span>}</HeadRow>)}</ul>}
            {life.loose > 0 && <p className={muted}>{`${num.format(life.loose)} ${unit} belum masuk ke kepala mana pun karena ukuran kartrid di catatan sesi tidak ada di daftar ini.`}</p>}
            {life.can_head && <div><HeadSheet {...of} today={d.today} unit={unit} hifu={x.type === "hifu"} /></div>}
            {off.length > 0 && <details className="min-w-0"><summary className="cursor-pointer text-sm font-medium">{`Yang sudah dilepas (${off.length})`}</summary><ul className="m-0 mt-3 grid list-none divide-y divide-border p-0">{off.map((h) => <HeadRow key={h.id} h={h} unit={unit} tz={p.zone} />)}</ul></details>}
          </div>
        ) }] : []),
        {
          id: "riwayat", label: "Riwayat kalibrasi, perawatan, dan perbaikan",
          content: d.entries.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada catatan untuk alat ini.</p> : (
            <TableOrRows label="Riwayat alat" columns={history} rows={d.entries} rowKey={(e) => e.id} row={(e) => (
              <WorkRow key={e.id} name={`${KIND_LABEL[e.kind]}, ${date(e.performed_on)}`} detail={e.performer_name} badge={<Marks e={e} />}>{detail(e) && <p className={muted}>{detail(e)}</p>}<RepairNote e={e} /></WorkRow>
            )} />
          ),
        },
        ...(life.earlier.length > 0 ? [{ id: "sebelumnya", label: "Riwayat di cabang sebelumnya", content: (
          <ul className="m-0 grid list-none divide-y divide-border p-0 text-sm">{life.earlier.map((e) => <li key={e.id} className="flex min-w-0 flex-wrap items-center gap-2 py-3 first:pt-0 last:pb-0"><span className="min-w-0 [overflow-wrap:anywhere]">{`${date(e.performed_on)}, ${KIND_LABEL[e.kind]}, ${e.performer_name} (${e.branch})`}</span><StatusBadge tone={RESULT[e.result].tone}>{RESULT[e.result].label}</StatusBadge></li>)}</ul>
        ) }] : []),
        ...(closed.length > 0 ? [{ id: "selesai", label: "Laporan yang sudah selesai", content: <Reports rows={closed} tz={p.zone} /> }] : []),
        {
          id: "kartu", label: "Data alat", side: true,
          content: (
            <div className="grid min-w-0 gap-3">
              {known.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{d.can_edit ? "Belum diisi." : "Belum diisi. Manajer yang melengkapinya."}</p> : (
                <dl className="m-0 grid min-w-0 gap-2 text-sm">{known.map(([k, v]) => <div key={k} className="grid min-w-0 gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
              )}
              {d.can_edit && <CardForm ctx={ctx} device={x} today={d.today} />}
            </div>
          ),
        },
        ...(life.moves.length > 0 || (life.can_move && p.others.length > 0) ? [{ id: "cabang", label: "Cabang", side: true, content: (
          <div className="grid min-w-0 gap-3 text-sm">
            {life.moves.length > 0 && <ul className="m-0 grid list-none gap-2 p-0">{life.moves.map((m) => <li key={m.at} className="[overflow-wrap:anywhere]">{`${m.from} ke ${m.to}`}<span className={`${muted} block`}>{`${when(m.at, p.zone)}, ${m.by}. ${m.reason}`}</span></li>)}</ul>}
            {life.can_move && p.others.length > 0 && <MoveSheet {...of} branches={p.others} />}
          </div>
        ) }] : []),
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
                      <span className={s ? undefined : "text-muted-foreground"}>{s ? <>{`Tiap ${s.interval_days} hari, berikutnya `}<span className="whitespace-nowrap">{date(s.next_due_on)}</span></> : "Belum ada jadwal"}</span>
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
      <Suspense fallback={<LoadingList label="Memuat kartu alat" record />}><Body {...props} /></Suspense></Announcer>
    </main>
  );
}
