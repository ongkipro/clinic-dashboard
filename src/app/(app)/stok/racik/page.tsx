// Racik Persediaan (GF-10, 0548): the formulas and what was made at one branch. Off until the owner switches it on.
import { cn } from "cn";
import { FlaskConical } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import type { Role } from "../../../../auth/policy";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { Making, Need } from "../../../../modules/inventory/making";
import { muted, NotOkState, Section, wideRole } from "../frame";
import { date, qty, UNFIT_LABEL, when } from "../labels";
import { loadHome, RACIK_ROLES } from "./data";
import { SwitchSheet } from "./forms";
import { keeps, STATE, TITLE } from "./labels";

export const metadata: Metadata = { title: TITLE };
const need = (n: Need, unit: string) => (n.weekly === null ? "Belum ada pemakaian" : `${qty(Math.round(Number(n.weekly) * 10) / 10, unit)} per minggu`);

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams, x = await loadHome(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (x.kind !== "ok") return <NotOkState d={x} title={TITLE} page="/stok/racik" roles={[...RACIK_ROLES] as Role[]} />;
  const { on, switched, formulas, makings } = x.data, maker = x.role === "pharmacist", owner = x.role === "owner";
  const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
  const state = (m: Making) => (Number(m.left) === 0 ? <StatusBadge tone="neutral">Habis</StatusBadge> : m.unfit ? <StatusBadge tone="danger">{UNFIT_LABEL[m.unfit] ?? "Jangan dipakai"}</StatusBadge> : <StatusBadge tone="success">Bisa dipakai</StatusBadge>);
  return (
    <ListPage as="section" title={TITLE} subtitle="Racikan yang dibuat lebih dulu dari formula apoteker, untuk resep dan ruang tindakan."
      branch={wideRole(x.role) && <BranchSelect ctx={{ b: "" }} branches={x.branches} active={x.branch.id} path="/stok/racik" />}
      primaryAction={maker ? { label: "Tulis Formula", href: "/stok/racik/formula/baru" } : undefined} state={{ kind: "rows" }}>
      {(owner || !on) && (
        <Section id="aktif" title={on ? "Aktif" : "Belum aktif"} description={on ? undefined : "Formula sudah bisa ditulis dan dirilis. Membuatnya menunggu Owner."}>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <p className={muted}>{switched ? `${on ? "Dinyalakan" : "Dimatikan"} ${when(switched.at)}${switched.by ? ` oleh ${switched.by}` : ""}${switched.note ? `. ${switched.note}` : ""}` : owner ? "Nyalakan bila izin klinik mencakup membuat racikan untuk persediaan." : "Belum pernah dinyalakan."}</p>
            {owner && <SwitchSheet ctx={x.ctx} on={on} />}
          </div>
        </Section>
      )}
      <Section id="formula" title="Formula" description={`Berlaku di semua cabang. Pemakaian dan stok dihitung untuk ${x.branch.name}.`}>
        {formulas.length === 0 ? <p className={muted}>{maker ? "Belum ada formula. Mulai dari Tulis Formula." : "Apoteker belum menulis formula."}</p> : (
          <DataTable caption="Formula" rows={formulas} rowKey={(f) => f.id} columns={[
            { id: "racikan", label: "Racikan", cell: (f) => <ItemCell name={f.item.name} href={`/stok/racik/formula/${f.id}`} code={`Versi ${f.version}, untuk ${qty(Number(f.yield), f.item.unit)}`} /> },
            { id: "status", label: "Status", cell: (f) => <StatusBadge tone={STATE[f.state].tone}>{STATE[f.state].label}</StatusBadge> },
            { id: "batas", label: "Batas pakai", cell: (f) => keeps(f.use_by_days) },
            { id: "stok", label: "Stok sekarang", numeric: true, cell: (f) => qty(Number(f.need.stock), f.item.unit) },
            { id: "pakai", label: "Pemakaian", numeric: true, cell: (f) => need(f.need, f.item.unit) },
            ...(maker ? [{ id: "aksi", label: "Aksi", numeric: true, off: (f: (typeof formulas)[number]) => !on || f.state !== "released", cell: (f: (typeof formulas)[number]) => (on && f.state === "released" ? <Link className={button} href={`/stok/racik/formula/${f.id}/buat`} aria-label={`Buat ${f.item.name}`}><FlaskConical aria-hidden="true" /> Buat</Link> : "Tidak ada") }] : []),
          ]} />
        )}
      </Section>
      <Section id="dibuat" title="Yang sudah dibuat" description={makings.length === 100 ? "100 racikan terakhir di cabang ini." : undefined}>
        {makings.length === 0 ? <p className={muted}>Belum ada racikan persediaan di cabang ini.</p> : (
          <DataTable caption="Racikan yang sudah dibuat" rows={makings} rowKey={(m) => m.id} columns={[
            { id: "racikan", label: "Racikan", cell: (m) => <ItemCell name={m.item.name} href={`/stok/racik/${m.id}`} code={`Batch ${m.batch_no}`} /> },
            { id: "dibuat", label: "Dibuat", cell: (m) => `${when(m.at)}${m.by ? `, ${m.by}` : ""}` },
            { id: "batas", label: "Batas pakai", cell: (m) => date(m.use_by) },
            { id: "sisa", label: "Sisa", numeric: true, cell: (m) => `${qty(Number(m.left), m.item.unit)} dari ${qty(Number(m.quantity))}` },
            { id: "status", label: "Status", cell: state },
          ]} />
        )}
      </Section>
    </ListPage>
  );
}

export default function RacikPersediaanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense></main>;
}
