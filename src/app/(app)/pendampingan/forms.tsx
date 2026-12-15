"use client";
// Pendampingan forms (UX-7 step 1, PR-9; T-051). Every write form posts its rendered context (HYG-009 B2-1) and
// fresh idempotency keys (remounted after every answer: n). The intake form keeps its edits across the
// "Riwayat Singkat" disclosure (one form, not unmounted); one prominent action, "Kirim ke Dokter".
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Button } from "../../../components/ui/button";
import type { Caution, Fact } from "../../../modules/clinical/intake/intake";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Plan } from "../../../modules/clinical/exam/exam";
import { confirmAction, guidingAction, type IntakeState, openAction, saveAction } from "./actions";
import type { GuidingPlan } from "../../../modules/commission/commission";
import { CHIP_LABEL, CHIP_ORDER, FACT_LABEL, FACT_ORDER } from "./labels";
import { FIELD_INPUT } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { RefusalAlert } from "../../../components/ui/refusal-alert";
import { ConfirmSubmit } from "../kasir/confirm";
import { formatQtyId, parseQtyId } from "../../../modules/import/sheet";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";

function Notice({ s }: { s: IntakeState }) {
  return (
    <>
      <RefusalAlert state={s} className="m-0 text-[var(--danger)]" />
      {s.ok && <p role="status" className="m-0 rounded-lg border border-success/25 bg-success-soft px-3 py-2 text-sm font-medium text-success">{s.ok}</p>}
    </>
  );
}
function Key({ name = "key" }: { name?: string }) {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name={name} value={k} />;
}

export function OpenIntake({ ctx, visit, label }: { ctx: RenderedContext; visit: string; label: string }) {
  const [s, act, pending] = useActionState<IntakeState, FormData>(openAction, {});
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Mulai pendampingan ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <Button type="submit" aria-disabled={pending}>{pending ? "Membuka…" : "Mulai Pendampingan"}</Button>
      <Notice s={s} />
    </form>
  );
}

type Draft = { complaint: string | null; facts: Fact[]; reviewedPrior: string[]; chips: string[]; note: string | null };

// `noAllergy`: the structured allergy value of the "Tidak ada alergi" choice (NO_ALLERGY, passed by the page).
// `cautions`: every un-cleared prior allergy (0149), shown with the allergy's "Kunjungan lalu" so the BC confirms "same"
// against all of them; "same" still names the latest allergy fact (intake_history), and adds no fact (0069).
export function IntakeForm({ ctx, visit, intake, draft, history, cautions = [], noAllergy }: { ctx: RenderedContext; visit: string; intake: string; draft: Draft; history: Fact[]; cautions?: Caution[]; noAllergy: string }) {
  const [s, act, pending] = useActionState<IntakeState, FormData>(saveAction, {});
  const id = useId();
  const prior = new Map(history.map((h) => [h.kind, h]));
  const current = new Map(draft.facts.map((f) => [f.kind, f]));
  const [none, setNone] = useState(current.get("allergy")?.value === noAllergy);
  // A history fact starts as "same" when it was reviewed so in the draft, else when nothing new was entered.
  const [same, setSame] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(FACT_ORDER.map((k) => [k, prior.has(k) && !current.has(k) && (draft.reviewedPrior.includes(prior.get(k)!.id) || draft.facts.length === 0)])));
  return (
    <form action={act} aria-label="Intake pasien" className="grid min-w-0 gap-5">
      <ContextFields ctx={ctx} />
      <Key key={`k${s.n ?? 0}`} /><Key key={`s${s.n ?? 0}`} name="send_key" />
      <input type="hidden" name="visit" value={visit} />
      <input type="hidden" name="intake" value={intake} />
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-c`} className="font-semibold">Keluhan utama</label>
        <textarea id={`${id}-c`} name="complaint" rows={3} maxLength={1000} defaultValue={draft.complaint ?? ""} placeholder="Tulis keluhan utama dengan kata-kata pasien" className={`${input} py-3`} />
        <p className={hintCls}>Tulis dengan kata-kata pasien. Bukan diagnosis.</p>
      </div>
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Riwayat dan kondisi</legend>
        {FACT_ORDER.map((kind) => {
          const h = prior.get(kind);
          const isSame = !!same[kind];
          return (
            <div key={kind} role="group" aria-label={FACT_LABEL[kind]} className={`grid min-w-0 gap-1.5 rounded-[var(--radius-field)] p-3 ${kind === "allergy" ? "bg-[var(--warning-soft)]" : "bg-[var(--surface-2)]"}`}>
              <label htmlFor={`${id}-${kind}`} className="font-semibold">{FACT_LABEL[kind]}</label>
              {h && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {kind === "allergy" && cautions.length > 0 ? (
                    <div className="grid w-full min-w-0 gap-1">
                      {!cautions.some((c) => c.value.toLowerCase() === h.value.toLowerCase()) && (
                        <span className="min-w-0 [overflow-wrap:anywhere]"><span className={hintCls}>Kunjungan lalu:</span> {h.value}</span>
                      )}
                      <span className={hintCls}>{`Alergi tercatat dari kunjungan sebelumnya (${cautions.length}):`}</span>
                      <ul aria-label="Alergi tercatat dari kunjungan sebelumnya" className="m-0 grid min-w-0 list-disc gap-0.5 pl-5">
                        {cautions.map((c) => <li key={c.factId} className="[overflow-wrap:anywhere]">{c.value}</li>)}
                      </ul>
                    </div>
                  ) : (
                    <span className="min-w-0 [overflow-wrap:anywhere]"><span className={hintCls}>Kunjungan lalu:</span> {h.value}</span>
                  )}
                  <label className="flex min-h-[44px] items-center gap-2">
                    <input type="checkbox" className="size-5" checked={isSame} onChange={(e) => setSame((x) => ({ ...x, [kind]: e.target.checked }))} />
                    Sama seperti kunjungan lalu
                  </label>
                  {isSame && <input type="hidden" name={`same_${kind}`} value={h.id} />}
                </div>
              )}
              {!isSame && kind === "allergy" && (
                <label className="flex min-h-[44px] items-center gap-2">
                  <input type="checkbox" name="no_allergy" value="1" className="size-5" checked={none} onChange={(e) => setNone(e.target.checked)} />
                  Tidak ada alergi (pasien menyatakan)
                </label>
              )}
              {!isSame && !(kind === "allergy" && none) && (
                <input id={`${id}-${kind}`} name={`fact_${kind}`} maxLength={500} defaultValue={current.get(kind)?.value === noAllergy ? "" : current.get(kind)?.value ?? ""} className={input}
                  placeholder={h ? "Tulis yang berubah" : kind === "allergy" ? "Tulis alergi (obat, makanan, bahan) bila ada" : "Kosongkan bila tidak ada"} />
              )}
            </div>
          );
        })}
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Observasi Kulit</legend>
        <p className={hintCls}>Pilih yang terlihat. Tanpa nilai, skor atau tipe kulit; dokter yang menilai.</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {CHIP_ORDER.map((c) => (
            <label key={c} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:text-accent-foreground">
              <input type="checkbox" name="chip" value={c} defaultChecked={draft.chips.includes(c)} className="size-4 accent-primary" />
              {CHIP_LABEL[c]}
            </label>
          ))}
        </div>
        <label htmlFor={`${id}-n`} className="text-sm font-medium text-foreground">Catatan observasi</label>
        <textarea id={`${id}-n`} name="note" rows={2} maxLength={1000} defaultValue={draft.note ?? ""} placeholder="Tambahkan catatan observasi (opsional)" className={`${input} py-2`} />
      </fieldset>
      <Notice s={s} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" name="intent" value="send" aria-disabled={pending}>{pending ? "Mengirim…" : "Kirim ke Dokter"}</Button>
        <Button type="submit" name="intent" value="save" variant="outline" aria-disabled={pending}>Simpan Draf</Button>
      </div>
    </form>
  );
}

// Diskusi Pilihan → Konfirmasi (C-01, 17:120–121): the plan items with live prices, chosen by toggle with a quantity;
// "Konfirmasi & Kirim ke Kasir" records the selection once, so it asks first, naming the item count and, when every chosen
// line has a price and a whole quantity, the estimated total (integer rupiah; the bill is made at the Kasir). No signature pad:
// the beauty-clinic minimum (HYG-AUDIT-42). Packages are bought at the Kasir (not selectable here).
const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
type Row = { id: string; qty: number | string; unit_price?: number | null };
export function selectionQuestion(rows: Row[], f: FormData): string | null {
  const chosen = new Set(f.getAll("item").map(String));
  let total: number | null = 0;
  let n = 0;
  for (const r of rows) {
    if (!chosen.has(r.id)) continue;
    n += 1;
    const typed = String(f.get(`qty_${r.id}`) ?? "").trim();
    const parsed = typed === "" ? String(r.qty) : parseQtyId(typed); // round 4: the app's one quantity rule
    const q = parsed === null ? NaN : Number(parsed);
    total = total !== null && r.unit_price != null && Number.isSafeInteger(q) ? total + r.unit_price * q : null;
  }
  if (n === 0) return null; // nothing chosen: no question; the press posts and the server says "Pilih minimal satu item…"
  return `Konfirmasi ${n} item${total !== null ? ` senilai perkiraan ${rp(total)}` : ""} dan kirim ke Kasir? Pilihan hanya dapat dikonfirmasi sekali per kunjungan.`;
}
export function SelectionForm({ ctx, visit, plans }: { ctx: RenderedContext; visit: string; plans: Plan[] }) {
  const [s, act, pending] = useActionState<IntakeState, FormData>(confirmAction, {});
  const id = useId();
  const rows = plans.flatMap((p) => p.items.map((i) => ({ plan: p.title, ...i })));
  return (
    <form action={act} key={`c${s.n ?? 0}`} aria-label="Konfirmasi pilihan pasien" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => {
          const selectable = r.kind === "service" || r.kind === "product";
          return (
            <li key={r.id} className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center">
              <label className="flex min-h-[44px] min-w-0 items-center gap-2">
                <input type="checkbox" name="item" value={r.id} defaultChecked={selectable} disabled={!selectable} className="size-5 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{r.name}</span>
                  <span className={`block ${hintCls}`}>{`${r.plan} · tahap ${r.stage}${r.unit_price != null ? ` · ${rp(r.unit_price)} / satuan` : ""}${selectable ? "" : " · paket dibeli di Kasir"}`}</span>
                </span>
              </label>
              {selectable && (
                <div className="grid min-w-0 content-start gap-1">
                  <label htmlFor={`${id}-${r.id}`} className={hintCls}>Jumlah</label>
                  <FormInput id={`${id}-${r.id}`} name={`qty_${r.id}`} lock="none" inputMode="decimal" maxLength={13} defaultValue={formatQtyId(r.qty)} className="tabular-nums" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <Notice s={s} />
      <ConfirmSubmit label="Konfirmasi & Kirim ke Kasir" variant="default" pending={pending} ask={(f) => selectionQuestion(rows, f)} />
    </form>
  );
}

// BC Pendamping (HYG-AUDIT-42; K17/K19 commission): per active plan, who guides it. None → "Saya BC Pendamping" (applies at once). Another
// BC → named, no form (a replacement is an attribution_correction a BC may not request, 0022): the BC asks the manager, who replaces it
// from Profil Pasien (HYG-AUDIT-44); a pending replacement → its state. Kept
// mounted per plan so the answer stays visible after the page re-renders; the key rotates on a known answer, stays on an unknown outcome.
export function GuidingForm({ ctx, visit, plan }: { ctx: RenderedContext; visit: string; plan: GuidingPlan }) {
  const [s, act, pending] = useActionState<IntakeState, FormData>(guidingAction, {});
  const { active, pending: waiting } = plan;
  return (
    <div className="grid min-w-0 gap-2 rounded-[var(--radius-field)] bg-[var(--surface-2)] p-3">
      <span className="font-semibold [overflow-wrap:anywhere]">{plan.title}</span>
      <p className="m-0 text-sm [overflow-wrap:anywhere]">
        {active ? `BC Pendamping: ${active.mine ? "Anda" : active.name}` : "Belum ada BC Pendamping."}
      </p>
      {waiting && <p className="m-0 text-sm [overflow-wrap:anywhere]"><strong>Menunggu persetujuan:</strong> {`penggantian ke ${waiting.mine ? "Anda" : waiting.name}`}</p>}
      {active && !waiting && <p className={hintCls}>Bila BC Pendamping perlu diganti, minta manajer cabang. Manajer mengajukannya dari Profil Pasien › BC Pendamping.</p>}
      <Notice s={s} />
      {!active && !waiting && (
        <form action={act} key={`g${s.n ?? 0}`} aria-label={`BC Pendamping ${plan.title}`} className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="plan" value={plan.plan_id} />
          <Button type="submit" variant="secondary" aria-disabled={pending} className="justify-self-start">{pending ? "Mengirim…" : "Saya BC Pendamping"}</Button>
        </form>
      )}
    </div>
  );
}
