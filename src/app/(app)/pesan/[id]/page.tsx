// Pesan › one conversation (UX-17 thread + side panel; PR-28; T-090): messages with their delivery state, the composer limited to approved
// templates outside the 24 h window ("Jendela 24 jam habis — pilih templat"), marketing templates disabled without the patient's consent,
// Ambil / Tugaskan / Lepas / Arahkan / Tandai Selesai, Tandai Keluhan on an inbound message (T-091); the side panel shows the matched patient
// (name, MRN, next appointment, marketing consent, Buat Janji), Cocokkan Pasien for an unmatched contact, the open lead's stage, and no
// clinical content (W-05, W-10). NAV-7 panes by width: phone = the thread alone (list and context by navigation), from 700 px the
// conversation list beside the thread, from 1180 px the context as a third column.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle, RowList } from "../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WRITERS as BOOKERS } from "../../jadwal/data";
import { STAGE } from "../../lead/labels";
import { loadThread } from "../data";
import { Composer, ConversationActions, FlagForm, MatchPatient, TakeForm } from "../forms";
import { DONE, phone, STATUS, when, windowLeft } from "../labels";

export const metadata: Metadata = { title: "Percakapan — Clinic Dashboard" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs";
const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
// The roles that flag inbox messages (complaint_flag_from_message, 0106); a manager flags Layanan only.
const FLAGGERS = ["central_cs", "fo_cashier", "bc", "manager"];
// Tugaskan to another staff member: the manager, the one inbox writer that reads the staff list (staff RLS 0013: central CS, FO and BC read
// only their own row, so a picker would offer only themselves — Ambil covers that).
const ASSIGNERS = ["manager"];

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const done = typeof sp.ok === "string" ? DONE[sp.ok] : undefined;
  const d = await loadThread(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title="Percakapan" state={{ kind: "permission", object: "percakapan WhatsApp" }} />;
  const t = d.t;
  const c = t.conversation;
  const title = t.patient?.full_name ?? c.contact_name ?? phone(c.contact_wa_id);
  const left = windowLeft(c.window_expires_at, t.now);
  const branches = d.allowed === "*" || d.role === "central_cs" ? d.branches : d.branches.filter((b) => (d.allowed as readonly string[]).includes(b.id));
  const marketingBlocked = !!t.patient && !t.patient.marketing_consent;
  const others = d.d.conversations;
  const canFlag = t.can_write && FLAGGERS.includes(d.role);
  const staffOptions = t.can_write && ASSIGNERS.includes(d.role) ? d.staff.filter((s) => s.id !== c.assignee_staff_id) : [];
  return (
    <section className="grid min-w-0 gap-4">
      <Link href="/pesan" className={`${tint} self-start @min-[40rem]:hidden`}>Kembali ke Pesan</Link>
      <PageTitle title={title} />
      {done && <SuccessNotice message={done} />}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[40rem]:grid-cols-[16rem_minmax(0,1fr)] @min-[60rem]:grid-cols-[16rem_minmax(0,1fr)_20rem]">
        <nav aria-label="Percakapan lain" className="hidden min-w-0 content-start @min-[40rem]:row-span-2 @min-[40rem]:grid">
          <RowList label="Daftar percakapan">
            {others.map((o) => (
              <li key={o.id} className={o.id === c.id ? "bg-accent" : undefined}>
                <Link href={`/pesan/${o.id}`} aria-current={o.id === c.id ? "page" : undefined} className="grid min-h-[var(--target)] min-w-0 gap-0.5 px-3 py-2 text-foreground no-underline hover:bg-muted/40">
                  <span className="text-sm font-semibold [overflow-wrap:anywhere]">{o.patient_name ?? o.contact_name ?? phone(o.contact_wa_id)}</span>
                  <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`${o.awaiting_reply ? "Menunggu balasan · " : ""}${when(o.last_activity_at)}`}</span>
                </Link>
              </li>
            ))}
          </RowList>
        </nav>
        <div className="grid min-w-0 content-start gap-4">
          <section aria-label="Isi percakapan" className={panel}>
            {t.messages.length === 0 && <p className={muted}>Belum ada pesan.</p>}
            <ol className="m-0 grid min-w-0 list-none gap-2.5 p-0">
              {t.messages.map((m) => (
                <li key={m.id} className={`grid min-w-0 max-w-[85%] gap-1 rounded-xl border px-3.5 py-2.5 ${m.direction === "in"
                  ? "justify-self-start border-border bg-muted/65" : "justify-self-end border-primary/20 bg-accent"}`}>
                  <p className="m-0 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {m.kind === "template" ? `Templat ${m.template_name ?? ""}` : m.kind === "media" ? `Lampiran ${m.media_mime_type ?? ""}${m.body ? ` — ${m.body}` : ""}` : (m.body ?? "Pesan tidak dapat dibuka.")}
                  </p>
                  <p className="m-0 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>{[when(m.at), m.direction === "out" ? (m.sent_via === "business_app" ? "Dari aplikasi WhatsApp Business" : m.author_name) : null].filter(Boolean).join(" · ")}</span>
                    {m.direction === "out" && <StatusBadge tone={(STATUS[m.status] ?? STATUS.sent)[1]}>{(STATUS[m.status] ?? STATUS.sent)[0]}</StatusBadge>}
                  </p>
                  {m.direction === "in" && canFlag && <FlagForm ctx={d.ctx} conversation={c.id} message={m.id} layananOnly={d.role === "manager"} />}
                </li>
              ))}
            </ol>
          </section>
          {t.can_write && c.sending && (
            <Composer ctx={d.ctx} conversation={c.id} windowOpen={c.window_open} windowText={left}
              templates={t.templates} marketingBlocked={marketingBlocked} shortcuts={[
                { label: "Sapaan", text: `Halo${t.patient ? ` ${t.patient.full_name}` : ""}, terima kasih telah menghubungi kami. Ada yang bisa kami bantu?` },
                // The clinic's booking address needs the published slug (public_sites), which the inbox roles cannot read: not built here (report C-19).
                { label: "Link Booking", text: "Silakan pilih jadwal kunjungan melalui halaman booking klinik kami. Kami siap membantu bila ada pertanyaan." },
                { label: "Daftar Harga Resmi", text: "Daftar harga resmi kami dapat dilihat di halaman perawatan klinik. Harga final dikonfirmasi saat konsultasi." },
              ]} />
          )}
          {t.can_write && !c.sending && <p role="status" className="m-0 rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-3 py-2">Nomor WhatsApp ini sedang tidak dapat mengirim. Lihat Pesan › Nomor.</p>}
          {!t.can_write && <p className={muted}>Mode baca: Owner melihat percakapan tanpa membalas.</p>}
        </div>
        <aside aria-label="Panel samping" className="grid min-w-0 content-start gap-4 @min-[40rem]:col-start-2 @min-[60rem]:col-start-3 @min-[60rem]:row-start-1">
          <section className={panel}>
            <h2 className="m-0 text-base font-semibold text-foreground">Kontak</h2>
            <p className="m-0 [overflow-wrap:anywhere]">{phone(c.contact_wa_id)}</p>
            {t.patient ? (
              <>
                <p className="m-0 font-semibold [overflow-wrap:anywhere]">{t.patient.full_name}</p>
                <p className={muted}>{`No. RM ${t.patient.mrn}`}</p>
                <p className={muted}>{t.patient.next_appointment_at ? `Janji berikutnya ${when(t.patient.next_appointment_at)}` : "Tidak ada janji mendatang."}</p>
                <p className={muted}>{t.patient.marketing_consent ? "Setuju menerima promosi." : "Pasien tidak setuju promosi."}</p>
                <div className="flex min-w-0 flex-wrap gap-x-4">
                  <Link href={`/pasien/${t.patient.id}`} className={tint}>Buka Pasien</Link>
                  {BOOKERS.includes(d.role) && <Link href={`/jadwal?pasien=${t.patient.id}`} className={tint}>Buat Janji</Link>}
                </div>
              </>
            ) : (
              <>
                <p className={muted}>Belum dicocokkan dengan pasien.</p>
                {t.can_write && <MatchPatient ctx={d.ctx} conversation={c.id} />}
              </>
            )}
            {d.lead && (
              <p className="m-0 flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">Lead</span>
                <StatusBadge tone={(STAGE[d.lead.stage] ?? STAGE.new)[1]}>{(STAGE[d.lead.stage] ?? STAGE.new)[0]}</StatusBadge>
                <Link href={`/lead/${d.lead.id}`} className={tint}>Buka Lead</Link>
              </p>
            )}
          </section>
          {t.can_write && (
            <section className={panel}>
              <h2 className="m-0 text-base font-semibold text-foreground">Penanganan</h2>
              <p className={muted}>{c.assignee_staff_id ? (c.assignee_staff_id === d.staffId ? "Ditangani Anda." : "Ditangani staf lain.") : "Belum ditugaskan."}</p>
              {!c.assignee_staff_id && d.staffId && (c.branch_id !== null || d.role === "central_cs") && <TakeForm ctx={d.ctx} conversation={c.id} me={d.staffId} />}
              <ConversationActions ctx={d.ctx} conversation={c.id} assigned={!!c.assignee_staff_id} state={c.state}
                branchOptions={branches} unrouted={c.branch_id === null} staffOptions={staffOptions} />
            </section>
          )}
        </aside>
      </div>
    </section>
  );
}

// GAP-14 round 3: the columns follow the page's own width in rem (a container query on <main>), not the viewport, so at 200 %
// text the 16rem list and 20rem side panel stack instead of pushing the thread past the screen (WCAG 1.4.4 / 1.4.10).
export default function ConversationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="@container mx-auto grid w-full max-w-[1280px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title="Percakapan" /><LoadingList rows={4} label="Memuat percakapan" /></>}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
