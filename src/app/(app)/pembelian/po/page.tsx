// Pembelian ▸ PO (UX-52, 19:143) without an open one: the list is @daftar/page.tsx. Here, beside it from t4, the place of the PO with the states
// and their counts (the same choice as the filter); under the list, or beside it, what several purchases from one supplier add up to.
import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { branchHref } from "../../../../components/shell/branch-select";
import { ChooseRecord } from "../../../../components/templates/choose-record";
import { PaneList } from "../../../../components/templates/rows";
import { Row, RowList } from "../../../../components/templates/templates";
import { loadPos } from "../data";
import { wideRole } from "../frame";
import { Section } from "../../stok/frame";
import { canSee, PO_STATE, poStateOf, rp } from "../labels";

export const metadata: Metadata = { title: "Purchase Order — Pembelian — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// The same read as the list (cached), which says a refusal or a failure.
async function load(searchParams: Props["searchParams"]) {
  const q = await searchParams;
  const d = await loadPos(typeof q.cabang === "string" ? q.cabang : undefined).catch(() => null);
  return d?.kind === "ok" && canSee(d.p.role, "po") ? { d, q } : null;
}

async function States({ searchParams }: Props) {
  const x = await load(searchParams);
  if (!x) return null;
  const { d, q } = x;
  const status = poStateOf(q.status);
  const to = (s?: string) => branchHref("/pembelian/po", wideRole(d.p.role) && !d.all ? d.branch.id : "", { cari: typeof q.cari === "string" ? q.cari : undefined, status: s });
  const states = Object.entries(PO_STATE).map(([key, s]) => ({ key, label: s.label, n: d.pos.filter((p) => p.state === key).length })).filter((s) => s.n > 0);
  if (states.length < 2) return null;
  return (
    <SectionCard id="status-po-jumlah" title="Status PO">
      <PaneList label="Status PO" items={[
        { key: "semua", href: to(), title: "Semua status", note: `${d.pos.length} PO`, current: !status },
        ...states.map((s) => ({ key: s.key, href: to(s.key), title: s.label, note: `${s.n} PO`, current: s.key === status })),
      ]} />
    </SectionCard>
  );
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
  return (
    <>
      <ChooseRecord title="Pilih PO" text="Isi PO, penerimaannya, dan langkah berikutnya muncul di sini.">
        <Suspense fallback={null}><States {...props} /></Suspense>
      </ChooseRecord>
      <Suspense fallback={null}><Weeks {...props} /></Suspense>
    </>
  );
}
