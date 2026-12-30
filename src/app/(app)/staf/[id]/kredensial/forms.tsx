"use client";
// Tambah / Perpanjang Kredensial (Owner, Admin Pusat) and Periksa Sendiri (the only Owner), each on its own page (UX-3, PR-73; N07). A
// refusal keeps what was typed and the chosen file: the form stops React's reset, and what a picker holds is kept in state.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../../../components/templates/form-page";
import { Button } from "../../../../../components/ui/button";
import { Field } from "../../../../../components/ui/field";
import { FileInput } from "../../../../../components/ui/file-input";
import { FormDatePicker } from "../../../../../components/ui/form-date";
import { FormNotice } from "../../../../../components/ui/form-notice";
import { FormCombobox, FormSelect } from "../../../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_TEXTAREA } from "../../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../../components/ui/submit-button";
import { Key } from "../../../../../components/ui/form-key";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import { type CredentialActionState, recordCredentialAction, verifyAloneAction } from "../../kredensial-actions";
import { KIND_LABEL, KIND_PROFESSIONS, PERSONAL, PROFESSION_LABEL } from "../../kredensial-labels";

const stay = (e: React.FormEvent) => e.preventDefault();
const Done = ({ answer, back, children }: { answer: CredentialActionState; back: string; children?: React.ReactNode }) => (
  <div className="grid min-w-0 gap-4">
    <FormNotice answer={answer} />
    <div className="flex flex-wrap gap-2">
      <Button asChild><Link href={back} className="no-underline">Lihat Data Staf</Link></Button>
      {children}
    </div>
  </div>
);

export type OldCredential = { id: string; kind: string; profession: string; issuer: string; scope: string | null; branchId: string | null; label: string };

// `old`: the permit being renewed. Its kind, profession and branch are fixed, because a renewal is the same permit with a new number or date.
export function RecordCredentialForm({ staffId, branches, old, profession, therapist, replaceable, ctx }: {
  staffId: string; branches: { id: string; name: string }[]; old?: OldCredential; profession: string; therapist: boolean; replaceable: OldCredential[]; ctx: RenderedContext;
}) {
  const [state, action] = useActionState<CredentialActionState, FormData>(recordCredentialAction, {});
  const [again, setAgain] = useState(0); // the answer number after which "Tambah Lagi" was pressed
  const [v, setV] = useState({ kind: old?.kind ?? (profession === "terapis" ? "sertifikat" : "str"), profession: old?.profession ?? profession, branch_id: old?.branchId ?? (branches.length === 1 ? branches[0].id : ""), valid_from: "", expires_on: "", replaces: old?.id ?? "" });
  const set = (k: keyof typeof v) => (value: string) => setV((x) => ({ ...x, [k]: value }));
  const back = `/staf/${staffId}?bagian=izin`;
  if (state.ok && again !== state.n) {
    return (
      <Done answer={state} back={back}>
        {!old && <Button type="button" variant="outline" onClick={() => { setAgain(state.n ?? 0); setV((x) => ({ ...x, valid_from: "", expires_on: "", replaces: "" })); }}>Tambah Lagi</Button>}
      </Done>
    );
  }
  const professions = KIND_PROFESSIONS[v.kind];
  const same = replaceable.filter((r) => r.kind === v.kind);
  return (
    <form action={action} onReset={stay} aria-label={old ? "Perpanjang kredensial" : "Tambah kredensial"} className="min-w-0">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="staff_id" value={staffId} />
      <FormSection title="Data izin" description="Salin dari kartu atau surat izinnya."
        foot={
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state.ok ? {} : state} />
            <FormFoot note="Setelah disimpan, izin ini menunggu pemeriksaan.">
              <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
              <SubmitButton>Simpan Kredensial</SubmitButton>
            </FormFoot>
          </div>
        }>
        {old ? (
          <>
            {([["kind", old.kind], ["profession", old.profession], ["branch_id", old.branchId ?? ""], ["replaces", old.id]] as const).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}
            <FormRow label="Menggantikan" help="Izin lama tetap berlaku sampai izin baru diperiksa dan mulai berlaku.">
              <p className="m-0 text-sm [overflow-wrap:anywhere]">{old.label}</p>
            </FormRow>
          </>
        ) : (
          <>
            <Field label="Jenis" help={v.kind === "sertifikat" ? "Cukup untuk facial dan perawatan tubuh oleh terapis. Tindakan lain tetap butuh STR dan izin praktik." : "STR berlaku di semua cabang. SIP, SIPP dan SIPA untuk satu cabang."}>
              {(c) => (
                <FormSelect {...c} name="kind" value={v.kind} onChange={(e) => {
                  const kind = e.target.value;
                  setV((x) => ({ ...x, kind, replaces: "", profession: KIND_PROFESSIONS[kind].includes(x.profession) ? x.profession : KIND_PROFESSIONS[kind][0] }));
                }}>
                  {Object.entries(KIND_LABEL).filter(([k]) => therapist || k !== "sertifikat").map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </FormSelect>
              )}
            </Field>
            <Field label="Profesi">
              {(c) => (
                <FormSelect {...c} name="profession" value={v.profession} onChange={(e) => set("profession")(e.target.value)}>
                  {professions.map((p) => <option key={p} value={p}>{PROFESSION_LABEL[p]}</option>)}
                </FormSelect>
              )}
            </Field>
            {!PERSONAL.includes(v.kind) && (
              <Field label="Cabang">
                {(c) => (
                  <FormSelect {...c} name="branch_id" required value={v.branch_id} onChange={(e) => set("branch_id")(e.target.value)}>
                    <option value="" disabled>Pilih cabang</option>
                    {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </FormSelect>
                )}
              </Field>
            )}
            {same.length > 0 && (
              <Field label="Menggantikan" optional help="Pilih izin lama bila ini perpanjangannya.">
                {(c) => (
                  <FormCombobox {...c} name="replaces" value={v.replaces} onChange={(e) => set("replaces")(e.target.value)} searchPlaceholder="Cari izin lama…">
                    <option value="">Bukan perpanjangan</option>
                    {same.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </FormCombobox>
                )}
              </Field>
            )}
          </>
        )}
        <Field label="Nomor">{(c) => <input {...c} className={FIELD_INPUT} name="number" required minLength={3} maxLength={60} placeholder={`Nomor ${KIND_LABEL[v.kind]}`} autoComplete="off" />}</Field>
        <Field label="Penerbit">{(c) => <input {...c} className={FIELD_INPUT} name="issuer" defaultValue={old?.issuer} required minLength={3} maxLength={120} placeholder={v.kind === "sertifikat" ? "Contoh: Lembaga Sertifikasi Profesi" : "Contoh: Dinas Kesehatan Kota"} />}</Field>
        <Field label="Berlaku sejak">{(c) => <FormDatePicker {...c} name="valid_from" value={v.valid_from} onValueChange={set("valid_from")} required />}</Field>
        <Field label="Berlaku sampai" optional={PERSONAL.includes(v.kind)} help={PERSONAL.includes(v.kind) ? "Kosongkan bila berlaku seumur hidup." : undefined}>
          {(c) => <FormDatePicker {...c} name="expires_on" value={v.expires_on} onValueChange={set("expires_on")} required={!PERSONAL.includes(v.kind)} />}
        </Field>
        <Field label="Lingkup" optional>{(c) => <input {...c} className={FIELD_INPUT} name="scope" defaultValue={old?.scope ?? ""} maxLength={200} placeholder={v.kind === "sertifikat" ? "Contoh: Perawatan wajah" : "Contoh: Praktik umum"} />}</Field>
        <Field label="Foto atau berkas izin" optional help="PDF, PNG atau JPEG, paling besar 5 MB. Yang memeriksa mencocokkannya dengan data di atas.">
          {(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" />}
        </Field>
        <Field label="Letak dokumen" optional>{(c) => <input {...c} className={FIELD_INPUT} name="evidence_note" maxLength={300} placeholder="Contoh: Map kepegawaian, lemari arsip" />}</Field>
      </FormSection>
    </form>
  );
}

export function VerifyAloneForm({ staffId, credentialId, ctx }: { staffId: string; credentialId: string; ctx: RenderedContext }) {
  const [state, action] = useActionState<CredentialActionState, FormData>(verifyAloneAction, {});
  const back = `/staf/${staffId}?bagian=izin`;
  if (state.ok) return <Done answer={state} back={back} />;
  return (
    <form action={action} onReset={stay} aria-label="Periksa izin sendiri" className="min-w-0">
      <ContextFields ctx={ctx} />
      <Key key={state.n ?? 0} />
      <input type="hidden" name="staff_id" value={staffId} />
      <input type="hidden" name="id" value={credentialId} />
      <FormSection title="Hasil pemeriksaan" description="Berkas dan catatan ini disimpan dan tidak bisa diubah."
        foot={
          <div className="grid min-w-0 gap-3">
            <FormNotice answer={state} />
            <FormFoot note="Tercatat di Log Audit bahwa Owner memeriksanya sendiri.">
              <Button asChild variant="outline"><Link href={back} className="no-underline">Batal</Link></Button>
              <SubmitButton pendingLabel="Menyimpan…">Nyatakan Sudah Diperiksa</SubmitButton>
            </FormFoot>
          </div>
        }>
        <Field label="Foto atau berkas izin" help="PDF, PNG atau JPEG, paling besar 5 MB.">
          {(c) => <FileInput {...c} name="file" accept="application/pdf,image/png,image/jpeg" required />}
        </Field>
        <Field label="Catatan" help="Tulis cara Anda memeriksanya, minimal 10 huruf.">
          {(c) => <textarea {...c} name="note" required minLength={10} maxLength={500} rows={3} placeholder="Contoh: Nomor dan nama dicocokkan dengan kartu asli" className={FIELD_TEXTAREA} />}
        </Field>
        <FormRow label="Pernyataan">
          <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 text-sm">
            <input type="checkbox" name="agree" value="ya" required className="size-5 shrink-0 accent-[var(--tint)]" />
            <span className="min-w-0">Nama, nomor dan tanggalnya sudah saya cocokkan dengan izin asli.</span>
          </label>
        </FormRow>
      </FormSection>
    </form>
  );
}
