// Buat Janji from a lead (PLAN 23, PR-29): the patient (the matched one, or found here), then service, performer, date and slot. Saving makes the
// appointment and marks the lead Booking. Central CS and the branch manager; a full page, not a sheet.
import { CalendarPlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { PatientPick } from "../../../../../components/patients/patient-pick";
import { FormSection } from "../../../../../components/templates/form-page";
import { PersonCell } from "../../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Button } from "../../../../../components/ui/button";
import { LinkTabs } from "../../../../../components/ui/link-tabs";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { formatPhone } from "../../../../../lib/phone";
import { LEAD_READERS } from "../../data";
import { LEAD_BOOKERS, loadJanji } from "./data";
import { LeadBookForm, LeadCaller } from "./form";

export const metadata: Metadata = { title: "Buat Janji dari Lead" };
const TITLE = "Buat Janji";
const COLUMNS = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[56rem]:grid-cols-[20rem_minmax(0,1fr)]";
const outline = (href: string, label: string, icon: React.ReactNode) => <Button asChild variant="outline" className="justify-self-start"><Link href={href} className="no-underline">{icon}{label}</Link></Button>;
type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
// how the contact came in is how the booking came in, as far as the channels go
const CHANNEL_OF: Record<string, string> = { whatsapp: "whatsapp", phone: "phone", walk_in: "walk_in" };

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadJanji(id, { pasien: one(sp.pasien), cabang: one(sp.cabang) });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  // a role that reads the lead goes back to it; loadLead decides again there
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} back={d.role && LEAD_READERS.has(d.role) ? { label: "Lead", href: `/lead/${encodeURIComponent(id)}` } : undefined} state={{ kind: "permission", object: "janji dari lead", roles: LEAD_BOOKERS as Role[], role: d.role }} />;
  const l = d.lead;
  const here = `/lead/${l.id}/janji`;
  const title = <PageTitle title={TITLE} back={{ label: "Lead", href: `/lead/${l.id}` }}
    subtitle={[`Lead ${l.contact_name ?? l.patient_name ?? (l.contact_phone ? formatPhone(l.contact_phone) : "tanpa nama")}`, d.branch.name].join(" · ")} />;
  if (l.stage !== "new" && l.stage !== "contacted") {
    return <>{title}<BlockedState reason="Lead ini sudah booking atau sudah selesai" unblock="Janji berikutnya dibuat di Jadwal" />
      {outline(l.patient_id ? `/jadwal/baru?pasien=${l.patient_id}` : "/jadwal/baru", "Buat Janji di Jadwal", <CalendarPlus aria-hidden="true" />)}</>;
  }
  const phone = l.contact_phone;
  return (
    <>
      {title}
      {d.branches.length > 1 && <LinkTabs as="nav" label="Cabang" ariaCurrent="true"
        items={d.branches.map((b) => ({ label: b.name, href: `${here}?${new URLSearchParams({ cabang: b.id, ...(d.patient && !l.patient_id ? { pasien: d.patient.id } : {}) })}`, active: b.id === d.branch.id }))} />}
      <div className="@container min-w-0">
        {/* one column until a patient is chosen: the search is then the whole task */}
        <div className={d.patient ? COLUMNS : "grid min-w-0"}>
          <FormSection stacked title="Pasien" description={d.patient ? undefined : "Cari pasien untuk lead ini. Lead dicocokkan dengan pasien saat janji disimpan."}>
            {d.patient ? (
              <>
                <PersonCell name={d.patient.name} detail={d.patient.mrn} />
                {!l.patient_id && outline(`${here}?cabang=${d.branch.id}`, "Ganti Pasien", null)}
              </>
            ) : (
              <>
                <PatientPick href={`${here}?cabang=${d.branch.id}`} suggest={phone ? { label: `Cari dengan nomor ${formatPhone(phone)}`, q: phone } : undefined} />
                {/* registering is for the front office and central CS (T-037) */}
                {d.role === "central_cs" && <LeadCaller ctx={d.ctx} lead={l.id} branch={d.branch.id} name={l.contact_name ?? ""} phone={phone ?? ""} />}
              </>
            )}
          </FormSection>
          {d.patient && (d.services.length === 0
            ? <BlockedState reason="Cabang ini belum menawarkan layanan" unblock="Atur layanan cabang di Pengaturan, bagian Cabang" />
            : (
              <FormSection stacked title="Layanan dan waktu" description="Pilih layanan dan tanggal, lihat slot yang kosong, lalu simpan.">
                {l.wanted_name && !d.wanted && <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm">{`Lead ini meminta ${l.wanted_name}, tetapi cabang ini tidak menawarkannya sekarang.`}</p>}
                {l.next_appointment_id && l.stage === "contacted" && <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm">Pasien ini sudah punya janji. Bila itu janji lead ini, <Link href={`/lead/${l.id}`} className="font-medium text-primary underline-offset-2 hover:underline">Tandai Booking di lead</Link>.</p>}
                <LeadBookForm key={`${d.branch.id}${d.patient.id}`} ctx={d.ctx} lead={l.id} patient={d.patient.id} branch={d.branch.id} tz={d.branch.timezone} today={d.today}
                  channel={CHANNEL_OF[l.source] ?? "staff"} services={d.services} wanted={d.wanted} performers={d.performers} />
              </FormSection>
            ))}
        </div>
      </div>
    </>
  );
}

export default function LeadJanjiPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={3} label="Memuat lead" /></>}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
