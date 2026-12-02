"use client";
// Kampanye forms (UX-19; T-100). Every write form posts its rendered context (HYG-009 B2-1) and a fresh idempotency key (remounted after
// every answer: n). The database decides authority, lifecycle and the Q-15 gate (DEC-112).
import { useActionState, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { SegmentRules } from "../../../modules/crm/campaigns/campaigns";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type KampanyeState, saveSegmentAction, scheduleAction, sendAction, unscheduleAction } from "./actions";
import { MONTHS } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormDatePicker } from "../../../components/ui/form-date";
import { FormInput } from "../../../components/ui/form-input";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";

function Notice({ s }: { s: KampanyeState }) {
  return (
    <>
      {s.error && <p role="alert" className="m-0 text-[var(--danger)] [overflow-wrap:anywhere]">{s.error}</p>}
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success [overflow-wrap:anywhere]">{s.ok}</p>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// The segment editor: the closed rule set (no service, procedure or package — DEC-112); members always need marketing consent.
export function SegmentForm({ ctx, branches, segment }: { ctx: RenderedContext; branches: { id: string; name: string }[];
  segment?: { id: string; name: string; rules: SegmentRules } }) {
  const [s, act, pending] = useActionState<KampanyeState, FormData>(saveSegmentAction, {});
  const r = segment?.rules ?? {};
  const visit = r.visit_within_days ? "within" : r.no_visit_within_days ? "not_within" : "";
  const id = segment?.id ?? "baru";
  return (
    <form action={act} key={`g${id}${s.n ?? 0}`} aria-label={segment ? `Ubah segmen ${segment.name}` : "Segmen baru"} className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />{segment && <input type="hidden" name="id" value={segment.id} />}
      <label className="grid gap-1">Nama segmen<input name="name" required minLength={2} maxLength={120} defaultValue={segment?.name} placeholder="Contoh: Pasien Ulang Tahun Bulan Ini" className={input} /></label>
      <div className="grid min-w-0 gap-3 min-[700px]:grid-cols-2 items-start">
        <label className="grid gap-1">Cabang terdaftar
          <FormSelect name="branch_id" defaultValue={r.branch_id ?? ""}>
            <option value="">Semua cabang</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </FormSelect>
        </label>
        <label className="grid gap-1">Bulan ulang tahun
          <FormCombobox name="birthday_month" defaultValue={r.birthday_month ? String(r.birthday_month) : ""} searchPlaceholder="Cari bulan…">
            <option value="">Semua bulan</option>
            {MONTHS.map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}
          </FormCombobox>
        </label>
        <label className="grid gap-1">Kunjungan terakhir
          <FormSelect name="visit_mode" defaultValue={visit}>
            <option value="">Semua</option>
            <option value="within">Berkunjung dalam … hari terakhir</option>
            <option value="not_within">Tidak berkunjung dalam … hari terakhir</option>
          </FormSelect>
        </label>
        <label className="grid gap-1">Hari sejak kunjungan terakhir
          <FormInput lock="digits" name="visit_days" maxLength={3} defaultValue={String(r.visit_within_days ?? r.no_visit_within_days ?? "")} placeholder="Contoh: 30" />
        </label>
        <label className="grid gap-1">Usia minimal (tahun)<FormInput lock="digits" name="age_min" maxLength={3} defaultValue={r.age_min !== undefined ? String(r.age_min) : ""} placeholder="Contoh: 18" /></label>
        <label className="grid gap-1">Usia maksimal (tahun)<FormInput lock="digits" name="age_max" maxLength={3} defaultValue={r.age_max !== undefined ? String(r.age_max) : ""} placeholder="Contoh: 45" /></label>
        <label className="grid gap-1">Jenis kelamin
          <FormSelect name="sex" defaultValue={r.sex ?? ""}>
            <option value="">Semua</option><option value="female">Perempuan</option><option value="male">Laki-laki</option>
          </FormSelect>
        </label>
      </div>
      <p className={hint}>Hanya pasien dengan persetujuan promosi yang masuk segmen. Segmen tidak memakai riwayat tindakan.</p>
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Simpan Segmen</Button>
    </form>
  );
}

export function ScheduleForm({ ctx, campaign, segments, templates, value, min }: { ctx: RenderedContext; campaign: string;
  segments: { id: string; name: string }[]; templates: { id: string; name: string }[];
  value: { segment_id: string | null; template_id: string | null; scheduled_for: string | null }; min: string }) {
  const [s, act, pending] = useActionState<KampanyeState, FormData>(scheduleAction, {});
  return (
    <form action={act} key={`j${campaign}${s.n ?? 0}`} aria-label="Jadwalkan kampanye" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="campaign" value={campaign} />
      <div className="grid min-w-0 gap-3 min-[820px]:grid-cols-3 items-start">
        <label className="grid gap-1">Segmen
          <FormCombobox name="segment" required defaultValue={value.segment_id ?? ""} searchPlaceholder="Cari segmen…">
            <option value="" disabled>Pilih segmen</option>
            {segments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        </label>
        <label className="grid gap-1">Templat promosi
          <FormCombobox name="template" required defaultValue={value.template_id ?? ""} searchPlaceholder="Cari templat promosi…">
            <option value="" disabled>Pilih templat</option>
            {templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </FormCombobox>
        </label>
        <label className="grid gap-1">Tanggal kirim<FormDatePicker name="date" required min={min} defaultValue={value.scheduled_for ?? min}  /></label>
      </div>
      {templates.length === 0 && <p className={hint}>Belum ada templat promosi yang disetujui. Ajukan di Templat WhatsApp.</p>}
      <Notice s={s} />
      <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">Jadwalkan</Button>
    </form>
  );
}

// Kirim and Batalkan reach a whole segment or end a campaign for good: each asks first ("Kirim kampanye ke {n} pasien?" / "Batalkan kampanye
// …?") with Batal (10 State Copy Patterns, destructive confirm). Kembalikan ke Draf is reversible and posts at once.
export function StateButtons({ ctx, campaign, name, members, state, locked }: { ctx: RenderedContext; campaign: string; name: string; members: number | null; state: string; locked: boolean }) {
  const [u, actU, pendingU] = useActionState<KampanyeState, FormData>(unscheduleAction, {});
  const [k, actK, pendingK] = useActionState<KampanyeState, FormData>(sendAction, {});
  const [ask, setAsk] = useState<"" | "kirim" | "batal">("");
  const who = members === null ? "segmen ini" : `${members} pasien`;
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {state === "scheduled" && ask !== "kirim" && (
          <Button type="button" disabled={locked} aria-disabled={locked} aria-describedby={locked ? "terkunci" : undefined} aria-expanded={false}
            onClick={() => setAsk("kirim")}>Kirim</Button>
        )}
        {state === "scheduled" && (
          <form action={actU} key={`u${campaign}${u.n ?? 0}`} aria-label="Kembalikan kampanye ke draf">
            <ContextFields ctx={ctx} /><Key /><input type="hidden" name="campaign" value={campaign} />
            <Button type="submit" name="to" value="draft" variant="plain" aria-disabled={pendingU}>Kembalikan ke Draf</Button>
          </form>
        )}
        {(state === "scheduled" || state === "draft") && (
          <Button type="button" variant="plain" className="text-[var(--danger)] hover:bg-danger-soft" aria-expanded={ask === "batal"} onClick={() => setAsk(ask === "batal" ? "" : "batal")}>Batalkan</Button>
        )}
      </div>
      {ask === "kirim" && state === "scheduled" && !locked && (
        <form action={actK} key={`k${campaign}${k.n ?? 0}`} aria-label="Kirim kampanye" className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] bg-card p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="campaign" value={campaign} />
          <p className="m-0 text-sm">{`Kirim kampanye ${name} ke ${who}? Pesan masuk daftar kirim WhatsApp dan tidak bisa ditarik.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" aria-disabled={pendingK}>Kirim</Button>
            <Button type="button" variant="plain" onClick={() => setAsk("")}>Batal</Button>
          </div>
        </form>
      )}
      {ask === "batal" && (
        <form action={actU} key={`x${campaign}${u.n ?? 0}`} aria-label="Batalkan kampanye" className="grid w-full max-w-md min-w-0 gap-2 rounded-[var(--radius-field)] border border-[var(--separator)] bg-card p-3">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="campaign" value={campaign} />
          <p className="m-0 text-sm">{`Batalkan kampanye ${name}? Kampanye yang dibatalkan tidak bisa dijadwalkan lagi.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="to" value="cancelled" variant="destructive" aria-disabled={pendingU}>Batalkan Kampanye</Button>
            <Button type="button" variant="plain" onClick={() => setAsk("")}>Batal</Button>
          </div>
        </form>
      )}
      <Notice s={u} /><Notice s={k} />
    </div>
  );
}
