// Mark the sheet paid with the tax on commission per person (PF-2 with rulebook 99, 0278): the fields of the commission payment page, and one press for both.
// Only while tax is recorded with a commission payment (gate commission_tax_withheld); before that Rekap Bayaran has the short form.
import { connection } from "next/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { rp } from "../../../komisi/labels";
import { loadPayTax, monthOf } from "../data";
import { monthName } from "../labels";
import { TaxedPayForm } from "./form";

export const metadata: Metadata = { title: "Catat Pembayaran dan Pajak" };
const TITLE = "Catat Pembayaran dan Pajak";
type Props = { searchParams: Promise<{ bulan?: string }> };

async function Body({ searchParams }: Props) {
  await connection(); // the time below is the time of the request
  const month = monthOf((await searchParams).bulan);
  const p = await loadPayTax(month);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden" || (p.kind === "ok" && p.d.role !== "finance")) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pembayaran staf", page: "/staf/bayaran", roles: ["finance"] as Role[], role: p.kind === "ok" ? p.d.role : p.role }} />;
  if (p.kind !== "ok" || p.d.state !== "approved" || !p.d.id || !p.t || p.d.batch?.apart) redirect(`/staf/bayaran?bulan=${month}`);
  const people = p.t.people.filter((x) => x.net > 0);
  const total = p.d.people.reduce((a, x) => a + (x.waits ? 0 : x.total), 0);
  return (
    <DetailPage as="section" back={{ label: "Rekap Bayaran", href: `/staf/bayaran?bulan=${month}` }} title={TITLE} subtitle={`Rekap Bayaran ${monthName(month)}, ${rp(total)} sebelum pajak komisi`}
      sections={[{ id: "bayar", label: "Pajak komisi per orang", bare: true, content: <TaxedPayForm ctx={p.ctx} sheet={p.d.id} period={month} people={people} rule={p.t.rule} total={total} /> }]} />
  );
}

export default function BayarBayaranPage({ searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
