"use client";
// Two-step destructive or irreversible action (UI-13; 10 State Copy Patterns "Destructive confirm": "{Aksi} {objek}? {akibat}." +
// "Batal" / "{Aksi}"), the same shape as the clinic app's Akhiri Sesi (saya/akses-vendor/forms.tsx). The first click only asks; the
// second runs `onConfirm`. Focus moves to "Batal" (the clicked button is replaced; the safe choice is the default) and both buttons
// are described by the question. No inline style (SEC-21 CSP). tone "plain": a row decision (DESIGN.md: plain until asked, then the
// tinted confirm), so a list of approvals never adds a second prominent button to the page. `startAsking`: the first step was taken
// elsewhere (a row's "..." menu), so the question stands at once and `onCancel` takes it away again. `dialog`: a button in a title line or a row
// asks in a native dialog (ask-dialog.tsx), so the line keeps its height; `title` when its heading is not the button's words. Both together: the
// caller draws it only while it is asked and takes it away in `onCancel`, which also comes with Escape.
import { useId, useState } from "react";
import { Button } from "../../../components/ui/button";
import { AskDialog } from "./ask-dialog";

// `check` runs before asking (e.g. a required reason); returning false keeps the button and asks nothing.
export function ConfirmButton({ label, question, onConfirm, busy = false, tone = "danger", check, startAsking = false, onCancel, dialog = false, title = label }: {
  label: string;
  question: string;
  onConfirm: () => void;
  busy?: boolean;
  tone?: "danger" | "primary" | "plain";
  check?: () => boolean;
  startAsking?: boolean;
  onCancel?: () => void;
  dialog?: boolean;
  title?: string;
}) {
  const [asking, setAsking] = useState(startAsking);
  const qid = useId();
  const stop = () => setAsking(false);
  const cancel = () => { stop(); onCancel?.(); };
  const first = (
    <Button type="button" variant={tone === "primary" ? "default" : "outline"} className={tone === "danger" ? "text-destructive hover:bg-danger-soft" : undefined} aria-disabled={busy} aria-busy={busy} aria-haspopup={dialog ? "dialog" : undefined}
      onClick={() => { if (busy || (check && !check())) return; setAsking(true); }}>
      {label}
    </Button>
  );
  const asked = (
    <>
      <p className="m-0 text-sm [overflow-wrap:anywhere]" id={qid}>
        {question}
      </p>
      <div className={`flex min-w-0 flex-wrap items-center gap-2 ${dialog ? "justify-end" : ""}`}>
        <Button type="button" variant="outline" onClick={cancel} aria-describedby={qid} autoFocus={!dialog}>
          Batal
        </Button>
        <Button
          type="button"
          variant={tone === "danger" ? "destructive" : "default"}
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
        </Button>
      </div>
    </>
  );
  if (dialog) {
    return (
      <>
        {!startAsking && first}
        {asking && <AskDialog title={title} about={qid} onClose={cancel}>{asked}</AskDialog>}
      </>
    );
  }
  return asking ? <div className="grid min-w-0 gap-2 rounded-lg border border-border bg-muted/35 p-3" role="group" aria-label={label}>{asked}</div> : first;
}
