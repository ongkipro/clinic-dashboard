"use client";
import { useActionState } from "react";
import { forgetLinkToken, keepLinkToken } from "../../../auth/link-token-client";
import { type AcceptState, acceptAction } from "./actions";
import { GONE } from "./copy";
import s from "../auth.module.css";

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState<AcceptState, FormData>(async (prev, form) => {
    // HYG-AUDIT-69: the token from the link's fragment joins the posted form here; it is never rendered into the page.
    form.set("token", token);
    // Dropped from the tab while the answer is pending; kept again only when the link is still usable (not on success or "gone").
    forgetLinkToken("/undangan");
    const answer = await acceptAction(prev, form);
    if (answer?.error && answer.error !== GONE) keepLinkToken("/undangan", token);
    return answer;
  }, {});
  return (
    <form className={s.group} action={action}>
      {state.error && (
        <p className={s.error} role="alert">
          {state.error}
        </p>
      )}
      <div className={s.field}>
        <label className={s.label} htmlFor="email">
          Email
        </label>
        <input className={s.input} id="email" type="email" value={email} readOnly autoComplete="username" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="password">
          Kata sandi baru
        </label>
        <input className={s.input} id="password" name="password" type="password" autoComplete="new-password" placeholder="Masukkan kata sandi baru" minLength={15} required />
        <p className={s.help}>Minimal 15 karakter. Boleh berupa beberapa kata.</p>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="confirm">
          Ulangi kata sandi
        </label>
        <input className={s.input} id="confirm" name="confirm" type="password" autoComplete="new-password" placeholder="Ulangi kata sandi baru" minLength={15} required />
      </div>
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Menyimpan…" : "Terima Undangan"}
      </button>
    </form>
  );
}
