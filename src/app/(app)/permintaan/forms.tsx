"use client";
// Permintaan Klinis forms (UX-27; T-056). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n); forms stay mounted after success so the result shows. The
// list uses plain Setujui / Tolak; the detail has the one prominent Setujui.
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelRequestAction, createRequestAction, decideRequestAction, decideSubstitutionAction, type RequestFormState } from "./actions";
import type { PendingSubstitution } from "../../../modules/packages/packages";
import { formatDose, KIND_LABEL, roleLabel, UNIT_LABEL, when } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { ConfirmSubmit } from "../kasir/confirm";

const input = FIELD_INPUT;
const hint = "m-0 text-xs text-muted-foreground";

// `consent`: the reader may open Persetujuan Tindakan (doctor or nurse, persetujuan-tindakan/data.ts READERS); others would land
// on a permission page, so they get no link (HYG-AUDIT-42).
function Notice({ s, consent = false }: { s: RequestFormState; consent?: boolean }) {
  return (
    <>
      <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
      {consent && s.consentOpened && <Link href={`/persetujuan-tindakan/${s.consentOpened}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Buka Persetujuan Tindakan</Link>}
    </>
  );
}
function Key() {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={k} />;
}

// Setujui / Tolak. `prominent`: the detail's tinted Setujui; in the list both are plain. Kept mounted once decided.
export function DecideForm({ ctx, request, visit, prominent, open, label, consent }: {
  ctx: RenderedContext; request: string; visit: string; prominent: boolean; open: boolean; label: string; consent: boolean;
}) {
  const [s, act, pending] = useActionState<RequestFormState, FormData>(decideRequestAction, {});
  const [declining, setDeclining] = useState(false);
  const id = useId();
  if (!open) return <Notice s={{ ok: s.ok, consentOpened: s.consentOpened }} consent={consent} />;
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`Putuskan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} /><input type="hidden" name="visit" value={visit} />
      {declining && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`}>Alasan penolakan</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} placeholder="Tulis alasan penolakan" className={input} />
        </div>
      )}
      <Notice s={s} consent={consent} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {!declining && <Button type="submit" name="decision" value="approve" size={prominent ? "lg" : "default"} variant={prominent ? "default" : "plain"} aria-disabled={pending}>Setujui</Button>}
        {declining
          ? <>
              <Button type="submit" name="decision" value="decline" variant="destructive" aria-disabled={pending}>Tolak Permintaan</Button>
              {/* A mis-tap on Tolak backs out without a reload (UI-13: destructive actions always offer Batal). */}
              <Button type="button" variant="plain" onClick={() => setDeclining(false)}>Batal</Button>
            </>
          : <Button type="button" variant={prominent ? "secondary" : "plain"} onClick={() => setDeclining(true)}>Tolak</Button>}
      </div>
    </form>
  );
}

export const cancelQuestion = (what: string) => `Batalkan permintaan ${what}? Permintaan yang dibatalkan tidak dapat diputuskan lagi.`;
// Batalkan Permintaan asks first, naming the request kind and patient (HYG-AUDIT-42; the kasir ConfirmSubmit).
export function CancelForm({ ctx, request, open, what }: { ctx: RenderedContext; request: string; open: boolean; what: string }) {
  const [s, act, pending] = useActionState<RequestFormState, FormData>(cancelRequestAction, {});
  if (!open) return <Notice s={{ ok: s.ok }} />;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Batalkan permintaan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <Notice s={s} />
      <ConfirmSubmit label="Batalkan Permintaan" variant="secondary" pending={pending}
        ask={cancelQuestion(what)} />
    </form>
  );
}

type Item = { item_id: string; stage: number; qty: number; catalog_version_id: string; name: string; dose_micro?: number | null; dose_unit?: string | null };
export type PlanChoice = { visit_id: string; plan_id: string; label: string; items: Item[] };
export function NewRequestForm({ ctx, plans, catalog, preset, canDose }: {
  ctx: RenderedContext; plans: PlanChoice[]; catalog: { catalog_version_id: string; name: string }[]; preset: string | null; canDose: boolean;
}) {
  const [s, act, pending] = useActionState<RequestFormState, FormData>(createRequestAction, {});
  const [pick, setPick] = useState(preset ?? plans[0]?.plan_id ?? "");
  // defaultChecked, not checked (HYG-AUDIT-96): React resets a form after every action, and a refusal now keeps it mounted;
  // React keeps defaultChecked in step with the state, so that reset restores the choice instead of the mount-time one.
  const [kind, setKind] = useState<"addition" | "plan_change" | "substitution">("addition");
  const [target, setTarget] = useState("");
  const id = useId();
  const plan = plans.find((x) => x.plan_id === pick);
  const t = plan?.items.find((x) => x.item_id === target);
  return (
    <form action={act} key={`n${s.n ?? 0}`} aria-label="Usul permintaan klinis" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key />
      <input type="hidden" name="visit" value={plan?.visit_id ?? ""} />
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-p`} className="font-semibold">Pasien dan rencana</label>
        <FormCombobox id={`${id}-p`} name="plan" value={pick} onChange={(e) => { setPick(e.target.value); setTarget(""); }} searchPlaceholder="Cari pasien atau rencana…">
          {plans.map((x) => <option key={x.plan_id} value={x.plan_id}>{x.label}</option>)}
        </FormCombobox>
      </div>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 font-semibold">Jenis</legend>
        {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
          <label key={k} className="flex min-h-[var(--target)] items-center gap-3">
            <input type="radio" name="kind" value={k} defaultChecked={kind === k} onChange={() => setKind(k as typeof kind)} className="size-5 shrink-0" />
            {KIND_LABEL[k]}
          </label>
        ))}
      </fieldset>
      {kind !== "addition" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-t`} className="font-semibold">Item rencana</label>
          <FormCombobox id={`${id}-t`} name="target" value={target} onChange={(e) => setTarget(e.target.value)} required searchPlaceholder="Cari item rencana…">
            <option value="" disabled>Pilih item</option>
            {plan?.items.map((x) => <option key={x.item_id} value={x.item_id}>{`Tahap ${x.stage} · ${x.name} × ${x.qty}`}</option>)}
          </FormCombobox>
        </div>
      )}
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-v`} className="font-semibold">{kind === "substitution" ? "Item pengganti" : "Item"}</label>
        {kind === "plan_change" ? (
          <><input type="hidden" name="version" value={t?.catalog_version_id ?? ""} /><p id={`${id}-v`} className="m-0">{t?.name ?? "Pilih item rencana"}</p></>
        ) : (
          <FormCombobox id={`${id}-v`} name="version" required defaultValue="" searchPlaceholder="Cari item katalog…">
            <option value="" disabled>Pilih item</option>
            {catalog.map((c) => <option key={c.catalog_version_id} value={c.catalog_version_id}>{c.name}</option>)}
          </FormCombobox>
        )}
      </div>
      <div key={`${kind}:${target}`} className="grid min-w-0 grid-cols-2 gap-2 items-start">
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-s`} className="font-semibold">Tahap</label>
          <FormInput id={`${id}-s`} lock="digits" maxLength={2} name="stage" required defaultValue={t?.stage ?? 1} placeholder="1" />
        </div>
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-q`} className="font-semibold">Jumlah</label>
          <FormInput id={`${id}-q`} lock="digits" maxLength={4} name="qty" required defaultValue={t?.qty ?? 1} placeholder="1" />
        </div>
      </div>
      {canDose && (
        <div key={`d:${kind}:${target}`} className="grid min-w-0 grid-cols-2 gap-2 items-start">
          <div className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-d`} className="font-semibold">Dosis (opsional)</label>
            <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" defaultValue={kind === "plan_change" && t?.dose_micro ? formatDose(t.dose_micro) : ""} placeholder="Contoh: 0,5" />
          </div>
          <div className="grid min-w-0 content-start gap-1">
            <label htmlFor={`${id}-u`} className="font-semibold">Satuan</label>
            <FormSelect id={`${id}-u`} name="dose_unit" defaultValue={kind === "plan_change" ? t?.dose_unit ?? "" : ""}>
              <option value="">Tanpa dosis</option>
              {Object.entries(UNIT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </div>
        </div>
      )}
      {!canDose && <p className={hint}>Dosis ditentukan oleh dokter.</p>}
      <div className="grid min-w-0 content-start gap-1">
        <label htmlFor={`${id}-r`} className="font-semibold">Alasan</label>
        <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} placeholder="Tulis alasan permintaan" className={input} />
      </div>
      <Notice s={s} />
      {s.id && <Link href={`/permintaan/${s.id}`} className="inline-flex min-h-[var(--target)] items-center font-semibold text-[var(--tint)]">Lihat permintaan</Link>}
      <Button type="submit" size="lg" aria-disabled={pending || plans.length === 0}>{pending ? "Mengirim…" : "Kirim Permintaan"}</Button>
    </form>
  );
}

// Tukar Sesi Paket (HYG-AUDIT-22, 19 §2.7, BILL-11): the swaps Kasir asked at this branch, for the doctor or facility
// head to decide. One state for the section, so the result stays visible after the decided card leaves the list; the
// page mounts it for every decider on the pending tab and it renders nothing while there is nothing to show.
const idr = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(Math.abs(n))}`;
function impact(d: number) {
  if (d > 0) return `Pasien membayar selisih ${idr(d)} di Kasir sebelum tindakan`;
  if (d < 0) return `Selisih ${idr(d)} masuk saldo pasien`;
  return "Tanpa selisih";
}
export function SubstitutionSection({ ctx, rows }: { ctx: RenderedContext; rows: PendingSubstitution[] }) {
  const [s, act, pending] = useActionState<RequestFormState, FormData>(decideSubstitutionAction, {});
  const [declining, setDeclining] = useState<string | null>(null);
  const id = useId();
  if (rows.length === 0 && !s.ok && !s.error) return null;
  return (
    <section aria-labelledby={`${id}-h`} className="grid min-w-0 gap-3">
      <h2 id={`${id}-h`} className="m-0 text-lg font-semibold">Tukar Sesi Paket</h2>
      <Notice s={s} />
      <ul aria-label="Tukar Sesi Paket" className="m-0 grid min-w-0 list-none gap-3 p-0">
        {rows.map((r) => (
          <li key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            <span className="font-semibold [overflow-wrap:anywhere]">{r.patient ? `${r.patient.name ?? "Pasien"} · ${r.patient.mrn}` : "Pasien"}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{`${r.package} · sesi ${r.seq}`}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{`${r.old_service ?? "Layanan lama"} → ${r.new_service ?? "Layanan baru"}`}</span>
            <span className="text-sm tabular-nums">{`Nilai sesi ${idr(r.old_value)} · harga baru ${idr(r.new_price)}`}</span>
            <span className="text-sm font-semibold tabular-nums">{impact(r.difference)}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{`Alasan: ${r.reason}`}</span>
            <span className="text-xs text-[var(--label-2)] [overflow-wrap:anywhere]">{`Diajukan ${r.requested_by ?? "staf"} (${roleLabel(r.requested_as)}) · ${when(r.requested_at)}`}</span>
            {r.own
              ? <p className="m-0 text-sm text-muted-foreground">Anda yang mengajukan; dokter lain memutuskan.</p>
              : (
                <form action={act} key={`${r.id}:${s.n ?? 0}`} aria-label={`Putuskan tukar sesi ${r.patient?.name ?? ""}`} className="grid min-w-0 gap-2">
                  <ContextFields ctx={ctx} /><Key /><input type="hidden" name="substitution" value={r.id} />
                  {declining === r.id && (
                    <div className="grid min-w-0 content-start gap-1">
                      <label htmlFor={`${id}-${r.id}`}>Alasan penolakan</label>
                      <input id={`${id}-${r.id}`} name="reason" required minLength={3} maxLength={500} placeholder="Tulis alasan penolakan" className={input} />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-wrap gap-2">
                    {declining === r.id
                      ? <>
                          <Button type="submit" name="decision" value="decline" variant="destructive" aria-disabled={pending}>Tolak Tukar Sesi</Button>
                          <Button type="button" variant="plain" onClick={() => setDeclining(null)}>Batal</Button>
                        </>
                      : <>
                          <Button type="submit" name="decision" value="approve" variant="secondary" aria-disabled={pending}>Setujui</Button>
                          <Button type="button" variant="plain" onClick={() => setDeclining(r.id)}>Tolak…</Button>
                        </>}
                  </div>
                </form>
              )}
          </li>
        ))}
      </ul>
    </section>
  );
}
