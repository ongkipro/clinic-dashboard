// Matriks Persetujuan (19:210, UX-26 ▸ Matriks; HYG-NAV-1): read-only view of who approves each approval type and the setting values in
// force that tune it (setting_value_at, tenant-bound). Owner and Admin Pusat (nav "O AP"); every other role gets the permission state.
// Changes happen in Pengaturan (Owner; Admin Pusat drafts), never here.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { SETTING_BY_KEY } from "../../../../modules/settings/registry";
import { settingValue } from "../../../../modules/settings/settings";
import { formatValue, type Value } from "../../../../modules/settings/spec";
import { FIXED_RULES, matrix, TYPE_FIELDS } from "./model";

export const metadata: Metadata = { title: "Matriks Persetujuan — Clinic Dashboard" };
const TITLE = "Matriks Persetujuan";
const READERS = ["owner", "admin_pusat"];
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok" || !READERS.includes(rc.active.context.actingRole)) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "matriks persetujuan" }} />;
  const rows = matrix();
  const keys = [...new Set(rows.map((r) => r.setting).filter((k): k is string => !!k))];
  const values = await withTenantContext(await appPool(), rc.active.context, async (db) =>
    Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await settingValue<Value>(db, k)] as const))));
  // The setting's own words, never its code: "Ambang selisih kas untuk eskalasi ke owner: Rp50.000"; for SET-43 only the
  // sub-fields that tune the row.
  const shown = (type: string, k: string) => {
    const def = SETTING_BY_KEY.get(k);
    if (!def || def.kind !== "value") return "";
    const v = values[k] ?? null;
    const only = TYPE_FIELDS[type];
    if (only && def.spec.t === "obj" && v && typeof v === "object" && !Array.isArray(v)) {
      return def.spec.f.filter((f) => only.includes(f.k)).map((f) => `${f.l}: ${formatValue(f.s, (v as Record<string, Value>)[f.k] ?? null)}`).join(" · ");
    }
    return `${def.label}: ${formatValue(def.spec, v)}`;
  };
  // Who decides follows the setting in force where the setting chooses it (SET-11 refund, SET-43 void), as piutang/data.ts does.
  const approvers = (type: string, fallback: string) => {
    if (type === "refund_exception") return values["SET-11"] === "owner_manager" ? "Owner, Manajer" : "Owner";
    if (type === "invoice_void") {
      const v = values["SET-43"] as Record<string, Value> | null;
      return v?.void === "owner" ? "Owner" : "Owner, Manajer (hanya di hari yang sama)";
    }
    return fallback;
  };
  return (
    <ListPage as="section" title={TITLE} state={{ kind: "rows" }}>
      <p className={muted}>Hanya lihat. Ambang dan pilihan diubah di <Link href="/pengaturan/uang" className="font-semibold text-[var(--tint)]">Pengaturan › Uang & Kasir</Link>.</p>
      {/* WCAG 1.4.10: the table only when the container holds 40 em of its own text (≈ 640 px at 100 %); enlarged text or a narrow container
          gets the stacked list, never a two-dimensional scroll (Panel 2, 2026-11-19). em in a container query follows the container's font. */}
      <div className="@container min-w-0">
      <div tabIndex={0} role="region" aria-label="Matriks persetujuan" className="hidden min-w-0 overflow-x-auto rounded-[var(--radius-group)] border border-border bg-card focus-visible:outline focus-visible:outline-3 focus-visible:outline-[var(--tint)] @min-[40em]:block shadow-xs">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">Jenis persetujuan, penyetuju dan pengaturan yang berlaku</caption>
          <thead><tr className="h-10 border-b border-border bg-muted/45 text-xs font-semibold text-muted-foreground">
            {["Jenis", "Penyetuju", "Pengaturan berlaku"].map((c) => <th key={c} scope="col" className="px-4 py-2 font-semibold">{c}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.type} data-type={r.type} className="border-b border-border transition-colors hover:bg-muted/35 last:border-b-0">
                <th scope="row" className="min-w-[12rem] px-4 py-2.5 font-semibold">{r.label}</th>
                <td className="min-w-[14rem] px-4 py-2.5">{approvers(r.type, r.approvers)}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{r.setting ? shown(r.type, r.setting) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label="Matriks persetujuan" className="m-0 grid list-none gap-0 rounded-[var(--radius-group)] border border-border bg-card p-0 @min-[40em]:hidden shadow-xs">
        {rows.map((r) => (
          <li key={r.type} className="grid min-w-0 gap-0.5 border-b border-[var(--separator)] px-4 py-3 last:border-b-0 [border-bottom-width:0.5px]">
            <span className="font-semibold">{r.label}</span>
            <span className="text-sm">{approvers(r.type, r.approvers)}</span>
            {r.setting && <span className={muted}>{shown(r.type, r.setting)}</span>}
          </li>
        ))}
      </ul>
      </div>
      <section aria-labelledby="aturan-tetap" className="grid min-w-0 gap-2">
        <h2 id="aturan-tetap" className="m-0 text-base font-semibold text-foreground">Aturan tetap</h2>
        <ul className="m-0 grid list-disc gap-1 pl-5">{FIXED_RULES.map((t) => <li key={t}>{t}</li>)}</ul>
      </section>
    </ListPage>
  );
}

export default function MatriksPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} label="Memuat matriks" />}><Body /></Suspense>
    </main>
  );
}
