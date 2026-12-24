// Piutang & Refund (UX-14, 19:116; T-078): three views — Piutang (aging per SET-41 buckets, state; beside the open receivable from t4,
// ../layout.tsx), Refund (incl. the clinic DP refunds, read-only) and Siap Dijadikan Piutang (open visits with a delivered unpaid remainder).
import { Undo2 } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { ReceivableRow as Receivable } from "../../../../modules/cashier/receivables/receivables";
import { nameParts } from "../../kasir/tutup/labels";
import { refundDeadline } from "../../../../modules/cashier/refunds/deadline";
import { loadPiutang } from "../data";
import { ConvertForm } from "../forms";
import { date, NotOkState, Person, RECEIVABLE_STATE, REFUND_STATE, rp } from "../frame";
import { BUCKETS, bucketHref, PiutangFigures } from "../figures";
import { causeLabel, DEADLINE, KIND, plainDay } from "../refund-model";
import type { RefundKind } from "../../../../modules/cashier/refunds/refunds";

const VIEWS = [["piutang", "Piutang"], ["refund", "Refund"], ["siap", "Siap Dijadikan Piutang"]] as const;
const noWrap = (v: string) => <span className="whitespace-nowrap">{v}</span>;
async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const view = VIEWS.some(([v]) => v === sp.lihat) ? (sp.lihat as string) : "piutang";
  const umur = typeof sp.umur === "string" && (BUCKETS as readonly string[]).includes(sp.umur) ? sp.umur : undefined;
  const d = await loadPiutang();
  if (d.kind !== "ok") return <NotOkState d={d} title="Piutang & Refund" />;
  const writer = d.role !== "auditor";
  const tabs = VIEWS.map(([v, l]) => ({ label: l, href: `/piutang?lihat=${v}`, active: v === view }));
  if (view === "refund") {
    const now = new Date();
    // What waits for a decision or for its money: late first, then by its day (rulebook 29).
    const open = (f: (typeof d.d.refunds)[number]) => f.kind !== "deposit" && (f.state === "requested" || f.state === "approved");
    const late = d.d.refunds.filter((f) => open(f) && refundDeadline(f.requested_at, now).state === "terlambat").length;
    const rows = [...d.d.refunds].sort((x, y) => Number(open(y)) - Number(open(x)) || (open(x) ? x.requested_at.localeCompare(y.requested_at) : 0));
    type Refund = (typeof rows)[number];
    const to = (f: Refund) => (f.kind === "deposit" ? "DP booking dikembalikan (klinik membatalkan)" : f.kind === "payout" ? "Pencairan saldo" : f.destination === "balance" ? "Ke saldo pasien" : "Uang ke pasien");
    const why = (f: Refund) => [f.type && f.kind === "line" && KIND[f.type as RefundKind], causeLabel(f.cause ?? null)].filter(Boolean).join(" · ") || null;
    return (
      <ListPage as="section" title="Piutang & Refund" subtitle={late > 0 ? `${late} refund melewati tenggat tujuh hari.` : "Uang yang dikembalikan ke pasien."} tabs={tabs}
        primaryAction={writer ? { label: "Ajukan Refund", href: "/piutang/refund/baru", icon: <Undo2 aria-hidden="true" /> } : undefined}
        state={rows.length === 0 ? { kind: "empty", message: "Belum ada refund." } : { kind: "rows" }}>
        <DataTable caption="Refund" from="40em" rows={rows} rowKey={(f) => `${f.kind}-${f.id}`} columns={[
          // A returned booking deposit has no page of its own: plain text, not a link back to this list.
          { id: "pasien", label: "Pasien", cell: (f) => <Person p={f.patient} href={f.kind === "deposit" ? undefined : `/piutang/refund/${f.id}`} more={<><UntilTier at="t3">{to(f)}</UntilTier><UntilTier at="t4">{`Diajukan ${date(f.requested_at)}`}</UntilTier><UntilTier at="t4">{why(f)}</UntilTier></>} /> },
          { id: "jumlah", label: "Jumlah", numeric: true, cell: (f) => noWrap(rp(f.amount)) },
          { id: "tujuan", label: "Tujuan", at: "t3", cell: to },
          { id: "sebab", label: "Sebab", at: "t4", cell: (f) => noWrap(why(f) ?? "Tidak dicatat") },
          { id: "diajukan", label: "Diajukan", at: "t4", cell: (f) => noWrap(date(f.requested_at)) },
          { id: "tenggat", label: "Dibayar paling lambat", cell: (f) => {
            if (!open(f)) return "Selesai";
            const t = refundDeadline(f.requested_at, now);
            const mark = DEADLINE[t.state];
            return <span className="inline-flex min-w-0 flex-wrap items-center gap-2">{noWrap(plainDay(t.payBy))}{mark && <StatusBadge tone={mark.tone}>{mark.label}</StatusBadge>}</span>;
          } },
          { id: "status", label: "Status", cell: (f) => <StatusBadge tone={REFUND_STATE[f.state][1]}>{REFUND_STATE[f.state][0]}</StatusBadge> },
        ]} />
      </ListPage>
    );
  }
  if (view === "siap") {
    const rows = d.d.convertible;
    return (
      <ListPage as="section" title="Piutang & Refund" subtitle="Kunjungan selesai yang tagihannya belum lunas." tabs={tabs}
        state={rows.length === 0 ? { kind: "empty", message: "Tidak ada kunjungan dengan sisa tagihan." } : { kind: "rows" }}>
        <RowList label="Kunjungan dengan sisa tagihan">
          {rows.map((v) => (
            <WorkRow key={v.visit_id} person name={v.patient?.name ?? "Pasien"} detail={[v.patient?.mrn, `Sisa tagihan ${rp(v.amount)}`].filter(Boolean).join(" · ")}
              next={writer && d.role !== "finance" && <ConvertForm ctx={d.ctx} visit={v.visit_id} amount={v.amount} />} />
          ))}
        </RowList>
      </ListPage>
    );
  }
  // Piutang: the default list holds the open receivables (the total counts only them); "Lunas & dihapus" shows the settled ones.
  // Age only means something for an open receivable, so state and age are one row of choices.
  const all = d.d.receivables;
  const settled = sp.status === "selesai";
  const base = settled ? all.filter((r) => r.state !== "open") : all.filter((r) => r.state === "open");
  const rows = !settled && umur ? base.filter((r) => r.bucket === umur) : base;
  const who = (r: Receivable) => (r.collector ? nameParts(r.collector)[0] : "Belum ada");
  const badge = (r: Receivable) => <StatusBadge tone={RECEIVABLE_STATE[r.state][1]}>{RECEIVABLE_STATE[r.state][0]}</StatusBadge>;
  return (
    <ListPage pane as="section" title="Piutang & Refund" subtitle="Tagihan yang belum dilunasi pasien." tabs={tabs} figures={all.length > 0 && <PiutangFigures rows={all} />}
      toolbar={(
        <SecondTrack label="Filter piutang" short="Umur" items={[
          { label: "Semua", href: bucketHref({}), active: !settled && !umur },
          ...BUCKETS.map((b) => ({ label: `${b} hari`, href: bucketHref({ umur: b }), active: !settled && b === umur })),
          { label: "Lunas & dihapus buku", href: bucketHref({ status: "selesai" }), active: settled },
        ]} />
      )}
      state={all.length === 0 ? { kind: "empty", message: "Belum ada piutang." } : rows.length === 0 && !umur ? { kind: "empty", message: settled ? "Belum ada piutang yang lunas atau dihapus." : "Tidak ada piutang yang belum lunas." }
        : rows.length === 0 ? { kind: "filtered-empty", message: "Tidak ada piutang yang cocok dengan filter.", clearHref: "/piutang" } : { kind: "rows" }}>
      <TableOrRows label={settled ? "Piutang selesai" : "Piutang belum lunas"} from="40em" rows={rows} rowKey={(r) => r.id} columns={[
        { id: "pasien", label: "Pasien", cell: (r) => <Person p={r.patient} href={`/piutang/${r.id}`} /> },
        ...(settled ? [
          { id: "dibuat", label: "Dibuat", cell: (r: Receivable) => noWrap(date(r.created_at)) },
          { id: "total", label: "Total", numeric: true, cell: (r: Receivable) => noWrap(rp(r.amount)) },
          { id: "status", label: "Status", cell: badge },
        ] : [
          { id: "umur", label: "Umur", numeric: true, cell: (r: Receivable) => noWrap(`${r.age_days} hari`) },
          { id: "penagih", label: "Yang menagih", cell: who, off: (r: Receivable) => !r.collector },
          { id: "sisa", label: "Sisa", numeric: true, cell: (r: Receivable) => <span className="whitespace-nowrap font-medium">{rp(r.open)}</span> },
          ...(writer ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: Receivable) => (
            <Link href={`/piutang/${r.id}`} prefetch={false} aria-label={`Terima Pembayaran ${r.patient?.name ?? "Pasien"}`} className={`${buttonVariants({ variant: "secondary", size: "sm" })} no-underline`}><span>Terima<span className="@min-[28rem]:@max-[42rem]:hidden"> Pembayaran</span></span></Link>
          ) }] : []),
        ]),
      ]} row={(r) => (
        <Row key={r.id} href={`/piutang/${r.id}`} title={r.patient?.name ?? "Pasien"} badge={settled ? badge(r) : undefined}
          trailing={<span className="text-sm font-medium tabular-nums">{rp(settled ? r.amount : r.open)}</span>}
          subtitle={[r.patient?.mrn, ...(settled ? [`Dibuat ${date(r.created_at)}`] : [`${r.age_days} hari`, r.collector ? `Penagih ${who(r)}` : "Belum ada yang menagih"])].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function DaftarPiutang({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<ListPage pane as="section" title="Piutang & Refund" state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
