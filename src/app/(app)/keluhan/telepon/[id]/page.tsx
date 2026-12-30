// One follow-up call: the number, the fixed questions, "Tidak Terhubung", the message after two misses, and the doctor's decision about a watched patient.
import type { Metadata } from "next";
import { Phone, UserRound } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { BlockedState, LoadingList, PermissionState } from "../../../../../components/ui/states";
import { QUESTIONS } from "../../../../../modules/treatment/call-questions";
import { CopyButton } from "../../../../(auth)/copy-button";
import { day } from "../../../ruang/record-text";
import { CallSpots } from "../../../ruang/test-spot";
import { when } from "../../labels";
import { Emergency } from "../../triage";
import { loadCall } from "../data";
import { AnswerForm, DecideForm, MissedForm, SentForm } from "../forms";
import { AHEAD, callState, DECIDERS, missingPhoneUnblock, neutralMessage, opening, phoneText, STATE, waits } from "../labels";

export const metadata: Metadata = { title: "Telepon Pasien" };
const TITLE = "Telepon Pasien";
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadCall(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="telepon pasien" page="/keluhan/telepon" role={d.role} />;
  if (d.kind === "not-found" || d.kind === "no-branch") notFound();
  const c = d.call;
  const closed = c.closed_at !== null;
  const due = c.due_on <= d.today || c.ahead;
  const callable = !closed && c.state === "open" && due;
  const text = neutralMessage(c.patient_name, d.branch);
  const yes = c.answers ? QUESTIONS.filter((q) => c.answers![q.code]) : [];
  return (
    <>
      <PageTitle avatar title={c.patient_name} subtitle={`${c.patient_mrn} · Tindak lanjut pasca kunjungan ${day(c.treated_on)}`} back={{ label: TITLE, href: "/keluhan/telepon" }} status={callState(c, d.today)}
        facts={[["Telepon", c.phone ? phoneText(c.phone) : "Belum ada nomor"], ["Jadwal telepon", day(c.due_on)], ...(c.treatments ? [["Tindakan", c.treatments] as [string, string]] : []), ...(c.doctor ? [["Dokter", c.doctor] as [string, string]] : [])]}
        secondary={[{ label: "Data Pasien", href: `/pasien/${c.patient_id}`, icon: <UserRound /> }]}
        actionSlot={!closed && c.phone && !waits(c, d.today) && <Button asChild variant="outline"><a href={`tel:${c.phone}`} className="no-underline"><Phone aria-hidden="true" />Telepon</a></Button>} />
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        {yes.some((q) => q.triage === "merah") && <Emergency />}
        {!closed && !c.phone && <BlockedState reason="Nomor telepon pasien belum ada" unblock={missingPhoneUnblock(d.role)} />}
        {!closed && !due && c.state === "open" && <BlockedState reason={`Telepon ini dijadwalkan ${day(c.due_on)}`} unblock={c.missed >= 2 ? "Bila pasien menelepon balik, catat jawabannya di bawah" : "Catat hasilnya pada hari itu"} />}
        {c.ahead && <p role="note" className="m-0 rounded-[var(--radius-group)] border border-warning/40 bg-warning-soft px-4 py-3 text-sm">{AHEAD}</p>}
        {callable && c.phone && <FormSection title="Kalimat pembuka" description="Jangan menyebut tindakan sebelum pasien sendiri yang bicara." stacked><p className="m-0 text-sm [overflow-wrap:anywhere]">{opening(d.me, d.branch, c.patient_name, plus(c.treated_on, 1) === d.today)}</p></FormSection>}
        {c.test_spots && c.visit_id && <FormSection title="Tes spot" description={`Lihat hasilnya hari ini: ${c.test_spots}.`} stacked><Suspense fallback={null}><CallSpots ctx={d.ctx} visit={c.visit_id} /></Suspense></FormSection>}
        {c.state === "waiting_doctor" && !DECIDERS.has(d.role) && <BlockedState reason="Pasien tidak terhubung dua kali" unblock="Dokter memutuskan apakah pasien ditelepon lagi. Bila pasien menelepon balik, catat jawabannya di bawah" />}
        {c.state === "waiting_doctor" && DECIDERS.has(d.role) && <DecideForm ctx={d.ctx} id={c.id} today={d.today} last={plus(d.today, 14)} />}
        {!closed && c.missed >= 2 && !c.message_sent && (
          <FormSection title="Kirim pesan ke pasien" description="Pesan ini tidak menyebut tindakan. Kirim sendiri lewat WhatsApp klinik, lalu tandai sudah dikirim." stacked>
            <p className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{text}</p>
            <div className="flex min-w-0 flex-wrap items-start gap-2"><CopyButton text={text} label="Salin Pesan" done="Tersalin" said="Pesan disalin." /><SentForm ctx={d.ctx} id={c.id} /></div>
          </FormSection>
        )}
        {!closed && (due || c.missed >= 2 || c.state === "waiting_doctor") && <AnswerForm ctx={d.ctx} id={c.id} missed={callable ? <MissedForm ctx={d.ctx} id={c.id} n={c.missed} /> : null} />}
        {closed && (
          <FormSection title="Hasil" stacked>
            <p className="m-0 text-sm">{`${c.answers ? (yes.length ? "Ada keluhan" : "Tidak ada keluhan") : c.state === "done" ? (c.complaint_id ? "Terhubung, ada keluhan dan sudah diteruskan ke dokter" : "Terhubung, tidak ada keluhan") : STATE[c.state].label}. Dicatat ${c.last_by ?? "staf"}, ${when(c.closed_at!, d.tz)}.`}</p>
            {yes.length > 0 && <ul className="m-0 grid gap-1 pl-4 text-sm">{yes.map((q) => <li key={q.code}>{q.label}</li>)}</ul>}
            {c.note && <p className="m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{c.note}</p>}
            {c.complaint_id && <Button asChild variant="outline" className="justify-self-start"><Link href={`/keluhan/${c.complaint_id}`} className="no-underline">Lihat Keluhan</Link></Button>}
          </FormSection>
        )}
      </div>
    </>
  );
}

export default function TeleponDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat telepon" record />}><Body params={params} /></Suspense>
    </main>
  );
}
