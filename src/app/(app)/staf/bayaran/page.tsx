// Rekap Bayaran (PF-2, PR-23, 0500): one month for the whole clinic. Per person uang duduk (from Kehadiran), typed bonuses and deductions, the approved commission
// batch, and what is paid; what still blocks; Ajukan ke Owner, Tandai Dibayar, CSV. ?staf= opens the shifts and the typed lines of one person. Owner, finance, auditor.
import { connection } from "next/server";
import { cn } from "cn";
import { Banknote, ListChecks, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { SectionCard } from "../../../../components/dashboard/section-card";
import { ROLE_LABEL } from "../../../../components/shell/nav";
import { type DataColumn } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { DetailPage, KpiRow, ListPage, type ListState } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { FormNotice } from "../../../../components/ui/form-notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { SuccessNotice } from "../../../../components/ui/states";
import type { PayDetail, PayMonth, PayPerson } from "../../../../modules/pay/pay";
import { DateSteps } from "../../jadwal/daftar/view";
import { LIMIT_REACHED } from "../../keuangan/export-refusal";
import { day, METHOD, rp } from "../../komisi/labels";
import { bracketRole } from "../roles";
import { loadPay, loadPayPerson, monthOf, thisMonth } from "./data";
import { ItemSheet, PaySheetForm, RemoveItem, SendSheet } from "./forms";
import { addMonths, BASIS, blockText, KIND, less, monthName, READERS, STATE } from "./labels";
import { ShiftTable } from "./shifts";

export const metadata: Metadata = { title: "Rekap Bayaran" };
const HEAD = { title: "Rekap Bayaran", subtitle: "Uang duduk, bonus, potongan, dan komisi setiap orang dalam satu slip per bulan." };
const PATH = "/staf/bayaran";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Q = { bulan?: string; staf?: string; ekspor?: string; dibayar?: string };
const roleNames = (roles: readonly string[]) => roles.map((r) => ROLE_LABEL[r as Role] ?? r).join(", ");
const inBracket = (roles: readonly string[]) => bracketRole(roles.map((role) => ({ role: role as Role })));
const signed = (n: number) => (n === 0 ? "-" : rp(n));
const sum = (rows: PayPerson[], of: (p: PayPerson) => number) => rows.reduce((a, p) => a + of(p), 0);
const seat = (p: PayPerson) => p.seat_paid + p.correction;
const extra = (p: PayPerson) => p.bonus + p.addition;
const off = (p: PayPerson) => less(p.deduction + p.tax);
/** The card says the words of the columns under it: one of them, or both when both are there. */
const extras = (rows: PayPerson[]) => (rows.some((p) => off(p) !== 0) ? (rows.some((p) => extra(p) !== 0) ? "Bonus dan potongan" : "Potongan dan pajak") : "Bonus dan tambahan");

function columns(rows: PayPerson[], href: (p: PayPerson) => string, apart: boolean): [DataColumn<PayPerson>, ...DataColumn<PayPerson>[]] {
  const col = (id: string, label: string, of: (p: PayPerson) => number, at?: "t4" | "t5"): DataColumn<PayPerson> => ({ id, label, numeric: true, at, cell: (p) => signed(of(p)), total: rp(sum(rows, of)) });
  return [
    { id: "staf", label: "Staf", cell: (p) => <PersonCell name={p.staff} staffId={p.staff_id} role={inBracket(p.roles)} href={href(p)}
      detail={<><span>{p.waits ? "Di bawah nol, ikut bulan depan" : p.left ? `${roleNames(p.roles)}, sudah keluar` : roleNames(p.roles)}</span></>} /> },
    { id: "hadir", label: "Hadir", numeric: true, total: `${sum(rows, (p) => p.shifts)} kali`, cell: (p) => (p.shifts === 0 ? "-" : `${p.shifts} kali`) },
    { id: "duduk", label: "Uang duduk", numeric: true, total: rp(sum(rows, seat)), cell: (p) => <span className="grid justify-items-end">{signed(seat(p))}<span className="text-xs text-muted-foreground">
      {p.correction !== 0 ? `koreksi ${rp(p.correction)}` : p.seat > p.seat_paid ? `dari ${rp(p.seat)}, komisi lebih dulu` : ""}</span></span> },
    ...(rows.some((p) => extra(p) !== 0) ? [col("bonus", "Bonus dan tambahan", extra)] : []),
    ...(rows.some((p) => off(p) !== 0) ? [col("potongan", "Potongan dan pajak", off)] : []),
    ...(apart ? [] : [col("komisi", "Komisi", (p) => p.commission - p.withheld)]),
    { id: "total", label: "Dibayarkan", numeric: true, total: rp(sum(rows.filter((p) => !p.waits), (p) => p.total)), cell: (p) => <span className="font-semibold">{rp(p.total)}</span> },
  ];
}

function Steps({ d }: { d: PayMonth }) {
  const setup = [
    !d.screens && { text: "Uang duduk dihitung dari Kehadiran, dan belum ada cabang yang memakai layar kode.", ...(d.role === "owner" ? { href: "/staf/kehadiran", label: "Buka Kehadiran" } : {}) },
    d.screens && !d.rates && { text: "Belum ada orang yang diatur mendapat uang duduk.", ...(d.role !== "auditor" ? { href: `${PATH}/tarif`, label: "Atur Uang Duduk" } : {}) },
  ].filter((x) => !!x);
  const items = [...(d.sent_back !== null ? [{ text: `Owner mengembalikan rekap ini: ${d.sent_back}` }] : []), ...setup, ...d.blocks.map((b) => blockText(b, d, day))];
  if (items.length === 0) return null;
  return (
    <SectionCard id="langkah" title="Sebelum diajukan">
      <ul className="m-0 grid min-w-0 list-none gap-2 p-0">
        {items.map((x: { text: string; href?: string; label?: string }) => (
          <li key={x.text} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
            <span className="min-w-0 max-w-[65ch] flex-[1_1_18rem] [overflow-wrap:anywhere]">{x.text}</span>
            {x.href && <Link href={x.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{x.label}</Link>}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

async function One({ month, staf }: { month: string; staf: string }) {
  const p = await loadPayPerson(month, staf);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind !== "ok") notFound();
  const d = p.d;
  const s = d.sums;
  const write = d.role === "finance" && d.state === "draft";
  const facts: PayDetail["shifts"] = d.shifts;
  return (
    <Announcer>
      <DetailPage as="section" back={{ label: HEAD.title, href: `${PATH}?bulan=${month}` }} title={d.staff} subtitle={`${roleNames(d.roles)} · Rekap Bayaran ${monthName(month)}`}
        status={{ tone: STATE[d.state][1], label: STATE[d.state][0] }}
        actionSlot={write ? <ItemSheet ctx={p.ctx} period={month} month={monthName(month)} staff={{ id: d.staff_id, name: d.staff }} branches={d.branches} home={d.home} prominent /> : undefined}
        secondary={d.state === "paid" && s ? [{ label: "Buka Slip", href: `${PATH}/slip/${d.sheet_id}/${d.staff_id}`, icon: <ReceiptText aria-hidden="true" /> }] : undefined}
        sections={[
          { id: "jumlah", label: "Yang dibayarkan", side: true, content: s ? (
            <dl className="m-0 grid min-w-0 gap-2 text-sm">
              {([["Uang duduk", s.seat_paid], ...d.corrections.map((c): [string, number] => [`Koreksi uang duduk ${monthName(c.period)}`, c.paid]), ["Bonus", s.bonus], ["Tambahan", s.addition], ["Potongan", less(s.deduction)], ["Pajak dipotong", less(s.tax)],
                [d.batch_apart ? "Komisi, dibayar terpisah" : "Komisi", s.commission - s.withheld]] as [string, number][]).filter(([, v]) => v !== 0).map(([l, v]) => (
                <div key={l} className="flex min-w-0 items-baseline justify-between gap-3"><dt className="min-w-0 text-muted-foreground">{l}</dt><dd className="m-0 shrink-0 tabular-nums">{rp(v)}</dd></div>
              ))}
              <div className="flex min-w-0 items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold"><dt>Dibayarkan</dt><dd className="m-0 shrink-0 tabular-nums">{rp(s.total)}</dd></div>
            </dl>
          ) : <p className={muted}>Belum ada bayaran untuk bulan ini.</p> },
          { id: "duduk", label: "Uang duduk", bare: facts.length > 0, content: facts.length > 0 ? <ShiftTable shifts={facts} period={month} />
            : <p className={muted}>{d.rate ? "Belum ada jadwal kerja yang dihadiri bulan ini." : "Orang ini tidak mendapat uang duduk."}</p> },
          { id: "baris", label: "Bonus, potongan, dan pajak", content: d.items.length === 0 ? <p className={muted}>Belum ada.</p> : (
            <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {d.items.map((i) => (
                <WorkRow key={i.id} name={`${KIND[i.kind]} ${rp(i.kind === "deduction" || i.kind === "tax" ? -i.amount : i.amount)}`} detail={[i.reason, d.branches.length > 1 && i.branch, `dicatat ${i.by}`].filter(Boolean).join(" · ")}>
                  {write && <RemoveItem ctx={p.ctx} item={i.id} label={`${KIND[i.kind]} ${rp(i.amount)}`} />}
                </WorkRow>
              ))}
            </ul>
          ) },
        ]}>
        {d.rate ? <p className={muted}>{`Uang duduk ${rp(d.rate)} per kehadiran. ${d.basis === "higher" ? `${BASIS.higher}, dihitung untuk satu bulan.${s && s.seat > 0 ? ` Uang duduk ${rp(s.seat)}, komisi ${rp(s.earned)}.` : ""}` : `${BASIS.plus}.`}`}</p> : null}
        <Announcement />
      </DetailPage>
    </Announcer>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  await connection(); // the time below is the time of the request
  const q = await searchParams;
  const month = monthOf(q.bulan);
  if (q.staf) return <One month={month} staf={q.staf} />;
  const p = await loadPay(month);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage {...HEAD} as="section" state={{ kind: "permission", object: "rekap bayaran", page: PATH, roles: [...READERS] as Role[], role: p.role }} />;
  if (p.kind !== "ok") return <ListPage {...HEAD} as="section" state={{ kind: "error", message: "Rekap bayaran belum bisa dimuat.", retryHref: PATH }} />;
  const { d } = p;
  const finance = d.role === "finance";
  const apart = d.batch?.apart ?? false;
  // A commission batch paid by itself leaves nothing here for who has no shift and no typed line.
  const rows = apart ? d.people.filter((x) => x.shifts > 0 || x.typed || x.total !== 0 || seat(x) !== 0) : d.people;
  const paid = rows.filter((x) => !x.waits);
  const total = sum(paid, (x) => x.total);
  const commission = apart ? 0 : sum(paid, (x) => x.commission - x.withheld);
  const own = sum(paid, (x) => seat(x) + extra(x) + off(x));
  const href = (o: Record<string, string>) => `${PATH}?${new URLSearchParams({ bulan: month, ...o })}`;
  const ready = finance && d.state === "draft" && d.blocks.length === 0 && paid.some((x) => x.typed || seat(x) !== 0);
  const state: ListState = rows.length > 0 ? { kind: "rows" } : { kind: "empty", message: apart ? `Komisi ${monthName(month)} sudah dibayar terpisah. Belum ada uang duduk atau bonus.` : `Belum ada uang duduk, bonus, atau komisi pada ${monthName(month)}.` };
  const step = ready ? <SendSheet ctx={p.ctx} period={month} month={monthName(month)} seen={d.seen} waits={rows.filter((x) => x.waits).map((x) => x.staff)}
      lines={[`${paid.length} orang`, `Uang duduk ${rp(sum(paid, seat))}`, ...(sum(paid, extra) ? [`Bonus dan tambahan ${rp(sum(paid, extra))}`] : []), ...(sum(paid, off) ? [`Potongan dan pajak ${rp(sum(paid, off))}`] : []), ...(commission ? [`Komisi ${rp(commission)}`] : []), `Dibayarkan ${rp(total)}`]} />
    : finance && d.state === "approved" && d.tax_on ? <Link href={`${PATH}/bayar?bulan=${month}`} className={cn(buttonVariants(), "no-underline")}>Catat Pembayaran dan Pajak</Link>
    : finance && d.state === "approved" ? <PaySheetForm ctx={p.ctx} sheet={d.id!} period={month} month={monthName(month)} total={rp(total)} commission={commission ? rp(commission) : null} />
    : d.role === "owner" && d.state === "pending_approval" && !d.submitted_by_me ? <Link href={`/persetujuan/${d.approval_id}`} className={cn(buttonVariants(), "no-underline")}><ListChecks aria-hidden="true" />Putuskan</Link>
    : undefined;
  const add = finance && d.state === "draft" ? <ItemSheet ctx={p.ctx} period={month} month={monthName(month)} people={p.people} branches={p.branches} prominent={!step} /> : null;
  const said = d.state === "pending_approval" ? `Diajukan ${d.submitted_by} ${day(d.submitted_at!)}.${d.role === "owner" ? "" : " Menunggu keputusan Owner."}` : d.state === "approved" ? (finance ? "Disetujui Owner. Kirim uangnya, lalu tandai dibayar." : "Disetujui. Menunggu Keuangan membayar.")
    : d.state === "paid" ? `Dibayar ${day(d.paid_on!)}, ${METHOD[d.paid_method!].toLowerCase()}.` : null;
  return (
    <Announcer>
      <ListPage as="section" noun="staf" {...HEAD} subtitle={`${monthName(month)}, ${day(d.first_day)} sampai ${day(d.last_day)}.${said ? ` ${said}` : ""}`} state={state}
        actionSlot={step || add ? <div className="flex min-w-0 flex-wrap gap-2">{add}{step}</div> : undefined}
        secondary={d.role === "auditor" ? undefined : [{ label: "Uang Duduk", href: `${PATH}/tarif`, icon: <Banknote aria-hidden="true" /> }]}
        exportHref={rows.length > 0 ? `${PATH}/ekspor?bulan=${month}` : undefined}
        branch={<div className="flex min-w-0 flex-wrap items-center gap-3">
          <DateSteps prev={href({ bulan: addMonths(month, -1) })} next={month >= thisMonth() ? undefined : href({ bulan: addMonths(month, 1) })} pick={{ by: "month", at: month, max: thisMonth(), href: href({ bulan: "TANGGAL" }) }}>{monthName(month)}</DateSteps>
          <StatusBadge tone={STATE[d.state][1]}>{STATE[d.state][0]}</StatusBadge>
        </div>}
        figures={rows.length > 0 ? <KpiRow items={[
          { label: "Dibayarkan", value: rp(total), basis: `${paid.length} orang` },
          { label: "Uang duduk", value: rp(sum(paid, seat)), basis: `${sum(paid, (x) => x.shifts)} kali hadir` },
          { label: extras(paid), value: rp(sum(paid, (x) => extra(x) + off(x))), basis: own === sum(paid, seat) ? "Belum ada yang diisi" : "Diisi Keuangan" },
          { label: "Komisi", value: rp(commission), basis: apart ? "Sudah dibayar terpisah" : d.batch ? "Dari batch yang disetujui" : "Belum ada batch" },
        ]} /> : undefined}
        side={d.branches.length > 1 ? { from: "t5", below: true, content: (
          <SectionCard id="biaya-cabang" title="Biaya per cabang" description="Tanpa komisi, yang dicatat dari batchnya sendiri.">
            <dl className="m-0 grid min-w-0 gap-2 text-sm">{d.branches.map((b) => <div key={b.branch_id} className="flex min-w-0 items-baseline justify-between gap-3"><dt className="min-w-0 [overflow-wrap:anywhere]">{b.branch}</dt><dd className="m-0 shrink-0 tabular-nums">{rp(b.cost)}</dd></div>)}</dl>
          </SectionCard>
        ) } : undefined}>
        <TableOrRows label="Bayaran per orang" columns={columns(rows, (x) => href({ staf: x.staff_id }), apart)} rows={rows} rowKey={(x) => x.staff_id} row={(x) => (
          <WorkRow key={x.staff_id} person staffId={x.staff_id} name={x.staff} role={inBracket(x.roles)} href={href({ staf: x.staff_id })} next={<span className="font-semibold tabular-nums">{rp(x.total)}</span>}
            detail={[x.waits && "di bawah nol, ikut bulan depan", x.shifts && `hadir ${x.shifts} kali`, seat(x) && `uang duduk ${rp(seat(x))}`, extra(x) && `bonus ${rp(extra(x))}`, off(x) && `potongan ${rp(off(x))}`, !apart && x.commission && `komisi ${rp(x.commission - x.withheld)}`].filter(Boolean).join(" · ")} />
        )} />
      </ListPage>
      {d.state === "draft" && <Steps d={d} />}
      {q.dibayar === "1" && d.state === "paid" && <SuccessNotice message="Rekap ditandai dibayar. Setiap orang bisa membuka slipnya di Bayaran Saya." />}
      {q.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      <Announcement />
    </Announcer>
  );
}

export default function BayaranPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage {...HEAD} as="section" state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
