// One lead (UX-18 detail; PR-29; T-092): the contact (masked per role), the stage with its facts (appointment, visit, the paying invoice), the
// next step with its readiness ("Pasien ini belum membayar" before converted, Scenario PR-29), Tandai Hilang, Buka Kembali,
// Penanganan, Cocokkan Pasien (POST search, PR-76), Hubungi di Pesan / Buka Pasien / Buat Janji, and the timeline. No clinical content.
import { CalendarPlus, MessageCircle, UserRound } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { formatPhone } from "../../../../lib/phone";
import { WRITERS as JADWAL_WRITERS } from "../../jadwal/data";
import { LEAD_READERS, loadLead } from "../data";
import { LEAD_BOOKERS } from "./janji/data";
import { ContactForm, CorrectLead, HandlingForms, LeadReferral, MatchSearch, StageForms } from "../forms";
import { waited } from "../../pesan/labels";
import { addDays, answered, CONTACT_RESULT, dayText, EVENT, LOST, NEXT, SOURCE, STAGE } from "../labels";
import { momentAt, todayAt } from "../../branch-time";
import { AskContact } from "../../privasi/calon-pasien/ask";
import { ReadyText } from "../../../../components/ui/ready-text";
import { leadReply } from "../../../../lib/ready-messages";

export const metadata: Metadata = { title: "Lead" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const inline = "font-medium text-primary underline-offset-2 hover:underline";
// Who passes a request about personal data on (contact_clearing_request, 0228); fo_cashier opens no lead.
const ASKERS = new Set(["owner", "central_cs", "manager", "bc"]);
const DONE: Record<string, string> = {
  created: "Lead disimpan.", contacted: "Lead ditandai dihubungi.", booked: "Lead ditandai booking.", janji: "Janji tersimpan dan lead ditandai Booking.", arrived: "Lead ditandai datang.",
  converted: "Lead ditandai bayar.", lost: "Lead ditandai hilang.", new: "Lead dibuka kembali.", assign: "Lead diambil.", given: "Lead diberikan ke rekan Anda.", contact: "Nama dan nomor disimpan.", wanted: "Perawatan yang diminati disimpan.", unassign: "Lead dilepas.",
  kontak: "Kontak dicatat.",
  route: "Lead diarahkan ke cabang.", campaign: "Kampanye lead disimpan.", match: "Lead dicocokkan dengan pasien.",
};
const BLOCKER: Record<string, string> = {
  contacted: "Belum ada janji temu untuk pasien ini. Buat janji di Jadwal lebih dulu.",
  booked: "Pasien belum datang untuk janji ini.",
  arrived: "Pasien ini belum membayar, jadi lead belum bisa ditandai bayar.",
};

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadLead(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title="Lead" state={{ kind: "permission", object: "lead", page: "/lead", roles: [...LEAD_READERS] as Role[], role: d.role }} />;
  const v = d.v;
  const l = v.lead;
  const cleared = l.lost_reason === "minta_dihapus"; // cleared on request (0228): nothing can be done with it any more
  const title = l.patient_name ?? l.contact_name ?? (cleared ? "Data dihapus" : l.consent_masked ? "Kontak tersembunyi" : "Tanpa nama");
  const ready = l.stage === "new" || (l.stage === "contacted" && !!l.next_appointment_id) || (l.stage === "booked" && !!l.next_visit_id) || (l.stage === "arrived" && !!l.next_invoice_id);
  const done = typeof sp.ok === "string" ? DONE[sp.ok] : undefined;
  const branches = d.branchId ? d.branches.filter((b) => b.id === d.branchId) : d.branches;
  const campaigns = (d.campaigns?.campaigns ?? []).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name }));
  const open = l.stage !== "converted" && l.stage !== "lost";
  const unmatched = l.stage === "contacted" && !l.patient_id;
  const matching = v.can_write && open && !l.patient_id;
  const [stage, tone] = STAGE[l.stage] ?? STAGE.new;
  const today = todayAt(d.tz, new Date(v.now));
  const back = { label: "Lead & Pipeline", href: "/lead" };
  // PLAN 23: patient, appointment and the stage Booking in one path; only for the roles that may book (HYG-AUDIT-48: a BC may not). Past
  // Dihubungi (the booking was cancelled, a next visit) Jadwal opens with the patient filled in.
  const book = cleared ? null : v.can_write && LEAD_BOOKERS.includes(d.role) && (l.stage === "new" || l.stage === "contacted") ? { label: "Buat Janji", href: `/lead/${l.id}/janji` }
    : v.can_write && JADWAL_WRITERS.includes(d.role) ? { label: "Buat Janji di Jadwal", href: l.patient_id ? `/jadwal/baru?pasien=${l.patient_id}` : "/jadwal/baru" } : null;
  const handled = l.assignee_staff_id ? (l.assignee_staff_id === v.me ? "Ditangani Anda" : `Ditangani ${l.assignee_name ?? "staf lain"}`) : "Belum ditugaskan";
  const answer = answered(l);
  const toAnswer = v.can_write && !cleared && !l.first_response_at && l.stage === "new" && !!l.contact_phone;
  return (
    <DetailPage as="section" title={title} back={back} avatar status={{ tone, label: stage }}
      subtitle={[SOURCE[l.source] ?? l.source, l.campaign_name, l.branch_name ?? "Belum diarahkan ke cabang"].filter(Boolean).join(" · ")}
      secondary={[
        ...(book ? [{ ...book, icon: <CalendarPlus aria-hidden="true" /> }] : []),
        ...(l.conversation_id && !cleared ? [{ label: "Hubungi di Pesan", href: `/pesan/${l.conversation_id}`, icon: <MessageCircle aria-hidden="true" /> }] : []),
        ...(l.patient_id && !l.consent_masked && v.can_write ? [{ label: "Buka Pasien", href: `/pasien/${l.patient_id}`, icon: <UserRound aria-hidden="true" /> }] : []),
      ]}
      facts={[
        ...(l.contact_phone ? [["Telepon", <a key="t" href={`tel:${l.contact_phone}`} className={`${inline} -my-3 inline-block py-3 tabular-nums`}>{formatPhone(l.contact_phone)}</a>] as [string, React.ReactNode]] : []),
        ...(l.patient_mrn ? [["No. RM", l.patient_mrn] as [string, React.ReactNode]] : []),
        ...(l.wanted_name ? [["Perawatan yang diminati", l.wanted_name] as [string, React.ReactNode]] : []),
        ...(d.appointment ? [["Janji", <Link key="j" href={`/jadwal/${d.appointment.id}`} className={`${inline} -my-3 inline-block py-3 tabular-nums`}>{momentAt(d.appointment.starts_at.toISOString(), d.tz)}</Link>] as [string, React.ReactNode]] : []),
        ["Penanganan", handled],
        ...(l.contact_next_on ? [["Hubungi lagi", <span key="h" className="inline-flex min-w-0 flex-wrap items-center gap-2">{dayText(l.contact_next_on)}{l.contact_due === "late" ? <StatusBadge tone="danger">Terlambat</StatusBadge> : l.contact_due === "today" ? <StatusBadge tone="warning">Hari ini</StatusBadge> : null}</span>] as [string, React.ReactNode]] : []),
        ["Respons pertama", l.first_response_at ? [momentAt(l.first_response_at, d.tz), answer].filter(Boolean).join(". ") : l.sla_overdue ? <StatusBadge key="s" tone="danger">{`Belum dibalas ${waited(l.created_at, new Date().toISOString())}`}</StatusBadge> : "Belum ada respons"],
      ]}
      sections={[
        // while nobody has answered, the answer is the first thing to do; the stage follows it
        ...(toAnswer && l.contact_phone ? [{ id: "jawaban-pertama", label: "Jawaban pertama", content: <ReadyText primary name="Pesan WhatsApp" text={leadReply(d.facts, SOURCE[l.source] ?? "klinik", d.facts.privacyLink)} phone={l.contact_phone} note="Sebut dari mana nomornya didapat pada pesan pertama. Setelah terkirim, tandai lead ini sudah dihubungi." /> }] : []),
        { id: "tahap", label: open && v.can_write ? "Langkah berikutnya" : "Tahap", content: (
          <div className="grid min-w-0 gap-3">
            {cleared ? <p className={muted}>Data orang ini sudah dihapus. Yang tersisa hanya sumber, tahap, dan tanggalnya.</p>
              : l.stage === "lost" && <p className={muted}>{`Hilang: ${LOST[l.lost_reason ?? ""] ?? "tanpa alasan"}${l.lost_note ? `. Catatan: ${l.lost_note}` : ""}`}</p>}
            {l.stage === "converted" && <p className={muted}>Pasien sudah datang dan membayar. Lead ini selesai.</p>}
            {/* An unmatched lead cannot be booked: the step is disabled and the reason links to the match search (never offered and then refused). */}
            {cleared ? null : v.can_write ? <StageForms after={toAnswer} ctx={d.ctx} lead={l.id} stage={l.stage} next={NEXT[l.stage]} ready={ready} held={unmatched && matching}
              blocker={unmatched ? <>Cocokkan lead dengan pasien lebih dulu{matching ? <> di <a href="#cocokkan-pasien" className={inline}>Cocokkan Pasien</a></> : null}.</> : l.stage === "booked" && !d.appointment ? "Janjinya dibatalkan atau pasien tidak datang. Buat janji baru di Jadwal, atau tandai hilang." : BLOCKER[l.stage] ?? null} />
              : <p className={muted}>{`Mode baca.${l.consent_masked ? " Identitas disembunyikan untuk peran ini." : ""}`}</p>}
          </div>
        ) },
        ...(v.can_write && !cleared && (l.stage === "new" || l.stage === "contacted") ? [{ id: "catat-kontak", label: "Catat Kontak", content: <ContactForm ctx={d.ctx} lead={l.id} today={today} tomorrow={addDays(today, 1)} max={addDays(today, 90)} /> }] : []),
        ...(matching ? [{ id: "cocokkan-pasien", label: "Cocokkan Pasien", content: <MatchSearch ctx={d.ctx} lead={l.id} /> }] : []),
        ...(v.can_write && open ? [{ id: "penanganan", label: "Penanganan", side: true, content: (
          <div className="grid min-w-0 gap-3">
            <p className={muted}>{`${handled}.`}</p>
            <HandlingForms ctx={d.ctx} lead={l.id} me={v.me} assignee={l.assignee_staff_id} holder={l.assignee_name} staff={d.staff} services={d.services} wanted={l.wanted_item_id} branchId={l.branch_id} branches={branches} campaigns={campaigns} campaignId={l.campaign_id} />
          </div>
        ) }] : []),
        ...(v.can_write && open && !cleared && !l.patient_id ? [{ id: "ubah-kontak", label: "Kontak", side: true, content: <CorrectLead ctx={d.ctx} lead={l.id} name={l.contact_name ?? ""} phone={l.contact_phone ? formatPhone(l.contact_phone) : ""} chat={!!l.conversation_id} /> }] : []),
        ...(d.referral !== undefined ? [{ id: "diajak-oleh", label: "Diajak oleh", side: true, content: <LeadReferral ctx={d.ctx} lead={l.id} current={d.referral} /> }] : []),
        ...(ASKERS.has(d.role) && !cleared && !l.patient_id ? [{ id: "data-pribadi", label: "Data pribadi", side: true, content: <AskContact ctx={d.ctx} lead={l.id} /> }] : []),
      ]}
      timeline={[...l.contacts.map((c) => ({ at: c.at, label: `Kontak: ${CONTACT_RESULT[c.result] ?? c.result}`,
        detail: [c.actor_name, c.next_on ? `Hubungi lagi ${dayText(c.next_on)}` : null, c.note].filter(Boolean).join(" · ") || undefined })), ...l.events.map((e) => ({ at: e.at, label: `${EVENT[e.kind] ?? (STAGE[e.to_stage] ?? STAGE.new)[0]}${e.reason ? ` (${LOST[e.reason] ?? e.reason})` : ""}`, detail: e.actor_name ?? undefined }))].sort((x, y) => Date.parse(x.at) - Date.parse(y.at))}>
      {done && <SuccessNotice message={done} />}
    </DetailPage>
  );
}

export default function LeadDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><LoadingList rows={4} label="Memuat lead" record /></section>}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
