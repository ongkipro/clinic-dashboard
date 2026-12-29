"use client";
// The form of an application entered by hand (0405). The rules are vendor_console_demo_application_add's; the browser checks them first.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormFoot, FormSection } from "../../../../components/templates/form-page";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Field } from "../../../../components/ui/field";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormInput, type FormInputProps } from "../../../../components/ui/form-input";
import { NativeSelect } from "../../../../components/ui/native-select";
import { Textarea } from "../../../../components/ui/textarea";
import { BRANCH_BANDS, BRANCH_LABEL, CONSENT_CHANNEL, DEMO_ROLES, ROLE_LABEL, waNumber } from "../../../../modules/vendor/demo/labels";
import { usePost } from "../../_lib/use-post";

export function ByHandForm({ today, earliest, latest }: { today: string; earliest: string; latest: string }) {
  const { busy, run, setError, alert } = usePost();
  const router = useRouter();
  const [key] = useState(() => crypto.randomUUID());
  const text = (id: string, label: string, p: FormInputProps, help?: string) => (
    <Field id={`demo-${id}`} label={label} help={help}>
      {(c) => <FormInput {...c} name={id} {...p} />}
    </Field>
  );
  const date = (id: string, label: string, o: { min: string; max: string; defaultValue?: string; required?: boolean }, help?: string) => (
    <Field id={`demo-${id}`} label={label} help={help}>
      {(c) => <FormDatePicker {...c} name={id} {...o} />}
    </Field>
  );
  const pick = (id: string, label: string, options: [string, string][]) => (
    <Field id={`demo-${id}`} label={label}>
      {(c) => (
        <NativeSelect {...c} name={id} defaultValue="" required>
          <option value="" disabled>Pilih</option>
          {options.map(([v, w]) => <option key={v} value={v}>{w}</option>)}
        </NativeSelect>
      )}
    </Field>
  );
  return (
    <form
      method="post"
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      aria-label="Catat Pengajuan Demo"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const v = (k: string) => String(f.get(k) ?? "").trim();
        const whatsapp = waNumber(v("whatsapp"));
        if (!/^\+628\d{7,12}$/.test(whatsapp)) {
          document.getElementById("demo-whatsapp")?.focus();
          return setError("Tulis nomor WhatsApp seperti 0812 3456 7890.");
        }
        run("demo-application-add", {
          key, whatsapp, clinic: v("clinic"), city: v("city"), branches: v("branches"), name: v("name"), role: v("role"), email: v("email"), system: v("system"), notes: v("notes"),
          channel: v("channel"), agreedOn: v("agreedOn"), followUpOn: v("followUpOn"),
        }, (d) => router.push(`/vendor/pengajuan-demo/${String(d.id)}`));
      }}
    >
      <FormSection title="Klinik" stacked>
        {text("clinic", "Nama klinik", { minLength: 2, maxLength: 120, placeholder: "Contoh: Klinik Ayu", required: true })}
        {text("city", "Kota", { minLength: 2, maxLength: 80, placeholder: "Contoh: Bandung", required: true })}
        {pick("branches", "Jumlah cabang", BRANCH_BANDS.map((b) => [b, BRANCH_LABEL[b]]))}
        {text("system", "Sistem yang dipakai sekarang", { maxLength: 120, placeholder: "Boleh dikosongkan" })}
      </FormSection>
      <FormSection title="Kontak" stacked>
        {text("name", "Nama", { minLength: 2, maxLength: 120, placeholder: "Nama orang yang menghubungi", required: true, autoComplete: "off" })}
        {pick("role", "Peran", DEMO_ROLES.map((r) => [r, ROLE_LABEL[r]]))}
        {text("whatsapp", "WhatsApp", { type: "tel", maxLength: 24, placeholder: "0812 3456 7890", required: true, autoComplete: "off" })}
        {text("email", "Email", { type: "email", maxLength: 254, placeholder: "Boleh dikosongkan", autoComplete: "off" })}
        <Field id="demo-notes" label="Yang ingin dilihat">
          {(c) => <Textarea {...c} name="notes" rows={3} maxLength={1000} placeholder="Boleh dikosongkan" />}
        </Field>
      </FormSection>
      <FormSection title="Setuju dihubungi" description="Tulis pengajuan hanya bila orangnya setuju dihubungi KlinikMu tentang demo." stacked>
        {pick("channel", "Setuju lewat", Object.entries(CONSENT_CHANNEL))}
        {date("agreedOn", "Tanggal setuju", { min: earliest, max: today, defaultValue: today, required: true })}
      </FormSection>
      <FormSection title="Tindak lanjut" stacked>
        {date("followUpOn", "Hubungi lagi pada", { min: today, max: latest }, "Boleh dikosongkan. Pengajuan ini atas nama Anda sampai diganti.")}
      </FormSection>
      {alert}
      <FormFoot>
        <Link prefetch={false} className={`${buttonVariants({ variant: "outline" })} no-underline`} href="/vendor/pengajuan-demo">Batal</Link>
        <Button type="submit" aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Pengajuan"}</Button>
      </FormFoot>
    </form>
  );
}
