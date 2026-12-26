"use client";
// Ajukan Sesi, a file of its own: the banner of every console page loads session-actions.tsx, and only this form needs the names of all kinds of data.
import { useState } from "react";
import { Disclosure } from "../../../components/ui/disclosure";
import { NativeSelect } from "../../../components/ui/native-select";
import { supportKindLabel } from "../../../modules/vendor/support/labels";
import s from "../_lib/console.module.css";
import { PROBLEMS } from "./model";
import { useRun } from "./session-actions";

// In this order: what needs no approval first.
const CLASS: Record<string, string> = {
  config: "Pengaturan klinik",
  money_total: "Total keuangan",
  personal: "Data pribadi (perlu persetujuan Owner)",
  clinical: "Isi medis layanan (perlu persetujuan Owner)",
};

export function OpenSessionForm({ tenants, kinds, tenantId }: {
  tenants: { id: string; name: string }[];
  kinds: { table: string; class: string }[];
  tenantId: string | null;
}) {
  const { busy, run, setError, alert } = useRun();
  const order = Object.keys(CLASS);
  const groups = [...new Set(kinds.map((k) => k.class))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const offered = new Set(kinds.map((k) => k.table));
  const problems = PROBLEMS.map((p) => ({ ...p, tables: p.tables.map((t) => `public.${t}`).filter((t) => offered.has(t)) })).filter((p) => p.tables.length > 0);
  const needsOwner = kinds.some((k) => chosen.has(k.table) && (k.class === "personal" || k.class === "clinical"));
  return (
    <form
      method="post"
      className={s.form}
      aria-labelledby="ajukan-sesi"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const scope = [...chosen];
        if (scope.length === 0) return setError("Pilih minimal satu jenis data.");
        run("support-open", { tenantId: f.get("tenantId"), purpose: String(f.get("purpose") ?? "").trim(), scope, minutes: Number(f.get("minutes")) });
      }}
    >
      <h2 id="ajukan-sesi" className={s.sectionTitle}>Ajukan sesi</h2>
      <p className={s.help}>Sesi yang membaca data pribadi menunggu persetujuan Owner klinik. Semua data yang dibaca tercatat. Rekam medis, foto, persetujuan, dan chat pasien tidak dapat dibuka.</p>
      <div className={s.row2}>
        <div className={s.field}>
          <label className={s.label} htmlFor="s-tenant">Klinik</label>
          <NativeSelect id="s-tenant" name="tenantId" defaultValue={tenantId ?? ""} required>
            <option value="" disabled>Pilih klinik</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="s-minutes">Durasi</label>
          <NativeSelect id="s-minutes" name="minutes" defaultValue="30">
            <option value="15">15 menit</option>
            <option value="30">30 menit</option>
            <option value="60">1 jam</option>
            <option value="120">2 jam</option>
          </NativeSelect>
        </div>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="s-purpose">Tujuan</label>
        <input className={s.input} id="s-purpose" name="purpose" minLength={10} maxLength={500} placeholder="Contoh: Menelusuri laporan jadwal yang tidak tampil" required />
        <p className={s.help}>Minimal 10 huruf. Owner klinik membaca tujuan ini. Jangan menulis data pasien.</p>
      </div>
      <div className={s.field} role="group" aria-labelledby="s-scope">
        <p className={s.boxText} id="s-scope"><span className={s.label}>Data yang perlu dibuka</span></p>
        <p className={s.help}>Mulai dari masalahnya, lalu sesuaikan. Pilih hanya yang diperlukan.</p>
        <div className={s.actions} role="group" aria-label="Pilih menurut masalah">
          {problems.map((p) => {
            const on = p.tables.length === chosen.size && p.tables.every((t) => chosen.has(t));
            return <button key={p.label} type="button" className={on ? s.chipOn : s.plain} aria-pressed={on} onClick={() => setChosen(new Set(on ? [] : p.tables))}>{p.label}</button>;
          })}
        </div>
        <div className="grid min-w-0 gap-1">
        {groups.map((g) => {
          const items = kinds.filter((k) => k.class === g).sort((a, b) => supportKindLabel(a.table).localeCompare(supportKindLabel(b.table), "id"));
          const n = items.filter((k) => chosen.has(k.table)).length;
          return (
            <Disclosure key={g} count={items.length} summary={`${CLASS[g] ?? g}${n > 0 ? ` · ${n} dipilih` : ""}`}>
              <fieldset className={s.fieldset}>
                <legend className="sr-only">{CLASS[g] ?? g}</legend>
                <div className={s.checkGrid}>
                  {items.map((k) => (
                    <label className={s.check} key={k.table}>
                      <input
                        type="checkbox"
                        checked={chosen.has(k.table)}
                        onChange={(e) => {
                          const next = new Set(chosen);
                          if (e.target.checked) next.add(k.table);
                          else next.delete(k.table);
                          setChosen(next);
                        }}
                      /> {supportKindLabel(k.table)}
                    </label>
                  ))}
                </div>
              </fieldset>
            </Disclosure>
          );
        })}
        </div>
      </div>
      {chosen.size > 0 && <p className={needsOwner ? s.warnNotice : s.help}>{chosen.size} jenis data dipilih. {needsOwner ? "Owner klinik perlu menyetujui dulu." : "Sesi langsung aktif tanpa persetujuan Owner."}</p>}
      {alert}
      <div className={s.actions}>
        <button type="submit" className={s.primary} aria-disabled={busy}>{busy ? "Mengajukan…" : "Ajukan Sesi"}</button>
      </div>
    </form>
  );
}
