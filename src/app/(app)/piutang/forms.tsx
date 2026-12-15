"use client";
// Piutang & Refund forms (UX-14; T-078). Each write form posts its rendered context and a fresh idempotency key (remounted
// after every answer: n). A destructive write-off names the amount on its button and needs a typed reason.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { RefundLine } from "../../../modules/cashier/receivables/receivables";
import {
  collectAction, convertAction, payRefundAction, type PiutangState, refundAction, requestWriteOffAction, writeOffAction,
} from "./actions";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { rp, thousands } from "../kasir/labels";
import { ConfirmSubmit } from "../kasir/confirm";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const field = "grid min-w-0 content-start gap-1";

function Notice({ s }: { s: PiutangState }) {
  return (
    <>
      <RefusalAlert state={s} />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// Ajukan Refund: a line, the amount (default the room), Tujuan (Saldo pasien preselected, or Tunai), the reason, and for a
// delivered product the units back to stock. A refund to the balance settles at once, so it asks first (HYG-AUDIT-39 W7); the owner
// refunds to the balance only (refund_request refuses an owner's cash refund), so Tunai is not offered to the owner.
const amountOf = (f: FormData) => { const v = String(f.get("amount") ?? "").replace(/\D/g, ""); return v ? rp(Number(v)) : "Rp0"; };
export function RefundForm({ ctx, lines, cashApprover, owner }: { ctx: RenderedContext; lines: RefundLine[]; cashApprover: string; owner: boolean }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(refundAction, {});
  const open = lines.filter((l) => !l.blocked);
  const [line, setLine] = useState(open[0]?.id ?? "");
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [dest, setDest] = useState<"balance" | "cash">("balance");
  const [ret, setRet] = useState(false);
  const id = useId();
  const sel = open.find((l) => l.id === line);
  if (open.length === 0) return <p className={hint}>Tidak ada baris yang dapat direfund.</p>;
  return (
    <form action={act} key={`f${s.n ?? 0}`} aria-label="Ajukan refund" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      <label htmlFor={`${id}-l`} className={field}><span>Baris tagihan</span>
        <FormCombobox id={`${id}-l`} name="line" value={line} onChange={(e) => setLine(e.target.value)} searchPlaceholder="Cari baris tagihan…">
          {open.map((l) => <option key={l.id} value={l.id}>{`${l.name} · dapat direfund ${rp(l.room)}`}</option>)}
        </FormCombobox>
      </label>
      <label htmlFor={`${id}-a`} className={field}><span>Jumlah</span>
        <FormInput id={`${id}-a`} lock="rupiah" name="amount" defaultValue={sel ? thousands(sel.room) : ""} placeholder="Masukkan nominal refund" key={line} className="tabular-nums" />
      </label>
      <fieldset className="grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1">Tujuan</legend>
        <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="destination" value="balance" defaultChecked={dest === "balance"} onChange={() => setDest("balance")} />Saldo pasien</label>
        {owner
          ? <p className={hint}>Owner merefund ke saldo pasien; refund tunai diajukan FO/kasir atau keuangan.</p>
          : <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="destination" value="cash" defaultChecked={dest === "cash"} onChange={() => setDest("cash")} />Tunai</label>}
        {dest === "cash" && <p className={hint}>{`Refund tunai perlu persetujuan ${cashApprover}.`}</p>}
      </fieldset>
      <label htmlFor={`${id}-r`} className={field}><span>Alasan</span>
        <textarea id={`${id}-r`} name="reason" rows={2} maxLength={500} placeholder="Tulis alasan refund" className={`${input} py-2`} />
      </label>
      {sel?.delivered && (
        <div className="grid min-w-0 gap-2">
          <label className="flex min-h-[44px] items-center gap-2"><input type="checkbox" name="returned" defaultChecked={ret} onChange={(e) => setRet(e.target.checked)} />Barang kembali utuh dan layak jual</label>
          {ret && <label htmlFor={`${id}-q`} className={field}><span>Jumlah barang kembali</span><FormInput id={`${id}-q`} lock="digits" name="qty" defaultValue="1" placeholder="1" /></label>}
        </div>
      )}
      <Notice s={s} />
      {dest === "balance"
        ? <ConfirmSubmit label="Refund ke Saldo" variant="default" pending={pending}
            ask={(f) => `Refund ${amountOf(f)} untuk ${open.find((l) => l.id === f.get("line"))?.name ?? "baris tagihan ini"} langsung masuk saldo pasien dan tidak dapat dibatalkan. Lanjutkan?`} />
        : <Button type="submit" aria-disabled={pending} className="justify-self-start">Ajukan Refund Tunai</Button>}
    </form>
  );
}

export function PayRefundForm({ ctx, refund }: { ctx: RenderedContext; refund: string }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(payRefundAction, {});
  const [method, setMethod] = useState("cash");
  const id = useId();
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Bayar refund" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refund" value={refund} />
      <label htmlFor={`${id}-m`} className={field}><span>Metode</span>
        <FormSelect id={`${id}-m`} name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Tunai</option><option value="transfer">Transfer</option>
        </FormSelect>
      </label>
      {method === "transfer" && (
        <>
          <label htmlFor={`${id}-b`} className={field}><span>Bank</span><FormInput id={`${id}-b`} lock="letters" name="bank" maxLength={60} placeholder="Contoh: BCA" /></label>
          <label htmlFor={`${id}-f`} className={field}><span>No. referensi</span><FormInput id={`${id}-f`} name="reference" maxLength={60} placeholder="Masukkan nomor referensi transfer" /></label>
        </>
      )}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Bayar Refund</Button>
    </form>
  );
}

export function ConvertForm({ ctx, visit, amount }: { ctx: RenderedContext; visit: string; amount: number }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(convertAction, {});
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Jadikan piutang" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">{`Jadikan Piutang ${rp(amount)}`}</Button>
    </form>
  );
}

export function CollectForm({ ctx, receivable, open }: { ctx: RenderedContext; receivable: string; open: number }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(collectAction, {});
  const [method, setMethod] = useState("cash");
  const id = useId();
  return (
    <form action={act} key={`t${s.n ?? 0}`} aria-label="Terima pembayaran piutang" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={receivable} />
      <label htmlFor={`${id}-m`} className={field}><span>Metode</span>
        <FormSelect id={`${id}-m`} name="method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="cash">Tunai</option><option value="edc">EDC</option><option value="transfer">Transfer</option><option value="balance">Saldo pasien</option>
        </FormSelect>
      </label>
      <label htmlFor={`${id}-a`} className={field}><span>{`Jumlah (sisa ${rp(open)})`}</span>
        <FormInput id={`${id}-a`} lock="rupiah" name="amount" defaultValue={thousands(open)} placeholder="Masukkan jumlah pembayaran" className="tabular-nums" />
      </label>
      {method === "cash" && <label htmlFor={`${id}-u`} className={field}><span>Uang diterima</span><FormInput id={`${id}-u`} lock="rupiah" name="tendered" placeholder="Kosongkan jika uang pas" className="tabular-nums" /></label>}
      <Notice s={s} />
      <Button type="submit" aria-disabled={pending} className="justify-self-start">Terima Pembayaran</Button>
    </form>
  );
}

export function WriteOffForm({ ctx, receivable, open, owner }: { ctx: RenderedContext; receivable: string; open: number; owner: boolean }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(owner ? writeOffAction : requestWriteOffAction, {});
  const id = useId();
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label={owner ? "Hapus buku piutang" : "Ajukan hapus buku"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="receivable" value={receivable} />
      <label htmlFor={`${id}-r`} className={field}><span>{owner ? "Alasan (minimal 10 karakter)" : "Alasan"}</span>
        <textarea id={`${id}-r`} name="reason" rows={2} maxLength={500} placeholder="Tulis alasan hapus buku" className={`${input} py-2`} />
      </label>
      <Notice s={s} />
      {/* H-12: Terima Pembayaran is the page's one tinted action; the request to write off is a section action (outline). */}
      {owner
        ? <ConfirmSubmit label={`Hapus Buku ${rp(open)}`} pending={pending}
            ask={`Yakin hapus buku piutang ${rp(open)}? Piutang ditutup dan tidak dapat dibuka lagi.`} />
        : <Button type="submit" variant="outline" aria-disabled={pending} className="justify-self-start">Ajukan Hapus Buku</Button>}
    </form>
  );
}
