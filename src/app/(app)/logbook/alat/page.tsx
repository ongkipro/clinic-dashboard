// Kartu Alat (/logbook/alat; migration 0367): the devices of a branch, those that need somebody first: cannot be used, reported, then the rest. Next due date and
// warranty beside each. Devices are added and switched off in Pengaturan > Ruang, Bed & Alat; their schedules are set on the card or in the logbook.
import type { Metadata } from "next";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { type DeviceCard, unscheduled } from "../../../../modules/safety/devices";
import { DEVICE_TYPE } from "../labels";
import { AskBranch } from "../../pembelian/frame";
import { loadDevices } from "./data";
import type { LifeRow } from "../../../../modules/safety/device-life";
import { DeviceState, LifeNote, DueText, WarrantyText } from "./parts";

export const metadata: Metadata = { title: "Kartu Alat" };
const TITLE = "Kartu Alat";
const type = (d: DeviceCard) => DEVICE_TYPE[d.type] ?? "Alat";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadDevices(typeof q.cabang === "string" ? q.cabang : undefined);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kartu alat", page: "/logbook/alat", role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/logbook/alat" ask="Cabang mana yang ingin dilihat?" about="Kartu alat disimpan per cabang." /></ListPage>;
  const { d, wide, branch, life } = p;
  const more = (x: DeviceCard): LifeRow | undefined => life[x.id];
  const without = unscheduled(d.devices);
  const columns: [DataColumn<DeviceCard>, ...DataColumn<DeviceCard>[]] = [
    { id: "alat", label: "Alat", fill: true, cell: (x) => <ItemCell name={x.label} code={type(x)} href={`/logbook/alat/${x.id}`} /> },
    { id: "keadaan", label: "Keadaan", cell: (x) => <span className="flex min-w-0 flex-wrap gap-1"><DeviceState d={x} /><LifeNote x={more(x)} tz={p.zone} /></span> },
    { id: "jadwal", label: "Jadwal berikutnya", cell: (x) => <DueText d={x} /> },
    { id: "garansi", label: "Garansi", cell: (x) => <WarrantyText d={x} today={d.today} /> },
  ];
  return (
    <ListPage noun="alat" as="section" title={TITLE} subtitle="Keadaan, jadwal, dan garansi setiap alat di cabang ini."
      primaryAction={d.can_report && d.devices.some((x) => x.active) ? { label: "Laporkan Alat Bermasalah", href: "/logbook/alat/lapor", icon: <TriangleAlert aria-hidden="true" /> } : undefined}
      branch={<BranchSelect ctx={p.ctx} branches={p.branches} active={branch.id} path="/logbook/alat" />}
      secondary={d.role === "manager" ? [{ label: "Atur Alat", href: "/pengaturan/cabang/ruang" }] : undefined}
      toolbar={without.length > 0 && (
        <p className="m-0 min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {`${without.length} alat aktif belum punya jadwal kalibrasi atau perawatan: ${without.slice(0, 5).map((x) => x.label).join(", ")}${without.length > 5 ? `, dan ${without.length - 5} lainnya` : ""}. `}
          <Link href={`/logbook?tab=calibration${wide ? `&cabang=${branch.id}` : ""}`} className="font-medium text-primary underline underline-offset-2">Lihat Jadwal Alat</Link>
        </p>
      )}
      state={d.devices.length === 0 ? { kind: "empty", message: "Belum ada alat di cabang ini. Manajer menambahkannya di Pengaturan › Ruang, Bed & Alat." } : { kind: "rows" }}>
      <TableOrRows label="Alat" columns={columns} rows={d.devices} rowKey={(x) => x.id} row={(x) => (
        <WorkRow key={x.id} href={`/logbook/alat/${x.id}`} name={x.label} detail={type(x)} badge={<span className="flex min-w-0 flex-wrap gap-1"><DeviceState d={x} /><LifeNote x={more(x)} tz={p.zone} /></span>}>
          <dl className="m-0 grid min-w-0 grid-cols-2 gap-3 text-sm">
            <div className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">Jadwal berikutnya</dt><dd className="m-0"><DueText d={x} /></dd></div>
            <div className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">Garansi</dt><dd className="m-0"><WarrantyText d={x} today={d.today} /></dd></div>
          </dl>
        </WorkRow>
      )} />
    </ListPage>
  );
}

export default function DevicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={4} /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
