// Booking publik (UX-24, PR-67; T-126) — presentational server components.
// Zero internal UUIDs (opaque public slugs only), zero tracking/pixels (PR-39), identical neutral screen for closed/unpublished/unknown tenants.
import { CalendarCheck, Clock } from "lucide-react";
import { cn } from "cn";
import type { ReactNode } from "react";
import { Input } from "../../../../components/ui/input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { siteButton, siteCard } from "../_shared";
import {
  addDays,
  clockLabel,
  DAY_PARTS,
  dayLabel,
  dayPart,
  dpNote,
  MONTHS,
  NEUTRAL,
  otpSender,
  type Prefill,
  type PublishedBookingCatalog,
  shortDayLabel,
  type Step,
  stepHref,
  STEPS,
  visitTime,
  type WaLink,
  zoneLabel,
} from "./model";
import { SubmitOnce } from "./submit-once";
import { TurnstileWidget } from "./turnstile";

// DESIGN.md tokens only (tenant accent through --tint, set by PublicShell) and rem type, so a larger user font scales the
// page; inputs take --control-text from the base layer (16 px compact: no iOS zoom). Buttons and cards are the site's own.
const screen = "min-h-dvh bg-[var(--bg-grouped)] px-4 pb-10 pt-8 text-[var(--label)] min-[700px]:px-5";
const MAX_DAYS_AHEAD = 90; // the widest window a clinic can open for online booking (SET-16 "horizon", 0028); no free time lies beyond it
const column = "mx-auto grid w-full max-w-[640px] min-w-0 gap-6";
const choice =
  "flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[var(--radius-field)] border border-[var(--separator)] px-3 py-2 transition-colors has-[:checked]:border-[var(--tint)] has-[:checked]:bg-[var(--tint-soft)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--tint)]";
// A time: the whole box is the choice. Its radio is only hidden from view, so the keyboard and a screen reader still use it.
const slotBox =
  "relative flex min-h-[44px] cursor-pointer items-center justify-center rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-1 text-[0.9375rem] tabular-nums transition-colors hover:bg-[var(--surface-2)] has-[:checked]:border-[var(--tint)] has-[:checked]:bg-[var(--tint)] has-[:checked]:font-semibold has-[:checked]:text-[var(--on-tint)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--tint)] forced-colors:has-[:checked]:bg-[Highlight] forced-colors:has-[:checked]:text-[HighlightText]";
const primary = siteButton("default", "min-h-[48px] w-full min-[700px]:w-auto");
const touch = "min-h-[44px]"; // a patient may hold a tablet: never the 36 px of the staff screens
// A field the browser jumps to (an empty one after the main button) stays clear of the sticky header and, on a phone, the fixed bar.
const clear = "[&_:is(input,select)]:scroll-mt-28 max-[699px]:[&_:is(input,select)]:scroll-mb-40";
const label = "grid min-w-0 content-start gap-1 text-[0.875rem]";
const link = "inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)] underline-offset-4 hover:underline";
const muted = "m-0 text-[0.875rem] text-[var(--label-2)] [overflow-wrap:anywhere]";
const heading = "m-0 text-[1.125rem] font-semibold";

// Rendered without the clinic chrome: an unknown or closed clinic shows no tenant data (PR-67).
export function BookingUnavailable() {
  return (
    <main className={screen} data-booking="unavailable">
      <div className={column}>
        <h1 className="m-0 text-[1.75rem] font-bold leading-tight [overflow-wrap:anywhere]">{NEUTRAL.title}</h1>
        <p role="status" className={cn(siteCard, "text-[var(--label-2)]")}>
          {NEUTRAL.body}
        </p>
      </div>
    </main>
  );
}

export type SlotOption = { startsAt: string; localTime: string };
// The booked visit as the confirmation shows it. A name the live site no longer has is null, and its row is left out.
export type BookedVisit = {
  treatment: string | null;
  doctor: string | null;
  branch: string | null;
  address: string | null;
  when: { day: string; time: string } | null;
};
export type BookingViewState =
  | { kind: "loading" }
  | { kind: "error"; message: string; retryHref: string }
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "confirmed"; held: boolean; payBy?: string | null; dp?: string | null; visit: BookedVisit; bookingCode: string; summary: string; homeHref: string; againHref: string }
  | { kind: "ready"; notice?: string };

export type BookingViewProps = {
  brand: string;
  whatsapp: string | null;
  catalog: PublishedBookingCatalog;
  prefill: Prefill;
  step: Step;
  chosenDate: string;
  minDate: string; // today in WIB (YYYY-MM-DD): no visit date in the past, no birth date in the future
  chosenSlot: string | null;
  scan: { from: string; until: string }; // step 2: the days looked at
  nextDates: string[]; // step 2: other dates with a free time, soonest first
  slots: SlotOption[];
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
  return (
    <ol aria-label="Langkah membuat janji" className="m-0 grid list-none grid-cols-2 gap-2 p-0 min-[700px]:grid-cols-4">
      {STEPS.map((label, i) => {
        const n = (i + 1) as Step;
        return (
          <li
            key={label}
            aria-current={n === step ? "step" : undefined}
            className={`rounded-[var(--radius-field)] px-3 py-2 text-[0.8125rem] [overflow-wrap:anywhere] ${
              n === step
                ? "bg-[var(--tint-soft)] font-semibold text-[var(--tint)]"
                : "bg-[var(--bg-grouped)] text-[var(--label-2)]"
            }`}
          >
            <span className="tabular-nums">{`${n}. `}</span>
            {label}
            {n < step && <span className="sr-only"> (selesai)</span>}
          </li>
        );
      })}
    </ol>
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

// The choices so far in one row, with the way back to change them (they stay chosen there).
function Chosen({ children, href, what }: { children: ReactNode; href: string; what: string }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 rounded-[var(--radius-group)] bg-[var(--bg-grouped)] px-5 py-2" data-prefill="layanan">
      <div className="grid min-w-0 flex-1 basis-48 py-1 text-[0.875rem] [overflow-wrap:anywhere]">{children}</div>
      <a href={href} className={`${link} min-w-[44px] justify-end`} aria-label={`Ubah ${what}`}>
        Ubah
      </a>
    </div>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-4 py-2.5 min-[700px]:grid-cols-[7rem_1fr]">
      <dt className="text-[0.875rem] text-[var(--label-2)]">{name}</dt>
      <dd className="m-0 min-w-0 font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

// Compact: a bottom action bar above the safe area; regular: inline under the form.
// `once`: the form submits a single time (SubmitOnce), for a POST that sends a WhatsApp code or books.
function PrimaryAction({ label, once }: { label: string; once?: string }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--separator)] bg-[var(--surface)] px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 min-[700px]:static min-[700px]:border-0 min-[700px]:bg-transparent min-[700px]:p-0">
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
  const doctor = p.catalog.doctors.find((d) => d.slug === p.prefill.doctorSlug)?.name;
  const visit = p.chosenSlot && chosenBranch ? visitTime(p.chosenSlot, chosenBranch.timezone) : null;
  // Step 2: the times shown belong to this branch and date, also while the fields above already hold another choice.
  const at = chosenBranch ? ` di ${chosenBranch.name}` : "";
  const nextWeek = addDays(p.scan.until, 1);
  const moreWeeks = nextWeek <= addDays(p.minDate, MAX_DAYS_AHEAD);
  const far = p.scan.from >= addDays(p.minDate, 7);
  const toTimes = stepHref(p.actions.step1, p.prefill, { step: 2, date: p.chosenDate, slot: p.chosenSlot });
  // Steps 3 and 4: what is being booked.
  const chosen = (
    <Chosen href={toTimes} what="cabang dan waktu">
      <span className="font-semibold">{chosenTreatment?.name}</span>
      <span>{[chosenBranch?.name, doctor].filter(Boolean).join(", ")}</span>
      {visit && <span>{`${visit.day}, ${visit.time}`}</span>}
    </Chosen>
  );

  switch (p.step) {
    case 1:
      return (
        <form method="get" action={p.actions.step1} className={cn(siteCard, clear)} aria-labelledby="h-layanan">
          <h2 id="h-layanan" className={heading}>
            Pilih layanan
          </h2>
          {p.catalog.treatments.length === 0 ? (
            <p role="status" className={muted}>
              Belum ada layanan yang bisa dijadwalkan secara online.
              {p.wa ? " Hubungi klinik lewat WhatsApp untuk membuat janji." : ""}
            </p>
          ) : (
            <fieldset className="m-0 grid gap-2 border-0 p-0">
              <legend className="sr-only">Layanan</legend>
              {p.catalog.treatments.map((x) => (
                <label key={x.slug} className={`${choice} text-[0.9375rem]`}>
                  <input type="radio" name="layanan" value={x.slug} defaultChecked={x.slug === p.prefill.treatmentSlug} required className="size-5 shrink-0 accent-[var(--tint)]" />
                  <span className="[overflow-wrap:anywhere]">{x.name}</span>
                </label>
              ))}
            </fieldset>
          )}
          {p.prefill.branchSlug && <input type="hidden" name="cabang" value={p.prefill.branchSlug} />}
          {/* a doctor's "Buat Janji" (PR-67 prefill) keeps the doctor through the treatment choice (HYG-AUDIT-48) */}
          {p.prefill.doctorSlug && <input type="hidden" name="dokter" value={p.prefill.doctorSlug} />}
          <input type="hidden" name="sumber" value={p.prefill.source} />
          {p.catalog.treatments.length > 0 && <PrimaryAction label="Lanjut" />}
        </form>
      );

    case 2:
      return (
        <div className="grid min-w-0 gap-4">
          <Chosen href={stepHref(p.actions.step1, p.prefill, { step: 1 })} what="layanan">
            <span className="font-semibold">{chosenTreatment?.name}</span>
            {doctor && <span>{`dengan ${doctor}`}</span>}
          </Chosen>
          <form method="get" action={p.actions.step1} className={siteCard} aria-labelledby="h-filter-waktu">
            <h2 id="h-filter-waktu" className={heading}>
              Pilih cabang dan tanggal
            </h2>
            <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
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
              <label className={label}>
                Tanggal
                <Input className={touch} type="date" name="tanggal" defaultValue={p.chosenDate} min={p.minDate} required aria-describedby="tanggal-terpilih" />
                <span id="tanggal-terpilih" className="text-[var(--label-2)]">{`Ditampilkan: ${dayLabel(p.chosenDate)}`}</span>
              </label>
            </div>
            {p.prefill.treatmentSlug && <input type="hidden" name="layanan" value={p.prefill.treatmentSlug} />}
            {p.prefill.doctorSlug && <input type="hidden" name="dokter" value={p.prefill.doctorSlug} />}
            <input type="hidden" name="langkah" value="2" />
            <input type="hidden" name="sumber" value={p.prefill.source} />
            <div>
              <button type="submit" className={siteButton("secondary", "min-h-[44px]")}>
                Lihat Waktu Tersedia
              </button>
            </div>
          </form>

          <form method="get" action={p.actions.step2} className={cn(siteCard, clear)} aria-labelledby="h-waktu">
            <h2 id="h-waktu" className={heading}>
              Pilih waktu kunjungan
            </h2>
            {p.slots.length > 0 ? (
              <p className="m-0 font-semibold [overflow-wrap:anywhere]">
                {chosenBranch && <span className="block">{chosenBranch.name}</span>}
                {`${dayLabel(p.chosenDate)}${chosenBranch ? ` (${zoneLabel(chosenBranch.timezone)})` : ""}`}
              </p>
            ) : (
              <p role="status" className={muted}>
                {p.nextDates.length > 0
                  ? `Belum ada waktu kosong${at} pada ${dayLabel(p.chosenDate)}. Pilih tanggal lain di bawah ini.`
                  : `Belum ada waktu kosong${at} dari ${dayLabel(p.scan.from)} sampai ${dayLabel(p.scan.until)}.${far ? " Janji online mungkin belum dibuka untuk tanggal sejauh ini." : ""} Coba tanggal lain${branches.length > 1 ? ", cabang lain" : ""}${p.wa ? " atau tanya klinik" : ""}.`}
              </p>
            )}
            {p.nextDates.length > 0 && (
              <nav aria-label="Tanggal lain yang masih kosong" className="grid min-w-0 gap-2">
                <p className={muted}>Tanggal lain yang masih kosong:</p>
                <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                  {p.nextDates.map((date) => (
                    <li key={date}>
                      <a href={stepHref(p.actions.step1, p.prefill, { step: 2, date })} aria-label={dayLabel(date)} className={siteButton("outline", "min-h-[44px] px-4")}>
                        {shortDayLabel(date)}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            )}
            {p.slots.length === 0 && p.nextDates.length === 0 && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {moreWeeks && (
                  <a href={stepHref(p.actions.step1, p.prefill, { step: 2, date: nextWeek })} className={siteButton("secondary", "min-h-[44px]")}>
                    Lihat minggu berikutnya
                  </a>
                )}
                {p.wa && (
                  <a href={p.wa.href} target="_blank" rel="noopener noreferrer" className={siteButton("outline", "min-h-[44px]")}>
                    {p.wa.label}
                  </a>
                )}
              </div>
            )}
            {p.slots.length > 0 && (
              <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
                <legend className="sr-only">Waktu kunjungan</legend>
                {DAY_PARTS.map((part) => {
                  const slots = p.slots.filter((x) => dayPart(x.localTime) === part);
                  if (slots.length === 0) return null;
                  return (
                    <div key={part} role="group" aria-labelledby={`waktu-${part}`} className="grid min-w-0 gap-2">
                      <h3 id={`waktu-${part}`} className="m-0 text-[0.875rem] font-semibold text-[var(--label-2)]">
                        {part}
                      </h3>
                      {/* three across on a phone, two when large text needs the room */}
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(max(30%,3.4rem),1fr))] gap-2 min-[700px]:grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))]">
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
            {p.slots.length > 0 && <PrimaryAction label="Lanjut" />}
          </form>
        </div>
      );

    case 3:
      return (
        <div className="grid min-w-0 gap-4">
          {chosen}
          <form method="post" action={p.actions.step3} className={cn(siteCard, clear)} aria-labelledby="h-data">
            <h2 id="h-data" className={heading}>
              Data diri
            </h2>
            <label className={label}>
              Nama lengkap
              <Input className={touch} name="nama" autoComplete="name" placeholder="Masukkan nama lengkap" required minLength={2} maxLength={120} />
            </label>
            <label className={label}>
              Nomor WhatsApp
              <Input className={touch} name="hp" type="tel" inputMode="tel" autoComplete="tel" placeholder="Contoh: 081234567890" required maxLength={20} />
            </label>
            {/* Three plain fields: a native date picker starts at today and shows the device's own order of day and month. */}
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1 text-[0.875rem] font-medium">Tanggal lahir</legend>
              <div className="flex min-w-0 flex-wrap gap-3">
                <label className={`${label} flex-1 basis-16`}>
                  Tanggal
                  <Input className={touch} name="lahir_hari" inputMode="numeric" autoComplete="bday-day" placeholder="17" required maxLength={2} pattern="0?[1-9]|[12][0-9]|3[01]" title="Tanggal 1 sampai 31" />
                </label>
                <label className={`${label} flex-[2] basis-36`}>
                  Bulan
                  <NativeSelect className={touch} name="lahir_bulan" autoComplete="bday-month" required defaultValue="">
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
                <label className={`${label} flex-1 basis-20`}>
                  Tahun
                  <Input className={touch} name="lahir_tahun" inputMode="numeric" autoComplete="bday-year" placeholder="1990" required maxLength={4} pattern="(19|20)[0-9]{2}" title="Tahun dengan 4 angka, contoh 1990" />
                </label>
              </div>
            </fieldset>
            <label className={label}>
              Jenis kelamin
              <NativeSelect className={touch} name="jenis_kelamin" required defaultValue="">
                <option value="" disabled>
                  Pilih jenis kelamin
                </option>
                <option value="female">Perempuan</option>
                <option value="male">Laki-laki</option>
              </NativeSelect>
            </label>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2 text-[0.9375rem] leading-snug">
              <input type="checkbox" name="promo" value="ya" className="mt-0.5 size-5 shrink-0 accent-[var(--tint)]" />
              <span>Saya juga mau menerima pesan promo lewat WhatsApp. Boleh berhenti kapan saja.</span>
            </label>
            <p className={muted}>{otpSender(p.brand, p.whatsapp)}</p>
            <p className={muted} data-privacy-notice="">
              Data Anda dipakai {p.brand} untuk mengatur janji dan mengirim pengingat.{" "}
              <a href={p.privacyHref} className="font-semibold text-[var(--tint)] underline underline-offset-2">
                Baca Kebijakan Privasi
              </a>
              .
            </p>
            {p.turnstileSiteKey && <TurnstileField siteKey={p.turnstileSiteKey} />}
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} />
            <PrimaryAction label="Kirim Kode" once="Mengirim kode…" />
          </form>
        </div>
      );

    case 4:
      return (
        <div className="grid min-w-0 gap-4">
          {chosen}
          <form method="post" action={p.actions.step4} className={cn(siteCard, clear)} aria-labelledby="h-otp">
            <h2 id="h-otp" className={heading}>
              Masukkan kode OTP
            </h2>
            <p className={muted}>
              {otpSender(p.brand, p.whatsapp, p.maskedPhone)}
            </p>
            <label className={label}>
              Kode 6 digit
              <Input
                name="kode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="6 digit"
                required
                className={cn(touch, "tabular-nums tracking-[0.25em]")}
              />
            </label>
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} intentId={p.intentId} />
            <PrimaryAction label="Konfirmasi Jadwal" once="Mengonfirmasi jadwal…" />
          </form>

          <form method="post" action={p.actions.resend} className="flex justify-start">
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} chosenSlot={p.chosenSlot} intentId={p.intentId} />
            <SubmitOnce label="Kirim Ulang Kode" busy="Mengirim kode…" className={siteButton("secondary", "min-h-[44px]")} />
          </form>
        </div>
      );
  }
}

function Help({ wa, question }: { wa: WaLink; question: string }) {
  if (!wa) return null;
  return (
    <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-4 text-[0.875rem]">
      <span className="text-[var(--label-2)]">{question}</span>
      <a href={wa.href} target="_blank" rel="noopener noreferrer" className={link}>
        {wa.label}
      </a>
    </footer>
  );
}

// After the booking: what was booked, then the reference. No step bar: there is no step left.
function Confirmed({ state, wa }: { state: Extract<BookingViewState, { kind: "confirmed" }>; wa: WaLink }) {
  const { visit } = state;
  const Icon = state.held ? Clock : CalendarCheck;
  return (
    <div className={column} data-booking="confirmed">
      <section role="status" className={siteCard} aria-labelledby="h-confirmed">
        <h1
          id="h-confirmed"
          className={`m-0 flex min-w-0 flex-wrap items-center gap-2 text-[1.5rem] font-bold leading-tight ${state.held ? "text-[var(--warning)]" : "text-[var(--success)]"}`}
        >
          <Icon aria-hidden="true" className="size-6 shrink-0" />
          {state.held ? "Menunggu Uang Muka" : "Jadwal Diterima"}
        </h1>
        <p className="m-0 text-[0.9375rem] [overflow-wrap:anywhere]">{state.summary}</p>
        <dl className="m-0 grid min-w-0 divide-y divide-[var(--separator)] border-y border-[var(--separator)]">
          {visit.treatment && <Row name="Layanan">{visit.treatment}</Row>}
          {visit.doctor && <Row name="Dokter">{visit.doctor}</Row>}
          {visit.branch && (
            <Row name="Cabang">
              {visit.branch}
              {visit.address && <span className="block font-normal text-[var(--label-2)]">{visit.address}</span>}
            </Row>
          )}
          {visit.when && <Row name="Tanggal">{visit.when.day}</Row>}
          {visit.when && <Row name="Jam">{visit.when.time}</Row>}
          {state.held && state.dp && <Row name="Uang muka (DP)">{state.dp}</Row>}
          {state.held && state.payBy && <Row name="Bayar sebelum">{state.payBy}</Row>}
        </dl>
        <p className="m-0 text-[0.9375rem]">
          Referensi: <span className="font-mono font-semibold tracking-wider">{state.bookingCode}</span>
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
          <a href={state.homeHref} className={siteButton("secondary", "min-h-[44px]")}>
            Kembali ke Beranda
          </a>
          <a href={state.againHref} className={link}>
            Buat janji lain
          </a>
        </div>
      </section>
      <Help wa={wa} question="Perlu mengubah jadwal?" />
    </div>
  );
}

// The booking body. The page renders it inside PublicShell (clinic name, accent, policy links) with no sticky
// Buat Janji bar of its own, so the root is a plain block, not <main>.
export function BookingView(p: BookingViewProps) {
  const { state } = p;
  if (state.kind === "confirmed") return <Confirmed state={state} wa={p.wa} />;
  return (
    <div className={column} data-booking="open" data-step={p.step}>
      <h1 className="m-0 text-[1.75rem] font-bold leading-tight [overflow-wrap:anywhere]">Buat Janji</h1>

      <Steps step={p.step} />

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
        <p role="status" className={cn(siteCard, "m-0 border-[var(--success)] bg-[var(--success-soft)] font-semibold text-[var(--success)]")}>
          {state.notice}
        </p>
      )}

      {state.kind === "error" && (
        <div role="alert" className={cn(siteCard, "border-[var(--danger)] bg-[var(--danger-soft)]")}>
          <p className="m-0 font-semibold text-[var(--danger)]">{state.message}</p>
          <a href={state.retryHref} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)] no-underline">
            Ulangi dari awal
          </a>
        </div>
      )}

      {state.kind !== "blocked" && state.kind !== "loading" && <StepBody p={p} />}

      <Help wa={p.wa} question="Butuh bantuan memilih jadwal?" />
    </div>
  );
}
