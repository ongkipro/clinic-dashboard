"use client";
// Otomasi forms (UX-55; T-097). Every write form posts its rendered context (HYG-009 B2-1); marketing's proposal carries a fresh
// idempotency key (remounted after every answer: n). The database and the settings writer decide authority and bounds (DEC-109).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelDraftAction, decideDraftAction, type OtomasiState, proposeScenarioAction, saveReminderAction, saveScenarioAction } from "./actions";
import { SCENARIOS } from "./labels";
import { FormTimePicker } from "../../../components/ui/form-date";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Notice({ s }: { s: OtomasiState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The scenario table: an on/off and the days per scenario ("[7] hari setelah kunjungan"), the birthday band and the daily cap per patient.
// Each band keeps its controls in a fixed column after the name (the form card is capped at 768 px).
function ScenarioFields({ value, disabled }: { value: Record<string, unknown>; disabled: boolean }) {
  const band = "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-[var(--radius-field)] bg-[var(--bg-grouped)] p-3 @[36rem]:grid-cols-[minmax(0,1fr)_6rem_minmax(0,14rem)] @[36rem]:items-center";
  return (
    <div className="@container grid min-w-0 gap-2">
      <ul className="m-0 grid list-none gap-2 p-0" aria-label="Skenario">
        {SCENARIOS.map(([k, label, unit]) => (
          <li key={k} className={band}>
            <span className="font-semibold">{label}</span>
            <label className="flex min-h-[var(--target)] items-center gap-2">
              <input type="checkbox" name={`${k}_on`} aria-label={`${label} aktif`} defaultChecked={value[k] !== null && value[k] !== undefined} disabled={disabled} className="size-5" />
              Aktif
            </label>
            <label className="flex min-w-0 items-center gap-2">
              <span className="sr-only">{`${label}: jumlah hari`}</span>
              <FormInput lock="digits" maxLength={2} name={k} defaultValue={typeof value[k] === "number" ? String(value[k]) : "1"} placeholder="1" disabled={disabled}
                aria-describedby={`${k}-u`} className="w-16 shrink-0" />
              <span id={`${k}-u`} className={hint}>{unit}</span>
            </label>
          </li>
        ))}
        <li className={band}>
          <span className="grid gap-0.5"><span className="font-semibold">Ucapan ulang tahun</span><span className={hint}>Hanya pasien dengan persetujuan pemasaran.</span></span>
          <label className="flex min-h-[var(--target)] items-center gap-2">
            <input type="checkbox" name="ulang_tahun" aria-label="Ucapan ulang tahun aktif" defaultChecked={value.ulang_tahun === true} disabled={disabled} className="size-5" />
            Aktif
          </label>
          <span className={hint}>pada hari ulang tahun</span>
        </li>
      </ul>
      <label className="grid max-w-xs gap-1">
        Batas pesan otomatis per pasien per hari
        <FormInput lock="digits" maxLength={1} name="batas_harian" defaultValue={String(value.batas_harian ?? 2)} placeholder="2" disabled={disabled} className="w-16" />
      </label>
    </div>
  );
}

export function ScenarioForm({ ctx, value, mode }: { ctx: RenderedContext; value: Record<string, unknown>; mode: "change" | "propose" | "read" }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(mode === "propose" ? proposeScenarioAction : saveScenarioAction, {});
  if (mode === "read") return <form method="post" aria-label="Skenario otomasi" className="grid w-full max-w-3xl min-w-0 gap-3"><ScenarioFields value={value} disabled /></form>;
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label="Skenario otomasi" className="grid w-full max-w-3xl min-w-0 gap-3">
      <ContextFields ctx={ctx} />{mode === "propose" && <Key />}
      <ScenarioFields value={value} disabled={false} />
      <label className="grid gap-1">
        {mode === "propose" ? "Alasan usulan" : "Alasan perubahan"}
        <input name="reason" required minLength={3} maxLength={500} placeholder={mode === "propose" ? "Tulis alasan usulan" : "Tulis alasan perubahan"} className={input} />
      </label>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" aria-disabled={pending}>{mode === "propose" ? "Ajukan" : "Simpan"}</Button>
        {mode === "change" && <Button type="submit" name="restore" value="1" variant="plain" aria-disabled={pending}>Kembalikan ke bawaan</Button>}
      </div>
    </form>
  );
}

export function DraftDecision({ ctx, draft, mode }: { ctx: RenderedContext; draft: string; mode: "decide" | "cancel" }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(mode === "decide" ? decideDraftAction : cancelDraftAction, {});
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={mode === "decide" ? "Keputusan usulan" : "Tarik usulan"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="draft" value={draft} />
      {mode === "decide" && (
        <label className="grid gap-1">
          Alasan (wajib untuk menolak)
          <input name="reason" maxLength={500} placeholder="Tulis alasan keputusan (wajib bila menolak)" className={input} />
        </label>
      )}
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {mode === "decide" ? (
          <>
            <Button type="submit" name="approve" value="1" variant="secondary" aria-disabled={pending}>Setujui</Button>
            <Button type="submit" name="approve" value="0" variant="plain" aria-disabled={pending}>Tolak</Button>
          </>
        ) : <Button type="submit" variant="plain" aria-disabled={pending}>Tarik Usulan</Button>}
      </div>
    </form>
  );
}

export function ReminderForm({ ctx, branch, branchName, value, canChange }: { ctx: RenderedContext; branch: string; branchName: string;
  value: { h1: string; sebelum: number }; canChange: boolean }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(saveReminderAction, {});
  return (
    <form action={act} key={`r${branch}${s.n ?? 0}`} aria-label={`Pengingat ${branchName}`} className="grid min-w-0 gap-3 rounded-[var(--radius-field)] bg-[var(--bg-grouped)] p-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />
      <h3 className="m-0 text-sm font-semibold">{branchName}</h3>
      <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
        <label className="grid gap-1">H-1 pukul<FormTimePicker name="h1" min="07:00" max="21:00" defaultValue={value.h1} disabled={!canChange} /></label>
        <label className="grid gap-1">Hari H, jam sebelum janji<FormInput lock="digits" maxLength={2} name="sebelum" defaultValue={String(value.sebelum)} placeholder="2" disabled={!canChange} /></label>
      </div>
      {canChange && (
        <>
          <label className="grid gap-1">Alasan perubahan<input name="reason" required minLength={3} maxLength={500} placeholder="Tulis alasan perubahan pengingat" className={input} /></label>
          <Notice s={s} />
          <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Simpan</Button>
        </>
      )}
    </form>
  );
}
