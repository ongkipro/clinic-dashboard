"use client";
// Two-step destructive or irreversible action (UI-13; 10 State Copy Patterns "Destructive confirm": "{Aksi} {objek}? {akibat}." +
// "Batal" / "{Aksi}"), the same shape as the clinic app's Akhiri Sesi (saya/akses-vendor/forms.tsx). The first click only asks; the
// second runs `onConfirm`. Focus moves to "Batal" (the clicked button is replaced; the safe choice is the default) and both buttons
// are described by the question. No inline style (SEC-21 CSP). tone "plain": a row decision (DESIGN.md: plain until asked, then the
// tinted confirm), so a list of approvals never adds a second prominent button to the page. `startAsking`: the first step was taken
// elsewhere (a row's "..." menu), so the question stands at once and `onCancel` takes it away again.
import { useId, useState } from "react";
import s from "./console.module.css";

// `check` runs before asking (e.g. a required reason); returning false keeps the button and asks nothing.
export function ConfirmButton({ label, question, onConfirm, busy = false, tone = "danger", check, startAsking = false, onCancel }: {
  label: string;
  question: string;
  onConfirm: () => void;
  busy?: boolean;
  tone?: "danger" | "primary" | "plain";
  check?: () => boolean;
  startAsking?: boolean;
  onCancel?: () => void;
}) {
  const [asking, setAsking] = useState(startAsking);
  const qid = useId();
  if (!asking) {
    return (
      <button type="button" className={tone === "primary" ? s.primary : tone === "plain" ? s.plain : s.dangerQuiet} aria-disabled={busy} aria-busy={busy} onClick={() => !busy && (!check || check()) && setAsking(true)}>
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
        <button type="button" className={s.plain} onClick={() => { setAsking(false); onCancel?.(); }} aria-describedby={qid} autoFocus>
          Batal
        </button>
        <button
          type="button"
          className={tone === "danger" ? s.danger : s.primary}
          aria-disabled={busy}
          aria-busy={busy}
          aria-describedby={qid}
          onClick={() => {
            if (busy) return;
            setAsking(false);
            if (check && !check()) return; // the confirm re-reads what it checks (an edit while asking)
            onConfirm();
          }}
        >
          {label}
        </button>
      </div>
    </div>
  );
}
