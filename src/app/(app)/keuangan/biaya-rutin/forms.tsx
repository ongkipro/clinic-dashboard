"use client";
// The sheets of Biaya Rutin (a settled month leaves the list with its buttons, so its answer is said under the title: useSaid): add or change a cost, Catat Biaya of one month, and a month without a cost. What was typed survives a refusal (keluhan/typed.ts).
import { CalendarX2, PencilLine, Plus, ReceiptText } from "lucide-react";
import { useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { Ready, RoutineCost } from "../../../../modules/expenses/routine";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useSaid, useTyped } from "../../keluhan/typed";
import { FUNDING } from "../biaya/labels";
import { confirmAction, type RoutineState, saveAction, skipAction } from "./actions";
import { monthName, monthsFrom, shift } from "./labels";

type Opt = { id: string; name: string };
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

export function CostSheet({ ctx, cost, branches, branch, fixed, categories, today }: {
  ctx: RenderedContext; cost?: RoutineCost; branches: Opt[]; branch: string; fixed: boolean; categories: Opt[]; today: string;
}) {
  const { s, act, typed } = useTyped<RoutineState>(saveAction);
  const now = today.slice(0, 7);
  const cats = cost && !categories.some((c) => c.id === cost.category.id) ? [cost.category, ...categories] : categories;
  const ends = monthsFrom(cost ? shift(cost.first_month < now ? now : cost.first_month, -1) : now, 36);
  if (cost?.last_month && !ends.includes(cost.last_month)) ends.unshift(cost.last_month);
  return (
    <FormSheet label={cost ? "Ubah Biaya Rutin" : "Tambah Biaya Rutin"} buttonLabel={cost ? `Ubah ${cost.name}` : undefined} button={cost ? "Ubah" : undefined} prominent={!cost} answer={s}
      icon={cost ? <PencilLine aria-hidden="true" /> : <Plus aria-hidden="true" />} note={cost ? `${cost.name} · ${cost.branch.name}` : "Biaya yang datang setiap bulan. Biaya baru tercatat setelah Anda mencatatnya."}>{(key, fresh) => (
      <form action={act} aria-label={cost ? `Ubah biaya rutin ${cost.name}` : "Tambah biaya rutin"} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        {cost && <><input type="hidden" name="cost" value={cost.id} /><input type="hidden" name="version" value={cost.version} /><input type="hidden" name="branch" value={cost.branch.id} /></>}
        <div className={grid2}>
          <Field label="Nama biaya" error={s.fields?.name}>{(c) => <input {...c} name="name" required minLength={3} maxLength={120} defaultValue={typed("name", cost?.name)} placeholder="Contoh: Sewa ruko" className={FIELD_INPUT} />}</Field>
          {!cost && !fixed && (
            <Field label="Cabang" error={s.fields?.branch}>{(c) => (
              <><input type="hidden" name="pick_branch" value="1" /><FormSelect {...c} name="branch" required defaultValue={typed("branch", branches.length === 1 ? branches[0].id : branch)}>
                <option value="">Pilih cabang</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect></>
            )}</Field>
          )}
          <Field label="Kategori" error={s.fields?.category}>{(c) => (
            <FormCombobox {...c} name="category" required defaultValue={typed("category", cost?.category.id)} searchPlaceholder="Cari kategori biaya…">
              <option value="">Pilih kategori</option>
              {cats.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Jumlah biasanya (Rp)" error={s.fields?.amount}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={typed("amount", cost ? String(cost.amount) : "")} placeholder="Contoh: 15.000.000" />}</Field>
          <Field label="Jatuh tempo tanggal" help="Tanggal 31 menjadi hari terakhir di bulan yang lebih pendek." error={s.fields?.day}>{(c) => <FormInput {...c} lock="digits" name="day" required defaultValue={typed("day", cost ? String(cost.day) : "")} placeholder="Contoh: 5" />}</Field>
          {!cost && (
            <Field label="Mulai bulan" error={s.fields?.first_month}>{(c) => (
              <FormSelect {...c} name="first_month" required defaultValue={typed("first_month", now)}>{monthsFrom(shift(now, -1), 14).map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</FormSelect>
            )}</Field>
          )}
          <Field label="Bulan terakhir" optional help={cost ? "Pilih bulan terakhir untuk menghentikan biaya ini." : undefined} error={s.fields?.last_month}>{(c) => (
            <FormSelect {...c} name="last_month" defaultValue={typed("last_month", cost?.last_month ?? "")}>
              <option value="">Terus berjalan</option>
              {ends.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
            </FormSelect>
          )}</Field>
        </div>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

export function ConfirmSheet({ ctx, r, suppliers }: { ctx: RenderedContext; r: Ready; suppliers: Opt[] }) {
  const { s, act, typed } = useTyped<RoutineState>(useSaid(confirmAction));
  const [funding, setFunding] = useState("bank");
  const what = `${r.cost.name} ${monthName(r.month)}`;
  return (
    <FormSheet label="Catat Biaya" buttonLabel={`Catat biaya ${what}`} icon={<ReceiptText aria-hidden="true" />} note={`${what} · ${r.cost.branch.name} · ${r.cost.category.name}`} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Catat biaya ${what}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="cost" value={r.cost.id} /><input type="hidden" name="month" value={r.month} /><input type="hidden" name="branch" value={r.cost.branch.id} />
        <div className={grid2}>
          <Field label="Jumlah yang ditagih (Rp)" help="Sesuaikan bila bulan ini berbeda dari biasanya." error={s.fields?.amount}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={typed("amount", String(r.cost.amount))} placeholder="Contoh: 15.000.000" />}</Field>
          <Field label="Tanggal" error={s.fields?.date}>{(c) => <FormDatePicker {...c} name="date" required max={r.cost.today} defaultValue={typed("date", r.cost.today)} />}</Field>
        </div>
        <fieldset className="grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1 text-sm font-medium">Sumber dana</legend>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-1 min-[520px]:grid-cols-3">
            {["bank", "petty_cash", "unpaid"].map((k) => (
              <label key={k} className="flex min-h-[44px] items-center gap-2 text-sm"><input type="radio" name="funding" value={k} defaultChecked={funding === k} onChange={() => setFunding(k)} />{FUNDING[k]}</label>
            ))}
          </div>
          {funding === "unpaid" && <p className={hint}>Dicatat sebagai utang ke pemasok dan dibayar dari Pembelian › Utang.</p>}
        </fieldset>
        {funding === "unpaid" && (
          <div className={grid2}>
            <Field label="Pemasok" error={s.fields?.supplier}>{(c) => suppliers.length === 0 ? <p className={hint}>Belum ada pemasok aktif. Tambahkan di Pembelian › Pemasok.</p> : (
              <FormCombobox {...c} name="supplier" required defaultValue={typed("supplier", suppliers.length === 1 ? suppliers[0].id : "")} searchPlaceholder="Cari pemasok…">
                <option value="">Pilih pemasok</option>
                {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </FormCombobox>
            )}</Field>
            <Field label="No. faktur pemasok" optional error={s.fields?.invoice_number}>{(c) => <input {...c} name="invoice_number" maxLength={60} defaultValue={typed("invoice_number")} placeholder="Contoh: INV-2026-001" className={FIELD_INPUT} />}</Field>
          </div>
        )}
        <Field label="Keterangan" error={s.fields?.description}>{(c) => <input {...c} name="description" required minLength={3} maxLength={200} defaultValue={typed("description", what)} placeholder="Tulis keterangan biaya" className={FIELD_INPUT} />}</Field>
        <Field label={funding === "petty_cash" ? "Bukti (wajib)" : "Bukti (opsional)"} help="Foto atau PDF nota, maksimal 5 MB." error={s.fields?.receipt}>{(c) => (
          <FileInput {...c} name="receipt" accept="image/jpeg,image/png,application/pdf" required={funding === "petty_cash"} />
        )}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan Biaya" />
      </form>
    )}</FormSheet>
  );
}

export function SkipSheet({ ctx, r }: { ctx: RenderedContext; r: Ready }) {
  const { s, act, typed } = useTyped<RoutineState>(useSaid(skipAction));
  const what = `${r.cost.name} ${monthName(r.month)}`;
  return (
    <FormSheet label="Tidak Ada Biaya" buttonLabel={`Tidak ada biaya ${what}`} icon={<CalendarX2 aria-hidden="true" />} note={`${what} · ${r.cost.branch.name}`} answer={s}>{(key, fresh) => (
      <form action={act} aria-label={`Tidak ada biaya ${what}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <input type="hidden" name="cost" value={r.cost.id} /><input type="hidden" name="month" value={r.month} /><input type="hidden" name="branch" value={r.cost.branch.id} />
        <p className="m-0 text-sm text-muted-foreground">Bulan ini tidak ditagih lagi di daftar. Pilihan ini tidak dapat dibatalkan; biaya yang ternyata ada tetap bisa dicatat di Biaya Operasional.</p>
        <Field label="Alasan" error={s.fields?.reason}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={200} defaultValue={typed("reason")} placeholder="Contoh: sudah dicatat di Biaya Operasional" className={FIELD_INPUT} />}</Field>
        {fresh && <FormNotice answer={s} />}
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}
