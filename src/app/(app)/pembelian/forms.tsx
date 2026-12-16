"use client";
// Pembelian forms (UX-52; T-067). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency
// key (remounted after every answer: n). Sheets open in place; the one prominent action of each view is filled.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  allocateAction, applyCreditAction, type BuyFormState, creditNoteAction, invoiceAction, payAction, poSaveAction, poTransitionAction, receiveAction, returnAction, reverseAction, supplierAction,
  transferActAction, transferSendAction, writeOffAction,
} from "./actions";
import { ConfirmSubmit } from "../kasir/confirm";
import { RETURN_REASON, rp } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { formatQtyId } from "../../../modules/import/sheet";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";
const field = "grid min-w-0 content-start gap-1";
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 min-[700px]:grid-cols-2";

function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}
// `keep`: a save is running or an error shows, so Tutup leaves the form mounted (HYG-AUDIT-96, as Catat Biaya in HYG-AUDIT-95): reopening
// would draw a fresh idempotency key, and after an unknown outcome a second press could post again (a second supplier payment).
function Sheet({ label, prominent, keep, children }: { label: string; prominent?: boolean; keep?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open && !keep) return <Button type="button" variant={prominent ? "default" : "secondary"} onClick={() => setOpen(true)} className="justify-self-start">{label}</Button>;
  return (
    <section aria-label={label} className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h2 className="m-0 text-base font-semibold text-foreground">{label}</h2>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Tutup</Button>
      </div>
      {children}
    </section>
  );
}
type Opt = { id: string; name: string };
const BranchField = ({ branch }: { branch: string | null }) => (branch ? <input type="hidden" name="branch" value={branch} /> : null);

// ── Pemasok ────────────────────────────────────────────────────────────────────────────────────────────
export function SupplierForm({ ctx, s0 }: { ctx: RenderedContext; s0?: { id: string; name: string; npwp: string | null; contact_name: string | null; phone: string | null;
  email: string | null; address: string | null; payment_terms_days: number; active: boolean } }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(supplierAction, {});
  return (
    <Sheet label={s0 ? `Ubah ${s0.name}` : "Tambah Pemasok"} prominent={!s0} keep={pending || !!s.error}>
      <form action={act} key={`s${s.n ?? 0}`} aria-label={s0 ? `Ubah pemasok ${s0.name}` : "Tambah pemasok"} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />{s0 && <input type="hidden" name="supplier" value={s0.id} />}
        <div className={grid2}>
          <Field label="Nama pemasok">{(c) => <input {...c} name="name" defaultValue={s0?.name} required minLength={2} maxLength={120} placeholder="Masukkan nama pemasok" className={input} />}</Field>
          <Field label="Syarat bayar (hari)">{(c) => <FormInput {...c} lock="digits" name="terms" defaultValue={s0?.payment_terms_days ?? 30} placeholder="30" />}</Field>
          <Field label="NPWP (opsional)">{(c) => <FormInput {...c} lock="digits" maxLength={16} name="npwp" defaultValue={s0?.npwp ?? ""} placeholder="Contoh: 0123456789012345" />}</Field>
          <Field label="Kontak (opsional)">{(fc) => <FormInput {...fc} lock="letters" name="contact" defaultValue={s0?.contact_name ?? ""} placeholder="Masukkan nama narahubung" />}</Field>
          <Field label="Telepon (opsional)">{(c) => <FormInput {...c} lock="phone" name="phone" defaultValue={s0?.phone ?? ""} placeholder="Contoh: 081234567890" />}</Field>
          <Field label="Email (opsional)">{(c) => <input {...c} name="email" type="email" defaultValue={s0?.email ?? ""} placeholder="Contoh: sales@pemasok.id" className={input} />}</Field>
        </div>
        <Field label="Alamat (opsional)">{(c) => <input {...c} name="address" defaultValue={s0?.address ?? ""} placeholder="Masukkan alamat pemasok" className={input} />}</Field>
        {s0 && (
          <label className="flex min-h-[var(--target)] items-center gap-3">
            <input type="checkbox" name="active" value="on" defaultChecked={s0.active} className="size-5" />
            <span>Aktif</span>
          </label>
        )}
        <FormNotice answer={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Pemasok</Button>
      </form>
    </Sheet>
  );
}

// ── PO ─────────────────────────────────────────────────────────────────────────────────────────────────
export function PoForm({ ctx, branch, suppliers, items, money }: { ctx: RenderedContext; branch: string | null; suppliers: Opt[]; items: (Opt & { unit: string })[]; money: boolean }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(poSaveAction, {});
  const [rows, setRows] = useState(1);
  const err = s.fields ?? {};
  return (
    <Sheet label="Buat PO" prominent keep={pending || !!s.error}>
      <form action={act} key={`p${s.n ?? 0}`} aria-label="Buat PO" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        <div className={grid2}>
          <Field label="Pemasok" error={err.supplier}>{(c) => (
            <FormCombobox {...c} name="supplier" required defaultValue="" searchPlaceholder="Cari pemasok…">
              <option value="" disabled>Pilih pemasok</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Perkiraan tiba" optional error={err.expected}>{(c) => <FormDatePicker {...c} name="expected"  />}</Field>
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <fieldset key={i} className="m-0 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 border-0 p-0 min-[700px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <legend className="sr-only">{`Baris ${i + 1}`}</legend>
            <Field label={`Item ${i + 1}`} error={err[`item:${i}`]}>{(c) => (
              <FormCombobox {...c} name={`item:${i}`} defaultValue="" searchPlaceholder="Cari item…">
                <option value="">Pilih item</option>
                {items.map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
              </FormCombobox>
            )}</Field>
            <Field label="Jumlah" error={err[`qty:${i}`]}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`qty:${i}`} placeholder="Contoh: 1.000 atau 2,5" />}</Field>
            <Field label="Harga satuan (Rp)" error={err[`price:${i}`]}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name={`price:${i}`} placeholder="Contoh: 75000" />}</Field>
          </fieldset>
        ))}
        {rows < 20 && <Button type="button" variant="plain" onClick={() => setRows(rows + 1)} className="justify-self-start">Tambah Baris</Button>}
        {!money && <p className={hint}>Harga satuan tidak ditampilkan untuk peran ini setelah disimpan.</p>}
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Draf</SubmitButton>
      </form>
    </Sheet>
  );
}
export function PoActions({ ctx, po, state }: { ctx: RenderedContext; po: string; state: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(poTransitionAction, {});
  const [cancel, setCancel] = useState(false);
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Status PO" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="po" value={po} />
      {cancel && (
        <Field label="Alasan pembatalan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Tulis alasan pembatalan PO" className={input} />}</Field>
      )}
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {state === "draft" && !cancel && <Button type="submit" name="action" value="send" aria-disabled={pending}>Kirim ke Pemasok</Button>}
        {cancel ? <Button type="submit" name="action" value="cancel" variant="destructive" aria-disabled={pending}>Batalkan PO</Button>
          : <Button type="button" variant="plain" onClick={() => setCancel(true)}>Batalkan…</Button>}
      </div>
    </form>
  );
}

// ── Terima Barang ──────────────────────────────────────────────────────────────────────────────────────
export function ReceiveForm({ ctx, branch, supplier, suppliers, po, lines, items }: {
  ctx: RenderedContext; branch: string | null; supplier?: string; suppliers?: Opt[]; po?: string;
  lines?: { item_id: string; name: string; unit: string; open: number }[]; items?: (Opt & { unit: string })[];
}) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(receiveAction, {});
  const rows = lines ?? [{ item_id: "", name: "", unit: "", open: 0 }];
  return (
    <Sheet label="Terima Barang" prominent keep={pending || !!s.error}>
      <form action={act} key={`r${s.n ?? 0}`} aria-label="Terima barang" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        {po && <input type="hidden" name="po" value={po} />}
        {supplier ? <input type="hidden" name="supplier" value={supplier} /> : (
          <Field label="Pemasok">{(c) => (
            <FormCombobox {...c} name="supplier" required defaultValue="" searchPlaceholder="Cari pemasok…">
              <option value="" disabled>Pilih pemasok</option>
              {(suppliers ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
        )}
        <Field label="Nomor surat jalan (opsional)">{(c) => <input {...c} name="note" placeholder="Contoh: SJ-2026-001" className={input} />}</Field>
        {rows.map((l, i) => (
          <fieldset key={i} className="m-0 grid min-w-0 gap-2 border-0 border-t border-[var(--separator)] p-0 pt-3">
            <legend className="mb-1 font-semibold [overflow-wrap:anywhere]">{l.name ? `${l.name} · sisa PO ${formatQtyId(l.open)} ${l.unit}` : `Baris ${i + 1}`}</legend>
            {l.item_id ? <input type="hidden" name={`item:${i}`} value={l.item_id} /> : (
              <Field label="Item">{(c) => (
                <FormCombobox {...c} name={`item:${i}`} defaultValue="" searchPlaceholder="Cari item…">
                  <option value="">Pilih item</option>
                  {(items ?? []).map((x) => <option key={x.id} value={x.id}>{`${x.name} (${x.unit})`}</option>)}
                </FormCombobox>
              )}</Field>
            )}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 min-[700px]:grid-cols-3 items-start">
              <Field label="Nomor batch">{(c) => <FormInput {...c} lock="uppercaseCode" name={`batch:${i}`} placeholder="Contoh: B260401" />}</Field>
              <Field label="Kedaluwarsa">{(c) => <FormDatePicker {...c} name={`expiry:${i}`}  />}</Field>
              <Field label="Jumlah diterima">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name={`qty:${i}`} placeholder="Contoh: 1.000 atau 2,5" />}</Field>
            </div>
            {!po && <Field label="Harga satuan (Rp)">{(fc) => <FormInput {...fc} lock="digits" name={`cost:${i}`} placeholder="Contoh: 75000" />}</Field>}
          </fieldset>
        ))}
        {po && <p className={hint}>Harga satuan mengikuti PO.</p>}
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Penerimaan</SubmitButton>
      </form>
    </Sheet>
  );
}

// ── Retur ──────────────────────────────────────────────────────────────────────────────────────────────
export function ReturnForm({ ctx, branch, suppliers, batches }: { ctx: RenderedContext; branch: string | null; suppliers: Opt[];
  batches: { supplier_id: string; batch_id: string; label: string; open: number; unit: string }[] }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(returnAction, {});
  const [sup, setSup] = useState("");
  return (
    <Sheet label="Retur ke Pemasok" prominent keep={pending || !!s.error}>
      <form action={act} key={`x${s.n ?? 0}`} aria-label="Retur ke pemasok" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        <div className={grid2}>
          <Field label="Pemasok">{(c) => (
            <FormCombobox {...c} name="supplier" required value={sup} onChange={(e) => setSup(e.target.value)} searchPlaceholder="Cari pemasok…">
              <option value="" disabled>Pilih pemasok</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Batch">{(c) => (
            <FormCombobox {...c} name="batch" required defaultValue="" searchPlaceholder="Cari batch…">
              <option value="" disabled>Pilih batch</option>
              {batches.filter((b) => b.supplier_id === sup).map((b) => <option key={b.batch_id} value={b.batch_id}>{`${b.label} · dapat diretur ${formatQtyId(b.open)}`}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Jumlah">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="qty" required placeholder="Contoh: 1 atau 2,5" />}</Field>
          <Field label="Alasan">{(c) => (
            <FormSelect {...c} name="reason" required defaultValue="">
              <option value="" disabled>Pilih alasan</option>
              {Object.entries(RETURN_REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </FormSelect>
          )}</Field>
        </div>
        <Field label="Catatan">{(c) => <input {...c} name="note" required minLength={3} maxLength={300} placeholder="Tulis catatan retur" className={input} />}</Field>
        <FormNotice answer={s} />
        {/* HYG-AUDIT-46: stock leaves and a credit expectation opens, so the first press names batch, quantity and supplier (UI-5). An
            incomplete form posts at once so the refusal shows instead of a question. */}
        <ConfirmSubmit label="Catat Retur" variant="default" pending={pending} ask={(f) => {
          const sp = suppliers.find((x) => x.id === f.get("supplier"));
          const b = batches.find((x) => x.batch_id === f.get("batch"));
          const q = String(f.get("qty") ?? "").trim();
          return sp && b && q ? `Retur ${q} ${b.unit} ${b.label} ke ${sp.name}? Stok keluar dari gudang dan nota kredit ditunggu dari pemasok.` : null;
        }} />
      </form>
    </Sheet>
  );
}

// ── Transfer ───────────────────────────────────────────────────────────────────────────────────────────
export function TransferForm({ ctx, depots, branches, batches, fromBranch }: { ctx: RenderedContext; depots: Opt[]; branches: Opt[];
  batches: { depot_id: string; batch_id: string; label: string }[]; fromBranch: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(transferSendAction, {});
  const [from, setFrom] = useState(depots[0]?.id ?? "");
  return (
    <Sheet label={`Kirim dari ${fromBranch}`} prominent keep={pending || !!s.error}>
      <form action={act} key={`k${s.n ?? 0}`} aria-label="Kirim transfer" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key />
        <div className={grid2}>
          <Field label="Dari depot">{(c) => (
            <FormSelect {...c} name="from" required value={from} onChange={(e) => setFrom(e.target.value)}>
              {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Ke cabang">{(c) => (
            <FormSelect {...c} name="to" required defaultValue="">
              <option value="" disabled>Pilih cabang</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Batch">{(c) => (
            <FormCombobox {...c} name="batch" required defaultValue="" searchPlaceholder="Cari batch…">
              <option value="" disabled>Pilih batch</option>
              {batches.filter((b) => b.depot_id === from).map((b) => <option key={b.batch_id} value={b.batch_id}>{b.label}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Jumlah">{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="qty" required placeholder="Contoh: 5 atau 2,5" />}</Field>
        </div>
        <FormNotice answer={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Kirim</Button>
      </form>
    </Sheet>
  );
}
export function TransferActions({ ctx, transfer, canReceive, canCancel, depots, summary }: { ctx: RenderedContext; transfer: string; canReceive: boolean; canCancel: boolean;
  depots: Opt[]; summary: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(transferActAction, {});
  if (!canReceive && !canCancel) return null;
  return (
    <form action={act} key={`a${s.n ?? 0}`} aria-label="Tindak lanjut transfer" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="transfer" value={transfer} />
      {canReceive && depots.length > 1 && (
        <Field label="Terima ke depot">{(c) => (
          <FormSelect {...c} name="depot" defaultValue={depots[0].id}>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</FormSelect>
        )}</Field>
      )}
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {canReceive && <Button type="submit" name="action" value="receive" variant="secondary" aria-disabled={pending}>Terima</Button>}
        {/* HYG-AUDIT-46: a sent transfer's cancel returns the stock to the source depot, so it asks first (UI-5, as PO and count cancel). */}
        {canCancel && <ConfirmSubmit label="Batalkan Transfer" name="action" value="cancel" pending={pending}
          ask={`Batalkan transfer ${summary}? Stok kembali ke depot asal.`} />}
      </div>
    </form>
  );
}

// ── Utang ──────────────────────────────────────────────────────────────────────────────────────────────
export function InvoiceForm({ ctx, branch, suppliers, uninvoiced, today }: { ctx: RenderedContext; branch: string | null; suppliers: Opt[];
  uninvoiced: { receipt_id: string; supplier_id: string; label: string; grni: number }[]; today: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(invoiceAction, {});
  const [sup, setSup] = useState("");
  const mine = uninvoiced.filter((u) => u.supplier_id === sup);
  return (
    <Sheet label="Catat Faktur" prominent keep={pending || !!s.error}>
      <form action={act} key={`f${s.n ?? 0}`} aria-label="Catat faktur" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        <div className={grid2}>
          <Field label="Pemasok">{(c) => (
            <FormCombobox {...c} name="supplier" required value={sup} onChange={(e) => setSup(e.target.value)} searchPlaceholder="Cari pemasok…">
              <option value="" disabled>Pilih pemasok</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </FormCombobox>
          )}</Field>
          <Field label="Nomor faktur">{(c) => <input {...c} name="number" required maxLength={40} placeholder="Contoh: INV-2026-001" className={input} />}</Field>
          <Field label="Tanggal faktur">{(c) => <FormDatePicker {...c} name="date" required defaultValue={today}  />}</Field>
          <Field label="Jatuh tempo (opsional)" help="Kosong: sesuai syarat bayar pemasok.">{(c) => <FormDatePicker {...c} name="due"  />}</Field>
        </div>
        <fieldset className="m-0 grid min-w-0 gap-0 border-0 p-0">
          <legend className="mb-1 font-semibold">Penerimaan yang difakturkan</legend>
          {sup && mine.length === 0 && <p className={hint}>Tidak ada penerimaan yang belum difakturkan untuk pemasok ini.</p>}
          {mine.map((u) => (
            <label key={u.receipt_id} className="flex min-h-[var(--target)] min-w-0 items-center gap-3">
              <input type="checkbox" name="receipt" value={u.receipt_id} defaultChecked className="size-5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{`${u.label} · ${rp(u.grni)}`}</span>
            </label>
          ))}
        </fieldset>
        <FormNotice answer={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Faktur</Button>
      </form>
    </Sheet>
  );
}
export function PayForm({ ctx, branch, invoice, supplier, outstanding, today }: { ctx: RenderedContext; branch: string | null; invoice: string; supplier: string;
  outstanding: number; today: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(payAction, {});
  const id = useId();
  return (
    <Sheet label="Bayar" keep={pending || !!s.error}>
      <form action={act} key={`b${s.n ?? 0}`} aria-label="Bayar faktur" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        <input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="supplier" value={supplier} />
        <div className={grid2}>
          <Field label="Jumlah (Rp)" help={`Sisa ${rp(outstanding)}`}>{(c) => <FormInput {...c} lock="digits" name="amount" required defaultValue={outstanding} placeholder="Masukkan jumlah bayar" />}</Field>
          <div className="grid min-w-0 content-start gap-1">
            <span id={`${id}-m`}>Cara bayar</span>
            <FormSegmented
              name="method"
              defaultValue="bank_transfer"
              aria-labelledby={`${id}-m`}
              options={[
                { value: "bank_transfer", label: "Transfer bank" },
                { value: "cash", label: "Tunai" },
              ]}
            />
          </div>
          <Field label="Tanggal bayar">{(c) => <FormDatePicker {...c} name="date" required defaultValue={today}  />}</Field>
          <Field label="Referensi (opsional)">{(c) => <input {...c} name="reference" maxLength={40} placeholder="Contoh: TRF-20260401" className={input} />}</Field>
        </div>
        <FormNotice answer={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Pembayaran</Button>
      </form>
    </Sheet>
  );
}
export function CreditNoteForm({ ctx, branch, ret, supplier, amount, today }: { ctx: RenderedContext; branch: string | null; ret: string; supplier: string; amount: number; today: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(creditNoteAction, {});
  return (
    <Sheet label="Catat Nota Kredit" keep={pending || !!s.error}>
      <form action={act} key={`c${s.n ?? 0}`} aria-label="Catat nota kredit" className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} /><Key /><BranchField branch={branch} />
        <input type="hidden" name="return" value={ret} /><input type="hidden" name="supplier" value={supplier} />
        <div className={grid2}>
          <Field label="Nomor nota kredit">{(c) => <input {...c} name="number" required maxLength={40} placeholder="Contoh: CN-2026-001" className={input} />}</Field>
          <Field label="Jumlah (Rp)">{(c) => <FormInput {...c} lock="digits" name="amount" required defaultValue={amount || ""} placeholder="Masukkan jumlah nota kredit" />}</Field>
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="date" required defaultValue={today}  />}</Field>
        </div>
        <FormNotice answer={s} />
        <Button type="submit" aria-disabled={pending} className="justify-self-start">Simpan Nota Kredit</Button>
      </form>
    </Sheet>
  );
}
export function ApplyCreditForm({ ctx, credit, invoices }: { ctx: RenderedContext; credit: string; invoices: { id: string; label: string }[] }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(applyCreditAction, {});
  if (invoices.length === 0) return null;
  return (
    <form action={act} key={`k${s.n ?? 0}`} aria-label="Terapkan nota kredit" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="credit" value={credit} />
      <Field label="Terapkan ke faktur">{(c) => (
        <FormCombobox {...c} name="invoice" defaultValue={invoices[0].id} searchPlaceholder="Cari faktur…">{invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</FormCombobox>
      )}</Field>
      <FormNotice answer={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Terapkan</Button>
    </form>
  );
}

// Batalkan (HYG-AUDIT-22): reverse a supplier invoice, payment or credit note with a reason — a second, destructive step naming the amount.
const REVERSE_NOUN = { invoice: "Faktur", payment: "Pembayaran", credit_note: "Nota Kredit" } as const;
export function ReverseForm({ ctx, kind, id, label, amount, effect }: {
  ctx: RenderedContext; kind: keyof typeof REVERSE_NOUN; id: string; label: string; amount: number; effect: string;
}) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(reverseAction, {});
  const [open, setOpen] = useState(false);
  if (s.ok) return <FormNotice answer={s} />;
  if (!open && !s.error && !pending) return <Button type="button" variant="plain" className="justify-self-start text-[var(--danger)]" aria-label={`Batalkan ${label}`} onClick={() => setOpen(true)}>Batalkan…</Button>;
  return (
    <form action={act} key={`v${s.n ?? 0}`} aria-label={`Batalkan ${label}`} className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
      <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Batalkan ${label} senilai ${rp(amount)}? ${effect} Catatan tidak dihapus; pembatalan tercatat dengan alasan.`}</p>
      <Field label="Alasan pembatalan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: nomor faktur salah" className={input} />}</Field>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" variant="destructive" aria-disabled={pending}>{`Batalkan ${REVERSE_NOUN[kind]}`}</Button>
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Kembali</Button>
      </div>
    </form>
  );
}

// Alokasikan (HYG-AUDIT-46): finance; the payment's unallocated remainder to one open invoice of the supplier, or the oldest due first.
export function AllocateForm({ ctx, payment, unallocated, invoices }: { ctx: RenderedContext; payment: string; unallocated: number; invoices: { id: string; label: string }[] }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(allocateAction, {});
  if (s.ok) return <FormNotice answer={s} />;
  if (invoices.length === 0) return <p className={hint}>Belum ada faktur terbuka dari pemasok ini untuk dialokasikan.</p>;
  return (
    <form action={act} key={`l${s.n ?? 0}`} aria-label="Alokasikan pembayaran" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="payment" value={payment} />
      <Field label={`Alokasikan ${rp(unallocated)} ke`}>{(c) => (
        <FormSelect {...c} name="invoice" defaultValue="">
          <option value="">Faktur jatuh tempo terlama dulu</option>
          {invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </FormSelect>
      )}</Field>
      <FormNotice answer={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Alokasikan</Button>
    </form>
  );
}

// Hapus Harapan Kredit (HYG-AUDIT-46): finance only; the supplier will not issue the credit note. Reason, then the shared two-step confirm.
export function WriteOffForm({ ctx, ret, label, amount }: { ctx: RenderedContext; ret: string; label: string; amount: number }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(writeOffAction, {});
  const [open, setOpen] = useState(false);
  if (s.ok) return <FormNotice answer={s} />;
  if (!open && !s.error && !pending) return <Button type="button" variant="plain" className="justify-self-start text-[var(--danger)]" onClick={() => setOpen(true)}>Hapus Harapan Kredit…</Button>;
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label={`Hapus harapan kredit ${label}`} className="grid min-w-0 gap-2 border-t border-[var(--separator)] pt-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="return" value={ret} />
      <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: pemasok menolak menerbitkan nota kredit" className={input} />}</Field>
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <ConfirmSubmit label="Hapus Harapan Kredit" pending={pending}
          ask={(f) => String(f.get("reason") ?? "").trim().length < 3 ? null : `Hapus harapan nota kredit ${label} senilai ${rp(amount)}? Returnya tetap tercatat; kredit ini tidak lagi ditunggu.`} />
        <Button type="button" variant="plain" onClick={() => setOpen(false)}>Kembali</Button>
      </div>
    </form>
  );
}
