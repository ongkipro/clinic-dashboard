"use client";
import { startTransition, useActionState, useState } from "react";
import { sendLink } from "../../../../auth/link-token-client";
import { NewPassword, newPasswordError } from "../../new-password";
import { type RecoverState, recoverAction } from "./actions";
import { GONE, LOST } from "./copy";
import s from "../../auth.module.css";

export function RecoverForm({ token, email, onGone }: { token: string; email: string; onGone: () => void }) {
  const [typed, setTyped] = useState<string>(); // refused before anything was sent
  const [state, action, pending] = useActionState<RecoverState, FormData>(async (prev, form) => {
    // HYG-AUDIT-69: the token from the link's fragment joins the posted form here; it is never rendered into the page.
    form.set("token", token);
    const answer = await sendLink("/masuk/pulihkan", token, () => recoverAction(prev, form), (a) => Boolean(a?.error) && a.error !== GONE, { error: LOST });
    if (answer?.error === GONE) onGone();
    return answer;
  }, {});
  const error = typed ?? state?.error;
  return (
    <form
      method="post"
      className={s.group}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        const form = new FormData(event.currentTarget);
        const wrong = newPasswordError(form, email);
        setTyped(wrong);
        if (!wrong) startTransition(() => action(form));
      }}
    >
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <NewPassword email={email} error={error} />
      <button className={s.primary} type="submit" aria-disabled={pending}>
        {pending ? "Menyimpan…" : "Simpan Kata Sandi"}
      </button>
    </form>
  );
}
