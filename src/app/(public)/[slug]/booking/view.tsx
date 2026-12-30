// Booking publik (UX-24, PR-67; T-126) — presentational server components.
// Zero internal UUIDs (opaque public slugs only), zero tracking/pixels (PR-39), identical neutral screen for closed/unpublished/unknown tenants.
import { ArrowLeft, CalendarCheck, CalendarPlus, Clock } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { EdgePage } from "../../../../components/edge-page";
import { FieldCheck } from "../../../../components/ui/field-check";
import { Input } from "../../../../components/ui/input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { WeekHours } from "../../../../site-designs/_parts/section";
import type { BranchView } from "../../../../site-designs/_contract";
import { CARD, siteButton, TEXT_LINK, WRAP } from "../../../../site-designs/_parts/style";
import {
  addDays,
  clockLabel,
  DAY_PARTS,
  dayLabel,
  dayPart,
  dpNote,
  doctorBranches,
  MONTHS,
  NEUTRAL,
  otpSender,
  type Prefill,
  priceText,
  type PublishedBookingCatalog,
  rupiahText,
  shortDayLabel,
  type Step,
  stepHref,
  STEPS,
  type Typed,
  WRONG_TEXT,
  type WrongField,
  visitTime,
  type WaLink,
  zoneLabel,
} from "../../../../modules/public-site/booking/model";
import { channelOf, keepChannel } from "../../../../modules/public-site/links";
import { FollowChoice } from "./follow-choice";
import { SubmitOnce } from "./submit-once";
import { TurnstileWidget } from "./turnstile";
import { VisitDate } from "./visit-date";

// DESIGN.md tokens only (tenant accent through --tint, set by the site frame) and rem type, so a larger user font scales the
// page; inputs take --control-text from the base layer (16 px compact: no iOS zoom). Buttons and cards are the site's own.
const MAX_DAYS_AHEAD = 90; // the widest window a clinic can open for online booking (SET-16 "horizon", 0028); no free time lies beyond it
const siteCard = `${CARD} grid content-start gap-4 p-[var(--site-card-pad)]`;
const choice =
  "flex min-h-[44px] cursor-pointer items-start gap-[12px] rounded-[var(--radius-field)] border border-[var(--separator)] px-[14px] py-3 transition-colors hover:bg-[var(--surface-2)] has-[:checked]:border-[var(--tint)] has-[:checked]:bg-[var(--tint-soft)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--tint)]";
// A time: the whole box is the choice. Its radio is only hidden from view, so the keyboard and a screen reader still use it.
const slotBox =
  "relative flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-1 text-[0.9375rem] tabular-nums transition-colors hover:bg-[var(--surface-2)] has-[:checked]:border-[var(--tint)] has-[:checked]:bg-[var(--tint)] has-[:checked]:font-semibold has-[:checked]:text-[var(--on-tint)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--tint)] forced-colors:has-[:checked]:bg-[Highlight] forced-colors:has-[:checked]:text-[HighlightText]";
const primary = siteButton("default", "min-h-[48px] w-full min-[700px]:w-auto");
const touch = "min-h-[44px]"; // a patient may hold a tablet: never the 36 px of the staff screens
// A field the browser jumps to (an empty one after the main button) stays clear of the sticky header and, on a phone, the fixed bar.
const clear = "[&_:is(input,select)]:scroll-mt-28 max-[699px]:[&_:is(input,select)]:scroll-mb-40";
const label = "grid min-w-0 content-start gap-1.5 text-[0.875rem] font-medium";
const muted = "m-0 max-w-[68ch] text-[0.875rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]";

// Rendered without the clinic chrome: an unknown or closed clinic shows no tenant data (PR-67).
export function BookingUnavailable() {
  return (
    <EdgePage title={NEUTRAL.title} data-booking="unavailable">
      {NEUTRAL.body}
    </EdgePage>
  );
}

export type ContactLink = { href: string; label: string; number?: string } | null; // WhatsApp, or tel: when the number is no WhatsApp number
export type ClosedBranch = { slug: string; name: string; view: BranchView | null; link: ContactLink }; // view null: the clinic keeps its addresses off its site

function ContactButton({ link, main }: { link: NonNullable<ContactLink>; main: boolean }) {
  const wa = !link.href.startsWith("tel:");
  return (
    <a href={link.href} {...(wa ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={siteButton(main ? "default" : "outline", "min-h-[48px] justify-self-start")}>
      {link.label}
    </a>
  );
}

// No code can be sent now (booking/open.ts): said at the start, with the way that does work. The branch she came for stands first.
export function BookingClosed({ brand, branches, homeHref = "/" }: { brand: string; branches: ClosedBranch[]; homeHref?: string }) {
  const reachable = branches.some((b) => b.link);
  const main = branches.find((b) => b.link)?.slug; // one main button a page
  return (
    <div className={cn(WRAP, "grid min-w-0 gap-6 py-8 min-[700px]:gap-8 min-[700px]:py-12")} data-booking="closed">
      <div className="grid min-w-0 justify-items-start gap-3">
        <BackLink href={homeHref} to="Beranda" />
        <h1>Buat Janji</h1>
        <p role="status" className="m-0 max-w-[68ch] text-[1.0625rem] leading-relaxed text-[var(--label)] [overflow-wrap:anywhere]">
          {`Booking online ${brand} belum dibuka. ${reachable ? "Buat janji langsung dengan klinik." : "Untuk membuat janji, datang langsung ke klinik."}`}
        </p>
        {branches.some((b) => b.link && !b.link.href.startsWith("tel:")) && ( // a message to write only where WhatsApp opens
          <p className="m-0 max-w-[68ch] text-[1rem] leading-relaxed text-[var(--label)] [overflow-wrap:anywhere]">
            Kirim nama, nomor HP, hari, dan jam yang Anda inginkan. Janji Anda tercatat setelah klinik membalas dengan hari dan jamnya.
          </p>
        )}
      </div>
      <ul className="m-0 grid list-none gap-4 p-0 min-[900px]:grid-cols-2">
        {branches.map((b) => (
          <li key={b.slug} className={siteCard}>
            <h2 className="text-[length:var(--site-h3)]">{b.name}</h2>
            {(b.view?.address || b.view?.today) && (
              <div className="grid min-w-0 gap-1 text-[1rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
                {b.view.address && <p className="m-0">{b.view.address}</p>}
                {b.view.today && <p className="m-0 font-semibold text-[var(--label)]">{b.view.today}{b.view.today.startsWith("Buka") ? ` ${b.view.zone}` : ""}</p>}
              </div>
            )}
            {b.link && (
              <div className="grid min-w-0 justify-items-start gap-1">
                <ContactButton link={b.link} main={b.slug === main} />
                {b.link.number && !b.link.href.startsWith("tel:") && <p className={muted}>{`WhatsApp ${b.link.number}`}</p>}
              </div>
            )}
            {b.view?.map && <a href={b.view.map} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>Peta</a>}
            {b.view && <WeekHours branch={b.view} />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BackLink({ href, to }: { href: string; to: string }) {
  return (
    <a href={href} className={`${TEXT_LINK} gap-1.5`}>
      <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
      {`Kembali ke ${to}`}
    </a>
  );
}

/** The step before this one, with every choice so far; from the first step the clinic's home page. */
function backOf(p: BookingViewProps): { href: string; to: string } {
  if (p.step === 1) return { href: p.homeHref ?? keepChannel(channelOf(p.prefill.source))("/"), to: "Beranda" };
  const step = (p.step - 1) as Step;
  return { href: stepHref(p.actions.step1, p.prefill, { step, date: step > 1 ? p.chosenDate : null, slot: step > 1 ? p.chosenSlot : null }), to: STEPS[step - 1] };
}

export type SlotOption = { startsAt: string; localTime: string };
// The booked visit as the confirmation shows it. A name the live site no longer has is null, and its row is left out.
export type BookedVisit = {
  treatment: string | null;
  doctor: string | null;
  branch: string | null;
  address: string | null;
  map?: string | null;
  when: { day: string; time: string } | null;
};
export type BookingViewState =
  | { kind: "loading" }
  | { kind: "error"; message: string; retryHref: string | null; contact?: { link: ContactLink; address: string | null } | null }
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "confirmed"; held: boolean; payBy?: string | null; dp?: string | null; visit: BookedVisit; summary: string; homeHref: string; pageHref?: string | null; calendarHref?: string | null; againHref: string }
  | { kind: "ready"; notice?: string };

export type BookingViewProps = {
  brand: string;
  whatsapp: string | null;
  homeHref?: string;
  catalog: PublishedBookingCatalog;
  prefill: Prefill;
  step: Step;
  chosenDate: string;
  minDate: string; // today in WIB (YYYY-MM-DD): no visit date in the past, no birth date in the future
  chosenSlot: string | null;
  scan: { from: string; until: string }; // step 2: the days looked at
  nextDates: string[]; // step 2: other dates with a free time, soonest first
  slots: SlotOption[];
  treatmentGone?: string | null; // step 1: the treatment she came from cannot be booked online
  doctorGone?: string | null; // step 2: the doctor who was asked for does not do this treatment at this branch
  wrong?: readonly WrongField[]; // step 3 after a refusal: the fields to repair, in the order of the form
  wrongCode?: boolean; // step 4 after a wrong code with attempts left: the code field is marked and has the focus
  typed?: Typed | null; // step 3 after a refusal: what the person had typed
  maskedPhone: string | null;
  intentId?: string | null; // the public handle of the booking step 4 was made for (publicBookingIntentRef), never the token
  wa: WaLink;
  actions: { step1: string; step2: string; step3: string; step4: string; resend: string };
  state: BookingViewState;
  privacyHref: string; // the clinic's own privacy page (G-33)
  turnstileSiteKey?: string | null; // G-07: set only when TURNSTILE_SITE_KEY is configured
};

// G-07 (DEC-138 (5), SEC-12): the client widget renders Turnstile explicitly after hydration (turnstile.tsx). Without
// JavaScript there is no token and the OTP route answers with the step 3 verification message, so the notice
// points to WhatsApp.
function TurnstileField({ siteKey }: { siteKey: string }) {
  return (
    <div className="grid min-w-0 gap-2">
      <TurnstileWidget siteKey={siteKey} />
      <noscript>
        <p className={muted}>Aktifkan JavaScript untuk verifikasi keamanan, atau buat janji lewat WhatsApp klinik.</p>
      </noscript>
    </div>
  );
}

function Steps({ step }: { step: Step }) {
  const pct = (step / STEPS.length) * 100;
  return (
    <div className="grid min-w-0 gap-2">
      <div aria-hidden="true" className="grid gap-2 min-[700px]:hidden">
        <p className="m-0 text-[0.875rem] font-semibold text-[var(--label)] [overflow-wrap:anywhere]">
          <span className="tabular-nums">{`Langkah ${step} dari ${STEPS.length}`}</span>
          {`, ${STEPS[step - 1]}`}
        </p>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-grouped)]">
          <div className="h-full rounded-full bg-[var(--tint)]" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <ol
        aria-label="Langkah membuat janji"
        className="sr-only m-0 list-none p-0 min-[700px]:not-sr-only min-[700px]:grid min-[700px]:grid-cols-4 min-[700px]:gap-4"
      >
        {STEPS.map((name, i) => {
          const n = (i + 1) as Step;
          const active = n === step;
          const done = n < step;
          return (
            <li
              key={name}
              aria-current={active ? "step" : undefined}
              className={cn(
                "border-t-2 pt-2.5 text-[0.875rem] [overflow-wrap:anywhere]",
                active
                  ? "border-[var(--tint)] font-semibold text-tint-ink"
                  : done
                    ? "border-[var(--tint)] text-[var(--label)]"
                    : "border-[var(--separator)] text-[var(--label-2)]",
              )}
            >
              <span className="tabular-nums">{`${n}. `}</span>
              {name}
              {done && <span className="sr-only"> (selesai)</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function HiddenContext({
  prefill,
  chosenSlot,
  intentId,
}: {
  prefill: Prefill;
  chosenSlot?: string | null;
  intentId?: string | null;
}) {
  return (
    <>
      {prefill.treatmentSlug && <input type="hidden" name="layanan" value={prefill.treatmentSlug} />}
      {prefill.branchSlug && <input type="hidden" name="cabang" value={prefill.branchSlug} />}
      {prefill.doctorSlug && <input type="hidden" name="dokter" value={prefill.doctorSlug} />}
      {chosenSlot && <input type="hidden" name="mulai" value={chosenSlot} />}
      {intentId && <input type="hidden" name="intent" value={intentId} />}
      <input type="hidden" name="sumber" value={prefill.source} />
    </>
  );
}

type ChoiceSummary = {
  treatment: string | null;
  duration: string | null;
  price: string | null;
  branch: string | null;
  doctor: string | null;
  date: string | null;
  time: string | null;
  deposit: string | null;
  changeHref: string | null;
  changeWhat: string | null;
};

function buildSummary(p: BookingViewProps): ChoiceSummary {
  const chosenTreatment = p.catalog.treatments.find((x) => x.slug === p.prefill.treatmentSlug);
  const chosenBranch = p.catalog.branches.find((b) => b.slug === p.prefill.branchSlug);
  const doctor = p.catalog.doctors.find((d) => d.slug === p.prefill.doctorSlug)?.name ?? null;
  const visit = p.chosenSlot && chosenBranch ? visitTime(p.chosenSlot, chosenBranch.timezone) : null;
  const dpAmount = chosenTreatment?.dpRequired ? rupiahText(chosenTreatment.dpAmount) : null;
  const dpApplies = Boolean(dpAmount && (!chosenBranch || chosenBranch.dpBooking));
  const deposit = dpApplies && dpAmount ? `${dpAmount}${chosenTreatment?.dpNewOnly ? " (pasien baru)" : ""}` : null;
  const toStep1 = stepHref(p.actions.step1, p.prefill, { step: 1 });
  const toTimes = stepHref(p.actions.step1, p.prefill, { step: 2, date: p.chosenDate, slot: p.chosenSlot });

  return {
    treatment: chosenTreatment?.name ?? null,
    duration: chosenTreatment?.durationMin ? `${chosenTreatment.durationMin} menit` : null,
    price: chosenTreatment ? priceText(chosenTreatment, chosenBranch?.slug) : null,
    branch: chosenBranch?.name ?? null,
    doctor,
    date: visit ? visit.day : p.step >= 2 ? dayLabel(p.chosenDate) : null,
    time: visit ? visit.time : null,
    deposit,
    changeHref: p.step === 2 ? toStep1 : p.step >= 3 ? toTimes : null,
    changeWhat: p.step === 2 ? "layanan" : p.step >= 3 ? "cabang dan waktu" : null,
  };
}

// Without room for the column beside the step (a narrow window or large text): one compact line above the step, with the present "Ubah" link.
function CompactSummary({ summary, step }: { summary: ChoiceSummary; step: Step }) {
  const details =
    step === 2
      ? [summary.doctor ? `dengan ${summary.doctor}` : null].filter(Boolean)
      : [
          [summary.branch, summary.doctor].filter(Boolean).join(", ") || null,
          summary.date && summary.time ? `${summary.date}, ${summary.time}` : null,
          summary.deposit ? `DP ${summary.deposit}` : null,
        ].filter(Boolean);

  return (
    <div
      className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[var(--site-r-card)] bg-[var(--site-ground)] px-4 py-2 @min-[53rem]:hidden"
      data-prefill="layanan"
    >
      <div className="min-w-0 flex-1 basis-48 py-1 text-[0.875rem] leading-snug [overflow-wrap:anywhere]">
        {summary.treatment && <span className="font-semibold text-[var(--label)]">{summary.treatment}</span>}
        {details.length > 0 && (
          <span className="block text-[var(--label-2)]">{details.join(" · ")}</span>
        )}
      </div>
      {summary.changeHref && summary.changeWhat && (
        <a href={summary.changeHref} className={`${TEXT_LINK} min-w-[44px] justify-end`} aria-label={`Ubah ${summary.changeWhat}`}>
          Ubah
        </a>
      )}
    </div>
  );
}

// From 53rem of room: sticky summary column on the right with every choice made so far.
function DesktopSummary({ summary }: { summary: ChoiceSummary }) {
  const rows: { name: string; value: string }[] = [
    ...(summary.treatment
      ? [{ name: "Layanan", value: summary.duration ? `${summary.treatment} (${summary.duration})` : summary.treatment }]
      : []),
    ...(summary.price ? [{ name: "Harga", value: summary.price }] : []),
    ...(summary.branch ? [{ name: "Cabang", value: summary.branch }] : []),
    ...(summary.doctor ? [{ name: "Dokter", value: summary.doctor }] : []),
    ...(summary.date ? [{ name: "Tanggal", value: summary.date }] : []),
    ...(summary.time ? [{ name: "Waktu", value: summary.time }] : []),
    ...(summary.deposit ? [{ name: "Uang muka (DP)", value: summary.deposit }] : []),
  ];

  return (
    <aside aria-labelledby="h-ringkasan" className={cn(siteCard, "hidden @min-[53rem]:sticky @min-[53rem]:top-24 @min-[53rem]:grid")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="h-ringkasan" className="text-[1.125rem] leading-snug">
          Pilihan Anda
        </h2>
        {summary.changeHref && summary.changeWhat && (
          <a href={summary.changeHref} className={TEXT_LINK} aria-label={`Ubah ${summary.changeWhat}`}>
            Ubah
          </a>
        )}
      </div>
      <dl className="m-0 grid min-w-0 divide-y divide-[var(--separator)]">
        {rows.map((row) => (
          <div key={row.name} className="grid min-w-0 gap-0.5 py-2.5 first:pt-0 last:pb-0">
            <dt className="text-[0.8125rem] text-[var(--label-2)]">{row.name}</dt>
            <dd className="m-0 min-w-0 text-[0.9375rem] font-medium text-[var(--label)] tabular-nums [overflow-wrap:anywhere]">
              {row.value}
            </dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-4 gap-y-0.5 py-3 min-[700px]:grid-cols-[9rem_1fr]">
      <dt className="text-[0.875rem] text-[var(--label-2)]">{name}</dt>
      <dd className="m-0 min-w-0 font-medium text-[var(--label)] [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

// Compact: a bottom action bar above the safe area; regular: inline under the form.
// `once`: the form submits a single time (SubmitOnce), for a POST that sends a WhatsApp code or books.
// `afterChoice`: the bar comes only once a time is ticked in the form (group/jam); before that it would lie on the first times (BA-01).
const BAR = "fixed inset-x-0 bottom-0 z-10 border-t border-[var(--separator)] bg-[var(--surface)] px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 min-[700px]:static min-[700px]:border-0 min-[700px]:bg-transparent min-[700px]:p-0 min-[700px]:pt-2";
const BAR_AFTER_CHOICE = "pt-2 max-[699px]:group-has-[[name=mulai]:checked]/jam:fixed max-[699px]:group-has-[[name=mulai]:checked]/jam:inset-x-0 max-[699px]:group-has-[[name=mulai]:checked]/jam:bottom-0 max-[699px]:group-has-[[name=mulai]:checked]/jam:z-10 max-[699px]:group-has-[[name=mulai]:checked]/jam:border-t max-[699px]:group-has-[[name=mulai]:checked]/jam:border-[var(--separator)] max-[699px]:group-has-[[name=mulai]:checked]/jam:bg-[var(--surface)] max-[699px]:group-has-[[name=mulai]:checked]/jam:px-4 max-[699px]:group-has-[[name=mulai]:checked]/jam:pt-3 max-[699px]:group-has-[[name=mulai]:checked]/jam:pb-[max(env(safe-area-inset-bottom),12px)]";
function PrimaryAction({ label, once, afterChoice }: { label: string; once?: string; afterChoice?: boolean }) {
  return (
    <div className={afterChoice ? BAR_AFTER_CHOICE : BAR}>
      {once ? (
        <SubmitOnce label={label} busy={once} className={primary} />
      ) : (
        <button type="submit" className={primary}>
          {label}
        </button>
      )}
    </div>
  );
}

function StepBody({ p }: { p: BookingViewProps }) {
  const chosenTreatment = p.catalog.treatments.find((x) => x.slug === p.prefill.treatmentSlug);
  const branches = chosenTreatment
    ? p.catalog.branches.filter((b) => chosenTreatment.branchSlugs.includes(b.slug))
    : p.catalog.branches;
  const chosenBranch = p.catalog.branches.find((b) => b.slug === p.prefill.branchSlug);
  // Step 2: the times shown belong to this branch and date, also while the fields above already hold another choice.
  const at = chosenBranch ? ` di ${chosenBranch.name}` : "";
  const withDoctor = p.catalog.doctors.find((d) => d.slug === p.prefill.doctorSlug)?.name;
  const askedDoctor = p.step === 1 ? withDoctor : null;
  const withWho = withDoctor ? ` dengan ${withDoctor}` : "";
  const doctors = p.catalog.doctors
    .map((d) => ({ slug: d.slug, name: d.name, at: branches.filter((b) => doctorBranches(p.catalog, d.slug, p.prefill.treatmentSlug).includes(b.slug)).map((b) => b.name) }))
    .filter((d) => d.at.length > 0);
  const maxDate = addDays(p.minDate, MAX_DAYS_AHEAD);
  const nextWeek = addDays(p.scan.until, 1);
  const moreWeeks = nextWeek <= maxDate;
  const far = p.scan.from >= addDays(p.minDate, 7);

  // A refused field says why under it; the first one takes the focus when the page opens.
  const bad = (k: WrongField, first = true) => (p.wrong?.includes(k) ? { "aria-invalid": true, "aria-describedby": `salah-${k}`, autoFocus: first && p.wrong[0] === k } : {});
  const why = (k: WrongField) => p.wrong?.includes(k) && <span id={`salah-${k}`} className="mt-1.5 block text-[0.875rem] font-normal text-[var(--danger)]">{WRONG_TEXT[k]}</span>;

  switch (p.step) {
    case 1:
      return (
        <form method="get" action={p.actions.step1} className={cn(siteCard, clear)} aria-labelledby="h-layanan">
          <h2 id="h-layanan">Pilih layanan</h2>
          {askedDoctor && (
            <p className="m-0 flex flex-wrap items-center justify-between gap-x-4 rounded-[var(--radius-field)] bg-[var(--tint-soft)] px-3 py-1 text-[0.9375rem] text-[var(--label)] [overflow-wrap:anywhere]" data-prefill="dokter">
              <span>Dengan <strong className="font-semibold">{askedDoctor}</strong></span>
              <a href={stepHref(p.actions.step1, { ...p.prefill, doctorSlug: null }, { step: 1 })} className={TEXT_LINK}>Siapa saja</a>
            </p>
          )}
          {p.treatmentGone && (
            <p role="status" className="m-0 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3 text-[0.9375rem] text-[var(--label)] [overflow-wrap:anywhere]">
              {`${p.treatmentGone} belum bisa dipesan online.${p.wa ? " Tanya jadwalnya ke klinik lewat WhatsApp" : " Hubungi klinik untuk jadwalnya"}${p.catalog.treatments.length > 0 ? ", atau pilih layanan lain di bawah ini" : ""}.`}
            </p>
          )}
          {p.catalog.treatments.length > 0 && (
            <fieldset className="m-0 grid gap-2.5 border-0 p-0 @min-[53rem]:grid-cols-2">
              <legend className="sr-only">Layanan</legend>
              {p.catalog.treatments.map((x) => {
                const dpText = x.dpRequired ? rupiahText(x.dpAmount) : null;
                const price = priceText(x);
                const meta = [
                  x.durationMin ? `${x.durationMin} menit` : null,
                  dpText ? `DP ${dpText}${x.dpNewOnly ? " (pasien baru)" : ""}` : null,
                ].filter(Boolean);
                return (
                  <label key={x.slug} className={choice}>
                    <input
                      type="radio"
                      name="layanan"
                      value={x.slug}
                      defaultChecked={x.slug === p.prefill.treatmentSlug}
                      required
                      className="mt-0.5 size-5 shrink-0 accent-[var(--tint)]"
                    />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-[min(1rem,7.5vw)] font-semibold leading-snug text-[var(--label)] [overflow-wrap:anywhere]">
                        {x.name}
                      </span>
                      {meta.length > 0 && (
                        <span className="text-[0.875rem] tabular-nums text-[var(--label-2)] [overflow-wrap:anywhere]">
                          {meta.join(" · ")}
                        </span>
                      )}
                      {price && (
                        <span className="text-[0.9375rem] font-semibold tabular-nums text-[var(--label)] [overflow-wrap:anywhere]">
                          {price}
                          {x.priceNote && <span className="block text-[0.875rem] font-normal text-[var(--label-2)]">{x.priceNote}</span>}
                        </span>
                      )}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {p.wa && p.catalog.treatments.length > 0 && <p className={muted}>Mau beberapa layanan sekaligus, atau datang bersama teman? Tanya klinik lewat WhatsApp.</p>}
          {p.prefill.branchSlug && <input type="hidden" name="cabang" value={p.prefill.branchSlug} />}
          {/* a doctor's "Buat Janji" (PR-67 prefill) keeps the doctor through the treatment choice (HYG-AUDIT-48) */}
          {p.prefill.doctorSlug && <input type="hidden" name="dokter" value={p.prefill.doctorSlug} />}
          <input type="hidden" name="sumber" value={p.prefill.source} />
          {p.catalog.treatments.length > 0 && <PrimaryAction label="Lanjut" />}
        </form>
      );

    case 2:
      return (
        <div className="grid min-w-0 gap-6">
          <form method="get" action={`${p.actions.step1}#h-waktu`} className={siteCard} aria-labelledby="h-filter-waktu">
            <h2 id="h-filter-waktu">Pilih cabang dan tanggal</h2>
            <div className="grid min-w-0 gap-4 @min-[40rem]:grid-cols-2">
              <label className={label}>
                Cabang
                <NativeSelect
                  className={touch}
                  name="cabang"
                  defaultValue={p.prefill.branchSlug ?? (branches.length === 1 ? branches[0].slug : "")}
                  required
                  data-prefill="cabang"
                >
                  <option value="" disabled>
                    Pilih cabang
                  </option>
                  {branches.map((b) => (
                    <option key={b.slug} value={b.slug}>
                      {b.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <div className={label}>
                <label htmlFor="tanggal-kunjungan">Tanggal</label>
                <VisitDate id="tanggal-kunjungan" className={touch} name="tanggal" defaultValue={p.chosenDate} min={p.minDate} max={maxDate} title={`Pilih tanggal dari hari ini sampai ${MAX_DAYS_AHEAD} hari ke depan.`} required aria-describedby="tanggal-terpilih" />
                <span id="tanggal-terpilih" className="text-[0.8125rem] font-normal text-[var(--label-2)]">{`Ditampilkan: ${dayLabel(p.chosenDate)}`}</span>
              </div>
              {doctors.length > 0 && (
                <label className={label}>
                  Dokter
                  <NativeSelect className={touch} name="dokter" defaultValue={p.prefill.doctorSlug ?? ""} data-prefill="dokter">
                    <option value="">Siapa saja</option>
                    {doctors.map((d) => (
                      <option key={d.slug} value={d.slug}>
                        {branches.length > 1 ? `${d.name} (${d.at.join(", ")})` : d.name}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </div>
            {p.doctorGone && (
              <p role="status" className={muted}>
                {`${p.doctorGone} tidak menerima layanan ini${at}. Waktu di bawah ini untuk siapa saja yang bertugas.`}
              </p>
            )}
            {p.prefill.treatmentSlug && <input type="hidden" name="layanan" value={p.prefill.treatmentSlug} />}
            {p.prefill.doctorSlug && doctors.length === 0 && <input type="hidden" name="dokter" value={p.prefill.doctorSlug} />}
            <input type="hidden" name="langkah" value="2" />
            <input type="hidden" name="sumber" value={p.prefill.source} />
            <div>
              <button type="submit" className={siteButton("secondary", "min-h-[44px]")}>
                Lihat Waktu Tersedia
              </button>
            </div>
            <FollowChoice hours="jam" />
          </form>

          <form id="jam" method="get" action={p.actions.step2} className={cn(siteCard, clear, "group/jam inert:[&_button]:opacity-50 inert:[&_fieldset]:opacity-50")} aria-labelledby="h-waktu">
            <h2 id="h-waktu" className="scroll-mt-6 min-[700px]:scroll-mt-28">Pilih waktu kunjungan</h2>
            {p.slots.length > 0 ? (
              <p className="m-0 text-[1rem] font-semibold text-[var(--label)] [overflow-wrap:anywhere]">
                {chosenBranch && <span className="block">{chosenBranch.name}</span>}
                {`${dayLabel(p.chosenDate)}${chosenBranch ? ` (${zoneLabel(chosenBranch.timezone)})` : ""}`}
              </p>
            ) : (
              <p role="status" className={muted}>
                {p.nextDates.length > 0
                  ? `Belum ada waktu kosong${withWho}${at} pada ${dayLabel(p.chosenDate)}. Pilih tanggal lain di bawah ini.`
                  : `Belum ada waktu kosong${withWho}${at} dari ${dayLabel(p.scan.from)} sampai ${dayLabel(p.scan.until)}.${far ? " Janji online mungkin belum dibuka untuk tanggal sejauh ini." : ""} Coba tanggal lain${branches.length > 1 ? ", cabang lain" : ""}${p.wa ? ", atau tanya klinik" : ""}.`}
              </p>
            )}
            {p.nextDates.length > 0 && (
              <nav aria-label="Tanggal lain yang masih kosong" className="grid min-w-0 gap-2">
                <p className={muted}>Tanggal lain yang masih kosong:</p>
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {p.nextDates.map((date) => (
                    <li key={date}>
                      <a href={stepHref(p.actions.step1, p.prefill, { step: 2, date }) + "#h-waktu"} aria-label={dayLabel(date)} className={siteButton("outline", "min-h-[44px] px-4")}>
                        {shortDayLabel(date)}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
            {p.slots.length === 0 && (p.nextDates.length === 0 || withDoctor) && (
              <div className="flex min-w-0 flex-wrap gap-3">
                {withDoctor && (
                  <a href={stepHref(p.actions.step1, { ...p.prefill, doctorSlug: null }, { step: 2, date: p.scan.from }) + "#h-waktu"} className={siteButton("secondary", "min-h-[44px]")}>
                    Lihat waktu dengan siapa saja
                  </a>
                )}
                {p.nextDates.length === 0 && moreWeeks && (
                  <a href={stepHref(p.actions.step1, p.prefill, { step: 2, date: nextWeek }) + "#h-waktu"} className={siteButton("secondary", "min-h-[44px]")}>
                    Lihat minggu berikutnya
                  </a>
                )}
                {p.nextDates.length === 0 && p.wa && (
                  <a href={p.wa.href} target="_blank" rel="noopener noreferrer" className={siteButton("outline", "min-h-[44px]")}>
                    {p.wa.label}
                  </a>
                )}
              </div>
            )}
            {p.slots.length > 0 && (
              <fieldset className="m-0 grid min-w-0 gap-5 border-0 p-0">
                <legend className="sr-only">Waktu kunjungan</legend>
                {DAY_PARTS.map((part) => {
                  const slots = p.slots.filter((x) => dayPart(x.localTime) === part);
                  if (slots.length === 0) return null;
                  return (
                    <div key={part} role="group" aria-labelledby={`waktu-${part}`} className="grid min-w-0 gap-2">
                      <h3 id={`waktu-${part}`} className="m-0 text-[0.875rem] font-semibold text-[var(--label-2)]">
                        {part}
                      </h3>
                      {/* Three across at 390 px, dropping to two when 200% text needs room. */}
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(max(30%,4.25rem),1fr))] gap-2 min-[700px]:grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))]">
                        {slots.map((slot) => (
                          <label key={slot.startsAt} className={slotBox}>
                            <input type="radio" name="mulai" value={slot.startsAt} defaultChecked={p.chosenSlot === slot.startsAt} required className="sr-only" />
                            {clockLabel(slot.localTime)}
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            )}
            {chosenTreatment?.dpRequired && dpNote(chosenTreatment.dpAmount, chosenBranch, chosenTreatment.dpNewOnly) && (
              <p className={`${muted} whitespace-pre-line`} data-dp="">
                {dpNote(chosenTreatment.dpAmount, chosenBranch, chosenTreatment.dpNewOnly)}
              </p>
            )}
            <input type="hidden" name="langkah" value="3" />
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} />
            {p.slots.length > 0 && <PrimaryAction label="Lanjut" afterChoice />}
          </form>
        </div>
      );

    case 3:
      return (
        <form method="post" action={p.actions.step3} className={cn(siteCard, clear)} aria-labelledby="h-data">
          <h2 id="h-data">Data diri</h2>
          <div className="grid min-w-0 gap-4">
            <label className={label}>
              Nama lengkap
              <Input className={touch} name="nama" {...bad("nama")} defaultValue={p.typed?.nama} autoComplete="name" placeholder="Masukkan nama lengkap" required minLength={2} maxLength={120} />
              {why("nama")}
            </label>
            <label className={label}>
              Nomor WhatsApp
              <Input className={touch} name="hp" {...bad("hp")} defaultValue={p.typed?.hp} type="tel" inputMode="tel" autoComplete="tel" placeholder="Contoh: 081234567890" required maxLength={20} />
              {why("hp")}
            </label>
            {/* Three lists in one row: a native date picker starts at today and follows the device's day/month order. Typing jumps in a list too. */}
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1.5 text-[0.875rem] font-medium">Tanggal lahir</legend>
              <div className="flex min-w-0 flex-wrap gap-2 min-[700px]:gap-3">
                <label className={cn(label, "flex-[1_1_4.75rem]")}>
                  Tanggal
                  <NativeSelect className={cn(touch, "w-full min-w-0")} name="lahir_hari" {...bad("lahir")} autoComplete="bday-day" required defaultValue={p.typed?.lahir_hari ?? ""}>
                    <option value="" disabled>
                      Pilih
                    </option>
                    {Array.from({ length: 31 }, (_, i) => (
                      <option key={i}>{i + 1}</option>
                    ))}
                  </NativeSelect>
                </label>
                <label className={cn(label, "flex-[2_1_7rem]")}>
                  Bulan
                  <NativeSelect className={cn(touch, "w-full min-w-0")} name="lahir_bulan" {...bad("lahir", false)} autoComplete="bday-month" required defaultValue={p.typed?.lahir_bulan ?? ""}>
                    <option value="" disabled>
                      Pilih bulan
                    </option>
                    {MONTHS.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <label className={cn(label, "flex-[1.25_1_5.5rem]")}>
                  Tahun
                  <NativeSelect className={cn(touch, "w-full min-w-0")} name="lahir_tahun" {...bad("lahir", false)} autoComplete="bday-year" required defaultValue={p.typed?.lahir_tahun ?? ""}>
                    <option value="" disabled>
                      Pilih
                    </option>
                    {/* back to 1900, the limit of birthDate() */}
                    {Array.from({ length: Number(p.minDate.slice(0, 4)) - 1899 }, (_, i) => (
                      <option key={i}>{Number(p.minDate.slice(0, 4)) - i}</option>
                    ))}
                  </NativeSelect>
                </label>
              </div>
              {why("lahir")}
            </fieldset>
            <label className={label}>
              Jenis kelamin
              <NativeSelect className={touch} name="jenis_kelamin" {...bad("jenis_kelamin")} required defaultValue={p.typed?.jenis_kelamin ?? ""}>
                <option value="" disabled>
                  Pilih jenis kelamin
                </option>
                <option value="female">Perempuan</option>
                <option value="male">Laki-laki</option>
              </NativeSelect>
              {why("jenis_kelamin")}
            </label>
          </div>

          <div className="border-t border-[var(--separator)] pt-4">
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 text-[0.9375rem] leading-snug">
              <input type="checkbox" name="promo" value="ya" defaultChecked={p.typed?.promo === "ya"} className="mt-0.5 size-5 shrink-0 accent-[var(--tint)]" />
              <span className="[overflow-wrap:anywhere]">Saya juga mau menerima pesan promo lewat WhatsApp. Boleh berhenti kapan saja.</span>
            </label>
          </div>

          <p className={muted}>{otpSender(p.brand)}</p>
          {p.turnstileSiteKey && <TurnstileField siteKey={p.turnstileSiteKey} />}
          <p className={muted} data-privacy-notice="">
            Data Anda dipakai {p.brand} untuk mengatur janji dan mengirim pengingat.{" "}
            <a href={p.privacyHref} className="font-semibold text-tint-ink underline underline-offset-2">
              Baca Kebijakan Privasi
            </a>
            .
          </p>
          <input type="hidden" name="tanggal" value={p.chosenDate} />
          <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} />
          <PrimaryAction label="Kirim Kode" once="Mengirim kode…" />
        </form>
      );

    case 4:
      return (
        <div className="grid min-w-0 gap-4">
          <form method="post" action={p.actions.step4} className={cn(siteCard, clear)} aria-labelledby="h-otp">
            <h2 id="h-otp">Masukkan kode OTP</h2>
            <p className="m-0 max-w-[68ch] text-[0.9375rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
              {otpSender(p.brand, p.maskedPhone)}
            </p>
            <label className={label}>
              Kode 6 digit
              <Input
                name="kode"
                {...(p.wrongCode ? { "aria-invalid": true, "aria-describedby": "salah-booking", autoFocus: true } : {})}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="6 digit"
                required
                className="min-h-[56px] w-full max-w-[16rem] text-center text-[1.5rem] font-semibold tabular-nums tracking-[0.35em] placeholder:text-[1.0625rem] placeholder:font-normal placeholder:tracking-normal"
              />
            </label>
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} intentId={p.intentId} />
            <PrimaryAction label="Konfirmasi Jadwal" once="Mengonfirmasi jadwal…" />
          </form>

          <form method="post" action={p.actions.resend} className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} intentId={p.intentId} />
            <SubmitOnce label="Kirim Ulang Kode" busy="Mengirim kode…" className={siteButton("outline", "min-h-[44px]")} />
            <p className={muted}>Kode belum masuk? Tunggu 1 menit, lalu minta kode baru.</p>
          </form>
        </div>
      );
  }
}

function Help({ wa, question }: { wa: WaLink; question: string }) {
  if (!wa) return null;
  const ext = !wa.href.startsWith("tel:");
  return (
    <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-5 text-[0.875rem]">
      <span className="text-[var(--label-2)]">{question}</span>
      <a href={wa.href} {...(ext ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={TEXT_LINK}>
        {wa.label}
      </a>
    </footer>
  );
}

// After the booking: state, date and time largest, branch and address, deposit with its last time, then how to reach the clinic.
function Confirmed({ state, wa }: { state: Extract<BookingViewState, { kind: "confirmed" }>; wa: WaLink }) {
  const { visit } = state;
  const Icon = state.held ? Clock : CalendarCheck;
  return (
    <div className={cn(WRAP, "py-8 min-[700px]:py-12")} data-booking="confirmed">
      <div className="mx-auto grid w-full max-w-[680px] min-w-0 gap-6">
        <section role="status" className={siteCard} aria-labelledby="h-confirmed">
          <h1
            id="h-confirmed"
            className={cn(
              "text-[length:var(--site-h2)] flex min-w-0 items-center gap-3",
              state.held ? "text-[var(--warning)]" : "text-[var(--success)]",
            )}
          >
            <Icon aria-hidden="true" className="size-7 shrink-0" />
            <span className="min-w-0">{state.held ? "Menunggu Uang Muka" : "Jadwal Diterima"}</span>
          </h1>
          <p className="m-0 max-w-[68ch] text-[1rem] leading-relaxed text-[var(--label-2)] [overflow-wrap:anywhere]">
            {state.summary}
          </p>

          {visit.when && (
            <div className="grid min-w-0 gap-1 py-2">
              <p className="m-0 text-[1.375rem] font-semibold leading-snug text-[var(--label)] [overflow-wrap:anywhere] min-[700px]:text-[1.625rem]">
                {visit.when.day}
              </p>
              <p className="m-0 text-[1.25rem] font-semibold tabular-nums text-tint-ink [overflow-wrap:anywhere] min-[700px]:text-[1.5rem]">
                {visit.when.time}
              </p>
            </div>
          )}

          <dl className="m-0 grid min-w-0 divide-y divide-[var(--separator)] border-y border-[var(--separator)]">
            {visit.branch && (
              <Row name="Cabang">
                {visit.branch}
                {visit.address && <span className="mt-0.5 block font-normal text-[var(--label-2)]">{visit.address}</span>}
                {visit.map && <a href={visit.map} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>Peta</a>}
              </Row>
            )}
            {visit.treatment && <Row name="Layanan">{visit.treatment}</Row>}
            {visit.doctor && <Row name="Dokter">{visit.doctor}</Row>}
            {state.held && state.dp && <Row name="Uang muka (DP)">{state.dp}</Row>}
            {state.held && state.payBy && <Row name="Bayar sebelum">{state.payBy}</Row>}
          </dl>

          {state.calendarHref && (
            <div className="grid min-w-0 gap-2">
              <a href={state.calendarHref} download="janji-kunjungan.ics" className={siteButton("outline", "min-h-[44px] justify-self-start")}>
                <CalendarPlus aria-hidden="true" className="size-4 shrink-0" />
                Simpan ke Kalender
              </a>
              {/* the signed confirmation behind it lives 5 minutes (verify route) */}
              <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">Simpan sekarang. Tombol kalender ini berlaku 5 menit.</p>
            </div>
          )}

          <p className="m-0 text-[0.9375rem] text-[var(--label)]">
            Saat menghubungi klinik, sebutkan nama dan nomor WhatsApp yang Anda pakai untuk membuat janji.
          </p>

          {state.pageHref ? (
            <div className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-4">
              <p className="m-0 text-[1rem] text-[var(--label)]">{state.held ? "Lihat DP dan batas waktunya, dan jawab pertanyaan kesehatan sebelum datang." : "Lihat jadwal ini dan sampai kapan bisa diubah atau dibatalkan, dan jawab pertanyaan kesehatan sebelum datang."}</p>
              <a href={state.pageHref} rel="noreferrer" className={siteButton("default", "min-h-[44px] justify-self-start")}>Buka Halaman Saya</a>
              <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">{`Buka sekarang di perangkat ini, lalu simpan alamatnya. Tombol ini berlaku 1 jam; ${state.held ? "batas waktu DP tetap seperti di atas" : "jadwal Anda tetap tercatat setelah itu"}.`}</p>
            </div>
          ) : (
            <p className="m-0 text-[0.9375rem] text-[var(--label-2)]">
              Ingin melihat jadwal ini lagi di Halaman Pasien? Minta tautannya ke klinik.
            </p>
          )}

          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 pt-1">
            <a href={state.homeHref} className={siteButton("secondary", "min-h-[44px]")}>
              Kembali ke Beranda
            </a>
            <a href={state.againHref} className={TEXT_LINK}>
              Buat janji lain
            </a>
          </div>
        </section>
        <Help wa={wa} question={state.held ? "Perlu bantuan untuk membayar DP?" : "Perlu mengubah jadwal?"} />
      </div>
    </div>
  );
}

// The booking body. The page renders it inside the site frame (clinic name, accent, policy links) with no sticky
// Buat Janji bar of its own, so the root is a plain block, not <main>.
export function BookingView(p: BookingViewProps) {
  const { state } = p;
  if (state.kind === "confirmed") return <Confirmed state={state} wa={p.wa} />;
  // Step 1 is the first choice itself: a summary there would keep showing the treatment of the link while another one is ticked.
  const summary = p.step > 1 ? buildSummary(p) : null;

  // The columns follow the room in rem, so 200 % text stacks them. No container on a phone: in some browsers it would catch the fixed bar (PrimaryAction).
  return (
    <div
      className={cn(WRAP, "grid min-w-0 gap-6 py-8 min-[700px]:@container min-[700px]:gap-8 min-[700px]:py-12")}
      data-booking="open"
      data-step={p.step}
    >
      <FieldCheck />
      <div className="grid min-w-0 gap-5">
        <div className="grid min-w-0 justify-items-start gap-1">
          <BackLink {...backOf(p)} />
          <h1>Buat Janji</h1>
        </div>
        <Steps step={p.step} />
      </div>

      <div className={cn("grid min-w-0 gap-6", summary && "@min-[53rem]:grid-cols-[minmax(0,1fr)_20rem] @min-[53rem]:items-start @min-[53rem]:gap-8")}>
        <div className="grid min-w-0 gap-4">
          {state.kind === "loading" && (
            <p role="status" aria-busy="true" className={siteCard}>
              Memuat jadwal…
            </p>
          )}

          {state.kind === "blocked" && (
            <div role="status" className={siteCard}>
              <p className="m-0 font-semibold">{state.reason}</p>
              <p className={muted}>{state.unblock}</p>
            </div>
          )}

          {state.kind === "ready" && state.notice && (
            <p
              role="status"
              className="m-0 rounded-[var(--site-r-card)] border border-[var(--success)] bg-[var(--success-soft)] p-5 font-semibold text-[var(--success)] [overflow-wrap:anywhere]"
            >
              {state.notice}
            </p>
          )}

          {state.kind === "error" && (
            <div
              role="alert"
              className="grid min-w-0 gap-2 rounded-[var(--site-r-card)] border border-[var(--danger)] bg-[var(--danger-soft)] p-5"
            >
              <p id="salah-booking" className="m-0 font-semibold text-[var(--danger)] [overflow-wrap:anywhere]">{state.message}</p>
              {state.contact?.link && <ContactButton link={state.contact.link} main={false} />}
              {state.contact && !state.contact.link && state.contact.address && <p className="m-0 text-[var(--label)]">{`Alamat klinik: ${state.contact.address}`}</p>}
              {state.retryHref && (
                <a href={state.retryHref} className={TEXT_LINK}>
                  Ulangi dari awal
                </a>
              )}
            </div>
          )}

          {summary && <CompactSummary summary={summary} step={p.step} />}

          {state.kind !== "blocked" && state.kind !== "loading" && <StepBody p={p} />}

          <Help wa={p.wa} question="Butuh bantuan?" />
        </div>

        {summary && <DesktopSummary summary={summary} />}
      </div>
    </div>
  );
}
