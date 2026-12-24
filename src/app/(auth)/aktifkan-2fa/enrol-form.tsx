"use client";
import { useState } from "react";
import { AuthHeader } from "../auth-header";
import { callAuth } from "../client";
import { CopyButton } from "../copy-button";
import { qrToSvgPath, type QrSvg } from "./qr";
import { FormInput } from "../../../components/ui/form-input";
import { PasswordInput } from "../password-input";
import s from "../auth.module.css";

type Setup = { uri: string; secret: string; backupCodes: string[]; qr?: QrSvg };

// IAM-1 / PR-3: enrol an authenticator app. Step 1 re-checks the password and returns
// the otpauth URI and backup codes; step 2 shows a scannable inline SVG QR code plus
// the copyable manual secret, then confirms one code to mark the factor verified.
// `lead` (the enrolment screen, not the security panel) puts the header above the form, because its line follows the step;
// `account` stands between the two.
export function EnrolForm({ surface, lead, account, base, home = "/" }: { surface?: "app" | "vendor"; lead?: string; account?: React.ReactNode; base?: string; home?: string }) {
  const [setup, setSetup] = useState<Setup>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await callAuth("/two-factor/enable", {
      password: String(new FormData(event.currentTarget).get("password") ?? ""),
    }, base);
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
    });
  }

  async function confirm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const code = String(new FormData(event.currentTarget).get("code") ?? "").replace(/\s/g, "");
    const r = await callAuth("/two-factor/verify-totp", { code }, base);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    // The session just changed: a full load, so no page cached by the client router under
    // the previous session (e.g. a redirect to enrolment) is reused.
    window.location.replace(home);
  }

  const alert = error && (
    <p className={s.error} role="alert">
      {error}
    </p>
  );

  const head = lead && (
    <>
      <AuthHeader surface={surface} title="Aktifkan verifikasi dua langkah" lead={setup ? "Pindai kode QR, simpan kode cadangan, lalu masukkan kode 6 digit." : lead} />
      {account}
    </>
  );

  if (!setup) {
    return (
      <>
        {head}
        <form method="post" className={s.group} onSubmit={start}>
          <p className={s.step}>Langkah 1 dari 2 · Konfirmasi kata sandi</p>
          {alert}
          <div className={s.field}>
            <label className={s.label} htmlFor="password">
              Kata sandi
            </label>
            <PasswordInput id="password" name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required />
          </div>
          <button className={s.primary} type="submit" aria-disabled={busy}>
            {busy ? "Memeriksa…" : "Lanjut"}
          </button>
        </form>
      </>
    );
  }

  return (
    <>
      {head}
      <form method="post" className={s.group} onSubmit={confirm}>
        <p className={s.step}>Langkah 2 dari 2 · Pasang autentikator</p>
        {alert}
        <div className={s.field}>
          <span className={s.label}>1. Pindai kode QR atau masukkan kunci manual</span>
          <p className={s.help}>Pindai dengan Google Authenticator, Apple Passwords, atau aplikasi autentikator lain.</p>
          {/* Touch devices only (CSS): on a computer there is no authenticator app to open. */}
          <a className={`${s.secondaryButton} ${s.appLink}`} href={setup.uri}>
            Buka aplikasi autentikator
          </a>
          {setup.qr && (
            <div className={s.qrFrame}>
              <svg
                className={s.qr}
                viewBox={`0 0 ${setup.qr.size} ${setup.qr.size}`}
                role="img"
                aria-label="Kode QR autentikator"
                shapeRendering="crispEdges"
              >
                <rect width={setup.qr.size} height={setup.qr.size} fill="#fff" />
                <path d={setup.qr.path} fill="#000" />
              </svg>
            </div>
          )}
          <p className={s.help}>Atau salin dan ketik kunci ini secara manual:</p>
          <div className={s.secretRow}>
            <p className={s.secret} aria-label="Kunci autentikator">
              {setup.secret}
            </p>
            <CopyButton text={setup.secret} label="Salin" name="Salin kunci manual" done="Tersalin" said="Kunci autentikator disalin." />
          </div>
        </div>
        <div className={s.field}>
          <span className={s.label}>2. Simpan kode cadangan</span>
          <ul className={s.codes} aria-label="Kode cadangan">
            {setup.backupCodes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {setup.backupCodes.length > 0 && (
            <CopyButton text={setup.backupCodes.join("\n")} label="Salin semua kode" done="Kode tersalin" said="Semua kode cadangan disalin." />
          )}
          <p className={s.help}>Simpan di tempat aman. Setiap kode hanya bisa dipakai sekali.</p>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="code">
            3. Masukkan kode 6 digit
          </label>
          <FormInput unstyled lock="digits" maxLength={6} className={`${s.input} ${s.code}`} id="code" name="code" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" placeholder="6 digit" required />
        </div>
        <button className={s.primary} type="submit" aria-disabled={busy}>
          {busy ? "Memeriksa…" : "Aktifkan"}
        </button>
      </form>
    </>
  );
}
