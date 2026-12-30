"use client";
// Permintaan Klinis forms (UX-27; T-056). Every write form posts its rendered context (HYG-009 B2-1) and a fresh
// idempotency key (remounted after every answer: n); forms stay mounted after success so the result shows. The
// list uses an outline Setujui and an outline Tolak; the detail has the one prominent Setujui.
import { cn } from "cn";
import { FileSignature } from "lucide-react";
import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { FormFoot, FormRow, FormSection } from "../../../components/templates/form-page";
import { PersonCell, PersonName } from "../../../components/templates/person";
import { Button, buttonVariants } from "../../../components/ui/button";
import { SubmitButton } from "../../../components/ui/submit-button";
import { OFF_HINT } from "../../../modules/clinical/exam/plan-state";
import type { RenderedContext } from "../../../modules/org/context/context";
import { cancelRequestAction, createRequestAction, decideRequestAction, decideSubstitutionAction, type RequestFormState } from "./actions";
import type { PendingSubstitution } from "../../../modules/packages/packages";
import { formatDose, KIND_LABEL, roleLabel, UNIT_LABEL, when } from "./labels";
import { FormSelect, FormCombobox } from "../../../components/ui/form-select";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { ConfirmSubmit } from "../kasir/confirm";
import { Section } from "../pemeriksaan/section";
import { FormNotice } from "../../../components/ui/form-notice";
import { Key } from "../../../components/ui/form-key";

const input = FIELD_INPUT;

// `consent`: the reader may open Persetujuan Tindakan (doctor or nurse, persetujuan-tindakan/data.ts READERS); others would land
// on a permission page, so they get no link (HYG-AUDIT-42).
function ConsentLink({ s, consent }: { s: RequestFormState; consent: boolean }) {
  return consent && s.consentOpened
    ? <Link href={`/persetujuan-tindakan/${s.consentOpened}`} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}><FileSignature aria-hidden="true" />Buka Persetujuan Tindakan</Link>
    : null;
}

// Setujui / Tolak. `prominent`: the detail's primary Setujui; in the list it is an outline button, as Tolak is in both. Kept mounted once decided.
export function DecideForm({ ctx, request, visit, prominent, open, label, consent }: {
  ctx: RenderedContext; request: string; visit: string; prominent: boolean; open: boolean; label: string; consent: boolean;
}) {
  const [s, act] = useActionState<RequestFormState, FormData>(decideRequestAction, {});
  const [declining, setDeclining] = useState(false);
  const [why, setWhy] = useState(""); // in state: a refusal draws a new form (key n) and must not empty it
  const id = useId();
  if (!open) return <>{s.ok ? <FormNotice answer={s} /> : null}<ConsentLink s={s} consent={consent} /></>;
  return (
    <form action={act} key={`d${s.n ?? 0}`} aria-label={`Putuskan ${label}`} className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} /><input type="hidden" name="visit" value={visit} />
      {declining && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan penolakan</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Tulis alasan penolakan" className={input} />
        </div>
      )}
      <FormNotice answer={s} />
      <ConsentLink s={s} consent={consent} />
      <div className={cn("flex min-w-0 flex-wrap gap-2", !prominent && "justify-end")}>
        {!declining && <SubmitButton name="decision" value="approve" variant={prominent ? "default" : "outline"} pendingLabel="Menyetujui…">Setujui</SubmitButton>}
        {declining
          ? <>
              <SubmitButton name="decision" value="decline" variant="destructive" pendingLabel="Menolak…">Tolak Permintaan</SubmitButton>
              {/* A mis-tap on Tolak backs out without a reload (UI-13: destructive actions always offer Batal). */}
              <Button type="button" variant="outline" onClick={() => setDeclining(false)}>Batal</Button>
            </>
          : <Button type="button" variant="outline" onClick={() => setDeclining(true)}>Tolak</Button>}
      </div>
    </form>
  );
}

export const cancelQuestion = (what: string) => `Batalkan permintaan ${what}? Permintaan yang dibatalkan tidak dapat diputuskan lagi.`;
// Batalkan Permintaan asks first, naming the request kind and patient (HYG-AUDIT-42; the kasir ConfirmSubmit).
export function CancelForm({ ctx, request, open, what }: { ctx: RenderedContext; request: string; open: boolean; what: string }) {
  const [s, act, pending] = useActionState<RequestFormState, FormData>(cancelRequestAction, {});
  if (!open) return s.ok ? <FormNotice answer={s} /> : null;
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Batalkan permintaan" className="grid min-w-0 gap-2">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="request" value={request} />
      <FormNotice answer={s} />
      <ConfirmSubmit label="Batalkan Permintaan" variant="outline" pending={pending}
        ask={cancelQuestion(what)} />
    </form>
  );
}

type Item = { item_id: string; stage: number; qty: number; catalog_version_id: string; name: string; dose_micro?: number | null; dose_unit?: string | null };
export type PlanChoice = { visit_id: string; plan_id: string; label: string; items: Item[] };
type NewProps = { /** a doctor or the facility head asks: somebody else decides */ decider?: boolean; ctx: RenderedContext; plans: PlanChoice[]; catalog: { catalog_version_id: string; name: string }[]; /** some items are left out of the catalogue */ away?: boolean; preset: string | null; start?: "addition" | "plan_change"; canDose: boolean };
// The fields clear when a request is sent (saved), so the next one never goes to the last patient by itself; a refusal keeps them all.
export function NewRequestForm(p: NewProps) {
  const [s, act] = useActionState<RequestFormState, FormData>(createRequestAction, {});
  return (
    <form action={act} aria-label="Usul permintaan klinis" className="min-w-0">
      <ContextFields ctx={p.ctx} /><Key key={`k${s.n ?? 0}`} />
      <NewRequestFields key={`f${s.saved ?? 0}`} {...p} s={s} />
    </form>
  );
}

// Every value lives in state: React resets a form after its action, and a refusal must not undo what was typed.
function NewRequestFields({ plans, catalog, away, preset, start: first = "addition", canDose, decider, s }: NewProps & { s: RequestFormState }) {
  const [pick, setPick] = useState(preset ?? "");
  // defaultChecked, not checked (HYG-AUDIT-96): React keeps defaultChecked in step with the state, so that reset restores the choice
  // instead of the mount-time one.
  const [kind, setKind] = useState<"addition" | "plan_change" | "substitution">(first);
  const [target, setTarget] = useState("");
  const [version, setVersion] = useState("");
  const [v, setV] = useState({ stage: "1", qty: "1", dose: "", unit: "" });
  const [reason, setReason] = useState("");
  const id = useId();
  const plan = plans.find((x) => x.plan_id === pick);
  const t = plan?.items.find((x) => x.item_id === target);
  // Another kind or plan item: the numbers start again from that item (the dose only for Ubah Rencana).
  const start = (k: typeof kind, item: Item | undefined) => {
    const dosed = k === "plan_change" && item?.dose_micro ? item : undefined;
    setV({ stage: String(item?.stage ?? 1), qty: String(item?.qty ?? 1), dose: dosed ? formatDose(dosed.dose_micro!) : "", unit: dosed?.dose_unit ?? "" });
  };
  const nothingToChange = kind !== "addition" && plan !== undefined && plan.items.length === 0;
  return (
    <FormSection title="Permintaan baru" description={decider ? "Dokter lain atau Penanggung Jawab Klinik yang memutuskan, bukan Anda sendiri. Dikerjakan setelah disetujui." : canDose ? "Dokter memutuskan permintaan ini sebelum dikerjakan." : "Dokter memutuskan permintaan ini sebelum dikerjakan. Dosis ditentukan oleh dokter."}
      foot={
        <div className="grid min-w-0 gap-3">
          <FormNotice answer={s} />
          {s.id && <Link href={`/permintaan/${s.id}`} className={cn(buttonVariants({ variant: "outline" }), "justify-self-start no-underline")}>Lihat permintaan</Link>}
          <FormFoot>
            <Link href="/permintaan" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Batal</Link>
            <SubmitButton pendingLabel="Mengirim…">Kirim Permintaan</SubmitButton>
          </FormFoot>
        </div>
      }>
      <input type="hidden" name="visit" value={plan?.visit_id ?? ""} />
      <FormRow label="Pasien dan rencana" htmlFor={`${id}-p`} help="Pasien hari ini yang sudah punya rencana tindakan.">
        <FormCombobox id={`${id}-p`} name="plan" value={pick} onChange={(e) => { setPick(e.target.value); setTarget(""); start(kind, undefined); }} required searchPlaceholder="Cari pasien atau rencana…">
          <option value="" disabled>Pilih pasien dan rencana</option>
          {plans.map((x) => <option key={x.plan_id} value={x.plan_id}>{x.label}</option>)}
        </FormCombobox>
      </FormRow>
      <FormRow label="Jenis">
        <fieldset className="m-0 grid min-w-0 gap-x-6 border-0 p-0 min-[700px]:grid-flow-col min-[700px]:justify-start">
          <legend className="sr-only">Jenis</legend>
          {(Object.keys(KIND_LABEL) as (typeof kind)[]).map((k) => (
            <label key={k} className="flex min-h-[var(--target)] items-center gap-3 text-sm">
              <input type="radio" name="kind" value={k} defaultChecked={kind === k} onChange={() => { setKind(k); start(k, k === "addition" ? undefined : t); }} className="size-5 shrink-0 accent-primary" />
              {KIND_LABEL[k]}
            </label>
          ))}
        </fieldset>
      </FormRow>
      {nothingToChange && <p role="status" className="m-0 text-sm text-warning">Tidak ada item rencana yang dapat diubah. Item yang sudah dikerjakan di kunjungan ini tidak berubah lagi. Pilih Tindakan Tambahan.</p>}
      {kind !== "addition" && !nothingToChange && (
        <FormRow label="Item rencana" htmlFor={`${id}-t`} help="Item yang sekarang ada di rencana.">
          <FormCombobox id={`${id}-t`} name="target" value={target} onChange={(e) => { setTarget(e.target.value); start(kind, plan?.items.find((x) => x.item_id === e.target.value)); }} required searchPlaceholder="Cari item rencana…">
            <option value="" disabled>{plan ? "Pilih item" : "Pilih pasien dulu"}</option>
            {plan?.items.map((x) => <option key={x.item_id} value={x.item_id}>{`Tahap ${x.stage} · ${x.name} × ${x.qty}`}</option>)}
          </FormCombobox>
        </FormRow>
      )}
      {kind === "plan_change" ? (
        <FormRow label="Item"><input type="hidden" name="version" value={t?.catalog_version_id ?? ""} /><p className="m-0 text-sm">{t?.name ?? "Pilih item rencana"}</p></FormRow>
      ) : (
        <FormRow label={kind === "substitution" ? "Item pengganti" : "Item"} htmlFor={`${id}-v`} help={away ? OFF_HINT : undefined}>
          <FormCombobox id={`${id}-v`} name="version" required value={version} onChange={(e) => setVersion(e.target.value)} searchPlaceholder="Cari item katalog…">
            <option value="" disabled>Pilih item</option>
            {catalog.map((c) => <option key={c.catalog_version_id} value={c.catalog_version_id}>{c.name}</option>)}
          </FormCombobox>
        </FormRow>
      )}
      <FormRow label="Tahap" htmlFor={`${id}-s`} help="Urutan pengerjaan di rencana."><div className="max-w-40">
        <FormInput id={`${id}-s`} lock="digits" maxLength={2} name="stage" required value={v.stage} onChange={(e) => setV({ ...v, stage: e.target.value })} placeholder="1" />
      </div></FormRow>
      <FormRow label="Jumlah" htmlFor={`${id}-q`} help={kind === "addition" ? "Untuk kunjungan hari ini." : undefined}><div className="max-w-40">
        <FormInput id={`${id}-q`} lock="digits" maxLength={4} name="qty" required value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} placeholder="1" />
      </div></FormRow>
      {canDose && (
        <FormRow label="Dosis (opsional)" htmlFor={`${id}-d`}>
          <div className="grid min-w-0 max-w-md grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-start gap-2">
            <FormInput id={`${id}-d`} lock="none" inputMode="decimal" name="dose" value={v.dose} onChange={(e) => setV({ ...v, dose: e.target.value })} placeholder="Contoh: 0,5" />
            <FormSelect aria-label="Satuan" name="dose_unit" value={v.unit} required={v.dose.trim() !== ""} onValueChange={(unit) => setV({ ...v, unit })}>
              {/* a number without its unit is no dose */}
              <option value="">{v.dose.trim() ? "Pilih satuan" : "Tanpa dosis"}</option>
              {Object.entries(UNIT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </FormSelect>
          </div>
        </FormRow>
      )}
      <FormRow label="Alasan" htmlFor={`${id}-r`}>
        <textarea id={`${id}-r`} name="reason" rows={3} required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tulis alasan permintaan" className={FIELD_TEXTAREA} />
      </FormRow>
    </FormSection>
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
  const [s, act] = useActionState<RequestFormState, FormData>(decideSubstitutionAction, {});
  const [declining, setDeclining] = useState<string | null>(null);
  const [why, setWhy] = useState(""); // as in DecideForm; empty again for each row that opens
  const id = useId();
  if (rows.length === 0 && !s.ok && !s.error) return null;
  return (
    <Section id={`${id}-h`} title="Tukar Sesi Paket" description={`${rows.length > 0 ? `${rows.length} permintaan dari kasir` : "Permintaan dari kasir"} untuk mengganti layanan dalam satu sesi paket.`}>
      <FormNotice answer={s} />
      <ul aria-label="Tukar Sesi Paket" className="m-0 grid min-w-0 list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border p-0">
        {rows.map((r) => (
          <li key={r.id} className="grid min-w-0 gap-1.5 px-[16px] py-4">
            <PersonCell name={r.patient?.name ?? "Pasien"} detail={r.patient?.mrn} />
            <span className="text-sm [overflow-wrap:anywhere]">{`${r.package} · sesi ${r.seq}`}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{`${r.old_service ?? "Layanan lama"} → ${r.new_service ?? "Layanan baru"}`}</span>
            <span className="text-sm tabular-nums">{`Nilai sesi ${idr(r.old_value)} · harga baru ${idr(r.new_price)}`}</span>
            <span className="text-sm font-medium tabular-nums">{impact(r.difference)}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{`Alasan: ${r.reason}`}</span>
            <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Diajukan <PersonName name={r.requested_by ?? "staf"} role={roleLabel(r.requested_as)} />{` (${roleLabel(r.requested_as)}) · ${when(r.requested_at)}`}</span>
            {r.own
              ? <p className="m-0 text-sm text-muted-foreground">Anda yang mengajukan; dokter lain memutuskan.</p>
              : (
                <form action={act} key={`${r.id}:${s.n ?? 0}`} aria-label={`Putuskan tukar sesi ${r.patient?.name ?? ""}`} className="grid min-w-0 gap-2">
                  <ContextFields ctx={ctx} /><Key /><input type="hidden" name="substitution" value={r.id} />
                  {declining === r.id && (
                    <div className="grid min-w-0 content-start gap-1">
                      <label htmlFor={`${id}-${r.id}`} className={FIELD_LABEL}>Alasan penolakan</label>
                      <input id={`${id}-${r.id}`} name="reason" required minLength={3} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Tulis alasan penolakan" className={input} />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-wrap justify-end gap-2">
                    {declining === r.id
                      ? <>
                          <SubmitButton name="decision" value="decline" variant="destructive" pendingLabel="Menolak…">Tolak Tukar Sesi</SubmitButton>
                          <Button type="button" variant="outline" onClick={() => setDeclining(null)}>Batal</Button>
                        </>
                      : <>
                          <SubmitButton name="decision" value="approve" variant="outline" pendingLabel="Menyetujui…">Setujui</SubmitButton>
                          <Button type="button" variant="outline" onClick={() => { setWhy(""); setDeclining(r.id); }}>Tolak…</Button>
                        </>}
                  </div>
                </form>
              )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
