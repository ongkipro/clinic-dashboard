"use client";
// Forms of P02 and P05 (rulebook 28 to 32): Ajukan Refund, Batalkan Item, Cairkan Saldo, Tarik Refund and Bayar Refund. Each posts its rendered
// context and an idempotency key that is renewed after every known answer (n), and keeps what was typed (kasir/kept.ts).
import Link from "next/link";
import { type ReactNode, useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../components/ui/button";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../components/ui/form-select";
import { FIELD_ERROR, FIELD_INPUT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { Key } from "../../../components/ui/form-key";
import type { RefundCause, RefundLine } from "../../../modules/cashier/receivables/receivables";
import { takeOffSplit } from "../../../modules/cashier/refunds/value";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ConfirmSubmit } from "../kasir/confirm";
import { useKept } from "../kasir/kept";
import { NOT_IN_DRAWER, rp, thousands } from "../kasir/labels";
import { payoutAction, payRefundAction, type PiutangState, refundAction, takeOffAction, withdrawRefundAction } from "./actions";
import { AccountFields, CauseField, choice, DestinationField, hint } from "./refund-fields";
import { cashRefundHold, neverGiven } from "./refund-limit";
import { bankPaid, paidWith, PAY, payWays, providerWords, type ProviderWay, reversible, refundQuestion } from "./refund-model";
import { typedAmount } from "../../../lib/form";

const area = `${FIELD_INPUT} py-2`;
const Told = ({ children }: { children: ReactNode }) => <p role="status" className="m-0 text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{children}</p>;

export function RefundForm({ ctx, invoice, lines, complaints, cashApprover, owner, now, tz }: {
  tz: string; ctx: RenderedContext; invoice: string; lines: RefundLine[]; complaints: { id: string; label: string }[]; cashApprover: string; owner: boolean; now: string;
}) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(refundAction, {});
  const kept = useKept(s);
  const open = lines.filter((l) => !l.blocked);
  const [line, setLine] = useState(open[0]?.id ?? "");
  const [cause, setCause] = useState<RefundCause | "">("");
  const [picked, setDest] = useState<"balance" | "cash">("balance");
  const [agreed, setAgreed] = useState(false);
  const [ret, setRet] = useState(false);
  const [goods, setGoods] = useState<"outside" | "inside">("outside");
  const [harm, setHarm] = useState("");
  const id = useId();
  const err = s.fields ?? {};
  const sel = open.find((l) => l.id === line);
  const later = sel?.paylater ?? 0; // q-market-4: this part goes back through the provider, before any other money of the item
  const dest = later > 0 ? "cash" as const : picked;
  const amount = kept(`amount:${line}`, sel ? thousands(later > 0 ? Math.min(later, sel.room) : sel.room) : "");
  if (!sel) return <p className={hint}>Tidak ada item yang dapat direfund.</p>;
  const asked = typedAmount(amount.value);
  const product = sel.kind !== "service" && !sel.substitution;
  const back = kept("qty", "1").value;
  // Never given, or goods that came back at no more than their own price: not a discount, so to the balance at once.
  const whole = !harm && (ret && product ? asked <= Math.ceil((sel.line_total * typedAmount(back)) / sel.quantity) : neverGiven(sel, asked));
  const hold = dest === "cash" && !sel.delivered && !(harm && sel.units_left < sel.quantity) ? cashRefundHold(sel) : null; // after a complaint the money of what was given goes first (0634)
  const fee = cause === "patient" && asked >= sel.room ? Math.min(sel.fee, asked) : 0;
  const undo = dest === "cash" ? reversible(sel, now, tz) : null;
  const ask = (f: FormData) => refundQuestion({ cause, reason: String(f.get("reason") ?? ""), asked, price: sel.line_total, name: sel.name, whole, given: sel.given });
  return (
    <form action={act} key={`f${s.n ?? 0}`} aria-label="Ajukan refund" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="room" value={sel.room} />
      <FormSection title="Rincian refund" foot={(
        <FormFoot>
          {dest === "balance" ? <ConfirmSubmit label="Refund ke Saldo" variant="default" pending={pending} ask={ask} />
            : <Button type="submit" aria-disabled={pending}>Ajukan Refund Uang</Button>}
        </FormFoot>
      )}>
        <Field label="Item" help={`Dibayar dengan ${paidWith(sel.methods) || "uang muka"}.`}>
          {(c) => (
            <FormCombobox {...c} name="line" value={line} onChange={(e) => setLine(e.target.value)} searchPlaceholder="Cari item…">
              {open.map((l) => <option key={l.id} value={l.id}>{`${l.name} · dapat direfund ${rp(l.room)}`}</option>)}
            </FormCombobox>
          )}
        </Field>
        <CauseField value={cause} onChange={setCause} error={err.cause} />
        <Field label="Jumlah" error={err.amount} help={sel.given > 0 ? `Potongan yang sudah diberikan di item ini: ${rp(sel.given)}.` : undefined}>
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" value={amount.value} onChange={amount.onChange} placeholder="Masukkan jumlah refund" className="tabular-nums" />}
        </Field>
        {later > 0 ? (
          <FormRow label="Dikembalikan ke">
            <input type="hidden" name="destination" value="cash" />
            <p className={hint}>{`Lewat ${providerWords(sel.methods.voucher ? "voucher" : "paylater")}, paling banyak ${rp(later)}. Bukan uang tunai dan bukan saldo. ${owner ? "Staf lain yang mengajukan, lalu Owner menyetujui." : `Perlu persetujuan ${cashApprover}.`}`}</p>
            {later < sel.room && <p className={hint}>Bagian yang dibayar dengan cara lain diajukan sendiri sesudahnya.</p>}
            {fee > 0 && <Told>{`Biaya konsultasi ${rp(fee)} ditagih kembali. Yang dikembalikan lewat penyedia ${rp(asked - fee)}.`}</Told>}
            {err.destination && <p className={FIELD_ERROR}>{err.destination}</p>}
          </FormRow>
        ) : <DestinationField value={dest} onChange={setDest} cause={cause} agreed={agreed} onAgreed={setAgreed} owner={owner} approver={cashApprover} error={err.destination}>
          {dest === "cash" && bankPaid(sel.methods) && <p className={hint}>Yang dulu dibayar lewat EDC, QRIS atau transfer dikembalikan lewat transfer bank, bukan uang tunai.</p>}
          {dest === "cash" && sel.methods.balance > 0 && cause === "patient" && <p className={hint}>Bagian yang dulu dibayar dari saldo kembali ke saldo pasien.</p>}
          {undo && <p className={hint}>{undo}</p>}
          {hold && <p className={hint}>{hold}</p>}
          {fee > 0 && <Told>{`Biaya konsultasi ${rp(fee)} ditagih kembali. Pasien menerima ${rp(asked - fee)}.`}</Told>}
        </DestinationField>}
        {dest === "cash" && later === 0 && <AccountFields kept={kept} errors={err} />}
        <Field label="Alasan" error={err.reason}>
          {(c) => <textarea {...c} name="reason" rows={2} maxLength={500} {...kept("reason")} placeholder="Tulis alasan refund" className={area} />}
        </Field>
        {complaints.length > 0 && (
          <Field label="Keluhan setelah tindakan" optional help="Pilih bila refund ini karena keluhan yang sudah dinilai dokter. Jumlahnya diputuskan Owner.">
            {(c) => (
              <FormSelect {...c} name="complaint" value={harm} onChange={(e) => setHarm(e.target.value)}>
                <option value="">Bukan karena keluhan</option>
                {complaints.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        {product && sel.delivered && (
          <FormRow label="Barang">
            <div className="grid min-w-0 gap-3">
              <label className={choice}><input type="checkbox" name="returned" defaultChecked={ret} onChange={(e) => setRet(e.target.checked)} />Pasien mengembalikan barangnya</label>
              {ret && (
                <>
                  <label htmlFor={`${id}-q`} className="grid min-w-0 content-start gap-2"><span className={FIELD_LABEL}>Jumlah barang kembali</span>
                    <FormInput id={`${id}-q`} lock="digits" name="qty" {...kept("qty", "1")} placeholder="1" />
                  </label>
                  <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
                    <legend className="sr-only">Apakah barang sudah keluar dari klinik</legend>
                    <label className={choice}><input type="radio" name="goods" value="outside" defaultChecked={goods === "outside"} onChange={() => setGoods("outside")} />Sudah dibawa keluar klinik</label>
                    <label className={choice}><input type="radio" name="goods" value="inside" defaultChecked={goods === "inside"} onChange={() => setGoods("inside")} />Belum keluar dari klinik</label>
                  </fieldset>
                  <p className={hint}>{goods === "outside" ? "Barang disimpan terpisah dan tidak dijual lagi." : "Barang disimpan terpisah sampai diperiksa apoteker."}</p>
                </>
              )}
            </div>
          </FormRow>
        )}
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

/** Batalkan Item: what is not paid yet is cancelled, what is paid covers the other items first, and only the rest needs a choice. */
export function TakeOffForm({ ctx, invoice, lines, owed, approver, owner }: {
  ctx: RenderedContext; invoice: string; lines: RefundLine[]; /** takeOffOwed */ owed: number; approver: string; owner: boolean;
}) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(takeOffAction, {});
  const kept = useKept(s);
  const open = lines.filter((l) => l.take_off === null);
  const [line, setLine] = useState(open[0]?.id ?? "");
  const [cause, setCause] = useState<RefundCause | "">("");
  const [dest, setDest] = useState<"balance" | "cash">("balance");
  const [agreed, setAgreed] = useState(false);
  const err = s.fields ?? {};
  const back = <Link href={`/kasir/${invoice}`} className={`${buttonVariants({ variant: s.ok ? "default" : "ghost" })} no-underline`}>{s.ok ? "Buka Tagihan" : "Kembali"}</Link>;
  if (s.ok) return <FormSection title="Item dibatalkan" stacked foot={<FormFoot>{back}</FormFoot>}><FormNotice answer={s} /></FormSection>;
  const sel = open.find((l) => l.id === line) ?? open[0];
  if (!sel) return <FormSection title="Tidak ada item yang bisa dibatalkan" stacked foot={<FormFoot>{back}</FormFoot>}><p className={hint}>Alasannya ada di setiap item tagihan.</p></FormSection>;
  const q = kept(`qty:${sel.id}`, String(sel.units_left));
  const quantity = Math.min(Math.max(1, typedAmount(q.value) || 1), Math.max(1, sel.units_left));
  const { cancelled, covered: cover, rest } = takeOffSplit(sel, quantity, owed);
  const told = [cancelled > 0 && `${rp(cancelled)} tidak ditagih lagi.`, cover > 0 && `${rp(cover)} yang sudah dibayar pindah ke item lain di tagihan ini.`,
    rest > 0 && `${rp(rest)} dikembalikan ke pasien.`].filter(Boolean).join(" ");
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label="Batalkan item" className="min-w-0">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="invoice" value={invoice} /><input type="hidden" name="units" value={sel.units_left} />
      <input type="hidden" name="paid" value={sel.paid} /><input type="hidden" name="cancelled" value={sel.cancelled} />
      <input type="hidden" name="moved" value={sel.moved} /><input type="hidden" name="total" value={sel.line_total} /><input type="hidden" name="owed" value={owed} />
      <FormSection title="Item yang dibatalkan" foot={(
        <FormFoot>
          {back}
          <ConfirmSubmit label="Batalkan Item" pending={pending} ask={`Batalkan ${quantity > 1 ? `${quantity} ` : ""}${sel.name}? ${told} Tidak dapat dikembalikan.`} />
        </FormFoot>
      )}>
        <Field label="Item">
          {(c) => (
            <FormCombobox {...c} name="line" value={sel.id} onChange={(e) => setLine(e.target.value)} searchPlaceholder="Cari item…">
              {open.map((l) => <option key={l.id} value={l.id}>{`${l.name} · ${rp(l.line_total)}`}</option>)}
            </FormCombobox>
          )}
        </Field>
        {sel.units_left > 1 ? (
          <Field label="Jumlah" error={err.qty} help={`Belum diberikan: ${sel.units_left}.`}>
            {(c) => <FormInput {...c} lock="digits" name="qty" value={q.value} onChange={q.onChange} placeholder={String(sel.units_left)} className="tabular-nums" />}
          </Field>
        ) : <input type="hidden" name="qty" value="1" />}
        <CauseField value={cause} onChange={setCause} error={err.cause} />
        <FormRow label="Yang terjadi"><Told>{told}</Told></FormRow>
        {rest > 0 && (
          <DestinationField value={dest} onChange={setDest} cause={cause} agreed={agreed} onAgreed={setAgreed} owner={owner} approver={approver} error={err.destination}>
            {dest === "cash" && <p className={hint}>Yang dulu dibayar tunai kembali tunai. Yang lain lewat transfer bank.</p>}
          </DestinationField>
        )}
        {rest > 0 && dest === "cash" && <AccountFields kept={kept} errors={err} />}
        <Field label="Alasan" error={err.reason}>
          {(c) => <textarea {...c} name="reason" rows={2} maxLength={500} {...kept("reason")} placeholder="Contoh: pasien batal satu tindakan" className={area} />}
        </Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

/** `waiting`: another payout of this balance is still open; it may take the cash first, so the split is only what it is now. */
export function PayoutForm({ ctx, patient, branch, room: all, cash, paylater = 0, provider, waiting = false, approver }: { provider?: ProviderWay; ctx: RenderedContext; patient: string; branch: string | null; room: number; cash: number; paylater?: number; waiting?: boolean; approver: string }) {
  const room = paylater > 0 ? Math.min(paylater, all) : all; // q-market-4: this part goes back through the provider, before any other money
  const [s, act, pending] = useActionState<PiutangState, FormData>(payoutAction, {});
  const kept = useKept(s);
  const [cause, setCause] = useState<RefundCause | "">("");
  const err = s.fields ?? {};
  const amount = kept("amount", thousands(room));
  const asked = Math.min(typedAmount(amount.value), room);
  const bank = asked - Math.min(cash, asked);
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Cairkan saldo" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="patient" value={patient} />{branch && <input type="hidden" name="branch" value={branch} />}
      <input type="hidden" name="seen" value={all} />
      <FormSection title="Pencairan" description={`Disetujui ${approver}, lalu dibayar paling lambat hari ketujuh.`} foot={(
        <FormFoot>
          <Link href={`/kasir/paket-saldo/${patient}`} className={`${buttonVariants({ variant: "outline" })} no-underline`}>Batal</Link>
          <Button type="submit" aria-disabled={pending}>Ajukan Pencairan</Button>
        </FormFoot>
      )}>
        <Field label="Jumlah" error={err.amount} help={`Paling banyak ${rp(room)}.`}>
          {(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="amount" value={amount.value} onChange={amount.onChange} placeholder="Masukkan jumlah" className="tabular-nums" />}
        </Field>
        {paylater > 0 && <FormRow label="Cara dibayar"><Told>{`Lewat ${providerWords(provider)}, bukan tunai atau transfer.${all > room ? ` Sisa ${rp(all - room)} diajukan sendiri sesudahnya.` : ""}`}</Told></FormRow>}
        {paylater === 0 && asked > 0 && <FormRow label="Cara dibayar" help={`Mengikuti asal uangnya. Uang tunai dihitung terpakai lebih dulu.${waiting ? " Bisa berubah bila pencairan lain dibayar lebih dulu." : ""}`}><Told>
          {bank === 0 ? `${rp(asked)} tunai.` : bank === asked ? `${rp(asked)} lewat transfer bank.` : `${rp(asked - bank)} tunai dan ${rp(bank)} lewat transfer bank.`}
        </Told></FormRow>}
        <CauseField value={cause} onChange={setCause} error={err.cause} help="Kenapa saldo ini dicairkan." />
        {paylater === 0 && <AccountFields kept={kept} errors={err} />}
        <Field label="Alasan" error={err.reason}>
          {(c) => <textarea {...c} name="reason" rows={2} maxLength={500} {...kept("reason")} placeholder="Contoh: pasien pindah kota" className={area} />}
        </Field>
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

export function PayRefundForm({ ctx, refund, money, cash, held, provider = null }: { held: boolean; ctx: RenderedContext; refund: string; money: number | null; cash: number | null; provider?: ProviderWay | null }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(payRefundAction, {});
  const kept = useKept(s);
  const ways = payWays(money, cash, provider, held);
  const [picked, setPicked] = useState<keyof typeof PAY>(ways[0]);
  const method = ways.includes(picked) ? picked : ways[0];
  const err = s.fields ?? {};
  const told = money === null ? null : provider ? `Ajukan ${rp(money)} lewat aplikasi ${providerWords(provider)}, lalu catat nomor referensinya di sini.` : method === "split" ? `Serahkan ${rp(cash)} tunai dan transfer ${rp(money - (cash ?? 0))}.` : method === "cash" ? `Serahkan ${rp(money)} tunai.` : `Transfer ${rp(money)}.`;
  return (
    <form action={act} key={`p${s.n ?? 0}`} aria-label="Bayar refund" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refund" value={refund} />
      <FormSection title="Bayar Refund" description="Sudah disetujui. Kembalikan uangnya, lalu catat di sini." foot={<FormFoot><Button type="submit" aria-disabled={pending}>Catat Sudah Dibayar</Button></FormFoot>}>
        <Field label="Cara bayar" help={!held && !provider && (cash === null || cash > 0) ? NOT_IN_DRAWER : ways[0] === "transfer" ? "Pasien tidak membayar tagihan ini dengan tunai, jadi uangnya kembali lewat transfer." : undefined}>
          {(c) => (
            <FormSelect {...c} name="method" value={method} onChange={(e) => setPicked(e.target.value as keyof typeof PAY)}>
              {ways.map((w) => <option key={w} value={w}>{PAY[w]}</option>)}
            </FormSelect>
          )}
        </Field>
        {told && <FormRow label="Yang dibayar"><Told>{told}</Told></FormRow>}
        {method !== "cash" && !provider && <Field label="Bank" error={err.bank}>{(c) => <FormInput {...c} lock="letters" name="bank" {...kept("bank")} maxLength={60} placeholder="Contoh: BCA" />}</Field>}
        {method !== "cash" && <Field label="No. referensi" error={err.reference}>{(c) => <FormInput {...c} name="reference" {...kept("reference")} maxLength={60} placeholder={provider ? "Nomor referensi pengembalian" : "Nomor referensi transfer"} />}</Field>}
        <FormNotice answer={s} />
      </FormSection>
    </form>
  );
}

export function WithdrawForm({ ctx, refund, approval, amount }: { ctx: RenderedContext; refund: string; /** nobody decided it yet: the request is taken back */ approval?: string; amount: number }) {
  const [s, act, pending] = useActionState<PiutangState, FormData>(withdrawRefundAction, {});
  return (
    <form action={act} key={`w${s.n ?? 0}`} aria-label="Tarik refund" className="min-w-0">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="refund" value={refund} />{approval && <input type="hidden" name="approval" value={approval} />}
      <FormSection title="Tidak jadi" description="Tarik bila pasien batal atau uangnya sudah terpakai. Tidak ada uang yang keluar." stacked>
        <FormNotice answer={s} />
        <ConfirmSubmit label="Tarik Refund" variant="outline" pending={pending} ask={`Refund ${rp(amount)} ditarik dan tidak dibayar. Lanjutkan?`} />
      </FormSection>
    </form>
  );
}
