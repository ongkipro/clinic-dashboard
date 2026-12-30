"use client";
// The Ajukan Demo form (HYG-AUDIT-94, RES2 §3.3.4). A plain POST form to /api/v1/site/ajukan-demo, so it works without JavaScript
// (the endpoint answers with a 303 back to the page). After hydration it sends the same urlencoded body with fetch and asks for
// JSON, so a refused field keeps everything typed: the message stands at the field, which gets focus. Each answer re-renders the
// Turnstile widget, because the server spends a token when it checks it. Success keeps the submitted WhatsApp number in page memory
// only (never in the URL, cookies or storage), updates the address bar to ?terkirim=1 via replaceState so a reload lands on the
// server thank-you state, and shows SentCard while keeping the form mounted. "Perbaiki Nomor" reopens the form with a fresh Turnstile
// widget and a hidden nomor_lama field so a correction submits a new application whose notes carry the last four digits of the
// previous number (read as "Catatan pemohon" in Konsol Vendor, and removed when cleared).
import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { NativeSelect } from "../../../components/ui/native-select";
import { SITE_API } from "../../../lib/hosts";
import { formatPhone } from "../../../lib/phone";
import { BRANCH_BANDS, BRANCH_LABEL, DEMO_ROLES, ROLE_LABEL, waNumber } from "../../../modules/vendor/demo/labels";
import { TurnstileWidget } from "../../(public)/[slug]/booking/turnstile";
import { CARD, LINKS, PRIMARY, SECONDARY, SITE_PRIVACY_VERSION } from "../_site";

export type Galat = "verifikasi" | "versi" | "data" | "batas" | "gagal";
export type FormError = { galat: Galat | "putus"; kolom: string | null } | null; // "putus": no answer came, only ever set in the browser

const FIELD_MESSAGE: Record<string, string> = {
  nama: "Isi nama Anda, 2 sampai 120 huruf.",
  peran: "Pilih peran Anda di klinik.",
  klinik: "Isi nama klinik, 2 sampai 120 huruf.",
  kota: "Isi kota klinik, 2 sampai 80 huruf.",
  cabang: "Pilih jumlah cabang.",
  whatsapp: "Nomor WhatsApp belum benar. Pakai nomor seluler Indonesia, misalnya 0812 3456 7890.",
  email: "Email belum benar. Periksa lagi, atau kosongkan kolom ini.",
  sistem: "Sistem yang dipakai sekarang paling banyak 120 huruf.",
  catatan: "Catatan paling banyak 1.000 huruf.",
  setuju: "Centang persetujuan untuk dihubungi tim KlinikMu.",
};

function errorMessage(e: NonNullable<FormError>): string {
  if (e.galat === "data") return (e.kolom && FIELD_MESSAGE[e.kolom]) || "Periksa lagi isian formulir.";
  if (e.galat === "verifikasi") return "Verifikasi keamanan belum berhasil. Selesaikan verifikasi di atas tombol Kirim Pengajuan, lalu kirim lagi.";
  if (e.galat === "versi") return "Kebijakan privasi baru saja diperbarui. Muat ulang halaman ini, baca versi terbarunya, lalu kirim lagi.";
  if (e.galat === "batas") return "Batas pengajuan untuk saat ini sudah tercapai. Coba lagi nanti.";
  if (e.galat === "putus") return "Koneksi terputus, jadi belum pasti pengajuan Anda sampai. Kirim lagi: pengajuan yang sama hanya tercatat sekali.";
  return "Ada gangguan di sistem kami, jadi belum pasti pengajuan Anda sampai. Kirim lagi: pengajuan yang sama hanya tercatat sekali.";
}

// scroll-mt: a refused field that takes focus never stops under the header, which stays in view.
const INPUT =
  "scroll-mt-28 min-h-11 w-full min-w-0 rounded-[var(--radius-field)] border border-[var(--control-border)] bg-[var(--surface)] px-3 text-[1rem] text-[var(--label)] aria-[invalid=true]:border-[var(--danger)]";
const SELECT = "scroll-mt-28 min-h-11 rounded-[var(--radius-field)] text-[length:1rem] shadow-none";
const HELP = "m-0 text-[0.9375rem] leading-snug text-[var(--label-2)]";
// The database's plain-address rule (drizzle/0185 site_demo_applications_email_check), in either case: the browser stops the same
// addresses the endpoint would refuse. Written for the `v` flag the browser compiles `pattern` with (`-` escaped in a class).
const EMAIL_PATTERN = "[A-Za-z0-9._+\\-]+@([A-Za-z0-9\\-]+\\.)+[A-Za-z]{2,}";
const ALERT_ID = "pengajuan-galat";

function Field({ id, label, optional, help, alert, children }: { id: string; label: string; optional?: boolean; help?: string; alert?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-[1rem] font-medium text-[var(--label)]">
        {label}
        {optional && <span className="font-normal text-[var(--label-2)]"> (opsional)</span>}
      </label>
      {children}
      {alert}
      {help && (
        <p id={`${id}-bantuan`} className={HELP}>
          {help}
        </p>
      )}
    </div>
  );
}

export function SentCard({ number, scene, onFix, headingRef }: { number: string; scene: ReactNode; onFix?: () => void; headingRef?: RefObject<HTMLHeadingElement | null> }) {
  return (
    <div className={`${CARD} grid min-w-0 gap-5`}>
      {scene}
      <h2 ref={headingRef} tabIndex={-1} className="m-0 scroll-mt-28 text-[clamp(1.375rem,7vw,1.75rem)] font-bold leading-tight tracking-tight">
        Terima kasih, pengajuan Anda sudah kami terima
      </h2>
      <p className="m-0 leading-relaxed text-[var(--label-2)]">
        Kami akan menghubungi {formatPhone(number)} lewat WhatsApp. Bila nomornya salah, perbaiki sekarang.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onFix} className={`${SECONDARY} cursor-pointer`}>
          Perbaiki Nomor
        </button>
        <a href={LINKS.home} className={SECONDARY}>
          Kembali ke Beranda
        </a>
      </div>
    </div>
  );
}

export function DemoForm({ siteKey, initial, scene }: { siteKey: string | null; initial: FormError; scene: ReactNode }) {
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<FormError>(initial);
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);
  const [sent, setSent] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);

  const showingCard = sent !== null && !fixing;

  // After a refused send, the refused field takes focus; any other refusal moves focus to the message.
  useEffect(() => {
    if (!error || round === 0) return;
    const el = error.kolom ? formRef.current?.elements.namedItem(error.kolom) : null;
    if (el instanceof HTMLElement) el.focus();
    else alertRef.current?.focus();
  }, [error, round]);

  // Focus the thank-you heading each time the card appears; never on first load.
  useEffect(() => {
    if (showingCard) headingRef.current?.focus();
  }, [showingCard]);

  // Move focus to the WhatsApp field after React un-hides the form.
  useEffect(() => {
    if (!fixing) return;
    const el = formRef.current?.elements.namedItem("whatsapp");
    if (el instanceof HTMLElement) el.focus();
  }, [fixing]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const form = e.currentTarget;
    const body = new URLSearchParams([...new FormData(form)].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    let next: FormError = { galat: "gagal", kolom: null };
    try {
      const res = await fetch(form.action, { method: "POST", headers: { accept: "application/json" }, body });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; galat?: Galat; kolom?: string } | null;
      if (json?.ok) {
        setError(null);
        setSent(waNumber(body.get("whatsapp") ?? ""));
        setFixing(false);
        setBusy(false);
        window.history.replaceState(window.history.state, "", `${LINKS.demo}?terkirim=1`);
        return;
      }
      if (json?.galat) next = { galat: json.galat, kolom: json.kolom ?? null };
    } catch {
      next = { galat: "putus", kolom: null }; // sent, no answer: the database keeps the same application once (0438)
    }
    setError(next);
    setRound((r) => r + 1);
    setBusy(false);
  }

  function startFixing() {
    setFixing(true);
    setRound((r) => r + 1);
  }

  // The refused field is marked and points at the message; help text stays its description.
  const control = (name: string, help?: boolean) => {
    const refused = error?.galat === "data" && error.kolom === name;
    const by = [help ? `pengajuan-${name}-bantuan` : "", refused ? ALERT_ID : ""].filter(Boolean).join(" ");
    return { id: `pengajuan-${name}`, name, "aria-invalid": refused || undefined, "aria-describedby": by || undefined };
  };

  // After a send in place the message stands at the refused field, which has focus: above the form it would be out of view. On a page
  // that loads with a refusal (the plain post) it stands above the form, where the page opens.
  const at = round > 0 && error?.galat === "data" && error.kolom && error.kolom in FIELD_MESSAGE ? error.kolom : null;
  const alert = error && (
    <p
      id={ALERT_ID}
      ref={alertRef}
      role="alert"
      tabIndex={-1}
      className="m-0 scroll-mt-28 rounded-[var(--radius-field)] bg-[var(--danger-soft)] px-4 py-3 text-[1rem] leading-relaxed text-[var(--danger)]"
    >
      {errorMessage(error)}
    </p>
  );

  return (
    <div className="min-w-0">
      {showingCard && <SentCard number={sent} scene={scene} onFix={startFixing} headingRef={headingRef} />}
      <div hidden={showingCard} className="grid min-w-0 gap-4">
        {fixing && sent && (
          <div className={`${CARD} grid min-w-0 gap-3`}>
            <p className="m-0 leading-relaxed text-[var(--label)]">
              Pengajuan Anda sudah kami terima dengan nomor {formatPhone(sent)}. Perbaiki nomor WhatsApp di formulir ini, lalu kirim lagi.
            </p>
            <div>
              <button type="button" aria-disabled={busy || undefined} onClick={() => { if (busy) return; setError(null); setFixing(false); }} className={`${SECONDARY} cursor-pointer`}>
                Nomornya Sudah Benar
              </button>
            </div>
          </div>
        )}
        <form ref={formRef} method="post" action={SITE_API} onSubmit={submit} className={`${CARD} grid min-w-0 gap-5`}>
          {/* The privacy policy version this page shows: the endpoint refuses another one, so the consent is stored with the version read. */}
          <input type="hidden" name="versi" value={SITE_PRIVACY_VERSION} />
          {fixing && sent && <input type="hidden" name="nomor_lama" value={sent} />}
      <div className="rounded-[var(--radius-field)] bg-[var(--warning-soft)] px-4 py-3 text-[1rem] leading-relaxed">
        <p className="m-0 flex items-start gap-2 font-semibold text-[var(--label)]">
          <TriangleAlert aria-hidden="true" className="mt-[0.28em] size-4 shrink-0 text-[var(--warning)]" />
          Jangan kirim data pasien
        </p>
        <p className="m-0 mt-1 text-[var(--label-2)]">
          Formulir ini hanya untuk data Anda dan klinik Anda. Nama, nomor telepon, atau kondisi pasien jangan ditulis di sini, termasuk di kolom Catatan.
        </p>
      </div>

      {!at && alert}

      <Field id="pengajuan-nama" alert={at === "nama" && alert} label="Nama Anda">
        <input {...control("nama")} required minLength={2} maxLength={120} autoComplete="name" placeholder="Nama lengkap" className={INPUT} />
      </Field>
      <Field id="pengajuan-peran" alert={at === "peran" && alert} label="Peran Anda di klinik">
        <NativeSelect {...control("peran")} required defaultValue="" className={SELECT}>
          <option value="" disabled>
            Pilih peran
          </option>
          {DEMO_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field id="pengajuan-klinik" alert={at === "klinik" && alert} label="Nama klinik">
        <input {...control("klinik")} required minLength={2} maxLength={120} autoComplete="organization" placeholder="Nama klinik" className={INPUT} />
      </Field>
      <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-5">
        <Field id="pengajuan-kota" alert={at === "kota" && alert} label="Kota">
          <input {...control("kota")} required minLength={2} maxLength={80} autoComplete="address-level2" placeholder="Nama kota" className={INPUT} />
        </Field>
        <Field id="pengajuan-cabang" alert={at === "cabang" && alert} label="Jumlah cabang">
          <NativeSelect {...control("cabang")} required defaultValue="" className={SELECT}>
            <option value="" disabled>
              Pilih jumlah
            </option>
            {BRANCH_BANDS.map((b) => (
              <option key={b} value={b}>
                {BRANCH_LABEL[b]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field id="pengajuan-whatsapp" alert={at === "whatsapp" && alert} label="Nomor WhatsApp" help="Nomor seluler Indonesia yang aktif di WhatsApp, misalnya 0812 3456 7890.">
        <input {...control("whatsapp", true)} type="tel" inputMode="tel" required maxLength={24} autoComplete="tel" placeholder="08…" className={INPUT} />
      </Field>
      <Field id="pengajuan-email" alert={at === "email" && alert} label="Email" optional help="Misalnya nama@klinik.id.">
        <input
          {...control("email", true)}
          type="email"
          maxLength={254}
          pattern={EMAIL_PATTERN}
          autoComplete="email"
          placeholder="Alamat email"
          className={INPUT}
        />
      </Field>
      <Field id="pengajuan-sistem" alert={at === "sistem" && alert} label="Sistem yang dipakai sekarang" optional help="Misalnya aplikasi lain, spreadsheet atau catatan manual.">
        <input {...control("sistem", true)} maxLength={120} placeholder="Nama sistem" className={INPUT} />
      </Field>
      <Field id="pengajuan-catatan" alert={at === "catatan" && alert} label="Catatan" optional help="Hal yang ingin Anda lihat saat demo, paling banyak 1.000 huruf.">
        <textarea {...control("catatan", true)} maxLength={1000} rows={4} placeholder="Contoh: jadwal dan kasir untuk dua cabang" className={`${INPUT} py-2 leading-relaxed`} />
      </Field>

      {/* The box and the texts share one grid, so the privacy line stands under the consent at every size of the box. */}
      <div className="grid min-w-0 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1">
        <label className="col-span-2 grid min-h-11 min-w-0 grid-cols-subgrid items-start py-2.5 text-[1rem] leading-snug text-[var(--label)]">
          <input {...control("setuju")} type="checkbox" value="ya" required className="size-5! accent-[var(--tint)]" />
          <span>Saya setuju dihubungi tim KlinikMu tentang demo ini</span>
        </label>
        {at === "setuju" && <div className="col-span-2">{alert}</div>}
        <p className={`${HELP} col-start-2`}>
          Cara kami memakai data pengajuan ada di{" "}
          <a href={LINKS.privasi} className="text-[var(--tint)] underline underline-offset-4">
            Kebijakan Privasi
          </a>
          .
        </p>
      </div>

      {siteKey && (
        <div className="grid min-w-0 gap-2">
          <TurnstileWidget key={round} siteKey={siteKey} />
          <noscript>
            <p className={HELP}>Aktifkan JavaScript untuk verifikasi keamanan.</p>
          </noscript>
        </div>
      )}

      <div>
        <button type="submit" aria-disabled={busy || undefined} aria-busy={busy || undefined} className={`${PRIMARY} w-full cursor-pointer min-[700px]:w-auto`}>
          {busy ? "Mengirim…" : "Kirim Pengajuan"}
        </button>
      </div>
        </form>
      </div>
    </div>
  );
}
