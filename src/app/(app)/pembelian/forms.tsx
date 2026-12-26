"use client";
// Pembelian forms (UX-52; T-067). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key (Key, keyed on
// the answer count n). Every form keeps what was typed after a refusal: it stops React's reset, and its pickers are controlled, because a
// picker follows the reset event anyway. A form with a page of its own leaves, once saved, for the page that shows the result (actions.ts leave).
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormFoot, FormGuide, FormRow, FormSection } from "../../../components/templates/form-page";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  allocateAction, applyCreditAction, type BuyFormState, creditNoteAction, payAction, poTransitionAction, returnAction, reverseAction, supplierAction,
  transferActAction, transferSendAction,
} from "./actions";
import { ConfirmSubmit } from "../kasir/confirm";
import { BatchRows } from "../stok/batch-rows";
import { RequestFields } from "./transfer/request-fields";
import { RETURN_REASON, rp } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { formatQtyId, parseQtyId, qtyFits } from "../../../modules/import/sheet";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import { BranchField, FORM, FormEnd, GRID, ONE, stay } from "./form-parts";
import { typedAmount } from "../../../lib/form";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";
type Opt = { id: string; name: string };

// ── Pemasok ────────────────────────────────────────────────────────────────────────────────────────────
export function SupplierForm({ ctx, s0 }: { ctx: RenderedContext; s0?: { id: string; name: string; npwp: string | null; contact_name: string | null; phone: string | null;
  email: string | null; address: string | null; payment_terms_days: number; active: boolean; delivery_weeks: number | null; return_days: number | null } }) {
  const [s, act] = useActionState<BuyFormState, FormData>(supplierAction, {});
  const err = s.fields ?? {};
  return (
    <form action={act} onReset={stay} aria-label={s0 ? `Ubah pemasok ${s0.name}` : "Tambah pemasok"} className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />{s0 && <input type="hidden" name="supplier" value={s0.id} />}
      <FormColumns side={
        <FormSection title="Cara menghubungi" stacked description="Orang dan alamat yang dihubungi saat memesan.">
          <Field label="Kontak (opsional)" error={err.contact}>{(fc) => <FormInput {...fc} name="contact" maxLength={120} defaultValue={s0?.contact_name ?? ""} placeholder="Masukkan nama narahubung" />}</Field>
          <Field label="Telepon (opsional)" error={err.phone}>{(c) => <FormInput {...c} lock="phone" name="phone" defaultValue={s0?.phone ?? ""} placeholder="Contoh: 081234567890" />}</Field>
          <Field label="Email (opsional)" error={err.email}>{(c) => <input {...c} name="email" type="email" defaultValue={s0?.email ?? ""} placeholder="Contoh: sales@pemasok.id" className={input} />}</Field>
          <Field label="Alamat (opsional)" error={err.address}>{(c) => <input {...c} name="address" maxLength={300} defaultValue={s0?.address ?? ""} placeholder="Masukkan alamat pemasok" className={input} />}</Field>
        </FormSection>
      }>
      <FormSection title="Data pemasok" description="Nama dan syarat bayar dipakai di PO dan faktur.">
        <Field label="Nama pemasok" error={err.name}>{(c) => <input {...c} name="name" defaultValue={s0?.name} required minLength={2} maxLength={120} placeholder="Masukkan nama pemasok" className={input} />}</Field>
        <Field label="Syarat bayar (hari)" error={err.terms} help="Jarak dari tanggal faktur ke jatuh tempo.">{(c) => <FormInput {...c} lock="digits" name="terms" defaultValue={s0?.payment_terms_days ?? 30} placeholder="30" />}</Field>
        <Field label="Lama kirim (minggu)" optional error={err.delivery} help="Dari PO sampai barang datang. Dipakai untuk usulan batas stok di Akan Habis.">{(c) => <FormInput {...c} lock="digits" maxLength={2} name="delivery" defaultValue={s0?.delivery_weeks ?? ""} placeholder="Contoh: 2" />}</Field>
        <Field label="Terima retur sampai (hari sebelum kedaluwarsa)" optional error={err.return_days} help="Sesuai kesepakatan dengan pemasok. Kosongkan bila barang hampir kedaluwarsa tidak bisa diretur.">{(c) => <FormInput {...c} lock="digits" maxLength={3} name="return_days" defaultValue={s0?.return_days ?? ""} placeholder="Contoh: 90" />}</Field>
        <Field label="NPWP (opsional)" error={err.npwp}>{(c) => <FormInput {...c} lock="digitCode" maxLength={16} name="npwp" defaultValue={s0?.npwp ?? ""} placeholder="Contoh: 0123456789012345" />}</Field>
        {s0 && (
          <FormRow label="Status">
            <label className="flex min-h-[var(--target)] items-center gap-3 text-sm">
              <input type="checkbox" name="active" value="on" defaultChecked={s0.active} className="size-5 shrink-0" />
              <span>Aktif (dapat dipilih di PO dan penerimaan baru)</span>
            </label>
          </FormRow>
        )}
      </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={s0 ? `/pembelian/pemasok/${s0.id}` : "/pembelian/pemasok"}><SubmitButton>Simpan Pemasok</SubmitButton></FormEnd>
    </form>
  );
}

// ── PO ─────────────────────────────────────────────────────────────────────────────────────────────────
// Tandai Terkirim (the system records that it was sent, the person sends it) is the page's one action (the header; fixed above the tab bar on a phone), so the form adds no box of its own there.
// Once sent it can no longer be changed, only cancelled: so it asks first, with the supplier and the total (`what`).
export function PoSend({ ctx, po, what }: { ctx: RenderedContext; po: string; what: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(poTransitionAction, {});
  return (
    <form action={act} aria-label="Kirim PO" className="contents">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="po" value={po} /><input type="hidden" name="action" value="send" />
      <FormNotice answer={s} className="mb-2 max-w-sm" />
      <ConfirmSubmit label="Tandai Terkirim" variant="default" pending={pending} ask={`Tandai ${what} sudah dikirim? Setelah itu PO tidak bisa diubah lagi.`} />
    </form>
  );
}
// Tutup PO (0294): the supplier will not send the rest, so the order no longer waits.
export function PoClose({ ctx, po, rest }: { ctx: RenderedContext; po: string; rest: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(poTransitionAction, {});
  return (
    <Disclosure summary="Tutup PO, sisanya tidak dikirim lagi">
      <form action={act} onReset={stay} aria-label="Tutup PO" className="mt-1 grid min-w-0 gap-3 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="po" value={po} /><input type="hidden" name="action" value="close" />
        <p className="m-0 max-w-[70ch] text-sm [overflow-wrap:anywhere]">{`Belum datang: ${rest}. Setelah ditutup, PO ini tidak menunggu barang lagi. Yang sudah diterima tidak berubah.`}</p>
        <Field label="Alasan ditutup" className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: stok pemasok habis" className={input} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="outline" pendingLabel="Menutup…" className="justify-self-start">Tutup PO</SubmitButton>
      </form>
    </Disclosure>
  );
}
export function PoCancel({ ctx, po }: { ctx: RenderedContext; po: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(poTransitionAction, {});
  return (
    <Disclosure summary="Batalkan PO ini" tone="danger">
      <form action={act} onReset={stay} aria-label="Batalkan PO" className="mt-1 grid min-w-0 gap-3 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="po" value={po} /><input type="hidden" name="action" value="cancel" />
        <Field label="Alasan pembatalan" className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Tulis alasan pembatalan PO" className={input} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="destructive" pendingLabel="Membatalkan…" className="justify-self-start">Batalkan PO</SubmitButton>
      </form>
    </Disclosure>
  );
}

// ── Retur ──────────────────────────────────────────────────────────────────────────────────────────────
export function ReturnForm({ ctx, branch, suppliers, batches, done, start }: { /** GF-8: the batch it was decided for */ start?: { supplier_id: string; batch_id: string; depot_id: string }; ctx: RenderedContext; branch: string | null; suppliers: Opt[]; done: string;
  batches: { supplier_id: string; batch_id: string; depot_id: string; label: string; open: number; unit: string }[] }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(returnAction, {});
  const [sup, setSup] = useState(start?.supplier_id ?? "");
  const [batch, setBatch] = useState(start ? `${start.batch_id}:${start.depot_id}` : "");
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const left = batches.find((b) => `${b.batch_id}:${b.depot_id}` === batch);
  const over = left && Number(parseQtyId(typed) ?? 0) > left.open ? `Paling banyak ${formatQtyId(left.open)} ${left.unit} yang bisa diretur.` : undefined;
  return (
    <form action={act} onReset={stay} aria-label="Retur ke pemasok" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      <FormColumns side={<FormGuide title="Setelah dicatat" items={["Stok langsung keluar dari gudang.", "Nota kredit ditunggu dari pemasok, lalu dicatat di Utang Pemasok.", "Surat retur dapat dicetak dari daftar Retur, untuk ditandatangani yang menyerahkan dan yang menerima."]} />}>
      <FormSection title="Barang yang dikembalikan">
        <Field label="Pemasok">{(c) => (
          <FormCombobox {...c} name="supplier" required value={sup} onChange={(e) => { setSup(e.target.value); setBatch(""); }} searchPlaceholder="Cari pemasok…">
            <option value="" disabled>Pilih pemasok</option>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Batch" help={sup ? undefined : "Pilih pemasok dulu."}>{(c) => (
          <FormCombobox {...c} name="batch" required value={batch} onChange={(e) => setBatch(e.target.value)} searchPlaceholder="Cari batch…">
            <option value="" disabled>Pilih batch</option>
            {batches.filter((b) => b.supplier_id === sup).map((b) => <option key={b.batch_id + b.depot_id} value={`${b.batch_id}:${b.depot_id}`}>{`${b.label} · dapat diretur ${formatQtyId(b.open)} ${b.unit}`}</option>)}
          </FormCombobox>
        )}</Field>
        <Field label="Jumlah" error={over}>{(c) => <FormInput {...c} lock="none" inputMode="decimal" name="qty" required value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Contoh: 1 atau 2,5" />}</Field>
        <Field label="Alasan">{(c) => (
          <FormSelect {...c} name="reason" required value={reason} onChange={(e) => setReason(e.target.value)}>
            <option value="" disabled>Pilih alasan</option>
            {Object.entries(RETURN_REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Catatan">{(c) => <input {...c} name="note" required minLength={3} maxLength={300} placeholder="Tulis catatan retur" className={input} />}</Field>
      </FormSection>
      </FormColumns>
      {/* HYG-AUDIT-46: stock leaves and a credit expectation opens, so the first press names batch, quantity and supplier (UI-5). An
          incomplete form posts at once so the refusal shows instead of a question. */}
      <FormEnd answer={s} back={done}><ConfirmSubmit label="Catat Retur" variant="default" pending={pending} ask={(f) => {
        const sp = suppliers.find((x) => x.id === f.get("supplier"));
        const b = batches.find((x) => `${x.batch_id}:${x.depot_id}` === f.get("batch"));
        const q = String(f.get("qty") ?? "").trim();
        return sp && b && qtyFits(q, b.open) ? `Retur ${q} ${b.unit} ${b.label} ke ${sp.name}? Stok keluar dari gudang dan nota kredit ditunggu dari pemasok.` : null;
      }} /></FormEnd>
    </form>
  );
}

// ── Transfer ───────────────────────────────────────────────────────────────────────────────────────────
export function TransferForm({ ctx, branch, depots, branches, batches, done, days, wish }: { ctx: RenderedContext; branch: string | null; depots: Opt[]; branches: Opt[]; done: string;
  /** today in each branch */ days: Record<string, string>;
  /** GF-3: answers a Permintaan Barang: where to, and the batches that cover it */ wish?: { /** null: started from one batch (GF-8) */ id: string | null; to: string; from: string | null; rows: { batch: string; quantity: string }[] };
  batches: { depot_id: string; batch_id: string; label: string; medicine: boolean }[] }) {
  const [s, act] = useActionState<BuyFormState, FormData>(transferSendAction, {});
  const [from, setFrom] = useState(wish?.from ?? depots[0]?.id ?? "");
  const [to, setTo] = useState(wish?.to ?? "");
  const [chosen, setChosen] = useState<string[]>(wish?.rows.map((r) => r.batch) ?? []);
  return (
    <form action={act} onReset={stay} aria-label="Kirim transfer" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />{wish?.id && <input type="hidden" name="request" value={wish.id} />}
      <FormColumns side={<FormGuide title="Setelah dikirim" items={["Stok langsung keluar dari depot asal.", "Cabang tujuan menerimanya di halaman Transfer. Stok di sana baru bertambah setelah itu.", "Selama belum diterima, transfer masih dapat dibatalkan dan stoknya kembali."]} />}>
      <FormSection title="Barang yang dikirim">
        <Field label="Dari depot">{(c) => (
          <FormSelect {...c} name="from" required value={from} onChange={(e) => { setFrom(e.target.value); setChosen([]); }}>
            {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </FormSelect>
        )}</Field>
        <Field label="Ke cabang">{(c) => (
          <FormSelect {...c} name="to" required value={to} onChange={(e) => setTo(e.target.value)}>
            <option value="" disabled>Pilih cabang</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormSelect>
        )}</Field>
        <div className="col-span-full min-w-0">
          <BatchRows key={from} options={batches.filter((b) => b.depot_id === from).map((b) => ({ id: b.batch_id, label: b.label }))} qtyName="qty" placeholder="Contoh: 5 atau 2,5" onBatches={setChosen} start={from === wish?.from ? wish.rows : undefined} />
        </div>
      </FormSection>
      {batches.some((b) => chosen.includes(b.batch_id) && b.medicine) && (
        <FormSection title="Permintaan tertulis" description="Ada obat di kiriman ini. Obat dikirim antar cabang hanya bila cabang tujuan kehabisan dan pemasok tidak dapat mengirim, dengan permintaan tertulis dari Apotekernya. Belum ada? Transfer tetap dapat dikirim, lalu catat permintaannya di rincian transfer.">
          <RequestFields err={s.fields ?? {}} today={days[to] ?? ""} required={false} />
        </FormSection>
      )}
      </FormColumns>
      <FormEnd answer={s} back={done}><SubmitButton pendingLabel="Mengirim…">Kirim Transfer</SubmitButton></FormEnd>
    </form>
  );
}
export function TransferActions({ ctx, transfer, canCancel, summary }: { ctx: RenderedContext; transfer: string; canCancel: boolean; summary: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(transferActAction, {});
  if (!canCancel) return null;
  return (
    <form action={act} onReset={stay} aria-label="Tindak lanjut transfer" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="transfer" value={transfer} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {/* HYG-AUDIT-46: a sent transfer's cancel returns the stock to the source depot, so it asks first (UI-5, as PO and count cancel). */}
        <ConfirmSubmit label="Batalkan Transfer" variant="ghost" name="action" value="cancel" pending={pending}
          ask={`Batalkan transfer ${summary}? Stok kembali ke depot asal.`} />
      </div>
    </form>
  );
}

// ── Utang ──────────────────────────────────────────────────────────────────────────────────────────────
// A payment refused keeps its amount, way, date and reference: put back to the whole remainder, a second press would pay another amount.
// Once recorded, the remainder changes and the form starts again from it.
export function PayForm({ ctx, branch, invoice, supplier, outstanding, today }: { ctx: RenderedContext; branch: string | null; invoice: string; supplier: string;
  outstanding: number; today: string }) {
  const [s, act, pending] = useActionState<BuyFormState, FormData>(payAction, {});
  const [method, setMethod] = useState("bank_transfer");
  const [date, setDate] = useState(today);
  const [over, setOver] = useState<BuyFormState>(); // the refusal that was answered: a new question is open, so it no longer stands beside it
  const id = useId();
  return (
    <form action={act} key={outstanding} onReset={stay} aria-label="Bayar faktur" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
      <input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="supplier" value={supplier} /><input type="hidden" name="left" value={outstanding} />
      <div className={GRID}>
        <Field label="Jumlah (Rp)" help={`Sisa ${rp(outstanding)}`}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={outstanding} placeholder="Masukkan jumlah bayar" />}</Field>
        <div className="grid min-w-0 content-start gap-2">
          <span id={`${id}-m`} className={FIELD_LABEL}>Cara bayar</span>
          <FormSegmented
            name="method"
            value={method}
            onValueChange={setMethod}
            aria-labelledby={`${id}-m`}
            options={[
              { value: "bank_transfer", label: "Transfer bank" },
              { value: "cash", label: "Tunai dari Kas Kecil" },
            ]}
          />
        </div>
        <Field label="Tanggal bayar">{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} />}</Field>
        <Field label="Referensi (opsional)">{(c) => <input {...c} name="reference" maxLength={40} placeholder="Contoh: TRF-20260401" className={input} />}</Field>
      </div>
      {!(s.error && over === s) && <FormNotice answer={s} />}
      {/* more than the invoice asks is mostly a typing mistake; when it is not, the rest is an advance to the supplier */}
      <FormFoot><ConfirmSubmit label="Simpan Pembayaran" variant="default" pending={pending} ask={(f) => {
        const amount = typedAmount(String(f.get("amount") ?? ""));
        if (amount > outstanding) setOver(s);
        return amount > outstanding ? `${rp(amount)} lebih besar dari sisa faktur ${rp(outstanding)}. Kelebihan ${rp(amount - outstanding)} dicatat sebagai uang muka ke pemasok ini. Tetap simpan?` : null;
      }} /></FormFoot>
    </form>
  );
}
export function CreditNoteForm({ ctx, branch, ret, supplier, label, amount, today }: { ctx: RenderedContext; branch: string | null; ret: string; supplier: string; label: string; amount: number; today: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(creditNoteAction, {});
  const [date, setDate] = useState(today);
  return (
    <Disclosure summary={<>Catat Nota Kredit<span className="sr-only">{` ${label}`}</span></>}>
      <form action={act} onReset={stay} aria-label="Catat nota kredit" className="grid min-w-0 gap-3 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} />
        <input type="hidden" name="return" value={ret} /><input type="hidden" name="supplier" value={supplier} />
        <div className={GRID}>
          <Field label="Nomor nota kredit">{(c) => <input {...c} name="number" required maxLength={40} placeholder="Contoh: CN-2026-001" className={input} />}</Field>
          <Field label="Jumlah (Rp)" help="Terisi dari nilai stoknya. Ubah sesuai lembar nota kredit pemasok.">{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" required defaultValue={amount || ""} placeholder="Masukkan jumlah nota kredit" />}</Field>
          <Field label="Tanggal">{(c) => <FormDatePicker {...c} name="date" required value={date} onValueChange={setDate} />}</Field>
        </div>
        <FormNotice answer={s} />
        <SubmitButton className="justify-self-start">Simpan Nota Kredit</SubmitButton>
      </form>
    </Disclosure>
  );
}
// `title`: on the page of one invoice the note is named and the invoice is not asked.
export function ApplyCreditForm({ ctx, credit, invoices, title }: { ctx: RenderedContext; credit: string; invoices: { id: string; label: string }[]; title?: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(applyCreditAction, {});
  const [to, setTo] = useState("");
  if (invoices.length === 0) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <form action={act} onReset={stay} aria-label="Terapkan nota kredit" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="credit" value={credit} />
      {title ? <><input type="hidden" name="invoice" value={invoices[0].id} /><p className="m-0 text-sm [overflow-wrap:anywhere]">{title}</p></> : <Field label="Terapkan ke faktur" className="max-w-xl">{(c) => (
        <FormCombobox {...c} name="invoice" value={invoices.some((x) => x.id === to) ? to : invoices[0].id} onChange={(e) => setTo(e.target.value)} searchPlaceholder="Cari faktur…">{invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</FormCombobox>
      )}</Field>}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" pendingLabel="Menerapkan…" className="justify-self-start">{title ? "Potong Faktur Ini" : "Terapkan"}</SubmitButton>
    </form>
  );
}

// Batalkan (HYG-AUDIT-22): reverse a supplier invoice, payment or credit note with a reason, behind a closed row, naming the amount. The row
// stays mounted when it is closed, so a refusal or an unknown outcome keeps its key (HYG-AUDIT-96).
const REVERSE_NOUN = { invoice: "Faktur", payment: "Pembayaran", credit_note: "Nota Kredit", credit_refund: "Uang Kembali" } as const;
export function ReverseForm({ ctx, kind, id, label, amount, effect }: {
  ctx: RenderedContext; kind: keyof typeof REVERSE_NOUN; id: string; label: string; amount: number; effect: string;
}) {
  const [s, act] = useActionState<BuyFormState, FormData>(reverseAction, {});
  if (s.ok) return <FormNotice answer={s} />;
  return (
    <Disclosure tone="danger" summary={<>{`Batalkan ${REVERSE_NOUN[kind]}`}<span className="sr-only">{` (${label})`}</span></>}>
      <form action={act} onReset={stay} aria-label={`Batalkan ${label}`} className="grid min-w-0 gap-2 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} />
        <p className="m-0 max-w-[70ch] text-sm [overflow-wrap:anywhere]">{`Batalkan ${label} senilai ${rp(amount)}? ${effect} Catatan tidak dihapus; pembatalan tercatat dengan alasan.`}</p>
        <Field label="Alasan pembatalan" className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder="Contoh: nomor faktur salah" className={input} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="destructive" pendingLabel="Membatalkan…" className="justify-self-start">{`Batalkan ${REVERSE_NOUN[kind]}`}</SubmitButton>
      </form>
    </Disclosure>
  );
}

// Alokasikan (HYG-AUDIT-46): finance; the payment's unallocated remainder to one open invoice of the supplier, or the oldest due first.
export function AllocateForm({ ctx, payment, unallocated, invoices, only }: { ctx: RenderedContext; payment: string; unallocated: number; invoices: { id: string; label: string }[]; only?: boolean }) {
  const [s, act] = useActionState<BuyFormState, FormData>(allocateAction, {});
  const [to, setTo] = useState("");
  if (unallocated <= 0) return s.ok ? <FormNotice answer={s} /> : null;
  // One invoice may take only a part: what is left can be allocated at once, so the form stays under its answer.
  if (invoices.length === 0) return <><FormNotice answer={s} /><p className={hint}>Tidak ada faktur pemasok ini yang bisa dibayar dengan uang ini sekarang.</p></>;
  return (
    <form action={act} onReset={stay} aria-label="Pakai pembayaran untuk faktur" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="payment" value={payment} />
      {only ? <><input type="hidden" name="invoice" value={invoices[0].id} /><p className="m-0 text-sm tabular-nums">{`Belum dipakai ${rp(unallocated)}`}</p></> : <Field label={`Pakai ${rp(unallocated)} untuk`} className="max-w-xl">{(c) => (
        <FormSelect {...c} name="invoice" value={invoices.some((x) => x.id === to) ? to : ""} onChange={(e) => setTo(e.target.value)}>
          <option value="">Dahulukan yang paling awal jatuh tempo</option>
          {invoices.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
        </FormSelect>
      )}</Field>}
      <FormNotice answer={s} />
      <SubmitButton variant="outline" pendingLabel="Menyimpan…" className="justify-self-start">Pakai untuk Faktur</SubmitButton>
    </form>
  );
}
