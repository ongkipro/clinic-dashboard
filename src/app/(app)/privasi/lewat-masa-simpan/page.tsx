// Lewat Masa Simpan (/privasi/lewat-masa-simpan; ACCESS-12, -13, 0264): chats and leads of people who never became a patient and had no contact for
// the keeping period. A draft: while no keeping rule is in force the page only shows them and says so. With a rule a privacy officer clears one person
// at a time (?pilih=) and sees that person's number, to tell them first. No name, number or message stands in the list. Reached from Permintaan Calon Pasien.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { BlockedState, LoadingList, PermissionState, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type DueContact, dueContacts, duePhone } from "../../../../modules/privacy/contacts/contacts";
import { officerFrame } from "../calon-pasien/data";
import { CONTACTS } from "../calon-pasien/labels";
import { ExpireForm } from "./form";
import { countOf, day, EXPIRED, idOf, WAITS } from "./labels";

export const metadata: Metadata = { title: "Lewat Masa Simpan — Clinic Dashboard" };
type Q = { pilih?: string | string[]; ok?: string | string[] };

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const d = await officerFrame(async (db) => {
    const due = await dueContacts(db);
    const picked = due.active ? due.rows.find((r) => !r.blocked && idOf(r) === q.pilih) : undefined;
    return { ...due, picked, phone: picked ? await duePhone(db, picked) : null };
  });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <><PageTitle title={EXPIRED.label} back={CONTACTS} /><PermissionState object="data yang lewat masa simpan" roles={["owner", "admin_pusat"]} role={d.kind === "forbidden" ? d.role : undefined} /></>;
  const { active, months, rows, picked, phone } = d.v;
  const name = (r: DueContact) => (r.conversation_id ? "Chat WhatsApp" : "Lead");
  const href = (r: DueContact) => (active && !r.blocked ? `${EXPIRED.href}?pilih=${idOf(r)}` : undefined);
  const what = (r: DueContact) => `${countOf(r)}${r.files > 0 ? `, ${r.files} foto atau file` : ""}`;
  const badge = (r: DueContact) => (r.blocked ? <StatusBadge tone="warning">{WAITS[r.blocked]}</StatusBadge> : <StatusBadge tone="neutral">{active ? "Bisa dihapus" : "Belum dihapus"}</StatusBadge>);
  const columns: [DataColumn<DueContact>, ...DataColumn<DueContact>[]] = [
    { id: "dari", label: "Asal", cell: (r) => <ItemCell name={name(r)} href={href(r)} code={r.branch_name ?? undefined} /> },
    { id: "terakhir", label: "Kontak terakhir", cell: (r) => day(r.last_contact_at) },
    { id: "isi", label: "Yang disimpan", fill: true, cell: what },
    { id: "status", label: "Status", cell: badge },
  ];
  return (
    <ListPage as="section" title={EXPIRED.label} back={CONTACTS}
      subtitle={`Orang yang belum pernah menjadi pasien dan tidak menghubungi klinik selama ${months} bulan.`}
      toolbar={(
        <div className="grid min-w-0 gap-4 empty:hidden">
          {q.ok === "1" && <SuccessNotice message="Data orang itu sudah dihapus. Laporannya ada di Permintaan Calon Pasien, bagian Selesai." />}
          {!active && <BlockedState reason="Penghapusan berkala belum aktif, jadi tidak ada data yang dihapus dari halaman ini" unblock="Lama simpan dan cara mengabari orangnya masih menunggu penasihat hukum. Orang yang meminta datanya dihapus tetap dijawab di Permintaan Calon Pasien" />}
          {active && typeof q.pilih === "string" && !picked && <BlockedState reason="Data yang dipilih tidak bisa dihapus sekarang" unblock="Mungkin orangnya baru menghubungi klinik lagi, atau datanya sudah dihapus. Pilih lagi dari daftar" />}
          {picked && <ExpireForm key={idOf(picked)} ctx={d.ctx} lead={picked.conversation_id ? undefined : picked.lead_id!} conversation={picked.conversation_id ?? undefined} what={countOf(picked)} last={day(picked.last_contact_at)} files={picked.files} phone={phone} owner={d.role === "owner"} />}
        </div>
      )}
      state={rows.length === 0 ? { kind: "empty", message: "Belum ada data yang lewat masa simpan." } : { kind: "rows" }}>
      <TableOrRows label="Data yang lewat masa simpan" columns={columns} rows={rows} rowKey={idOf} row={(r) => (
        <WorkRow key={idOf(r)} name={name(r)} href={href(r)} badge={badge(r)} detail={[r.branch_name, `Kontak terakhir ${day(r.last_contact_at)}`, what(r)].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function LewatMasaSimpanPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={EXPIRED.label} back={CONTACTS} /><LoadingList rows={4} label="Memuat data" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
