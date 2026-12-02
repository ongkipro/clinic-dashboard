"use client";
// Two-step destructive or irreversible action (UI-13; 10 State Copy Patterns "Destructive confirm": "{Aksi} {objek}? {akibat}." +
// "Batal" / "{Aksi}"), the same shape as the clinic app's Akhiri Sesi (saya/akses-vendor/forms.tsx). The first click only asks; the
// second runs `onConfirm`. Focus moves to "Batal" (the clicked button is replaced; the safe choice is the default) and both buttons
// are described by the question. No inline style (SEC-21 CSP).
import { useId, useState } from "react";
import s from "./console.module.css";

export function ConfirmButton({ label, question, onConfirm, busy = false, tone = "danger" }: {
  label: string;
  question: string;
  onConfirm: () => void;
  busy?: boolean;
  tone?: "danger" | "primary";
}) {
  const [asking, setAsking] = useState(false);
  const qid = useId();
  if (!asking) {
    return (
      <button type="button" className={tone === "primary" ? s.primary : s.dangerQuiet} aria-disabled={busy} onClick={() => !busy && setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <div className={s.confirm} role="group" aria-label={label}>
      <p className={s.boxText} id={qid}>
        {question}
      </p>
      <div className={s.actions}>
        <button type="button" className={s.plain} onClick={() => setAsking(false)} aria-describedby={qid} autoFocus>
          Batal
        </button>
        <button
          type="button"
          className={tone === "primary" ? s.primary : s.danger}
          aria-disabled={busy}
          aria-describedby={qid}
          onClick={() => {
            if (busy) return;
            setAsking(false);
            onConfirm();
          }}
        >
          {label}
        </button>
      </div>
    </div>
  );
}
