"use client";
// Konsol Vendor > Fitur Khusus Klinik: one feature of one clinic on or off (vendor_console_flag_set, drizzle/0429). Both logs keep who, decision and reason.
import { useState } from "react";
import { NativeSelect } from "../../../components/ui/native-select";
import { ConfirmButton } from "../_lib/confirm-button";
import { usePost } from "../_lib/use-post";
import s from "../_lib/console.module.css";

type On = { tenant: string; key: string };
export function FlagForm({ clinics, features, on }: { clinics: { id: string; name: string }[]; features: { key: string; label: string }[]; on: On[] }) {
  const { busy, run, setError, alert } = usePost();
  const [tenant, setTenant] = useState("");
  const [key, setKey] = useState(features[0]?.key ?? "");
  const [decision, setDecision] = useState("");
  const [reason, setReason] = useState("");
  const isOn = on.some((o) => o.tenant === tenant && o.key === key);
  const clinic = clinics.find((c) => c.id === tenant)?.name;
  const feature = features.find((f) => f.key === key)?.label;
  const check = () => {
    if (!tenant) return setError("Pilih kliniknya."), false;
    if (!/^DEC-\d{3,5}$/i.test(decision.trim()) || reason.trim().length < 3) return setError("Isi nomor keputusan (contoh DEC-240) dan alasannya."), false;
    setError(""); // a refusal of the try before does not stand beside the question
    return true;
  };
  return (
    <form method="post" className={s.form} aria-label="Ubah fitur khusus" onSubmit={(e) => e.preventDefault()}>
      <div className={s.field}>
        <label className={s.label} htmlFor="flag-klinik">Klinik</label>
        <NativeSelect id="flag-klinik" value={tenant} onChange={(e) => setTenant(e.target.value)}>
          <option value="">Pilih klinik</option>
          {clinics.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </NativeSelect>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="flag-fitur">Fitur</label>
        <NativeSelect id="flag-fitur" value={key} onChange={(e) => setKey(e.target.value)}>
          {features.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </NativeSelect>
        {tenant && <p className={s.help}>{isOn ? "Sekarang aktif untuk klinik ini." : "Sekarang tidak aktif untuk klinik ini."}</p>}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="flag-keputusan">Nomor keputusan</label>
        <input id="flag-keputusan" className={s.input} value={decision} onChange={(e) => setDecision(e.target.value)} placeholder="DEC-240" maxLength={9} autoComplete="off" />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="flag-alasan">Alasan</label>
        <input id="flag-alasan" className={s.input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan keputusan" maxLength={300} autoComplete="off" />
      </div>
      {alert}
      <div className={s.actions}>
        <ConfirmButton tone={isOn ? "danger" : "primary"} label={isOn ? "Nonaktifkan" : "Aktifkan"} busy={busy} check={check}
          question={isOn ? `Nonaktifkan ${feature} untuk ${clinic}? Berhenti saat ini juga.` : `Aktifkan ${feature} untuk ${clinic}?`}
          onConfirm={() => void run("flag-set", { tenant, key, on: !isOn, decision, reason })} />
      </div>
    </form>
  );
}
