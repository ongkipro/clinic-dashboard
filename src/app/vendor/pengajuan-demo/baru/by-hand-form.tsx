"use client";
// The form of an application entered by hand (0405). The rules are vendor_console_demo_application_add's; the browser checks them first.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { NativeSelect } from "../../../../components/ui/native-select";
import { BRANCH_BANDS, BRANCH_LABEL, CONSENT_CHANNEL, DEMO_ROLES, ROLE_LABEL, waNumber } from "../../../../modules/vendor/demo/labels";
import { usePost } from "../../_lib/use-post";
import s from "../../_lib/console.module.css";

export function ByHandForm({ today, earliest, latest }: { today: string; earliest: string; latest: string }) {
  const { busy, run, setError, alert } = usePost();
  const router = useRouter();
  const [key] = useState(() => crypto.randomUUID());
  const text = (id: string, label: string, { placeholder, ...p }: React.InputHTMLAttributes<HTMLInputElement>, help?: string) => (
    <div className={s.field}>
      <label className={s.label} htmlFor={`demo-${id}`}>{label}</label>
      <input className={s.input} id={`demo-${id}`} name={id} placeholder={placeholder} aria-describedby={help ? `demo-${id}-help` : undefined} {...p} />
      {help && <p className={s.help} id={`demo-${id}-help`}>{help}</p>}
    </div>
  );
  const date = (id: string, label: string, o: { min: string; max: string; defaultValue?: string; required?: boolean }, help?: string) => (
    <div className={s.field}>
      <label className={s.label} htmlFor={`demo-${id}`}>{label}</label>
      <FormDatePicker id={`demo-${id}`} name={id} aria-describedby={help ? `demo-${id}-help` : undefined} {...o} />
      {help && <p className={s.help} id={`demo-${id}-help`}>{help}</p>}
    </div>
  );
  const pick = (id: string, label: string, options: [string, string][]) => (
    <div className={s.field}>
      <label className={s.label} htmlFor={`demo-${id}`}>{label}</label>
      <NativeSelect id={`demo-${id}`} name={id} defaultValue="" required>
        <option value="" disabled>Pilih</option>
        {options.map(([v, w]) => <option key={v} value={v}>{w}</option>)}
      </NativeSelect>
    </div>
  );
  return (
    <form
      method="post"
      className={s.form}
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
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Klinik</legend>
        {text("clinic", "Nama klinik", { minLength: 2, maxLength: 120, placeholder: "Contoh: Klinik Ayu", required: true })}
        <div className={s.row2}>
          {text("city", "Kota", { minLength: 2, maxLength: 80, placeholder: "Contoh: Bandung", required: true })}
          {pick("branches", "Jumlah cabang", BRANCH_BANDS.map((b) => [b, BRANCH_LABEL[b]]))}
        </div>
        {text("system", "Sistem yang dipakai sekarang", { maxLength: 120, placeholder: "Boleh dikosongkan" })}
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Kontak</legend>
        <div className={s.row2}>
          {text("name", "Nama", { minLength: 2, maxLength: 120, placeholder: "Nama orang yang menghubungi", required: true, autoComplete: "off" })}
          {pick("role", "Peran", DEMO_ROLES.map((r) => [r, ROLE_LABEL[r]]))}
        </div>
        <div className={s.row2}>
          {text("whatsapp", "WhatsApp", { type: "tel", maxLength: 24, placeholder: "0812 3456 7890", required: true, autoComplete: "off" })}
          {text("email", "Email", { type: "email", maxLength: 254, placeholder: "Boleh dikosongkan", autoComplete: "off" })}
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="demo-notes">Yang ingin dilihat</label>
          <textarea className={s.input} id="demo-notes" name="notes" rows={3} maxLength={1000} placeholder="Boleh dikosongkan" />
        </div>
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Setuju dihubungi</legend>
        <p className={s.help}>Tulis pengajuan hanya bila orangnya setuju dihubungi KlinikMu tentang demo.</p>
        <div className={s.row2}>
          {pick("channel", "Setuju lewat", Object.entries(CONSENT_CHANNEL))}
          {date("agreedOn", "Tanggal setuju", { min: earliest, max: today, defaultValue: today, required: true })}
        </div>
      </fieldset>
      <fieldset className={s.fieldset}>
        <legend className={s.legend}>Tindak lanjut</legend>
        {date("followUpOn", "Hubungi lagi pada", { min: today, max: latest }, "Boleh dikosongkan. Pengajuan ini atas nama Anda sampai diganti.")}
      </fieldset>
      {alert}
      <div className={s.actions}>
        <Link prefetch={false} className={s.plain} href="/vendor/pengajuan-demo">Batal</Link>
        <button type="submit" className={s.primary} aria-disabled={busy} aria-busy={busy}>{busy ? "Menyimpan…" : "Simpan Pengajuan"}</button>
      </div>
    </form>
  );
}
