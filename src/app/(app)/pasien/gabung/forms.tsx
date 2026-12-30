"use client";
// Gabung Data Ganda forms (PR-85; HYG-NAV-2): search a patient for side A or B (POST; the result links set ?a= / ?b=, ids only), the
// merge form (survivor and duplicate chosen explicitly, reason required). The undo is the page batal/[id]. Each form posts
// its rendered context and a per-mount idempotency key.
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { findAction, type FindState, mergeAction, type MergeState } from "./actions";
import { useFocusBack } from "../_components/focus";
import { REASON_MAX, REASON_MIN } from "./model";
import { FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SearchInput } from "../../../../components/ui/search-input";
import { Key } from "../../../../components/ui/form-key";

const muted = "m-0 max-w-[70ch] text-sm text-muted-foreground";

export function Find({ ctx, side, other }: { ctx: RenderedContext; side: "a" | "b"; other: string | null }) {
  const [s, act, pending] = useActionState<FindState, FormData>(findAction, {});
  const id = useId();
  const box = useFocusBack(s.n ?? 0);
  const pick = (pid: string) => `/pasien/gabung?${new URLSearchParams({ [side]: pid, ...(other ? { [side === "a" ? "b" : "a"]: other } : {}) })}`;
  return (
    <div ref={box} className="grid min-w-0 gap-2">
      <form action={act} key={`f${s.n ?? 0}`} role="search" className="flex min-w-0 flex-wrap gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className="w-full text-sm font-medium text-foreground">Cari pasien {side.toUpperCase()}</label>
        <SearchInput data-focus id={id} name="q" defaultValue={s.q ?? ""} wrapperClassName="flex-[1_1_9rem]" placeholder="Nama, No. RM atau nomor HP" autoComplete="off" />
        <Button type="submit" variant="outline" aria-disabled={pending}>Cari</Button>
      </form>
      <FormNotice answer={s} />
      {s.rows && (s.rows.length === 0 ? <p className={muted}>Tidak ada pasien yang cocok.</p> : (
        <RowList label={`Hasil pencarian ${side.toUpperCase()}`}>
          {s.rows.map((r) => (
            <li key={r.id} className="min-w-0 px-[16px] py-2 hover:bg-accent">
              <PersonCell name={r.fullName} href={pick(r.id)} detail={`${r.mrn} · lahir ${r.birthYear}${r.maskedPhone ? ` · ${r.maskedPhone}` : ""}`} />
            </li>
          ))}
        </RowList>
      ))}
    </div>
  );
}

export function MergeForm({ ctx, a, b }: { ctx: RenderedContext; a: { id: string; label: string; detail: string }; b: { id: string; label: string; detail: string } }) {
  const [s, act, pending] = useActionState<MergeState, FormData>(mergeAction, {});
  const box = useFocusBack(s.n ?? 0);
  return (
    <form ref={box} tabIndex={-1} action={act} key={`m${s.n ?? 0}`} aria-label="Gabungkan data pasien">
      <ContextFields ctx={ctx} /><Key />
      {/* The duplicate is the side not kept: the action derives it from the pair (model.pairToMerge). */}
      <input type="hidden" name="pair_a" value={a.id} /><input type="hidden" name="pair_b" value={b.id} />
      <FormSection title="Gabungkan data" description="Pilih data yang tetap dipakai. Membuka data yang satu lagi akan mengarah ke data ini."
        foot={<FormFoot><Button type="submit" aria-disabled={pending}>Gabungkan</Button></FormFoot>}>
        <FormRow label="Data yang dipertahankan">
          <fieldset aria-label="Data yang dipertahankan" className="m-0 grid min-w-0 gap-2 border-0 p-0">
            {/* No choice is made for the person: which record stays is theirs to say (N7). */}
            {[a, b].map((x) => (
              <label key={x.id} className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 text-sm">
                <input type="radio" name="survivor" value={x.id} defaultChecked={s.survivor === x.id} className="size-4 shrink-0 accent-primary" required />
                <span className="grid min-w-0 [overflow-wrap:anywhere]"><span>{x.label}</span><span className="text-xs text-muted-foreground">{x.detail}</span></span>
              </label>
            ))}
          </fieldset>
        </FormRow>
        <Field label="Alasan penggabungan">{(c) => <textarea {...c} name="reason" required minLength={REASON_MIN} maxLength={REASON_MAX} rows={3} defaultValue={s.reason ?? ""} placeholder="Tulis alasan penggabungan data ganda" className={FIELD_TEXTAREA} />}</Field>
        {s.error && <div><FormNotice answer={s} /></div>}
        {s.look && (
          <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" name="seen" value={s.look.of} className="size-4 shrink-0 accent-primary" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{s.look.packages ? "Saya sudah memeriksa: keduanya orang yang sama, termasuk paketnya" : "Saya sudah memeriksa: keduanya orang yang sama"}</span>
          </label>
        )}
      </FormSection>
    </form>
  );
}
