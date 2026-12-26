// Pekerjaan yang Ditinggalkan (P28, ACCESS-26, staff_left_work 0241): what is still in the name of someone who left, loses a role or has an
// announced last day, at one branch. The manager of the branch, Owner and Admin Pusat. The list is live: it empties as the work is handed over.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { RowList, PageTitle } from "../../../../../components/templates/templates";
import { WorkRow } from "../../../../../components/templates/rows";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { FIELD_HINT, SECTION_H2 } from "../../../../../components/ui/form-styles";
import { LinkTabs } from "../../../../../components/ui/link-tabs";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { LEFT_WORK_READERS, loadLeftWork } from "../../../../../modules/org/staff/page-data";
import { StateTile } from "../../../../../components/ui/state-tile";
import { Empty, outline, When } from "../../../jadwal/daftar/view";
import { READERS as SHIFT_READERS } from "../../../kasir/tutup/data";
import { dateText, dayLabel, localDate, time, ZONE } from "../../../jadwal/labels";
import { LEFT_LABEL } from "../../left-labels";
import { contacts } from "../../../jadwal/janji";
import { ContactLinks } from "../../../jadwal/janji-view";
import { replacedMessage } from "../../left-labels";
import { CopyText } from "../../../../../components/ui/copy-text";
import { newDoctorMessage } from "../../../../../modules/clinical/doctors/words";
import { GivePlans, Told } from "../../dokter-forms";
import { ReleaseLeft, ReplaceStaff } from "../../leaving-forms";

const TITLE = "Pekerjaan yang Ditinggalkan";
export const metadata: Metadata = { title: TITLE };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const Part = ({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) => (
  <section aria-labelledby={id} className="grid min-w-0 gap-2">
    <div className="grid gap-0.5"><h2 id={id} className={SECTION_H2}>{title}</h2>{hint && <p className={FIELD_HINT}>{hint}</p>}</div>
    {children}
  </section>
);

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { cabang } = await searchParams;
  const d = await loadLeftWork(id, typeof cabang === "string" ? cabang : undefined, contacts);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="pekerjaan staf yang keluar" roles={LEFT_WORK_READERS as Role[]} />;
  const { work: w, ctx } = d;
  const tz = w.branch.timezone;
  const n = (k: keyof typeof LEFT_LABEL) => w.counts[k] ?? 0;
  const at = (s: string) => `${time(new Date(s), tz)} ${ZONE[tz] ?? ""}`.trim();
  const last = w.last_at ? new Date(Date.parse(w.last_at) - 1) : null;
  const gone = last !== null && last.getTime() < Date.parse(w.now);
  const lastText = last && new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: tz }).format(last);
  const dp = d.doctorPlans;
  const empty = Object.keys(w.counts).length === 0 && dp.tell.length === 0;
  return (
    <>
      <PageTitle title={TITLE} back={d.canOpenStaff ? { label: w.name, href: `/staf/${w.staff_id}` } : { label: "Data Staf", href: "/staf" }}
        subtitle={`${w.name}${lastText ? (gone ? `, berhenti ${lastText}` : `, hari kerja terakhir ${lastText}`) : ""} · ${w.branch.name}`} />
      {w.branches.length > 1 && <LinkTabs label="Cabang" items={w.branches.map((b) => ({ label: b.name, href: `/staf/${w.staff_id}/pekerjaan?cabang=${b.id}`, active: b.id === w.branch.id }))} />}
      {empty && <Empty message={`Tidak ada pekerjaan atas nama ${w.name} yang perlu dibagi di ${w.branch.name}.`} art={<StateTile of="empty" />} action={{ label: "Buka Data Staf", href: d.canOpenStaff ? `/staf/${w.staff_id}` : "/staf" }} />}
      {w.waiting.length > 0 && (
        <Part id="menunggu" title={`Pasien sedang di klinik (${w.waiting.length})`} hint="Dahulukan. Minta rekan yang bertugas melayani pasien ini.">
          <RowList label="Pasien sedang di klinik">
            {w.waiting.map((x) => <WorkRow key={x.id} person name={x.patient_name} detail={`${x.patient_mrn} · datang ${at(x.at)}`} next={<Link href="/antrean" className={outline}>Buka Antrean<span className="sr-only">{` ${x.patient_name}`}</span></Link>} />)}
          </RowList>
        </Part>
      )}
      {w.appointments.length > 0 && (
        <Part id="janji" title={`Janji temu mendatang (${n("appointment")})`} hint="Jam dan DP pasien tetap saat petugasnya diganti. Beri tahu pasien siapa penggantinya. Bila pasien tidak mau, ubah atau batalkan janjinya: DP pasien tidak hangus.">
          <RowList label="Janji temu mendatang">
            {w.appointments.map((a) => (
              <WorkRow key={a.id} person name={a.patient_name} href={`/jadwal/${a.id}`} lead={<When day={dayLabel(localDate(new Date(a.starts_at), tz))} hours={at(a.starts_at)} />}
                badge={a.soon ? <StatusBadge tone="warning">Segera</StatusBadge> : undefined} detail={`${a.patient_mrn} · ${a.service}${a.state === "held" ? " · menunggu DP" : ""}`}
                more={<ContactLinks quiet contact={d.contact[a.patient_id]} patientId={a.patient_id} name={a.patient_name} />}
                next={d.options[a.id]?.length ? <ReplaceStaff appointmentId={a.id} patient={a.patient_name} options={d.options[a.id]} ctx={ctx}
                    message={replacedMessage({ clinic: w.clinic, branch: w.branch.name, day: dateText(localDate(new Date(a.starts_at), tz)), at: at(a.starts_at) })} />
                  : <span className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">Tidak ada pengganti pada jam ini<Link href={a.state === "held" ? `/jadwal/${a.id}` : `/jadwal/${a.id}?aksi=ubah`} className={outline}>{a.state === "held" ? "Buka Janji" : "Ubah Jadwal"}<span className="sr-only">{` ${a.patient_name}`}</span></Link></span>} />
            ))}
          </RowList>
          {n("appointment") > w.appointments.length && <p className={FIELD_HINT}>{`${n("appointment") - w.appointments.length} janji lagi muncul setelah yang di atas selesai.`}</p>}
        </Part>
      )}
      {dp.plans.length > 0 && (
        <Part id="rencana-dokter" title={`Rencana perawatan sebagai dokter (${dp.plans.length})`} hint="Pilih dokter yang melanjutkan. Isi rencana dan yang sudah dibayar tidak berubah.">
          {dp.doctors.length === 0 ? <p className={FIELD_HINT}>Belum ada dokter lain yang bertugas di cabang ini. Tambahkan dokternya di Data Staf, lalu buka lagi halaman ini.</p>
            : <GivePlans key={dp.plans.map((x) => x.plan_id).join()} ctx={ctx} staff={w.staff_id} branch={dp.branch_id} doctors={dp.doctors}
                plans={dp.plans.map((x) => ({ plan_id: x.plan_id, patient: x.patient_name, detail: `${x.patient_mrn} · ${x.title}${x.next_at ? ` · janji berikutnya ${dayLabel(localDate(new Date(x.next_at), tz))}` : ""}` }))} />}
        </Part>
      )}
      {dp.tell.length > 0 && (
        <Part id="kabari" title={`Kabari pasien (${dp.tell.length})`} hint="Pasien ini sudah punya dokter baru. Salin pesannya atau telepon, lalu tandai.">
          <RowList label="Pasien yang belum dikabari">
            {dp.tell.map((x) => (
              <WorkRow key={x.patient_id} person name={x.patient_name} detail={`${x.patient_mrn} · dokter baru ${x.doctor}`} more={<ContactLinks quiet contact={d.contact[x.patient_id]} patientId={x.patient_id} name={x.patient_name} />}
                next={<span className="flex flex-wrap items-center justify-end gap-2"><CopyText label="Salin Pesan" text={newDoctorMessage({ clinic: w.clinic, branch: w.branch.name, doctor: x.doctor })} name={`pesan untuk ${x.patient_name}`} /><Told ctx={ctx} staff={w.staff_id} branch={dp.branch_id} patient={x.patient_id} name={x.patient_name} /></span>} />
            ))}
          </RowList>
        </Part>
      )}
      {w.plans.length > 0 && (
        <Part id="rencana" title={`Rencana perawatan yang didampingi (${n("plan")})`} hint="Manajer cabang memilih BC Pembimbing baru di halaman pasien.">
          <RowList label="Rencana perawatan yang didampingi">
            {w.plans.map((x) => <WorkRow key={x.patient_id} person name={x.patient_name} detail={`${x.patient_mrn} · ${x.plans} rencana aktif`} next={<Link href={`/pasien/${x.patient_id}`} className={outline}>Buka Pasien<span className="sr-only">{` ${x.patient_name}`}</span></Link>} />)}
          </RowList>
        </Part>
      )}
      {(n("chat") + n("lead") + n("followup") + n("exam") + w.cash.length) > 0 && (
        <Part id="lain" title="Pekerjaan lain">
          <RowList label="Pekerjaan lain">
            {(["chat", "lead", "followup"] as const).filter((k) => n(k) > 0).map((k) => (
              <WorkRow key={k} name={`${n(k)} ${LEFT_LABEL[k]}`} detail="Kembali ke daftar bersama cabang, tidak ada yang ditutup." next={<ReleaseLeft staffId={w.staff_id} branchId={w.branch.id} kind={k} label={`${n(k)} ${LEFT_LABEL[k]}`} ctx={ctx} />} />
            ))}
            {n("exam") > 0 && <WorkRow name={`${n("exam")} ${LEFT_LABEL.exam}`} detail="Penanggung Jawab Klinik membukanya di Antrean Dokter, bagian Belum Ditandatangani." />}
            {w.cash.map((x) => <WorkRow key={x.id} name="Kas belum ditutup" detail={`Dibuka ${dayLabel(localDate(new Date(x.at), tz))} ${at(x.at)}. Hitung bersama orang kedua.`} next={SHIFT_READERS.has(d.role) ? <Link href={`/kasir/tutup/${x.id}`} className={outline}>Buka Kas</Link> : <span className="text-sm text-muted-foreground">Dihitung oleh manajer cabang</span>} />)}
          </RowList>
        </Part>
      )}
    </>
  );
}

export default function PekerjaanDitinggalkanPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer>
        <Announcement />
        <Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense>
      </Announcer>
    </main>
  );
}
