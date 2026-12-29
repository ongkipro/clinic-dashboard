"use client";
// Tambah Klinik form. Field rules mirror vendor_console_tenant_create (the database is the
// authority); messages appear next to the field. No clinic data beyond the contract
// contact of the first Owner (TEN-12, DEC-033).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormInput } from "../../../../components/ui/form-input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Notice } from "../../../../components/ui/notice";
import { legalNameFault, legalNameOk } from "../../../../modules/vendor/tenants/legal-name";
import { post } from "../../_lib/post";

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
      const field = document.getElementById(first);
      field?.focus({ preventScroll: true });
      // The whole field, so its label is not left behind the header.
      field?.closest("[data-slot=field]")?.scrollIntoView({ block: "nearest" });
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

  return (
    <form method="post" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" onSubmit={submit} noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <FormSection title="Badan usaha" stacked>
        <Field id="legalName" label="Nama badan usaha" error={errors.legalName} help="Sesuai akta pendirian.">
          {(c) => <FormInput {...c} name="legalName" autoComplete="organization" placeholder="PT Klinik Cantik" maxLength={160} required />}
        </Field>
        <Field id="sak" label="Standar akuntansi" help="SAK EMKM untuk usaha mikro, kecil dan menengah; SAK EP untuk entitas privat yang lebih besar.">
          {(c) => (
            <NativeSelect {...c} name="sak" defaultValue="emkm">
              <option value="emkm">SAK EMKM</option>
              <option value="ep">SAK EP</option>
            </NativeSelect>
          )}
        </Field>
      </FormSection>
      <FormSection title="Cabang pertama" stacked>
        <Field id="branchName" label="Nama cabang" error={errors.branchName}>
          {(c) => <FormInput {...c} name="branchName" defaultValue={demo?.branchName} placeholder="Cabang Kemang" maxLength={120} required />}
        </Field>
        <Field id="branchCode" label="Kode cabang" error={errors.branchCode} help="2 sampai 8 huruf atau angka.">
          {(c) => <FormInput {...c} name="branchCode" autoCapitalize="characters" onBlur={(ev) => { ev.currentTarget.value = ev.currentTarget.value.toUpperCase(); }} placeholder="Contoh: PST" maxLength={8} required />}
        </Field>
        <Field id="timezone" label="Zona waktu">
          {(c) => (
            <NativeSelect {...c} name="timezone" defaultValue="Asia/Jakarta">
              <option value="Asia/Jakarta">WIB (Jakarta)</option>
              <option value="Asia/Makassar">WITA (Makassar)</option>
              <option value="Asia/Jayapura">WIT (Jayapura)</option>
            </NativeSelect>
          )}
        </Field>
      </FormSection>
      <FormSection title="Owner pertama" description="Orang yang menandatangani kontrak. Ia menerima tautan undangan, membuat kata sandi, lalu memasang autentikator." stacked>
        <Field id="ownerName" label="Nama lengkap" error={errors.ownerName}>
          {(c) => <FormInput {...c} name="ownerName" defaultValue={demo?.ownerName} autoComplete="off" placeholder="Nama Owner" maxLength={120} required />}
        </Field>
        <Field id="ownerEmail" label="Email" error={errors.ownerEmail} help="Undangan hanya bisa diterima dengan email ini.">
          {(c) => <FormInput {...c} name="ownerEmail" defaultValue={demo?.ownerEmail} type="email" autoComplete="off" placeholder="nama@klinik.id" maxLength={254} required />}
        </Field>
      </FormSection>
      <FormFoot>
        <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href="/vendor/tenant">
          Batal
        </Link>
        <Button type="submit" aria-disabled={busy} aria-busy={busy}>
          {busy ? "Menambahkan…" : "Tambah Klinik"}
        </Button>
      </FormFoot>
    </form>
  );
}
