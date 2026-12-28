// Piutang & Refund (UX-14, 19:116; T-078): three views — Piutang (aging per SET-41 buckets, state; beside the open receivable from t4,
// ../layout.tsx), Refund (incl. the clinic DP refunds, read-only) and Siap Dijadikan Piutang (open visits with a delivered unpaid remainder).
import { Undo2 } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { activeZone } from "../../active-zone";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { Pager } from "../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ListPage, Row, RowList } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import type { LinkTabItem } from "../../../../components/ui/link-tabs";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { ReceivableRow as Receivable } from "../../../../modules/cashier/receivables/receivables";
import { nameParts } from "../../kasir/tutup/labels";
import { refundDeadline } from "../../../../modules/cashier/refunds/deadline";
import { ListCard, NoMatch } from "../../kasir/frame";
import { loadPiutang, loadRefunds } from "../data";
import { ConvertForm } from "../forms";
import { date, NotOkState, Person, RECEIVABLE_STATE, rp } from "../frame";
import { BUCKETS, bucketHref, PiutangFigures } from "../figures";
import { RefundSearch } from "../refund-search";
import { RefundTable } from "../refund-table";

const VIEWS = [["piutang", "Piutang"], ["refund", "Refund"], ["siap", "Siap Dijadikan Piutang"]] as const;
const noWrap = (v: string) => <span className="whitespace-nowrap">{v}</span>;
// AU-money-14: the refunds by state, what still has to be done first, 50 a page, and a search over all of them.
const STATUS = [["", "Semua", null], ["siap", "Siap Dibayar", "approved"], ["menunggu", "Menunggu Persetujuan", "requested"], ["dibayar", "Selesai", "paid"], ["tidak-jadi", "Tidak Jadi", "failed"]] as const;
async function Refunds({ sp, tabs }: { sp: Record<string, string | string[] | undefined>; tabs: LinkTabItem[] }) {
  const [status, , state] = STATUS.find(([k]) => k !== "" && k === sp.status) ?? STATUS[0];
  const d = await loadRefunds({ state, page: typeof sp.hal === "string" && /^[1-9]\d{0,3}$/.test(sp.hal) ? Number(sp.hal) : 1, cabang: typeof sp.cabang === "string" ? sp.cabang : undefined });
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Piutang & Refund" />;
  const now = new Date();
  const { l } = d;
  const href = (o: { status?: string; hal?: number }) => `/piutang?${new URLSearchParams({ lihat: "refund", ...(o.status ? { status: o.status } : {}), ...(d.branch ? { cabang: d.branch } : {}), ...(o.hal && o.hal > 1 ? { hal: String(o.hal) } : {}) })}`;
  const late = l.open_since.filter((x) => refundDeadline(x.at, now, x.tz).state === "terlambat").length;
  const count = Math.max(1, Math.ceil(l.total / 50));
  const from = (l.page - 1) * 50;
  const all = d.branches.length > 1 && !d.branch;
  return (
    <ListPage as="section" title="Piutang & Refund" subtitle={late > 0 ? `${late} refund melewati tenggat tujuh hari.` : "Uang yang dikembalikan ke pasien."} tabs={tabs}
      primaryAction={d.role !== "auditor" ? { label: "Ajukan Refund", href: "/piutang/refund/baru", icon: <Undo2 aria-hidden="true" /> } : undefined}
      state={l.total === 0 && !state && !d.branch && l.page === 1 ? { kind: "empty", message: "Belum ada refund." } : { kind: "rows" }}>
      <ListCard title="Refund">
        <RefundSearch ctx={d.ctx} tz={tz} now={now.toISOString()} branches={d.branches.length > 1} masked={d.role === "auditor"} tools={<>
          {d.branches.length > 0 && <BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch ?? ""} path="/piutang" keep={{ lihat: "refund", status: status || undefined }} all />}
          <SecondTrack label="Status refund" short="Status" items={STATUS.map(([k, label]) => ({ label, count: k === "siap" && l.to_pay > 0 ? l.to_pay : undefined, href: href({ status: k }), active: k === status }))} />
        </>}>
          {l.rows.length === 0 ? <NoMatch message={from > 0 && l.total > 0 ? "Halaman ini sudah tidak ada." : "Tidak ada refund untuk filter ini."} clear="/piutang?lihat=refund" /> : (
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
              <RefundTable rows={l.rows} tz={tz} now={now.toISOString()} branches={all} />
              {count > 1 && <Pager text={`Baris ${from + 1} sampai ${from + l.rows.length} dari ${l.total}.`} pages={{ current: l.page, count, href: (hal) => href({ status, hal }) }} />}
            </div>
          )}
        </RefundSearch>
      </ListCard>
    </ListPage>
  );
}
async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const view = VIEWS.some(([v]) => v === sp.lihat) ? (sp.lihat as string) : "piutang";
  const umur = typeof sp.umur === "string" && (BUCKETS as readonly string[]).includes(sp.umur) ? sp.umur : undefined;
  const tabs = VIEWS.map(([v, l]) => ({ label: l, href: `/piutang?lihat=${v}`, active: v === view }));
  if (view === "refund") return <Refunds sp={sp} tabs={tabs} />;
  const d = await loadPiutang();
  const tz = await activeZone();
  if (d.kind !== "ok") return <NotOkState d={d} title="Piutang & Refund" />;
  const writer = d.role !== "auditor";
  if (view === "siap") {
    const rows = d.d.convertible;
    return (
      <ListPage noun="kunjungan" as="section" title="Piutang & Refund" subtitle="Kunjungan selesai yang tagihannya belum lunas." tabs={tabs}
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
  const open = all.filter((r) => r.state === "open");
  const base = settled ? all.filter((r) => r.state !== "open") : open;
  const rows = !settled && umur ? base.filter((r) => r.bucket === umur) : base;
  const who = (r: Receivable) => (r.collector ? nameParts(r.collector)[0] : "Belum ada");
  const badge = (r: Receivable) => <StatusBadge tone={RECEIVABLE_STATE[r.state][1]}>{RECEIVABLE_STATE[r.state][0]}</StatusBadge>;
  return (
    <ListPage pane noun="piutang" as="section" title="Piutang & Refund" subtitle="Tagihan yang belum dilunasi pasien." tabs={tabs} figures={open.length > 0 && <PiutangFigures rows={all} />}
      toolbar={(
        <SecondTrack label="Filter piutang" short="Umur" items={[
          { label: "Semua", href: bucketHref({}), active: !settled && !umur, count: open.length },
          ...BUCKETS.map((b) => ({ label: `${b} hari`, href: bucketHref({ umur: b }), active: !settled && b === umur, count: open.filter((r) => r.bucket === b).length })),
          { label: "Lunas & dihapus buku", href: bucketHref({ status: "selesai" }), active: settled },
        ]} />
      )}
      state={all.length === 0 ? { kind: "empty", message: "Belum ada piutang." } : rows.length === 0 && !umur ? { kind: "empty", message: settled ? "Belum ada piutang yang lunas atau dihapus." : "Tidak ada piutang yang belum lunas." }
        : rows.length === 0 ? { kind: "filtered-empty", message: "Tidak ada piutang yang cocok dengan filter.", clearHref: "/piutang" } : { kind: "rows" }}>
      <TableOrRows label={settled ? "Piutang selesai" : "Piutang belum lunas"} from="40em" rows={rows} rowKey={(r) => r.id} columns={[
        { id: "pasien", label: "Pasien", cell: (r) => <Person p={r.patient} href={`/piutang/${r.id}`} /> },
        ...(settled ? [
          { id: "dibuat", label: "Dibuat", cell: (r: Receivable) => noWrap(date(r.created_at, tz)) },
          { id: "total", label: "Total", numeric: true, cell: (r: Receivable) => noWrap(rp(r.amount)) },
          { id: "status", label: "Status", cell: badge },
        ] : [
          { id: "umur", label: "Umur", numeric: true, cell: (r: Receivable) => noWrap(`${r.age_days} hari`) },
          { id: "penagih", label: "Yang menagih", cell: who, off: (r: Receivable) => !r.collector },
          { id: "sisa", label: "Sisa", numeric: true, cell: (r: Receivable) => <span className="whitespace-nowrap font-medium">{rp(r.open)}</span> },
          ...(writer ? [{ id: "aksi", label: "Aksi", numeric: true, cell: (r: Receivable) => (
            <Link href={`/piutang/${r.id}`} prefetch={false} aria-label={`Terima Pembayaran ${r.patient?.name ?? "Pasien"}`} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}><span>Terima<span className="@min-[28rem]:@max-[42rem]:hidden"> Pembayaran</span></span></Link>
          ) }] : []),
        ]),
      ]} row={(r) => (
        <Row key={r.id} href={`/piutang/${r.id}`} title={r.patient?.name ?? "Pasien"} badge={settled ? badge(r) : undefined}
          trailing={<span className="text-sm font-medium tabular-nums">{rp(settled ? r.amount : r.open)}</span>}
          subtitle={[r.patient?.mrn, ...(settled ? [`Dibuat ${date(r.created_at, tz)}`] : [`${r.age_days} hari`, r.collector ? `Penagih ${who(r)}` : "Belum ada yang menagih"])].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function DaftarPiutang({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<ListPage pane as="section" title="Piutang & Refund" subtitle="Tagihan yang belum dilunasi pasien." tabsPlace state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
