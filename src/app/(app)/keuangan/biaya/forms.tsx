"use client";
// Biaya Operasional & Kas Kecil forms (UX-22 ▸ Biaya; T-084). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n). Catat Biaya and Kategori Biaya open in a sheet; Batalkan names the amount.
import { Plus, Tags } from "lucide-react";
import { useActionState, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../../components/ui/drawer";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type BiayaState, recordAction, reverseAction, sameExpense, saveCategoryAction } from "./actions";
import { FUNDING, MEANING, rp } from "./labels";
import { FormSelect, FormCombobox } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { ConfirmSubmit } from "../../kasir/confirm";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FileInput } from "../../../../components/ui/file-input";
import { Key } from "../../../../components/ui/form-key";
import { sendOn } from "../../../../components/ui/one-send";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

type Opt = { id: string; name: string };
type Category = Opt & { active: boolean; meaning?: string | null };
const Meaning = ({ of }: { of: string }) => (
  <Field label="Di Laba per Cabang">{(c) => <FormSelect {...c} name="meaning" defaultValue={of}>{Object.entries(MEANING).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}</Field>
);

// Catat Biaya: branch (tenant-wide recorders pick it; a manager records at the active branch), date (≤ today), category, amount,
// source of funds, the supplier when Belum Dibayar, description and the receipt (required for Kas Kecil). `branch`: the one the
// page is filtered to, else the header's; without either the field starts empty, so no expense lands in a branch nobody chose.
export function RecordForm({ ctx, branches, fixedBranch, branch, categories, suppliers, today }: {
  ctx: RenderedContext; branches: Opt[]; fixedBranch: string | null; branch: string; categories: Opt[]; suppliers: Opt[]; today: string;
}) {
  const [s, act] = useActionState<BiayaState, FormData>(recordAction, {});
  const v = s.values ?? {};
  const err = s.fields ?? {};
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [funding, setFunding] = useState(v.funding ?? "petty_cash");
  const needsReceipt = funding === "petty_cash";
  // The question comes before the form is sent, so the chosen receipt stays in its field.
  const [twin, setTwin] = useState<string | null>(null);
  const passed = useRef(""), asked = useRef("");
  const busy = useRef(false);
  const check = async (ev: React.FormEvent<HTMLFormElement>) => {
    const form = ev.currentTarget;
    const f = new FormData(form);
    const of = (k: string) => String(f.get(k) ?? "");
    const q = { branch: of("branch"), category: of("category"), date: of("date"), amount: of("amount") };
    const sign = [...Object.values(q), s.ok ? s.n : ""].join("|"); // a saved one is a twin itself: the next is asked about again
    if (passed.current === sign) return setTwin(null); // not in the press itself: a button that leaves the page sends no form
    ev.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const same = await sameExpense(q).catch(() => null);
    busy.current = false;
    if (same) { asked.current = sign; return setTwin(same); }
    passed.current = sign;
    if (form.isConnected) sendOn(form);
  };
  const again = () => { passed.current = asked.current; }; // other values than the ones asked about are looked up again
  return (
    <FormSheet label="Catat Biaya" note="Satu nota, satu catatan. Biaya masuk otomatis ke Buku Besar." prominent icon={<Plus aria-hidden="true" />} answer={s}>{(key) => (
      <form action={act} onSubmit={check} onInput={() => twin && setTwin(null)} key={`r${s.n ?? 0}`} aria-label="Catat biaya" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}
        <div className={grid2}>
          {fixedBranch === null ? (
            <Field label="Cabang" error={err.branch}>{(c) => (
              <FormSelect {...c} name="branch" defaultValue={v.branch ?? (branches.length === 1 ? branches[0].id : branch)} required>
                <option value="">Pilih cabang</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}</Field>
          ) : <input type="hidden" name="branch" value="" />}
          <Field label="Tanggal" error={err.date}>{(c) => <FormDatePicker {...c} name="date" defaultValue={v.date ?? today} max={today} required  />}</Field>
          <Field label="Kategori" error={err.category}>{(fc) => (
            <FormCombobox {...fc} name="category" defaultValue={v.category ?? (categories.length === 1 ? categories[0].id : "")} required searchPlaceholder="Cari kategori biaya…">
              <option value="">Pilih kategori</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Jumlah (Rp)" error={err.amount}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" defaultValue={v.amount ?? ""} placeholder="Contoh: 250.000" required />}</Field>
        </div>
        <fieldset className="grid min-w-0 gap-1 border-0 p-0">
          <legend className="mb-1 text-sm font-medium">Sumber dana</legend>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 min-[520px]:grid-cols-2 items-start">
            {Object.entries(FUNDING).filter(([k]) => k !== "cash").map(([k, l]) => (
              <label key={k} className="flex min-h-[44px] items-center gap-2 text-sm"><input type="radio" name="funding" value={k} defaultChecked={funding === k} onChange={() => setFunding(k)} />{l}</label>
            ))}
          </div>
          {funding === "petty_cash" && <p className={hint}>Uang tunai untuk biaya selalu dari kas kecil, bukan dari laci kasir.</p>}
          {funding === "unpaid" && <p className={hint}>Biaya ini dicatat sebagai utang ke pemasok dan dibayar dari Pembelian › Utang.</p>}
        </fieldset>
        {funding === "unpaid" && (
          <div className={grid2}>
            <Field label="Pemasok" error={err.supplier}>{(c) => suppliers.length === 0
              ? <p className={hint}>Belum ada pemasok aktif. Owner, Admin Pusat, atau Pembelian menambahkannya di Pembelian › Pemasok.</p>
              : <FormCombobox {...c} name="supplier" defaultValue={v.supplier ?? (suppliers.length === 1 ? suppliers[0].id : "")} required searchPlaceholder="Cari pemasok…">
                  <option value="">Pilih pemasok</option>
                  {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </FormCombobox>}</Field>
            <Field label="No. faktur pemasok" optional error={err.invoice_number}>{(c) => <input {...c} name="invoice_number" maxLength={60} defaultValue={v.invoice_number ?? ""} placeholder="Contoh: INV-2026-001" className={input} />}</Field>
          </div>
        )}
        <Field label="Keterangan" error={err.description}>{(c) => <textarea {...c} name="description" rows={2} maxLength={200} defaultValue={v.description ?? ""} placeholder="Tulis keterangan biaya" required className={`${input} py-2`} />}</Field>
        <Field label={needsReceipt ? "Bukti (wajib)" : "Bukti (opsional)"} help="Foto atau PDF nota, maksimal 5 MB." error={err.receipt}>{(c) => (
          <FileInput {...c} name="receipt" accept="image/jpeg,image/png,application/pdf" required={needsReceipt} />
        )}</Field>
        <FormNotice answer={s} />
        {twin ? (
          <div role="group" aria-label="Konfirmasi" className="overlay-fade grid min-w-0 gap-2 rounded-lg border border-border bg-muted/40 p-3">
            <p role="alert" className="m-0 font-medium text-foreground [overflow-wrap:anywhere]">{twin}</p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button type="submit" onClick={again}>Ya, Catat Satu Lagi</Button>
              <Button type="button" variant="outline" autoFocus onClick={() => setTwin(null)}>Kembali</Button>
            </div>
          </div>
        ) : <SheetButtons save="Simpan Biaya" />}
      </form>
    )}</FormSheet>
  );
}

export function ReverseForm({ ctx, expense, amount }: { ctx: RenderedContext; expense: string; amount: number }) {
  const [s, act, pending] = useActionState<BiayaState, FormData>(reverseAction, {});
  return (
    <form action={act} key={`v${s.n ?? 0}`} aria-label="Batalkan biaya" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="expense" value={expense} />
      <Field label="Alasan">{(c) => <textarea {...c} name="reason" rows={2} maxLength={300} defaultValue={s.values?.reason ?? ""} placeholder="Tulis alasan pembatalan biaya" className={`${input} py-2`} />}</Field>
      <FormNotice answer={s} />
      <ConfirmSubmit label={`Batalkan Biaya ${rp(amount)}`} pending={pending}
        ask={`Batalkan biaya ${rp(amount)}? Utang pemasoknya ikut dibatalkan bila ada, dan pembatalan tidak dapat diurungkan.`} />
    </form>
  );
}

function CategoryRow({ ctx, c }: { ctx: RenderedContext; c: Category }) {
  const [s, act, pending] = useActionState<BiayaState, FormData>(saveCategoryAction, {});
  return (
    <li className="grid min-w-0 gap-2 border-b border-border py-3 last:border-b-0">
      <form action={act} key={`k${s.n ?? 0}`} aria-label={`Ubah kategori ${c.name}`} className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="category" value={c.id} />
        <Field label={c.active ? "Nama" : "Nama (nonaktif)"}>{(fc) => <input {...fc} name="name" defaultValue={s.values?.name ?? c.name} maxLength={60} placeholder="Masukkan nama kategori" className={input} />}</Field>
        <Meaning of={s.values?.meaning ?? c.meaning ?? ""} />
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <label className="flex min-h-[44px] items-center gap-2 text-sm min-[700px]:min-h-[var(--target)]"><input type="checkbox" name="active" value="1" defaultChecked={s.values ? s.values.active === "1" : c.active} />Aktif</label>
          <Button type="submit" variant="outline" aria-disabled={pending}>Simpan</Button>
        </div>
        <input type="hidden" name="active" value="0" />
        <FormNotice answer={s} />
      </form>
    </li>
  );
}
// Fields under each other: the sheet is 440 px wide at every window.
// Kategori Biaya (owner, finance): add, rename, deactivate; never deleted. Several may be changed in a row, so a save does not close it.
export function CategoriesSheet({ ctx, categories }: { ctx: RenderedContext; categories: Category[] }) {
  const [s, act, pending] = useActionState<BiayaState, FormData>(saveCategoryAction, {});
  return (
    <Drawer>
      <DrawerTrigger asChild><Button type="button" variant="outline"><Tags aria-hidden="true" />Kategori Biaya</Button></DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="mx-auto w-full max-w-3xl">
          <DrawerTitle>Kategori Biaya</DrawerTitle>
          <DrawerDescription>Kategori nonaktif tidak dapat dipilih lagi. Biaya lama tetap memakai namanya. Tandai kategori Gaji, Sewa, dan biaya untuk seluruh klinik agar Laba per Cabang membacanya dengan benar.</DrawerDescription>
        </DrawerHeader>
        <div className="mx-auto grid max-h-[60vh] w-full max-w-3xl min-w-0 gap-3 overflow-y-auto px-4 pb-4">
          <form action={act} key={`n${s.n ?? 0}`} aria-label="Tambah kategori biaya" className="grid min-w-0 gap-2 border-b border-border pb-4">
            <ContextFields ctx={ctx} /><Key />
            <Field label="Kategori baru">{(c) => <input {...c} name="name" maxLength={60} defaultValue={s.values?.name ?? ""} placeholder="Contoh: Listrik & Air" className={input} />}</Field>
            <Meaning of={s.values?.meaning ?? ""} />
            <Button type="submit" aria-disabled={pending} className="justify-self-end">Tambah Kategori</Button>
            <FormNotice answer={s} />
          </form>
          {categories.length > 0 && <ul aria-label="Kategori biaya" className="m-0 grid min-w-0 list-none p-0">{categories.map((c) => <CategoryRow key={c.id} ctx={ctx} c={c} />)}</ul>}
          <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
