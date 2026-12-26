"use client";
// Two-step destructive or irreversible action (UI-13; 10 State Copy Patterns "Destructive confirm": "{Aksi} {objek}? {akibat}." +
// "Batal" / "{Aksi}"), the same shape as the clinic app's Akhiri Sesi (saya/akses-vendor/forms.tsx). The first click only asks; the
// second runs `onConfirm`. Focus moves to "Batal" (the clicked button is replaced; the safe choice is the default) and both buttons
// are described by the question. No inline style (SEC-21 CSP). tone "plain": a row decision (DESIGN.md: plain until asked, then the
// tinted confirm), so a list of approvals never adds a second prominent button to the page. `startAsking`: the first step was taken
// elsewhere (a row's "..." menu), so the question stands at once and `onCancel` takes it away again. `dialog`: a button in a title line
// asks in a native dialog, as reverify.tsx, so the line keeps its height; the browser gives the focus back to the button.
import { useId, useRef, useState } from "react";
import s from "./console.module.css";

// `check` runs before asking (e.g. a required reason); returning false keeps the button and asks nothing.
export function ConfirmButton({ label, question, onConfirm, busy = false, tone = "danger", check, startAsking = false, onCancel, dialog = false }: {
  label: string;
  question: string;
  onConfirm: () => void;
  busy?: boolean;
  tone?: "danger" | "primary" | "plain";
  check?: () => boolean;
  startAsking?: boolean;
  onCancel?: () => void;
  dialog?: boolean;
}) {
  const [asking, setAsking] = useState(startAsking);
  const qid = useId();
  const box = useRef<HTMLDialogElement>(null);
  const stop = () => { box.current?.close(); setAsking(false); };
  const first = (
    <button type="button" className={tone === "primary" ? s.primary : tone === "plain" ? s.plain : s.dangerQuiet} aria-disabled={busy} aria-busy={busy} aria-haspopup={dialog ? "dialog" : undefined}
      onClick={() => { if (busy || (check && !check())) return; setAsking(true); box.current?.showModal(); }}>
      {label}
    </button>
  );
  const asked = (
    <>
      <p className={s.boxText} id={qid}>
        {question}
      </p>
      <div className={`${s.actions} ${dialog ? "justify-end!" : ""}`}>
        <button type="button" className={s.plain} onClick={() => { stop(); onCancel?.(); }} aria-describedby={qid} autoFocus={!dialog}>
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
            stop();
            if (check && !check()) return; // the confirm re-reads what it checks (an edit while asking)
            onConfirm();
          }}
        >
          {label}
        </button>
      </div>
    </>
  );
  if (dialog) {
    return (
      <>
        {first}
        <dialog ref={box} aria-labelledby={`${qid}-judul`} aria-describedby={qid} onClose={() => setAsking(false)}
          className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-border bg-card p-6 text-foreground shadow-xl backdrop:bg-foreground/30">
          <div className="grid min-w-0 gap-4">
            <h2 id={`${qid}-judul`} className={s.sectionTitle}>{label}</h2>
            {asked}
          </div>
        </dialog>
      </>
    );
  }
  return asking ? <div className={s.confirm} role="group" aria-label={label}>{asked}</div> : first;
}
