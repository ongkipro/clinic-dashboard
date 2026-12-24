"use client";
// Beri Voucher, Tarik Voucher and Diajak oleh (q-market-5, q-market-7) on the patient's profile.
import { useActionState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { InviterField } from "../../../../components/patients/inviter-field";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker, shiftIsoDays } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FormSheet, SheetButtons } from "../../../../components/ui/form-sheet";
import type { Referral } from "../../../../modules/crm/referrals/referrals";
import type { RenderedContext } from "../../../../modules/org/context/context";
import type { PatientVouchers } from "../../../../modules/promo/vouchers";
import { giveVoucherAction, patientReferralAction, type VoucherFormState, withdrawVoucherAction } from "./voucher-actions";

const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
const VALID_DAYS = 30; // proposal of the form (DECIDED q-market-5); the database takes up to a year
const pair = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] items-start gap-4";
type Offer = Pick<PatientVouchers, "today" | "limit" | "branches" | "friends">;

export function GiveVoucher({ ctx, patient, d }: { ctx: RenderedContext; patient: string; d: Offer }) {
  const [s, act] = useActionState<VoucherFormState, FormData>(giveVoucherAction, {});
  return (
    <FormSheet label="Beri Voucher" answer={s} openOnHash="beri-voucher" note="Potongan harga untuk kunjungan berikutnya, sekali pakai. Jangan dijanjikan sebagai hadiah untuk membeli tindakan.">{(key, fresh) => {
      const v = (fresh ? s.values : undefined) ?? {};
      return (
        <form action={act} key={`v${s.n ?? 0}`} aria-label="Beri voucher" className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="patient" value={patient} />
          <div className={pair}>
            <Field label="Nominal (Rp)" help={d.limit ? `Paling banyak ${rp(d.limit.rupiah)}. Saat dipakai, potongannya paling banyak ${d.limit.percent}% dari harga item. Di atas itu Owner yang memberi.` : "Dipotong dari harga satu item. Tanpa kembalian."}>
              {(c) => <FormInput {...c} name="amount" lock="rupiah" required defaultValue={v.amount ?? ""} placeholder="Contoh: 100.000" />}
            </Field>
            <Field label="Berlaku sampai">{(c) => <FormDatePicker {...c} name="valid_to" required min={d.today} max={shiftIsoDays(d.today, 366)} defaultValue={v.valid_to ?? shiftIsoDays(d.today, VALID_DAYS)} />}</Field>
            <Field label="Alasan">
              {(c) => (
                <FormSelect {...c} name="reason" required defaultValue={v.reason ?? ""}>
                  <option value="" disabled>Pilih alasan…</option>
                  <option value="maaf">Permintaan maaf</option>
                  <option value="ulang_tahun">Ulang tahun</option>
                  <option value="terima_kasih">Ucapan terima kasih</option>
                  {d.friends.map((f) => <option key={f.referral_id} value={`ajak_teman:${f.referral_id}`}>{`Mengajak ${f.name} (${f.mrn})`}</option>)}
                  <option value="lain">Lainnya</option>
                </FormSelect>
              )}
            </Field>
            <Field label="Tagihan minimum (Rp)" optional help="Total tagihan sebelum diskon, tanpa obat.">{(c) => <FormInput {...c} name="min_spend" lock="rupiah" defaultValue={v.min_spend ?? ""} placeholder="Contoh: 500.000" />}</Field>
          </div>
          <Field label="Keterangan" optional help="Wajib untuk Lainnya. Jangan tulis tindakan, keluhan, atau hasil pemeriksaan.">{(c) => <FormInput {...c} name="note" maxLength={200} defaultValue={v.note ?? ""} placeholder="Contoh: jadwal mundur dari klinik" />}</Field>
          {d.branches.length > 1 && (
            <fieldset className="m-0 grid min-w-0 gap-1 border-0 p-0">
              <legend className="mb-1 p-0 text-sm font-medium">Cabang berlaku</legend>
              <p className="m-0 text-xs text-muted-foreground">Kosongkan bila berlaku di semua cabang.</p>
              <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-x-4">
                {d.branches.map((b) => (
                  <label key={b.id} className="flex min-h-[var(--target)] min-w-0 items-center gap-2 text-sm">
                    <input type="checkbox" name="branch" value={b.id} defaultChecked={fresh && s.branches?.includes(b.id)} className="size-4 shrink-0 accent-primary" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Beri Voucher" />
        </form>
      );
    }}</FormSheet>
  );
}

export function WithdrawVoucher({ ctx, patient, voucher, code }: { ctx: RenderedContext; patient: string; voucher: string; code: string }) {
  const [s, act] = useActionState<VoucherFormState, FormData>(withdrawVoucherAction, {});
  return (
    <FormSheet label={`Tarik Voucher ${code}`} button="Tarik" buttonLabel={`Tarik voucher ${code}`} answer={s} note="Voucher ini tidak bisa dipakai lagi. Beri tahu pasien bila ia sudah menerimanya.">{(key, fresh) => (
      <form action={act} key={`w${s.n ?? 0}`} aria-label={`Tarik voucher ${code}`} className="grid min-w-0 gap-3">
        <ContextFields ctx={ctx} />{key}<input type="hidden" name="patient" value={patient} /><input type="hidden" name="voucher" value={voucher} />
        {fresh && s.error && <FormNotice answer={s} />}
        <SheetButtons save="Tarik Voucher" />
      </form>
    )}</FormSheet>
  );
}

export function EditReferral({ ctx, patient, current }: { ctx: RenderedContext; patient: string; current: Referral | null }) {
  const [s, act] = useActionState<VoucherFormState, FormData>(patientReferralAction, {});
  const label = current ? "Ubah Pengajak" : "Catat Pengajak";
  return (
    <FormSheet label={label} answer={s} note="Siapa pasien yang mengajak orang ini. Dipilih sebelum pasien pertama kali datang dan membayar.">{(key, fresh) => {
      const v = fresh ? s.values : undefined;
      return (
        <form action={act} key={`r${s.n ?? 0}`} aria-label={label} className="grid min-w-0 gap-4">
          <ContextFields ctx={ctx} />{key}<input type="hidden" name="patient" value={patient} />
          <InviterField label="Diajak oleh" value={v ? v.inviter : current?.inviter_id} name={v ? v.inviter_name : current ? `${current.name} (${current.mrn})` : undefined} mayKnow={v ? v.inviter_may_know === "on" : current?.may_know} />
          {fresh && s.error && <FormNotice answer={s} />}
          <SheetButtons save="Simpan" />
        </form>
      );
    }}</FormSheet>
  );
}
