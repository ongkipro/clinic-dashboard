// Booking publik (UX-24, PR-67; T-126) — presentational server components.
// Zero internal UUIDs (opaque public slugs only), zero tracking/pixels (PR-39), identical neutral screen for closed/unpublished/unknown tenants.
import {
  dpNote,
  NEUTRAL,
  otpSender,
  type Prefill,
  type PublishedBookingCatalog,
  type Step,
  STEPS,
  type WaLink,
  zoneLabel,
} from "./model";
import { SubmitOnce } from "./submit-once";
import { TurnstileWidget } from "./turnstile";

// DESIGN.md tokens only (tenant accent through --tint, set by PublicShell) and rem type, so a larger user font scales the
// page; inputs take --control-text from the base layer (16 px compact: no iOS zoom).
export const screen = "min-h-dvh bg-[var(--bg-grouped)] px-4 pb-10 pt-8 text-[var(--label)] min-[700px]:px-5";
const column = "mx-auto grid w-full max-w-[640px] min-w-0 gap-6";
const panelBase = "grid min-w-0 gap-3 rounded-[var(--radius-group)] border p-5";
const panel = `${panelBase} border-[var(--separator)] bg-[var(--surface)]`;
const field =
  "min-h-[44px] w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-3 text-[var(--label)]";
const choice =
  "flex min-h-[44px] cursor-pointer items-center gap-3 rounded-[var(--radius-field)] border border-[var(--separator)] px-3 py-2 transition-colors has-[:checked]:border-[var(--tint)] has-[:checked]:bg-[var(--tint-soft)] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--tint)]";
const primary =
  "min-h-[48px] w-full rounded-full bg-[var(--tint)] px-5 text-[0.9375rem] font-semibold text-[var(--on-tint)] hover:bg-[var(--tint-pressed)] min-[700px]:w-auto";
const secondary =
  "inline-flex min-h-[44px] items-center rounded-full border border-[var(--separator)] bg-[var(--surface)] px-4 text-[0.875rem] font-semibold text-[var(--label)]";
const muted = "m-0 text-[0.875rem] text-[var(--label-2)] [overflow-wrap:anywhere]";
const heading = "m-0 text-[1.125rem] font-semibold";

// Rendered without the clinic chrome: an unknown or closed clinic shows no tenant data (PR-67).
export function BookingUnavailable() {
  return (
    <main className={screen} data-booking="unavailable">
      <div className={column}>
        <h1 className="m-0 text-[1.75rem] font-bold leading-tight [overflow-wrap:anywhere]">{NEUTRAL.title}</h1>
        <p role="status" className={`${panel} text-[var(--label-2)]`}>
          {NEUTRAL.body}
        </p>
      </div>
    </main>
  );
}

export type SlotOption = { value: string; label: string };
export type BookingViewState =
  | { kind: "loading" }
  | { kind: "error"; message: string; retryHref: string }
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "confirmed"; bookingCode: string; summary: string }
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
  slots: SlotOption[];
  maskedPhone: string | null;
  intentId?: string | null;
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

// Compact: a bottom action bar above the safe area; regular: inline under the form.
// `once`: the form submits a single time (SubmitOnce), for a POST that sends a WhatsApp code.
function PrimaryAction({ label, once }: { label: string; once?: string }) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--separator)] bg-[var(--surface)] px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 min-[700px]:static min-[700px]:border-0 min-[700px]:bg-transparent min-[700px]:p-0">
      {once ? (
        <SubmitOnce label={label} busy={once} className={`${primary} aria-disabled:opacity-60`} />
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

  switch (p.step) {
    case 1:
      return (
        <form method="get" action={p.actions.step1} className={panel} aria-labelledby="h-layanan">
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
                  <input type="radio" name="layanan" value={x.slug} required className="size-5 shrink-0 accent-[var(--tint)]" />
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
          <form method="get" action={p.actions.step1} className={panel} aria-labelledby="h-filter-waktu">
            <h2 id="h-filter-waktu" className={heading}>
              Pilih cabang dan tanggal
            </h2>
            {chosenTreatment && (
              <p className="m-0 font-semibold [overflow-wrap:anywhere]" data-prefill="layanan">
                {chosenTreatment.name}
              </p>
            )}
            <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-[0.875rem]">
                Cabang
                <select
                  name="cabang"
                  defaultValue={p.prefill.branchSlug ?? branches[0]?.slug ?? ""}
                  required
                  className={field}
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
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-[0.875rem]">
                Tanggal
                <input
                  type="date"
                  name="tanggal"
                  defaultValue={p.chosenDate}
                  min={p.minDate}
                  required
                  className={field}
                />
              </label>
            </div>
            {p.prefill.treatmentSlug && <input type="hidden" name="layanan" value={p.prefill.treatmentSlug} />}
            {p.prefill.doctorSlug && <input type="hidden" name="dokter" value={p.prefill.doctorSlug} />}
            <input type="hidden" name="langkah" value="2" />
            <input type="hidden" name="sumber" value={p.prefill.source} />
            <div>
              <button type="submit" className={secondary}>
                Lihat Waktu Tersedia
              </button>
            </div>
          </form>

          <form method="get" action={p.actions.step2} className={panel} aria-labelledby="h-waktu">
            <h2 id="h-waktu" className={heading}>
              Pilih waktu kunjungan
            </h2>
            {p.slots.length === 0 ? (
              <p role="status" className={muted}>
                Belum ada waktu kosong pada tanggal ini. Pilih tanggal atau cabang lain.
              </p>
            ) : (
              <fieldset className="m-0 grid grid-cols-2 gap-2 border-0 p-0 min-[700px]:grid-cols-3">
                <legend className="mb-1 text-[0.875rem]">
                  Waktu tersedia{chosenBranch ? ` (${zoneLabel(chosenBranch.timezone)})` : ""}
                </legend>
                {p.slots.map((slot) => (
                  <label key={slot.value} className={`${choice} justify-center gap-2 px-2 text-center text-[0.875rem]`}>
                    <input
                      type="radio"
                      name="mulai"
                      value={slot.value}
                      defaultChecked={p.chosenSlot === slot.value}
                      required
                      className="size-4 shrink-0 accent-[var(--tint)]"
                    />
                    <span className="tabular-nums">{slot.label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {chosenTreatment?.dpRequired && dpNote(chosenTreatment.dpAmount, chosenBranch) && (
              <p className={muted} data-dp="">
                {dpNote(chosenTreatment.dpAmount, chosenBranch)}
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
        <form method="post" action={p.actions.step3} className={panel} aria-labelledby="h-data">
          <h2 id="h-data" className={heading}>
            Data diri
          </h2>
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            Nama lengkap
            <input name="nama" autoComplete="name" placeholder="Masukkan nama lengkap" required minLength={2} maxLength={120} className={field} />
          </label>
          <label className="grid min-w-0 gap-1 text-[0.875rem]">
            Nomor WhatsApp
            <input name="hp" type="tel" inputMode="tel" autoComplete="tel" placeholder="Contoh: 081234567890" required maxLength={20} className={field} />
          </label>
          <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
            <label className="grid min-w-0 gap-1 text-[0.875rem]">
              Tanggal lahir
              <input name="tanggal_lahir" type="date" autoComplete="bday" max={p.minDate} required className={field} />
            </label>
            <label className="grid min-w-0 gap-1 text-[0.875rem]">
              Jenis kelamin
              <select name="jenis_kelamin" required defaultValue="" className={field}>
                <option value="" disabled>
                  Pilih jenis kelamin
                </option>
                <option value="female">Perempuan</option>
                <option value="male">Laki-laki</option>
              </select>
            </label>
          </div>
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
      );

    case 4:
      return (
        <div className="grid min-w-0 gap-4">
          <form method="post" action={p.actions.step4} className={panel} aria-labelledby="h-otp">
            <h2 id="h-otp" className={heading}>
              Masukkan kode OTP
            </h2>
            <p className={muted}>
              {otpSender(p.brand, p.whatsapp)}
              {p.maskedPhone ? ` (${p.maskedPhone})` : ""}
            </p>
            <label className="grid min-w-0 gap-1 text-[0.875rem]">
              Kode 6 digit
              <input
                name="kode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="6 digit"
                required
                className={`${field} tabular-nums tracking-[0.25em]`}
              />
            </label>
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} intentId={p.intentId} />
            <PrimaryAction label="Konfirmasi Jadwal" />
          </form>

          <form method="post" action={p.actions.resend} className="flex justify-start">
            <input type="hidden" name="tanggal" value={p.chosenDate} />
            <HiddenContext prefill={p.prefill} />
            <SubmitOnce label="Kirim Ulang Kode" busy="Mengirim kode…" className={`${secondary} aria-disabled:opacity-60`} />
          </form>
        </div>
      );
  }
}

// The booking body. The page renders it inside PublicShell (clinic name, accent, policy links) with no sticky
// Buat Janji bar of its own, so the root is a plain block, not <main>.
export function BookingView(p: BookingViewProps) {
  return (
    <div className={column} data-booking="open" data-step={p.step}>
      <header className="grid min-w-0 gap-1">
        <p className={muted}>{p.brand}</p>
        <h1 className="m-0 text-[1.75rem] font-bold leading-tight [overflow-wrap:anywhere]">Buat Janji</h1>
      </header>

      <Steps step={p.step} />

      {p.state.kind === "loading" && (
        <p role="status" aria-busy="true" className={panel}>
          Memuat jadwal…
        </p>
      )}

      {p.state.kind === "blocked" && (
        <div role="status" className={panel}>
          <p className="m-0 font-semibold">{p.state.reason}</p>
          <p className={muted}>{p.state.unblock}</p>
        </div>
      )}

      {p.state.kind === "ready" && p.state.notice && (
        <p role="status" className={`${panelBase} m-0 border-[var(--success)] bg-[var(--success-soft)] font-semibold text-[var(--success)]`}>
          {p.state.notice}
        </p>
      )}

      {p.state.kind === "error" && (
        <div role="alert" className={`${panelBase} border-[var(--danger)] bg-[var(--danger-soft)]`}>
          <p className="m-0 font-semibold text-[var(--danger)]">{p.state.message}</p>
          <a href={p.state.retryHref} className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)] no-underline">
            Ulangi dari awal
          </a>
        </div>
      )}

      {p.state.kind === "confirmed" ? (
        <section role="status" className={panel} aria-labelledby="h-confirmed">
          <h2 id="h-confirmed" className="m-0 text-[1.25rem] font-semibold text-[var(--success)]">
            Jadwal Diterima
          </h2>
          <p className="m-0 text-[0.9375rem] [overflow-wrap:anywhere]">{p.state.summary}</p>
          <p className="m-0 font-mono text-[0.875rem] text-[var(--label-2)]">Referensi: {p.state.bookingCode}</p>
        </section>
      ) : (
        p.state.kind !== "blocked" && p.state.kind !== "loading" && <StepBody p={p} />
      )}

      {p.wa && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--separator)] pt-4 text-[0.875rem]">
          <span className="text-[var(--label-2)]">Butuh bantuan memilih jadwal?</span>
          <a
            href={p.wa.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center font-semibold text-[var(--tint)] no-underline"
          >
            {p.wa.label}
          </a>
        </footer>
      )}
    </div>
  );
}
