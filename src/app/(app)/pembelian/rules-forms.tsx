"use client";
// The small forms of the purchasing rules (0234): a reason that takes something back, a note to the owner, the pharmacist's signature, the
// supplier's licence, the start date and the written delegation. Each keeps what was typed after a refusal.
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormColumns, FormGuide, FormSection } from "../../../components/templates/form-page";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FileInput } from "../../../components/ui/file-input";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormNotice } from "../../../components/ui/form-notice";
import { FormSelect } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { SubmitButton } from "../../../components/ui/submit-button";
import { Key } from "../../../components/ui/form-key";
import type { RenderedContext } from "../../../modules/org/context/context";
import {
  type BuyFormState, delegationAction, delegationRevokeAction, draftCloseAction, licenceAction, poSignAction, receiptAskAction, receiptReverseAction, rulesStartAction,
} from "./actions";
import { BranchField, FORM, FormEnd, GRID, ONE, stay, useLeave } from "./form-parts";
import { LICENCE_KIND, withOk } from "./labels";

type Act = (p: BuyFormState, f: FormData) => Promise<BuyFormState>;
// One reason, then one red button: Koreksi Penerimaan, Kembalikan, Hentikan Pelimpahan.
function ReasonForm({ ctx, action, id, name, summary, effect, label, placeholder }: { ctx: RenderedContext; action: Act; id: string; name: string; summary: string; effect: string; label: string; placeholder: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(action, {});
  return (
    <Disclosure summary={summary} tone="danger">
      <form action={act} onReset={stay} aria-label={summary} className="mt-1 grid min-w-0 gap-3 pb-2">
        <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name={name} value={id} />
        <p className="m-0 max-w-[70ch] text-sm text-muted-foreground">{effect}</p>
        <Field label="Alasan" error={s.fields?.reason} className={ONE}>{(c) => <input {...c} name="reason" required minLength={3} maxLength={300} placeholder={placeholder} className={FIELD_INPUT} />}</Field>
        <FormNotice answer={s} />
        <SubmitButton variant="destructive" className="justify-self-start">{label}</SubmitButton>
      </form>
    </Disclosure>
  );
}
export const ReceiptReverse = ({ ctx, id }: { ctx: RenderedContext; id: string }) => (
  <ReasonForm ctx={ctx} action={receiptReverseAction} id={id} name="receipt" summary="Koreksi penerimaan ini" label="Koreksi Penerimaan" placeholder="Contoh: jumlahnya salah tulis"
    effect="Dipakai bila penerimaannya salah dicatat dan barangnya belum dipakai. Seluruh isinya dibatalkan: stok, utang ke pemasok, dan sisa PO kembali seperti sebelumnya. Setelah itu catat penerimaan yang benar." />
);
export const DraftClose = ({ ctx, id }: { ctx: RenderedContext; id: string }) => (
  <ReasonForm ctx={ctx} action={draftCloseAction} id={id} name="draft" summary="Kembalikan penerimaan ini" label="Kembalikan" placeholder="Contoh: jumlahnya beda dengan surat jalan"
    effect="Stok tidak berubah. Alasannya terbaca oleh yang menyiapkan, lalu penerimaannya disiapkan ulang." />
);
export const DelegationRevoke = ({ ctx, id, staff }: { ctx: RenderedContext; id: string; staff: string }) => (
  <ReasonForm ctx={ctx} action={delegationRevokeAction} id={id} name="delegation" summary={`Hentikan pelimpahan ${staff}`} label="Hentikan Pelimpahan" placeholder="Contoh: Apoteker sudah kembali bertugas"
    effect="Mulai sekarang petugas ini tidak dapat mengonfirmasi obat lagi. Surat dan catatannya tetap tersimpan." />
);
export function ReceiptAsk({ ctx, id }: { ctx: RenderedContext; id: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(receiptAskAction, {});
  return (
    <form action={act} onReset={stay} aria-label="Ajukan lagi ke Owner" className="grid min-w-0 max-w-xl gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="receipt" value={id} />
      <Field label="Penjelasan untuk Owner" error={s.fields?.note}>{(c) => <textarea {...c} name="note" required minLength={3} maxLength={500} rows={2} placeholder="Contoh: sebagian sudah terpakai, jadi tetap harus dibayar" className={FIELD_TEXTAREA} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Mengirim…" className="justify-self-start">Ajukan Lagi ke Owner</SubmitButton>
    </form>
  );
}
export function SignForm({ ctx, po, version, sipa }: { ctx: RenderedContext; po: string; version: string; sipa: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(poSignAction, {});
  return (
    <form action={act} onReset={stay} aria-label="Tanda tangani surat pesanan" className="grid min-w-0 max-w-xl gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="po" value={po} /><input type="hidden" name="version" value={version} />
      <label className="flex min-h-[var(--target)] min-w-0 items-start gap-3 text-sm">
        <input type="checkbox" name="agree" className="mt-0.5 size-5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{`Saya Apoteker cabang ini (SIPA ${sipa}) dan menyetujui obat, jumlah, dan pemasok di PO ini.`}</span>
      </label>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Menyimpan…" className="justify-self-start">Tanda Tangani</SubmitButton>
    </form>
  );
}
export function LicenceForm({ ctx, supplier }: { ctx: RenderedContext; supplier: string }) {
  const [s, act] = useActionState<BuyFormState, FormData>(licenceAction, {});
  const back = `/pembelian/pemasok/${supplier}`;
  const saved = useLeave(s, withOk(back, "izin"));
  const [kind, setKind] = useState("distributor");
  const [until, setUntil] = useState("");
  const [cert, setCert] = useState("");
  const err = s.fields ?? {};
  return (
    <form action={act} onReset={stay} aria-label="Catat izin pemasok" className={FORM}>
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="supplier" value={supplier} />
      <FormColumns side={<FormGuide title="Setelah disimpan" items={["Izin baru menggantikan yang lama. Catatan lama tetap tersimpan di halaman pemasok.", "Obat hanya dapat dipesan dari pemasok yang izin dan sertifikatnya masih berlaku, bila aturan pembelian obat sudah berlaku di cabang."]} />}>
      <FormSection title="Izin pemasok obat" description="Salin dari surat izinnya.">
        <Field label="Jenis pemasok" error={err.kind}>{(c) => (
          <FormSelect {...c} name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(LICENCE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</FormSelect>
        )}</Field>
        <Field label="Nomor izin" error={err.licence_no}>{(c) => <input {...c} name="licence_no" required maxLength={80} placeholder="Contoh: nomor izin PBF" className={FIELD_INPUT} />}</Field>
        <Field label="Izin berlaku sampai (opsional)" error={err.licence_until} help="Kosongkan bila izinnya tidak punya tanggal akhir.">{(c) => <FormDatePicker {...c} name="licence_until" value={until} onValueChange={setUntil} />}</Field>
        <Field label="Nomor sertifikat" error={err.certificate_no} help="CDOB untuk distributor, CPOB untuk pabrik.">{(c) => <input {...c} name="certificate_no" required maxLength={80} placeholder="Contoh: nomor sertifikat CDOB" className={FIELD_INPUT} />}</Field>
        <Field label="Sertifikat berlaku sampai" error={err.certificate_until}>{(c) => <FormDatePicker {...c} name="certificate_until" required value={cert} onValueChange={setCert} />}</Field>
      </FormSection>
      </FormColumns>
      <FormEnd answer={s} back={back}><SubmitButton aria-disabled={saved}>Simpan Izin</SubmitButton></FormEnd>
    </form>
  );
}
// keep: the rules hold and a stop is planned; starting from today takes the stop back.
export function RulesStartForm({ ctx, branch, today, active, keep }: { ctx: RenderedContext; branch: string; today: string; active: boolean; keep?: boolean }) {
  const [s, act] = useActionState<BuyFormState, FormData>(rulesStartAction, {});
  const [on, setOn] = useState(today);
  return (
    <form action={act} onReset={stay} aria-label={active ? "Mulai aturan pembelian obat" : "Hentikan aturan pembelian obat"} className="grid min-w-0 max-w-xl gap-3">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><BranchField branch={branch} /><input type="hidden" name="active" value={active ? "1" : "0"} />
      <Field label={keep ? "Tetap berlaku mulai tanggal" : active ? "Mulai berlaku tanggal" : "Berhenti berlaku tanggal"} error={s.fields?.date} help="Paling cepat hari ini. Penerimaan sebelum tanggal itu tidak berubah.">{(c) => <FormDatePicker {...c} name="date" required value={on} onValueChange={setOn} />}</Field>
      <FormNotice answer={s} />
      <SubmitButton variant={active ? "default" : "outline"} className="justify-self-start">{keep ? "Tetap Berlakukan" : active ? "Simpan Tanggal Mulai" : "Hentikan Aturan"}</SubmitButton>
    </form>
  );
}
export function DelegationForm({ ctx, today, staff, count }: { ctx: RenderedContext; today: string; staff: { id: string; name: string }[]; count: number }) {
  const [s, act] = useActionState<BuyFormState, FormData>(delegationAction, {});
  return <DelegationFields key={count} s={s} act={act} ctx={ctx} today={today} staff={staff} />; // a saved letter adds a row: the form starts again
}
function DelegationFields({ s, act, ctx, today, staff }: { s: BuyFormState; act: (f: FormData) => void; ctx: RenderedContext; today: string; staff: { id: string; name: string }[] }) {
  const [who, setWho] = useState("");
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState("");
  const err = s.fields ?? {};
  return (
    <form action={act} onReset={stay} aria-label="Catat surat pelimpahan" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} />
      <div className={GRID}>
        <Field label="Petugas farmasi" error={err.staff}>{(c) => (
          <FormSelect {...c} name="staff" required value={who} onChange={(e) => setWho(e.target.value)}><option value="" disabled>Pilih petugas</option>{staff.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</FormSelect>
        )}</Field>
        <Field label="Nomor surat" error={err.ref}>{(c) => <input {...c} name="ref" required maxLength={120} placeholder="Contoh: SPD/01/2027" className={FIELD_INPUT} />}</Field>
        <Field label="Mulai" error={err.from}>{(c) => <FormDatePicker {...c} name="from" required value={from} onValueChange={setFrom} />}</Field>
        <Field label="Sampai" error={err.until} help="Paling lama setahun.">{(c) => <FormDatePicker {...c} name="until" required value={until} onValueChange={setUntil} />}</Field>
        <Field label="Foto atau PDF surat yang ditandatangani" error={err.file} help="PDF, PNG, atau JPEG, paling besar 5 MB.">{(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" />}</Field>
      </div>
      <FormNotice answer={s} />
      <SubmitButton pendingLabel="Menyimpan…" className="justify-self-start">Simpan Surat</SubmitButton>
    </form>
  );
}
