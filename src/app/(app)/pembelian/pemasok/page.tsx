// Pembelian ▸ Pemasok (UX-52, 19:141): the supplier master with contact and payment terms; purchasing, admin pusat and
// owner add or edit (T-066 writers). Detail per supplier with its receipts and returns.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronRight } from "lucide-react";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadSuppliers } from "../data";
import { SupplierForm } from "../forms";
import { Main, NotOkState, branchQ, wideRole } from "../frame";
import { canSee, matches, SEGMENTS } from "../labels";

export const metadata: Metadata = { title: "Pemasok — Pembelian — Clinic Dashboard" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadSuppliers(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Pemasok" />;
  if (!canSee(d.p.role, "pemasok")) return <NotOkState d={{ kind: "forbidden" }} title="Pemasok" />;
  const cari = typeof q.cari === "string" ? q.cari.trim() : "";
  const rows = d.suppliers.filter((s) => matches(cari, s.name, s.contact_name));
  const keep = wideRole(d.p.role) ? { cabang: d.branch.id } : undefined;
  return (
    <>
      <ListPage as="section" title="Pemasok" filters={SEGMENTS(d.p.role, "pemasok", branchQ(d.p.role, d.branch.id))}
        search={{ name: "cari", label: "Cari nama pemasok atau kontak", value: cari || undefined, action: "/pembelian/pemasok", keep }}
        state={d.suppliers.length === 0 ? { kind: "empty", message: "Belum ada pemasok." }
          : rows.length === 0 ? { kind: "filtered-empty", message: `Tidak ada pemasok yang cocok dengan "${cari}".`, clearHref: `/pembelian/pemasok${branchQ(d.p.role, d.branch.id)}` } : { kind: "rows" }}>
        <ul aria-label="Daftar pemasok" className="m-0 grid min-w-0 list-none gap-2 p-0">
          {rows.map((s) => (
            <li key={s.id} className="min-w-0 rounded-[var(--radius-group)] border border-border bg-card shadow-xs">
              <Link href={`/pembelian/pemasok/${s.id}`} className="flex min-h-[var(--target)] min-w-0 items-center gap-3 p-4 text-[var(--label)] no-underline"><span className="grid min-w-0 flex-1 gap-1">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{s.name}</span>
                  {!s.active && <StatusBadge tone="locked">Nonaktif</StatusBadge>}
                </span>
                <span className="text-[0.88rem] text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {[`Syarat bayar ${s.payment_terms_days} hari`, s.contact_name && `Kontak: ${s.contact_name}`, s.phone].filter(Boolean).join(" · ")}
                </span>
              </span><ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /></Link>
            </li>
          ))}
        </ul>
      </ListPage>
      {d.p.can_supplier && <SupplierForm ctx={d.ctx} />}
    </>
  );
}

export default function PemasokPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
