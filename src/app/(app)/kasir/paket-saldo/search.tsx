"use client";
// Cari pasien on Paket & Saldo (HYG-AUDIT-106): a Server Action form, so the text never enters the address, also when it is sent before the page is ready.
import { Search } from "lucide-react";
import Link from "next/link";
import { useActionState, useId } from "react";
import { ContextFields } from "../../../../components/context-fields";
import { MORE_PATIENTS } from "../../../../components/patients/label";
import { WorkRow } from "../../../../components/templates/rows";
import { RowList } from "../../../../components/templates/templates";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { FIELD_INPUT, FIELD_LABEL } from "../../../../components/ui/form-styles";
import { RefusalAlert } from "../../../../components/ui/refusal-alert";
import type { RenderedContext } from "../../../../modules/org/context/context";
import { rp } from "../labels";
import { NoneYet } from "../split";
import { balanceSearchAction, type BalanceSearchState } from "./search-action";

export function BalanceSearch({ ctx }: { ctx: RenderedContext }) {
  const [s, act, pending] = useActionState<BalanceSearchState, FormData>(balanceSearchAction, {});
  const id = useId();
  return (
    <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 rounded-[var(--radius-group)] border border-border bg-card p-[16px] min-[1180px]:p-[24px]">
      <form action={act} aria-label="Cari pasien" className="grid min-w-0 gap-2">
        <ContextFields ctx={ctx} />
        <label htmlFor={id} className={FIELD_LABEL}>Cari pasien (nama atau No. RM)</label>
        <div className="grid min-w-0 gap-2 @[30rem]:grid-cols-[minmax(0,26rem)_auto] @[30rem]:justify-start">
          <input id={id} type="search" name="q" defaultValue={s.q ?? ""} maxLength={80} autoComplete="off" placeholder="Nama atau No. RM" className={FIELD_INPUT} />
          <Button type="submit" variant={s.hits?.length ? "outline" : "default"} aria-disabled={pending}><Search aria-hidden="true" /> {pending ? "Mencari…" : "Cari"}</Button>
        </div>
      </form>
      <RefusalAlert state={s} />
      {!s.hits && !s.error && <NoneYet message="Cari pasien dulu untuk membuka paket dan saldonya." />}
      {s.hits?.length === 0 && <NoneYet message="Tidak ada pasien yang cocok." />}
      {!!s.hits?.length && (
        <RowList label="Pasien">
          {s.hits.map((x) => {
            const href = `/kasir/paket-saldo/${x.id}`;
            const name = x.name ?? "Pasien";
            return (
              <WorkRow key={x.id} person name={name} href={href} detail={`${x.mrn} · Saldo ${rp(x.balance)} · ${x.active_packages} paket aktif`}
                next={<Link href={href} prefetch={false} aria-label={`Buka ${name}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Buka</Link>} />
            );
          })}
        </RowList>
      )}
      {s.more && <p className="m-0 text-xs text-muted-foreground">{MORE_PATIENTS}</p>}
    </div>
  );
}
