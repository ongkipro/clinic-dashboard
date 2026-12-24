"use client";
// Pendampingan forms (UX-7 step 1, PR-9; T-051). Every write form posts its rendered context (HYG-009 B2-1) and
// fresh idempotency keys (remounted after every answer: n). The intake form keeps its edits across the
// "Riwayat Singkat" disclosure (one form, not unmounted); one prominent action, "Kirim ke Dokter".
import { ClipboardPen } from "lucide-react";
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { Caution, Fact } from "../../../modules/clinical/intake/intake";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { Plan } from "../../../modules/clinical/exam/exam";
import { confirmAction, guidingAction, type IntakeState, openAction, saveAction } from "./actions";
import type { GuidingPlan } from "../../../modules/commission/commission";
import { type Asked, answerOf, ANSWERS, INTAKE_QUESTION, isNotKnown, YES } from "../pemeriksaan/safety";
import { PART } from "../pemeriksaan/section";
import { FormSegmented } from "../../../components/ui/form-segmented";
import { CHIP_LABEL, CHIP_ORDER, FACT_LABEL, FACT_ORDER, priorFact } from "./labels";
import { FIELD_INPUT, FIELD_LABEL, FIELD_TEXTAREA } from "../../../components/ui/form-styles";
import { FormInput } from "../../../components/ui/form-input";
import { ConfirmSubmit } from "../kasir/confirm";
import { formatQtyId, parseQtyId } from "../../../modules/import/sheet";
import { FormNotice } from "../../../components/ui/form-notice";

const input = FIELD_INPUT;
const hintCls = "m-0 text-xs text-muted-foreground";

// React resets a form after every action, a refusal included. That reset would empty what the BC typed and untick "Tidak ada alergi" while
// the state still says it is ticked, so the next press would send no allergy answer. The key fields carry the answer count instead of the form.
const keepTyped = (e: React.FormEvent) => e.preventDefault();

function Key({ name = "key" }: { name?: string }) {
  const [k] = useState(() => crypto.randomUUID());
  return <input type="hidden" name={name} value={k} />;
}

export function OpenIntake({ ctx, visit, label }: { ctx: RenderedContext; visit: string; label: string }) {
  const [s, act] = useActionState<IntakeState, FormData>(openAction, {});
  return (
    <form action={act} key={`o${s.n ?? 0}`} aria-label={`Mulai pendampingan ${label}`} className="grid gap-1">
      <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} />
      <SubmitButton className="max-md:w-full" pendingLabel="Membuka…"><ClipboardPen aria-hidden="true" />Mulai Pendampingan</SubmitButton>
      <FormNotice answer={s} />
    </form>
  );
}

type Draft = { complaint: string | null; facts: Fact[]; reviewedPrior: string[]; chips: string[]; note: string | null };

// `noAllergy`: the structured allergy value of the "Tidak ada alergi" choice (NO_ALLERGY, passed by the page).
// `cautions`: every un-cleared prior allergy (0149), shown with the allergy's "Kunjungan lalu" so the BC confirms "same"
// against all of them; "same" still names the latest allergy fact (intake_history), and adds no fact (0069).
// An allergy a doctor cleared since offers no "same": it would send the cleared allergy to the doctor again (exam_sheet, 0206) under a line
// that says there is none. The BC asks the patient (provisional, NOTES-fu-clinical).
export function IntakeForm({ ctx, visit, intake, draft, history, cautions = [], noAllergy, asked, male }: { ctx: RenderedContext; visit: string; intake: string; draft: Draft; history: Fact[]; cautions?: Caution[]; noAllergy: string; asked: Asked[]; male: boolean }) {
  const [s, act] = useActionState<IntakeState, FormData>(saveAction, {});
  const id = useId();
  const prior = new Map(history.map((h) => [h.kind, h]));
  const current = new Map(draft.facts.map((f) => [f.kind, f]));
  // Rule 126: the asked kinds need an explicit yes, no or not known before the intake is sent; the others stay free text, empty when there is nothing.
  const [answer, setAnswer] = useState<Partial<Record<string, string>>>(() => Object.fromEntries(asked.map((k) => [k, answerOf(k, current.get(k)?.value)])));
  const kinds = [...FACT_ORDER.filter((k) => k !== "pregnancy" || !male || current.has(k) || prior.has(k)), ...(asked.includes("change") ? ["change" as const] : [])];
  const clearedAllergy = (h: Fact) => h.kind === "allergy" && h.value !== noAllergy && priorFact(h).text === noAllergy;
  // No "same" for a cleared allergy, nor for an answer that was not known. What rule 126 asks is asked at every visit: "same" is offered, never ticked ahead.
  const noSame = (h: Fact) => clearedAllergy(h) || isNotKnown(priorFact(h).text);
  const askAgain = (k: string) => asked.includes(k as Asked);
  // A history fact starts as "same" when it was reviewed so in the draft, else when nothing new was entered.
  const [same, setSame] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(FACT_ORDER.map((k) => [k, prior.has(k) && !noSame(prior.get(k)!) && !current.has(k) && (draft.reviewedPrior.includes(prior.get(k)!.id) || draft.facts.length === 0 && !askAgain(k))])));
  return (
    <form action={act} onReset={keepTyped} aria-label="Intake pasien" className="@container grid min-w-0 gap-5">
      <ContextFields ctx={ctx} />
      <Key key={`k${s.n ?? 0}`} /><Key key={`s${s.n ?? 0}`} name="send_key" />
      <input type="hidden" name="visit" value={visit} />
      <input type="hidden" name="intake" value={intake} />
      <div className="grid min-w-0 content-start gap-1.5">
        <label htmlFor={`${id}-c`} className={FIELD_LABEL}>Keluhan utama</label>
        <textarea id={`${id}-c`} name="complaint" rows={3} maxLength={1000} defaultValue={draft.complaint ?? ""} placeholder="Tulis keluhan utama dengan kata-kata pasien" className={FIELD_TEXTAREA} />
        <p className={hintCls}>Tulis dengan kata-kata pasien. Bukan diagnosis.</p>
      </div>
      <fieldset className="m-0 grid min-w-0 border-0 p-0">
        <legend className="mb-2 text-sm font-semibold text-foreground">Riwayat dan kondisi</legend>
        {kinds.map((kind) => {
          const h = kind === "change" ? undefined : prior.get(kind); // what changed is asked anew at every visit
          const question = asked.includes(kind as Asked) ? INTAKE_QUESTION[kind as Asked] : null;
          const isSame = !!same[kind];
          const now = h && priorFact(h);
          const cleared = !!h && clearedAllergy(h);
          const corrected = now?.corrected ? <span className={hintCls}> · {now.mark}</span> : null;
          return (
            <div key={kind} role="group" aria-label={FACT_LABEL[kind]} className={`grid min-w-0 gap-x-4 gap-y-1.5 p-3 @min-[40rem]:grid-cols-[11rem_minmax(0,1fr)] @min-[40rem]:[&>:not(:first-child)]:col-start-2 ${kind === "allergy" ? "rounded-md border border-warning/40 bg-warning-soft" : "border-b border-border last:border-b-0"}`}>
              {question ? <span id={`${id}-${kind}-q`} className={FIELD_LABEL}>{question.ask}</span> : <label htmlFor={`${id}-${kind}`} className={FIELD_LABEL}>{FACT_LABEL[kind]}</label>}
              {h && now && (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  {kind === "allergy" && cautions.length > 0 ? (
                    <div className="grid w-full min-w-0 gap-1">
                      {!cleared && !cautions.some((c) => c.value.toLowerCase() === now.text.toLowerCase()) && (
                        <span className="min-w-0 [overflow-wrap:anywhere]"><span className={hintCls}>Kunjungan lalu:</span> {now.text}{corrected}</span>
                      )}
                      <span className={hintCls}>{`Alergi tercatat dari kunjungan sebelumnya (${cautions.length}):`}</span>
                      <ul aria-label="Alergi tercatat dari kunjungan sebelumnya" className="m-0 grid min-w-0 list-disc gap-0.5 pl-5">
                        {cautions.map((c) => <li key={c.factId} className="[overflow-wrap:anywhere]">{c.value}{c.value.toLowerCase() === now.text.toLowerCase() && corrected}</li>)}
                      </ul>
                    </div>
                  ) : (
                    <span className="min-w-0 [overflow-wrap:anywhere]"><span className={hintCls}>Kunjungan lalu:</span> {now.text}{corrected}</span>
                  )}
                  {cleared ? <p className={hintCls}>Dokter sudah menghapus catatan alergi terakhir. Tanyakan lagi ke pasien.</p> : noSame(h) ? <p className={hintCls}>Dulu belum diketahui. Tanyakan lagi ke pasien.</p> : (
                    <label className="flex min-h-[44px] items-center gap-2">
                      <input type="checkbox" className="size-5" checked={isSame} onChange={(e) => setSame((x) => ({ ...x, [kind]: e.target.checked }))} />
                      Sama seperti kunjungan lalu
                    </label>
                  )}
                  {isSame && <input type="hidden" name={`same_${kind}`} value={h.id} />}
                </div>
              )}
              {!h && kind === "allergy" && cautions.length > 0 && <p className="m-0 text-sm [overflow-wrap:anywhere]"><strong>Alergi yang sudah tercatat:</strong> {cautions.map((c) => c.value).join(", ")}</p>}
              {!isSame && question && <FormSegmented name={`ans_${kind}`} value={answer[kind] ?? ""} onValueChange={(v) => setAnswer((x) => ({ ...x, [kind]: v }))} options={ANSWERS} allowEmpty aria-labelledby={`${id}-${kind}-q`} />}
              {!isSame && question && answer[kind] === "yes" && (
                <input id={`${id}-${kind}`} name={`fact_${kind}`} maxLength={500} aria-label={FACT_LABEL[kind]} className={input} placeholder={question.detail}
                  defaultValue={answerOf(kind as Asked, current.get(kind)?.value) === "yes" && current.get(kind)!.value !== YES ? current.get(kind)!.value : ""} />
              )}
              {!isSame && !question && (
                <input id={`${id}-${kind}`} name={`fact_${kind}`} maxLength={500} defaultValue={current.get(kind)?.value ?? ""} className={input}
                  placeholder={h && !cleared ? "Tulis yang berubah" : "Kosongkan bila tidak ada"} />
              )}
              {!isSame && kind === "pregnancy" && answer[kind] === "yes" && <p role="note" className="m-0 text-sm text-warning">Tanyakan ke dokter dulu sebelum menyarankan perawatan.</p>}
            </div>
          );
        })}
      </fieldset>
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <legend className="mb-1 text-sm font-semibold text-foreground">Observasi Kulit</legend>
        <p className={hintCls}>Pilih yang terlihat. Tanpa nilai, skor atau tipe kulit; dokter yang menilai.</p>
        <div className="flex min-w-0 flex-wrap gap-2">
          {CHIP_ORDER.map((c) => (
            <label key={c} className="inline-flex min-h-[var(--target)] cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-foreground shadow-xs transition-colors hover:bg-accent has-[:checked]:border-primary has-[:checked]:bg-tint-select has-[:checked]:text-tint-ink">
              <input type="checkbox" name="chip" value={c} defaultChecked={draft.chips.includes(c)} className="size-4 accent-primary" />
              {CHIP_LABEL[c]}
            </label>
          ))}
        </div>
        <label htmlFor={`${id}-n`} className="text-sm font-medium text-foreground">Catatan observasi</label>
        <textarea id={`${id}-n`} name="note" rows={2} maxLength={1000} defaultValue={draft.note ?? ""} placeholder="Tambahkan catatan observasi (opsional)" className={FIELD_TEXTAREA} />
      </fieldset>
      <FormNotice answer={s} />
      {/* Drawn from the right, so the main button ends the row; it stays the first in the document, the one Enter presses. */}
      <div className="flex min-w-0 flex-row-reverse flex-wrap gap-2 border-t border-border pt-4 max-md:*:flex-auto">
        <SubmitButton name="intent" value="send" pendingLabel="Mengirim…">Kirim ke Dokter</SubmitButton>
        <SubmitButton name="intent" value="save" variant="outline">Simpan Draf</SubmitButton>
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
    if (q <= 0) return null; // no question about a choice of nothing: the server names the field
    total = total !== null && r.unit_price != null && Number.isSafeInteger(q) ? total + r.unit_price * q : null;
  }
  if (n === 0) return null; // nothing chosen: no question; the press posts and the server says "Pilih minimal satu item…"
  return `Konfirmasi ${n} item${total !== null ? ` senilai perkiraan ${rp(total)}` : ""} dan kirim ke Kasir? Pilihan hanya dapat dikonfirmasi sekali per kunjungan.`;
}
// A package is marked under the list (choices.tsx), so only services and products are rows here. sessions (N01): the reserved package sessions of the
// visit; that many rows of the service, one unit each, are paid by them and cost nothing at the cashier. taken: the packages the patient takes and
// the cashier has not sold yet; the first unit of a service in one is paid by it (Kasir sells the package first, kasir/package-use.ts).
export function SelectionForm({ ctx, visit, plans, sessions = [], taken = [] }: { ctx: RenderedContext; visit: string; plans: Plan[]; sessions?: { service_item_id: string; count: number }[]; taken?: { name: string; services: string[] }[] }) {
  const [s, act, pending] = useActionState<IntakeState, FormData>(confirmAction, {});
  const id = useId();
  const left = new Map(sessions.map((x) => [x.service_item_id, x.count]));
  const byPackage = new Set<string>();
  const rows = plans.flatMap((p) => p.items.filter((i) => i.kind !== "package").map((i) => {
    const session = !i.refused && !i.held && i.kind === "service" && Number(i.qty) === 1 && (left.get(i.item_id) ?? 0) > 0;
    if (session) left.set(i.item_id, left.get(i.item_id)! - 1);
    const inPackage = !session && !i.refused && !i.held && i.kind === "service" && Number(i.qty) === 1 && !byPackage.has(i.item_id) ? taken.find((x) => x.services.includes(i.item_id))?.name : undefined;
    if (inPackage) byPackage.add(i.item_id);
    return { plan: p.title, ...i, unit_price: session || inPackage ? 0 : i.unit_price, session, inPackage };
  }));
  return (
    <form action={act} onReset={keepTyped} aria-label="Konfirmasi pilihan pasien" className="grid min-w-0 gap-3">
      <ContextFields ctx={ctx} /><Key key={`c${s.n ?? 0}`} /><input type="hidden" name="visit" value={visit} />
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {rows.map((r) => {
          const selectable = !r.refused && !r.held && !r.rx && (r.kind === "service" || r.kind === "product"); // refused in writing (0248)
          return (
            <li key={r.id} className="grid min-w-0 gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_8rem] sm:items-center">
              <label className="flex min-h-[44px] min-w-0 items-center gap-2">
                <input type="checkbox" name="item" value={r.id} defaultChecked={selectable} disabled={!selectable} className="size-5 shrink-0" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{r.name}</span>
                  <span className={`block ${hintCls}`}>{`${r.plan} · tahap ${r.stage}${r.refused ? " · ditolak pasien" : r.held ? " · ditahan dokter" : r.rx ? " · lewat resep dokter, tidak dipilih di sini" : r.session ? " · memakai sesi paket" : r.inPackage ? ` · termasuk ${r.inPackage}, tidak dibayar lagi` : r.unit_price != null ? ` · ${rp(r.unit_price)} / satuan` : ""}`}</span>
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
      <FormNotice answer={s} />
      <ConfirmSubmit label="Konfirmasi & Kirim ke Kasir" variant="default" pending={pending} ask={(f) => selectionQuestion(rows, f)} />
    </form>
  );
}

// BC Pembimbing (HYG-AUDIT-42; K17/K19 commission): per active plan, who guides it. None → "Saya BC Pembimbing" (applies at once). Another
// BC → named, no form (a replacement is an attribution_correction a BC may not request, 0022): the BC asks the manager, who replaces it
// from Profil Pasien (HYG-AUDIT-44); a pending replacement → its state. Kept
// mounted per plan so the answer stays visible after the page re-renders; the key rotates on a known answer, stays on an unknown outcome.
export function GuidingForm({ ctx, visit, plan }: { ctx: RenderedContext; visit: string; plan: GuidingPlan }) {
  const [s, act] = useActionState<IntakeState, FormData>(guidingAction, {});
  const { active, pending: waiting } = plan;
  return (
    <div className={PART}>
      <span className="text-sm font-medium [overflow-wrap:anywhere]">{plan.title}</span>
      <p className="m-0 text-sm [overflow-wrap:anywhere]">
        {active ? `BC Pembimbing: ${active.mine ? "Anda" : active.name}` : "Belum ada BC Pembimbing."}
      </p>
      {waiting && <p className="m-0 text-sm [overflow-wrap:anywhere]"><strong>Menunggu persetujuan:</strong> {`penggantian ke ${waiting.mine ? "Anda" : waiting.name}`}</p>}
      {active && !waiting && <p className={hintCls}>Bila BC Pembimbing perlu diganti, minta manajer cabang. Manajer mengajukannya dari Profil Pasien › BC Pembimbing.</p>}
      <FormNotice answer={s} />
      {!active && !waiting && (
        <form action={act} key={`g${s.n ?? 0}`} aria-label={`BC Pembimbing ${plan.title}`} className="grid min-w-0 gap-2">
          <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="plan" value={plan.plan_id} />
          <SubmitButton variant="outline" className="justify-self-start" pendingLabel="Mengirim…">Saya BC Pembimbing</SubmitButton>
        </form>
      )}
    </div>
  );
}
