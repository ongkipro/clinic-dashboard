"use client";
import { useEffect, useRef, useState } from "react";
import { callAuth, OFF_ALREADY, recoveryCode } from "../client";
import { RecoveryCodes } from "../codes";
import { CopyButton } from "../copy-button";
import { EntryHead, EntrySteps } from "../entry-frame";
import { goOn, type NextStep } from "../masuk/way";
import { qrToSvgPath, type QrSvg } from "./qr";
import { Disclosure } from "../../../components/ui/disclosure";
import { FormInput } from "../../../components/ui/form-input";
import { PasswordInput } from "../password-input";
import s from "../auth.module.css";

type Setup = { uri: string; secret: string; backupCodes: string[]; qr?: QrSvg; touch: boolean };

const STEPS = ["Kata sandi", "Autentikator", "Kode cadangan"] as const;
const TITLES = ["", "Pasang autentikator", "Simpan kode cadangan"] as const;
const LEADS = ["", "Aplikasi ini memberi kode 6 digit setiap kali Anda masuk.", "Dipakai untuk masuk saat ponsel Anda hilang atau rusak. Setiap kode hanya bisa dipakai sekali."] as const;

// IAM-1 / PR-3: enrol an authenticator app, in three small steps. 1 re-checks the password and returns the otpauth URI and the recovery codes;
// 2 shows the key (a scannable inline SVG QR code with a mouse, the app link and the key to copy on the phone itself) and confirms one code,
// which marks the factor verified; 3 shows the recovery codes and asks whether they were kept. They stay in this page's memory until then.
// `title` and `lead` (the enrolment screens, not the security panel) put the header above the form, because it follows the step; `account`
// stands between the two. `lost`: the old phone is gone, so step 1 also takes one unused recovery code and turns the old authenticator off.
export function EnrolForm({ title, lead, account, base, home = "/", next, lost }: { title?: string; lead?: React.ReactNode; account?: React.ReactNode; base?: string; home?: string; next?: NextStep; lost?: boolean }) {
  const [setup, setSetup] = useState<Setup>();
  const [active, setActive] = useState(false); // the code was right: only the recovery codes are left
  const [error, setError] = useState<string>();
  const [wrong, setWrong] = useState(0);
  const [busy, setBusy] = useState(false);
  const cut = useRef(false); // the old authenticator is off already; a second try only makes the new key
  const body = useRef<HTMLDivElement>(null);
  const kept = useRef(false); // the recovery codes were ticked as saved
  const at = active ? 2 : setup ? 1 : 0;
  // A new step: the focus goes to its start, so a screen reader and the keyboard do not stay on a button that is gone.
  useEffect(() => {
    if (at > 0) body.current?.focus();
  }, [at]);

  // The codes are shown here only: a reload or a closed tab asks first.
  useEffect(() => {
    if (!active) return;
    const ask = (e: BeforeUnloadEvent) => {
      if (!kept.current) e.preventDefault();
    };
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [active]);

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    setBusy(true);
    setError(undefined);
    if (lost && !cut.current) {
      const off = await callAuth("/two-factor/disable", { password, code: recoveryCode(String(form.get("kode") ?? "")) }, base);
      if (!off.ok && !(off.code && OFF_ALREADY.includes(off.code))) {
        setBusy(false);
        // A code of the wrong length never reaches the plugin; its answer speaks of the six digits.
        return setError(off.code === "INVALID_CODE" ? "Kode cadangan tidak cocok atau sudah pernah dipakai. Coba kode lain." : off.message);
      }
      cut.current = off.ok || off.code !== "SESSION_LOCKED"; // locked says nothing about the authenticator: asked again
    }
    const r = await callAuth("/two-factor/enable", { password }, base);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    const rawUri = String(r.data.totpURI ?? "");
    let uri = "";
    let secret = "";
    try {
      const parsed = new URL(rawUri);
      if (parsed.protocol === "otpauth:") {
        uri = rawUri;
        secret = parsed.searchParams.get("secret") ?? "";
      }
    } catch {
      // Malformed URI from auth server: fail safely instead of crashing the client.
    }
    if (!uri || !secret) {
      return setError("Gagal membuat kunci autentikator. Coba lagi.");
    }
    setSetup({
      uri,
      secret,
      backupCodes: (r.data.backupCodes as string[]) ?? [],
      qr: qrToSvgPath(uri),
      touch: window.matchMedia("(pointer: coarse)").matches,
    });
  }

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").replace(/\s/g, "");
    setBusy(true);
    setError(undefined);
    const r = await callAuth("/two-factor/verify-totp", { code }, base);
    setBusy(false);
    if (r.ok) return setActive(true);
    setError(r.message);
    if (r.code !== "INVALID_CODE") return;
    setWrong((n) => n + 1);
    form.reset();
    form.querySelector<HTMLInputElement>("[name=code]")?.focus();
  }

  async function finish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!new FormData(event.currentTarget).has("disimpan")) {
      setError("Centang dulu bahwa kode sudah Anda simpan.");
      event.currentTarget.querySelector<HTMLInputElement>("[name=disimpan]")?.focus();
      return;
    }
    setBusy(true);
    kept.current = true;
    // The session just changed: a full load, so no page cached by the client router under
    // the previous session (e.g. a redirect to enrolment) is reused.
    await goOn(next, home);
  }

  const alert = error && (
    <p className={s.error} role="alert">
      {error}
      {at === 1 && wrong >= 2 && " Pernah memuat ulang halaman ini? Hapus KlinikMu yang lama di aplikasi autentikator, lalu pindai kode yang tampil sekarang."}
    </p>
  );
  const head = (
    <>
      {title && <EntryHead title={TITLES[at] || title} lead={LEADS[at] || lead} />}
      {!title && at > 0 && <p className={s.lead}>{LEADS[at]}</p>}
      <EntrySteps steps={STEPS} at={at} />
      {at === 0 && account}
    </>
  );

  if (!setup) {
    return (
      <>
        {head}
        <form method="post" className={s.group} onSubmit={start}>
          {alert}
          <div className={s.field}>
            <label className={s.label} htmlFor="password">
              Kata sandi
            </label>
            <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required autoFocus={Boolean(title)} />
          </div>
          {lost && (
            <div className={s.field}>
              <label className={s.label} htmlFor="kode">
                Kode cadangan yang belum dipakai
              </label>
              <input className={s.input} id="kode" name="kode" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Contoh: aB3dE-7fGh2" required aria-describedby="kode-ket" />
              <p id="kode-ket" className={s.help}>Kode ini terpakai. Autentikator lama langsung tidak berlaku.</p>
            </div>
          )}
          <button className={s.primary} type="submit" aria-disabled={busy}>
            {busy ? "Memeriksa…" : "Lanjut"}
          </button>
        </form>
      </>
    );
  }

  if (active) {
    return (
      <div ref={body} tabIndex={-1} className={s.step}>
        {head}
        <form method="post" className={s.group} onSubmit={finish}>
          {alert}
          <RecoveryCodes codes={setup.backupCodes} />
          <label className={s.check}>
            <input type="checkbox" name="disimpan" onChange={() => setError(undefined)} />
            <span>Kode sudah saya simpan di tempat lain, bukan hanya di ponsel ini</span>
          </label>
          <button className={s.primary} type="submit" aria-disabled={busy}>
            {busy ? "Membuka…" : "Selesai"}
          </button>
        </form>
      </div>
    );
  }

  const qr = setup.qr && (
    <div className={s.qrFrame}>
      <svg className={s.qr} viewBox={`0 0 ${setup.qr.size} ${setup.qr.size}`} role="img" aria-label="Kode QR autentikator" shapeRendering="crispEdges">
        <rect width={setup.qr.size} height={setup.qr.size} fill="#fff" />
        <path d={setup.qr.path} fill="#000" />
      </svg>
    </div>
  );
  return (
    <div ref={body} tabIndex={-1} className={s.step}>
      {head}
      <form method="post" className={s.group} onSubmit={confirm}>
        <div className={s.field}>
          {setup.touch ? (
            <>
              <a className={s.secondaryButton} href={setup.uri}>
                Buka Aplikasi Autentikator
              </a>
              <p className={s.help}>Tidak terbuka? Salin kunci, tempel di aplikasi, lalu pilih berbasis waktu.</p>
            </>
          ) : (
            <>
              <p className={s.lead}>Buka aplikasi di ponsel, pilih tambah akun, lalu pindai kode ini.</p>
              {qr}
              <p className={s.help}>Tidak bisa memindai? Ketik kunci ini di aplikasi, pilih berbasis waktu.</p>
            </>
          )}
          <div className={s.secretRow}>
            <p className={s.secret} aria-label="Kunci autentikator">
              {setup.secret}
            </p>
            <CopyButton text={setup.secret} label="Salin Kunci" done="Tersalin" said="Kunci autentikator disalin." />
          </div>
          {setup.touch && qr && <Disclosure summary="Pakai perangkat lain untuk memindai">{qr}</Disclosure>}
          <p className={s.help}>Belum punya? Pasang Google Authenticator atau Microsoft Authenticator dari toko aplikasi ponsel Anda.</p>
        </div>
        {alert}
        <div className={s.field}>
          <label className={s.label} htmlFor="code">
            Masukkan kode 6 digit
          </label>
          <FormInput unstyled lock="digitCode" maxLength={6} className={`${s.input} ${s.code}`} id="code" name="code" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="6 digit" required />
        </div>
        <button className={s.primary} type="submit" aria-disabled={busy}>
          {busy ? "Memeriksa…" : "Aktifkan"}
        </button>
      </form>
    </div>
  );
}
