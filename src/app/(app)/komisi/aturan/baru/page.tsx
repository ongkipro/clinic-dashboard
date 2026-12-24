// Siapkan Aturan Komisi (UX-16): the draft of a new rule, for who may prepare one (owner, finance); saved, it goes back to the list. Beside it the rules in force.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../../components/templates/form-page";
import { ListPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadRules } from "../../data";
import { CreateRuleForm } from "../../forms";
import { TYPE, value } from "../../labels";

export const metadata: Metadata = { title: "Siapkan Aturan Komisi — Clinic Dashboard" };
const TITLE = "Siapkan Aturan Komisi";
const BACK = { label: "Aturan Komisi", href: "/komisi/aturan" };

async function Body() {
  const d = await loadRules();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || (d.kind === "ok" && !d.d.can_prepare)) return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "penyusunan aturan komisi", roles: ["owner", "finance"], role: d.kind === "ok" ? d.d.role : d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "error", message: "Aturan komisi belum bisa dimuat.", retryHref: "/komisi/aturan/baru" }} />;
  const live = d.d.rules.flatMap((r) => r.versions.filter((v) => v.in_force).slice(0, 1).map((v) => ({ r, v })));
  return (
    <ListPage as="section" title={TITLE} subtitle="Aturan disimpan sebagai draf dan baru dipakai setelah Owner memberlakukannya." back={BACK} state={{ kind: "rows" }}>
      <CreateRuleForm ctx={d.ctx} staff={d.d.staff} items={d.items} lists={d.lists} side={(
        <FormSection stacked title="Aturan yang berlaku" description="Aturan khusus staf menggantikan aturan peran. Aturan item lebih kuat dari aturan kategori.">
          {live.length === 0 ? <p className="m-0 text-sm text-muted-foreground">Belum ada aturan yang berlaku.</p> : (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0 text-sm">
              {live.map(({ r, v }) => (
                <li key={r.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5 first:pt-0 last:pb-0">
                  <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]"><span className="font-medium">{r.name}</span><span className="text-xs text-muted-foreground">{TYPE[r.contribution_type]}</span></span>
                  <span className="ml-auto font-medium tabular-nums">{value(v)}</span>
                </li>
              ))}
            </ul>
          )}
        </FormSection>
      )} />
    </ListPage>
  );
}

export default function AturanBaruPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
