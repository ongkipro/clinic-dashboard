"use client";
// The new password behind a one-time link of the console (invitation, recovery). The vendor host takes no Server Action, so it posts JSON.
import { useState } from "react";
import { NewPassword, newPasswordError } from "../../(auth)/new-password";
import { sendLink, useStillHere } from "../../../auth/link-token-client";
import s from "../../(auth)/auth.module.css";

export type LinkAnswer = { ok?: boolean; code?: string; message?: string } & Record<string, unknown>;
export async function postLink(action: string, body: unknown): Promise<{ status: number; data: LinkAnswer } | null> {
  try {
    const res = await fetch(`/vendor/api/console/${action}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: ((await res.json().catch(() => ({}))) as LinkAnswer) ?? {} };
  } catch {
    return null;
  }
}

/** `base`: the page of the link, where its token is kept. `words`: what a refusal means here. `done` goes on; the button stays busy. `gone`: the link was
 *  open when this form was drawn and is not any more, perhaps by this very sending whose answer was lost. */
export function LinkPasswordForm({ base, action, token, email, label, words, done, gone }: { base: string; action: string; token: string; email: string; label: string; words: Record<string, string>; done: (password: string) => Promise<void> | void; gone: (password: string) => Promise<void> | void }) {
  const here = useStillHere();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const wrong = newPasswordError(form, email);
    setError(wrong);
    if (wrong) return;
    const password = String(form.get("password"));
    setBusy(true);
    const r = await sendLink(base, token, () => postLink(action, { token, password }), (x) => !x?.data.ok && x?.data.code !== "ERR_NOT_FOUND");
    if (!here.current) return;
    if (r?.data.ok) return done(password);
    if (r?.data.code === "ERR_NOT_FOUND") return gone(password);
    setBusy(false);
    if (!r) return setError("Koneksi terputus. Coba lagi.");
    setError(r.data.code === "PASSWORD_POLICY" && r.data.message ? r.data.message : (words[String(r.data.code)] ?? "Permintaan tidak dapat diproses. Coba lagi."));
  }

  return (
    <form method="post" className={s.group} onSubmit={submit} noValidate>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <NewPassword email={email} error={error} />
      <button className={s.primary} type="submit" aria-disabled={busy}>
        {busy ? "Menyimpan…" : label}
      </button>
    </form>
  );
}
