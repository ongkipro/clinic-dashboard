"use client";
// Piutang forms (UX-14; T-078); the refund forms are in refund-forms.tsx. Each write form posts its rendered context and a fresh idempotency key (remounted
// after every answer: n). A destructive write-off names the amount on its button and needs a typed reason.
import { useActionState, useId, useState } from "react";
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "../../../components/ui/alert-dialog";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  collectAction, convertAction, type PiutangState, requestWriteOffAction, writeOffAction,
} from "./actions";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { rp, thousands } from "../kasir/labels";
import { CardFields, ReferenceFields } from "../kasir/card-fields";
import { enterMoves } from "../kasir/enter";
import { useKept, useKeptCard } from "../kasir/kept";
import { PrintSlip } from "../kasir/print-slip";
import { FormNotice } from "../../../components/ui/form-notice";
import { Field } from "../../../components/ui/field";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;
const field = "grid min-w-0 content-start gap-2";

export function ConvertForm({ ctx, visit, amount }: { ctx: RenderedContext; visit: string; amount: number }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(convertAction, {});
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Jadikan piutang" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <FormNotice answer={s} />
      <Button type="submit" aria-disabled={pending} variant="outline" size="sm" className="justify-self-end">{`Jadikan Piutang ${rp(amount)}`}</Button>
    </form>
  );
}

// office: finance mostly records a transfer; cash would open a drawer of its own, which is said before it happens.
export function CollectForm({ ctx, receivable, open, office = false, paylater = false }: { ctx: RenderedContext; receivable: string; open: number; office?: boolean; paylater?: boolean }) {
  const [s, act] = useActionState<PiutangState, FormData>(collectAction, {});
  const kept = useKept(s);
  const [method, setMethod] = useState(office ? "transfer" : "cash");
  const [card, setCard] = useKeptCard(s);
  const err = s.fields ?? {};
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Terima pembayaran piutang" onKeyDown={enterMoves} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={receivable} />
      <Field label="Metode" help={office && method === "cash" ? "Uangnya masuk ke laci atas nama Anda. Hitung dan tutup laci itu di Shift Kasir." : undefined} error={err.method}>
        {(c) => (
          <FormSelect {...c} name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Tunai</option><option value="qris_manual">QRIS</option><option value="edc">EDC</option><option value="transfer">Transfer</option><option value="balance">Saldo pasien</option>{paylater && <option value="paylater">Paylater</option>}
          </FormSelect>
        )}
      </Field>
      <Field label={`Jumlah (sisa ${rp(open)})`} error={err.amount}>
        {(c) => <FormInput {...c} lock="rupiah" name="amount" {...kept("amount", thousands(open))} placeholder="Masukkan jumlah pembayaran" className="tabular-nums" />}
      </Field>
      {method === "edc" && <CardFields value={card} onChange={setCard} />}
      <ReferenceFields method={method} kept={kept} errors={err} />
      {method === "cash" && (
        <Field label="Uang diterima dari pasien" help="Kosongkan jika uang pas." error={err.tendered}>
          {(c) => <FormInput {...c} lock="rupiah" name="tendered" {...kept("tendered")} placeholder="Contoh: 500.000" className="tabular-nums" />}
        </Field>
      )}
      <FormNotice answer={s} />
      {s.receipt && <div className="justify-self-start"><PrintSlip receipt={s.receipt} size="sm" /></div>}
      <SubmitButton pendingLabel="Memproses…" className="w-full">Terima Pembayaran</SubmitButton>
    </form>
  );
}

// Write-off (R3: money): the reason and the send button sit in a dialog that names the amount, opened by one quiet button. The key, the
// reason and the answer live outside the dialog: closing it after an unknown outcome and opening it again must send the same key.
export function WriteOffForm({ ctx, receivable, open, owner }: { ctx: RenderedContext; receivable: string; open: number; owner: boolean }) {
  const [s, act] = useActionState<PiutangState, FormData>(owner ? writeOffAction : requestWriteOffAction, {});
  const n = s.n ?? 0;
  const [k, setK] = useState(() => ({ n, key: crypto.randomUUID() }));
  if (k.n !== n) setK({ n, key: crypto.randomUUID() }); // a new key only when the action moves n on, as in the other forms
  const [reason, setReason] = useState("");
  const id = useId();
  const label = owner ? `Hapus Buku ${rp(open)}` : "Ajukan Hapus Buku";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant={owner ? "destructive" : "outline"} className="justify-self-start">{label}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-y-auto data-[size=default]:max-w-md data-[size=default]:sm:max-w-md">
        <form action={act} aria-label={owner ? "Hapus buku piutang" : "Ajukan hapus buku"} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} /><input type="hidden" name="key" value={k.key} /><input type="hidden" name="receivable" value={receivable} />
          <AlertDialogHeader>
            <AlertDialogTitle>{owner ? `Hapus buku piutang ${rp(open)}?` : `Ajukan hapus buku ${rp(open)}?`}</AlertDialogTitle>
            <AlertDialogDescription>{owner ? "Piutang ditutup dan tidak dapat dibuka lagi." : "Owner memutuskan. Jika disetujui, piutang ditutup dan tidak dapat dibuka lagi."}</AlertDialogDescription>
          </AlertDialogHeader>
          <label htmlFor={`${id}-r`} className={field}><span className={FIELD_LABEL}>{owner ? "Alasan (minimal 10 huruf)" : "Alasan"}</span>
            <textarea id={`${id}-r`} name="reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan hapus buku" className={`${input} py-2`} />
          </label>
          <FormNotice answer={s} />
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Batal</AlertDialogCancel>
            <SubmitButton variant={owner ? "destructive" : "default"} pendingLabel="Memproses…">{owner ? `Ya, ${label}` : label}</SubmitButton>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
