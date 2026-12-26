// Pembelian ▸ PO (UX-52, 19:143) without an open one: the list is @daftar/page.tsx. Here, under it, what several purchases from
// one supplier add up to.
import type { Metadata } from "next";
import { Suspense } from "react";
import { Row, RowList } from "../../../../components/templates/templates";
import { loadPos, searchOf } from "../data";
import { Section } from "../../stok/frame";
import { canSee, rp } from "../labels";

export const metadata: Metadata = { title: "Order Pembelian (PO) · Pembelian" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// The same read as the list (cached), which says a refusal or a failure.
async function load(searchParams: Props["searchParams"]) {
  const q = await searchParams;
  const d = await loadPos(typeof q.cabang === "string" ? q.cabang : undefined, searchOf(q.cari)).catch(() => null);
  return d?.kind === "ok" && canSee(d.p.role, "po") ? { d } : null;
}

// BILLING-PO-BYPASS (0234): several small purchases that together pass the limit are shown to the owner, never blocked.
async function Weeks({ searchParams }: Props) {
  const x = await load(searchParams);
  if (!x || x.d.weeks.length === 0) return null;
  return (
    <Section id="po-7-hari" title="Pembelian beruntun dari pemasok yang sama" description="Beberapa PO atau penerimaan tanpa PO dalam 7 hari yang jumlahnya melewati batas persetujuan Owner. Ini catatan saja, tidak ada yang tertahan.">
      <RowList label="Total 7 hari per pemasok">
        {x.d.weeks.map((w) => <Row key={`${w.branch.id}${w.supplier_id}`} href={`/pembelian/pemasok/${w.supplier_id}`} title={w.supplier_name} subtitle={`${x.d.all ? `${w.branch.name} · ` : ""}Total 7 hari ${rp(w.total)}, ${w.entries} kali`} />)}
      </RowList>
    </Section>
  );
}

export default function PoPage(props: Props) {
  return <Suspense fallback={null}><Weeks {...props} /></Suspense>;
}
