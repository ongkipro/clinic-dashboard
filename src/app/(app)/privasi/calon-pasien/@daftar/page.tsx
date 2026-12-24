// The list of Permintaan Calon Pasien, beside the open request from t4 (../layout.tsx; ACCESS-12, -13, -30): people who never became a patient and ask to be removed, or ask about
// their data. The open ones first; a finished row is the report of the clearing. No name, number or message stands in this list.
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { ContactRow } from "../../../../../modules/privacy/contacts/contacts";
import { timeLeft } from "../../labels";
import { EXPIRED } from "../../lewat-masa-simpan/labels";
import { segments } from "../../permintaan/view";
import { loadContacts } from "../data";
import { CONTACTS, count, fmt, KIND, SOURCE, STATE, TOLD } from "../labels";

const sub = "block text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]";
const waiting = (r: ContactRow) => r.state === "open" || r.state === "held";

async function Body({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const d = await loadContacts();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <><PageTitle title={CONTACTS.label} /><PermissionState object="permintaan calon pasien" roles={["owner", "admin_pusat"]} role={d.kind === "forbidden" ? d.role : undefined} /></>;
  const done = (await searchParams).status === "selesai";
  const rows = d.v.filter((r) => waiting(r) !== done);
  const now = new Date().getTime();
  const left = (r: ContactRow) => Math.floor((new Date(r.due_at).getTime() - now) / 60_000);
  const badge = (r: ContactRow) => (
    <span className="inline-flex flex-wrap gap-1.5">
      <StatusBadge tone={STATE[r.state].tone}>{STATE[r.state].label}</StatusBadge>
      {r.state === "open" && left(r) < 0 && <StatusBadge tone="danger">Lewat tenggat</StatusBadge>}
    </span>
  );
  const from = (r: ContactRow) => `${SOURCE[r.source]}${r.branch_name ? `, ${r.branch_name}` : ""}`;
  const result = (r: ContactRow) => [r.decided_at && fmt(r.decided_at), r.decided_by, r.state === "cleared" && count(r.lead_count, r.conversation_count, r.message_count), r.told_channel && `dikabari lewat ${TOLD[r.told_channel]}`].filter(Boolean).join(" · ");
  const columns: [DataColumn<ContactRow>, ...DataColumn<ContactRow>[]] = [
    { id: "minta", label: "Permintaan", cell: (r) => <ItemCell name={KIND[r.kind]} href={`${CONTACTS.href}/${r.id}`} code={from(r)} /> },
    { id: "diminta", label: "Diminta", cell: (r) => <>{fmt(r.asked_at)}<span className={sub}>Diteruskan {r.created_by}</span></> },
    done ? { id: "hasil", label: "Hasil", cell: (r) => result(r) }
      : { id: "tenggat", label: "Tenggat", cell: (r) => <>{fmt(r.due_at)}<span className={sub}>{timeLeft(left(r))}</span></> },
    { id: "status", label: "Status", cell: badge },
  ];
  const n = (v: boolean) => d.v.filter((r) => waiting(r) !== v).length;
  return (
    <ListPage pane as="section" title={CONTACTS.label} subtitle="Orang yang belum pernah menjadi pasien dan bertanya tentang datanya atau minta dihapus. Dijawab dalam 3×24 jam."
      tabs={segments("calon-pasien", d.role)} secondary={[{ label: EXPIRED.label, href: EXPIRED.href }]}
      filters={d.v.length === 0 ? undefined : [
        { label: "Menunggu", href: CONTACTS.href, active: !done, count: n(false) }, { label: "Selesai", href: `${CONTACTS.href}?status=selesai`, active: done, count: n(true) },
      ]}
      state={d.v.length === 0 ? { kind: "empty", message: "Belum ada permintaan. Staf meneruskannya dari halaman chat atau lead." }
        : rows.length === 0 ? { kind: "filtered-empty", message: done ? "Belum ada permintaan yang selesai." : "Tidak ada permintaan yang menunggu.", clearHref: done ? CONTACTS.href : `${CONTACTS.href}?status=selesai` } : { kind: "rows" }}>
      <TableOrRows label="Permintaan calon pasien" columns={columns} rows={rows} rowKey={(r) => r.id} row={(r) => (
        <WorkRow key={r.id} name={KIND[r.kind]} href={`${CONTACTS.href}/${r.id}`} badge={badge(r)} detail={`${from(r)} · ${done ? result(r) : `Tenggat ${fmt(r.due_at)}, ${timeLeft(left(r))}`}`} />
      )} />
    </ListPage>
  );
}

export default function DaftarCalonPasien({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  return <Suspense fallback={<ListPage pane as="section" title={CONTACTS.label} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
