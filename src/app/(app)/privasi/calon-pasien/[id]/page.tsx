// One request of a person who is not a patient (ACCESS-13): who to call, what would be cleared, and the answer. After the clearing it is the report.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DetailPage, PageTitle } from "../../../../../components/templates/templates";
import { BlockedState, EmptyState, LoadingList, PermissionState, SuccessNotice } from "../../../../../components/ui/states";
import { formatPhone } from "../../../../../lib/phone";
import { seenOf } from "../../../../../modules/privacy/contacts/contacts";
import { timeLeft } from "../../labels";
import { loadContact } from "../data";
import { BLOCKED, CONTACTS, count, fmt, KIND, METHOD, REASON, SOURCE, STATE, TOLD } from "../labels";
import { DecideForm } from "./form";
import { ReadyText } from "../../../../../components/ui/ready-text";
import { clearingAsked } from "../../../../../lib/ready-messages";

export const metadata: Metadata = { title: "Permintaan Calon Pasien" };
const DONE: Record<string, string> = {
  cleared: "Data orang ini sudah dihapus.", held: "Permintaan ditunda.", declined: "Permintaan ditutup, datanya tidak dihapus.", answered: "Pertanyaan ditandai sudah dijawab.",
};
type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string }> };

async function Body({ params, searchParams }: Props) {
  const d = await loadContact((await params).id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title={CONTACTS.label} /><PermissionState object="permintaan calon pasien" roles={["owner", "admin_pusat"]} role={d.role} /></>;
  if (d.kind === "not_found") return <><PageTitle title={CONTACTS.label} back={CONTACTS} /><EmptyState message="Permintaan ini tidak ditemukan." /></>;
  const r = d.v.r;
  const facts = d.v.facts;
  const ok = (await searchParams).ok;
  const waits = r.state === "open" || r.state === "held";
  const what = count(r.now_leads, r.now_conversations, r.now_messages);
  const line = "m-0 text-sm [overflow-wrap:anywhere]";
  // The chat and the lead open for the owner only (pesan, lead READERS); an Admin Pusat calls the number.
  const open = waits && d.role === "owner" ? [
    ...(r.conversation_id ? [{ label: "Buka Chat", href: `/pesan/${r.conversation_id}` }] : []), ...(r.lead_id ? [{ label: "Buka Lead", href: `/lead/${r.lead_id}` }] : []),
  ] : [];
  return (
    <DetailPage as="section" title={KIND[r.kind]} back={CONTACTS} status={STATE[r.state]} subtitle={`${SOURCE[r.source]}${r.branch_name ? ` · ${r.branch_name}` : ""}`} secondary={open}
      facts={[
        ...(waits ? [["Nomor", r.phone ? <a key="t" href={`tel:${r.phone}`} className="-my-3 inline-block py-3 font-medium text-primary tabular-nums underline-offset-2 hover:underline">{formatPhone(r.phone)}</a> : "Tidak tercatat"] as [string, React.ReactNode]] : []),
        ...(r.kind === "expired" ? [] : [["Diminta", fmt(r.asked_at)] as [string, React.ReactNode]]), // by time (0264): nobody asked
        ...(waits ? [["Tenggat", `${fmt(r.due_at)}, ${timeLeft(Math.floor((new Date(r.due_at).getTime() - new Date().getTime()) / 60_000))}`] as [string, React.ReactNode]] : []),
        [r.kind === "expired" ? "Dihapus oleh" : "Diteruskan", r.created_by],
      ]}
      sections={[
        ...(r.decided_at ? [{ id: "hasil", label: r.state === "held" ? "Ditunda" : "Hasil", content: (
          <div className="grid min-w-0 gap-1">
            {r.state === "cleared" && <p className={line}>{`Dihapus: nama, nomor, catatan, dan isi chat dari ${count(r.lead_count, r.conversation_count, r.message_count)}. Sumber, tahap, dan tanggalnya tetap ada untuk laporan.`}</p>}
            {r.reason_code && <p className={line}>{REASON[r.reason_code]}</p>}
            {r.checked_method && <p className={line}>{`Pemilik nomor dipastikan: ${METHOD[r.checked_method].toLowerCase()}`}</p>}
            <p className="m-0 text-sm text-muted-foreground">{[fmt(r.decided_at), r.decided_by, r.told_channel && `dikabari lewat ${TOLD[r.told_channel]}`].filter(Boolean).join(" · ")}</p>
          </div>
        ) }] : []),
        ...(waits ? [{ id: "jawab", label: r.kind === "question" ? "Jawab orangnya" : "Jawaban", content: (
          <div className="grid min-w-0 gap-4">
            {r.kind === "question"
              ? <p className={line}>Hubungi orangnya dan jelaskan data apa yang disimpan klinik, untuk apa, dan berapa lama. Lalu catat di sini.</p>
              : r.blocked ? <BlockedState {...BLOCKED[r.blocked]} />
              : <p className={line}>{`Yang akan dihapus: nama, nomor, catatan, dan isi chat dari ${what}.`}</p>}
            {r.kind === "erase" && !r.blocked && <ReadyText name="Pesan setelah datanya dihapus" text={clearingAsked(facts, new Date(r.asked_at), new Date())} phone={r.phone} note="Setelah dihapus, nomornya tidak ada lagi di aplikasi. Buka chatnya di ponsel klinik dulu, hapus datanya di sini, lalu kirim pesan ini." />}
            <DecideForm ctx={d.ctx} id={r.id} question={r.kind === "question"} clearable={!r.blocked} held={r.state === "held"} what={what} seen={seenOf(r)} />
          </div>
        ) }] : []),
      ]}>
      {ok && DONE[ok] && ok === r.state && <SuccessNotice message={DONE[ok]} />}
    </DetailPage>
  );
}

// The <main> is the frame's (../layout.tsx): from t4 the list stands beside this page.
export default function Page(props: Props) {
  return <Suspense fallback={<><PageTitle title={CONTACTS.label} back={CONTACTS} /><LoadingList label="Memuat permintaan" /></>}><Body {...props} /></Suspense>;
}
