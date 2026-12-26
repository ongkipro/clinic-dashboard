// Bayar Minggu Ini (GF-9, 0536): what is due until a day, late ones included, one form per supplier and branch: tick the invoices, one amount, one reference. Finance pays;
// who reads Utang Pemasok sees and prints the same list.
import { Landmark, Printer, Wallet } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { KpiRow, ListPage } from "../../../../../components/templates/templates";
import { BlockedState } from "../../../../../components/ui/states";
import { loadPayWeek } from "../../data";
import { card, factLink, listQ, Main, muted, NotOkState, Saved } from "../../frame";
import { accountText, canSee, date, invoiceNo, PAY_UNBLOCK, rp } from "../../labels";
import { PayManyForm } from "../pay-forms";
import { activeAccount, lastDay, weekGroups, WITHIN, withinOf } from "../pay-model";

const TITLE = "Bayar Minggu Ini";
const ABOUT = "Faktur pemasok yang jatuh tempo, termasuk yang sudah lewat.";
const PAGE = "/pembelian/utang/bayar";
export const metadata: Metadata = { title: `${TITLE} · Pembelian` };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadPayWeek(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/utang" who="utang" />;
  if (!canSee(d.p.role, "utang") || !d.due) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/utang" who="utang" />;
  const within = withinOf(q.dalam), { today, accounts } = d.due, last = lastDay(today, within), groups = weekGroups(d.due.invoices, today, within);
  const bq = listQ(d), to = (path: string, w = within) => `${path}?${new URLSearchParams({ ...(bq && { cabang: d.branch.id }), dalam: w })}`;
  const lines = groups.flatMap((g) => g.lines), late = lines.filter((i) => i.overdue);
  const sum = (xs: { outstanding: number }[]) => xs.reduce((n, x) => n + Number(x.outstanding), 0);
  const left = (xs: { supplier_id: string; branch_id: string; available: number }[], g: { supplier_id: string; branch_id: string }) => xs.filter((x) => x.supplier_id === g.supplier_id && x.branch_id === g.branch_id).reduce((n, x) => n + x.available, 0);
  return (
    <ListPage as="section" title={TITLE} noun="pemasok" subtitle={ABOUT} back={{ label: "Utang Pemasok", href: `/pembelian/utang${bq}` }}
      secondary={[...(groups.length > 0 ? [{ label: "Cetak Daftar", href: to(`${PAGE}/cetak`), icon: <Printer /> }] : []), { label: "Rekening Pemasok", href: "/pembelian/utang/rekening", icon: <Landmark /> }, ...(d.p.can_pay ? [{ label: "Bayar di Muka", href: `/pembelian/utang/muka${bq}`, icon: <Wallet /> }] : [])]}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.p.branches} active={d.all ? "" : d.branch.id} path={PAGE} />}
      sort={WITHIN.map(([k, label]) => ({ label, href: to(PAGE, k), active: k === within }))} sortLabel="Jatuh tempo dalam"
      figures={groups.length > 0 && <KpiRow items={[
        { label: "Perlu dibayar", value: rp(sum(lines)), basis: `${lines.length} faktur${last ? ` sampai ${date(last)}` : ""}` },
        { label: "Sudah lewat jatuh tempo", value: rp(sum(late)), basis: late.length ? `${late.length} faktur, dahulukan` : "Tidak ada" },
      ]} />}
      toolbar={<Saved ok={q.ok} />}
      state={groups.length === 0 ? { kind: "empty", message: last ? `Tidak ada faktur yang jatuh tempo sampai ${date(last)}.` : "Tidak ada faktur yang belum dibayar." } : { kind: "rows" }}>
      <div className="grid min-w-0 gap-4">
        {groups.map((g) => {
          const account = activeAccount(accounts, g.supplier_id), waits = accounts.some((x) => x.supplier_id === g.supplier_id && x.state === "waiting");
          const credit = left(d.due!.credits, g), advance = left(d.due!.advances, g);
          return (
            <section key={`${g.supplier_id}${g.branch_id}`} aria-label={`${g.supplier}, ${g.branch}`} className={card}>
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 className="m-0 text-base font-semibold text-foreground [overflow-wrap:anywhere]">{g.supplier}</h2>
                <span className="text-sm text-muted-foreground">{g.branch}</span>
              </div>
              {waits && <p className="m-0 text-sm text-warning">{account ? "Ada rekening baru yang belum diperiksa. Bayar ke rekening lama, atau periksa dulu di " : "Rekeningnya belum diperiksa orang kedua. Buka "}<Link href="/pembelian/utang/rekening" className={factLink}>Rekening Pemasok</Link>.</p>}
              {(credit > 0 || advance > 0) && <p className={muted}>{[credit > 0 && `Nota kredit ${rp(credit)}`, advance > 0 && `${credit > 0 ? "uang" : "Uang"} muka ${rp(advance)}`].filter(Boolean).join(" dan ")} pemasok ini belum dipakai. Buka fakturnya untuk memakainya dulu, lalu bayar sisanya.</p>}
              {g.held.map((i) => <BlockedState key={i.id} reason={`Faktur ${invoiceNo(i.number)}, ${rp(i.outstanding)}: ${PAY_UNBLOCK[i.blocked!].label.toLowerCase()}`} unblock={PAY_UNBLOCK[i.blocked!].how} />)}
              {g.lines.length > 0 && (d.p.can_pay ? (
                <PayManyForm key={g.lines.map((i) => `${i.id}${i.outstanding}`).join()} ctx={d.ctx} branch={g.branch_id} supplier={g.supplier_id} name={g.supplier} today={today} days={within} all={!bq} account={account && { bank: account.bank, number: account.number, holder: account.holder }}
                  lines={g.lines.map((i) => ({ id: i.id, label: invoiceNo(i.number), due: `${i.overdue ? "Lewat jatuh tempo" : "Jatuh tempo"} ${date(i.due_date)}`, left: Number(i.outstanding), overdue: i.overdue }))} />
              ) : (
                <>
                  <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                    {g.lines.map((i) => <li key={i.id} className="flex min-w-0 flex-wrap justify-between gap-x-4 py-2 text-sm"><Link href={`/pembelian/utang/${i.id}`} className={factLink}>{invoiceNo(i.number)}</Link><span className={i.overdue ? "text-destructive" : "text-muted-foreground"}>{date(i.due_date)}</span><span className="tabular-nums">{rp(i.outstanding)}</span></li>)}
                  </ul>
                  <p className={muted}>{account ? `Ke ${accountText(account)}. Pembayaran dicatat oleh bagian Keuangan.` : "Pembayaran dicatat oleh bagian Keuangan."}</p>
                </>
              ))}
            </section>
          );
        })}
      </div>
    </ListPage>
  );
}

export default function BayarMingguIniPage(props: Props) {
  return <Main><Suspense fallback={<ListPage as="section" title={TITLE} subtitle={ABOUT} state={{ kind: "loading" }} />}><Body {...props} /></Suspense></Main>;
}
