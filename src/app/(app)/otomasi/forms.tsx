"use client";
// Otomasi forms (UX-55; T-097). Every write form posts its rendered context (HYG-009 B2-1); marketing's proposal carries a fresh
// idempotency key (remounted after every known answer: n). The database and the settings writer decide authority and bounds (DEC-109).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelDraftAction, decideDraftAction, type OtomasiState, proposeScenarioAction, saveReminderAction, saveScenarioAction } from "./actions";
import { HELP, SCENARIOS, SCENARIO_LABEL } from "./labels";
import { FormTimePicker } from "../../../components/ui/form-date";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";

const input = FIELD_INPUT;

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// One row per scenario, as Volum's notification settings: the name at the left, "Aktif" and the days at the right ("[7] hari setelah
// kunjungan"), then the birthday and the daily cap per patient.
// `typed`: what a refused form sent, shown again instead of the saved value (an unchecked box is absent from it).
function scenarioRows({ value, typed, disabled }: { value: Record<string, unknown>; typed?: Record<string, string>; disabled: boolean }) {
  const line = "flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2";
  const active = (name: string, label: string, on: boolean) => (
    <label className="flex min-h-[var(--target)] min-w-20 items-center gap-2 text-sm">
      <input type="checkbox" name={name} aria-label={`${label} aktif`} defaultChecked={typed ? typed[name] === "on" : on} disabled={disabled} className="size-5 accent-primary" />
      Aktif
    </label>
  );
  return [
    ...SCENARIOS.map(([k, label, unit]) => (
      <FormRow key={k} label={label} help={HELP[k]}>
        <div className={line}>
          {active(`${k}_on`, label, value[k] !== null && value[k] !== undefined)}
          <label className="flex min-w-0 flex-[1_1_15rem] flex-wrap items-center gap-x-2 gap-y-1">
            <span className="sr-only">{`${label}: jumlah hari`}</span>
            <FormInput lock="digits" maxLength={2} name={k} defaultValue={typed ? typed[k] ?? "" : typeof value[k] === "number" ? String(value[k]) : "1"} placeholder="1" disabled={disabled}
              aria-describedby={`${k}-u`} className="w-16 shrink-0" />
            <span id={`${k}-u`} className="text-sm text-muted-foreground">{unit}</span>
          </label>
        </div>
      </FormRow>
    )),
    <FormRow key="ulang_tahun" label="Ucapan ulang tahun" help={HELP.ulang_tahun}>
      <div className={line}>{active("ulang_tahun", "Ucapan ulang tahun", value.ulang_tahun === true)}<span className="flex-[1_1_15rem] text-sm text-muted-foreground">pada hari ulang tahun</span></div>
    </FormRow>,
    // rulebook 189: the same link for everyone, never by score. No switch of its own: the approved template turns it on
    <FormRow key="ulasan" label={SCENARIO_LABEL.ulasan} help="Promo. Tautan yang sama untuk semua, tidak melihat nilai survei.">
      <p className="m-0 text-sm text-muted-foreground">3 hari setelah kunjungan, paling banyak sekali dalam 12 bulan. Aktif setelah templatnya disetujui.</p>
    </FormRow>,
    <Field key="batas_harian" label="Batas pesan otomatis per pasien per hari">
      {(f) => <FormInput {...f} lock="digits" maxLength={1} name="batas_harian" defaultValue={typed ? typed.batas_harian ?? "" : String(value.batas_harian ?? 2)} placeholder="2" disabled={disabled} className="w-16" />}
    </Field>,
  ];
}

export function ScenarioForm({ ctx, value, mode }: { ctx: RenderedContext; value: Record<string, unknown>; mode: "change" | "propose" | "read" }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(mode === "propose" ? proposeScenarioAction : saveScenarioAction, {});
  const head = { title: "Skenario Otomasi", description: "Isi pesan netral, tanpa nama tindakan. Promo hanya untuk pasien 18 tahun ke atas yang setuju, pukul 07.00 sampai 21.00 waktu cabang." };
  if (mode === "read") return <form method="post" aria-label="Skenario otomasi" className="min-w-0"><FormSection {...head}>{scenarioRows({ value, disabled: true })}</FormSection></form>;
  return (
    <form action={act} key={`s${s.n ?? 0}`} aria-label="Skenario otomasi" className="min-w-0">
      <ContextFields ctx={ctx} />{mode === "propose" && <Key />}
      <FormSection {...head} foot={
        <div className="grid min-w-0 gap-3">
          <FormNotice answer={s} />
          <FormFoot note={mode === "propose" ? "Usulan berlaku setelah disetujui Admin Pusat." : undefined}>
            {/* named, so only the pressed one of the two shows that it is sending. Simpan is first in the form, so Enter in a field
                saves and never restores */}
            <SubmitButton name="restore" value="0" pendingLabel={mode === "propose" ? "Mengajukan…" : undefined} aria-disabled={pending} className="order-last">{mode === "propose" ? "Ajukan" : "Simpan"}</SubmitButton>
            {mode === "change" && <SubmitButton name="restore" value="1" variant="outline" aria-disabled={pending}>Kembalikan ke bawaan</SubmitButton>}
          </FormFoot>
        </div>
      }>
        {scenarioRows({ value, typed: s.values, disabled: false })}
        <Field label={mode === "propose" ? "Alasan usulan" : "Alasan perubahan"}>
          {(f) => <input {...f} name="reason" required minLength={3} maxLength={500} defaultValue={s.values?.reason} placeholder="Tulis alasan singkat" className={input} />}
        </Field>
      </FormSection>
    </form>
  );
}

export function DraftDecision({ ctx, draft, mode }: { ctx: RenderedContext; draft: string; mode: "decide" | "cancel" }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(mode === "decide" ? decideDraftAction : cancelDraftAction, {});
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={mode === "decide" ? "Keputusan usulan" : "Tarik usulan"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><input type="hidden" name="draft" value={draft} />
      {mode === "decide" && (
        <Field label="Alasan (wajib untuk menolak)">{(f) => <input {...f} name="reason" maxLength={500} defaultValue={s.values?.reason} placeholder="Tulis alasan singkat" className={input} />}</Field>
      )}
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {mode === "decide" ? (
          <>
            <SubmitButton name="approve" value="1" variant="outline" aria-disabled={pending}>Setujui</SubmitButton>
            <SubmitButton name="approve" value="0" variant="ghost" aria-disabled={pending}>Tolak</SubmitButton>
          </>
        ) : <SubmitButton variant="outline" aria-disabled={pending}>Tarik Usulan</SubmitButton>}
      </div>
    </form>
  );
}

export function ReminderForm({ ctx, branch, branchName, value, canChange }: { ctx: RenderedContext; branch: string; branchName: string;
  value: { h1: string; sebelum: number }; canChange: boolean }) {
  const [s, act, pending] = useActionState<OtomasiState, FormData>(saveReminderAction, {});
  return (
    <form action={act} key={`r${branch}${s.n ?? 0}`} aria-label={`Pengingat ${branchName}`} className="min-w-0">
      <ContextFields ctx={ctx} /><input type="hidden" name="branch" value={branch} />
      <FormSection stacked title={branchName} foot={canChange && (
        <div className="grid min-w-0 gap-3">
          <FormNotice answer={s} />
          <FormFoot><SubmitButton variant="outline" aria-disabled={pending}>Simpan</SubmitButton></FormFoot>
        </div>
      )}>
        <div className="grid min-w-0 items-start gap-4 min-[480px]:grid-cols-2">
          <Field label="H-1 pukul">{(f) => <FormTimePicker {...f} name="h1" min="07:00" max="21:00" defaultValue={s.values?.h1 ?? value.h1} disabled={!canChange} />}</Field>
          <Field label="Hari H, jam sebelum janji">{(f) => <FormInput {...f} lock="digits" maxLength={2} name="sebelum" defaultValue={s.values?.sebelum ?? String(value.sebelum)} placeholder="2" disabled={!canChange} />}</Field>
        </div>
        {canChange && <Field label="Alasan perubahan">{(f) => <input {...f} name="reason" required minLength={3} maxLength={500} defaultValue={s.values?.reason} placeholder="Tulis alasan singkat" className={input} />}</Field>}
      </FormSection>
    </form>
  );
}
