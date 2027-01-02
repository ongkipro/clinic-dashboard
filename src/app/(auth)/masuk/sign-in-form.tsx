"use client";
import { LogIn } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { callAuth } from "../client";
import { PasswordInput } from "../password-input";
import { useFormMood } from "./mood";
import { goOn, type NextStep, readWanted } from "./way";
import s from "../auth.module.css";

// Destinations and API base are props so the vendor console (SEC-21) reuses the form. `next` (clinic app only: the vendor host takes no Server
// Action) names the page after the sign-in; `home` is the way without an answer. `onDone` (the cover over an open page): the page stays, and
// the caller goes on; `prefix` keeps its field names apart from the page under it. `help`: where a person reads how to get in again (from the cover in a new tab, so that what was typed stays).
export function SignInForm({ base, home = "/", verify = "/verifikasi", help = "/masuk/bantuan", next, onDone, prefix = "" }: { base?: string; home?: string; verify?: string; help?: string; next?: NextStep; onDone?: (owesCode: boolean) => void; prefix?: string }) {
  const [error, setError] = useState<string>();
  const [wrong, setWrong] = useState(0); // refused in a row: from the third time the way to help is said
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const { tell, watch } = useFormMood(formRef);
  useEffect(() => {
    if (next) readWanted();
  }, [next]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    tell({ phase: "sending" });
    const r = await callAuth(
      "/sign-in/email",
      {
        email: String(form.get("email") ?? ""),
        password: String(form.get("password") ?? ""),
      },
      base,
    );
    if (!r.ok) {
      setBusy(false);
      setError(r.message);
      tell({ phase: "refused" });
      if (r.code === "INVALID_EMAIL_OR_PASSWORD" || r.code === "LOGIN_TEMPORARILY_LOCKED") setWrong((n) => n + 1);
      if (r.code === "INVALID_EMAIL_OR_PASSWORD" && password.current) {
        password.current.value = "";
        password.current.focus();
      }
      return;
    }
    const owesCode = Boolean(r.data.twoFactorRedirect);
    if (!owesCode) tell({ phase: "accepted" }); // with a code still owed nobody is in yet: the doors stay closed
    if (onDone) return onDone(owesCode);
    if (owesCode) return window.location.replace(verify);
    await goOn(next, home);
  }

  return (
    <form ref={formRef} method="post" className={s.group} onSubmit={onSubmit} onFocus={watch.onFocus} onBlur={watch.onBlur} onInput={watch.onInput} noValidate={false}>
      {error && (
        <div className={s.error} role="alert">
          <p className={s.errorText}>{error}</p>
          {wrong >= 3 && (
            <a className={s.errorLink} href={help} target={onDone && "_blank"} rel="noopener">
              Masih belum bisa? Lihat cara memulihkan akses.
            </a>
          )}
        </div>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor={`${prefix}email`}>
          Email
        </label>
        <input
          className={s.input}
          id={`${prefix}email`}
          name="email"
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Masukkan email"
          required
          autoFocus
        />
      </div>
      <div className={onDone ? s.field : `${s.field} ${s.fieldLinked}`}>
        <label className={s.label} htmlFor={`${prefix}password`}>
          Kata sandi
        </label>
        {/* No minLength here: a short password must reach the one uniform server answer
            ("Email atau kata sandi salah."), not the browser's own untranslated bubble.
            The length rule stays on the create-password forms. */}
        <PasswordInput ref={password} id={`${prefix}password`} name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required onShow={onDone ? undefined : (shown) => tell({ shown })} />
        {/* IAM-15: no self-service recovery; the help page names who gives access back. */}
        {!onDone && (
          <a className={s.labelLink} href={help}>
            Tidak bisa masuk?
          </a>
        )}
      </div>
      <button className={s.primary} type="submit" aria-disabled={busy}>
        <LogIn aria-hidden="true" />
        {busy ? "Memeriksa…" : "Masuk"}
      </button>
    </form>
  );
}
