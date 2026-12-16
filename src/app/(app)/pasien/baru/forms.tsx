"use client";
// Pendaftaran Pasien forms (UX-4, PR-5, T-037): "Cari dulu" (phone, name, No. RM, NIK), the new-patient
// form (Permenkes identity and social data, guardian for minors), the duplicate step (Pilih / Buat Baru)
// and the result. The identity number field is never refilled from the server (plan r1 P1-2): after a
// pause the form carries only the sealed pair and shows the masked number. Fields remount from the
// returned values after every submit (the T-035 lesson), so what is shown is what is posted.
import Link from "next/link";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Button } from "../../../../components/ui/button";
import { Field, FieldGroup } from "../../../../components/ui/field";
import type { Match } from "../../../../modules/patients/patients";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { registerAction, type RegisterState, searchAction, type SearchState } from "./actions";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { SubmitButton } from "../../../../components/ui/submit-button";

const input = FIELD_INPUT;
const hintCls = "text-xs text-muted-foreground";

export const RELIGION = { islam: "Islam", kristen: "Kristen", katolik: "Katolik", hindu: "Hindu", buddha: "Buddha", konghucu: "Konghucu", lainnya: "Lainnya" };
export const EDUCATION = { tidak_sekolah: "Tidak sekolah", sd: "SD", smp: "SMP", sma: "SMA/SMK", diploma: "Diploma", s1: "S1", s2: "S2", s3: "S3", lainnya: "Lainnya" };
export const MARITAL = { belum_kawin: "Belum kawin", kawin: "Kawin", cerai_hidup: "Cerai hidup", cerai_mati: "Cerai mati" };
const IDENTITY = { nik: "NIK (KTP/KK)", passport: "Paspor", kitas: "KITAS/KITAP", newborn_via_guardian: "Bayi baru lahir (lewat wali)" };
const RELATION = { ayah: "Ayah", ibu: "Ibu", wali: "Wali", lainnya: "Lainnya" };

const tint = "inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]";
// A found patient opens (profile) or goes on to booking (/jadwal reads ?pasien=): the "pilih" of the duplicate step and the result of Cari dulu.
function MatchList({ label, matches }: { label: string; matches: Match[] }) {
  return (
    <ul aria-label={label} className="m-0 grid list-none gap-2 p-0">
      {matches.map((m) => (
        <li key={m.id} className="grid min-w-0 gap-1 rounded-[var(--radius-field)] border border-[var(--separator)] p-3">
          <span className="font-semibold [overflow-wrap:anywhere]">{m.fullName}</span>
          <span className={`${hintCls} [overflow-wrap:anywhere]`}>{m.mrn} · lahir {m.birthYear}{m.maskedPhone ? ` · ${m.maskedPhone}` : ""}</span>
          <div className="flex min-w-0 flex-wrap gap-x-4">
            <Link href={`/pasien/${m.id}`} className={tint}>Buka Profil<span className="sr-only">{` ${m.fullName}`}</span></Link>
            <Link href={`/jadwal?pasien=${m.id}`} className={tint}>Buat Janji<span className="sr-only">{` ${m.fullName}`}</span></Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

// The placeholder follows the chosen field, so a name is never typed into a phone search (visual P2).
const SEARCH_HINT: Record<string, string> = { phone: "Contoh: 081234567890", name: "Nama pasien", mrn: "Contoh: RM-000123", nik: "16 digit NIK" };

export function SearchFirst({ ctx }: { ctx: RenderedContext }) {
  const [state, action, pending] = useActionState<SearchState, FormData>(searchAction, {});
  const [by, setBy] = useState(state.values?.by ?? "phone");
  return (
    <form action={action} className="@container grid min-w-0 gap-3" aria-label="Cari pasien dulu">
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 gap-3 @[32rem]:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] items-start">
        <Field label="Cari berdasarkan">
          {(c) => (
            <FormSelect {...c} name="by" value={by} onChange={(e) => setBy(e.target.value)}>
              <option value="phone">Nomor HP</option>
              <option value="name">Nama</option>
              <option value="mrn">No. RM</option>
              <option value="nik">NIK</option>
            </FormSelect>
          )}
        </Field>
        <Field label="Kata pencarian">
          {(c) => <input {...c} className={input} name="q" placeholder={SEARCH_HINT[by] ?? "Kata pencarian"} autoComplete="off" />}
        </Field>
      </div>
      {state.error && <p role="alert" className="m-0 text-[var(--danger)]">{state.error}</p>}
      {state.searched && (state.matches?.length
        ? <MatchList label="Hasil pencarian" matches={state.matches} />
        : <p role="status" className="m-0">Belum ada pasien yang cocok. Daftarkan sebagai pasien baru di bawah.</p>)}
      <div><Button type="submit" variant="secondary" aria-disabled={pending}>Cari Dulu</Button></div>
    </form>
  );
}

type Branch = { id: string; name: string };

export function RegisterForm({ ctx, branches, needsBranch }: { ctx: RenderedContext; branches: Branch[]; needsBranch: boolean }) {
  const [state, action] = useActionState<RegisterState & { n: number }, FormData>(
    async (prev, f) => ({ ...(await registerAction(prev, f)), n: prev.n + 1 }),
    { n: 0 },
  );
  if (state.done) {
    const pid = state.done.patientId;
    return (
      <div role="status" className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
        <p className="m-0 text-base font-semibold">Pasien terdaftar</p>
        <p className="m-0">{state.done.name} · <span className="font-semibold">{state.done.mrn}</span></p>
        <p className={`m-0 ${hintCls}`}>Langkah berikutnya: catat persetujuan pasien, lalu buat janji atau catat kedatangan tanpa janji.</p>
        <div className="flex min-w-0 flex-wrap gap-x-4">
          <Link href={`/pasien/${pid}#persetujuan`} className={tint}>Catat Persetujuan</Link>
          <Link href={`/jadwal?pasien=${pid}`} className={tint}>Buat Janji</Link>
          <Link href="/antrean#datang" className={tint}>Pasien Datang (tanpa janji)</Link>
          <Link href="/pasien/baru" className={tint}>Daftarkan pasien lain</Link>
        </div>
      </div>
    );
  }
  return <RegisterFields key={state.n} ctx={ctx} branches={branches} needsBranch={needsBranch} state={state} action={action} />;
}

function RegisterFields({ ctx, branches, needsBranch, state, action }: {
  ctx: RenderedContext; branches: Branch[]; needsBranch: boolean; state: RegisterState; action: (f: FormData) => void;
}) {
  const v = state.values ?? {};
  const err = state.fields ?? {};
  const [type, setType] = useState(v.identity_type ?? "nik");
  const [birth, setBirth] = useState(v.birth_date ?? "");
  const minor = (() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return false;
    const [y, m, d] = birth.split("-").map(Number);
    const now = new Date();
    const eighteen = new Date(y + 18, m - 1, d);
    return eighteen > now;
  })();
  const pause = state.pause;
  const sealed = pause?.sealed ?? null;
  const showGuardian = minor || type === "newborn_via_guardian" || !!v.g_name;
  return (
    <form action={action} className="grid min-w-0 gap-4" aria-label="Pasien baru">
      <ContextFields ctx={ctx} />
      {pause && (
        <div role="alert" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-[var(--warning)] bg-card p-4 shadow-xs">
          {pause.code === "duplicate_identity" ? (
            <>
              <p className="m-0 font-semibold">Nomor identitas ini sudah terdaftar. Gunakan data pasien yang ada.</p>
              <MatchList label="Pasien dengan identitas yang sama" matches={pause.matches} />
            </>
          ) : (
            <>
              <p className="m-0 font-semibold">Nomor HP dipakai pasien lain — pilih atau buat baru</p>
              <MatchList label="Pasien yang mirip" matches={pause.matches} />
              <p className={`m-0 ${hintCls}`}>Bila orang yang sama, buka profilnya di atas. Bila orang berbeda, tekan Buat Baru.</p>
              {sealed && (
                <>
                  <input type="hidden" name="sealed_enc" value={sealed.enc} />
                  <input type="hidden" name="sealed_bidx" value={sealed.bidx} />
                </>
              )}
              <input type="hidden" name="decision" value="new" />
            </>
          )}
        </div>
      )}
      <FieldGroup title="Identitas" note="Data minimum rekam medis (Permenkes 24/2022 Pasal 14).">
        {needsBranch && (
          <Field label="Cabang pendaftaran">
            {(c) => (
              <FormSelect {...c} name="branch_id" defaultValue={v.branch_id ?? branches[0]?.id ?? ""}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        <Field label="Nama lengkap" error={err.full_name}>{(c) => <FormInput {...c} lock="letters" name="full_name" defaultValue={v.full_name ?? ""} placeholder="Masukkan nama lengkap pasien" autoComplete="off" />}</Field>
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
          <Field label="Tanggal lahir" error={err.birth_date}>{(c) => <FormDatePicker {...c} name="birth_date" value={birth} onChange={(e) => setBirth(e.target.value)}  />}</Field>
          <Field label="Jenis kelamin" error={err.sex}>
            {(c) => (
              <FormSelect {...c} name="sex" defaultValue={v.sex ?? ""}>
                <option value="">Pilih</option>
                <option value="female">Perempuan</option>
                <option value="male">Laki-laki</option>
              </FormSelect>
            )}
          </Field>
        </div>
        <Field label="Nomor HP (WhatsApp)" error={err.phone} help="Satu nomor boleh dipakai beberapa pasien (misalnya keluarga).">
          {(c) => <FormInput {...c} lock="phone" name="phone" defaultValue={v.phone ?? ""} placeholder="Contoh: 081234567890" autoComplete="off" />}
        </Field>
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
          <Field label="Jenis identitas" error={err.identity_type}>
            {(c) => (
              <FormSelect {...c} name="identity_type" value={type} onChange={(e) => setType(e.target.value)}>
                {Object.entries(IDENTITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          {type !== "newborn_via_guardian" && (sealed ? (
            <Field label="Nomor identitas" help="Tersimpan terenkripsi; tidak ditampilkan ulang.">
              {(c) => <input {...c} className={input} value={sealed.masked} readOnly />}
            </Field>
          ) : (
            <Field label={type === "nik" ? "NIK (16 digit)" : "Nomor identitas"} help="Disimpan terenkripsi." error={err.identity_number}>
              {(c) => <FormInput {...c} lock={type === "nik" ? "digits" : "code"} maxLength={type === "nik" ? 16 : undefined} name="identity_number" placeholder={type === "nik" ? "Contoh: 3171012345670001" : "Masukkan nomor identitas"} autoComplete="off" />}
            </Field>
          ))}
        </div>
        {type !== "nik" && (
          <Field label="Alasan tanpa NIK" error={err.no_identity_reason}>{(c) => <input {...c} className={input} name="no_identity_reason" defaultValue={v.no_identity_reason ?? ""} placeholder="Tulis alasan tanpa NIK" />}</Field>
        )}
        <Field label="Alamat" optional>{(c) => <input {...c} className={input} name="address" defaultValue={v.address ?? ""} placeholder="Masukkan alamat lengkap" autoComplete="off" />}</Field>
      </FieldGroup>
      <FieldGroup title="Data sosial" note="Wajib menurut Permenkes 24/2022 Pasal 14 ayat (4).">
        <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
          <Field label="Agama" error={err.religion}>
            {(c) => (
              <FormSelect {...c} name="religion" defaultValue={v.religion ?? ""}>
                <option value="">Pilih</option>
                {Object.entries(RELIGION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="Pekerjaan" error={err.occupation}>{(c) => <FormInput {...c} lock="letters" name="occupation" defaultValue={v.occupation ?? ""} placeholder="Contoh: Karyawan swasta" />}</Field>
          <Field label="Pendidikan" error={err.education}>
            {(c) => (
              <FormSelect {...c} name="education" defaultValue={v.education ?? ""}>
                <option value="">Pilih</option>
                {Object.entries(EDUCATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="Status perkawinan" error={err.marital_status}>
            {(c) => (
              <FormSelect {...c} name="marital_status" defaultValue={v.marital_status ?? ""}>
                <option value="">Pilih</option>
                {Object.entries(MARITAL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
        </div>
      </FieldGroup>
      {showGuardian && (
        <FieldGroup title="Wali" note={minor || type === "newborn_via_guardian" ? "Wajib untuk pasien di bawah 18 tahun dan bayi baru lahir." : "Opsional."}>
          <Field label="Nama wali">{(c) => <FormInput {...c} lock="letters" name="g_name" defaultValue={v.g_name ?? ""} placeholder="Masukkan nama lengkap wali" autoComplete="off" />}</Field>
          <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
            <Field label="Hubungan">
              {(c) => (
                <FormSelect {...c} name="g_relation" defaultValue={v.g_relation ?? "ibu"}>
                  {Object.entries(RELATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </FormSelect>
              )}
            </Field>
            <Field label="HP wali" optional>{(c) => <FormInput {...c} lock="phone" name="g_phone" defaultValue={v.g_phone ?? ""} placeholder="Contoh: 081234567890" autoComplete="off" />}</Field>
          </div>
        </FieldGroup>
      )}
      <FormNotice answer={state} />
      <p className={`m-0 ${hintCls}`}>Persetujuan pasien (layanan & rekam medis, foto klinis, pesan WhatsApp) dicatat di profil pasien setelah terdaftar.</p>
      <div className="flex flex-wrap gap-2">
        {pause?.code === "duplicate_decision_required"
          ? <SubmitButton>Buat Baru</SubmitButton>
          : pause?.code === "duplicate_identity" ? null : <SubmitButton>Daftarkan</SubmitButton>}
        {pause && <Link href="/pasien/baru" className="inline-flex min-h-[var(--target)] items-center px-3 font-semibold text-[var(--tint)]">Batal</Link>}
      </div>
    </form>
  );
}
