// Koreksi Pajak (T1b, 0349): the right tax of one person of a paid batch, with the reason and how the difference was settled. Finance only; the first amount and
// every correction stay on the batch and on the slip.
import { ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadBatch } from "../../../data";
import { month } from "../../../labels";
import { TaxCorrectionForm } from "./form";

export const metadata: Metadata = { title: "Koreksi Pajak Komisi" };
const TITLE = "Koreksi Pajak Komisi";
type Props = { params: Promise<{ id: string }> };

async function Body({ params }: Props) {
  const { id } = await params;
  const d = await loadBatch(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || (d.kind === "ok" && d.d.role !== "finance")) {
    return <ListPage title={TITLE} state={{ kind: "permission", object: "koreksi pajak komisi", page: "/komisi", roles: ["finance"] as Role[], role: d.kind === "ok" ? d.d.role : d.role }} />;
  }
  if (d.kind !== "ok") notFound();
  if (!d.d.can_correct_tax) redirect(`/komisi/batch/${id}`);
  const people = d.d.lines.map((l) => ({ id: l.staff_id, name: l.staff, now: Number(l.withheld ?? 0) + Number(l.tax_corrected ?? 0) }));
  return (
    <DetailPage back={{ label: `Batch ${month(d.d.batch.period)}`, href: `/komisi/batch/${id}` }} title={TITLE} avatar={<ReceiptText />} subtitle={`Komisi ${month(d.d.batch.period)}. Angka pertama dan setiap koreksi tetap tersimpan.`}
      sections={[{ id: "koreksi", label: "Koreksi", bare: true, content: <TaxCorrectionForm ctx={d.ctx} batch={id} people={people} /> }]} />
  );
}

export default function KoreksiPajakPage({ params }: Props) {
  return (
    <Suspense fallback={<ListPage title={TITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
      <Body params={params} />
    </Suspense>
  );
}
