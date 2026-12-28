"use client";
// Pendaftaran Pasien forms (UX-4, PR-5, T-037) in two steps: "Cari dulu" (phone, name, No. RM, NIK), then the new-patient
// form (Permenkes identity and social data, guardian for minors), the duplicate step (Pilih / Buat Baru)
// and the result. The identity number field is never sent back by the server (plan r1 P1-2): after a refusal the browser itself puts back
// what was typed; after a pause the form carries only the sealed pair and shows the masked number. Fields remount from the
// returned values after every submit (the T-035 lesson), so what is shown is what is posted.
import { Search, UserPlus } from "lucide-react";
import Link from "next/link";
import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContextFields } from "../../../../components/context-fields";
import { SourceFields } from "../../../../components/patients/source-fields";
import { GUARDIAN_DOC } from "../[id]/labels";
import { FormColumns, FormFoot, FormGuide, FormSection } from "../../../../components/templates/form-page";
import { PersonCell } from "../../../../components/templates/person";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { Button } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { Field } from "../../../../components/ui/field";
import type { Match } from "../../../../modules/patients/patients";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { faults, type Refused } from "./fields";
import { registerAction, type RegisterState, searchAction, type SearchState } from "./actions";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT, SURFACE_CARD } from "../../../../components/ui/form-styles";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormNotice } from "../../../../components/ui/form-notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SubmitButton } from "../../../../components/ui/submit-button";

const input = FIELD_INPUT;
const hintCls = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

export const RELIGION = { islam: "Islam", kristen: "Kristen", katolik: "Katolik", hindu: "Hindu", buddha: "Buddha", konghucu: "Konghucu", lainnya: "Lainnya" };
export const EDUCATION = { tidak_sekolah: "Tidak sekolah", sd: "SD", smp: "SMP", sma: "SMA/SMK", diploma: "Diploma", s1: "S1", s2: "S2", s3: "S3", lainnya: "Lainnya" };
export const MARITAL = { belum_kawin: "Belum kawin", kawin: "Kawin", cerai_hidup: "Cerai hidup", cerai_mati: "Cerai mati" };
const IDENTITY = { nik: "NIK (KTP/KK)", passport: "Paspor", kitas: "KITAS/KITAP", newborn_via_guardian: "Bayi baru lahir (lewat wali)" };
const RELATION = { ayah: "Ayah", ibu: "Ibu", wali: "Wali", lainnya: "Lainnya" };

// Booking for a patient: from a lead it goes on in that lead's booking, else in Jadwal.
const booking = (patient: string, lead?: string) => lead ? { href: `/lead/${lead}/janji?pasien=${patient}`, label: "Lanjutkan Janji dari Lead" } : { href: `/jadwal/baru?pasien=${patient}`, label: "Buat Janji" };
// An answer that replaces or tops the long form takes the focus, so it is in view and read aloud; the pressed button is gone or far below.
function Answer({ role, className, children }: { role: "alert" | "status"; className: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return <div ref={box} role={role} tabIndex={-1} className={`scroll-mt-20 ${className}`}>{children}</div>;
}
// A button that is a link; the name after it is read aloud, since the same words repeat per patient.
const Go = ({ href, name, primary = false, children }: { href: string; name?: string; primary?: boolean; children: React.ReactNode }) => (
  <Button asChild variant={primary ? "default" : "outline"} size={name ? "sm" : "default"}>
    <Link href={href} prefetch={false} className="no-underline">{children}{name && <span className="sr-only">{` ${name}`}</span>}</Link>
  </Button>
);
// A found patient opens (profile) or goes on to booking: the "pilih" of the duplicate step and the result of Cari dulu.
function MatchList({ label, matches, lead }: { label: string; matches: Match[]; lead?: string }) {
  return (
    <RowList label={label}>
      {matches.map((m) => (
        <WorkRow key={m.id} person name={m.fullName} detail={`${m.mrn} · lahir ${m.birthYear}${m.maskedPhone ? ` · ${m.maskedPhone}` : ""}`}
          next={<><Go href={`/pasien/${m.id}`} name={m.fullName}>Buka Profil</Go><Go href={booking(m.id, lead).href} name={m.fullName}>{booking(m.id, lead).label}</Go></>} />
      ))}
    </RowList>
  );
}

// The placeholder follows the chosen field, so a name is never typed into a phone search (visual P2).
const SEARCH_HINT: Record<string, string> = { phone: "Contoh: 081234567890", name: "Nama pasien", mrn: "Contoh: RM-000123", nik: "16 angka NIK" };

const STEP_H2 = "m-0 w-fit text-base font-semibold text-foreground";
// Both steps stay mounted, so going back to the search keeps what was typed. `run` starts everything over: a link to this same page
// would keep the answer on screen.
export function Registration(p: { ctx: RenderedContext; branches: Branch[]; needsBranch: boolean; lead?: string; source?: string }) {
  const [run, setRun] = useState(0);
  const [step, setStep] = useState(1);
  // the heading of the step now shown takes the focus, since the pressed button is gone
  const show = (to: 1 | 2, again = false) => {
    flushSync(() => { setStep(to); if (again) setRun(run + 1); });
    document.getElementById(to === 1 ? "cari-dulu" : "pasien-baru")?.focus();
  };
  // the name or number that was searched is not typed twice; what already stands in the form stays
  const carry = (by: string, q: string) => {
    const name = by === "phone" ? "phone" : by === "name" ? "full_name" : null;
    const field = name && document.getElementById("pasien-baru")?.closest("form")?.elements.namedItem(name);
    if (field instanceof HTMLInputElement && !field.value) field.value = q.trim();
  };
  return (
    <div key={run} className="grid min-w-0">
      <div hidden={step !== 1}>
        <FormColumns side={<FormGuide title="Setelah mencari" items={[
          "Pasien sudah ada: buka profilnya atau langsung buat janji.",
          "Belum ada: tekan Isi Data Pasien Baru. Nama atau nomor HP yang Anda cari sudah terisi di sana.",
          "Pasien di bawah 18 tahun dan bayi baru lahir perlu data wali.",
        ]} />}>
          <section aria-labelledby="cari-dulu" className={`grid min-w-0 gap-4 ${SURFACE_CARD}`}>
            <div className="grid min-w-0 gap-1">
              <h2 id="cari-dulu" tabIndex={-1} className={STEP_H2}>Langkah 1 dari 2: Cari dulu</h2>
              <p className={hintCls}>Supaya satu pasien tidak tercatat dua kali.</p>
            </div>
            <SearchFirst ctx={p.ctx} lead={p.lead} onNew={(by, q) => { show(2); carry(by, q); }} />
          </section>
        </FormColumns>
      </div>
      <div hidden={step !== 2}><RegisterForm {...p} onBack={() => show(1)} restart={() => show(1, true)} /></div>
    </div>
  );
}

function SearchFirst({ ctx, lead, onNew }: { ctx: RenderedContext; lead?: string; onNew: (by: string, q: string) => void }) {
  const [state, action, pending] = useActionState<SearchState, FormData>(searchAction, {});
  const [by, setBy] = useState(state.values?.by ?? "phone");
  // The server never sends the search text back; it stays here in the browser, except a NIK, which goes after each answer.
  const [q, setQ] = useState("");
  const [seen, setSeen] = useState(state);
  if (seen !== state) { setSeen(state); if ([by, state.values?.by].includes("nik")) setQ(""); }
  const none = Boolean(state.searched) && !state.matches?.length;
  return (
    <form action={action} className="@container grid min-w-0 gap-4" aria-label="Cari pasien dulu">
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 gap-3 @[36rem]:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] items-end">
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
          {(c) => <input {...c} className={input} name="q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={SEARCH_HINT[by] ?? "Kata pencarian"} autoComplete="off" />}
        </Field>
        <SubmitButton variant={none ? "outline" : "default"} pendingLabel="Mencari…" aria-disabled={pending}><Search aria-hidden="true" />Cari Dulu</SubmitButton>
      </div>
      <FormNotice answer={state} />
      {state.searched && (state.matches?.length
        ? <MatchList label="Hasil pencarian" matches={state.matches} lead={lead} />
        : <p role="status" className="m-0 text-sm font-medium">Belum ada pasien yang cocok. Lanjutkan dengan mengisi data pasien baru.</p>)}
      {/* the prominent button is the likely next one: the search, or the form once nobody matched */}
      <div className="border-t border-border pt-4">
        <FormFoot note="Pasien belum pernah tercatat di klinik ini?">
          <Button type="button" variant={none ? "default" : "outline"} onClick={() => onNew(by, q)}><UserPlus aria-hidden="true" />Isi Data Pasien Baru</Button>
        </FormFoot>
      </div>
    </form>
  );
}

type Branch = { id: string; name: string };

export function RegisterForm({ ctx, branches, needsBranch, lead, source, onBack, restart }: {
  ctx: RenderedContext; branches: Branch[]; needsBranch: boolean; lead?: string; source?: string; onBack?: () => void; restart?: () => void;
}) {
  // The identity number as typed, in this browser only: never in the state, which goes to the server and back. A refusal gives it back to the field.
  const typedId = useRef("");
  // One key for this patient, however often the form is sent: only a registration is kept under it (actions.ts), so a refusal needs no new one.
  const [key] = useState(() => crypto.randomUUID());
  const [state, action] = useActionState<RegisterState & { n: number }, FormData>(
    async (prev, f) => {
      if (prev.done) return prev; // a second sending that waited for the first: the patient stands, a duplicate answer would hide that
      if (f.has("identity_number")) typedId.current = String(f.get("identity_number")); // a paused form has none; after an unknown outcome it is asked again
      f.set("key", key);
      const r = await registerAction({}, f);
      if (r.done) typedId.current = "";
      return { ...r, n: prev.n + 1 };
    },
    { n: 0 },
  );
  if (state.done) {
    const pid = state.done.patientId;
    return (
      <Answer role="status" className={`grid min-w-0 gap-4 ${SURFACE_CARD}`}>
        <p className="m-0 text-base font-semibold">Pasien terdaftar</p>
        <PersonCell name={state.done.name} detail={state.done.mrn} badge={<StatusBadge tone="success">Tersimpan</StatusBadge>} />
        <p className={hintCls}>Langkah berikutnya: catat persetujuan pasien, lalu buat janji atau catat kedatangan tanpa janji.</p>
        <div className="flex min-w-0 flex-wrap gap-2 border-t border-border pt-4">
          {lead && <Go primary href={booking(pid, lead).href}>{booking(pid, lead).label}</Go>}
          <Go primary={!lead} href={`/pasien/${pid}?bagian=persetujuan`}>Catat Persetujuan</Go>
          {!lead && <Go href={booking(pid).href}>{booking(pid).label}</Go>}
          <Go href="/antrean#datang">Pasien Datang (tanpa janji)</Go>
          <Button type="button" variant="outline" onClick={restart}>Daftarkan Pasien Lain</Button>
        </div>
      </Answer>
    );
  }
  return <RegisterFields key={state.n} ctx={ctx} branches={branches} needsBranch={needsBranch} state={state} action={action} lead={lead} source={source} onBack={state.sent ? restart : onBack} restart={restart} typedId={typedId} />;
}

function RegisterFields({ ctx, branches, needsBranch, state, action, lead, source, onBack, restart, typedId }: {
  typedId: React.RefObject<string>; ctx: RenderedContext; branches: Branch[]; needsBranch: boolean; state: RegisterState; action: (f: FormData) => void; lead?: string; source?: string; onBack?: () => void; restart?: () => void;
}) {
  const v = state.values ?? {};
  const [stopped, setStopped] = useState<Refused | null>(null); // found before sending: nothing typed is lost, also not the NIK
  const err = (stopped ?? state).fields ?? {};
  const [type, setType] = useState(v.identity_type ?? "nik");
  const refill = useCallback((el: HTMLInputElement | null) => { if (el) el.value = typedId.current; }, [typedId]); // the value alone: the number stands in no HTML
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
    <form action={action} className="grid min-w-0 gap-4" aria-label="Pasien baru" noValidate onSubmit={(e) => {
      const f = new FormData(e.currentTarget);
      const wrong = faults((name) => String(f.get(name) ?? "").trim(), { sealed: Boolean(sealed), guardian: minor, branch: needsBranch });
      setStopped(wrong);
      if (wrong) e.preventDefault();
    }}>
      <ContextFields ctx={ctx} />
      <div className="grid min-w-0 gap-1">
        <h2 id="pasien-baru" tabIndex={-1} className={STEP_H2}>Langkah 2 dari 2: Data pasien baru</h2>
        <p className={hintCls}>Semua isian wajib, kecuali yang bertanda (opsional).</p>
        <Disclosure summary="Kenapa wajib?">
          <p className={`max-w-[70ch] ${hintCls}`}>Aturan rekam medis (Permenkes 24/2022 Pasal 14) mewajibkan klinik mencatat identitas pasien serta agama, pekerjaan, pendidikan dan status perkawinannya.</p>
        </Disclosure>
      </div>
      {pause && (
        <Answer role="alert" className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-warning/40 bg-card p-4 min-[700px]:p-6">
          {pause.code === "duplicate_identity" ? (
            <>
              <p className="m-0 text-sm font-semibold">Nomor identitas ini sudah terdaftar. Gunakan data pasien yang ada.</p>
              <MatchList label="Pasien dengan identitas yang sama" matches={pause.matches} lead={lead} />
            </>
          ) : (
            <>
              <p className="m-0 text-sm font-semibold">Sudah ada pasien dengan nomor HP ini, atau dengan nama dan tanggal lahir yang sama.</p>
              <MatchList label="Pasien yang mirip" matches={pause.matches} lead={lead} />
              <p className={hintCls}>Bila orang yang sama, buka profilnya di atas. Bila orang berbeda, tekan Buat Baru.</p>
              {sealed && (
                <>
                  <input type="hidden" name="sealed_enc" value={sealed.enc} />
                  <input type="hidden" name="sealed_bidx" value={sealed.bidx} />
                </>
              )}
              <input type="hidden" name="decision" value="new" />
            </>
          )}
        </Answer>
      )}
      <FormColumns side={
      <FormSection title="Data sosial" stacked>
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] items-start gap-4">
          <Field label="Agama" error={err.religion}>
            {(c) => (
              <FormSelect {...c} name="religion" defaultValue={v.religion ?? ""}>
                <option value="">Pilih</option>
                {Object.entries(RELIGION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="Pekerjaan" error={err.occupation}>{(c) => <FormInput {...c} lock="letters" maxLength={80} name="occupation" defaultValue={v.occupation ?? ""} placeholder="Contoh: Karyawan swasta" />}</Field>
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
        <SourceFields source={state.values ? v.source : source} lead={source && lead} inviter={v.inviter} inviterName={v.inviter_name} mayKnow={v.inviter_may_know === "on"} />
      </FormSection>
      }>
      <FormSection title="Identitas" stacked>
        {needsBranch && (
          <Field label="Cabang pendaftaran" error={err.branch_id}>
            {(c) => (
              <FormSelect {...c} name="branch_id" defaultValue={v.branch_id ?? (branches.length === 1 ? branches[0].id : "")} required>
                <option value="">Pilih cabang</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
        )}
        <Field label="Nama lengkap" error={err.full_name}>{(c) => <FormInput {...c} lock="letters" name="full_name" defaultValue={v.full_name ?? ""} placeholder="Masukkan nama lengkap pasien" autoComplete="off" />}</Field>
        <div className="grid min-w-0 gap-4 min-[700px]:grid-cols-2 items-start">
          <Field label="Tanggal lahir" error={err.birth_date}>{(c) => <FormDatePicker {...c} birth name="birth_date" value={birth} onChange={(e) => setBirth(e.target.value)}  />}</Field>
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
        <div className="grid min-w-0 gap-4 min-[700px]:grid-cols-2 items-start">
          <Field label="Jenis identitas" error={err.identity_type}>
            {(c) => (
              <FormSelect {...c} name="identity_type" value={type} onChange={(e) => setType(e.target.value)}>
                {Object.entries(IDENTITY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </FormSelect>
            )}
          </Field>
          {type !== "newborn_via_guardian" && (sealed ? (
            <Field label="Nomor identitas" help="Tersimpan aman dan tidak ditampilkan lagi.">
              {(c) => <input {...c} className={input} value={sealed.masked} readOnly />}
            </Field>
          ) : (
            <Field label={type === "nik" ? "NIK (16 angka)" : "Nomor identitas"} help="Disimpan aman setelah pendaftaran, lalu tidak ditampilkan lagi." error={err.identity_number}>
              {(c) => <FormInput {...c} ref={refill} lock={type === "nik" ? "digitCode" : "code"} maxLength={type === "nik" ? 16 : undefined} name="identity_number" placeholder={type === "nik" ? "Contoh: 3171012345670001" : "Masukkan nomor identitas"} autoComplete="off" />}
            </Field>
          ))}
        </div>
        {type !== "nik" && (
          <Field label="Alasan tanpa NIK" error={err.no_identity_reason}>{(c) => <input {...c} className={input} name="no_identity_reason" defaultValue={v.no_identity_reason ?? ""} placeholder="Tulis alasan tanpa NIK" />}</Field>
        )}
        <Field label="Alamat" optional>{(c) => <input {...c} className={input} name="address" defaultValue={v.address ?? ""} placeholder="Masukkan alamat lengkap" autoComplete="off" />}</Field>
      </FormSection>
      {showGuardian && (
        <FormSection title="Wali" stacked description={minor || type === "newborn_via_guardian" ? "Wajib untuk pasien di bawah 18 tahun dan bayi baru lahir." : "Opsional."}>
          <Field label="Nama wali" error={err.g_name}>{(c) => <FormInput {...c} lock="letters" name="g_name" defaultValue={v.g_name ?? ""} placeholder="Masukkan nama lengkap wali" autoComplete="off" />}</Field>
          <div className="grid min-w-0 gap-4 min-[700px]:grid-cols-2 items-start">
            <Field label="Hubungan">
              {(c) => (
                <FormSelect {...c} name="g_relation" defaultValue={v.g_relation ?? "ibu"}>
                  {Object.entries(RELATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </FormSelect>
              )}
            </Field>
            <Field label="HP wali" optional error={err.g_phone}>{(c) => <FormInput {...c} lock="phone" name="g_phone" defaultValue={v.g_phone ?? ""} placeholder="Contoh: 081234567890" autoComplete="off" />}</Field>
            <Field label="Dokumen wali yang dilihat" optional>
              {(c) => (
                <FormSelect {...c} name="g_document" defaultValue={v.g_document ?? ""}>
                  <option value="">Belum dilihat</option>
                  {Object.entries(GUARDIAN_DOC).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </FormSelect>
              )}
            </Field>
          </div>
        </FormSection>
      )}
      </FormColumns>
      <FormNotice answer={stopped ?? state} />
      <div className="border-t border-border pt-4">
        <FormFoot note="Persetujuan pasien (layanan & rekam medis, foto klinis, pesan WhatsApp) dicatat di profil pasien setelah terdaftar.">
          {pause ? <Button type="button" variant="outline" onClick={restart}>Batal</Button> : <Button type="button" variant="outline" onClick={onBack}>Kembali ke Pencarian</Button>}
          {pause?.code === "duplicate_decision_required"
            ? <SubmitButton>Buat Baru</SubmitButton>
            : pause?.code === "duplicate_identity" ? null : <SubmitButton>Daftarkan</SubmitButton>}
        </FormFoot>
      </div>
    </form>
  );
}
