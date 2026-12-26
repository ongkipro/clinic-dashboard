"use client";
// Tambah Klinik form. Field rules mirror vendor_console_tenant_create (the database is the
// authority); messages appear next to the field. No clinic data beyond the contract
// contact of the first Owner (TEN-12, DEC-033).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NativeSelect } from "../../../../components/ui/native-select";
import { legalNameFault, legalNameOk } from "../../../../modules/vendor/tenants/legal-name";
import { post } from "../../_lib/post";
import s from "../../_lib/console.module.css";

type Errors = Partial<Record<"legalName" | "branchCode" | "branchName" | "ownerName" | "ownerEmail", string>>;

// In the order of the screen: the first error gets the focus.
function check(f: FormData): Errors {
  const e: Errors = {};
  const v = (k: string) => String(f.get(k) ?? "").trim();
  if (!legalNameOk(v("legalName"))) e.legalName = legalNameFault(v("legalName"));
  if (v("branchName").length < 2 || v("branchName").length > 120) e.branchName = "Isi nama cabang.";
  if (!/^[A-Z0-9]{2,8}$/.test(v("branchCode").toUpperCase())) e.branchCode = "Pakai 2 sampai 8 huruf atau angka, misalnya PST.";
  if (v("ownerName").length < 2 || v("ownerName").length > 120) e.ownerName = "Isi nama Owner sesuai kontrak.";
  if (!/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v("ownerEmail"))) e.ownerEmail = "Tulis email seperti nama@klinik.id.";
  return e;
}

// From Pengajuan Demo (0405): its answers stand in the form, to be checked against the contract; the clinic is linked to it.
export type FromDemo = { id: string; ownerName: string; ownerEmail: string; branchName: string };

export function CreateTenantForm({ demo = null }: { demo?: FromDemo | null }) {
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const f = new FormData(event.currentTarget);
    const e = check(f);
    setErrors(e);
    setError(undefined);
    if (Object.keys(e).length) {
      const first = Object.keys(e)[0];
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    const r = await post("tenant-create", {
      legalName: String(f.get("legalName")).trim(), sak: f.get("sak"), branchCode: String(f.get("branchCode")).trim().toUpperCase(),
      branchName: String(f.get("branchName")).trim(), timezone: f.get("timezone"),
      ownerName: String(f.get("ownerName")).trim(), ownerEmail: String(f.get("ownerEmail")).trim(), ...(demo ? { demoId: demo.id } : {}),
    });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.push(`/vendor/tenant/${String(r.data.tenant_id)}`);
  }

  const field = (id: keyof Errors, label: string, input: React.ReactNode, help?: string) => (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>
        {label}
      </label>
      {input}
      {errors[id] ? (
        <p className={s.fieldError} id={`${id}-error`}>
          {errors[id]}
        </p>
      ) : (
        help && <p className={s.help} id={`${id}-help`}>{help}</p>
      )}
    </div>
  );
  const attrs = (id: keyof Errors, help = false) => ({ id, name: id, className: s.input, "aria-invalid": errors[id] ? true : undefined, "aria-describedby": errors[id] ? `${id}-error` : help ? `${id}-help` : undefined });

  return (
    <form method="post" className={s.form} onSubmit={submit} noValidate>
      {error && (
        <p className={s.alert} role="alert">
          {error}
        </p>
      )}
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Badan usaha</legend>
        {field("legalName", "Nama badan usaha", <input {...attrs("legalName", true)} autoComplete="organization" placeholder="Contoh: PT Klinik Cantik Sejahtera" maxLength={160} required />, "Sesuai akta pendirian.")}
        <div className={s.field}>
          <label className={s.label} htmlFor="sak">
            Standar akuntansi
          </label>
          <NativeSelect id="sak" name="sak" defaultValue="emkm" wrapperClassName="max-w-xs" aria-describedby="sak-help">
            <option value="emkm">SAK EMKM</option>
            <option value="ep">SAK EP</option>
          </NativeSelect>
          <p className={s.help} id="sak-help">
            SAK EMKM untuk usaha mikro, kecil dan menengah; SAK EP untuk entitas privat yang lebih besar.
          </p>
        </div>
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Cabang pertama</legend>
        {field("branchName", "Nama cabang", <input {...attrs("branchName")} defaultValue={demo?.branchName} placeholder="Contoh: Cabang Jakarta Selatan" maxLength={120} required />)}
        <div className={s.row2}>
          {field("branchCode", "Kode cabang", <input {...attrs("branchCode", true)} autoCapitalize="characters" onBlur={(ev) => { ev.currentTarget.value = ev.currentTarget.value.toUpperCase(); }} placeholder="Contoh: PST" maxLength={8} required />, "2 sampai 8 huruf atau angka.")}
          <div className={s.field}>
            <label className={s.label} htmlFor="timezone">
              Zona waktu
            </label>
            <NativeSelect id="timezone" name="timezone" defaultValue="Asia/Jakarta">
              <option value="Asia/Jakarta">WIB (Jakarta)</option>
              <option value="Asia/Makassar">WITA (Makassar)</option>
              <option value="Asia/Jayapura">WIT (Jayapura)</option>
            </NativeSelect>
          </div>
        </div>
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Owner pertama</legend>
        <p className={s.help}>Orang yang menandatangani kontrak. Ia menerima tautan undangan, membuat kata sandi, lalu memasang autentikator.</p>
        {field("ownerName", "Nama lengkap", <input {...attrs("ownerName")} defaultValue={demo?.ownerName} autoComplete="off" placeholder="Masukkan nama lengkap Owner" maxLength={120} required />)}
        {field("ownerEmail", "Email", <input {...attrs("ownerEmail", true)} defaultValue={demo?.ownerEmail} type="email" autoComplete="off" placeholder="Contoh: owner@klinik.id" maxLength={254} required />, "Undangan hanya bisa diterima dengan email ini.")}
      </fieldset>
      <div className={s.actions}>
        <Link prefetch={false} className={s.plain} href="/vendor/tenant">
          Batal
        </Link>
        <button type="submit" className={s.primary} aria-disabled={busy}>
          {busy ? "Menambahkan…" : "Tambah Klinik"}
        </button>
      </div>
    </form>
  );
}
