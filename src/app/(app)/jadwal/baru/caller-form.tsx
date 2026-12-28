"use client";
// Pasien baru lewat telepon (GAPS N03.6): four fields under the patient search of Buat Janji. A possible duplicate is shown first: the operator
// picks the patient or says it is someone else. Sent from onSubmit, so a refusal leaves everything typed in place; one key per known answer.
import { UserPlus } from "lucide-react";
import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { SourceSelect } from "../../../../components/patients/source-fields";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT } from "../../../../components/ui/form-styles";
import { Key } from "../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type Patient, patientLine } from "../forms";
import { callerAction, type CallerState } from "./caller-actions";

const link = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";

// What was searched for is not typed twice: a number goes to Nomor HP, a name to Nama lengkap, a No. RM nowhere.
export function typedPatient(q = ""): { name: string; phone: string } {
  const x = q.trim();
  const phone = /^\+?[\d\s().-]+$/.test(x);
  return { name: phone || /\d/.test(x) ? "" : x, phone: phone ? x : "" };
}

// `onPick`: with `fresh` the patient was saved just now, else an existing one was chosen. `source`: ask how she found the clinic (a lead already told).
// `here`: the patient stands at the desk (Antrean, a walk-in), not on the phone. `preset`: what a lead already told. `full`: the long form, for a minor.
export function CallerForm({ ctx, branch, here = false, preset, full = "/pasien/baru", source = true, onPick, onOpen }: {
  ctx: RenderedContext; branch: string; here?: boolean; preset?: { name: string; phone: string }; full?: string; source?: boolean; onPick: (p: Patient, fresh: boolean) => void; onOpen?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [birth, setBirth] = useState("");
  const [s, act, pending] = useActionState<CallerState, FormData>(callerAction, {});
  const form = useRef<HTMLFormElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => { if (s.patient) onPick(s.patient, true); }, [s.patient, onPick]);
  useEffect(() => { if (s.matches) alert.current?.focus(); }, [s.matches]);
  const show = (to: boolean) => { setOpen(to); onOpen?.(to); };
  useEffect(() => { if (open) form.current?.querySelector<HTMLInputElement>("input[name=full_name]")?.focus(); }, [open]);
  const send = (decision?: "new") => {
    if (pending || !form.current) return;
    const f = new FormData(form.current);
    if (decision) f.set("decision", decision);
    startTransition(() => act(f));
  };
  const e = s.fields ?? {};
  if (!open) {
    return (
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className={FIELD_HINT}>{here ? "Belum terdaftar? Isi nama, nomor HP, tanggal lahir, dan jenis kelamin. Pasien langsung mendapat nomor, sisanya ditanyakan sambil menunggu." : "Belum terdaftar? Isi nama, nomor HP, tanggal lahir, dan jenis kelamin. Sisanya diisi saat pasien datang."}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => show(true)}><UserPlus aria-hidden="true" />Pasien Baru</Button>
      </div>
    );
  }
  return (
    <form ref={form} action={act} aria-label="Pasien baru" onSubmit={(x) => { x.preventDefault(); send(); }} className="@container grid min-w-0 gap-4 border-t border-border pt-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="branch" value={branch} />
      <div className="grid min-w-0 items-start gap-4 @min-[30rem]:grid-cols-2">
        <Field label="Nama lengkap" error={e.full_name}>{(c) => <FormInput {...c} lock="letters" name="full_name" defaultValue={preset?.name} maxLength={120} autoComplete="off" placeholder="Masukkan nama lengkap pasien" />}</Field>
        <Field label="Nomor HP (WhatsApp)" error={e.phone}>{(c) => <FormInput {...c} lock="phone" name="phone" defaultValue={preset?.phone} autoComplete="off" placeholder="Contoh: 081234567890" />}</Field>
        <Field label="Tanggal lahir" error={e.birth_date}>{(c) => <FormDatePicker {...c} birth name="birth_date" value={birth} onChange={(x) => setBirth(x.target.value)} />}</Field>
        <Field label="Jenis kelamin" error={e.sex}>
          {(c) => (
            <FormSelect {...c} name="sex" defaultValue="">
              <option value="" disabled>Pilih salah satu</option>
              <option value="female">Perempuan</option>
              <option value="male">Laki-laki</option>
            </FormSelect>
          )}
        </Field>
        {source && <SourceSelect value="" />}
      </div>
      <p className={FIELD_HINT}>{`NIK, agama, pekerjaan, pendidikan, dan status perkawinan ditanyakan ${here ? "setelah pasien mendapat nomor" : "saat pasien datang"}.`}</p>
      {s.matches && (
        <div ref={alert} role="alert" tabIndex={-1} className="grid min-w-0 gap-3 rounded-lg border border-warning/40 p-3">
          <p className="m-0 text-sm font-semibold">Sudah ada pasien dengan nomor HP ini, atau dengan nama dan tanggal lahir yang sama.</p>
          <ul aria-label="Pasien yang mirip" className="m-0 grid list-none divide-y divide-border p-0">
            {s.matches.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                <PersonCell name={m.fullName} detail={patientLine(m)} />
                <Button type="button" variant="outline" size="sm" onClick={() => onPick(m, false)}>Pilih<span className="sr-only">{` ${m.fullName}`}</span></Button>
              </li>
            ))}
          </ul>
          <div><Button type="button" variant="outline" size="sm" aria-disabled={pending} onClick={() => send("new")}>Orang lain, simpan pasien baru</Button></div>
        </div>
      )}
      <FormNotice answer={s} />
      {s.minor && <p className="m-0 text-sm"><Link href={full} className={link}>Buka formulir lengkap</Link></p>}
      <FormFoot>
        <Button type="button" variant="outline" onClick={() => show(false)}>Batal</Button>
        <Button type="submit" aria-disabled={pending}>{pending ? "Menyimpan…" : here ? "Simpan dan Beri Nomor" : "Simpan Pasien"}</Button>
      </FormFoot>
    </form>
  );
}
