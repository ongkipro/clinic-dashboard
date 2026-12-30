// Mesin EDC & QRIS (MF-7, 0538): the machines each branch takes money with, and how fast and at what cost they pay out. Without any, the cashier is asked nothing.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { FormSection } from "../../../../components/templates/form-page";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { EmptyState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { MACHINE_KIND, type Machine } from "../../../../modules/cashier/machines/model";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { loadMachinePage } from "./data";
import { AddMachine, AddProvider, EditMachine, SwitchMachine } from "./forms";

const TITLE = "Mesin EDC & QRIS";
export const metadata: Metadata = { title: TITLE };
const usual = (m: Machine) => (m.usual_days == null ? "Belum diisi" : m.usual_days === 0 ? "Hari yang sama" : `${m.usual_days} hari`);
const fee = (m: Machine) => (m.fee_percent == null ? "Belum diisi" : `${Number(m.fee_percent).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`);

function List({ ctx, caption, rows }: { ctx: RenderedContext; caption: string; rows: Machine[] }) {
  return (
    <DataTable caption={caption} from="48em" rows={rows} rowKey={(m) => m.id} columns={[
      { id: "nama", label: "Nama", cell: (m) => <ItemCell name={m.name} code={[MACHINE_KIND[m.kind], m.bank].filter(Boolean).join(" · ")} badge={m.active ? undefined : <StatusBadge tone="neutral">Mati</StatusBadge>} /> },
      { id: "cair", label: "Biasanya cair", numeric: true, cell: usual, off: (m) => m.usual_days == null },
      { id: "potongan", label: "Potongan biasanya", numeric: true, cell: fee, off: (m) => m.fee_percent == null },
      { id: "aksi", label: "Aksi", numeric: true, cell: (m) => <span className="flex min-w-0 flex-wrap items-start justify-end gap-2"><EditMachine ctx={ctx} m={m} /><SwitchMachine ctx={ctx} m={m} /></span> },
    ]} />
  );
}

async function Body() {
  const d = await loadMachinePage();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="mesin EDC dan QRIS" page="/keuangan/mesin" role={d.role} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const providers = d.machines.filter((m) => m.branch_id === null), any = providers.length < d.machines.length;
  const ownOf = (branch: string) => d.machines.filter((m) => m.branch_id === branch);
  const without = d.branches.filter((b) => ownOf(b.id).length === 0).map((b) => b.name);
  return (
    <>
      <PageTitle title={TITLE} subtitle="Kasir memilih mesinnya saat menerima uang, lalu mencocokkannya dengan slip saat Tutup Kasir."
        actionSlot={<AddMachine ctx={d.ctx} branches={d.branches} />} />
      {!any && <EmptyState message="Belum ada mesin. Kasir belum ditanya mesinnya, dan Tutup Kasir berjalan seperti biasa." />}
      {d.branches.filter((b) => ownOf(b.id).length > 0).map((b) => (
        <FormSection key={b.id} title={b.name} stacked><List ctx={d.ctx} caption={`Mesin di ${b.name}`} rows={ownOf(b.id)} /></FormSection>
      ))}
      {any && without.length > 0 && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{`Belum ada mesin: ${without.join(", ")}. Kasir di sana belum ditanya mesinnya.`}</p>}
      {d.providers && (
        <FormSection title="Paylater dan voucher platform" description="Berlaku untuk semua cabang. Isi hari cair dan potongannya, supaya uang yang terlambat cair terlihat di Mutasi Pembayaran." stacked>
          {providers.length > 0 && <List ctx={d.ctx} caption="Penyedia" rows={providers} />}
          {d.providers.length > 0 && <div className="justify-self-start"><AddProvider ctx={d.ctx} providers={d.providers} /></div>}
        </FormSection>
      )}
    </>
  );
}

export default function MesinPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={3} />}><Body /></Suspense></main>;
}
