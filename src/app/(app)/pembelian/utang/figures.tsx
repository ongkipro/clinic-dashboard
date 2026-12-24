// The four figures of Utang Pemasok (audit V3 P2). They stand above the invoices, or beside them while no invoice is open (ListRecord).
import { KpiRow } from "../../../../components/templates/templates";
import type { Payables } from "../data";
import { date, rp } from "../labels";

const sum = <T,>(xs: T[], of: (x: T) => number) => xs.reduce((s, x) => s + Number(of(x)), 0);

export function PayableFigures({ ov: o }: { ov: Payables }) {
  const open = o.invoices.filter((i) => i.state === "open");
  const totalOpen = sum(open, (i) => i.outstanding);
  const late = open.filter((i) => i.overdue);
  const credits = o.credit_notes.filter((c) => c.state === "live" && Number(c.available) > 0);
  const nearest = open.map((i) => i.due_date).sort()[0];
  return (
    <KpiRow items={[
      { label: "Belum dibayar", value: rp(totalOpen), basis: nearest ? `${open.length} faktur, jatuh tempo terdekat ${date(nearest)}` : "Tidak ada faktur yang belum lunas" },
      { label: "Lewat jatuh tempo", value: rp(sum(late, (i) => i.outstanding)), basis: late.length ? `${late.length} faktur, dahulukan pembayarannya` : "Tidak ada" },
      { label: "Belum difakturkan", value: rp(sum(o.uninvoiced, (u) => u.grni)), basis: o.uninvoiced.length ? `${o.uninvoiced.length} barang menunggu faktur pemasok` : "Tidak ada barang yang menunggu faktur" },
      { label: "Sisa nota kredit", value: rp(sum(credits, (c) => c.available)), basis: credits.length ? `${credits.length} nota kredit bisa memotong faktur` : "Tidak ada yang tersisa" },
    ]} />
  );
}
