"use client";
// Ajukan Sesi, a file of its own: the banner of every console page loads session-actions.tsx, and only this form needs the names of all kinds of data.
import { cn } from "cn";
import { Check } from "lucide-react";
import { useState } from "react";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { Button } from "../../../components/ui/button";
import { Disclosure } from "../../../components/ui/disclosure";
import { Field } from "../../../components/ui/field";
import { FormInput } from "../../../components/ui/form-input";
import { FIELD_HINT, FIELD_LABEL } from "../../../components/ui/form-styles";
import { NativeSelect } from "../../../components/ui/native-select";
import { Notice } from "../../../components/ui/notice";
import { supportKindLabel } from "../../../modules/vendor/support/labels";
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
      aria-label="Ajukan sesi"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const scope = [...chosen];
        if (scope.length === 0) return setError("Pilih minimal satu jenis data.");
        run("support-open", { tenantId: f.get("tenantId"), purpose: String(f.get("purpose") ?? "").trim(), scope, minutes: Number(f.get("minutes")) });
      }}
    >
      <FormSection
        id="ajukan-sesi"
        title="Ajukan sesi"
        description="Sesi yang membaca data pribadi menunggu persetujuan Owner klinik. Semua data yang dibaca tercatat. Rekam medis, foto, persetujuan, chat, janji, dan tagihan pasien tidak bisa dibuka."
        foot={
          <div className="grid min-w-0 gap-3">
            {needsOwner && <Notice tone="warning">{chosen.size} jenis data dipilih. Owner klinik perlu menyetujui dulu.</Notice>}
            {alert}
            <FormFoot note={chosen.size > 0 && !needsOwner ? `${chosen.size} jenis data dipilih. Sesi langsung aktif tanpa persetujuan Owner.` : undefined}>
              <Button type="submit" aria-disabled={busy} aria-busy={busy}>Ajukan Sesi</Button>
            </FormFoot>
          </div>
        }
      >
        <FormRow label="Klinik" htmlFor="s-tenant">
          <NativeSelect id="s-tenant" name="tenantId" defaultValue={tenantId ?? ""} required>
            <option value="" disabled>Pilih klinik</option>
            {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        </FormRow>
        <FormRow label="Durasi" htmlFor="s-minutes">
          <NativeSelect id="s-minutes" name="minutes" defaultValue="30">
            <option value="15">15 menit</option>
            <option value="30">30 menit</option>
            <option value="60">1 jam</option>
            <option value="120">2 jam</option>
          </NativeSelect>
        </FormRow>
        {/* no FormRow: a sentence is typed here, so the field has the whole width of the card */}
        <Field id="s-purpose" label="Tujuan" help="Minimal 10 huruf. Owner klinik membaca tujuan ini. Jangan menulis data pasien.">
          {(c) => <FormInput {...c} name="purpose" minLength={10} maxLength={500} placeholder="Contoh: Memeriksa jam buka cabang yang salah tampil" required />}
        </Field>
        <div className="grid min-w-0 gap-3" role="group" aria-labelledby="s-scope">
          <div className="grid min-w-0 gap-1">
            <p className={cn("m-0", FIELD_LABEL)} id="s-scope">Data yang perlu dibuka</p>
            <p className={FIELD_HINT}>Mulai dari masalahnya, lalu sesuaikan. Pilih hanya yang diperlukan.</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Pilih menurut masalah">
            {problems.map((p) => {
              const on = p.tables.length === chosen.size && p.tables.every((t) => chosen.has(t));
              return (
                <Button key={p.label} type="button" variant="outline" size="sm" aria-pressed={on} className={on ? "border-transparent bg-tint-select text-tint-ink hover:bg-tint-select-hover" : undefined} onClick={() => setChosen(new Set(on ? [] : p.tables))}>
                  {on && <Check aria-hidden="true" />}
                  {p.label}
                </Button>
              );
            })}
          </div>
          <div className="grid min-w-0 gap-1">
            {groups.map((g) => {
              const items = kinds.filter((k) => k.class === g).sort((a, b) => supportKindLabel(a.table).localeCompare(supportKindLabel(b.table), "id"));
              const n = items.filter((k) => chosen.has(k.table)).length;
              return (
                <Disclosure key={g} count={items.length} summary={`${CLASS[g] ?? g}${n > 0 ? ` · ${n} dipilih` : ""}`}>
                  <fieldset className="m-0 grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-x-4 border-0 p-0 pb-2 pl-5">
                    <legend className="sr-only">{CLASS[g] ?? g}</legend>
                    {items.map((k) => (
                      <label className="flex min-h-[var(--target)] min-w-0 items-center gap-2 text-sm [overflow-wrap:anywhere]" key={k.table}>
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-primary"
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
                  </fieldset>
                </Disclosure>
              );
            })}
          </div>
        </div>
      </FormSection>
    </form>
  );
}
