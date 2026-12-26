"use client";
// Ubah Pilihan (CF-4, 0615): what the patient chose, on the page that sent it (Pendampingan, the doctor's sheet) and on Buat Tagihan, where she hears the price.
// A treatment is taken back or taken again as long as the choice has no bill. A product is marked "Tidak Diambil" at the cashier, in one place only.
import { useActionState } from "react";
import { ContextFields } from "../../../components/context-fields";
import { Key } from "../../../components/ui/form-key";
import { FormNotice } from "../../../components/ui/form-notice";
import { StatusBadge } from "../../../components/ui/status-badge";
import { SubmitButton } from "../../../components/ui/submit-button";
import { formatQtyId } from "../../../modules/import/sheet";
import type { RenderedContext } from "../../../modules/org/context/context";
import type { MadeChoice } from "../../../modules/pharmacy/choices";
import { changeItemAction, type ChoiceState } from "./choices-actions";

const rp = (n: number) => `Rp${new Intl.NumberFormat("id-ID").format(n)}`;
type Item = MadeChoice["items"][number];
const STATE: Partial<Record<Item["state"], string>> = { withdrawn: "Tidak jadi", dropped: "Tidak diambil", started: "Sudah dimulai" };

export function MadeChoices({ ctx, visit, made }: { ctx: RenderedContext; visit: string; made: MadeChoice }) {
  if (made.items.length === 0) return null;
  return (
    <ul aria-label="Pilihan pasien" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
      {made.items.map((i) => <Line key={i.id} ctx={ctx} visit={visit} item={i} open={made.fixed === null} />)}
    </ul>
  );
}

function Line({ ctx, visit, item: i, open }: { ctx: RenderedContext; visit: string; item: Item; open: boolean }) {
  const [s, act] = useActionState<ChoiceState, FormData>(changeItemAction, {});
  const off = i.state === "withdrawn";
  return (
    <li className="grid min-w-0 gap-2 py-2">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{`${i.name} × ${formatQtyId(i.quantity)}`}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{i.price === null ? "Harga belum ada" : `${rp(i.price)} / satuan`}</span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {STATE[i.state] && <StatusBadge tone="neutral">{STATE[i.state] ?? ""}</StatusBadge>}
          {open && i.kind === "service" && (off || i.state === "chosen") && (
            <form action={act} key={`w${s.n ?? 0}`} aria-label={`Pilihan ${i.name}`}>
              <ContextFields ctx={ctx} /><Key /><input type="hidden" name="visit" value={visit} /><input type="hidden" name="item" value={i.id} />
              <input type="hidden" name="take" value={off ? "1" : "0"} />
              <SubmitButton variant="outline" size="sm" pendingLabel="Menyimpan…">{off ? "Pilih Lagi" : "Tidak Jadi"}</SubmitButton>
            </form>
          )}
        </span>
      </div>
      <FormNotice answer={s} />
    </li>
  );
}
