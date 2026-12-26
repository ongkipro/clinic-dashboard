"use client";
// SATUSEHAT forms (UX-23; T-102 increment 3). Every write form posts its rendered context (HYG-009 B2-1), the page's branch (cabang, for the
// redirect only — the database checks the branch of the object) and, for keyed commands, a fresh idempotency key (remounted after every
// answer: n; FormSheet holds the key of a form in a sheet). The client secret field is a password input that is never prefilled; the server seals it and never returns it.
import { PencilLine } from "lucide-react";
import { useActionState, useMemo, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot } from "../../../components/templates/form-page";
import { Field } from "../../../components/ui/field";
import { FormSheet, SheetButtons } from "../../../components/ui/form-sheet";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { codeMapAction, credentialAction, lookupAction, practitionersAction, resendAction, resolveAction, revokeAction, roomsAction, type SatusehatState } from "./actions";
import { NikLookupForm } from "./nik-lookup";
import { RESEND } from "./labels";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;
type Base = { ctx: RenderedContext; cabang: string };

function Hidden({ ctx, cabang }: Base) {
  return <><ContextFields ctx={ctx} /><input type="hidden" name="cabang" value={cabang} /></>;
}

// Kirim Ulang: one closed reason (DEC-113 (7)); the database re-queues only items a person may re-send.
export function ResendForm({ ctx, cabang, visit, label }: Base & { visit: string; label: string }) {
  const [s, act] = useActionState<SatusehatState, FormData>(resendAction, {});
  return (
    <form action={act} key={`r${visit}${s.n ?? 0}`} aria-label={`Kirim ulang ${label}`} className="grid min-w-0 gap-2 min-[700px]:grid-cols-[minmax(0,1fr)_auto] min-[700px]:items-end">
      <Hidden ctx={ctx} cabang={cabang} /><input type="hidden" name="visit" value={visit} />
      <Field label="Alasan kirim ulang">{(c) => (
        <FormSelect {...c} name="reason" required defaultValue={s.values?.reason ?? ""}>
          <option value="" disabled>Pilih alasan</option>
          {Object.entries(RESEND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </FormSelect>
      )}</Field>
      <SubmitButton variant="outline" pendingLabel="Memproses…">Kirim Ulang</SubmitButton>
      <div className="min-[700px]:col-span-2"><FormNotice answer={s} /></div>
    </form>
  );
}

// Identity review (records officer / facility head): the IHS number found by hand, or "cannot be resolved"; the evidence is required.
export function IdentityForm({ ctx, cabang, patient, name }: Base & { patient: string; name: string }) {
  const [s, act] = useActionState<SatusehatState, FormData>(resolveAction, {});
  const [mode, setMode] = useState("resolve");
  const radio = "inline-flex min-h-[var(--target)] items-center gap-2 text-sm";
  return (
    <FormSheet label={`Tinjau identitas ${name}`} note="Tulis hasil pencarian nomor IHS pasien ini." button="Tinjau" buttonLabel={`Tinjau ${name}`} answer={s}>
      {(_key, fresh) => (
        <form action={act} key={`i${patient}${s.n ?? 0}`} onReset={(e) => e.preventDefault()} aria-label={`Tinjau identitas ${name}`} className="grid min-w-0 gap-4">
          <Hidden ctx={ctx} cabang={cabang} /><input type="hidden" name="patient" value={patient} />
          <fieldset className="m-0 flex min-w-0 flex-wrap gap-x-4 gap-y-1 border-0 p-0">
            <legend className="mb-1 p-0 text-sm font-medium">Keputusan</legend>
            <label className={radio}><input type="radio" name="mode" value="resolve" checked={mode === "resolve"} onChange={() => setMode("resolve")} />Nomor IHS ditemukan</label>
            <label className={radio}><input type="radio" name="mode" value="unresolvable" checked={mode === "unresolvable"} onChange={() => setMode("unresolvable")} />Tidak dapat diselesaikan</label>
          </fieldset>
          {mode === "resolve" && <Field label="Nomor IHS pasien">{(c) => <FormInput {...c} lock="code" name="ihs" required pattern="[A-Za-z0-9\-]{3,64}" defaultValue={s.values?.ihs ?? ""} placeholder="Contoh: P00012345678" autoComplete="off" />}</Field>}
          <Field label="Dasar keputusan" help="Tulis sumbernya, misalnya hasil cek di portal SATUSEHAT. Jangan tulis NIK atau isi rekam medis.">
            {(c) => <input {...c} name="evidence" required minLength={3} maxLength={200} defaultValue={s.values?.evidence ?? ""} placeholder="Contoh: Hasil cek di portal" className={input} />}
          </Field>
          {fresh && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Keputusan" />
        </form>
      )}
    </FormSheet>
  );
}

// The visits without a room for the report, all in one save (AU-clinical-11). `room`: what the visit itself knows (0572), a proposal until it is saved.
export function RoomsForm({ ctx, cabang, visits, rooms }: Base & { visits: { id: string; label: string; room: string | null }[]; rooms: { id: string; name: string }[] }) {
  const [s, act] = useActionState<SatusehatState, FormData>(roomsAction, {});
  return (
    <form action={act} key={`m${s.n ?? 0}`} aria-label="Ruang periksa" className="grid min-w-0 gap-4">
      <Hidden ctx={ctx} cabang={cabang} />
      <div className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] items-end gap-4">
        {visits.map((v) => (
          <Field key={v.id} label={v.label}>{(c) => (
            <FormSelect {...c} name={`room:${v.id}`} defaultValue={s.values?.[`room:${v.id}`] ?? v.room ?? ""}>
              <option value="">Belum dipilih</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </FormSelect>
          )}</Field>
        ))}
      </div>
      <FormNotice answer={s} />
      <FormFoot note="Kunjungan yang dibiarkan kosong tetap di daftar ini."><SubmitButton>Simpan Semua Ruang</SubmitButton></FormFoot>
    </form>
  );
}

// The practitioners' IHS numbers, entered by hand (DEC-113 (8)): one form, one save, in a sheet that stays open over a refusal.
export function PractitionersForm({ ctx, cabang, staff }: Base & { staff: { staff_id: string; name: string; ihs: string | null }[] }) {
  const [s, act] = useActionState<SatusehatState, FormData>(practitionersAction, {});
  const empty = staff.filter((x) => !x.ihs).length;
  // The list of refused numbers names whose they are; one object per answer, since FormNotice announces every new one.
  const answer = useMemo(() => (s.fields ? { ...s, fields: Object.fromEntries(Object.entries(s.fields).map(([k, v]) => [k, `${staff.find((x) => k === `ihs:${x.staff_id}`)?.name ?? ""}: ${v}`])) } : s), [s, staff]);
  return (
    <FormSheet label="Nomor IHS tenaga kesehatan" note="Salin nomornya dari portal SATUSEHAT. Yang dibiarkan kosong tetap belum diisi."
      button={empty > 0 ? `Isi nomor IHS (${empty} belum diisi)` : "Ganti nomor IHS"} icon={<PencilLine aria-hidden="true" />} answer={answer}>
      {(key, fresh) => (
        <form action={act} key={`p${s.n ?? 0}`} aria-label="Nomor IHS tenaga kesehatan" className="grid min-w-0 gap-4">
          <Hidden ctx={ctx} cabang={cabang} />{key}
          <div className="grid min-w-0 gap-4">
            {staff.map((x) => {
              const name = `ihs:${x.staff_id}`;
              return (
                <Field key={x.staff_id} label={x.name} error={s.fields?.[name]}>{(c) => (
                  <>
                    <input type="hidden" name={`was:${x.staff_id}`} value={x.ihs ?? ""} />
                    <FormInput {...c} lock="code" name={name} maxLength={64} defaultValue={s.values?.[name] ?? x.ihs ?? ""} placeholder="Contoh: N10001234567" autoComplete="off" />
                  </>
                )}</Field>
              );
            })}
          </div>
          {fresh && <FormNotice answer={answer} />}
          <SheetButtons save="Simpan Nomor IHS" />
        </form>
      )}
    </FormSheet>
  );
}

// TD-31 (increment 4): the one-off NIK lookup beside the manual entry. Remounted after every answer (the NIK field empties); the error is a
// fixed message (never the value). Presentation: NikLookupForm (nik-lookup.tsx).
function LookupFields({ act, ctx, cabang, staff, name, pending }: Base & { act: (f: FormData) => void; staff: string; name: string; pending: boolean }) {
  const [k] = useState(() => crypto.randomUUID()); // a fresh key per mount; the parent remounts this after every answer
  return <NikLookupForm action={act} ctx={ctx} cabang={cabang} staff={staff} name={name} idempotencyKey={k} pending={pending} />;
}
export function LookupForm({ ctx, cabang, staff, name }: Base & { staff: string; name: string }) {
  const [s, act, pending] = useActionState<SatusehatState, FormData>(lookupAction, {});
  return (
    <div className="grid min-w-0 gap-2">
      <LookupFields key={`l${staff}${s.n ?? 0}`} act={act} ctx={ctx} cabang={cabang} staff={staff} name={name} pending={pending} />
      <FormNotice answer={s} />
    </div>
  );
}

export function CodeMapForm({ ctx, cabang, item, name, map }: Base & { item: string; name: string; map: { code: string; display: string } | null }) {
  const [s, act] = useActionState<SatusehatState, FormData>(codeMapAction, {});
  return (
    <FormSheet label={`Kode ICD-9 CM untuk ${name}`} note="Contoh: 86.3, Other local excision or destruction of lesion." button={map ? "Ubah kode" : "Isi kode"}
      buttonLabel={`${map ? "Ubah kode" : "Isi kode"} ${name}`} answer={s}>
      {(key, fresh) => (
        <form action={act} key={`c${item}${s.n ?? 0}`} aria-label={`Kode ICD-9 CM untuk ${name}`} className="grid min-w-0 gap-4">
          <Hidden ctx={ctx} cabang={cabang} />{key}<input type="hidden" name="item" value={item} />
          <Field label="Kode ICD-9 CM">{(c) => <FormInput {...c} lock="decimal" name="code" required pattern="[0-9]{2}(\.[0-9]{1,2})?" defaultValue={s.values?.code ?? map?.code ?? ""} placeholder="Contoh: 86.3" />}</Field>
          <Field label="Nama tindakan ICD-9 CM">{(c) => <input {...c} name="display" required minLength={2} maxLength={200} defaultValue={s.values?.display ?? map?.display ?? ""} placeholder="Nama resmi dalam bahasa Inggris" className={input} />}</Field>
          {fresh && <FormNotice answer={s} />}
          <SheetButtons save="Simpan Kode" />
        </form>
      )}
    </FormSheet>
  );
}

// Branch credentials (owner / Admin Pusat). The secret is typed, sent once, sealed on the server and never shown again.
export function CredentialForm({ ctx, cabang, environment }: Base & { environment: string }) {
  const [s, act] = useActionState<SatusehatState, FormData>(credentialAction, {});
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Kredensial cabang" className="grid min-w-0 gap-4" autoComplete="off">
      <Hidden ctx={ctx} cabang={cabang} /><Key /><input type="hidden" name="environment" value={environment} />
      <div className="grid min-w-0 items-start gap-4 min-[820px]:grid-cols-3">
        <Field label="ID organisasi">{(c) => <FormInput {...c} lock="code" name="organization" required pattern="[A-Za-z0-9\-]{3,64}" defaultValue={s.values?.organization ?? ""} placeholder="Contoh: 10000123" />}</Field>
        <Field label="Client ID">{(c) => <input {...c} name="client" required minLength={3} maxLength={200} defaultValue={s.values?.client ?? ""} placeholder="Dari portal" className={input} />}</Field>
        <Field label="Client secret">{(c) => <input {...c} name="secret" type="password" required minLength={8} maxLength={500} placeholder="Dari portal" autoComplete="new-password" className={input} />}</Field>
      </div>
      <FormNotice answer={s} />
      <FormFoot note="Salin ketiganya dari portal SATUSEHAT. Client secret disimpan terkunci dan tidak ditampilkan lagi. Kredensial lama otomatis diganti.">
        <SubmitButton>Simpan Kredensial</SubmitButton>
      </FormFoot>
    </form>
  );
}

export function RevokeForm({ ctx, cabang, credential }: Base & { credential: string }) {
  const [s, act] = useActionState<SatusehatState, FormData>(revokeAction, {});
  return (
    <form action={act} key={`v${credential}${s.n ?? 0}`} aria-label="Cabut kredensial" className="grid min-w-0 gap-2">
      <Hidden ctx={ctx} cabang={cabang} /><input type="hidden" name="credential" value={credential} />
      {/* required: the browser says why the button does nothing yet, instead of a button that is dead without a reason */}
      <label className="inline-flex min-h-[var(--target)] items-center gap-2 text-sm"><input type="checkbox" required className="shrink-0" />Saya paham data cabang ini berhenti dikirim sampai kredensial baru disimpan</label>
      <FormNotice answer={s} />
      <SubmitButton variant="destructive" pendingLabel="Mencabut…" className="justify-self-start">Cabut Kredensial</SubmitButton>
    </form>
  );
}
