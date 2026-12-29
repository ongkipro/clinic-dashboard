"use client";
// PPN facts (owner D-A1; T-104): Catat PPN Masukan and Catat Setoran PPN, finance only. Each posts its rendered context (HYG-009 B2-1) and a
// fresh idempotency key after every answer (FormSheet). A negative amount is a correction and needs a reason. All forms open in a sheet.
import { Download, Plus, Undo2 } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle, DrawerTrigger } from "../../../../components/ui/drawer";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { inputCreditAction, settlementAction, settlementReverseAction, vatPaidAction, type VatState } from "./actions";
import { FormSelect } from "../../../../components/ui/form-select";
import { ConfirmSubmit } from "../../kasir/confirm";
import { Field } from "../../../../components/ui/field";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import { day, DIM, rp } from "./labels";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormMonthPicker } from "../../../../components/ui/form-month";
import { FormInput } from "../../../../components/ui/form-input";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import { typedAmount } from "../../../../lib/form";
import { feeIsOdd, kindOf, type Machine, type OpenDay } from "../../../../modules/cashier/machines/model";

const input = FIELD_INPUT;

// Ekspor: the page's CSV links (server-rendered) in a sheet, so thirteen links do not stand under the figures.
export function ExportSheet({ note, children }: { note: string; children: React.ReactNode }) {
  return (
    <Drawer>
      <DrawerTrigger asChild><Button type="button" variant="outline"><Download aria-hidden="true" />Ekspor</Button></DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="mx-auto w-full max-w-3xl">
          <DrawerTitle>Ekspor CSV</DrawerTitle>
          <DrawerDescription>{note}</DrawerDescription>
        </DrawerHeader>
        <div className="mx-auto grid min-h-0 w-full max-w-3xl min-w-0 gap-3 overflow-y-auto px-4 pb-4">
          {children}
          <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

export function VatFactForm({ ctx, kind, period, today }: { ctx: RenderedContext; kind: "input" | "paid"; period: string; today: string }) {
  const [s, act] = useActionState<VatState, FormData>(kind === "input" ? inputCreditAction : vatPaidAction, {});
  const v = s.values ?? {};
  const [amount, setAmount] = useState(v.amount ?? "");
  // a saved fact clears the amount, so the next opening does not start with it; adjusted while rendering
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (s.ok) setAmount("");
  }
  const label = kind === "input" ? "Catat PPN Masukan" : "Catat Setoran PPN";
  const negative = /^\s*-/.test(amount);
  return (
    <FormSheet label={label} note={kind === "input" ? "PPN pada faktur pembelian yang dikreditkan di masa pajak ini." : "PPN yang sudah disetor ke kas negara, dengan NTPN dari bukti setor."} answer={s}>{(key) => (
      <form action={act} key={`f${s.n ?? 0}`} aria-label={label} className="@container grid min-w-0 gap-3 text-sm">
        <ContextFields ctx={ctx} />{key}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[36rem]:grid-cols-2">
          <Field label="Masa pajak">{(c) => <FormMonthPicker {...c} name="period" defaultValue={v.period ?? period} max={today.slice(0, 7)} required  />}</Field>
          <Field label={kind === "input" ? "Tanggal dikreditkan" : "Tanggal setor"}>{(c) => <FormDatePicker {...c} name="date" defaultValue={v.date ?? today} max={today} required  />}</Field>
          <Field label="Jumlah (Rp)" help="Isi angka negatif untuk mengoreksi catatan sebelumnya.">{(c) => <FormInput {...c} lock="signedDigits" name="amount" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Contoh: 500.000" required />}</Field>
          <Field label={kind === "input" ? "Referensi faktur masukan / SPT" : "NTPN"}>{(c) => <input {...c} name="reference" maxLength={kind === "input" ? 80 : 40} defaultValue={v.reference ?? ""} placeholder={kind === "input" ? "Contoh: 010.000-26.00000001" : "Contoh: 16 karakter NTPN"} required className={input} />}</Field>
        </div>
        {negative && (
          <Field label="Alasan koreksi">{(c) => <textarea {...c} name="reason" rows={2} minLength={10} maxLength={500} defaultValue={v.reason ?? ""} placeholder="Tulis alasan koreksi (minimal 10 huruf)" required className={`${input} py-2`} />}</Field>
        )}
        <RefusalAlert state={s} />
        <SheetButtons save="Simpan" />
      </form>
    )}</FormSheet>
  );
}

// Batalkan Setoran: a payout typed wrong is taken back whole with a reason; the row stays in the list with its mark.
export function SettlementReverseForm({ ctx, id, name, gross, reversed }: { ctx: RenderedContext; id: string; name: string; gross: number; reversed: boolean }) {
  const [s, act, pending] = useActionState<VatState, FormData>(settlementReverseAction, {});
  return (
    <FormSheet menu={`Aksi untuk setoran ${name}`} label="Batalkan Setoran" button="Batalkan" buttonLabel={`Batalkan setoran ${name}`} icon={<Undo2 aria-hidden="true" />} over={reversed} answer={s}
      note={`${name}, ${rp(gross)}. Uangnya kembali berstatus menunggu cair. Catatan lama tetap terlihat di daftar.`}>{(key) => (
      <form action={act} key={`x${s.n ?? 0}`} aria-label={`Batalkan setoran ${name}`} className="grid min-w-0 gap-3 text-sm">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="settlement" value={id} />
        <Field label="Alasan">{(c) => <textarea {...c} name="reason" rows={2} minLength={3} maxLength={300} defaultValue={s.values?.reason ?? ""} placeholder="Contoh: salah ketik jumlah dicairkan" required className={`${input} py-2`} />}</Field>
        <RefusalAlert state={s} />
        <DrawerFooter className="px-0 pb-0">
          <ConfirmSubmit label="Batalkan Setoran" pending={pending} ask={`Batalkan setoran ${rp(gross)}? Pembatalan ini tidak dapat diurungkan, tetapi setoran yang benar bisa dicatat lagi.`} />
          <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
        </DrawerFooter>
      </form>
    )}</FormSheet>
  );
}

// Setoran QRIS/EDC (HYG-AUDIT-37): one acquirer payout as the bank statement shows it. Finance types what is cleared from Kliring gateway and
// what landed in the account; the MDR fee (borne by the clinic, SET-14) is their difference, shown before saving. A recorded payout is
// never edited, so the press first asks with the figures read from the form (ConfirmSubmit). `clearing`: what is still to be paid out per
// method at the page's last day, in the branch the page is filtered to (null: all branches); a method is chosen for the user only when it is the single one with money open.
const pct = (n: number) => `${Number(n).toLocaleString("id-ID", { maximumFractionDigits: 2 })}%`;
const METHODS = ["qris", "qris_manual", "edc", "va", "payment_link", "paylater", "voucher"] as const;
// `open` (Mutasi Pembayaran): what each provider still has to pay today; then only a method with money open in the chosen branch is offered, with its amount.
// `machines` and `days` (MF-7): the machine or provider of the payout, what it still has to pay, and its usual fee beside the typed one.
export function SettlementForm({ ctx, branches, today, clearing, open, at, machines = [], days }: {
  machines?: Machine[]; days?: OpenDay[];
  ctx: RenderedContext; branches: { id: string; name: string }[]; today: string; clearing?: { on: string; branch: string | null; byMethod: Record<string, number> };
  open?: { branch_id: string; method: string; amount: number }[]; at?: string | null; // at: the branch the page is filtered to
}) {
  const [s, act, pending] = useActionState<VatState, FormData>(settlementAction, {});
  const v = s.values ?? {};
  const [gross, setGross] = useState(v.gross ?? "");
  const [received, setReceived] = useState(v.received ?? "");
  const label = "Catat Setoran QRIS/EDC";
  const offered = open ? branches.filter((b) => open.some((o) => o.branch_id === b.id)) : branches;
  const [branch, setBranch] = useState(v.branch ?? (offered.length === 1 ? offered[0].id : offered.find((b) => b.id === at)?.id ?? ""));
  const amounts: Record<string, number> = open ? Object.fromEntries(open.filter((o) => o.branch_id === branch).map((o) => [o.method, o.amount])) : clearing?.byMethod ?? {};
  const waiting = open ? (branch ? "hari ini di cabang ini" : "hari ini") : `per ${day(clearing?.on ?? today)}${clearing?.branch ? ` di ${clearing.branch}` : " di semua cabang"}`;
  const openMethods = METHODS.filter((m) => (amounts[m] ?? 0) > 0);
  const [method, setMethod] = useState(v.method ?? "");
  const [machine, setMachine] = useState(v.machine ?? "");
  const chosen = method || (openMethods.length === 1 ? openMethods[0] : "");
  const kind = kindOf(chosen);
  const waits = (id: string) => (days ?? []).filter((d) => d.branch_id === branch && d.method === chosen && d.machine_id === id).reduce((t, d) => t + Number(d.amount), 0);
  // a machine that was switched off still pays out what it took
  const listed = machines.filter((m) => m.kind === kind && (m.branch_id === null || m.branch_id === branch) && (m.active || waits(m.id) > 0));
  const at7 = listed.find((m) => m.id === machine);
  // a recorded payout clears the amounts (the sheet closes, the success line stays beside the button); adjusted while rendering
  const [seen, setSeen] = useState(s);
  if (seen !== s) {
    setSeen(s);
    if (s.ok) { setGross(""); setReceived(""); setMachine(""); }
  }
  const fee = typedAmount(gross) - typedAmount(received);
  const ask = (f: FormData) => {
    const g = typedAmount(String(f.get("gross") ?? ""));
    const r = typedAmount(String(f.get("received") ?? ""));
    const m = DIM[String(f.get("method") ?? "")] ?? "metode";
    const b = branches.find((x) => x.id === f.get("branch"))?.name ?? "cabang";
    if (r > g) return null; // no question about a negative fee: the server says what is wrong
    // the share beside the fee: a digit too few or too many is seen before it is stored
    const share = ((g - r) / Math.max(g, 1)).toLocaleString("id-ID", { style: "percent", maximumFractionDigits: 2 });
    return `Catat setoran ${m} ${b}: ${rp(g)} dicairkan, ${rp(r)} masuk rekening, biaya MDR ${rp(g - r)} (${share})? Kalau nanti ternyata salah, batalkan di daftar pencairan lalu catat lagi.`;
  };
  return (
    <div id="setoran" className="grid min-w-0 scroll-mt-20">
    {/* Mutasi Pembayaran and Ringkasan Keuangan link here for this one task (SETTLEMENT_FORM), so arriving with #setoran opens the form */}
    <FormSheet label={label} prominent icon={<Plus aria-hidden="true" />} openOnHash="setoran" answer={s} note="Satu catatan untuk setiap pencairan di mutasi rekening, per cabang dan metode. Biaya MDR ditanggung klinik dan dibukukan sebagai beban.">{(key) => (
      <form action={act} key={`f${s.n ?? 0}`} aria-label={label} className="@container grid min-w-0 gap-3 text-sm">
        <ContextFields ctx={ctx} />{key}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-3 @min-[36rem]:grid-cols-2">
          <Field label="Cabang">{(c) => (
            <FormSelect {...c} name="branch" value={branch} onChange={(e) => { setBranch(e.target.value); setMethod(""); setMachine(""); }} required>
              <option value="">Pilih cabang</option>
              {offered.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          )}</Field>
          <Field label="Metode" help={open && offered.length === 0 ? "Tidak ada dana yang menunggu cair hari ini, jadi tidak ada yang dapat dicatat." : open && !branch ? "Pilih cabang dulu." : openMethods.length === 0 ? `Tidak ada dana yang menunggu cair ${waiting}.`
              : `Menunggu cair ${waiting}: ${openMethods.map((m) => `${DIM[m]} ${rp(amounts[m])}`).join(", ")}.`}>{(c) => (
            <FormSelect {...c} key={open ? branch : "all"} name="method" value={chosen} onChange={(e) => { setMethod(e.target.value); setMachine(""); }} required>
              <option value="">Pilih metode</option>
              {(open ? openMethods : METHODS).map((m) => <option key={m} value={m}>{open ? `${DIM[m]}, menunggu ${rp(amounts[m])}` : DIM[m]}</option>)}
            </FormSelect>
          )}</Field>
          {listed.length > 0 && (
            <Field label={kind === "edc" ? "Mesin EDC" : kind === "qris" ? "QRIS" : "Penyedia"} help={at7?.fee_percent != null ? `Potongan biasanya ${pct(at7.fee_percent)}.` : undefined}>{(c) => (
              <FormSelect {...c} name="machine" value={machine} onChange={(e) => setMachine(e.target.value)}>
                <option value="">Tidak disebut</option>
                {listed.map((m) => <option key={m.id} value={m.id}>{days ? `${m.name}, menunggu ${rp(waits(m.id))}` : m.name}</option>)}
              </FormSelect>
            )}</Field>
          )}
          <Field label="Tanggal masuk rekening">{(c) => <FormDatePicker {...c} name="date" defaultValue={v.date ?? today} max={today} required />}</Field>
          <Field label="Nomor referensi di rekening koran">{(c) => <input {...c} name="reference" minLength={3} maxLength={80} defaultValue={v.reference ?? ""} placeholder="STL-20261204-001" required className={input} />}</Field>
          <Field label="Jumlah transaksi yang dicairkan (Rp)" help="Jumlah pembayaran pasien sebelum dipotong biaya MDR, lihat laporan pencairan dari bank atau penyedia.">{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="gross" value={gross} onChange={(e) => setGross(e.target.value)} placeholder="Contoh: 1.000.000" required />}</Field>
          <Field label="Masuk rekening (Rp)" help={<span aria-live="polite">{typedAmount(gross) > 0 && typedAmount(received) > 0 ? (fee >= 0 ? `Biaya MDR: ${rp(fee)}` : "Masuk rekening melebihi jumlah dicairkan.") : "Biaya MDR = dicairkan − masuk rekening."}</span>}>{(c) => <FormInput {...c} lock="rupiah" preview="rupiah" name="received" value={received} onChange={(e) => setReceived(e.target.value)} placeholder="Contoh: 993.000" required />}</Field>
        </div>
        {at7 && fee >= 0 && typedAmount(received) > 0 && feeIsOdd(typedAmount(gross), fee, at7.fee_percent) && (
          <p role="status" className="m-0 rounded-[var(--radius-field)] bg-warning-soft px-3 py-2 text-sm text-warning tabular-nums [overflow-wrap:anywhere]">{`Potongan ${rp(fee)} tidak seperti biasanya. ${at7.name} biasanya ${pct(at7.fee_percent!)}, sekitar ${rp(Math.round((typedAmount(gross) * Number(at7.fee_percent)) / 100))}. Cocokkan dulu dengan laporan pencairannya. Kalau memang benar, simpan saja.`}</p>
        )}
        <RefusalAlert state={s} />
        <DrawerFooter className="px-0 pb-0">
          <ConfirmSubmit label="Simpan Setoran" variant="default" pending={pending} ask={ask} />
          <DrawerClose asChild><Button type="button" variant="outline">Tutup</Button></DrawerClose>
        </DrawerFooter>
      </form>
    )}</FormSheet>
    </div>
  );
}
