"use client";
// Sisa Bahan form (PLAN rank 25): return to the pharmacist or discard in the room, the quantity per material filled in with what is left. The
// values live in state: a refusal keeps the form (n unchanged) and React's form reset after an action must not undo what was typed. The form
// stays mounted when nothing is left, so the answer to the last entry still shows.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { formatQtyId } from "../../../../modules/import/sheet";
import { ConfirmSubmit } from "../../kasir/confirm";
import { Section } from "../../pemeriksaan/section";
import { CLINICAL_CONTROL } from "../labels";
import { leftoverAction, type LeftoverFormState } from "./actions";
import { amount, CONDITION_LABEL, CONDITION_NOTE, day } from "./labels";

export type LeftoverLine = { item: string; name: string; unit: string; left: number; vial: number | null; batches: { id: string; no: string; expiry: string; free: number }[] };
type To = "return" | "waste";
type Condition = keyof typeof CONDITION_LABEL;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const option = (on: boolean) => `grid min-h-[64px] min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 rounded-md border px-4 py-2.5 transition-colors ${on ? "border-primary bg-tint-select" : "border-border bg-background hover:bg-accent"}`;

function Choice({ name, value, on, title, note, pick }: { name: string; value: string; on: boolean; title: string; note: string; pick: () => void }) {
  return (
    <label className={option(on)}>
      <input type="radio" name={name} value={value} defaultChecked={on} onChange={pick} className="row-span-2 size-5 accent-primary" />
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className={hint}>{note}</span>
    </label>
  );
}

export function LeftoverForm({ ctx, request, lines, done }: { ctx: RenderedContext; request: string; lines: LeftoverLine[]; done: string | null }) {
  const [s, act, pending] = useActionState<LeftoverFormState, FormData>(leftoverAction, {});
  return (
    <Section id="catat" title="Catat sisa" description={lines.length > 0 ? "Pilih mau diapakan, lalu periksa jumlahnya." : undefined}>
      {(s.ok || lines.length === 0) && <FormNotice answer={s} />}
      {lines.length === 0
        ? <p className="m-0 text-sm text-muted-foreground">{done}</p>
        : (
          <form action={act} aria-label="Catat sisa bahan" className="min-w-0">
            <Fields key={s.saved ?? 0} ctx={ctx} request={request} lines={lines} s={s} pending={pending} />
          </form>
        )}
    </Section>
  );
}

// The idempotency key: a new one after each known answer, while the fields keep what a refusal left in them.
function KeyField() {
  const [key] = useState(() => crypto.randomUUID());
  return <input type="hidden" name="key" value={key} />;
}

function Fields({ ctx, request, lines, s, pending }: { ctx: RenderedContext; request: string; lines: LeftoverLine[]; s: LeftoverFormState; pending: boolean }) {
  const [to, setTo] = useState<To | "">("");
  const [condition, setCondition] = useState<Condition | "">("");
  const [reason, setReason] = useState("");
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.item, formatQtyId(l.left)])));
  const [batch, setBatch] = useState<Record<string, string>>({});
  const id = useId();
  // Discarding takes the material out of stock at once: it asks first, naming what (UI-5). Nothing filled in: the server's refusal says so.
  const ask = (f: FormData) => {
    const what = lines.flatMap((l) => { const q = String(f.get(`q:${l.item}`) ?? "").trim(); return q && q !== "0" ? [`${l.name} ${q} ${l.unit}`] : []; });
    return what.length ? `Buang ${what.join(", ")}? Stok berkurang dan tidak dapat dikembalikan.` : null;
  };
  return (
    <div className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><KeyField key={s.n ?? 0} /><input type="hidden" name="request" value={request} />
      <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0 @container">
        <legend className="mb-1 text-sm font-medium text-foreground">Sisa ini diapakan?</legend>
        <Choice name="to" value="return" on={to === "return"} title="Kembalikan ke apoteker" note="Apoteker memeriksa, lalu menerimanya ke stok atau membuangnya." pick={() => setTo("return")} />
        <Choice name="to" value="waste" on={to === "waste"} title="Buang di ruang" note="Untuk sisa vial terbuka, tumpah, atau kotor. Stok langsung berkurang." pick={() => setTo("waste")} />
      </fieldset>
      {to === "return" && (
        <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0 @container">
          <legend className="mb-1 text-sm font-medium text-foreground">Kondisi bahan</legend>
          {(Object.keys(CONDITION_LABEL) as Condition[]).map((c) => (
            <Choice key={c} name="condition" value={c} on={condition === c} title={CONDITION_LABEL[c]} note={CONDITION_NOTE[c]} pick={() => setCondition(c)} />
          ))}
        </fieldset>
      )}
      {to === "waste" && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan dibuang</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: sisa vial terbuka" className={FIELD_INPUT_CLINICAL} />
        </div>
      )}
      <div className="grid min-w-0 gap-3">
        <p className="m-0 text-sm font-medium">Jumlah</p>
        <p className={hint}>Sudah terisi sisa yang tercatat. Kosongkan bahan yang belum dicatat sekarang, atau yang kondisinya berbeda.</p>
        {lines.map((l) => (
          <div key={l.item} className="@container min-w-0">
            <div className="grid min-w-0 gap-2 @min-[34em]:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)] @min-[34em]:items-start">
              <div className="grid min-w-0 content-center @min-[34em]:min-h-[var(--target-clinical)]">
                <label htmlFor={`${id}-${l.item}`} className={`${FIELD_LABEL} [overflow-wrap:anywhere]`}>{l.name}</label>
                <span className={hint}>{`Sisa ${amount(l.left, l.unit)}${l.vial ? `, isi vial ${amount(l.vial, l.unit)}` : ""}`}</span>
              </div>
              <FormInput id={`${id}-${l.item}`} lock="none" inputMode="decimal" name={`q:${l.item}`} value={qty[l.item] ?? ""} onChange={(e) => setQty({ ...qty, [l.item]: e.target.value })} className={FIELD_INPUT_CLINICAL} />
              {l.batches.length > 1
                ? (
                  <FormSelect name={`b:${l.item}`} aria-label={`Batch ${l.name}`} value={batch[l.item] ?? ""} onValueChange={(v) => setBatch({ ...batch, [l.item]: v })} clinical>
                    <option value="">Batch: kedaluwarsa terdekat dulu</option>
                    {l.batches.map((b) => <option key={b.id} value={b.id}>{`Batch ${b.no}, sisa ${amount(b.free, l.unit)}, kedaluwarsa ${day(b.expiry)}`}</option>)}
                  </FormSelect>
                )
                : (
                  <p className={`${hint} self-center`}>
                    <input type="hidden" name={`b:${l.item}`} value={l.batches[0].id} />{`Batch ${l.batches[0].no}, kedaluwarsa ${day(l.batches[0].expiry)}`}
                  </p>
                )}
            </div>
          </div>
        ))}
      </div>
      {/* Beside the button: above the form it would be out of view on a phone. */}
      {s.error && <FormNotice answer={s} />}
      {to === "waste"
        ? <div className="grid min-w-0 border-t border-border pt-4 [&>button]:justify-self-end [&_button]:min-h-[var(--target-clinical)]"><ConfirmSubmit label="Catat Dibuang" ask={ask} pending={pending} /></div>
        : (
          <SubmitButton size="lg" pendingLabel="Mengirim…" className={`${CLINICAL_CONTROL} justify-self-end sm:w-auto`}>Kirim ke Apoteker</SubmitButton>
        )}
    </div>
  );
}
