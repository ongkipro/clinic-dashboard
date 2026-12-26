// Komisi Saya (Saya › Komisi Saya, 19:229, UX-16; T-087): the acting staff member's own commission of a month — each entitlement and
// adjustment with its type and item, grouped per invoice — and their batch lines (paid, carried forward). Only their own rows (the
// database: commission_mine; DEC-099). No patient data.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Pager, pageOf } from "../../../../components/templates/data-table";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { Card, CardContent, CardHeader } from "../../../../components/ui/card";
import { EmptyState, LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { type CommissionQuestion, type Mine, myCommission, type MyTreatment, myTreatments } from "../../../../modules/commission/commission";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { thisMonth } from "../../komisi/data";
import { BATCH, CAUSE, day, month, rp, TYPE, value } from "../../komisi/labels";
import { perInvoice } from "./model";
import { askHref, DoneCard, QuestionsCard, WaitingCard } from "./questions";

export const metadata: Metadata = { title: "Komisi Saya" };
const TITLE = "Komisi Saya";
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const small = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const shift = (m: string, by: number) => {
  const [y, mo] = m.split("-").map(Number);
  const t = y * 12 + (mo - 1) + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "komisi", page: "/saya/komisi" }} />;
  const sp = await searchParams;
  const now = thisMonth();
  const m = typeof sp.bulan === "string" && MONTH.test(sp.bulan) && sp.bulan <= now ? sp.bulan : now;
  let d: Mine & { treatments: MyTreatment[]; questions: CommissionQuestion[] };
  try {
    d = await withTenantContext(await appPool(), rc.active.context, async (db) => ({ ...(await myCommission(db, m)), ...(await myTreatments(db, m)) }));
  } catch (e) {
    if (e instanceof CommandError) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "komisi", page: "/saya/komisi", role: rc.active.context.actingRole }} />;
    throw e;
  }
  const earned = d.rows.filter((r) => r.kind === "entitlement").reduce((s, r) => s + Number(r.amount), 0);
  const adjusted = d.rows.filter((r) => r.kind === "adjustment").reduce((s, r) => s + Number(r.amount), 0);
  const asked = new Set(d.questions.filter((q) => q.state === "open").map((q) => q.execution_id ?? q.entitlement_id ?? ""));
  const page = pageOf(perInvoice(d.rows, day), sp.hal, 25); // bills; the sums above are of every row
  // The month's payout state (its batch line), and the rule type only when the month mixes types.
  const paidLine = d.lines.find((l) => l.period === m);
  const mixed = new Set(d.rows.map((r) => r.type)).size > 1;
  const chips = [{ label: "Bulan lalu", href: `/saya/komisi?bulan=${shift(m, -1)}`, active: false }, { label: "Bulan ini", href: "/saya/komisi", active: m === now },
    ...(m < now ? [{ label: "Bulan berikutnya", href: `/saya/komisi?bulan=${shift(m, 1)}`, active: false }] : [])];
  return (
    <ListPage as="section" title={TITLE} subtitle="Komisi yang Anda dapat setiap bulan dan kapan dibayar." filters={chips} state={{ kind: "rows" }}>
      <Card role="region" aria-label={`Komisi ${month(m)}`}>
        <CardContent className="flex min-w-0 flex-wrap items-center gap-x-10 gap-y-3">
          <div className="grid min-w-0 gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <p className="m-0 text-sm font-medium">{`Komisi ${month(m)}`}</p>
              {paidLine && <StatusBadge tone={BATCH[paidLine.state][1]}>{BATCH[paidLine.state][0]}</StatusBadge>}
            </div>
            <p className="m-0 text-2xl font-bold leading-8 tracking-tight tabular-nums [overflow-wrap:anywhere]">{rp(earned + adjusted)}</p>
            {(d.paid_with ?? []).map((x) => (
              <p key={x.period} className="m-0 text-xs tabular-nums text-muted-foreground">{x.state === "paid" ? `${rp(Number(x.amount))} sudah dibayar bersama komisi ${month(x.period)}.` : `${rp(Number(x.amount))} dibayar nanti bersama komisi ${month(x.period)}.`}</p>
            ))}
            {adjusted !== 0 && <p className="m-0 text-xs tabular-nums text-muted-foreground">{`Komisi ${rp(earned)} · Penyesuaian ${rp(adjusted)}`}</p>}
          </div>
          <p className={`${muted} flex-[1_1_20rem]`}>Komisi tercatat saat pembayaran diterima dan tindakan selesai, lalu dibayarkan sekali sebulan.</p>
        </CardContent>
      </Card>
      <WaitingCard m={m} treatments={d.treatments} asked={asked} />
      <DoneCard m={m} treatments={d.treatments} />
      <div className="@container min-w-0">
        <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4", d.lines.length > 0 && "@min-[56rem]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]")}>
          {/* what was paid stands above the lines it is the sum of, and beside them where there is room */}
          {d.lines.length > 0 && (
            <Card role="region" aria-labelledby="batch-saya" className="gap-0 py-0 @min-[56rem]:col-start-2 @min-[56rem]:row-start-1">
              <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id="batch-saya" className="m-0 text-base font-semibold">Pembayaran</h2></CardHeader>
              <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                {d.lines.map((l) => (
                  <li key={l.period} className="grid min-w-0 gap-0.5 px-(--card-spacing) py-3">
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium tabular-nums">{`${month(l.period)} · ${rp(Number(l.net_payable))}`}</span>
                      <StatusBadge tone={BATCH[l.state][1]}>{BATCH[l.state][0]}</StatusBadge>
                    </div>
                    {l.period === m && Number(l.gross) > earned && <span className={small}>{`Termasuk ${rp(Number(l.gross) - earned)} dari bulan sebelumnya yang belum pernah dibayar.`}</span>}
                    {(Number(l.lowered) > 0 || Number(l.recovered) > 0) && (
                      <span className={small}>{[`Komisi ${rp(Number(l.gross))}`, Number(l.lowered) > 0 && `Penurunan ${rp(-Number(l.lowered))}`, Number(l.recovered) > 0 && `Potongan utang lama ${rp(-Number(l.recovered))}`].filter(Boolean).join(" · ")}</span>
                    )}
                    {l.state !== "paid" && l.pay_on && <span className={small}>{`Rencana dibayar ${day(l.pay_on)}`}</span>}
                    {l.withheld !== null && l.withheld !== undefined && <span className={small}>{`Pajak dipotong ${rp(Number(l.withheld))} · Diterima ${rp(Number(l.net_payable) - Number(l.withheld))}`}</span>}
                    {!!Number(l.tax_corrected) && <span className={small}>{`Pajak dikoreksi menjadi ${rp(Number(l.withheld ?? 0) + Number(l.tax_corrected))}. Rinciannya di slip.`}</span>}
                    {Number(l.carry_forward_out) > 0 && <span className={small}>{l.recovered === null ? `Potongan ${rp(Number(l.carry_forward_out))} dibawa ke bulan berikutnya.` : `Sisa yang harus dikembalikan ${rp(Number(l.carry_forward_out))}.`}</span>}
                    {l.state === "paid" && <Link href={`/saya/komisi/slip/${l.batch_id}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-1 justify-self-start no-underline")}>Lihat Slip<span className="sr-only">{` ${month(l.period)}`}</span></Link>}
                  </li>
                ))}
              </ul>
              <p className={`${small} border-t px-(--card-spacing) py-3`}>{d.lines.some((l) => l.withheld !== null && l.withheld !== undefined) ? "Jumlah di samping nama bulan dihitung sebelum pajak." : "Angka di sini sebelum pajak penghasilan."}</p>
            </Card>
          )}
          {d.rows.length > 0 ? (
            <Card role="region" aria-labelledby="rincian-komisi" className={cn("gap-0 py-0", d.lines.length > 0 && "@min-[56rem]:row-start-1")}>
              <CardHeader className="border-b py-4 [.border-b]:pb-4"><h2 id="rincian-komisi" className="m-0 scroll-mt-20 text-base font-semibold">Rincian</h2></CardHeader>
              <ul aria-label="Rincian komisi" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                {page.rows.map((g) => (
                  <li key={g.key} className="grid min-w-0 gap-1 px-(--card-spacing) py-3">
                    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                      <p className={small}>{[g.invoice ? `Tagihan ${g.invoice}` : "Tanpa nomor tagihan", g.at, g.branch].filter(Boolean).join(" · ")}</p>
                      {g.rows.length > 1 && <span className="ml-auto text-xs text-muted-foreground tabular-nums">{`Jumlah ${rp(g.total)}`}</span>}
                    </div>
                    {g.rows.map((r) => (
                      <div key={r.id} className="grid min-w-0 gap-0.5">
                        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">
                          <span className="min-w-0 flex-[1_1_8rem] [overflow-wrap:anywhere]">{r.item ?? "Item"}</span>
                          <span className={cn("ml-auto shrink-0 tabular-nums", Number(r.amount) < 0 && "text-destructive")}>{rp(Number(r.amount))}</span>
                          {r.kind === "entitlement" && (asked.has(r.id) ? <span className="text-xs font-normal text-muted-foreground">Sudah ditanyakan</span> : <Link href={askHref(m, { baris: r.id })} aria-label={`Tanyakan ${r.item ?? "item"} ${rp(Number(r.amount))}`} className="inline-flex min-h-8 items-center text-primary underline-offset-4 hover:underline max-md:min-h-[var(--target)] pointer-coarse:min-h-[var(--target)]">Tanyakan</Link>)}
                        </div>
                        <span className={small}>
                          {[mixed && TYPE[r.type], !g.at && day(r.at), !g.branch && r.branch, r.kind === "adjustment" ? `Penyesuaian: ${CAUSE[r.cause ?? ""] ?? r.cause}${r.after_payout ? " (setelah dibayar)" : ""}` : r.rule && `Tarif ${value(r.rule)}`]
                            .filter(Boolean).join(" · ")}
                        </span>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
              {page.text && <div className="border-t px-(--card-spacing) py-3"><Pager text={page.text.replace("Baris", "Tagihan")} pages={{ current: page.current, count: page.count, href: (n) => `/saya/komisi?${new URLSearchParams({ ...(m === now ? {} : { bulan: m }), hal: String(n) })}#rincian-komisi` }} /></div>}
            </Card>
          ) : rc.active.context.actingRole === "owner" ? (
            <EmptyState message={`Belum ada komisi atas nama Anda di ${month(m)}. Komisi semua staf ada di Rekap Komisi.`}>
              <Link href="/komisi" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>Buka Rekap Komisi</Link>
            </EmptyState>
          ) : <EmptyState message={`Belum ada komisi di ${month(m)}.`} />}
        </div>
      </div>
      <QuestionsCard m={m} questions={d.questions} />
      {d.debt > 0 && <p className={muted}>{`Sisa komisi yang harus dikembalikan: ${rp(d.debt)}. Dipotong paling banyak setengah dari komisi setiap bulan.`}</p>}
      {d.receivables.some((r) => r.state === "open") && <p className={muted}>Sisa ini menunggu keputusan Owner.</p>}
    </ListPage>
  );
}

export default function KomisiSayaPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
