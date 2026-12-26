"use client";
// The decisions about a DP, each in the shared sheet (P07). What was typed survives a refusal.
import { Field } from "../../../../components/ui/field";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import type { StopCause } from "../../../../modules/cashier/deposits/outcomes";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { useAnnounce } from "../../../../components/ui/announcer";
import { PaperSheet as Sheet } from "../../pelimpahan/forms";
import { correctAction, forfeitAction, moneyBackAction, stopAction, toBalanceAction, undoAction, withdrawStopAction } from "./actions";
import { CAUSE } from "./model";

type P = { ctx: RenderedContext; deposit: string; who: string; amount: string };
type Typed = (name: string, first?: string) => string;
// A decided DP leaves its list, and its sheet with the answer goes with it: the answer is said under the page title too (ui/announcer.tsx).
function PaperSheet({ action, ...props }: React.ComponentProps<typeof Sheet>) {
  const announce = useAnnounce();
  return <Sheet {...props} action={async (p, f) => { const s = await action(p, f); if (s.ok) announce(s.ok); return s; }} />;
}
const Reason = ({ typed, placeholder }: { typed: Typed; placeholder: string }) => (
  <Field label="Alasan">{(c) => <input {...c} name="reason" required minLength={3} maxLength={500} defaultValue={typed("reason")} placeholder={placeholder} className={FIELD_INPUT} />}</Field>
);

export function ToBalance({ ctx, deposit, who, amount, group }: P & { group: "waiting" | "arrived" | "stuck" | "imported" }) {
  return (
    <PaperSheet ctx={ctx} action={toBalanceAction} label="Masuk Saldo" name={`Pindahkan DP ${who} ke saldo`} save="Pindahkan ke Saldo" hidden={{ deposit, group }}
      note={`DP ${amount} masuk saldo ${who} dan bisa dipakai kapan saja.${group === "arrived" ? " Tagihan kunjungan ini yang belum lunas langsung dibayar dari saldo itu." : ""}`}>
      {(typed) => (group === "stuck" ? <Reason typed={typed} placeholder="Contoh: Pasien pulang sebelum dipanggil" /> : null)}
    </PaperSheet>
  );
}
export function Forfeit({ ctx, deposit, who, amount }: P) {
  return (
    <PaperSheet ctx={ctx} action={forfeitAction} label="Hanguskan" name={`Hanguskan DP ${who}`} save="Hanguskan DP" hidden={{ deposit }} note={`DP ${amount} menjadi pendapatan klinik dan tidak kembali ke ${who}.`}>
      {(typed) => <Reason typed={typed} placeholder="Contoh: Pasien menolak menunggu" />}
    </PaperSheet>
  );
}
export function MoneyBack({ ctx, deposit, who, amount }: P) {
  return (
    <PaperSheet ctx={ctx} action={moneyBackAction} label="Kembalikan Uang" name={`Kembalikan uang DP ${who}`} save="Ajukan Pengembalian" hidden={{ deposit }}
      note={`${amount} ditahan lalu dibayar setelah disetujui manajer cabang atau Owner, paling lambat hari ketujuh.`}>{(typed) => (
      <>
        <Field label="Bank pasien" optional help="Isi ketiganya bila uang ditransfer. Kosongkan bila diambil tunai.">{(c) => <input {...c} name="acc_bank" maxLength={60} defaultValue={typed("acc_bank")} placeholder="Contoh: BCA" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Nama pemilik rekening" optional>{(c) => <input {...c} name="acc_holder" maxLength={100} defaultValue={typed("acc_holder")} placeholder="Nama sesuai rekening" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Nomor rekening" optional>{(c) => <input {...c} name="acc_number" inputMode="numeric" maxLength={36} defaultValue={typed("acc_number")} placeholder="Contoh: 1234567890" autoComplete="off" className={`${FIELD_INPUT} tabular-nums`} />}</Field>
      </>
    )}</PaperSheet>
  );
}
export function StopVisit({ ctx, visit, who, causes }: { ctx: RenderedContext; visit: string; who: string; causes: StopCause[] }) {
  return (
    <PaperSheet ctx={ctx} action={stopAction} label={causes.length === 1 ? CAUSE[causes[0]] : "Tidak Jadi Dilayani"} name={`${who} tidak jadi dilayani`} save="Simpan Alasan" hidden={{ visit }}
      note="Pakai bila layanan yang dipesan tidak jadi dilakukan. DP tidak hangus, dan pasien memilih saldo atau uang kembali.">{(typed) => (
      <Field label="Alasannya">{(c) => (
        <FormSelect {...c} name="cause" required defaultValue={typed("cause", causes.length === 1 ? causes[0] : "")}>
          <option value="" disabled>Pilih alasan</option>
          {causes.map((x) => <option key={x} value={x}>{CAUSE[x]}</option>)}
        </FormSelect>
      )}</Field>
    )}</PaperSheet>
  );
}
export function WithdrawStop({ ctx, visit, who }: { ctx: RenderedContext; visit: string; who: string }) {
  return (
    <PaperSheet ctx={ctx} action={withdrawStopAction} label="Tarik Catatan" name={`Tarik catatan tidak dilayani ${who}`} save="Tarik Catatan" hidden={{ visit }}
      note="Pakai bila salah catat atau dokter tidak setuju. DP kembali seperti sebelum dicatat, uangnya tidak berpindah.">{() => null}</PaperSheet>
  );
}
export function CorrectForfeit({ ctx, deposit, who, amount }: P) {
  return (
    <PaperSheet ctx={ctx} action={correctAction} label="Koreksi" name={`Koreksi DP hangus ${who}`} save="Kembalikan ke Saldo" hidden={{ deposit }}
      note={`DP ${amount} masuk saldo ${who}. Catatan hangusnya tetap ada, dan koreksinya tercatat atas nama Anda.`}>{(typed) => (
      <>
        <Field label="Jenis koreksi" help="Keadaan darurat: satu kali dalam 12 bulan untuk satu pasien. Berikutnya hanya oleh Owner.">{(c) => (
          <FormSelect {...c} name="kind" required defaultValue={typed("kind")}>
            <option value="" disabled>Pilih jenis</option>
            <option value="mistake">Salah tandai</option>
            <option value="emergency">Pasien mengalami keadaan darurat</option>
          </FormSelect>
        )}</Field>
        <Reason typed={typed} placeholder="Contoh: Salah pilih baris di jadwal" />
      </>
    )}</PaperSheet>
  );
}
export function UndoCorrection({ ctx, correction, who }: { ctx: RenderedContext; correction: string; who: string }) {
  return (
    <PaperSheet ctx={ctx} action={undoAction} label="Tarik Koreksi" name={`Tarik koreksi DP ${who}`} save="Tarik Koreksi" hidden={{ correction }} note="Hanya bisa selama saldonya belum dipakai. DP kembali tercatat hangus.">
      {(typed) => <Reason typed={typed} placeholder="Contoh: Pasien memang tidak datang" />}
    </PaperSheet>
  );
}
