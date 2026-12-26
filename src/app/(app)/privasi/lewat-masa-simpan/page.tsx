// Lewat Masa Simpan (/privasi/lewat-masa-simpan; ACCESS-12, -13, 0264, 0334): chats and leads of people who never became a patient and had no contact
// for the clinic's own keeping period. Off until the clinic's data officer sets the period here with name and date. One person at a time (?pilih=):
// tell them, wait 3x24 hours, clear. No name, number or message stands in the list. Reached from Permintaan Data.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { SURFACE_PANEL } from "../../../../components/ui/form-styles";
import { BlockedState, LoadingList, PermissionState, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { clearingRule, type DueContact, dueContacts, duePhone, readyFacts } from "../../../../modules/privacy/contacts/contacts";
import { officerFrame } from "../calon-pasien/data";
import { CONTACT_LIST } from "../calon-pasien/labels";
import { ClearFlow, RuleForm } from "./form";
import { countOf, day, EXPIRED, idOf, isOpen, NOTICE, NOTICE_CHANNEL, PROPOSED_MONTHS, time, WAITS } from "./labels";

export const metadata: Metadata = { title: "Lewat Masa Simpan" };
type Q = { pilih?: string | string[]; ok?: string | string[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const pick = typeof q.pilih === "string" && UUID.test(q.pilih) ? q.pilih : null;
  const d = await officerFrame(async (db) => {
    const due = await dueContacts(db);
    const picked = due.active && pick ? due.rows.find((r) => !r.blocked && idOf(r) === pick) : undefined;
    return { ...due, picked, phone: picked ? await duePhone(db, picked) : null, rule: await clearingRule(db), facts: await readyFacts(db) };
  });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind !== "ok") return <PermissionState title={EXPIRED.label} back={CONTACT_LIST} object="data yang lewat masa simpan" roles={["owner", "admin_pusat"]} duty="Pelindungan data" role={d.kind === "forbidden" ? d.role : undefined} />;
  const { active, months, rows, picked, phone, rule, facts } = d.v;
  const now = new Date().getTime();
  const today = new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);
  // Planned for later, and not overtaken by a newer decision that starts before it (contact_clearing_months).
  const next = rule.rules.findLast((r) => r.months !== null && r.starts_on > today && !rule.rules.some((x) => x.set_at > r.set_at && x.starts_on <= r.starts_on));
  const name = (r: DueContact) => (r.conversation_id ? "Chat WhatsApp" : "Lead");
  const href = (r: DueContact) => (active && !r.blocked ? `${EXPIRED.href}?pilih=${idOf(r)}` : undefined);
  const what = (r: DueContact) => `${countOf(r)}${r.files > 0 ? `, ${r.files} foto atau berkas` : ""}`;
  const badge = (r: DueContact) => (
    r.blocked ? <StatusBadge tone="warning">{WAITS[r.blocked]}</StatusBadge>
    : !active ? <StatusBadge tone="neutral">Belum dihapus</StatusBadge>
    : !r.outcome ? <StatusBadge tone="warning">Perlu dikabari</StatusBadge>
    : isOpen(r, now) ? <StatusBadge tone="success">Bisa dihapus</StatusBadge>
    : <StatusBadge tone="neutral">{`Bisa dihapus ${time(r.opens_at!)}`}</StatusBadge>);
  const columns: [DataColumn<DueContact>, ...DataColumn<DueContact>[]] = [
    { id: "dari", label: "Asal", cell: (r) => <ItemCell name={name(r)} href={href(r)} code={r.branch_name ?? undefined} /> },
    { id: "terakhir", label: "Kontak terakhir", cell: (r) => day(r.last_contact_at) },
    { id: "isi", label: "Yang disimpan", fill: true, cell: what },
    { id: "status", label: "Status", cell: badge },
  ];
  return (
    <ListPage as="section" title={EXPIRED.label} back={CONTACT_LIST}
      subtitle={active ? `Calon pasien yang tidak menghubungi klinik selama ${months} bulan.` : "Calon pasien yang sudah lama tidak menghubungi klinik."}
      toolbar={(
        <div className="grid min-w-0 gap-4 empty:hidden">
          {q.ok === "simpan" && <SuccessNotice message="Datanya tetap disimpan. Masa simpannya dihitung lagi dari hari ini." />}
          {!active && <BlockedState reason="Penghapusan berkala belum aktif, jadi tidak ada data yang dihapus dari halaman ini" unblock={next ? `Mulai berlaku ${day(next.starts_on)}` : "Petugas pelindungan data klinik menetapkan lama simpannya di bagian Lama simpan"} />}
          {active && pick && (
            <ClearFlow key={pick} ctx={d.ctx} facts={facts} months={months} now={now} picked={picked ? {
              lead: picked.conversation_id ? undefined : picked.lead_id!, conversation: picked.conversation_id ?? undefined, what: countOf(picked), last: day(picked.last_contact_at),
              files: picked.files, phone, owner: d.role === "owner", open: isOpen(picked, now), opens: picked.opens_at && time(picked.opens_at),
              told: picked.outcome && `${NOTICE[picked.outcome]}${picked.channel ? ` lewat ${NOTICE_CHANNEL[picked.channel] ?? picked.channel}` : ""}, ${time(picked.told_at!)}`,
            } : null} />
          )}
          <Disclosure id="lama-simpan" open={!active && !next} tone="heading" summary={rule.months ? `Lama simpan: ${rule.months} bulan` : "Lama simpan: belum aktif"} className={`${SURFACE_PANEL} px-4 py-1 min-[700px]:px-6`}>
            <div className="grid min-w-0 gap-4 pb-4 pt-1">
              <p className="m-0 max-w-[80ch] text-sm text-muted-foreground">
                {`Usulan awalnya ${PROPOSED_MONTHS} bulan. Peraturan tidak menyebut angkanya: klinik wajib menetapkan sendiri dan tidak menyimpan lebih lama dari perlunya (UU 27/2022 Pasal 43, PP 33/2026 Pasal 85 sampai 87). Petugas pelindungan data klinik yang memutuskan dan bisa mengubahnya kapan saja. Data yang sudah dihapus tidak kembali.`}
              </p>
              <RuleForm ctx={d.ctx} months={rule.months} today={today} proposal={PROPOSED_MONTHS} />
              <p className="m-0 max-w-[80ch] text-sm text-muted-foreground">
                Setelah diubah, terbitkan lagi situs klinik supaya Kebijakan Privasi menyebut angka yang sama. {d.role === "owner" && <Link href="/situs" className="font-medium text-primary underline-offset-2 hover:underline">Buka Situs</Link>}
              </p>
              {rule.rules.length > 0 && (
                <div className="grid min-w-0 gap-1">
                  <p className="m-0 text-sm font-medium">Riwayat</p>
                  <ul className="m-0 grid min-w-0 list-none gap-1 p-0 text-sm text-muted-foreground">
                    {rule.rules.map((r) => <li key={r.id} className="[overflow-wrap:anywhere]">{`${r.months ? `${r.months} bulan` : "Tidak aktif"} mulai ${day(r.starts_on)}. Diputuskan ${r.responsible_name}, ${day(r.responsible_on)}. Dicatat ${r.set_by}, ${time(r.set_at)}.`}</li>)}
                  </ul>
                </div>
              )}
            </div>
          </Disclosure>
        </div>
      )}
      state={rows.length === 0 ? { kind: "empty", message: active ? "Belum ada data yang lewat masa simpan." : `Belum ada calon pasien yang lebih dari ${months} bulan tidak menghubungi klinik. Angka itu masih usulan.` } : { kind: "rows" }}>
      <TableOrRows label="Data yang lewat masa simpan" columns={columns} rows={rows} rowKey={idOf} row={(r) => (
        <WorkRow key={idOf(r)} name={name(r)} href={href(r)} badge={badge(r)} detail={[r.branch_name, `Kontak terakhir ${day(r.last_contact_at)}`, what(r)].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function LewatMasaSimpanPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={EXPIRED.label} back={CONTACT_LIST} /><LoadingList rows={4} label="Memuat data" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
