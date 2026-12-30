"use client";
// Forms of Racik Persediaan (GF-10): the owner's switch, the formula, release and withdrawal, and one making.
import { FlaskConical, Power } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormColumns, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Notice } from "../../../../components/ui/notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { formatQtyId } from "../../../../modules/import/sheet";
import type { Formula, FormulaOptions } from "../../../../modules/inventory/making";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { FORM_LABEL, STORE_LABEL } from "../../apotek/labels";
import { useTyped } from "../../keluhan/typed";
import { FORM, FormEnd, stay } from "../../pembelian/form-parts";
import type { GoodsState } from "../run";
import { formulaAction, makeAction, releaseAction, switchAction, withdrawAction } from "./actions";
import { FORMS, MAX_LINES } from "./labels";

const check = "flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm";
const box = "size-5 shrink-0 accent-primary";

export function SwitchSheet({ ctx, on }: { ctx: RenderedContext; on: boolean }) {
  const { s, act, typed } = useTyped<GoodsState>(switchAction);
  const label = on ? "Matikan Racik Persediaan" : "Nyalakan Racik Persediaan";
  return (
    <FormSheet label={label} button={on ? "Matikan" : "Nyalakan"} buttonLabel={label} icon={<Power aria-hidden="true" />} prominent={!on} answer={s}
      note={on ? "Tidak ada racikan baru yang bisa dibuat. Yang sudah ada tetap bisa diserahkan dan dipakai." : "Apoteker bisa membuat persediaan racikan dari formula yang dirilis, untuk resep dan ruang tindakan."}>{(key, fresh) => (
      <form action={act} aria-label={label} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="on" value={on ? "tidak" : "ya"} />
        {!on && <label className={check}><input type="checkbox" name="ready" className={box} /><span className="min-w-0">Izin klinik mencakup membuat racikan untuk persediaan, dan ada apoteker yang bertanggung jawab.</span></label>}
        <Field label="Catatan" optional error={s.fields?.note}>{(c) => <input {...c} name="note" maxLength={300} defaultValue={typed("note")} placeholder={on ? "Contoh: menunggu apoteker pengganti" : "Contoh: nomor izin apotek"} className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save={on ? "Matikan" : "Nyalakan"} />
      </form>
    )}</FormSheet>
  );
}

type Row = { id: string; q: string };
type Other = { n: number; name: string; unit: string; q: string };
export function FormulaForm({ ctx, options, start, item: first, id, back }: { ctx: RenderedContext; options: FormulaOptions; /** what the draft or the released version says */ start: Formula | null; item?: string; id: string | null; back: string }) {
  const [s, act] = useActionState<GoodsState, FormData>(formulaAction, {});
  const items = new Map(options.items.map((i) => [i.stock_item_id, i]));
  const [item, setItem] = useState(start?.item.stock_item_id ?? (options.results.some((r) => r.stock_item_id === first) ? first! : ""));
  const [form, setForm] = useState<string>(start?.form ?? ""), [days, setDays] = useState(start ? String(start.use_by_days) : ""), [storage, setStorage] = useState<string>(start?.storage ?? "ruang");
  const [made, setMade] = useState(start ? formatQtyId(start.yield) : ""), [reason, setReason] = useState(start?.use_by_reason ?? ""), [steps, setSteps] = useState(start?.steps ?? "");
  const [rows, setRows] = useState<Row[]>(() => (start?.ingredients ?? []).flatMap((i) => (i.item_id && items.has(i.item_id) ? [{ id: i.item_id, q: formatQtyId(i.quantity) }] : [])));
  const [others, setOthers] = useState<Other[]>(() => (start?.ingredients ?? []).filter((i) => !i.item_id).map((i, n) => ({ n, name: i.name, unit: i.unit, q: formatQtyId(i.quantity) })));
  const lost = (start?.ingredients ?? []).filter((i) => i.item_id && !items.has(i.item_id)).map((i) => i.name);
  const limit = options.forms.find((f) => f.form === form), unit = options.results.find((r) => r.stock_item_id === item)?.unit;
  const pick = (k: string) => { setForm(k); const f = options.forms.find((x) => x.form === k); if (f) setDays(String(f.proposal)); if (k === "cair") setStorage("dingin"); };
  const edit = (n: number, x: Partial<Other>) => setOthers((xs) => xs.map((o) => (o.n === n ? { ...o, ...x } : o)));
  const free = Array.from({ length: MAX_LINES }, (_, n) => n).find((n) => !others.some((o) => o.n === n));
  return (
    <form action={act} onReset={stay} aria-label="Formula racikan" noValidate className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />{id && <><input type="hidden" name="formula" value={id} /><input type="hidden" name="item" value={item} /></>}
      <FormColumns side={<FormGuide title="Setelah disimpan" items={["Formula masih draf. Periksa sekali lagi, lalu rilis.", "Formula yang sudah dirilis tidak bisa diubah. Perbaikannya menjadi versi baru.", "Racikan hanya diserahkan dengan resep atau dipakai di ruang tindakan, tidak dijual di Jual Cepat."]} />}>
        <FormSection title="Yang dibuat" stacked>
          <Field label="Racikan" help="Hanya barang bergolongan Racikan." error={s.fields?.item}>{(c) => (
            <FormCombobox {...c} name={id ? undefined : "item"} disabled={!!id} value={item} onChange={(e) => setItem(e.target.value)} searchPlaceholder="Cari racikan…">
              <option value="">Pilih racikan</option>
              {options.results.map((r) => <option key={r.stock_item_id} value={r.stock_item_id} disabled={!id && !!r.draft}>{`${r.name} (${r.unit})${!id && r.draft ? ", sudah ada draf" : ""}`}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label={`Jumlah jadi${unit ? ` (${unit})` : ""}`} help="Hasil dari bahan di bawah. Jumlah lain dihitung dari sini." error={s.fields?.yield}>{(c) => <FormInput {...c} name="yield" lock="none" inputMode="decimal" value={made} onChange={(e) => setMade(e.target.value)} placeholder="Contoh: 10" />}</Field>
        </FormSection>
        <FormSection title="Bahan" stacked description="Bahan dari stok berkurang saat racikan dibuat, yang paling cepat kedaluwarsa lebih dulu.">
          {lost.length > 0 && <p role="alert" className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">{`Tidak ikut karena sudah dinonaktifkan atau tidak boleh menjadi bahan: ${lost.join(", ")}.`}</p>}
          {rows.map((r) => (
            <div key={r.id} className="flex min-w-0 flex-wrap items-end gap-2">
              <div className="min-w-0 flex-[1_1_14rem]"><Field label={`${items.get(r.id)!.name} (${items.get(r.id)!.unit})`}>{(c) => <FormInput {...c} name={`q:${r.id}`} lock="none" inputMode="decimal" value={r.q} onChange={(e) => setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, q: e.target.value } : x)))} placeholder="Jumlah" />}</Field></div>
              <Button type="button" variant="ghost" aria-label={`Hapus ${items.get(r.id)!.name}`} onClick={() => setRows((xs) => xs.filter((x) => x.id !== r.id))}>Hapus</Button>
            </div>
          ))}
          {others.map((o) => (
            <div key={`o${o.n}`} role="group" aria-label={`Bahan lain ${o.name || o.n + 1}`} className="flex min-w-0 flex-wrap items-end gap-2">
              <div className="min-w-0 flex-[2_1_12rem]"><Field label="Bahan lain">{(c) => <FormInput {...c} name={`name:${o.n}`} lock="none" maxLength={120} value={o.name} onChange={(e) => edit(o.n, { name: e.target.value })} placeholder="Contoh: Air suling" />}</Field></div>
              <div className="min-w-0 flex-[1_1_6rem]"><Field label="Satuan">{(c) => <FormInput {...c} name={`unit:${o.n}`} lock="none" maxLength={20} value={o.unit} onChange={(e) => edit(o.n, { unit: e.target.value })} placeholder="ml" />}</Field></div>
              <div className="min-w-0 flex-[1_1_6rem]"><Field label="Jumlah">{(c) => <FormInput {...c} name={`more:${o.n}`} lock="none" inputMode="decimal" value={o.q} onChange={(e) => edit(o.n, { q: e.target.value })} placeholder="10" />}</Field></div>
              <Button type="button" variant="ghost" aria-label={`Hapus bahan lain ${o.name || o.n + 1}`} onClick={() => setOthers((xs) => xs.filter((x) => x.n !== o.n))}>Hapus</Button>
            </div>
          ))}
          {rows.length + others.length < MAX_LINES && <Field label="Tambah bahan dari stok">{(c) => (
            <FormCombobox {...c} value="" onChange={(e) => { const v = e.target.value; if (v) setRows((xs) => [...xs, { id: v, q: "" }]); }} searchPlaceholder="Cari bahan…">
              <option value="">Pilih bahan</option>
              {options.items.filter((i) => i.stock_item_id !== item && !rows.some((r) => r.id === i.stock_item_id)).map((i) => <option key={i.stock_item_id} value={i.stock_item_id}>{`${i.name} (${i.unit})`}</option>)}
            </FormCombobox>
          )}</Field>}
          {rows.length + others.length < MAX_LINES && free !== undefined && <Button type="button" variant="outline" className="justify-self-start" onClick={() => setOthers((xs) => [...xs, { n: free, name: "", unit: "", q: "" }])}>Tambah Bahan Lain</Button>}
        </FormSection>
        <FormSection title="Cara membuat dan menyimpan" stacked>
          <Field label="Bentuk sediaan" error={s.fields?.form}>{(c) => (
            <FormSelect {...c} name="form" value={form} onValueChange={pick}><option value="" disabled>Pilih bentuk</option>{FORMS.map((k) => <option key={k} value={k}>{FORM_LABEL[k]}</option>)}</FormSelect>
          )}</Field>
          <Field label="Batas pakai (hari)" error={s.fields?.days} help={limit ? `Usulan ${limit.proposal} hari, paling lama ${limit.maximum} hari. Tidak pernah melewati kedaluwarsa bahannya.` : "Terisi setelah bentuk sediaan dipilih."}>{(c) => <FormInput {...c} name="days" lock="none" inputMode="numeric" maxLength={3} value={days} onChange={(e) => setDays(e.target.value)} />}</Field>
          {limit && Number(days) > limit.proposal && <Field label="Alasan lebih lama dari usulan" error={s.fields?.reason}>{(c) => <FormInput {...c} name="reason" lock="none" required minLength={3} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: stabil menurut lembar data pabrik" />}</Field>}
          <Field label="Cara simpan" error={s.fields?.storage}>{(c) => <FormSelect {...c} name="storage" required value={storage} onValueChange={setStorage}>{(["ruang", "sejuk", "dingin"] as const).map((k) => <option key={k} value={k}>{STORE_LABEL[k]}</option>)}</FormSelect>}</Field>
          <Field label="Langkah pembuatan" error={s.fields?.steps}>{(c) => <textarea {...c} name="steps" required rows={6} maxLength={4000} value={steps} onChange={(e) => setSteps(e.target.value)} placeholder="Satu langkah per baris" className={FIELD_INPUT} />}</Field>
        </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={back}><SubmitButton pendingLabel="Menyimpan…">Simpan Draf</SubmitButton></FormEnd>
    </form>
  );
}

export function ReleaseForm({ ctx, formula, replaces }: { ctx: RenderedContext; formula: string; replaces: number | null }) {
  const [s, act] = useActionState<GoodsState, FormData>(releaseAction, {});
  return (
    <form action={act} aria-label="Rilis formula" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="formula" value={formula} />
      <p className="m-0 max-w-[65ch] text-sm text-muted-foreground">{replaces ? `Versi ${replaces} berhenti dipakai begitu versi ini dirilis.` : "Setelah dirilis, isinya tidak bisa diubah lagi."}</p>
      <FormNotice answer={s} />
      <SubmitButton className="justify-self-start" pendingLabel="Merilis…">Rilis Formula</SubmitButton>
    </form>
  );
}
export function WithdrawSheet({ ctx, formula, draft }: { ctx: RenderedContext; formula: string; draft: boolean }) {
  const { s, act, typed } = useTyped<GoodsState>(withdrawAction);
  const label = draft ? "Batalkan Draf" : "Tarik Formula";
  return (
    <FormSheet label={label} answer={s} note={draft ? "Draf ini tidak dipakai lagi." : "Tidak ada lagi yang dibuat dari formula ini. Racikan yang sudah jadi tetap di stok."}>{(key, fresh) => (
      <form action={act} aria-label={label} noValidate className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="formula" value={formula} />
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} defaultValue={typed("reason")} placeholder="Contoh: bahan dasarnya tidak dibeli lagi" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}<SheetButtons save={label} />
      </form>
    )}</FormSheet>
  );
}

/** `quantity` as the plan above it was counted; another amount is counted first. `warn`: more than a week of use. */
export function MakeForm({ ctx, formula, quantity, unit, depots, warn, back }: { ctx: RenderedContext; formula: string; quantity: string; unit: string; depots: { id: string; name: string }[]; warn: string | null; back: string }) {
  const [s, act] = useActionState<GoodsState, FormData>(makeAction, {});
  const [depot, setDepot] = useState(depots[0]?.id ?? ""), [made, setMade] = useState(formatQtyId(quantity));
  return (
    <form action={act} onReset={stay} aria-label="Buat racikan" noValidate className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="formula" value={formula} /><input type="hidden" name="quantity" value={formatQtyId(quantity)} />
      <FormSection title="Hasil" stacked description="Bahan berkurang untuk jumlah yang direncanakan. Yang tumpah atau tertinggal di alat cukup terlihat dari jumlah jadinya.">
        <Field label="Bahan diambil dari" error={s.fields?.depot}>{(c) => <FormSelect {...c} name="depot" required value={depot} onValueChange={setDepot}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>}</Field>
        <Field label={`Benar-benar jadi (${unit})`} error={s.fields?.made}>{(c) => <FormInput {...c} name="made" lock="none" inputMode="decimal" value={made} onChange={(e) => setMade(e.target.value)} />}</Field>
        {warn && (
          <Notice tone="todo">
            <div className="grid min-w-0 gap-1 font-normal text-foreground">
              <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{warn}</p>
              <label className={check}><input type="checkbox" name="over_week" className={box} /><span className="min-w-0">Tetap buat sebanyak ini</span></label>
            </div>
          </Notice>
        )}
      </FormSection>
      <FormEnd answer={s} back={back}><SubmitButton pendingLabel="Mencatat…"><FlaskConical aria-hidden="true" /> Catat Racikan</SubmitButton></FormEnd>
    </form>
  );
}
