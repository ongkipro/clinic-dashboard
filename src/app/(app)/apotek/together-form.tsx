"use client";
// Serahkan Semua: one form to hand over all ready medicines of one patient in one transaction, with checks ticked per medicine.
// State lives outside the keyed form and checkboxes use defaultChecked (HYG-AUDIT-96), so a refusal keeps every tick.
import { type ReactNode, useState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { SubmitButton } from "../../../components/ui/submit-button";
import type { RenderedContext } from "../../../modules/org/context/context";
import { type Check, CHECKS } from "../../../modules/pharmacy/checks";
import type { Receiver } from "../../../modules/pharmacy/pharmacy";
import { handOverTogetherAction } from "./actions";
import { useSaid } from "./forms";
import { CHECK_LABEL, PLAIN_CHECK } from "./labels";
import { ReceiverFields, useTaker } from "./receiver";

export type TogetherFormItem = {
  id: string;
  title: string;
  signa: string | null;
  externalUse: boolean;
  batches: string | null;
  early: string | null;
  compounding: string | null;
  opened: string | null;
  storage: string | null;
  clash: ReactNode;
  needed: readonly Check[];
};

const hint = "m-0 text-xs text-muted-foreground";

export function HandOverAllForm({ ctx, items, parcel }: { ctx: RenderedContext; items: readonly TogetherFormItem[]; parcel?: Receiver | null }) {
  const [s, act] = useSaid(handOverTogetherAction);
  const [picked, setPicked] = useState<Record<string, boolean>>(() => Object.fromEntries(items.map((x) => [x.id, true])));
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const taker = useTaker(parcel);

  const chosen = items.filter((x) => picked[x.id] ?? true);
  const n = chosen.length;
  const openCheck = chosen.some((x) => x.needed.some((c) => !checked[`${x.id}:${c}`]));

  return (
    <form action={act} key={`h${s.n ?? 0}`} aria-label="Serahkan semua" className="grid min-w-0 gap-4">
      <ContextFields ctx={ctx} />
      <Key />
      <div className="grid min-w-0 divide-y divide-border">
        {items.map((x) => {
          const on = picked[x.id] ?? true;
          const four = x.needed.length < CHECKS.length;
          return (
            <fieldset key={x.id} className="m-0 grid min-w-0 gap-2 border-0 px-0 py-4 first:pt-0 last:pb-0">
              <legend className="mb-1 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{x.title}</legend>
              <label className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm font-medium">
                <input
                  type="checkbox"
                  name="dispensing"
                  value={x.id}
                  defaultChecked={on}
                  onChange={(e) => setPicked((cur) => ({ ...cur, [x.id]: e.target.checked }))}
                  className="size-5 shrink-0 accent-primary"
                />
                <span>Serahkan sekarang</span>
              </label>
              {x.signa && <p className="m-0 text-sm [overflow-wrap:anywhere]">{x.signa}</p>}
              {x.externalUse && <p className="m-0 text-sm font-medium text-primary">Etiket biru: obat luar, tidak untuk diminum</p>}
              {x.batches && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.batches}</p>}
              {x.early && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.early}</p>}
              {x.compounding && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{x.compounding}</p>}
              {x.opened && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{x.opened}</p>}
              {x.storage && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{x.storage}</p>}
              {x.clash}
              {on && (
                <>
                  <input type="hidden" name={`asked:${x.id}`} value={x.needed.join(" ")} />
                  <div className="grid min-w-0 gap-x-8 gap-y-0 @t5/page:grid-cols-2">
                    {x.needed.map((c) => {
                      const k = `${x.id}:${c}`;
                      return (
                        <label key={c} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 py-1 text-sm">
                          <input
                            type="checkbox"
                            name={`c:${x.id}:${c}`}
                            defaultChecked={!!checked[k]}
                            onChange={(e) => setChecked((cur) => ({ ...cur, [k]: e.target.checked }))}
                            className="size-5 shrink-0 accent-primary"
                          />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{(four && PLAIN_CHECK[c]) || CHECK_LABEL[c]}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </fieldset>
          );
        })}
      </div>
      <p className={hint}>Ada cek yang tidak bisa dicentang? Hapus centang Serahkan sekarang pada barang itu, lalu serahkan dari rinciannya.</p>
      <ReceiverFields {...taker} wrong={s.fields} />
      <FormNotice answer={s} />
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
        <SubmitButton size="lg" aria-disabled={n === 0 || openCheck} pendingLabel="Menyerahkan…" className="md:w-auto md:min-w-48">
          {`Serahkan ${n} Barang`}
        </SubmitButton>
      </div>
    </form>
  );
}
