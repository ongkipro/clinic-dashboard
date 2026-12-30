// One Cek Kondisi Online (VF-4): what the patient sent, the call after a sign of danger, earlier photos, and the doctor's signed answers. Emergency, open
// complaint and allergies stand above everything; beside it treatments and home routine. Every opening is in the audit log.
import { Phone, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FormColumns, FormSection } from "../../../../components/templates/form-page";
import { PageTitle } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { BlockedState, LoadingList, PermissionState } from "../../../../components/ui/states";
import { patientCautions } from "../../../../modules/clinical/intake/intake";
import { FEEL, OUTCOME, RED } from "../../../../modules/clinical/online/words";
import { patientTreatments } from "../../../../modules/treatment/record";
import { OpenComplaint } from "../../keluhan/open-mark";
import { phoneText } from "../../keluhan/telepon/labels";
import { Emergency } from "../../keluhan/triage";
import { RoutinePart } from "../../pasien/[id]/rutinitas-part";
import { RECORD_READERS } from "../../pasien/[id]/tabs";
import { MediaPanel } from "../../pemeriksaan/_media/panel";
import { ageAt } from "../../pemeriksaan/labels";
import { ownRead } from "../../pemeriksaan/own-read";
import { AllergyAnswer } from "../../pemeriksaan/allergy-answer";
import { CautionBox } from "../../pemeriksaan/section";
import { loadCheck } from "../data";
import { AnswerForm, CallForm } from "../forms";
import { checkState, HREF, stamp, toldText } from "../labels";

export const metadata: Metadata = { title: "Cek Kondisi Online" };
const TITLE = "Cek Kondisi Online";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const text = "m-0 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]";

async function Allergies({ patient }: { patient: string }) {
  const c = await ownRead("online-check-cautions", (db) => patientCautions(db, patient));
  return <CautionBox cautions={c} none={<AllergyAnswer patient={patient} />} unread="Alergi belum bisa dibaca. Muat ulang halaman." />;
}
async function Done({ patient }: { patient: string }) {
  const rows = await ownRead("online-check-treatments", (db) => patientTreatments(db, patient));
  if (!rows) return <p className={muted}>Riwayat tindakan belum bisa dibaca. Muat ulang halaman.</p>;
  if (rows.length === 0) return <p className={muted}>Belum ada tindakan selesai di cabang ini.</p>;
  return <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm">{rows.slice(0, 8).map((r) => <li key={r.execution_id} className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{r.name}</span><span className="block text-xs text-muted-foreground">{`${stamp(r.finished_at, r.timezone)}, ${r.performer}`}</span></li>)}</ul>;
}

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const d = await loadCheck(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="cek kondisi online" page={HREF} role={d.role} />;
  if (d.kind === "not-found" || d.kind === "no-branch") notFound();
  const c = d.check, a = c.answers;
  const call = c.red.length > 0 && !c.called_at;
  const reads = RECORD_READERS.includes(d.role);
  const side = (
    <>
      {reads && <FormSection title="Tindakan terakhir" stacked><Suspense fallback={<p className={muted}>Memuat…</p>}><Done patient={c.patient_id} /></Suspense></FormSection>}
      {d.role === "doctor" && <FormSection title="Rutinitas di Rumah" stacked><Suspense fallback={<p className={muted}>Memuat…</p>}><RoutinePart ctx={d.ctx} patient={c.patient_id} /></Suspense></FormSection>}
    </>
  );
  return (
    <>
      <PageTitle avatar title={c.patient_name} subtitle={`${c.patient_mrn} · dikirim ${stamp(c.at, c.timezone)}`} back={d.role === "records_officer" ? { label: "Profil Pasien", href: `/pasien/${c.patient_id}?bagian=rekam-medis` } : { label: TITLE, href: HREF }} status={checkState(c)}
        facts={[["Umur", `${ageAt(c.birth_date, c.at, c.timezone) ?? "?"} tahun`], ["Telepon", c.phone ? phoneText(c.phone) : "Belum ada nomor"], ...(c.answered_at ? [] : [[call ? "Telepon sebelum" : "Jawab sebelum", stamp(c.due_at, c.timezone)] as [string, string]])]}
        secondary={[{ label: "Data Pasien", href: `/pasien/${c.patient_id}`, icon: <UserRound /> }]}
        actionSlot={c.phone && d.role !== "records_officer" && <Button asChild variant="outline"><a href={`tel:${c.phone}`} className="no-underline"><Phone aria-hidden="true" />Telepon</a></Button>} />
      {/* What makes an answer unsafe stands above both columns, so it is first at every width. */}
      {call && <Emergency />}
      <Suspense fallback={null}><OpenComplaint patient={c.patient_id} name={c.patient_name} /></Suspense>
      {d.role !== "records_officer" && <Suspense fallback={null}><Allergies patient={c.patient_id} /></Suspense>}
      <FormColumns side={side} record>
        {c.red.length > 0 && (
          <FormSection title="Tanda bahaya" description={call ? "Telepon pasien sekarang, lalu catat hasilnya. Jawaban tertulis tidak menggantikan telepon." : `Pasien sudah dihubungi ${stamp(c.called_at!, c.timezone)}.`} stacked action={call && d.role !== "records_officer" && <CallForm ctx={d.ctx} id={c.id} name={c.patient_name} />}>
            <ul className="m-0 grid gap-1 pl-4 text-sm font-medium text-destructive">{c.red.map((r) => <li key={r}>{RED[r]}</li>)}</ul>
            {c.calls.map((x) => <p key={x.at} className={text}><span className="font-medium">{x.reached ? "Terhubung" : "Tidak terhubung"}</span>{`, ${stamp(x.at, c.timezone)}, ${x.by}${x.note ? `: ${x.note}` : ""}`}</p>)}
          </FormSection>
        )}
        <FormSection title="Yang dikirim pasien" stacked>
          <p className={text}>{a.keluhan}</p>
          <p className={muted}>{`Sejak ${a.sejak} · ${FEEL[a.rasa].toLowerCase()} dibanding kemarin`}</p>
          {a.produk && <p className={text}><span className="text-muted-foreground">Memakai: </span>{a.produk}</p>}
          {c.photos.length > 0 ? (
            <ul className="m-0 grid min-w-0 list-none grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] gap-3 p-0">
              {c.photos.map((f, i) => (
                // eslint-disable-next-line @next/next/no-img-element -- decrypted per request behind the session, never optimised or cached
                <li key={f}><a href={`${HREF}/foto/${f}`} target="_blank" rel="noopener" aria-label={`Buka foto ${i + 1} ukuran penuh`}><img src={`${HREF}/foto/${f}`} alt={`Foto ${i + 1} dari ${c.patient_name}`} loading="lazy" className="aspect-square w-full rounded-lg border border-border object-cover" /></a></li>
              ))}
            </ul>
          ) : <p className={muted}>Tanpa foto.</p>}
        </FormSection>
        {d.role !== "records_officer" && <FormSection title="Foto sebelumnya" stacked><Suspense fallback={<p className={muted}>Memuat foto…</p>}><MediaPanel patientId={c.patient_id} visit={null} path={`${HREF}/${c.id}`} compare={false} /></Suspense></FormSection>}
        {c.replies.map((w) => (
          <FormSection key={w.version} title={w.version === 1 ? "Jawaban dokter" : `Tambahan ${w.version - 1}`} description={`Ditandatangani ${w.by}, ${stamp(w.at, c.timezone)}`} stacked
            action={d.role !== "records_officer" && w.version === c.replies.length && <CopyText text={toldText(c.patient_name)} name={`pesan untuk ${c.patient_name}`} label="Salin Pesan untuk Pasien" />}>
            <p className="m-0 text-sm font-semibold">{OUTCOME[w.outcome]}</p>
            <p className={text}>{w.reply}</p>
            {w.routine && <p className={text}><span className="text-muted-foreground">Rutinitas: </span>{w.routine}</p>}
            {w.note && <p className={text}><span className="text-muted-foreground">Catatan klinik: </span>{w.note}</p>}
            {w.meeting_url && <p className={text}><a href={w.meeting_url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">Buka Pertemuan Online</a>{w.meeting_at && `, ${stamp(w.meeting_at, c.timezone)}`}</p>}
            {w.complaint_id && <Button asChild variant="outline" className="justify-self-start"><Link href={`/keluhan/${w.complaint_id}`} prefetch={false} className="no-underline">Buka Keluhan</Link></Button>}
          </FormSection>
        ))}
        {d.role === "doctor" ? <AnswerForm key={c.replies.length} ctx={d.ctx} id={c.id} seen={c.replies.length} zone={c.timezone} complained={c.replies.some((w) => w.complaint_id)} />
          : c.replies.length === 0 && <BlockedState reason="Menunggu jawaban dokter" unblock="Dokter cabang ini menjawab dan menandatangani di halaman ini" />}
      </FormColumns>
    </>
  );
}

export default function CekOnlineDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} label="Memuat cek kondisi" record />}><Body params={params} /></Suspense>
    </main>
  );
}
