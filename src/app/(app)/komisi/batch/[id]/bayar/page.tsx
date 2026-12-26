// Mark a batch paid with the tax withheld per person (rulebook 99, 0278): its own page, one field per person, with a proposal for
// who is not an employee (0349, T1). Only while the rule is switched on in Kepatuhan (gate commission_tax_withheld); before that the batch page has the short form.
import { HandCoins } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadBatch, loadTaxSheet } from "../../../data";
import { day, month, rp } from "../../../labels";
import { TaxedPaymentForm } from "./form";

export const metadata: Metadata = { title: "Catat Pembayaran Komisi" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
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
  const t = await loadTaxSheet(id);
  if (t.kind !== "ok") redirect(`/komisi/batch/${id}`); // paid meanwhile
  const people = t.t.people.filter((p) => p.net > 0);
  const later = t.t.people.filter((p) => p.net <= 0);
  return (
    <DetailPage back={{ label: `Batch ${month(b.period)}`, href: `/komisi/batch/${id}` }} title={TITLE} avatar={<HandCoins />} subtitle={`Komisi ${month(b.period)}, disetujui ${day(t.t.approved_on)}${b.pay_on ? `, tanggal bayar ${day(b.pay_on)}` : ""}`}
      sections={[{ id: "bayar", label: "Pajak per orang", bare: true, content: <TaxedPaymentForm ctx={d.ctx} batch={id} people={people} rule={t.t.rule} /> },
        ...(later.length > 0 ? [{ id: "tanpa-uang", label: "Tidak menerima uang bulan ini", content: <p className={muted}>{`Komisi ${later.map((p) => p.staff).join(", ")} habis untuk utang lama, tetapi pajaknya tetap ada: ${later.map((p) => `${p.staff} ${rp(p.proposed ?? 0)}`).join(", ")}. Setelah batch ditandai dibayar, catat di Koreksi Pajak.`}</p> }] : []),
        ...(t.t.rule ? [{ id: "aturan", label: "Aturan yang dipakai", content: <p className={muted}>{`Masa pajak ${month(t.t.month)}, mengikuti tanggal persetujuan. Semua pembayaran ke orang yang sama di masa itu digabung, tidak dijumlahkan sepanjang tahun. ${t.t.rule.source}. Bukti potong dibuat di Coretax.`}</p> }] : [])]} />
  );
}

export default function BayarKomisiPage({ params }: Props) {
  return (
    <Suspense fallback={<ListPage title={TITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
      <Body params={params} />
    </Suspense>
  );
}
