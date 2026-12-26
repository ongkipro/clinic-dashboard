"use client";
// The lock over an open page (IAM-7, SET-35): the password opens the same page again, with what was typed. The page under it is hidden and
// inert (activity.tsx). Looks like /terkunci, which stays for a page that is opened while the session is locked. When the session has ended (12
// hours, five wrong passwords, ended elsewhere) the cover asks for the whole sign-in instead, through the ordinary sign-in API, and opens only
// if the server says that the same member of staff is in (ACCOUNT-FLOWS 5); somebody else goes to their own start, as after every sign-in.
import { CircleUser } from "lucide-react";
import { useActionState, useEffect, useId, useState } from "react";
import s from "../../app/(auth)/auth.module.css";
import { afterSignIn } from "../../app/(auth)/masuk/after";
import { SignInForm } from "../../app/(auth)/masuk/sign-in-form";
import { goOn } from "../../app/(auth)/masuk/way";
import { PasswordInput } from "../../app/(auth)/password-input";
import { SignOutLink } from "../../app/(auth)/sign-out-link";
import { type CoverState, liftCoverAction } from "../../app/(auth)/terkunci/actions";
import { VerifyForm } from "../../app/(auth)/verifikasi/verify-form";
import { OFFLINE, online } from "../../lib/online";

const LATE_MS = 15_000; // an answer after this may find nobody at the desk

type Props = { staffId: string; name: string; clinic: string; minutes: number; /** something typed on the page would be lost */ unsaved: boolean; /** the lock is on its way: it must not arrive after the password */ ready: (on: boolean) => Promise<unknown>; onOpen: () => void };

export function LockCover({ staffId, name, clinic, minutes, unsaved, ready, onOpen }: Props) {
  const [step, setStep] = useState<"lock" | "sign-in" | "code">("lock");
  const [offline, setOffline] = useState(false);
  const [state, action, pending] = useActionState<CoverState, FormData>(async (prev, form) => {
    let answer: CoverState;
    try {
      await ready(true);
      if (!(await online())) throw new Error("offline");
      const pressed = Date.now();
      answer = await liftCoverAction(prev, form);
      if (answer.open && Math.abs(Date.now() - pressed) > LATE_MS) {
        // Next sent it again when the network came back (lib/online.ts): locked again, the password is asked of who is here now.
        await fetch(`/api/v1/activity?staf=${staffId}`, { method: "DELETE", cache: "no-store" });
        answer = { error: "Koneksi sempat terputus. Masukkan kata sandi sekali lagi." };
      }
    } catch {
      answer = { error: OFFLINE };
    }
    if (answer.error) void ready(false); // else the cover is about to go: a lock sent in between would close the session that just opened
    return answer;
  }, {});
  const id = useId();
  // Asked once: over before the cover came, for example signed out in another tab. Without an answer the password finds out.
  useEffect(() => {
    let here = true;
    fetch("/api/auth/get-session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : undefined))
      .then((x) => here && x === null && setStep((now) => (now === "lock" ? "sign-in" : now)), () => undefined);
    return () => {
      here = false;
    };
  }, []);
  useEffect(() => {
    if (state.open) onOpen();
    else if (state.other) window.location.replace("/"); // the address can name a patient of the person before
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer of the action moves the cover on
    else if (state.ended) setStep("sign-in");
  }, [state, onOpen]);
  // No late lock may reach the new session.
  useEffect(() => {
    if (step !== "lock") void ready(true);
    return () => void ready(false);
  }, [step, ready]);

  async function signedIn() {
    setOffline(false);
    const status = await fetch(`/api/v1/activity?staf=${staffId}`, { cache: "no-store" }).then((r) => r.status, () => 0);
    if (status === 0 || status >= 500) return setOffline(true); // no answer about this person: what was typed is not thrown away for it
    // Also when this device holds no choice of a branch: what was typed stays, and a form drawn for another branch is refused when it is sent
    // (staleContext).
    if (status === 204) return onOpen();
    await goOn(afterSignIn, "/"); // somebody else, or a step is still owed: the way of every sign-in
  }

  const lead =
    step === "lock"
      ? `Tidak ada aktivitas selama ${minutes} menit. Masukkan kata sandi untuk melanjutkan; isian di halaman ini masih ada.`
      : step === "sign-in"
        ? "Masuk lagi untuk melanjutkan; isian di halaman ini masih ada."
        : "Masukkan kode dari aplikasi autentikator. Isian di halaman ini masih ada.";
  return (
    <div role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} className={s.screen}>
      <div className={s.panel}>
        <div className={s.brandHead}>
          <span className={s.brandMark}>{clinic}</span>
          <h1 id={`${id}-t`} className={s.title}>{step === "lock" ? "Layar terkunci" : "Sesi Anda sudah berakhir"}</h1>
          <p id={`${id}-d`} className={s.lead}>{lead}</p>
        </div>
        <p className={s.account}>
          <CircleUser aria-hidden="true" />
          <span>{step === "lock" ? "Masuk sebagai" : "Halaman milik"} <strong>{name}</strong></span>
        </p>
        {offline && (
          <div className={s.error} role="alert">
            <p className={s.errorText}>Anda sudah masuk, tetapi halaman ini belum bisa dibuka. Isian masih ada.</p>
            <button type="button" className={s.errorLink} onClick={signedIn}>Coba Lagi</button>
          </div>
        )}
        {step === "sign-in" && !offline && <SignInForm prefix={id} onDone={(owesCode) => (owesCode ? setStep("code") : void signedIn())} />}
        {step === "code" && !offline && <VerifyForm prefix={id} onDone={() => void signedIn()} onOver={() => setStep("sign-in")} />}
        {step === "lock" && (
          <form className={s.group} action={action} onSubmit={(e) => { if (pending) e.preventDefault(); /* a second press is a second try, and five wrong ones end the session */ }}>
            <input type="hidden" name="staf" value={staffId} />
            {state.error && <p className={s.error} role="alert">{state.error}</p>}
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-p`}>Kata sandi</label>
              <PasswordInput id={`${id}-p`} name="password" autoComplete="current-password" placeholder="Masukkan kata sandi" required autoFocus />
            </div>
            <button className={s.primary} type="submit" aria-disabled={pending}>{pending ? "Memeriksa…" : "Buka Kunci"}</button>
          </form>
        )}
        <SignOutLink prompt="Bukan Anda?" label="Keluar dan masuk sebagai pengguna lain" ask={unsaved ? `Keluar dan ganti pengguna? Isian ${name} di halaman ini belum disimpan dan akan hilang.` : undefined} />
      </div>
    </div>
  );
}
