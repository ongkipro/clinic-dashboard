"use client";
// The form of Jarak Perawatan: every field starts with what is in force, or empty; the suggestion stands beside it. What was typed survives a refusal.
import Link from "next/link";
import { useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../../components/ui/form-styles";
import { BlockedState } from "../../../../../components/ui/states";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { IntervalRule } from "../../../../../modules/treatment/intervals";
import { useTyped } from "../../../keluhan/typed";
import type { PaperState } from "../../../pelimpahan/run";
import { intervalAction } from "./actions";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
const two = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[36em]:grid-cols-2";

export function IntervalForm({ ctx, item, today, newest, seen, suggestions, licensed, back }: {
  ctx: RenderedContext; item: string; today: string; newest: IntervalRule | null; seen: string; suggestions: readonly string[]; licensed: boolean; back: string;
}) {
  const { s, act, typed } = useTyped<PaperState>(intervalAction);
  const m = (i: number) => newest?.moments[i];
  return (
    <form action={act} aria-label="Konfirmasi jarak perawatan" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <input type="hidden" name="item" value={item} /><input type="hidden" name="seen" value={seen} />
      <FormColumns side={<FormGuide title="Cara angka ini dipakai" items={[
        "Jarak dihitung dari perawatan terakhir layanan ini, di cabang mana pun. Terlalu cepat hanya memberi peringatan.",
        "Telepon muncul di Telepon Pasien, kontrol memberi pasien kontrol gratis.",
        "Tagihan yang sudah dibuat tetap memakai angka lama. Sesi paket memakai angka pada hari sesinya dikerjakan.",
      ]} />}>
      <FormSection title="Jarak minimal">
        {suggestions.length > 0 && (
          <div className="grid min-w-0 gap-1 text-sm text-muted-foreground">
            <p className="m-0 font-medium text-foreground">Usulan dari hasil riset, belum berlaku</p>
            {suggestions.map((x) => <p key={x} className="m-0 [overflow-wrap:anywhere]">{x}</p>)}
          </div>
        )}
        <Field label="Jarak minimal (hari)" help="Kosongkan bila tidak ada.">{(c) => <input {...c} name="min_days" placeholder="Contoh: 28" inputMode="numeric" maxLength={3} defaultValue={typed("min_days", newest?.min_days ? String(newest.min_days) : "")} className={FIELD_INPUT} />}</Field>
      </FormSection>
      <FormSection title="Tindak lanjut" description="Paling banyak tiga.">
        {[0, 1, 2].map((i) => (
          <div key={i} className="@container min-w-0">
            <div className={two}>
              <Field label={`Hari ke- (tindak lanjut ${i + 1})`}>{(c) => <input {...c} name={`day${i + 1}`} placeholder="Contoh: 14" inputMode="numeric" maxLength={3} defaultValue={typed(`day${i + 1}`, m(i) ? String(m(i)!.day) : "")} className={FIELD_INPUT} />}</Field>
              <Field label={`Cara (tindak lanjut ${i + 1})`}>{(c) => (
                <FormSelect {...c} name={`by${i + 1}`} defaultValue={typed(`by${i + 1}`, m(i)?.by ?? "")}>
                  <option value="">Tidak ada</option>
                  <option value="telepon">Telepon</option>
                  <option value="kontrol">Kontrol</option>
                </FormSelect>
              )}</Field>
            </div>
          </div>
        ))}
      </FormSection>
      <FormSection title="Konfirmasi">
        <Field label="Sumber" help="Manual alat, brosur produk, atau pedoman yang Anda pakai.">{(c) => <input {...c} name="source" maxLength={300} defaultValue={typed("source", newest?.source ?? "")} placeholder="Contoh: Manual alat laser, halaman 24" className={FIELD_INPUT} />}</Field>
        <Field label="Berlaku mulai">{(c) => <FormDatePicker {...c} name="from" required min={today} defaultValue={typed("from", today)} />}</Field>
        <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-start gap-2.5 text-sm">
          <input type="checkbox" name="agree" required className="mt-0.5 size-5 shrink-0 accent-primary" />
          <span className="min-w-0">Saya sebagai dokter penanggung jawab mengonfirmasi angka ini untuk cabang ini. Dokter di cabang lain diberi tahu dan memakainya setelah menyetujui.</span>
        </label>
      </FormSection>
      </FormColumns>
      {!licensed && <BlockedState reason="Angka klinis dikonfirmasi oleh dokter dengan STR dan SIP yang berlaku" unblock="Minta Owner atau Admin Pusat mencatat STR dan SIP Anda di Staf & Peran" />}
      <FormNotice answer={s} />
      <FormFoot>
        <Button asChild variant="ghost"><Link href={back}>{s.ok ? "Kembali ke Layanan" : "Batal"}</Link></Button>
        <SubmitButton pendingLabel="Menyimpan…" aria-disabled={!licensed}>Konfirmasi Angka</SubmitButton>
      </FormFoot>
    </form>
  );
}
