"use client";
// The parts of a setting's row in Pengaturan that act (19 §2.17): the value with Ubah at its right; Ubah puts a form generated from the
// value spec in its place, as the fields of Volum's settings page: the bounds under each field, the default and where it comes from, and
// Kembalikan ke default. Tarik Usulan withdraws a waiting draft. A link to another page asks first while a form has unsaved edits.
import { ContextFields } from "../../../components/context-fields";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type RefObject, useActionState, useEffect, useId, useRef, useState } from "react";
import { FormFoot } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { Spec, Value } from "../../../modules/settings/spec";
import { type SaveState, saveAction, taxProfileAction, withdrawAction } from "./actions";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormTimePicker } from "../../../components/ui/form-time";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { Field } from "../../../components/ui/field";
import { useTrackUnsaved } from "../../../components/ui/unsaved";

const input = FIELD_INPUT;

type Prev = Record<string, string[]> | undefined;
const pick = (prev: Prev, n: string, fallback: string) => prev?.[n]?.[0] ?? fallback;

// The bound beside a field, in words; a choice shows its options, so it needs none.
function boundOf(s: Spec): string | undefined {
  switch (s.t) {
    case "int": return `Boleh ${s.min} sampai ${s.max}`; // its unit stands beside the field
    case "rupiah": return s.max !== undefined ? `Paling banyak Rp${s.max.toLocaleString("id-ID")}` : s.min > 0 ? "Harus lebih dari Rp0" : undefined;
    case "time": return `Antara pukul ${s.min} dan ${s.max}`;
    case "text": return s.hint;
    case "accent": return "Kode warna, contoh #0A6E86. Pilih warna yang cukup gelap agar tulisan putih di atasnya terbaca.";
    case "list": {
      if (s.of.t === "enum") return s.max >= s.of.of.length ? "Pilih minimal satu" : `Pilih ${s.min} sampai ${s.max}`;
      return `Isi ${s.min} sampai ${s.max} angka, masing-masing ${boundOf(s.of)?.replace("Boleh ", "")}${s.of.t === "int" ? ` ${s.of.unit}` : ""}${s.desc ? ", mulai dari yang terbesar" : ""}`;
    }
    default: return undefined;
  }
}
// A number and its unit on one line; a long unit goes under the field when the two do not fit (200% text on a phone).
const WITH_UNIT = "flex min-w-0 flex-wrap items-center gap-2";
const BESIDE_UNIT = "w-28 flex-none"; // one width, whatever the length of the unit
const UNIT = "max-w-full text-sm text-muted-foreground [overflow-wrap:anywhere]";
const BOUND = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

// Form fields for a value of spec s (names follow fromForm in spec.ts).
// spoken: the name is already on screen (the row's title, or the switch above); the field keeps this one for screen readers.
function ValueField({ s, name, label, value, prev, spoken }: { s: Spec; name: string; label: string; value: Value; prev: Prev; spoken?: string }) {
  const caption = spoken ? <span className="sr-only">{spoken}</span> : label;
  const bare = spoken ? "-mt-2" : undefined; // no line for a name that is only read aloud
  const legend = spoken ? "sr-only" : "mb-1 text-sm font-medium";
  switch (s.t) {
    case "int":
    case "rupiah":
      return (
        <Field label={caption} help={boundOf(s)} className={bare}>
          {(c) => {
            const stored = pick(prev, name, value === null ? "" : String(value));
            // The amount with its dots stands under the field (preview), so 10000000 is not misread.
            if (s.t === "rupiah") {
              return (
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 [&>p]:col-start-2">
                  <span aria-hidden="true" className={UNIT}>Rp</span>
                  <FormInput {...c} lock="rupiah" preview="rupiah" name={name} defaultValue={stored} placeholder="Contoh: 100.000" />
                </div>
              );
            }
            return (
              <div className={WITH_UNIT}>
                <FormInput {...c} className={BESIDE_UNIT} lock="digits" name={name} defaultValue={stored} placeholder="Masukkan angka" aria-describedby={[s.unit && `${c.id}-u`, c["aria-describedby"]].filter(Boolean).join(" ") || undefined} />
                {s.unit && <span id={`${c.id}-u`} className={UNIT}>{s.unit}</span>}
              </div>
            );
          }}
        </Field>
      );
    case "bool":
      return (
        <label className="flex min-h-[var(--target)] items-center gap-3">
          <input type="hidden" name={name} value="0" />
          <input type="checkbox" name={name} value="1" className="size-5 shrink-0" defaultChecked={prev ? (prev[name] ?? []).includes("1") : Boolean(value)} />
          <span className="text-sm font-medium">{label}</span>
        </label>
      );
    case "enum":
      return (
        <Field label={caption} className={bare}>
          {(c) => (
            <FormSelect {...c} name={name} defaultValue={pick(prev, name, String(value ?? ""))}>
              {s.of.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
            </FormSelect>
          )}
        </Field>
      );
    case "time":
      return (
        <Field label={caption} help={boundOf(s)} className={bare}>
          {(c) => <FormTimePicker {...c} name={name} min={s.min} max={s.max} defaultValue={pick(prev, name, String(value ?? ""))} />}
        </Field>
      );
    case "text":
    case "accent":
      return (
        <Field label={caption} help={boundOf(s)} className={bare}>
          {(c) => <FormInput {...c} lock={s.t === "accent" ? "hex" : "none"} name={name} defaultValue={pick(prev, name, String(value ?? ""))} maxLength={s.t === "text" ? s.max : 7} placeholder={s.t === "accent" ? "#0A6E86" : `Masukkan ${label.toLowerCase()}`} autoComplete="off" />}
        </Field>
      );
    case "obj":
      return (
        <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
          <legend className="sr-only">{label}</legend>
          {s.f.map((f) => <ValueField key={f.k} s={f.s} name={`${name}.${f.k}`} label={f.l} value={(value as Record<string, Value> | null)?.[f.k] ?? null} prev={prev} />)}
        </fieldset>
      );
    case "list":
      if (s.of.t === "enum") {
        const chosen = prev ? (prev[name] ?? []) : ((value as string[] | null) ?? []);
        return (
          <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
            <legend className={legend}>{label}</legend>
            <p className={BOUND}>{boundOf(s)}</p>
            {s.of.of.map((o) => (
              <label key={o.v} className="flex min-h-[var(--target)] items-center gap-3">
                <input type="checkbox" name={name} value={o.v} className="size-5 shrink-0" defaultChecked={chosen.includes(o.v)} />
                {o.l}
              </label>
            ))}
          </fieldset>
        );
      }
      return (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className={legend}>{label}</legend>
          <p className={BOUND}>{boundOf(s)}</p>
          {Array.from({ length: s.max }, (_, i) => {
            const v = prev ? (prev[name]?.[i] ?? "") : String((value as Value[] | null)?.[i] ?? "");
            return (
              <label key={i} className={WITH_UNIT}>
                <span className="sr-only">{`${label} ${i + 1}`}</span>
                <FormInput className={BESIDE_UNIT} lock="digits" name={name} defaultValue={v} placeholder="Masukkan angka" />
                <span className={UNIT}>{s.of.t === "int" ? s.of.unit : ""}</span>
              </label>
            );
          })}
        </fieldset>
      );
    case "opt": {
      const on = prev ? prev[`${name}.on`]?.[0] === "1" : value !== null;
      return <OptField s={s} name={name} label={label} value={value} prev={prev} initial={on} />;
    }
    case "oneof": {
      const cur = prev ? pick(prev, `${name}.k`, "") : ((value as { k?: string } | null)?.k ?? s.of[0].k);
      return <OneOfField s={s} name={name} label={label} legend={legend} value={value} prev={prev} initial={cur} />;
    }
  }
}

// defaultChecked, not checked: React resets the form after every answer, and a controlled box would go back to its first state while the
// field under it stays: a corrected DP minimum was then sent as "Tidak ditentukan" (tests/ui/form-reset-checked.test.ts).
function OptField({ s, name, label, value, prev, initial }: { s: Extract<Spec, { t: "opt" }>; name: string; label: string; value: Value; prev: Prev; initial: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <div className="grid min-w-0 gap-2">
      <label className="flex min-h-[var(--target)] items-center gap-3">
        <input type="checkbox" name={`${name}.on`} value="1" className="size-5 shrink-0" defaultChecked={on} onChange={(e) => setOn(e.target.checked)} />
        <span className="text-sm"><span className="font-medium">{label}</span>{!on && <span className="text-muted-foreground"> ({s.off})</span>}</span>
      </label>
      {on && <ValueField s={s.of} name={name} label={label} spoken={`Nilai ${label}`} value={value} prev={prev} />}
    </div>
  );
}

function OneOfField({ s, name, label, legend, value, prev, initial }: { s: Extract<Spec, { t: "oneof" }>; name: string; label: string; legend: string; value: Value; prev: Prev; initial: string }) {
  const [k, setK] = useState(initial);
  const c = s.of.find((o) => o.k === k);
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className={legend}>{label}</legend>
      {s.of.map((o) => (
        <label key={o.k} className="flex min-h-[var(--target)] items-center gap-3">
          <input type="radio" name={`${name}.k`} value={o.k} className="size-5 shrink-0" defaultChecked={k === o.k} onChange={() => setK(o.k)} />
          {o.l}
        </label>
      ))}
      {c?.s && <ValueField s={c.s} name={`${name}.v`} label={c.l} value={(value as { v?: Value } | null)?.v ?? null} prev={prev} />}
    </fieldset>
  );
}

// The right cell of a setting's row (group-view.tsx): the value and its button, or the open form.
const CELL = "flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2";
const READ = "grid min-w-0 flex-[1_1_10rem] content-start gap-1 text-sm";
const FORM = "grid min-w-0 content-start gap-4 outline-none";

// Ubah and its form replace each other, so the focus goes with them: into the form when it opens, back to the button when it closes.
function useSwapFocus(open: boolean) {
  const form = useRef<HTMLFormElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current !== open) (open ? form.current : button.current)?.focus();
    was.current = open;
  }, [open]);
  return [form, button] as const;
}

export function SettingEditor({
  settingKey, label, spec, value, branchId, draftMode, isDefault, first = isDefault, defaultText, source, ctx, notice = null, more = null, children,
}: {
  children: React.ReactNode; // the value in force, as the row shows it
  settingKey: string; label: string; spec: Spec; value: Value; branchId: string | null; ctx: RenderedContext;
  draftMode: string | null; // "Owner" when this role only proposes
  isDefault: boolean;
  first?: boolean; // never changed before at this level: only then is a reason suggested
  defaultText: string; // the default in words, and where it comes from
  source: string;
  more?: string | null; // the rest of a long note, read before the value is changed
  notice?: string | null; // a value nothing reads yet: said in the form and after saving, so "Disimpan." never implies an effect
}) {
  const [state, action] = useActionState<SaveState, FormData>(saveAction, {});
  const [open, setOpen] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  // After a successful save the form closes and the message stands under the row until the form is opened again; after a refusal it
  // stays open with the input kept.
  const [seen, setSeen] = useState(state);
  const [told, setTold] = useState<SaveState | null>(null);
  const now: SaveState = told === state ? {} : state; // Ubah and Kembalikan ke default start without the last answer and its input
  if (seen !== state) {
    setSeen(state);
    if (state.ok) {
      setOpen(false);
      setConfirmRestore(false);
    }
  }
  const [formRef, buttonRef] = useSwapFocus(open);
  const close = () => { setOpen(false); setConfirmRestore(false); };
  if (!open) {
    return (
      <div className={CELL}>
        <div className={READ}>
          {children}
          {now.ok && <FormNotice answer={now} className="mt-1" />}
          {now.ok && notice && <p className="m-0 text-sm text-[var(--warning)]">{notice}</p>}
        </div>
        <Button ref={buttonRef} type="button" variant="outline" size="sm" aria-label={`${draftMode ? "Usulkan perubahan" : "Ubah"} ${label}`} onClick={() => { setTold(state); setOpen(true); }}>
          {draftMode ? "Usulkan" : "Ubah"}
        </Button>
      </div>
    );
  }
  // The row's title names a value of one field; a switch and a group of fields keep their own names.
  const own = spec.t === "bool" || spec.t === "opt" || spec.t === "obj";
  return (
    <EditForm id={`${settingKey}-${branchId ?? ""}`} formRef={formRef} label={`Ubah ${label}`} action={action} answer={state}>
      <input type="hidden" name="key" value={settingKey} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="branch" value={branchId ?? ""} />
      <input type="hidden" name="intent" value={confirmRestore ? "restore" : "change"} />
      {confirmRestore ? (
        <p className="m-0 text-sm">
          {draftMode
            ? <>Usulkan <span className="font-semibold">{label}</span> kembali ke nilai bawaan ({defaultText})? Berlaku setelah disetujui {draftMode}.</>
            : <>Kembalikan <span className="font-semibold">{label}</span> ke nilai bawaan ({defaultText})? Berlaku sekarang, riwayat tetap tersimpan.</>}
        </p>
      ) : (
        <>
          {more && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{more}</p>}
          <ValueField s={spec} name="v" label={label} value={value} prev={now.values} spoken={own ? undefined : label} />
          <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Nilai bawaan: {defaultText}. {source}.</p>
          <Field label="Berlaku mulai" help="Kosongkan untuk berlaku sekarang, atau pilih tanggal mulai besok sampai setahun ke depan.">
            {(c) => <FormDatePicker {...c} name="effective" defaultValue={now.values?.effective?.[0] ?? ""} />}
          </Field>
        </>
      )}
      <Field label="Alasan">
        {(c) => <input {...c} className={input} name="reason" required minLength={3} maxLength={500} defaultValue={now.values?.reason?.[0] ?? (first && !confirmRestore ? FIRST_REASON : "")} placeholder="Tulis alasan perubahan" />}
      </Field>
      {notice && <p className="m-0 text-sm text-[var(--warning)]">{notice}</p>}
      {now.error && <FormNotice answer={now} />}
      <FormFoot note={draftMode && !confirmRestore ? `Usulan berlaku setelah disetujui ${draftMode}.` : undefined}>
        {!isDefault && !confirmRestore && <Button type="button" variant="ghost" onClick={() => { setTold(state); setConfirmRestore(true); formRef.current?.focus(); }}>Kembalikan ke default</Button>}
        <Button type="button" variant="outline" onClick={close}>Batal</Button>
        <SubmitButton>{draftMode ? "Kirim Usulan" : confirmRestore ? "Kembalikan ke default" : "Simpan"}</SubmitButton>
      </FormFoot>
    </EditForm>
  );
}

// Mounted only while it is open, so its unsaved edits are counted from the stored value each time.
function EditForm({ id, formRef, label, action, answer, children }: {
  id: string; formRef: RefObject<HTMLFormElement | null>; label: string; action: (f: FormData) => void; answer: SaveState; children: React.ReactNode;
}) {
  useTrackUnsaved(`pengaturan-${id}`, formRef, answer);
  return <form ref={formRef} tabIndex={-1} aria-label={label} action={action} className={FORM}>{children}</form>;
}

export function WithdrawDraft({ approvalId, group, ctx }: { approvalId: string; group: string; ctx: RenderedContext }) {
  const [state, action] = useActionState<SaveState, FormData>(withdrawAction, {});
  return (
    <form action={action} className="grid gap-1">
      <input type="hidden" name="approval" value={approvalId} />
      <ContextFields ctx={ctx} />
      <input type="hidden" name="group" value={group} />
      <SubmitButton variant="ghost" size="sm" className="-ml-3 justify-self-start" pendingLabel="Menarik…">Tarik Usulan</SubmitButton>
      <FormNotice answer={state} />
    </form>
  );
}

// DEC-138 (3) / SET-39: the owner's Profil Pajak over setTaxProfile (status PKP, its start date, NPWP, reason). One
// idempotency key per attempt; a new key after a successful save.
// `review`: the exempt services, shown once PKP is chosen (LEDGER-21).
const FIRST_REASON = "Pengisian awal"; // suggested for the first change of a setting, never for one put back to its default; the person may write another
export function TaxProfileForm({ isPkp, from, npwp, address = null, ctx, review, children }: { isPkp: boolean; from: string | null; npwp: string | null; address?: string | null; ctx: RenderedContext; review?: React.ReactNode; children: React.ReactNode }) {
  const [state, action] = useActionState<SaveState, FormData>(taxProfileAction, {});
  const [open, setOpen] = useState(false);
  const [k, setK] = useState(() => crypto.randomUUID());
  const [told, setTold] = useState<SaveState | null>(null);
  const [seen, setSeen] = useState(state);
  const now: SaveState = told === state ? {} : state; // Ubah starts without the last answer and its input
  const prev = now.values;
  const [pkp, setPkp] = useState(isPkp ? "1" : "0");
  if (seen !== state) {
    setSeen(state);
    if (state.ok) {
      setOpen(false);
      setK(crypto.randomUUID());
    }
  }
  const uid = useId();
  const [formRef, buttonRef] = useSwapFocus(open);
  if (!open) {
    return (
      <div className={CELL}>
        <div className={READ}>
          {children}
          {now.ok && <FormNotice answer={now} className="mt-1" />}
        </div>
        <Button ref={buttonRef} type="button" variant="outline" size="sm" aria-label="Ubah Profil Pajak" onClick={() => { setTold(state); setPkp(isPkp ? "1" : "0"); setOpen(true); }}>Ubah</Button>
      </div>
    );
  }
  return (
    <EditForm id="pajak" formRef={formRef} label="Ubah Profil Pajak" action={action} answer={state}>
      <input type="hidden" name="idem" value={k} />
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 content-start gap-2">
        <span id={`${uid}-pkp`} className="text-sm font-medium">Status</span>
        <FormSegmented
          name="pkp"
          aria-labelledby={`${uid}-pkp`}
          value={pkp}
          onValueChange={(v) => v && setPkp(v)}
          options={[{ value: "0", label: "Bukan PKP" }, { value: "1", label: "PKP" }]}
        />
      </div>
      {pkp === "1" && (
        <Field label="Berlaku sebagai PKP sejak" help="Setelah tagihan terakhir yang sudah terbit, paling lama setahun ke depan.">
          {(c) => <FormDatePicker {...c} name="from" required defaultValue={pick(prev, "from", from ?? "")} />}
        </Field>
      )}
      {pkp === "1" && review}
      <Field label="NPWP" help={pkp === "1" ? "Wajib untuk PKP." : "Boleh dikosongkan."}>
        {(c) => <FormInput {...c} lock="digitCode" name="npwp" inputMode="numeric" maxLength={16} defaultValue={pick(prev, "npwp", npwp ?? "")} placeholder="15 atau 16 angka" />}
      </Field>
      <Field label="Alamat terdaftar PT" help="Alamat PT seperti di Coretax, biasanya kantor pusat. Klinik PKP mencetaknya di struk dan tagihan bersama NPWP.">
        {(c) => <input {...c} className={input} name="tax_address" maxLength={300} defaultValue={pick(prev, "tax_address", address ?? "")} placeholder="Jalan, nomor, kota" />}
      </Field>
      <Field label="Alasan">
        {(c) => <input {...c} className={input} name="reason" required minLength={3} maxLength={500} defaultValue={pick(prev, "reason", !isPkp && !npwp ? FIRST_REASON : "")} placeholder="Tulis alasan perubahan profil pajak" />}
      </Field>
      {now.error && <FormNotice answer={now} />}
      <FormFoot>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
        <SubmitButton>Simpan</SubmitButton>
      </FormFoot>
    </EditForm>
  );
}
