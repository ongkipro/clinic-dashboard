// Program Member (MF-5, 0517): levels by deposit, with who is a member now, who ends soon and what was given. Owner makes and ends a level; Admin Pusat and Marketing read.
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { rp } from "../../kasir/labels";
import { loadLevels } from "./data";
import { EndLevel } from "./forms";

export const metadata: Metadata = { title: "Program Member" };
const Two = ({ a, b }: { a: string; b: string }) => <span className="grid min-w-0 gap-0.5"><span>{a}</span><span className="text-xs text-muted-foreground">{b}</span></span>;

async function Body() {
  const d = await loadLevels();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Program Member" object="Program Member" page="/katalog/member" role={d.role} />;
  const owner = d.ctx.r === "owner";
  return (
    <ListPage noun="level" as="section" title="Program Member" subtitle="Pasien menaruh deposit dan mendapat potongan selama masa membernya. Depositnya tetap Saldo pasien."
      primaryAction={owner ? { label: "Buat Level", href: "/katalog/member/baru", icon: <Plus /> } : undefined}
      state={d.levels.length === 0 ? { kind: "empty", message: owner ? "Belum ada level, jadi program member belum berjalan. Buat level pertama untuk menyalakannya." : "Belum ada level, jadi program member belum berjalan. Level dibuat oleh Owner." } : { kind: "rows" }}>
      <DataTable caption="Level member" from="48em" rows={d.levels} rowKey={(r) => r.id} columns={[
        { id: "level", label: "Level", cell: (r) => <ItemCell name={r.name} badge={r.active ? undefined : <StatusBadge tone="neutral">Ditutup</StatusBadge>} /> },
        { id: "deposit", label: "Deposit", numeric: true, cell: (r) => <Two a={rp(r.deposit)} b={`${r.days} hari`} /> },
        { id: "potongan", label: "Potongan", cell: (r) => <Two a={`${r.percent}%`} b={r.items.length === 0 ? "Semua tindakan" : r.items.length <= 2 ? r.items.join(", ") : `${r.items[0]} dan ${r.items.length - 1} tindakan lain`} /> },
        { id: "member", label: "Member sekarang", numeric: true, cell: (r) => <Two a={String(r.members)} b={r.ending > 0 ? `${r.ending} berakhir dalam 14 hari` : `${r.joined} kali bergabung`} /> },
        { id: "diberikan", label: "Potongan diberikan", numeric: true, cell: (r) => rp(r.discount) },
        ...(owner ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: (typeof d.levels)[number]) => (r.active ? <EndLevel ctx={d.ctx} level={r.id} name={r.name} /> : null) }] : []),
      ]} />
    </ListPage>
  );
}

export default function ProgramMemberPage() {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={3} />}><Body /></Suspense></main>;
}
