// Mark a batch paid with the tax withheld per person (rulebook 99, 0278): its own page, one field per person. Only while the accountant's answer is approved
// (gate commission_tax_withheld); before that the batch page has the short form without tax.
import { HandCoins } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadBatch } from "../../../data";
import { day, month } from "../../../labels";
import { TaxedPaymentForm } from "./form";

export const metadata: Metadata = { title: "Catat Pembayaran Komisi — Clinic Dashboard" };
const TITLE = "Catat Pembayaran Komisi";
type Props = { params: Promise<{ id: string }> };

async function Body({ params }: Props) {
  const { id } = await params;
  const d = await loadBatch(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || (d.kind === "ok" && d.d.role !== "finance")) {
    return <ListPage title={TITLE} state={{ kind: "permission", object: "pembayaran komisi", page: "/komisi", roles: ["finance"] as Role[], role: d.kind === "ok" ? d.d.role : d.role }} />;
  }
  if (d.kind !== "ok") notFound();
  if (!d.d.can_pay || !d.d.tax_on) redirect(`/komisi/batch/${id}`);
  const b = d.d.batch;
  const people = d.d.lines.filter((l) => Number(l.net_payable) > 0).map((l) => ({ id: l.staff_id, name: l.staff, before: Number(l.net_payable) }));
  return (
    <DetailPage back={{ label: `Batch ${month(b.period)}`, href: `/komisi/batch/${id}` }} title={TITLE} avatar={<HandCoins />} subtitle={`Komisi ${month(b.period)}${b.pay_on ? `, tanggal bayar ${day(b.pay_on)}` : ""}`}
      sections={[{ id: "bayar", label: "Pajak per orang", bare: true, content: <TaxedPaymentForm ctx={d.ctx} batch={id} people={people} /> }]} />
  );
}

export default function BayarKomisiPage({ params }: Props) {
  return (
    <Suspense fallback={<ListPage title={TITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
      <Body params={params} />
    </Suspense>
  );
}
