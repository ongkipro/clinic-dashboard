// Kode Promo & Voucher admin page (/situs/promo; PR-77, UX-50; T-123).
// Roles: data.ts. Explicitly enforces PR-77: promo codes are used at cashier and
// direct consented messages ONLY and are NEVER advertised on the public clinic site.
import { cn } from "cn";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { DataTable } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadPromo } from "./data";
import { TogglePromoButton } from "./forms";
import { promoFacts, rp } from "./labels";

export const metadata: Metadata = { title: "Kode Promo" };

const Two = ({ a, b }: { a: string; b: string }) => (
  <span className="grid min-w-0 gap-0.5"><span>{a}</span><span className="text-xs text-muted-foreground">{b}</span></span>
);

async function Body() {
  const d = await loadPromo();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title="Kode Promo" object="Kode Promo" page="/situs/promo" role={d.role} />;
  const rows = d.promos.map((p) => ({ ...p, facts: promoFacts(p, d.items, d.branches) }));
  return (
    <ListPage as="section" title="Kode Promo" subtitle="Hanya untuk kasir dan pesan ke pasien yang sudah memberi izin; tidak tampil di situs klinik (Permenkes 1787/2010)."
      back={d.ctx.r === "owner" ? { label: "Situs Klinik", href: "/situs" } : undefined} // the Owner has no menu row for this page and comes from there
      primaryAction={{ label: "Buat Kode Promo", href: "/situs/promo/baru", icon: <Plus /> }}
      state={rows.length === 0 ? { kind: "empty", message: "Belum ada kode promo." } : { kind: "rows" }}>
      <DataTable caption="Daftar kode promo" from="48em" rows={rows} rowKey={(r) => r.id} columns={[
        { id: "kode", label: "Kode", cell: (r) => <ItemCell name={r.code} href={`/situs/promo/${r.id}`} badge={<StatusBadge tone={r.facts.status.tone}>{r.facts.status.label}</StatusBadge>} /> },
        { id: "potongan", label: "Potongan", cell: (r) => (r.facts.terms ? <Two a={r.facts.discount} b={r.facts.terms} /> : r.facts.discount) },
        { id: "layanan", label: "Item dan cabang", cell: (r) => <Two a={r.facts.items} b={r.facts.where} /> },
        { id: "berlaku", label: "Berlaku", cell: (r) => r.facts.period.replaceAll(" ", "\u00a0") },
        { id: "terpakai", label: "Terpakai", numeric: true, cell: (r) => <Two a={`${r.used} dari ${r.quota}`} b={`Diskon ${rp(r.facts.given)}`} /> },
        { id: "aksi", label: "Aksi", cell: (r) => (
          <span className="flex min-w-0 flex-wrap items-start justify-end gap-2 @min-[48em]:flex-nowrap @min-[48em]:justify-start @min-[48em]:gap-1">
            <Link href={`/situs/promo/${r.id}`} aria-label={`Ubah ${r.code}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Ubah</Link>
            <TogglePromoButton ctx={d.ctx} promoId={r.id} code={r.code} active={r.active} />
          </span>
        ) },
      ]} />
    </ListPage>
  );
}

export default function SitusPromoPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
