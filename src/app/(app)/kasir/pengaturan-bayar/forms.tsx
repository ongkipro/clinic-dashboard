"use client";
// Data Penyedia (0655): one form, saved as a whole. A stored key is only said to be stored; its field stays empty and typing in it replaces the key.
import { useActionState, useRef, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../components/templates/form-page";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_HINT, FIELD_INPUT, FIELD_TEXTAREA } from "../../../../components/ui/form-styles";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";
import { useTrackUnsaved } from "../../../../components/ui/unsaved";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { type Channel, CHANNELS, KEY_HELP, KEY_LABEL, type KeyName, KEYS, MODE_LABEL, PAPER_LABEL, percentText, type ProviderView } from "../../../../modules/payments/provider-labels";
import { type ProviderState, saveProviderAction } from "./actions";
import { CHANNEL_LABEL } from "./model";

const keepTyped = (e: React.FormEvent<HTMLFormElement>) => e.preventDefault();
const plain = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false, autoComplete: "off" } as const;
const check = "flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-2.5 text-sm";
const box = "size-4 shrink-0 accent-[var(--tint)]";

export function ProviderForm({ ctx, v, need, saved, keyDays }: { ctx: RenderedContext; v: ProviderView | null; need: string[]; saved: string | null; keyDays: Partial<Record<KeyName, string>> }) {
  const [state, action] = useActionState<ProviderState, FormData>(saveProviderAction, {});
  const [channels, setChannels] = useState<readonly Channel[]>(v?.channels ?? []);
  const form = useRef<HTMLFormElement>(null);
  useTrackUnsaved("data-penyedia", form, state);
  const wrong = state.fields ?? {}, version = v?.version ?? 0;
  return (
    <form ref={form} action={action} onReset={keepTyped} aria-label="Data penyedia" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="version" value={version} />
      <FormSection title="Data penyedia" action={<StatusBadge tone={need.length ? "neutral" : "success"}>{need.length ? "Belum lengkap" : "Data lengkap"}</StatusBadge>}
        description={need.length ? `Masih kurang: ${need.join(", ")}. Boleh disimpan sebagian dulu.` : "Semua data sudah ada. Minta KlinikMu menghubungkan penyedia ini."}>
        <Field label="Nama penyedia" error={wrong.provider_name}>{(c) => <input {...c} name="provider_name" defaultValue={v?.providerName} required minLength={2} maxLength={80} placeholder="Nama perusahaan penyedia" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Mode" help="Kunci uji coba dan kunci sungguhan berbeda. Mengganti mode menghapus kunci yang lama." error={wrong.mode}>
          {(c) => <FormSelect {...c} name="mode" defaultValue={v?.mode ?? "sandbox"}>{Object.entries(MODE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}
        </Field>
        <Field label="Merchant ID" optional help="Nomor klinik di penyedia." error={wrong.merchant_id}>{(c) => <input {...c} {...plain} name="merchant_id" defaultValue={v?.merchantId ?? ""} maxLength={120} placeholder="Salin dari penyedia" className={FIELD_INPUT} />}</Field>
        <Field label="Client key atau Client ID" optional help="Bagian kunci yang boleh terlihat." error={wrong.client_key}>{(c) => <input {...c} {...plain} name="client_key" defaultValue={v?.clientKey ?? ""} maxLength={300} placeholder="Salin dari penyedia" className={FIELD_INPUT} />}</Field>
      </FormSection>

      <FormSection title="Cara bayar dan biaya" description="Biaya sesuai perjanjian dengan penyedia, ditanggung klinik. Kosongkan bila tidak ada.">
        <FormRow label="Cara bayar">
          <div role="group" aria-label="Cara bayar" className="grid min-w-0">
            {CHANNELS.map((k) => (
              <label key={k} className={check}>
                <input type="checkbox" name="channel" value={k} checked={channels.includes(k)} onChange={(e) => setChannels((x) => CHANNELS.filter((y) => (y === k ? e.target.checked : x.includes(y))))} className={box} />
                {CHANNEL_LABEL[k]}
              </label>
            ))}
          </div>
        </FormRow>
        {CHANNELS.filter((k) => channels.includes(k)).map((k) => (
          <FormRow key={k} label={`Biaya ${CHANNEL_LABEL[k]}`} help="Persen dan rupiah tetap dijumlahkan untuk setiap pembayaran.">
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
              <Field label="Persen" error={wrong[`bps_${k}`]}>{(c) => <FormInput {...c} name={`bps_${k}`} aria-label={`Biaya ${CHANNEL_LABEL[k]} dalam persen`} lock="decimal" defaultValue={v?.fees[k]?.bps ? percentText(v.fees[k].bps) : ""} maxLength={5} placeholder="0,7" />}</Field>
              <Field label="Rupiah tetap" error={wrong[`flat_${k}`]}>{(c) => <FormInput {...c} name={`flat_${k}`} aria-label={`Biaya ${CHANNEL_LABEL[k]} dalam rupiah tetap`} lock="rupiah" defaultValue={v?.fees[k]?.flat || ""} maxLength={10} placeholder="4000" />}</Field>
            </div>
          </FormRow>
        ))}
      </FormSection>

      <FormSection key={`k${version}`} title="Kunci rahasia" description="Disimpan tersandi untuk klinik ini dan tidak bisa ditampilkan lagi. Kosongkan bila tidak ingin mengganti.">
        {KEYS.map((k) => (
          <Field key={k} label={KEY_LABEL[k]} optional={k === "private_key"} help={KEY_HELP[k]} error={wrong[k]}>
            {(c) => (
              <div className="grid min-w-0 gap-1">
                {k === "private_key"
                  ? <textarea {...c} {...plain} name={k} rows={3} maxLength={8000} placeholder={keyDays[k] ? "Sudah tersimpan" : "Tempel dari penyedia"} className={FIELD_TEXTAREA} />
                  : <input {...c} {...plain} type="password" autoComplete="new-password" name={k} maxLength={2000} placeholder={keyDays[k] ? "Sudah tersimpan" : "Tempel dari penyedia"} className={FIELD_INPUT} />}
                {keyDays[k] && (
                  <>
                    <p className={FIELD_HINT}>{`Tersimpan ${keyDays[k]}.`}</p>
                    <label className={check}><input type="checkbox" name={`remove_${k}`} aria-label={`Hapus ${KEY_LABEL[k]} yang tersimpan`} className={box} />Hapus kunci ini</label>
                  </>
                )}
              </div>
            )}
          </Field>
        ))}
      </FormSection>

      <FormSection title="Rekening pencairan" description="Rekening klinik tempat penyedia mengirim uangnya.">
        <Field label="Bank" optional error={wrong.bank_name}>{(c) => <input {...c} name="bank_name" defaultValue={v?.bankName ?? ""} maxLength={80} placeholder="Nama bank" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Nomor rekening" optional error={wrong.account_no}>{(c) => <FormInput {...c} name="account_no" lock="digitCode" defaultValue={v?.accountNo ?? ""} maxLength={30} placeholder="Angka saja" autoComplete="off" />}</Field>
        <Field label="Atas nama" optional error={wrong.account_name}>{(c) => <input {...c} name="account_name" defaultValue={v?.accountName ?? ""} maxLength={120} placeholder="Sama seperti di buku rekening" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Uang masuk setelah berapa hari" optional help="0 berarti hari yang sama." error={wrong.settle_days}>{(c) => <FormInput {...c} name="settle_days" lock="digits" defaultValue={v?.settleDays ?? ""} maxLength={2} placeholder="1" className="max-w-[8rem]" />}</Field>
      </FormSection>

      <FormSection title="Perjanjian">
        <Field label="Keadaan perjanjian" error={wrong.paper_state}>
          {(c) => <FormSelect {...c} name="paper_state" defaultValue={v?.paperState ?? "none"}>{Object.entries(PAPER_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</FormSelect>}
        </Field>
        <Field label="Nomor perjanjian" optional error={wrong.agreement_no}>{(c) => <input {...c} name="agreement_no" defaultValue={v?.agreementNo ?? ""} maxLength={80} placeholder="Nomor di surat perjanjian" autoComplete="off" className={FIELD_INPUT} />}</Field>
        <Field label="Tanggal perjanjian" optional error={wrong.agreement_on}>{(c) => <FormDatePicker {...c} name="agreement_on" defaultValue={v?.agreementOn ?? ""} />}</Field>
        <Field label="Catatan" optional help="Misalnya nama dan kontak orang di penyedia. Jangan tulis kunci di sini." error={wrong.note}>{(c) => <textarea {...c} name="note" rows={2} maxLength={500} placeholder="Tulis catatan" defaultValue={v?.note ?? ""} className={FIELD_TEXTAREA} />}</Field>
      </FormSection>

      <FormSection title="Simpan" description="Kode diminta karena data ini menentukan ke mana uang klinik masuk."
        foot={(
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            <FormFoot note={saved ? `Terakhir disimpan ${saved}.` : "Menyimpan data ini belum menyalakan pembayaran online."}><SubmitButton>Simpan Data Penyedia</SubmitButton></FormFoot>
          </div>
        )}>
        <Field key={`t${version}`} label="Kode autentikator" help="6 angka dari aplikasi autentikator. Boleh kosong bila baru saja diisi dalam 5 menit terakhir." error={wrong.totp_code}>
          {(c) => <FormInput {...c} name="totp_code" lock="digitCode" maxLength={6} pattern="[0-9]{6}" autoComplete="one-time-code" placeholder="6 angka" className="max-w-[12rem] tabular-nums" />}
        </Field>
      </FormSection>
    </form>
  );
}
