"use client";
import { useRef, useState } from "react";
import { FormInput } from "../../../components/ui/form-input";
import { callAuth, recoveryCode } from "../client";
import { EntryHead } from "../entry-frame";
import { useFormMood } from "../masuk/mood";
import { goOn, type NextStep } from "../masuk/way";
import s from "../auth.module.css";

// Codes after which this sign-in is over: only the password starts a new one.
const OVER = new Set(["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"]);

// `signIn`: the sign-in screen of this surface. A pending second factor has no session yet,
// so "Masuk dengan akun lain" is a plain link there (a new sign-in replaces the pending one).
// The header stands here because its lead follows the kind of code that is asked for. `renew`: where a person goes who had to use a
// recovery code, to install the new phone. `onDone`, `onOver` (the cover over an open page, which has a header of its own): the page stays.
// `again`: the console asks for a fresh authenticator code; a recovery code is none (server.ts), so the way to a new authenticator stands there instead.
export function VerifyForm({ base, home = "/", signIn = "/masuk", renew = "/masuk/autentikator-baru", next, onDone, onOver, again, headers, prefix = "" }: { base?: string; home?: string; signIn?: string; renew?: string; next?: NextStep; onDone?: () => void; onOver?: () => void; again?: boolean; headers?: Record<string, string>; prefix?: string }) {
  const [error, setError] = useState<{ text: string; over: boolean }>();
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const { tell, watch } = useFormMood(form);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const typed = String(new FormData(event.currentTarget).get("code") ?? "");
    setBusy(true);
    setError(undefined);
    tell({ phase: "sending" });
    const r = await callAuth(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp", { code: backup ? recoveryCode(typed) : typed.replace(/\s/g, "") }, base, headers);
    if (!r.ok) {
      setBusy(false);
      setError({ text: r.message, over: OVER.has(r.code ?? "") });
      tell({ phase: "refused" });
      form.current?.reset();
      form.current?.querySelector<HTMLInputElement>("[name=code]")?.focus();
      return;
    }
    tell({ phase: "accepted" });
    if (onDone) return onDone();
    // The session just changed: a full load, so no page cached by the client router under
    // the previous session (e.g. a redirect to enrolment) is reused.
    if (backup) return window.location.replace(renew);
    await goOn(next, home);
  }

  return (
    <>
      {!onDone && <EntryHead title="Verifikasi" lead={backup ? "Masukkan salah satu kode cadangan yang Anda simpan." : "Masukkan kode dari aplikasi autentikator untuk melanjutkan."} />}
      <form ref={form} method="post" className={s.group} onSubmit={onSubmit} onFocus={watch.onFocus} onBlur={watch.onBlur} onInput={watch.onInput}>
        {error && (
          <div className={s.error} role="alert">
            <p className={s.errorText}>{error.text}</p>
            {error.over &&
              (onOver ? (
                <button type="button" className={s.errorLink} onClick={onOver}>
                  Masuk lagi
                </button>
              ) : (
                <a className={s.errorLink} href={signIn}>
                  Masuk lagi
                </a>
              ))}
          </div>
        )}
        <div className={s.field}>
          <label className={s.label} htmlFor={`${prefix}code`}>
            {backup ? "Kode cadangan" : "Kode 6 digit"}
          </label>
          {backup ? (
            <input
              key="backup"
              className={s.input}
              id={`${prefix}code`}
              name="code"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="Contoh: aB3dE-7fGh2"
              required
              autoFocus
            />
          ) : (
            <FormInput
              key="totp"
              unstyled
              lock="digitCode"
              maxLength={6}
              className={`${s.input} ${s.code}`}
              id={`${prefix}code`}
              name="code"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              placeholder="6 digit"
              required
              autoFocus
            />
          )}
          <p className={s.help}>
            {backup ? "Setiap kode cadangan hanya bisa dipakai sekali." : "Buka aplikasi autentikator di ponsel Anda."}
          </p>
        </div>
        <button className={s.primary} type="submit" aria-disabled={busy}>
          {busy ? "Memeriksa…" : "Verifikasi"}
        </button>
        {again ? (
          <a className={s.secondary} href={renew} target="_blank" rel="noopener">
            Ponsel tidak ada? Pasang autentikator baru
          </a>
        ) : (
          <button
            className={s.secondary}
            type="button"
            onClick={() => {
              setBackup(!backup);
              setError(undefined);
              if (!busy) tell({ phase: "ready" });
            }}
          >
            {backup ? "Pakai kode autentikator" : "Ponsel tidak ada? Pakai kode cadangan"}
          </button>
        )}
      </form>
    </>
  );
}
