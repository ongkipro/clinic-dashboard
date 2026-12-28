"use client";
// The sheets of an unpaid online booking and of a late patient (P08).
import { Field } from "../../../components/ui/field";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormTimePicker } from "../../../components/ui/form-time";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import { ContextFields } from "../../../components/context-fields";
import { useTyped } from "../keluhan/typed";
import { PaperSheet } from "../pelimpahan/forms";
import type { PaperState } from "../pelimpahan/run";
import { ZONE } from "./labels";
import { againAction, arriveLateAction, endHoldAction, lateMoneyAction, noRoomAction, proofAction, releaseAction, waiveAction } from "./hold-actions";

type Base = { ctx: RenderedContext; id: string };
type Typed = (name: string, first?: string) => string;
const grid2 = "grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 min-[700px]:grid-cols-2";
const Ref = ({ typed }: { typed: Typed }) => (
  <Field label="Nomor referensi" help="Dari bukti bayar pasien.">{(c) => <input {...c} name="reference" required minLength={6} maxLength={60} defaultValue={typed("reference")} placeholder="Contoh: TRF-20270104-01" className={FIELD_INPUT} />}</Field>
);
const Why = ({ typed, example }: { typed: Typed; example: string }) => (
  <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} defaultValue={typed("reason")} placeholder={example} className={FIELD_INPUT} />}</Field>
);

export const ProofForm = ({ ctx, id }: Base) => (
  <PaperSheet ctx={ctx} action={proofAction} label="Catat Bukti Bayar" save="Simpan Bukti" hidden={{ id }} note="Slot tetap ditahan sampai jam janji sambil uangnya dicek. DP baru diterima di Kasir setelah uangnya masuk.">{(typed) => <Ref typed={typed} />}</PaperSheet>
);
export const EndHoldForm = ({ ctx, id }: Base) => (
  <PaperSheet ctx={ctx} action={endHoldAction} label="Lepas Tahanan" hidden={{ id }} note="Jamnya langsung bisa dipakai pasien lain. Ini tidak dicatat sebagai tidak datang.">{(typed) => <Why typed={typed} example="Contoh: Pasien tidak jadi" />}</PaperSheet>
);
export const WaiveForm = ({ ctx, id }: Base) => (
  <PaperSheet ctx={ctx} action={waiveAction} label="Terima Tanpa DP" save="Simpan Tanpa DP" hidden={{ id }} note="Janji langsung terjadwal dan pasien tidak perlu membayar DP.">{(typed) => <Why typed={typed} example="Contoh: Pasien lama dengan nomor baru" />}</PaperSheet>
);

/** One button that sends at once, with its answer under it. A saved answer takes the button away: the page behind it has changed. */
function Once({ ctx, hidden, action, label, name, variant = "default" }: { ctx: RenderedContext; hidden: Record<string, string>; action: (p: PaperState, f: FormData) => Promise<PaperState>; label: string; name?: string; variant?: "default" | "outline" }) {
  const { s, act } = useTyped<PaperState>(action);
  return (
    <form action={act} aria-label={name ?? label} className="grid min-w-0 justify-items-start gap-2">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {!s.ok && <SubmitButton variant={variant} aria-label={name}>{label}</SubmitButton>}
      <FormNotice answer={s} />
    </form>
  );
}
export const AgainForm = ({ ctx, id, who }: Base & { who: string }) => (
  <Once ctx={ctx} hidden={{ id }} action={againAction} label="Pesan Ulang" name={`Pesan ulang ${who}`} variant="outline" />
);
export const ReleaseForm = ({ ctx, id }: Base) => <Once ctx={ctx} hidden={{ id }} action={releaseAction} label="Lepas Slot" variant="outline" />;
export const NoRoomForm = ({ ctx, id }: Base) => <Once ctx={ctx} hidden={{ id }} action={noRoomAction} label="Tutup Janji, DP ke Saldo" />;

export function LateMoneyForm({ ctx, id, tz, today, amount, rebooked }: Base & { tz: string; today: string; amount: string; rebooked: boolean }) {
  return (
    <PaperSheet ctx={ctx} action={lateMoneyAction} label="Catat Uang yang Terlambat" save="Simpan Catatan" hidden={{ id, tz }}
      note="Ini hanya catatan. Uangnya masuk pembukuan lewat Kasir, dan pengembalian uang selalu lewat transfer setelah disetujui.">{(typed) => (
      <>
        <div className={grid2}>
          <Field label="Jumlah (Rp)">{(c) => <FormInput {...c} lock="rupiah" name="amount" required defaultValue={typed("amount", amount)} className="tabular-nums" />}</Field>
          <Ref typed={typed} />
          <Field label="Tanggal kirim">{(c) => <FormDatePicker {...c} name="sent_on" required max={today} defaultValue={typed("sent_on", today)} />}</Field>
          <Field label="Jam kirim">{(c) => <FormTimePicker {...c} name="sent_time" required timeZone={tz} tzLabel={ZONE[tz] ?? "Waktu cabang"} placeholder="Pilih jam" defaultValue={typed("sent_time")} />}</Field>
        </div>
        <Field label="Pilihan pasien">{(c) => (
          <FormSelect {...c} name="outcome" required defaultValue={typed("outcome")}>
            <option value="" disabled>Pilih</option>
            {rebooked && <option value="same_time">Tetap di jam yang sama</option>}
            <option value="other_time">Pindah ke jam lain</option>
            <option value="balance">Disimpan sebagai saldo</option>
            <option value="refund">Uang dikembalikan</option>
          </FormSelect>
        )}</Field>
      </>
    )}</PaperSheet>
  );
}
export function ArriveLateForm({ ctx, id, times }: Base & { times: { value: string; label: string }[] }) {
  const { s, act, typed } = useTyped<PaperState>(arriveLateAction);
  return (
    <form action={act} aria-label="Datang terlambat hari ini" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="id" value={id} />
      <Field label="Jam datang">{(c) => (
        <FormSelect {...c} name="at" required defaultValue={typed("at")}>
          <option value="" disabled>Pilih jam</option>
          {times.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </FormSelect>
      )}</Field>
      <FormNotice answer={s} />
      <div><SubmitButton>Simpan Jam Datang</SubmitButton></div>
    </form>
  );
}
