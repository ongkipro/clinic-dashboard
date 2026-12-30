"use client";
// Saya › Tagihan Server forms (UX-49; T-103; 0331): Bayar, "Kami potong PPh 23", its slip and taking it back. Bayar posts its rendered context and a fresh idempotency key (remounted after every answer).
// The channel list comes from the server (the provider's list at render); the database re-validates it against the runtime list.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import { FileInput } from "../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { batalPotongAction, type BayarState, bayarAction, buktiPotongAction, potongAction, type PotongState } from "./actions";
import { CHANNEL, rupiah } from "./labels";
import { FormSelect } from "../../../../components/ui/form-select";
import { Key } from "../../../../components/ui/form-key";

export function BayarForm({ ctx, invoice, number, channels, payable }: { ctx: RenderedContext; invoice: string; number: string; channels: string[]; payable?: number }) {
  const [s, act, pending] = useActionState<BayarState, FormData>(bayarAction, {});
  const [picked, setPicked] = useState(s.channel ?? "");
  const channel = channels.includes(picked) ? picked : ""; // a method that left the list is chosen again
  const id = useId();
  return (
    <form action={act} key={`b${invoice}${s.n ?? 0}`} aria-label={`Bayar tagihan ${number}`} className="grid min-w-0 gap-2 min-[700px]:grid-cols-[minmax(0,1fr)_auto] min-[700px]:items-end">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />{payable !== undefined && <input type="hidden" name="seen" value={payable} />}
      <label className="grid gap-2 text-sm font-medium">Metode bayar
        <FormSelect name="channel" required value={channel} onChange={(e) => setPicked(e.target.value)}>
          <option value="" disabled>Pilih metode</option>
          {channels.map((c) => <option key={c} value={c}>{CHANNEL[c] ?? c}</option>)}
        </FormSelect>
      </label>
      <SubmitButton aria-disabled={pending || !channel} aria-describedby={channel ? undefined : `${id}-w`} pendingLabel="Memproses…">Bayar</SubmitButton>
      {!channel && <p id={`${id}-w`} className="m-0 text-xs text-muted-foreground min-[700px]:col-span-2">Pilih metode bayar lebih dulu.</p>}
      {s.error && <p role="alert" className="m-0 text-sm font-medium text-destructive min-[700px]:col-span-2 [overflow-wrap:anywhere]">{s.error}</p>}
    </form>
  );
}

type Bill = { ctx: RenderedContext; invoice: string; number: string };
// The clinic's own tax person decides; `amount` is what the app proposes from the published rate.
export function PotongForm({ ctx, invoice, number, rate, amount, paid }: Bill & { rate: string; amount: number; paid: boolean }) {
  const [s, act] = useActionState<PotongState, FormData>(potongAction, {});
  return (
    <Disclosure summary="Klinik memotong PPh 23">
      <form action={act} key={`p${s.n ?? 0}`} aria-label={`Potong PPh 23 untuk ${number}`} className="grid min-w-0 justify-items-start gap-3 pt-2">
        <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} />
        <p className="m-0 text-sm">{`Usulan aplikasi: ${rate} dari biaya tanpa PPN, yaitu ${rupiah(amount)}. Orang pajak klinik yang memutuskan memotong atau tidak.`}</p>
        <p className="m-0 text-sm text-muted-foreground">{paid
          ? "Tagihan ini sudah dibayar penuh. Setelah bukti potong diterima, nominalnya dipakai untuk tagihan lain yang belum lunas atau tagihan berikutnya."
          : "Klinik membayar sisanya sekarang, menyetor PPh ke negara, lalu mengirim bukti potong di sini."}</p>
        <SubmitButton variant="outline">Kami Potong PPh 23</SubmitButton>
        <FormNotice answer={s} />
      </form>
    </Disclosure>
  );
}
export function BatalPotongForm({ ctx, invoice, number, withholding }: Bill & { withholding: string }) {
  const [s, act] = useActionState<PotongState, FormData>(batalPotongAction, {});
  return (
    <form action={act} aria-label={`Batalkan potongan PPh 23 untuk ${number}`} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="withholding" value={withholding} />
      <SubmitButton variant="ghost">Tidak Jadi Memotong</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}
export function BuktiPotongForm({ ctx, invoice, number, amount, today }: Bill & { amount: number; today: string }) {
  const [s, act] = useActionState<PotongState, FormData>(buktiPotongAction, {});
  const v = s.values ?? {};
  const err = s.fields ?? {};
  return (
    <FormSheet label="Kirim Bukti Potong" note={`PPh 23 untuk tagihan ${number}. Bukti dibuat di Coretax.`} buttonLabel={`Kirim Bukti Potong untuk ${number}`} answer={s}>{(key) => (
      <form action={act} key={`k${s.n ?? 0}`} aria-label={`Kirim bukti potong untuk ${number}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="invoice" value={invoice} />
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2">
          <Field label="Nomor bukti potong" error={err.number}>{(c) => <FormInput {...c} name="number" defaultValue={v.number ?? ""} maxLength={60} placeholder="Seperti di bukti potong" required />}</Field>
          <Field label="Tanggal bukti potong" error={err.date}>{(c) => <FormDatePicker {...c} name="date" defaultValue={v.date ?? today} max={today} required />}</Field>
          <Field label="PPh yang dipotong (Rp)" error={err.amount}>{(c) => <FormInput {...c} lock="digits" preview="rupiah" name="amount" defaultValue={v.amount ?? String(amount)} maxLength={10} required />}</Field>
          <Field label="Berkas (PDF, PNG atau JPEG, paling besar 5 MB)" error={err.file}>{(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}</Field>
        </div>
        <FormNotice answer={s} />
        <SheetButtons save="Kirim Bukti Potong" />
      </form>
    )}</FormSheet>
  );
}
