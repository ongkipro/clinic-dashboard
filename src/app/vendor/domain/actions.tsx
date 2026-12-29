"use client";
// The acts on one domain: the first step that fits is the button, the others stand in the row's "..." menu, Hentikan last. The database checks role, second
// factor and that the confirming person is another one.
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { NATIVE_ROW, NATIVE_ROW_DANGER } from "../../../components/ui/menu-styles";
import { AskDialog } from "../_lib/ask-dialog";
import { ConfirmButton } from "../_lib/confirm-button";
import { RowMenu } from "../_lib/row-menu";
import { usePost } from "../_lib/use-post";

type Act = { label: string; tone?: "primary" | "plain"; question?: string; go: () => void };

export function DomainActions({ d, scope, mayStop }: {
  d: { id: string; name: string; state: string; step: string | null; mine: boolean; slot: number | null; noted: "all" | "turnstile" | null }; scope: "all" | "turnstile"; mayStop: boolean;
}) {
  const { busy, run, setError, alert } = usePost();
  const [asking, setAsking] = useState<Act | "stop">();
  const step = (step: string, more: object = {}) => run("domain-step", { id: d.id, step, ...more });
  const acts = ([
    d.step === "record" && d.slot !== null && { label: "Catat Sudah Dipasang", tone: "plain", go: () => step("record", { scope }),
      question: scope === "all" ? `Custom hostname ${d.name} dan sertifikatnya aktif di Cloudflare, dan namanya ada di widget Turnstile nomor ${d.slot}? Orang lain akan memastikannya.` : `Domain ini sudah ada di widget Turnstile nomor ${d.slot}? Orang lain akan memastikannya.` },
    d.step === "confirm" && !d.mine && { label: "Pastikan", tone: "primary", go: () => step("confirm", { scope: d.noted }),
      question: d.noted === "turnstile" ? `Anda sudah melihat sendiri bahwa ${d.name} ada di widget Turnstile?` : `Anda sudah melihat sendiri bahwa custom hostname ${d.name}, sertifikatnya, dan namanya di widget Turnstile terpasang di Cloudflare?` },
    d.step === "confirm" && { label: "Batalkan Catatan", tone: "plain", go: () => step("undo"), question: `Batalkan catatan pemasangan ${d.name}?` },
    d.step === "clean" && { label: "Catat Sudah Dihapus", tone: "plain", go: () => step("clean"), question: `${d.name} sudah dihapus di Cloudflare?` },
    d.state !== "removed" && d.step !== "confirm" && { label: "Periksa Ulang", go: () => step("retry") },
  ] satisfies (Act | false)[]).filter((a) => a !== false) as Act[];
  const [first, ...rest] = acts;
  const stops = mayStop && d.state !== "removed";
  const close = () => setAsking(undefined);
  const choose = (a: Act | "stop") => {
    if (busy) return;
    setError("");
    if (a !== "stop" && !a.question) a.go();
    else setAsking(a);
  };
  return (
    <div className="grid min-w-0 gap-2">
      {asking !== "stop" && alert}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {first && (first.question
          ? <ConfirmButton dialog label={first.label} tone={first.tone} busy={busy} onConfirm={first.go} question={first.question} />
          : <Button type="button" variant="outline" aria-disabled={busy} aria-busy={busy} onClick={first.go}>{first.label}</Button>)}
        {(rest.length > 0 || stops) && (
          <RowMenu label={`Aksi lain untuk ${d.name}`}>
            {rest.map((a) => <button key={a.label} type="button" className={NATIVE_ROW} aria-haspopup={a.question ? "dialog" : undefined} aria-disabled={busy} onClick={() => choose(a)}>{a.label}</button>)}
            {stops && <button type="button" className={NATIVE_ROW_DANGER} aria-haspopup="dialog" aria-disabled={busy} onClick={() => choose("stop")}>Hentikan</button>}
          </RowMenu>
        )}
      </div>
      {asking && asking !== "stop" && <ConfirmButton dialog startAsking label={asking.label} tone={asking.tone} question={asking.question!} busy={busy} onCancel={close} onConfirm={() => { close(); asking.go(); }} />}
      {asking === "stop" && (
        <AskDialog title={`Hentikan ${d.name}`} onClose={close}>
          <form method="post" className="grid min-w-0 gap-4" onSubmit={(e) => { e.preventDefault(); step("stop", { reason: String(new FormData(e.currentTarget).get("reason") ?? "").trim() }); }}>
            <Field id={`henti-${d.id}`} label={`Alasan menghentikan ${d.name}`} help="Situs klinik kembali ke subdomain saat itu juga. Owner dan Admin Pusat diberi tahu.">
              {(c) => <FormInput {...c} name="reason" minLength={3} maxLength={300} placeholder="Contoh: Klinik meminta lewat telepon" required />}
            </Field>
            {alert}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>Batal</Button>
              <Button type="submit" variant="destructive" aria-disabled={busy} aria-busy={busy}>Hentikan Domain</Button>
            </div>
          </form>
        </AskDialog>
      )}
    </div>
  );
}
