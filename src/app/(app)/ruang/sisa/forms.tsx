"use client";
// Sisa Bahan form (PLAN rank 25): one submit. Per material Kembalikan (with its condition), Buang (one reason for all of those) or Belum, the
// quantity filled in with what is left. With more than one material "Semua bahan" sets them all, so the usual case takes no more presses. The values live in state: a refusal keeps the form (n unchanged) and React's form reset after an action must not undo what was typed. The form
// stays mounted when nothing is left, so the answer to the last entry still shows.
import { useActionState, useId, useState } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { Key } from "../../../../components/ui/form-key";
import { FormNotice } from "../../../../components/ui/form-notice";
import { FormInput } from "../../../../components/ui/form-input";
import { FormSegmented } from "../../../../components/ui/form-segmented";
import { FormSelect } from "../../../../components/ui/form-select";
import { FIELD_INPUT_CLINICAL, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { SubmitButton } from "../../../../components/ui/submit-button";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { formatQtyId } from "../../../../modules/import/sheet";
import { ConfirmSubmit } from "../../kasir/confirm";
import { Section } from "../../pemeriksaan/section";
import { CLINICAL_CONTROL } from "../labels";
import { leftoverAction, type LeftoverFormState } from "./actions";
import { amount, CONDITION_LABEL, CONDITION_NOTE, day, discardQuestion } from "./labels";

export type LeftoverLine = { item: string; name: string; unit: string; left: number; vial: number | null; batches: { id: string; no: string; expiry: string; free: number }[] };
type To = "later" | "return" | "waste";
type Condition = keyof typeof CONDITION_LABEL;
const hint = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const WHERE = [{ value: "return", label: "Kembalikan" }, { value: "waste", label: "Buang" }, { value: "later", label: "Belum" }];
const WHERE_NOTE: Record<To, string> = {
  return: "Apoteker memeriksa, lalu menerimanya ke stok atau membuangnya. Pilih kondisinya.",
  waste: "Untuk sisa vial terbuka, tumpah, atau kotor. Stok langsung berkurang.",
  later: "Tetap di ruang. Bisa dicatat nanti.",
};
const CONDITIONS = Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }));
/** The one value all of them share, or "" (no segment pressed). */
const shared = <T extends string>(all: T[]): T | "" => (all.length > 0 && all.every((x) => x === all[0]) ? all[0] : "");

export function LeftoverForm({ ctx, request, lines, done }: { ctx: RenderedContext; request: string; lines: LeftoverLine[]; done: string | null }) {
  const [s, act, pending] = useActionState<LeftoverFormState, FormData>(leftoverAction, {});
  return (
    <Section id="catat" title="Catat sisa" description={lines.length > 0 ? "Pilih mau diapakan, lalu periksa jumlahnya. Semua pilihan dikirim sekaligus." : undefined}>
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

function Fields({ ctx, request, lines, s, pending }: { ctx: RenderedContext; request: string; lines: LeftoverLine[]; s: LeftoverFormState; pending: boolean }) {
  const [to, setTo] = useState<Record<string, To>>({});
  const [condition, setCondition] = useState<Record<string, Condition>>({});
  const [reason, setReason] = useState("");
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((l) => [l.item, formatQtyId(l.left)])));
  const [batch, setBatch] = useState<Record<string, string>>({});
  const id = useId();
  const where = (l: LeftoverLine): To => to[l.item] ?? "later";
  const back = lines.filter((l) => where(l) === "return");
  const waste = lines.filter((l) => where(l) === "waste");
  const setAll = <T,>(ls: LeftoverLine[], v: T) => Object.fromEntries(ls.map((l) => [l.item, v]));
  // Discarding takes the material out of stock at once: it asks first, naming what is discarded and what goes back (UI-5). With something
  // missing it asks nothing: the field or the server's refusal says what.
  const ask = (f: FormData) => {
    const asked = (l: LeftoverLine) => ({ name: l.name, unit: l.unit, typed: String(f.get(`q:${l.item}`) ?? ""), condition: condition[l.item] });
    return discardQuestion(waste.map(asked), back.map(asked));
  };
  return (
    <div className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} /><Key key={s.n ?? 0} /><input type="hidden" name="request" value={request} />
      {lines.length > 1 && (
        <div role="group" aria-labelledby={`${id}-all`} className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
          <p id={`${id}-all`} className={`${FIELD_LABEL} m-0`}>Semua bahan</p>
          <FormSegmented aria-label="Semua bahan diapakan" clinical value={shared(lines.map(where))} options={WHERE} onValueChange={(v) => setTo(setAll(lines, v as To))} />
          {back.length > 0 && <FormSegmented aria-label="Kondisi semua yang dikembalikan" clinical value={shared(back.map((l) => condition[l.item] ?? ""))} options={CONDITIONS} onValueChange={(v) => setCondition({ ...condition, ...setAll(back, v as Condition) })} />}
        </div>
      )}
      <ul className="m-0 grid min-w-0 list-none gap-0 p-0">
        {lines.map((l) => {
          const w = where(l);
          const c = condition[l.item];
          return (
            <li key={l.item} className="@container min-w-0 border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0">
              <div role="group" aria-labelledby={`${id}-n-${l.item}`} className="grid min-w-0 gap-2">
                <div className="grid min-w-0 gap-2 @min-[34em]:grid-cols-2 @min-[34em]:items-center">
                  <div className="grid min-w-0">
                    <p id={`${id}-n-${l.item}`} className={`${FIELD_LABEL} m-0 [overflow-wrap:anywhere]`}>{l.name}</p>
                    <span className={hint}>{`Sisa ${amount(l.left, l.unit)}${l.vial ? `, isi vial ${amount(l.vial, l.unit)}` : ""}`}</span>
                  </div>
                  <FormSegmented name={`t:${l.item}`} aria-label={`${l.name} diapakan`} aria-describedby={`${id}-h-${l.item}`} clinical value={w} options={WHERE} onValueChange={(v) => setTo({ ...to, [l.item]: v as To })} />
                </div>
                {w === "return" && <FormSegmented name={`c:${l.item}`} aria-label={`Kondisi ${l.name}`} aria-describedby={`${id}-h-${l.item}`} required clinical value={c ?? ""} options={CONDITIONS} onValueChange={(v) => setCondition({ ...condition, [l.item]: v as Condition })} />}
                <p id={`${id}-h-${l.item}`} className={hint}>{w === "return" && c ? CONDITION_NOTE[c] : WHERE_NOTE[w]}</p>
                {w !== "later" && (
                  <div className="grid min-w-0 gap-2 @min-[34em]:grid-cols-[9rem_minmax(0,1fr)] @min-[34em]:items-center">
                    <FormInput aria-label={`Jumlah ${l.name}`} lock="none" inputMode="decimal" name={`q:${l.item}`} value={qty[l.item] ?? ""} onChange={(e) => setQty({ ...qty, [l.item]: e.target.value })} aria-invalid={s.fields?.[`q:${l.item}`] ? true : undefined} className={FIELD_INPUT_CLINICAL} />
                    {l.batches.length > 1
                      ? (
                        <FormSelect name={`b:${l.item}`} aria-label={`Batch ${l.name}`} value={batch[l.item] ?? ""} onValueChange={(v) => setBatch({ ...batch, [l.item]: v })} clinical>
                          <option value="">Batch: kedaluwarsa terdekat dulu</option>
                          {l.batches.map((b) => <option key={b.id} value={b.id}>{`Batch ${b.no}, sisa ${amount(b.free, l.unit)}, kedaluwarsa ${day(b.expiry)}`}</option>)}
                        </FormSelect>
                      )
                      : (
                        <p className={hint}>
                          <input type="hidden" name={`b:${l.item}`} value={l.batches[0].id} />{`Batch ${l.batches[0].no}, kedaluwarsa ${day(l.batches[0].expiry)}`}
                        </p>
                      )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {waste.length > 0 && (
        <div className="grid min-w-0 content-start gap-1">
          <label htmlFor={`${id}-r`} className={FIELD_LABEL}>Alasan dibuang</label>
          <input id={`${id}-r`} name="reason" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Contoh: sisa vial terbuka" className={FIELD_INPUT_CLINICAL} />
          {waste.length > 1 && <p className={hint}>Satu alasan untuk semua bahan yang dibuang.</p>}
        </div>
      )}
      {/* Beside the button: above the form it would be out of view on a phone. */}
      {s.error && <FormNotice answer={s} />}
      {waste.length > 0
        ? <div className="grid min-w-0 border-t border-border pt-4 [&>button]:justify-self-end [&_button]:min-h-[var(--target-clinical)]"><ConfirmSubmit label={back.length > 0 ? "Catat Sisa" : "Catat Dibuang"} ask={ask} pending={pending} /></div>
        : (
          <SubmitButton size="lg" pendingLabel="Mengirim…" className={`${CLINICAL_CONTROL} justify-self-end sm:w-auto`}>Kirim ke Apoteker</SubmitButton>
        )}
    </div>
  );
}
