// The card Uang Keluar 30 Hari (0372): what is known to go out, per week, beside the last bank balance a person typed. On Biaya Rutin and on Ringkasan Keuangan.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { BarList } from "../../../../components/dashboard/bar-list";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { type CashOut, weeks } from "../../../../modules/expenses/routine";
import { rp } from "../biaya/labels";
import { groupName, KIND, monthName, PATH, shortDay } from "./labels";

const line = "flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm";
const amount = "tabular ml-auto";
/** "Akhir Desember 2026", or the span when the accounts were typed for different months; null while nothing was typed. */
export const bankWhen = (b: NonNullable<CashOut["bank"]>) => (b.newest === null ? null : b.oldest === b.newest ? `akhir ${monthName(b.newest)}` : `akhir ${monthName(b.oldest!)} sampai ${monthName(b.newest)}`);

export function CashOutCard({ out, rows, link }: { out: CashOut; rows?: boolean; link?: boolean }) {
  const w = weeks(out);
  const b = out.bank;
  const when = b && bankWhen(b);
  return (
    <SectionCard id="uang-keluar" title="Uang Keluar 30 Hari" description={`${out.commission ? "Biaya rutin, faktur pemasok, dan komisi" : "Biaya rutin dan faktur pemasok"} yang sudah diketahui sampai ${shortDay(out.until)}. Gaji dan uang masuk tidak dihitung.`} link={link ? { label: "Lihat rincian", href: `${PATH}${out.branch_id ? `?cabang=${out.branch_id}` : ""}` } : undefined}>
      {w.total === 0 ? <CardNote>{out.commission ? "Belum ada biaya rutin, faktur pemasok, atau komisi yang jatuh tempo." : "Belum ada biaya rutin atau faktur pemasok yang jatuh tempo."}</CardNote>
        : !rows && <BarList label="Uang keluar per minggu" items={w.groups.map((g) => ({ key: g.key, label: groupName(g), value: rp(g.total), amount: g.total }))} />}
      {rows && w.total > 0 && w.groups.map((g) => g.rows.length === 0 ? (
        <p key={g.key} className={`m-0 border-t border-border pt-3 text-muted-foreground ${line}`}><span>{groupName(g)}</span><span className={amount}>{rp(0)}</span></p>
      ) : (
        <details key={g.key} className="group min-w-0 border-t border-border pt-3" open={g.key === "late" || g.key === "w1"}>
          <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-2 text-sm font-medium max-md:py-3 pointer-coarse:py-3 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />{`${groupName(g)} (${g.rows.length})`}<span className={amount}>{rp(g.total)}</span>
          </summary>
          <ul aria-label={groupName(g)} className="m-0 mt-2 grid min-w-0 list-none gap-2 p-0">
            {g.rows.map((r) => (
              <li key={r.key} className={line}>
                <span className="grid min-w-0 flex-[1_1_12rem]">{r.kind === "invoice" ? <Link href={`/pembelian/utang/${r.id}`} className="font-medium text-primary underline underline-offset-2 [overflow-wrap:anywhere]">{r.name}</Link> : <span className="font-medium [overflow-wrap:anywhere]">{r.name}</span>}
                  <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[KIND[r.kind], r.detail, r.due_on && shortDay(r.due_on)].filter(Boolean).join(" · ")}</span></span>
                <span className={amount}>{rp(r.amount)}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
      <dl className="m-0 mt-auto grid min-w-0 gap-1.5 border-t border-border pt-3">
        {(["routine", "invoice", "commission"] as const).filter((k) => k !== "commission" || out.commission).map((k) => <div key={k} className={line}><dt className="text-muted-foreground">{KIND[k]}</dt><dd className="tabular m-0 ml-auto">{rp(w.byKind[k])}</dd></div>)}
        <div className={`${line} font-semibold`}><dt>Jumlah uang keluar</dt><dd className="tabular m-0 ml-auto">{rp(w.total)}</dd></div>
        {b && <div className={line}><dt className="text-muted-foreground">{when ? `Saldo bank ${when}` : "Saldo bank"}</dt><dd className="tabular m-0 ml-auto">{b.balance === null ? "Belum diisi" : rp(Number(b.balance))}</dd></div>}
      </dl>
      {b && when && b.typed < b.accounts && <p className="m-0 text-xs text-muted-foreground">{`${b.accounts - b.typed} rekening belum diisi saldonya.`}</p>}
      {!b && <p className="m-0 text-xs text-muted-foreground">Komisi dan saldo bank dihitung untuk seluruh klinik, jadi tidak tampil per cabang.</p>}
    </SectionCard>
  );
}
