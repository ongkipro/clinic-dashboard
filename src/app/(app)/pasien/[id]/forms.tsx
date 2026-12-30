"use client";
// Profil Pasien forms (UX-29, PR-49, T-040): Tarik Persetujuan (channel and reason), Ubah Data and Salinan Rekam Medis (HYG-AUDIT-22); Catat
// Persetujuan is in consent-form.tsx. Every write form posts its rendered context
// (HYG-009 B2-1) and a per-mount idempotency key (a retry replays; a remount after an answer gets a new key).
import { Download, PencilLine } from "lucide-react";
import { useActionState, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormFoot } from "../../../../components/templates/form-page";
import { Button } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { NO_OCCUPATION } from "../../../../modules/patients/empty";
import type { PatientEdit } from "../../../../modules/patients/patients";
import { type ConsentState, correctNikAction, type EditState, replaceGuidingAction, updateAction, withdrawAction } from "./actions";
import { ConfirmSubmit } from "../../kasir/confirm";
import { useFocusBack } from "../_components/focus";
import { GuardianFields, isMinor } from "../_components/guardian-fields";
import { answers, EDUCATION, MARITAL, RELIGION, SEX } from "./labels";
import { PersonName } from "../../../../components/templates/person";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../../components/ui/form-styles";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Key } from "../../../../components/ui/form-key";
import { Channel } from "./consent-form";

const input = FIELD_INPUT;
// a form opened in its card: its own frame from 640 px; on a phone the card is the frame, or the words get no room at 200 % text
const box = "grid w-full min-w-0 gap-4 min-[640px]:rounded-[var(--radius-group)] min-[640px]:border min-[640px]:border-border min-[640px]:p-4";
const boxTitle = "m-0 text-sm font-semibold text-foreground";
const hintCls = "m-0 max-w-[70ch] text-xs text-muted-foreground";

// Tarik Persetujuan for one active row (never the care notice; the database refuses it too).
export function WithdrawConsent({ ctx, patient, consent, label }: { ctx: RenderedContext; patient: string; consent: string; label: string }) {
  const [s, act, pending] = useActionState<ConsentState, FormData>(withdrawAction, {});
  const [open, setOpen] = useState(false);
  const at = useFocusBack(`${open}${s.n ?? 0}`);
  return (
    <div ref={at} className="grid min-w-0 gap-2">
      {!open && <div><Button type="button" variant="ghost" size="sm" className="-ml-3" aria-expanded={false} onClick={() => setOpen(true)}>Tarik Persetujuan</Button></div>}
      {!open && <FormNotice answer={s} />}
      {open && (
        <form action={act} key={`w${s.n ?? 0}`} aria-label={`Tarik persetujuan ${label}`} tabIndex={-1} className={box}>
          <ContextFields ctx={ctx} /><Key />
          <input type="hidden" name="patient" value={patient} />
          <input type="hidden" name="consent" value={consent} />
          <Channel value={s.values?.channel} />
          <Field label="Alasan penarikan">{(c) => <input {...c} className={input} name="reason" defaultValue={s.values?.reason ?? ""} placeholder="Tulis alasan penarikan persetujuan" />}</Field>
          <FormNotice answer={s} />
          <FormFoot>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <Button type="submit" variant="destructive" aria-disabled={pending}>Tarik Persetujuan</Button>
          </FormFoot>
        </form>
      )}
    </div>
  );
}

// Ubah Data: identity and contact fields (not the identity number or its type) with a reason; a minor without a guardian gets one here too. The form posts the
// snapshot it showed, so an edit made meanwhile by someone else is refused, not overwritten. The key rotates after a known
// answer and is kept after an unknown one (a resend replays); the fields remount from the posted values after every answer.
export function EditPatient({ ctx, patient, before, hasGuardian }: { ctx: RenderedContext; patient: string; before: PatientEdit; hasGuardian: boolean }) {
  const [s, act, pending] = useActionState<EditState, FormData>(updateAction, {});
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState(() => ({ data: crypto.randomUUID(), guardian: crypto.randomUUID() }));
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (!s.keep) setKeys({ data: crypto.randomUUID(), guardian: crypto.randomUUID() });
    if (s.ok) setOpen(false);
  }
  const at = useFocusBack(`${open}${s.n ?? 0}`);
  const v = s.values ?? {};
  const val = (k: keyof PatientEdit) => v[k] ?? before[k] ?? "";
  const [birth, setBirth] = useState(val("birth_date"));
  if (!open) {
    return (
      <div ref={at} className="grid min-w-0 gap-2">
        <div><Button type="button" variant="outline" aria-expanded={false} onClick={() => { setBirth(val("birth_date")); setOpen(true); }}><PencilLine aria-hidden="true" />Ubah Data</Button></div>
        <FormNotice answer={s} />
      </div>
    );
  }
  return (
    <form ref={at} action={act} key={`e${s.n ?? 0}`} aria-label="Ubah data pasien" tabIndex={-1} className={box}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={keys.data} />
      <input type="hidden" name="key_guardian" value={keys.guardian} />
      <input type="hidden" name="patient" value={patient} />
      <input type="hidden" name="before" value={JSON.stringify(before)} />
      <h3 className={boxTitle}>Ubah data pasien</h3>
      <p className={hintCls}>NIK diisi lewat Lengkapi NIK atau Koreksi NIK. Wali diubah di kartu Wali. Perubahan dicatat dengan nama Anda, waktu, dan alasannya.</p>
      <Field label="Nama lengkap">{(c) => <FormInput {...c} lock="letters" name="full_name" defaultValue={val("full_name")} autoComplete="off" />}</Field>
      <div className="grid min-w-0 items-start gap-4 min-[700px]:grid-cols-2">
        <Field label="Tanggal lahir">{(c) => <FormDatePicker {...c} birth name="birth_date" value={birth} onChange={(e) => setBirth(e.target.value)} />}</Field>
        <Field label="Jenis kelamin">
          {(c) => (
            <FormSelect {...c} name="sex" defaultValue={val("sex")}>
              {Object.entries(SEX).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="Nomor HP (WhatsApp)">{(c) => <FormInput {...c} lock="phone" name="phone" defaultValue={val("phone")} placeholder="Contoh: 081234567890" autoComplete="off" />}</Field>
        <Field label="Alamat (opsional)">{(c) => <input {...c} className={input} name="address" defaultValue={val("address")} maxLength={300} placeholder="Masukkan alamat lengkap" autoComplete="off" />}</Field>
        <Field label="Agama">
          {(c) => (
            <FormSelect {...c} name="religion" defaultValue={val("religion")}>
              {answers(RELIGION, before.religion).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="Pekerjaan">{(c) => <FormInput {...c} lock="letters" name="occupation" defaultValue={NO_OCCUPATION.includes(val("occupation")) ? "" : val("occupation")} placeholder={NO_OCCUPATION.includes(before.occupation) ? "Belum diisi" : "Contoh: karyawan swasta"} />}</Field>
        <Field label="Pendidikan">
          {(c) => (
            <FormSelect {...c} name="education" defaultValue={val("education")}>
              {answers(EDUCATION, before.education).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
        <Field label="Status perkawinan">
          {(c) => (
            <FormSelect {...c} name="marital_status" defaultValue={val("marital_status")}>
              {answers(MARITAL, before.marital_status).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          )}
        </Field>
      </div>
      {!hasGuardian && isMinor(birth) && (
        <div className="grid min-w-0 gap-3 border-t border-border pt-4">
          <div className="grid gap-1">
            <h4 className="m-0 text-sm font-medium text-foreground">Wali</h4>
            <p className={hintCls}>Wajib untuk pasien di bawah 18 tahun.</p>
          </div>
          <GuardianFields values={v} />
        </div>
      )}
      {/* Permenkes 24/2022 Pasal 30(7) (0169): after 2x24 h identity fields (name, birth date, sex) change only by the records
          officer or facility head, whatever the kind; a wrong input of another field too; a real change (phone, address) is direct.
          No default: the editor chooses. The database decides. */}
      <Field label="Jenis perubahan">
        {(c) => (
          <FormSelect {...c} name="kind" defaultValue={v.kind ?? ""}>
            <option value="">Pilih jenis perubahan</option>
            <option value="change">Data berubah (misalnya nomor HP atau alamat baru)</option>
            <option value="error_fix">Koreksi salah ketik</option>
          </FormSelect>
        )}
      </Field>
      <p className={hintCls}>Bila data dicatat lebih dari 2×24 jam lalu, nama, tanggal lahir, jenis kelamin, dan semua koreksi salah ketik hanya diubah petugas rekam medis atau penanggung jawab klinik. Nomor HP, alamat, dan data lain yang memang berubah tetap bisa Anda ubah.</p>
      <Field label="Alasan perubahan">{(c) => <input {...c} className={input} name="reason" defaultValue={v.reason ?? ""} maxLength={300} placeholder="Contoh: salah ketik nama" />}</Field>
      <FormNotice answer={s} />
      <FormFoot>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
        <Button type="submit" disabled={pending} aria-disabled={pending}>Simpan Perubahan</Button>
      </FormFoot>
    </form>
  );
}

// Koreksi NIK (HYG-AUDIT-57, 0170): a wrongly entered NIK, typed again in full (16 digits) with a reason. The current number is
// never shown (only "NIK tercatat", as today); the field is never refilled from the server and the confirmation and the result
// name only the last four digits. Within 2x24 h of the NIK's input front office corrects it; afterwards only the records officer
// or the facility head (Pasal 30(7)); the database decides. The key rotates after a known answer and is kept after an unknown one.
// HYG-AUDIT-28 (0172), `complete`: the same form records the first NIK of a patient registered without a number (Lengkapi NIK).
const maskNik = (v: string) => `${"•".repeat(12)}${v.slice(-4)}`;
export function CorrectNik({ ctx, patient, complete = false }: { ctx: RenderedContext; patient: string; complete?: boolean }) {
  const [s, act, pending] = useActionState<EditState, FormData>(correctNikAction, {});
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (!s.keep) setKey(crypto.randomUUID());
    if (s.ok) setOpen(false);
  }
  const at = useFocusBack(`${open}${s.n ?? 0}`);
  if (!open) {
    return (
      <div ref={at} className="grid min-w-0 gap-2">
        <div><Button type="button" variant="outline" aria-expanded={false} onClick={() => setOpen(true)}>{complete ? "Lengkapi NIK" : "Koreksi NIK"}</Button></div>
        <FormNotice answer={s} />
      </div>
    );
  }
  return (
    <form ref={at} action={act} key={`k${s.n ?? 0}`} aria-label={complete ? "Lengkapi NIK pasien" : "Koreksi NIK pasien"} tabIndex={-1} className={box}>
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={key} />
      <input type="hidden" name="patient" value={patient} />
      <input type="hidden" name="mode" value={complete ? "complete" : "correct"} />
      <h3 className={boxTitle}>{complete ? "Lengkapi NIK" : "Koreksi NIK"}</h3>
      <p className={hintCls}>{complete
        ? "Pasien ini belum punya NIK tercatat. Salin dari KTP atau KK pasien (bayi: KK orang tua yang sudah mencantumkan bayi). NIK dipakai untuk mencocokkan data pasien di SATUSEHAT."
        : "Untuk NIK yang salah ketik. NIK yang dicatat lebih dari 2×24 jam lalu hanya dikoreksi petugas rekam medis atau penanggung jawab klinik (Permenkes 24/2022 Pasal 30). NIK lama tetap tersimpan terenkripsi di riwayat."}</p>
      <Field label={complete ? "NIK pasien (16 angka)" : "NIK yang benar (16 angka)"}>
        {(c) => <FormInput {...c} lock="digitCode" maxLength={16} name="nik" placeholder="Contoh: 3171012345670001" autoComplete="off" />}
      </Field>
      <Field label={complete ? "Sumber NIK" : "Alasan koreksi"}>{(c) => <input {...c} className={input} name="reason" defaultValue={s.values?.reason ?? ""} maxLength={300} placeholder={complete ? "Contoh: KTP ditunjukkan saat kunjungan" : "Contoh: salah ketik NIK saat pendaftaran"} />}</Field>
      <FormNotice answer={s} />
      <FormFoot>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
        <ConfirmSubmit
          label={complete ? "Simpan NIK" : "Simpan Koreksi NIK"}
          variant="outline"
          pending={pending}
          ask={(f) => {
            const v = String(f.get("nik") ?? "").replace(/\s+/g, "");
            // A malformed number writes nothing: post it so the refusal ("NIK harus 16 digit") shows at once.
            if (!/^[0-9]{16}$/.test(v)) return null;
            return complete
              ? `Catat NIK ${maskNik(v)} untuk pasien ini? Dicatat dengan nama Anda, waktu dan sumbernya.`
              : `Ganti NIK pasien ini menjadi ${maskNik(v)}? Koreksi dicatat dengan nama Anda, waktu dan alasannya.`;
          }}
        />
      </FormFoot>
    </form>
  );
}

// Salinan Rekam Medis: a reason, then the PDF downloads (POST /pasien/[id]/salinan; never a GET link or prefetch). The key
// stays for a resend (the copy may have been logged) until the route answers that this key is done with: `keep: false`, or the copy itself.
// `branches`: the clinic has more than one branch, so the patient may agree that the other branches' records go along (ACCESS-02, 0248).
export function RecordCopy({ ctx, patient, branches = false }: { ctx: RenderedContext; patient: string; branches?: boolean }) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [s, setS] = useState<{ error?: string; ok?: string }>({});
  const [reason, setReason] = useState("");
  const [all, setAll] = useState(false);
  const [agreed, setAgreed] = useState("");
  const href = `/pasien/${patient}/salinan`;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (reason.trim().length < 3) return setS({ error: "Tulis alasan permintaan salinan (minimal 3 huruf)." });
    if (all && !agreed) return setS({ error: "Isi tanggal pasien menyetujui salinan dari semua cabang." });
    setBusy(true);
    try {
      const res = await fetch(href, { method: "POST", body: new FormData(e.currentTarget) });
      if (!res.ok) {
        let msg = "Salinan belum pasti dibuat. Kirim ulang untuk memastikan.";
        try {
          const b = (await res.json()) as { message?: string; keep?: boolean };
          if (typeof b.message === "string" && b.message) msg = b.message;
          if (b.keep === false) setKey(crypto.randomUUID());
        } catch {
          // non-JSON body: keep the generic message
        }
        return setS({ error: msg });
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "salinan-rekam-medis.pdf";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const n = Number(res.headers.get("x-record-count") ?? "0");
      setKey(crypto.randomUUID());
      setReason("");
      setAll(false);
      setAgreed("");
      setS({ ok: n > 0 ? `Salinan dibuat (${n} rekam medis) dan tercatat.` : "Salinan dibuat dan tercatat. Belum ada rekam medis yang ditandatangani." });
    } catch {
      setS({ error: "Koneksi gagal. Kirim ulang untuk memastikan; salinan yang sama tidak tercatat dua kali." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form method="post" action={href} onSubmit={submit} aria-label="Salinan rekam medis" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <input type="hidden" name="key" value={key} />
      <p className={hintCls}>Salinan isi rekam medis yang sudah ditandatangani, untuk diserahkan kepada pasien. Setiap salinan dicatat.</p>
      <Field label="Alasan permintaan">
        {(c) => <input {...c} className={input} name="reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Contoh: berobat di tempat lain" />}
      </Field>
      {branches && (
        <div className="grid min-w-0 gap-3">
          <label className="flex min-h-[var(--target)] min-w-0 cursor-pointer items-center gap-3 text-sm font-medium">
            <input key={key} type="checkbox" name="all_branches" value="1" defaultChecked={all} onChange={(e) => setAll(e.target.checked)} className="size-4 shrink-0 accent-primary" />
            Pasien setuju rekam medis dari semua cabang ikut disalin
          </label>
          {all ? (
            <Field label="Tanggal pasien menyetujui" help="Nama Anda tercatat sebagai penerima persetujuan ini.">
              {(c) => <FormDatePicker {...c} name="consented_on" value={agreed} onValueChange={setAgreed} />}
            </Field>
          ) : <p className={hintCls}>Tanpa persetujuan ini, salinan hanya berisi rekam medis cabang ini.</p>}
        </div>
      )}
      <FormNotice answer={s} />
      <FormFoot><Button type="submit" variant="outline" disabled={busy} aria-disabled={busy}><Download aria-hidden="true" />{busy ? "Membuat Salinan…" : "Buat Salinan (PDF)"}</Button></FormFoot>
    </form>
  );
}

// Ganti BC Pembimbing (HYG-AUDIT-44, 0182): for the manager of the active branch, per active plan of the patient: the guiding BC, a
// pending replacement, and (when one is active and none waits) the form: the new BC from the branch's BCs and a required reason, asked
// once more before it is sent. It waits for the attribution_correction approval (owner or another manager). The key rotates after a
// known answer and is kept after an unknown one (a resend replays).
export function GuidingReplace({ ctx, patient, plan, bcs }: {
  ctx: RenderedContext; patient: string; bcs: { id: string; name: string }[];
  plan: { plan_id: string; title: string; active: { id: string; name: string } | null; pending: { name: string } | null };
}) {
  const [s, act, pending] = useActionState<EditState, FormData>(replaceGuidingAction, {});
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [seen, setSeen] = useState(0);
  if ((s.n ?? 0) !== seen) {
    setSeen(s.n ?? 0);
    if (!s.keep) setKey(crypto.randomUUID());
    if (s.ok) setOpen(false);
  }
  const at = useFocusBack(`${open}${s.n ?? 0}`);
  const choices = bcs.filter((b) => b.id !== plan.active?.id);
  return (
    <div ref={at} className="grid min-w-0 gap-2">
      <span className="text-sm font-medium [overflow-wrap:anywhere]">{plan.title}</span>
      <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {plan.active ? <>BC Pembimbing: <PersonName name={plan.active.name} role="Beauty Consultant" /></> : "Belum ada BC Pembimbing. BC memilihnya di halaman Pendampingan."}
      </p>
      {plan.pending && <p className="m-0 text-sm [overflow-wrap:anywhere]"><strong>Menunggu persetujuan:</strong> {`penggantian ke ${plan.pending.name}`}</p>}
      {plan.active && !plan.pending && choices.length === 0 && <p className={hintCls}>Tidak ada BC lain di cabang ini.</p>}
      {plan.active && !plan.pending && choices.length > 0 && (open ? (
        <form action={act} key={`g${s.n ?? 0}`} aria-label={`Ganti BC Pembimbing ${plan.title}`} tabIndex={-1} className={box}>
          <ContextFields ctx={ctx} />
          <input type="hidden" name="key" value={key} />
          <input type="hidden" name="patient" value={patient} />
          <input type="hidden" name="plan" value={plan.plan_id} />
          <p className={hintCls}>Penggantian berlaku setelah disetujui Owner atau manajer lain di Persetujuan. Komisinya mengikuti BC yang aktif.</p>
          <Field label="BC pengganti">
            {(c) => (
              <FormSelect {...c} name="staff" defaultValue={s.values?.staff ?? choices[0].id}>
                {choices.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </FormSelect>
            )}
          </Field>
          <Field label="Alasan">{(c) => <input {...c} className={input} name="reason" aria-required="true" defaultValue={s.values?.reason ?? ""} maxLength={500} placeholder="Contoh: pasien meminta didampingi BC lain" />}</Field>
          <FormNotice answer={s} />
          <FormFoot>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>Batal</Button>
            <ConfirmSubmit
              label="Ajukan Penggantian"
              variant="outline"
              pending={pending}
              ask={(f) => {
                const to = choices.find((b) => b.id === f.get("staff"))?.name;
                // No reason (or no BC): post at once so the refusal shows instead of a question that can only end in it.
                if (!to || String(f.get("reason") ?? "").trim().length < 3) return null;
                return `Ganti BC Pembimbing ${plan.title} dari ${plan.active!.name} ke ${to}? Diajukan ke Persetujuan dengan nama Anda dan alasannya.`;
              }}
            />
          </FormFoot>
        </form>
      ) : (
        <div><Button type="button" variant="outline" aria-expanded={false} onClick={() => setOpen(true)}>Ganti BC Pembimbing</Button></div>
      ))}
      {!open && <FormNotice answer={s} />}
    </div>
  );
}
