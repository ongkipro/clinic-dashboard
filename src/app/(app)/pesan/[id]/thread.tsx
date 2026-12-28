// One conversation (UX-17 thread + side panel; PR-28; T-090), as Volum's chat page: the list at the left, the thread in one card (who, the
// messages, the composer), what the staff know and do about it at the right. Messages carry their delivery state; outside the 24 h window the
// composer takes approved templates only, marketing templates only with the patient's consent. Laporkan Keluhan is on an inbound message (T-091;
// its own page, PLAN 22), Jadikan Lead in the side column (PLAN 4), and no clinical content anywhere (W-05, W-10). NAV-7 panes by the tier of
// the page (ADAPTIVE.md 4.9): phone = the thread alone; t2 and t3 the list beside it and the side cards in pairs under both; t4 three columns.
import { cn } from "cn";
import { CalendarPlus, Flag, UserRound } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { BackLink, PageTitle } from "../../../../components/templates/templates";
import { STICKY_PANE } from "../../../../components/templates/tiers";
import { NoTitleTabs } from "../../../../components/templates/title-tabs";
import { buttonVariants } from "../../../../components/ui/button";
import { NotActive } from "../../../../components/ui/not-active";
import { Skeleton, SuccessNotice } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { inboxSending } from "../../../../lib/sending";
import { isPhotoMessage } from "../../../../modules/messaging/inbox/media";
import { templateTitle } from "../../../../modules/messaging/template-drafts";
import type { ThreadMessage } from "../../../../modules/messaging/inbox/inbox";
import { SEARCHERS, WRITERS as BOOKERS } from "../../jadwal/data";
import { LEAD_BOOKERS } from "../../lead/[id]/janji/data";
import { STAGE } from "../../lead/labels";
import { AskContact } from "../../privasi/calon-pasien/ask";
import { ContactAvatar, Conversations, INBOX_COLUMNS } from "../conversations";
import { clockAt, momentAt } from "../../branch-time";
import type { loadThread } from "../data";
import { AnswerDraft, QuickReplyPick, SlotFinder } from "../answer";
import { NoteForm } from "../notes";
import { AnswerOutside, Composer, ConversationActions, MatchPatient, TakeForm } from "../forms";
import { MessagePhoto } from "../photo";
import { dayOf, mediaName, outStatus, phone, windowLeft } from "../labels";
import { ChatLeadForm } from "../lead-form";
import { PromoRules } from "../../../../components/templates/promo-rules";
import { leadReply, stopReply } from "../../../../lib/ready-messages";

const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const card = "min-w-0 rounded-[var(--radius-group)] border border-border bg-card";
const outline = cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline");
const inline = "font-medium text-primary underline-offset-2 hover:underline";
// The roles that flag inbox messages (complaint_flag_from_message, 0106); a manager flags Layanan only.
const FLAGGERS = ["central_cs", "fo_cashier", "bc", "manager"];
// The roles that make a lead (lead_create, 0107).
const LEADERS = ["central_cs", "bc", "manager"];
// Tugaskan to another staff member: the manager, the one inbox writer that reads the staff list (staff RLS 0013: central CS, FO and BC read
// only their own row, so a picker would offer only themselves — Ambil covers that).
const ASSIGNERS = ["manager"];

// Who passes a request about personal data on (contact_clearing_request, 0228).
const ASKERS = ["owner", "central_cs", "manager", "fo_cashier", "bc"];
// Jakarta wall time as a date and time field takes it.
const wibInput = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString().slice(0, 16);

const textOf = (m: ThreadMessage) => m.kind === "template" ? (m.template_name ? `Templat ${templateTitle(m.template_name)}` : "Templat")
  : m.kind === "media" ? `${mediaName(m.media_mime_type)}${m.body ? `: ${m.body}` : isPhotoMessage(m) ? "" : ". Buka di WhatsApp klinik."}` : (m.body ?? "Pesan tidak dapat dibuka.");

function Messages({ messages, now, tz, canFlag, cleared }: { messages: ThreadMessage[]; now: string; tz: string; canFlag: boolean; cleared: boolean }) {
  if (messages.length === 0) return <p className={cn(muted, "px-4 py-10 text-center")}>Belum ada pesan.</p>;
  return (
    // col-reverse: the newest message is in view when the page opens, without a script.
    <div role="region" aria-label="Isi percakapan" tabIndex={0} className="flex max-h-[max(20rem,52dvh)] @t2/page:max-h-[max(20rem,calc(100dvh-27rem))] min-w-0 flex-col-reverse overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring print:max-h-none">
      <ol className="m-0 mb-auto grid min-w-0 list-none gap-3 p-4">
        {messages.map((m, i) => {
          const mine = m.direction === "out";
          const day = dayOf(m.at, now, tz);
          const [label, tone] = outStatus(m);
          return (
            <Fragment key={m.id}>
              {(i === 0 || day !== dayOf(messages[i - 1].at, now, tz)) && <li className="justify-self-center text-xs text-muted-foreground">{day}</li>}
              <li className={cn("grid min-w-0 max-w-[min(85%,28rem)] @t5/page:max-w-[min(75%,40rem)] gap-1", mine ? "justify-items-end justify-self-end" : "justify-items-start justify-self-start")}>
                <p className={cn("m-0 max-w-full px-3 py-2 text-sm whitespace-pre-wrap shadow-xs [overflow-wrap:anywhere]", mine ? "rounded-[16px_16px_0_16px] bg-primary text-primary-foreground" : "rounded-[16px_16px_16px_0] bg-muted text-foreground")}>{textOf(m)}</p>
                {isPhotoMessage(m) && !cleared && <MessagePhoto id={m.id} label={`Foto dari chat, ${clockAt(m.at, tz)}`} />}
                <p className={cn("m-0 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground", mine && "justify-end")}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{[<time key="t" dateTime={m.at}>{clockAt(m.at, tz)}</time>, mine ? (m.sent_via === "business_app" ? "Dari aplikasi WhatsApp Business" : m.author_name) : null].filter(Boolean).flatMap((x, k) => (k ? [" · ", x] : [x]))}</span>
                  {mine && <StatusBadge tone={tone}>{label}</StatusBadge>}
                </p>
                {!mine && canFlag && <Link href={`/keluhan/lapor?pesan=${m.id}`} className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-1.5 px-1.5 text-xs text-muted-foreground no-underline hover:text-foreground")}><Flag aria-hidden="true" className="size-3.5" />Laporkan Keluhan</Link>}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </div>
  );
}

// P27: what may go to this chat, without the reason
const PROMO = { locked: "Kirim promo masih dikunci untuk klinik ini.", refused: "Promo tidak dapat dikirim ke nomor ini.", open: "Boleh menerima promo." } as const;

const Side = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <SectionCard id={`samping-${title.toLowerCase().replaceAll(" ", "-")}`} title={title} className="h-auto gap-3 p-4">{children}</SectionCard>
);

const COLUMNS = cn("mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[17rem_minmax(0,1fr)_18rem] @t5/page:grid-cols-[24rem_minmax(0,1fr)_24rem]", INBOX_COLUMNS);
const OFF = <NotActive>Kirim pesan WhatsApp belum aktif. Balasan dari halaman ini tidak dikirim ke pasien.</NotActive>;

/** The place of a conversation while it loads: the same way back and columns, so nothing jumps. */
export function ThreadLoading() {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <BackLink label="Pesan" href="/pesan" />
      {!inboxSending() && OFF}
      <div role="status" aria-busy="true" aria-label="Memuat percakapan" className={COLUMNS}>
        <Skeleton className="hidden h-[60dvh] @t2/page:block" />
        <div className={cn(card, "grid gap-4")}>
          <div className="flex min-w-0 items-center gap-3 p-4"><Skeleton className="size-9 shrink-0 rounded-full" /><span className="grid min-h-[3.375rem] min-w-0 flex-1 content-start pt-0.5"><Skeleton className="my-1 h-6 w-40 max-w-full" /><Skeleton className="my-0.5 h-4 w-56 max-w-full" /></span></div>
          <Skeleton className="mx-4 mb-4 h-[40dvh]" />
        </div>
        <div className="grid min-w-0 gap-4 @t2/page:col-span-full @t2/page:grid-cols-2 @t4/page:col-span-1 @t4/page:grid-cols-[minmax(0,1fr)]"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>
      </div>
    </section>
  );
}

export function Thread({ d, done }: { d: Extract<Awaited<ReturnType<typeof loadThread>>, { kind: "ok" }>; done?: string }) {
  const t = d.t;
  const c = t.conversation;
  const tz = d.zoneOf(c.branch_id);
  const title = t.patient?.full_name ?? c.contact_name ?? (c.contact_wa_id ? phone(c.contact_wa_id) : "Data dihapus");
  const cleared = c.contact_wa_id === null; // cleared on request (0228): the dates stay, nothing can be sent or changed
  const writes = t.can_write && !cleared;
  const lastIn = t.messages.findLast((m) => m.direction === "in")?.at;
  const branches = d.allowed === "*" || d.role === "central_cs" ? d.branches : d.branches.filter((b) => (d.allowed as readonly string[]).includes(b.id));
  const branch = d.branches.find((b) => b.id === c.branch_id)?.name;
  // Jadikan Lead and Laporkan Keluhan work at the active branch only (lead_create 0107, complaint_flag_from_message 0106); the inbox shows every branch
  // the person may read
  const elsewhere = !!d.ctx.b && !!c.branch_id && c.branch_id !== d.ctx.b;
  const canFlag = writes && FLAGGERS.includes(d.role);
  const staffOptions = writes && ASSIGNERS.includes(d.role) ? d.staff.filter((s) => s.id !== c.assignee_staff_id) : [];
  const handled = c.assignee_staff_id ? (c.assignee_staff_id === d.staffId ? "Ditangani Anda" : "Ditangani staf lain") : "Belum ditugaskan";
  // Cek Jam Kosong: the branch of the chat, or one of the reader's own while the chat has none
  const slotBranches = c.branch_id ? branches.filter((b) => b.id === c.branch_id) : branches;
  const reply = { name: t.patient?.full_name ?? null, branch: branch ?? null, booking: d.facts.bookingLink };
  const bookableLead = d.lead && LEAD_BOOKERS.includes(d.role) && ["new", "contacted"].includes(d.lead.stage) ? d.lead.id : null;
  const picker = <QuickReplyPick replies={d.replies.filter((r) => !r.branch_id || r.branch_id === c.branch_id)} facts={reply} />;
  const sends = c.sending && inboxSending();
  // The rule of the list (inbox_page): the patient's last message, while no answer of a person came after it.
  const waiting = c.state === "open" && c.last_inbound_at && !(c.answered_outside_at && Date.parse(c.answered_outside_at) >= Date.parse(c.last_inbound_at))
    && !t.messages.some((m) => m.direction === "out" && !["queued", "failed"].includes(m.status) && (m.author_name || m.sent_via === "business_app") && Date.parse(m.at) >= Date.parse(c.last_inbound_at!)) ? c.last_inbound_at : null;
  const shortcuts = [
    ...(c.stop_requested_at ? [{ label: "Konfirmasi Berhenti", text: stopReply(d.facts) }] : []),
    ...(!t.patient ? [{ label: "Jawaban Pertama", text: leadReply(d.facts, "WhatsApp", d.facts.privacyLink) }] : []),
    { label: "Sapaan", text: `Halo${t.patient ? ` ${t.patient.full_name}` : ""}, terima kasih telah menghubungi kami. Ada yang bisa kami bantu?` },
    ...(d.facts.bookingLink ? [{ label: "Link Booking", text: `Silakan pilih jadwal kunjungan di ${d.facts.bookingLink}. Kami siap membantu bila ada pertanyaan.` }] : []),
    { label: "Daftar Harga Resmi", text: "Daftar harga resmi kami dapat dilihat di halaman perawatan klinik. Harga final dikonfirmasi saat konsultasi." },
  ];
  const stage = d.lead && (STAGE[d.lead.stage] ?? STAGE.new);
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      <WorklistRefresh />{/* the patient's next message appears by itself; a reply being typed stays (AnswerDraft) */}
      <BackLink label="Pesan" href="/pesan" />
      {done && <SuccessNotice message={done} />}
      {!inboxSending() && OFF}
      <AnswerDraft>
      <div className={COLUMNS}>
        <nav aria-label="Percakapan lain" className={cn("hidden max-h-[80dvh] min-w-0 content-start overflow-y-auto @t2/page:grid", STICKY_PANE)}>
          <Conversations label="Daftar percakapan" rows={d.d.conversations} now={d.d.now} zoneOf={d.zoneOf} current={c.id} />
        </nav>
        <div className={cn(card, "grid grid-cols-[minmax(0,1fr)] content-start divide-y divide-border overflow-clip")}>
          <div className="flex min-w-0 items-center gap-3 p-4">
            <ContactAvatar name={title} />
            <div className="min-w-0 flex-1">
              <NoTitleTabs plain>
                <PageTitle title={title} subtitle={[branch ?? "Belum diarahkan ke cabang", handled].join(" · ")}
                  status={c.state === "open" ? { tone: "neutral", label: "Terbuka" } : { tone: "success", label: "Selesai" }} />
              </NoTitleTabs>
            </div>
          </div>
          <Messages messages={t.messages} now={t.now} tz={tz} canFlag={canFlag} cleared={cleared} />
          {c.answered_outside_at && !waiting && <p className="m-0 px-4 py-2.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Dibalas di WhatsApp${c.answered_outside_name ? ` oleh ${c.answered_outside_name}` : ""}, ${momentAt(c.answered_outside_at, tz)}.`}</p>}
          {writes && sends && (
            <Composer ctx={d.ctx} conversation={c.id} windowOpen={c.window_open} windowText={windowLeft(c.window_expires_at, t.now)}
              templates={t.templates} promo={t.promo} picker={picker} shortcuts={shortcuts} />
          )}
          {cleared && <p className={cn(muted, "px-4 py-3")}>Data orang ini sudah dihapus. Nomor dan isi chatnya sudah tidak ada.</p>}
          {writes && !c.sending && <p role="status" className="m-0 bg-warning-soft/40 px-4 py-3 text-sm">Nomor WhatsApp ini sedang tidak dapat mengirim. <Link href="/pesan/nomor" className={inline}>Lihat Nomor WhatsApp</Link></p>}
          {writes && !sends && <AnswerOutside ctx={d.ctx} conversation={c.id} phone={c.contact_wa_id} waiting={waiting} shortcuts={shortcuts} picker={picker} />}
          {!cleared && !t.can_write && <p className={cn(muted, "px-4 py-3")}>Mode baca: Owner melihat percakapan tanpa membalas.</p>}
        </div>
        <aside aria-label="Panel samping" className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t2/page:col-span-full @t2/page:grid-cols-2 @t4/page:col-span-1 @t4/page:grid-cols-[minmax(0,1fr)]">
          <Side title="Kontak">
            <div className="grid min-w-0 gap-1">
              <p className="m-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{c.contact_wa_id ? phone(c.contact_wa_id) : "Nomor sudah dihapus"}</p>
              {t.patient ? (
                <>
                  <p className={muted}>{[title === t.patient.full_name ? null : t.patient.full_name, t.patient.mrn].filter(Boolean).join(" · ")}</p>
                  <p className={muted}>{t.patient.next_appointment_at ? `Janji berikutnya ${momentAt(t.patient.next_appointment_at, tz)}` : "Tidak ada janji mendatang."}</p>
                  <p className={muted}>{PROMO[t.promo]}</p>
                </>
              ) : !cleared && <p className={muted}>Belum dicocokkan dengan pasien.</p>}
            </div>
            {c.stop_requested_at && <p role="status" className="m-0 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-sm font-medium text-warning [overflow-wrap:anywhere]">{`Meminta promo dihentikan pada ${momentAt(c.stop_requested_at, tz)}.`}</p>}
            {t.patient && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {BOOKERS.includes(d.role) && <Link href={`/jadwal/baru?pasien=${t.patient.id}`} className={outline}><CalendarPlus aria-hidden="true" />Buat Janji</Link>}
                <Link href={`/pasien/${t.patient.id}`} prefetch={false} className={outline}><UserRound aria-hidden="true" />Buka Pasien</Link>
              </div>
            )}
            {!t.patient && writes && <MatchPatient ctx={d.ctx} conversation={c.id} />}
          </Side>
          {writes && slotBranches.length > 0 && (
            <Side title="Jam kosong">
              <SlotFinder ctx={d.ctx} branches={slotBranches} book={{ conversation: c.id, patient: t.patient && { id: t.patient.id, name: t.patient.full_name },
                contact: { name: c.contact_name ?? "", phone: c.contact_wa_id ? `+${c.contact_wa_id}` : "" }, lead: bookableLead, canBook: BOOKERS.includes(d.role), canRegister: SEARCHERS.includes(d.role) }} />
            </Side>
          )}
          {!cleared && (writes || d.notes.length > 0) && (
            <Side title="Catatan internal">
              {d.notes.length > 0 && (
                <ul aria-label="Catatan internal" className="m-0 grid min-w-0 list-none gap-2 p-0">
                  {d.notes.map((n) => (
                    <li key={n.id} className="grid min-w-0 gap-0.5 rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2">
                      <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{n.body ?? "Catatan tidak dapat dibuka."}</p>
                      <p className="m-0 text-xs text-muted-foreground">{`${n.author_name}, ${momentAt(n.at, tz)}`}</p>
                    </li>
                  ))}
                </ul>
              )}
              {writes && <NoteForm ctx={d.ctx} conversation={c.id} />}
            </Side>
          )}
          {(d.lead || (writes && LEADERS.includes(d.role))) && (
            <Side title="Lead">
              {d.lead && stage
                ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><StatusBadge tone={stage[1]}>{stage[0]}</StatusBadge><Link href={`/lead/${d.lead.id}`} className={outline}>Buka Lead</Link></div>
                : elsewhere
                  ? <p className={muted}>{`Percakapan ini milik cabang lain (${branch ?? "tidak terlihat"}). Untuk menjadikannya lead, pilih cabang itu di `}<Link href="/saya/cabang" className={inline}>Ganti Cabang</Link>.</p>
                  : <ChatLeadForm ctx={d.ctx} conversation={c.id} />}
            </Side>
          )}
          {writes && (
            <Side title="Penanganan">
              <p className={muted}>{`${handled}.`}</p>
              {!c.assignee_staff_id && d.staffId && (c.branch_id !== null || d.role === "central_cs") && <TakeForm ctx={d.ctx} conversation={c.id} me={d.staffId} />}
              <ConversationActions ctx={d.ctx} conversation={c.id} assigned={!!c.assignee_staff_id} state={c.state}
                branchOptions={branches} unrouted={c.branch_id === null} staffOptions={staffOptions} />
            </Side>
          )}
          {!cleared && ASKERS.includes(d.role) && <Side title="Data pribadi"><AskContact ctx={d.ctx} conversation={c.id} askedAt={lastIn && wibInput(lastIn)} /></Side>}
          {writes && <PromoRules message className="@t2/page:col-span-full @t4/page:col-span-1" />}
        </aside>
      </div>
      </AnswerDraft>
    </section>
  );
}
