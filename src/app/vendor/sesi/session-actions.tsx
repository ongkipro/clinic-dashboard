"use client";
// Sesi Dukungan writers (HYG-AUDIT-2 G-03; PR-53, UX-44, 19 §3 "Ajukan sesi … durasi ≤ 2 jam; perpanjang sekali"). JSON POSTs to the
// three existing support-session entry points (vendor_console_support_open / _extend / _end): the database checks the role,
// the step-up, the tenant, the scope and that only the opener extends (once) or ends. No inline style (SEC-21 CSP).
import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { NATIVE_ROW, NATIVE_ROW_DANGER } from "../../../components/ui/menu-styles";
import { NativeSelect } from "../../../components/ui/native-select";
import { Notice } from "../../../components/ui/notice";
import { AskDialog } from "../_lib/ask-dialog";
import { ConfirmButton } from "../_lib/confirm-button";
import { post } from "../_lib/post";
import { RowMenu } from "../_lib/row-menu";

export function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(action: string, body: unknown) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const r = await post(action, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    window.location.reload();
  }
  const alert = error && <Notice tone="danger">{error}</Notice>;
  return { busy, run, setError, alert };
}

const END = { label: "Akhiri Sesi", question: "Akhiri sesi dukungan ini? Akses ke data klinik langsung ditutup." };

// The "..." of the caller's own live session: Perpanjang (once; the reason must differ from the purpose) and, last, Akhiri.
export function SessionRowActions({ sessionId, clinic, extended }: { sessionId: string; clinic: string; extended: boolean }) {
  const { busy, run, setError, alert } = useRun();
  const [asking, setAsking] = useState<"extend" | "end">();
  const ask = (what: "extend" | "end") => { if (busy) return; setError(undefined); setAsking(what); };
  const close = () => setAsking(undefined);
  return (
    <>
      {asking !== "extend" && alert}
      <RowMenu label={`Aksi sesi ${clinic}`}>
        {!extended && <button type="button" className={NATIVE_ROW} aria-haspopup="dialog" aria-disabled={busy} onClick={() => ask("extend")}>Perpanjang</button>}
        <button type="button" className={NATIVE_ROW_DANGER} aria-haspopup="dialog" aria-disabled={busy} onClick={() => ask("end")}>{END.label}</button>
      </RowMenu>
      {asking === "end" && <ConfirmButton {...END} dialog startAsking busy={busy} onCancel={close} onConfirm={() => { close(); run("support-end", { sessionId }); }} />}
      {asking === "extend" && (
        <AskDialog title={`Perpanjang sesi ${clinic}`} onClose={close}>
          <form
            method="post"
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              run("support-extend", { sessionId, reason: String(f.get("reason") ?? "").trim(), minutes: Number(f.get("minutes")) });
            }}
          >
            <Field id={`x-${sessionId}`} label="Alasan perpanjangan">
              {(c) => <FormInput {...c} name="reason" minLength={10} maxLength={500} placeholder="Tulis alasan perpanjangan" required />}
            </Field>
            <Field label="Tambahan waktu">
              {(c) => (
                <NativeSelect {...c} name="minutes" defaultValue="30">
                  <option value="15">15 menit</option>
                  <option value="30">30 menit</option>
                  <option value="60">1 jam</option>
                </NativeSelect>
              )}
            </Field>
            {alert}
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>Batal</Button>
              <Button type="submit" aria-disabled={busy} aria-busy={busy}>Perpanjang Sesi</Button>
            </div>
          </form>
        </AskDialog>
      )}
    </>
  );
}

// The banner's Akhiri (ConsoleShell, UI-17).
export function BannerEnd({ sessionId }: { sessionId: string }) {
  const { busy, run, alert } = useRun();
  return (
    <>
      {alert}
      <ConfirmButton {...END} dialog busy={busy} onConfirm={() => run("support-end", { sessionId })} />
    </>
  );
}

// While the Owner has not answered: a ready text for the person who talks with the clinic. It is copied, never sent from here.
export function AskOwner({ clinic }: { clinic: string }) {
  return (
    <CopyText
      size="sm"
      name="pesan untuk Owner"
      label="Salin Pesan"
      text={`Halo, tim KlinikMu mengajukan sesi dukungan untuk ${clinic}. Mohon buka menu Akses KlinikMu di aplikasi, periksa tujuan dan data yang diminta, lalu setujui atau tolak. Sesi baru berjalan setelah disetujui dan semua data yang dibaca tercatat di halaman yang sama.`}
    />
  );
}
