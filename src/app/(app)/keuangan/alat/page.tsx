// Harga & Cicilan Alat (GF-6): what the devices cost and what goes out each month, for owner and finance only. It books nothing: an instalment is recorded as Biaya Rutin.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ItemCell } from "../../../../components/templates/person";
import { DataTable } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { devicePrices } from "../../../../modules/safety/device-life";
import { DEVICE_TYPE } from "../../logbook/labels";
import { day, rp } from "../biaya/labels";
import { PriceSheet } from "./forms";

const TITLE = "Harga & Cicilan Alat";
export const metadata: Metadata = { title: TITLE };

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const c = rc.kind === "ok" ? rc.active.context : null;
  if (!c || (c.actingRole !== "owner" && c.actingRole !== "finance")) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "harga alat", page: "/keuangan/alat", role: c?.actingRole }} />;
  const rows = await withTenantContext(await appPool(), c, (db) => devicePrices(db));
  const ctx = renderedContext(c), month = rows.reduce((n, d) => n + (d.running ? d.installment ?? 0 : 0), 0), bought = rows.reduce((n, d) => n + (d.price ?? 0), 0);
  return (
    <ListPage as="section" title={TITLE} subtitle="Harga beli dan cicilan setiap alat. Hanya Owner dan Keuangan yang melihatnya." noun="alat"
      toolbar={rows.length > 0 && <p className="m-0 text-sm text-muted-foreground">{`Cicilan yang masih berjalan ${rp(month)} per bulan. Pembayarannya dicatat di `}<Link href="/keuangan/biaya-rutin" className="font-medium text-primary underline underline-offset-2">Biaya Rutin</Link>.</p>}
      state={rows.length === 0 ? { kind: "empty", message: "Belum ada alat. Manajer menambahkannya di Pengaturan › Ruang, Bed & Alat." } : { kind: "rows" }}>
      <DataTable caption="Daftar alat" rows={rows} rowKey={(d) => d.id} columns={[
        { id: "alat", label: "Alat", cell: (d) => <ItemCell name={d.label} code={[DEVICE_TYPE[d.type] ?? "Alat", d.branch].join(", ")} /> },
        { id: "beli", label: "Dibeli", off: (d) => !d.bought_on, cell: (d) => (d.bought_on ? day(d.bought_on) : "Belum diisi") },
        { id: "harga", label: "Harga beli", numeric: true, total: rp(bought), off: (d) => d.price === null, cell: (d) => (d.price === null ? "Belum diisi" : rp(d.price)) },
        { id: "cicilan", label: "Cicilan per bulan", numeric: true, total: rp(month), off: (d) => !d.running, cell: (d) => (d.installment === null ? "Tidak ada" : d.running ? rp(d.installment) : "Sudah selesai") },
        { id: "tempo", label: "Jatuh tempo", off: (d) => !d.running, cell: (d) => (d.running ? `Tanggal ${d.installment_day}, sampai ${day(d.installment_until!)}` : "Tidak ada") },
        { id: "aksi", label: "Aksi", numeric: true, cell: (d) => <PriceSheet key={d.set_at} ctx={ctx} d={d} /> },
      ]} />
    </ListPage>
  );
}

export default function DevicePricesPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense></main>;
}
