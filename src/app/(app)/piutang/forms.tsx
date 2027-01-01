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
import { FIELD_HINT, FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { typedAmount } from "../../../lib/form";
import type { TenderMethod } from "../../../modules/cashier/kasir/kasir";
import { rp, TENDER_BLOCKED, thousands } from "../kasir/labels";
import { CardFields, ReferenceFields } from "../kasir/card-fields";
import type { Helping } from "../kasir/drawer";
import { DrawerQuestion, PaidInto, useDrawer } from "../kasir/drawer-question";
import { enterMoves } from "../kasir/enter";
import { useKept, useKeptCard } from "../kasir/kept";
import { MethodChips } from "../kasir/method-chips";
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
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="seen" value={amount} />
      <FormNotice answer={s} />
      <Button type="submit" aria-disabled={pending} variant="outline" size="sm" className="justify-self-end">{`Jadikan Piutang ${rp(amount)}`}</Button>
    </form>
  );
}

// office: finance mostly records a transfer; cash would open a drawer of its own, which is said before it happens.
// balance: what the patient has left; null when it is not known here. The server checks every amount again.
export function CollectForm({ ctx, receivable, open, balance = null, office = false, paylater = false, helping = null }: { /** the colleague's drawer cash goes into, shown before the press */ helping?: Helping | null; ctx: RenderedContext; receivable: string; open: number; balance?: number | null; office?: boolean; paylater?: boolean }) {
  const [s, act] = useActionState<PiutangState, FormData>(collectAction, {});
  const drawer = useDrawer(s, helping);
  const kept = useKept(s);
  const usual: TenderMethod = office ? "transfer" : "cash";
  const [method, setPicked] = useState<TenderMethod>(usual);
  const [card, setCard] = useKeptCard(s);
  const empty = balance !== null && balance < 1;
  if (method === "balance" && empty) setPicked(usual); // the balance is gone: moved once, so a later balance does not choose Saldo by itself
  const err = s.fields ?? {};
  const amount = kept("amount", thousands(method === "balance" && balance !== null ? Math.min(open, balance) : open)), tendered = kept("tendered");
  const sum = typedAmount(amount.value), given = typedAmount(tendered.value);
  const short = method === "balance" && balance !== null && sum > balance; // a warning: the balance is as old as the page, the server decides
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Terima pembayaran piutang" onKeyDown={enterMoves} className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={receivable} /><input type="hidden" name="seen" value={open} /><input type="hidden" name="method" value={method} />
      <div className="grid min-w-0 gap-2">
        <MethodChips label="Metode bayar" value={method} methods={[...(["cash", "qris_manual", "edc", "transfer"] as const).map((m) => ({ method: m, available: true })), { method: "balance", available: !empty }, ...(paylater ? [{ method: "paylater" as const, available: true }] : [])]}
          onPick={(m) => { setPicked(m); if (m === "balance" && balance !== null && sum > balance) amount.onChange({ target: { value: thousands(balance) } } as React.ChangeEvent<HTMLInputElement>); }} />
        {err.method && <p role="alert" className="m-0 text-sm text-destructive">{err.method}</p>}
        {office && method === "cash" && !drawer.helping && !drawer.changed && drawer.drawers.length === 0 && <p className={FIELD_HINT}>Uangnya masuk ke laci atas nama Anda. Hitung dan tutup laci itu di Shift Kasir.</p>}
        {empty ? <p className={FIELD_HINT}>{`Saldo: ${TENDER_BLOCKED.balance}. Muat ulang halaman setelah saldo diisi.`}</p> : balance !== null && <p className={`${FIELD_HINT} tabular-nums`}>{`Pasien punya saldo ${rp(balance)}.`}</p>}
      </div>
      <Field label={`Jumlah (sisa ${rp(open)})`} error={err.amount}>
        {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" value={amount.value} onChange={amount.onChange} placeholder="Masukkan jumlah pembayaran" className="tabular-nums" />}
      </Field>
      {method === "edc" && <CardFields value={card} onChange={setCard} />}
      <ReferenceFields method={method} kept={kept} errors={err} />
      {method === "cash" && (
        <Field label="Uang diterima dari pasien" help={given > sum ? <span className="tabular-nums">{`Kembalian ${rp(given - sum)}`}</span> : tendered.value === "" ? "Kosongkan jika uang pas." : undefined} error={err.tendered}>
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="tendered" value={tendered.value} onChange={tendered.onChange} placeholder="Contoh: 500.000" className="tabular-nums" />}
        </Field>
      )}
      <p className="m-0 flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 text-sm tabular-nums">
        <span className="text-muted-foreground">Sisa setelah pembayaran ini</span> <span className="font-semibold" aria-live="polite">{rp(Math.max(0, open - sum))}</span>
      </p>
      <DrawerQuestion d={drawer} cash={method === "cash"} />
      <FormNotice answer={s} />
      {s.drawer && !(method === "cash" && drawer.helping?.name === s.drawer) && <PaidInto name={s.drawer} />}
      {s.receipt && <div className="justify-self-start"><PrintSlip receipt={s.receipt} size="sm" /></div>}
      <SubmitButton pendingLabel="Memproses…" aria-disabled={sum < 1 || sum > open} className="w-full">{`Terima ${rp(sum)}`}</SubmitButton>
      {sum > open && <p role="alert" className="m-0 text-sm text-destructive">Jumlahnya melebihi sisa piutang.</p>}
      {short && <p role="status" className="m-0 text-sm text-warning">{`Saldo pasien ${rp(balance)}. Kurangi jumlahnya, sisanya diterima dengan cara lain.`}</p>}
      {sum < 1 && <p className={FIELD_HINT}>Isi jumlah yang diterima dulu.</p>}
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
          <ContextFields ctx={ctx} /><input type="hidden" name="key" value={k.key} /><input type="hidden" name="seen" value={open} /><input type="hidden" name="receivable" value={receivable} />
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
            <SubmitButton variant={owner ? "destructive" : "default"} pendingLabel="Memproses…">{label}</SubmitButton>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
