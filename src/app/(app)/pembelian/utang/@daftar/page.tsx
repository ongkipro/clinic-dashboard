// The supplier invoices (UX-52 ▸ Utang, 17:186, 19:142), beside the open one from t4 (../layout.tsx): money readers at a branch, or at every branch under
// "Semua Cabang", with due date and what is still to pay; each opens its page (Bayar, Batalkan). Catat Faktur from uninvoiced receipts
// (purchasing, finance). What stands around the invoices (credits, payments, balances) is ../page.tsx.
import { CalendarClock, FilePlus, Landmark, Wallet } from "lucide-react";
import { Suspense } from "react";
import { BranchSelect, branchHref } from "../../../../../components/shell/branch-select";
import { type DataColumn, Pager, pageOf } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, Row } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadPayables, searchOf } from "../../data";
import { listQ, NotOkState, siblings, wideRole } from "../../frame";
import { canSee, date, FOR, INVOICE_STATE, invoiceNo, PAY_UNBLOCK, rp } from "../../labels";
import { PayableFigures } from "../figures";
import { nothing } from "../totals";

const TITLE = "Utang Pemasok";
const ABOUT = "Faktur pemasok yang harus dibayar, pembayaran, dan nota kredit.";
const SHOWN = 25;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const cari = searchOf(q.cari);
  const d = await loadPayables(typeof q.cabang === "string" ? q.cabang : undefined, cari);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/utang" who="utang" />;
  if (!canSee(d.p.role, "utang") || !d.ov) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/utang" who="utang" />;
  const o = d.ov;
  const bq = listQ(d);
  const names = new Map(d.p.branches.map((b) => [b.id, b.name]));
  const cabang = wideRole(d.p.role) && !d.all ? d.branch.id : "";
  const page = pageOf(d.found ?? o.invoices, q.hal, SHOWN);
  type Invoice = (typeof o.invoices)[number];
  const at = (i: Invoice) => (d.all ? names.get(i.branch_id) ?? "" : "");
  const left = (i: Invoice) => (i.state === "reversed" ? "Dibatalkan" : rp(i.outstanding));
  const badge = (i: Invoice) => (i.blocked ? <StatusBadge tone={PAY_UNBLOCK[i.blocked].tone}>{PAY_UNBLOCK[i.blocked].label}</StatusBadge>
    : <StatusBadge tone={i.overdue ? "danger" : INVOICE_STATE[i.state].tone}>{i.overdue ? "Lewat jatuh tempo" : INVOICE_STATE[i.state].label}</StatusBadge>);
  const columns: [DataColumn<Invoice>, ...DataColumn<Invoice>[]] = [
    { id: "nomor", label: "Nomor faktur", cell: (i) => <ItemCell href={`/pembelian/utang/${i.id}`} name={invoiceNo(i.number)} code={at(i) || undefined} /> },
    { id: "pemasok", label: "Pemasok", cell: (i) => i.supplier_name },
    { id: "status", label: "Status", cell: badge },
    { id: "tempo", label: "Jatuh tempo", cell: (i) => date(i.due_date) },
    { id: "total", label: "Total", numeric: true, cell: (i) => rp(i.total) },
    { id: "sisa", label: "Sisa", numeric: true, cell: left, off: (i) => i.state === "reversed" },
  ];
  return (
    <ListPage noun="faktur" pane as="section" title={TITLE} subtitle={d.p.role === "purchasing" || d.p.role === "admin_pusat" ? `${ABOUT} Biaya operasional tidak tampil di sini.` : ABOUT} {...siblings(d.p.role, "utang", bq)}
      primaryAction={d.p.can_invoice && o.uninvoiced.length > 0 ? { label: "Catat Faktur", href: `/pembelian/utang/baru${bq}`, icon: <FilePlus /> } : undefined}
      secondary={[{ label: "Bayar Minggu Ini", href: `/pembelian/utang/bayar${bq}`, icon: <CalendarClock /> }, ...(d.p.can_pay ? [{ label: "Bayar di Muka", href: `/pembelian/utang/muka${bq}`, icon: <Wallet /> }] : []),
        ...(FOR.account.includes(d.p.role as never) ? [{ label: "Rekening Pemasok", href: "/pembelian/utang/rekening", icon: <Landmark /> }] : [])]}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path="/pembelian/utang" keep={{ cari }} />}
      search={o.invoices.length === 0 && !cari ? undefined : { name: "cari", label: "Cari nomor faktur, pemasok, atau barang", value: cari || undefined, action: "/pembelian/utang", keep: cabang ? { cabang } : undefined }}
      figures={!nothing(o) && <PayableFigures ov={o} />}
      state={d.found?.length === 0 ? { kind: "filtered-empty", message: `Tidak ada faktur yang cocok dengan "${cari}".`, clearHref: `/pembelian/utang${bq}` } : d.found ? { kind: "rows" } : nothing(o) ? { kind: "empty", message: "Belum ada faktur, penerimaan, atau retur yang perlu dicatat." }
        : o.invoices.length === 0 ? { kind: "empty", message: "Belum ada faktur pemasok yang dicatat." } : { kind: "rows" }}>
      <TableOrRows label="Faktur pemasok" columns={columns} rows={page.rows} rowKey={(i) => i.id} row={(i) => (
        <Row key={i.id} href={`/pembelian/utang/${i.id}`} title={invoiceNo(i.number)} subtitle={[i.supplier_name, at(i), i.state === "open" ? `Jatuh tempo ${date(i.due_date)}` : ""].filter(Boolean).join(" · ")}
          trailing={i.state === "open" && <span className="text-sm font-medium tabular-nums text-foreground">{rp(i.outstanding)}</span>}>{badge(i)}</Row>
      )} />
      <Pager text={page.text} pages={{ current: page.current, count: page.count, href: (hal) => branchHref("/pembelian/utang", cabang, { cari, hal: String(hal) }) }} />
    </ListPage>
  );
}

export default function DaftarFaktur(props: Props) {
  return <Suspense fallback={<ListPage pane as="section" title={TITLE} subtitle={ABOUT} tabsPlace state={{ kind: "loading" }} />}><Body {...props} /></Suspense>;
}
