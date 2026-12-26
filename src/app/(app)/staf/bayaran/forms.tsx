"use client";
// The sheets of Rekap Bayaran: a bonus, addition, deduction or tax for somebody; uang duduk for one or more people; Ajukan ke Owner; Tandai Dibayar.
// What was typed survives a refusal (keluhan/typed.ts).
import { Banknote, PencilLine, Plus, Send } from "lucide-react";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { Basis } from "../../../../modules/pay/pay";
import { useSaid, useTyped } from "../../keluhan/typed";
import { ConfirmSubmit } from "../../kasir/confirm";
import { itemAction, payAction, type PayState, rateAction, sendAction, voidItemAction } from "./actions";
import { BASIS } from "./labels";

export type Option = { id: string; name: string };
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

/** Tambah Baris: what the clinic pays or takes off beside uang duduk and commission, always with a reason the person reads on the slip. */
export function ItemSheet({ ctx, period, month, people, branches, staff, home, prominent }: { ctx: RenderedContext; period: string; month: string; people?: Option[]; branches: Option[]; staff?: Option; home?: string | null; prominent?: boolean }) {
  const { s, act, typed } = useTyped<PayState>(itemAction);
  const first = home ?? (branches.length === 1 ? branches[0].id : "");
  return (
    <FormSheet label="Bonus atau Potongan" icon={<Plus aria-hidden="true" />} prominent={prominent} answer={s} note={`${staff ? `${staff.name}, ` : ""}${month}. Alasannya terbaca di slip.`}>{(key, fresh) => (
      <form action={act} aria-label="Tambah bonus atau potongan" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="period" value={period} />
        <Field label="Jenis" error={s.fields?.kind}>{(c) => (
          <FormSegmented {...c} name="kind" defaultValue={typed("kind", "bonus")} options={[{ value: "bonus", label: "Bonus" }, { value: "addition", label: "Tambahan" }, { value: "deduction", label: "Potongan" }, { value: "tax", label: "Pajak" }]} />
        )}</Field>
        <div className={grid2}>
          {staff ? <input type="hidden" name="staff" value={staff.id} /> : (
            <Field label="Staf" error={s.fields?.staff}>{(c) => (
              <FormCombobox {...c} name="staff" required defaultValue={typed("staff")} searchPlaceholder="Cari nama staf…"><option value="">Pilih staf</option>{people?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</FormCombobox>
            )}</Field>
          )}
          <Field label="Nominal (Rp)" error={s.fields?.amount}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" required defaultValue={typed("amount")} placeholder="Contoh: 250.000" className="tabular-nums" />}</Field>
          {branches.length > 1 ? (
            <Field label="Biaya cabang" error={s.fields?.branch}>{(c) => (
              <FormSelect {...c} name="branch" required defaultValue={typed("branch", first)}><option value="">Pilih cabang</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</FormSelect>
            )}</Field>
          ) : <input type="hidden" name="branch" value={first} />}
        </div>
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder="Contoh: bonus target November" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Tambah Baris" />
      </form>
    )}</FormSheet>
  );
}
export function RemoveItem({ ctx, item, label }: { ctx: RenderedContext; item: string; label: string }) {
  const { s, act, pending } = useTyped<PayState>(useSaid(voidItemAction));
  return (
    <form action={act} aria-label={`Hapus ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="item" value={item} />
      <ConfirmSubmit label="Hapus" ariaLabel={`Hapus ${label}`} variant="outline" pending={pending} ask={`Hapus ${label} dari rekap ini?`} />
      <FormNotice answer={s} />
    </form>
  );
}

/** Uang duduk of one person (`one`) or of everybody ticked. The shifts from the start day on count with it. */
export function RateSheet({ ctx, today, first, people, one }: { ctx: RenderedContext; today: string; first: string; people?: (Option & { role: string })[]; one?: Option & { amount: number; basis: Basis } }) {
  const { s, act, typed, sent } = useTyped<PayState>(rateAction);
  const [basis, setBasis] = useState<string>(one?.basis ?? "plus");
  const picked = new Set(sent?.getAll("staff") ?? []);
  return (
    <FormSheet label={one ? `Uang Duduk ${one.name}` : "Atur Uang Duduk"} button={one ? "Ubah" : undefined} buttonLabel={one && `Ubah uang duduk ${one.name}`} icon={one ? <PencilLine aria-hidden="true" /> : <Plus aria-hidden="true" />} prominent={!one} answer={s}
      note="Dibayar untuk setiap jadwal kerja yang dihadiri.">{(key, fresh) => (
      <form action={act} aria-label="Atur uang duduk" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        {one ? <input type="hidden" name="staff" value={one.id} /> : (
          <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0" aria-describedby={s.fields?.staff ? "staf-salah" : undefined}>
            <legend className={FIELD_LABEL}>Untuk siapa</legend>
            <div className="grid max-h-56 min-w-0 grid-cols-[minmax(0,1fr)] gap-x-4 overflow-y-auto rounded-md border border-border px-3 min-[700px]:grid-cols-2">
              {people?.map((p) => (
                <label key={p.id} className="flex min-h-[44px] min-w-0 items-center gap-2 text-sm">
                  <input type="checkbox" name="staff" value={p.id} defaultChecked={picked.has(p.id)} /><span className="min-w-0 [overflow-wrap:anywhere]">{p.name} <span className="text-xs text-muted-foreground">{p.role}</span></span>
                </label>
              ))}
            </div>
            {s.fields?.staff && <p id="staf-salah" className="m-0 text-sm text-destructive">{s.fields.staff}</p>}
          </fieldset>
        )}
        <div className={grid2}>
          <Field label="Nominal per kehadiran (Rp)" help="Isi 0 untuk berhenti." error={s.fields?.amount}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" required defaultValue={typed("amount", one && one.amount > 0 ? String(one.amount) : "")} placeholder="Contoh: 150.000" className="tabular-nums" />}</Field>
          <Field label="Berlaku mulai" help="Jadwal sejak tanggal ini dihitung dengan nominal baru." error={s.fields?.from}>{(c) => <FormDatePicker {...c} name="from" required min={first} defaultValue={typed("from", `${today.slice(0, 7)}-01`)} />}</Field>
        </div>
        <Field label="Bila orangnya juga mendapat komisi" error={s.fields?.basis} help={basis === "higher" ? "Dibandingkan untuk satu bulan penuh. Komisi tetap dibayar, lalu ditambah kekurangannya bila uang duduk lebih besar." : "Uang duduk dan komisi dibayar dua-duanya."}>{(c) => (
          <FormSelect {...c} name="basis" value={basis} onValueChange={setBasis}>{Object.entries(BASIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</FormSelect>
        )}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

/** Ajukan ke Owner: what is asked, in figures, before the content is locked. */
export function SendSheet({ ctx, period, month, seen, lines, waits }: { ctx: RenderedContext; period: string; month: string; seen: string; lines: string[]; waits: string[] }) {
  const { s, act } = useTyped<PayState>(useSaid(sendAction));
  return (
    <FormSheet label="Ajukan ke Owner" icon={<Send aria-hidden="true" />} prominent answer={s} note={`Rekap Bayaran ${month}. Setelah diajukan isinya terkunci.`}>{(key, fresh) => (
      <form action={act} aria-label="Ajukan rekap ke Owner" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="period" value={period} /><input type="hidden" name="seen" value={seen} />
        <ul className="m-0 grid list-none gap-1 p-0 text-sm tabular-nums">{lines.map((x) => <li key={x}>{x}</li>)}</ul>
        {waits.length > 0 && <p className={muted}>{`Tidak ikut karena hasilnya di bawah nol: ${waits.join(", ")}. Selisihnya otomatis masuk bulan berikutnya.`}</p>}
        <p className={muted}>Bila kehadiran dikoreksi sesudah ini, selisihnya masuk rekap bulan berikutnya.</p>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Ajukan" />
      </form>
    )}</FormSheet>
  );
}

/** Tandai Dibayar: the sheet and its commission batch with one press. */
export function PaySheetForm({ ctx, sheet, period, month, total, commission }: { ctx: RenderedContext; sheet: string; period: string; month: string; total: string; commission: string | null }) {
  const { s, act, pending, typed } = useTyped<PayState>(useSaid(payAction));
  return (
    <FormSheet label="Tandai Dibayar" icon={<Banknote aria-hidden="true" />} prominent answer={s} note={`Rekap Bayaran ${month}, ${total}.${commission ? ` Termasuk komisi ${commission}.` : ""}`}>{(key, fresh) => (
      <form action={act} aria-label="Tandai rekap dibayar" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="sheet" value={sheet} /><input type="hidden" name="period" value={period} />
        <p className={muted}>{`Kirim uangnya dulu ke setiap orang, lalu tandai di sini. ${commission ? "Batch komisi bulan ini ikut ditandai dibayar." : ""}`}</p>
        <Field label="Cara bayar">{(c) => <FormSegmented {...c} name="method" defaultValue={typed("method", "transfer")} options={[{ value: "transfer", label: "Transfer" }, { value: "cash", label: "Tunai dari Kas Kecil" }]} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <ConfirmSubmit label="Tandai Dibayar" variant="default" pending={pending} ask={(f) => `Tandai ${total} dibayar lewat ${f.get("method") === "cash" ? "tunai dari kas kecil" : "transfer"}? Status dibayar tidak dapat dibatalkan.`} />
      </form>
    )}</FormSheet>
  );
}
