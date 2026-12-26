"use client";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { CopyText } from "../../../../components/ui/copy-text";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { KIND_LABEL, type KeyKind, SCOPE_LABEL, SCOPES } from "../../../../modules/public-api/labels";
import { ConfirmSubmit } from "../../kasir/confirm";
import { type KeyState, makeKeyAction, withdrawKeyAction } from "./actions";

const keepTyped = (e: React.FormEvent<HTMLFormElement>) => e.preventDefault();
const KIND_HELP: Record<KeyKind, string> = {
  browser: "Dipasang di kode halaman. Hanya membaca, dan hanya jalan dari alamat yang Anda tulis.",
  server: "Disimpan pembuat situs di servernya. Diperlukan untuk membuat janji, dan tidak boleh ada di halaman web.",
};

export function MakeKeyForm({ ctx, until, max, min }: { ctx: RenderedContext; until: string; max: string; min: string }) {
  const [state, action] = useActionState<KeyState, FormData>(makeKeyAction, {});
  const [kind, setKind] = useState<KeyKind>("browser");
  const [scopes, setScopes] = useState<readonly string[]>(["site:read", "slots:read"]);
  const id = useId();
  return (
    <form key={state.secret ? state.n : 0} action={action} onReset={keepTyped} aria-label="Buat kunci akses" className="grid min-w-0">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <FormSection title="Buat kunci akses" description="Satu kunci untuk satu situs. Kunci hanya tampil sekali, setelah itu tidak bisa dilihat lagi."
        foot={(
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            {state.secret && (
              <div data-secret className="grid min-w-0 gap-2">
                <p className="m-0 rounded-md border border-border bg-background p-3 font-mono text-sm [overflow-wrap:anywhere]">{state.secret}</p>
                <CopyText text={state.secret} name="Kunci akses" label="Salin Kunci" />
              </div>
            )}
            <FormFoot><SubmitButton pendingLabel="Membuat…">Buat Kunci</SubmitButton></FormFoot>
          </div>
        )}>
        <Field label="Nama kunci" help="Supaya Anda tahu kunci mana yang dicabut nanti.">{(c) => <input {...c} name="name" minLength={3} maxLength={60} required placeholder="Contoh: Situs utama" className={FIELD_INPUT} />}</Field>
        <FormRow label="Dipakai di">
          <div role="radiogroup" aria-label="Dipakai di" className="grid min-w-0 gap-3">
            {(["browser", "server"] as const).map((k) => (
              <label key={k} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-2.5 text-sm">
                <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => { setKind(k); if (k === "browser") setScopes((s) => s.filter((x) => x !== "bookings:write")); }} className="mt-0.5 size-4 shrink-0 accent-[var(--tint)]" />
                <span className="grid min-w-0 gap-0.5"><span className="font-medium">{KIND_LABEL[k]}</span><span className={FIELD_HINT}>{KIND_HELP[k]}</span></span>
              </label>
            ))}
          </div>
        </FormRow>
        <FormRow label="Izin">
          <div role="group" aria-label="Izin" className="grid min-w-0">
            {SCOPES.filter((s) => kind === "server" || s !== "bookings:write").map((s) => (
              <label key={s} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2.5 text-sm">
                <input type="checkbox" name="scope" value={s} checked={scopes.includes(s)} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} className="size-4 shrink-0 accent-[var(--tint)]" />
                {SCOPE_LABEL[s]}
              </label>
            ))}
          </div>
        </FormRow>
        <Field label="Alamat situs" help="Satu alamat per baris, paling banyak lima. Hanya alamat https.">
          {(c) => <textarea {...c} name="origins" rows={2} required maxLength={600} placeholder="https://www.klinikanda.co.id" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={FIELD_TEXTAREA} />}
        </Field>
        <Field label="Berlaku sampai" help="Paling lama satu tahun.">{(c) => <FormDatePicker {...c} name="until" defaultValue={until} min={min} max={max} required />}</Field>
        <Field label="Kode autentikator" help="6 angka dari aplikasi autentikator. Boleh kosong bila baru saja diisi dalam 5 menit terakhir.">
          {(c) => <FormInput {...c} id={c.id ?? id} name="totp_code" lock="digitCode" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code" placeholder="6 angka" className="max-w-[12rem] tabular-nums" />}
        </Field>
      </FormSection>
    </form>
  );
}

export function WithdrawKey({ ctx, id, name }: { ctx: RenderedContext; id: string; name: string }) {
  const [state, action, pending] = useActionState<KeyState, FormData>(withdrawKeyAction, {});
  return (
    <form action={action} className="grid min-w-0 gap-2 has-[[data-slot^=form-]]:basis-full">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="id" value={id} />
      <ConfirmSubmit label="Cabut Kunci" ariaLabel={`Cabut kunci ${name}`} pending={pending} ask={`Cabut kunci ${name}? Situs yang memakainya langsung berhenti membaca data klinik.`} />
      <FormNotice answer={state} />
    </form>
  );
}
