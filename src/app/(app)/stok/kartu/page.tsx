// Stok ▸ Kartu (UX-11, 19 §2.9 Kartu Stok; Hybrid shadcn/ui Admin):
// Searchable FormCombobox item picker (replaces wrapped pill-pile) + bordered movement list.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { FormCombobox } from "../../../../components/ui/form-select";
import { LoadingList } from "../../../../components/ui/states";
import { loadCard } from "../data";
import { BranchChips, NotOkState, segments } from "../frame";
import { date, MOVE_LABEL, qty, REASON_LABEL, ROLE_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Kartu Stok — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadCard(typeof q.item === "string" ? q.item : undefined, typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Kartu Stok" />;
  const wide = !["manager", "pharmacist"].includes(d.stock.role);
  const p = d.pick;
  return (
    <div className="grid min-w-0 gap-4">
      <ListPage
        as="section"
        title={`Kartu Stok · ${d.branch.name}`}
        filters={segments("kartu", d.branch.id, wide)}
        state={d.items.length === 0 ? { kind: "empty", message: "Belum ada item di Master Item." } : { kind: "rows" }}
      >
        <div className="grid min-w-0 gap-4">
          <div className="flex min-w-0 flex-wrap items-end justify-between gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs">
            {d.items.length > 0 && (
              <form method="get" action="/stok/kartu" aria-label="Pilih item" className="flex min-w-0 flex-[1_1_18rem] flex-wrap items-end gap-2">
                {wide && <input type="hidden" name="cabang" value={d.branch.id} />}
                <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-medium text-foreground">
                  Item stok
                  <FormCombobox name="item" defaultValue={p?.id ?? ""} searchPlaceholder="Cari item stok…">
                    {d.items.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </FormCombobox>
                </label>
                <button type="submit" className={buttonVariants({ variant: "secondary", size: "default" })}>
                  Lihat Kartu
                </button>
              </form>
            )}
            {wide && <BranchChips path="/stok/kartu" branches={d.stock.branches} active={d.branch.id} extra={p ? `&item=${p.id}` : ""} />}
          </div>

          {!p || d.rows.length === 0 ? (
            <div role="status" className="rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs">
              Belum ada mutasi untuk item ini di cabang ini.
            </div>
          ) : (
            <div className="grid min-w-0 gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{p.name}</h2>
                <p className="m-0 tabular-nums text-sm text-muted-foreground">
                  {`Total ${qty(p.quantity, p.unit)} · layak ${qty(p.fit_quantity, p.unit)}`}
                </p>
              </div>
              <ul aria-label="Mutasi" className="m-0 grid min-w-0 list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
                {d.rows.map((m) => (
                  <li key={m.id} className="grid min-w-0 gap-1 px-4 py-3">
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                      <strong className="text-sm font-semibold text-foreground">{MOVE_LABEL[m.kind] ?? m.kind}</strong>
                      <span className="tabular-nums text-sm font-semibold text-foreground">
                        {`${m.quantity > 0 ? "+" : ""}${qty(m.quantity, p?.unit)} → ${qty(m.balance_after)}`}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {`Batch ${m.batch_no} · ED ${date(m.expiry)} · ${when(m.created_at)} · ${m.created_by_name ?? "—"} (${ROLE_LABEL[m.created_as] ?? m.created_as})${m.reason ? ` · ${REASON_LABEL[m.reason] ?? m.reason}` : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </ListPage>
    </div>
  );
}

export default function KartuPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
