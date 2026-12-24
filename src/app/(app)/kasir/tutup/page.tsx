// Shift Kasir, formerly Tutup Kasir (UX-15, 19 row, PR-19; T-085): the actor's current shift (open, waiting or in recount) with Buka Kasir when none, and the
// shifts the role reads — an FO/cashier its own, a manager its branch, owner/finance/auditor any branch — by state.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, pageOf, Pager } from "../../../../components/templates/data-table";
import { PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { SecondTrack } from "../../../../components/templates/own-tabs";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { card, ListCard, Main, Moment, muted, NoMatch, TIGHT } from "../frame";
import { NoneYet } from "../split";
import type { ShiftRow } from "../../../../modules/cashier/shifts/shifts";
import { loadShifts } from "./data";
import { UndividedShifts } from "./cash-cards";
import { OpenForm } from "./forms";
import { nameParts, rp, SEGMENTS, SHIFT_STATE, when } from "./labels";

export const metadata: Metadata = { title: "Shift Kasir" };
const TITLE = "Shift Kasir"; // DEC-138 (8): the page is "Shift Kasir"; the closing button keeps "Tutup Kasir"
const noWrap = (v: string) => <span className="whitespace-nowrap">{v}</span>;

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const d = await loadShifts({ branch: s("cabang"), state: s("status") });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="tutup kasir" page="/kasir/tutup" role={d.role} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const l = d.l;
  const wide = !["manager", "fo_cashier"].includes(l.role);
  const q = (st: string) => `/kasir/tutup?${new URLSearchParams({ ...(d.branch ? { cabang: d.branch } : {}), ...(st ? { status: st } : {}) })}`;
  const shown = pageOf(l.rows, sp.hal, 15);
  const filters = SEGMENTS.map(([k, label]) => ({ label, href: q(k), active: (d.state ?? "") === k }));
  const mine = d.mine && (
    <section aria-label="Shift saya" className={cn(card, "low:py-[10px]")}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="m-0 text-base font-semibold text-foreground">Shift saya</h2>
            <StatusBadge tone={SHIFT_STATE[d.mine.state].tone}>{SHIFT_STATE[d.mine.state].label}</StatusBadge>
          </div>
          <p className="m-0 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{`Dibuka ${when(d.mine.opened_at)} · Modal awal ${rp(d.mine.opening_float)}${d.mine.auto_opened ? " (dibuka otomatis)" : ""}`}</p>
        </div>
        <Link href={`/kasir/tutup/${d.mine.id}`} className={`${buttonVariants({ variant: "default" })} no-underline`}>
          {d.mine.state === "open" ? "Tutup Kasir" : d.mine.state === "recount" ? "Hitung Ulang" : "Lihat Shift"}
        </Link>
      </div>
    </section>
  );
  const history = (
    <ListCard title="Riwayat shift" note={l.rows.length > 0 ? `${l.rows.length} shift` : undefined} tools={
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {wide && <BranchSelect ctx={d.ctx} branches={l.branches} active={d.branch ?? ""} path="/kasir/tutup" keep={{ status: d.state ?? undefined }} all />}
        <SecondTrack label="Status shift" short="Status" items={filters} />
      </div>
    }>
      {l.rows.length === 0 ? (
        d.state ? <NoMatch message="Tidak ada shift untuk filter ini." clear={q("")} /> : <NoneYet message="Belum ada shift kasir." />
      ) : (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"><div className={TIGHT}><DataTable caption="Shift kasir" from="40em" rows={shown.rows} rowKey={(r) => r.id} columns={[
          { id: "kasir", label: "Kasir", cell: (r) => {
            const [name, role] = nameParts(r.cashier.name);
            return <span className="grid min-w-24 @min-[40rem]:min-w-32 @min-[28rem]:@max-[40rem]:[&_[data-slot=avatar]]:hidden"><PersonCell name={name} detail={wide ? r.branch.name : role} href={`/kasir/tutup/${r.id}`} /></span>;
          } },
          { id: "dibuka", label: "Dibuka", cell: (r) => <><Moment iso={r.opened_at} />{r.auto_opened && <span className="block text-xs text-muted-foreground">dibuka otomatis</span>}</> },
          { id: "ditutup", label: "Ditutup", cell: (r) => (r.closed_at ? <Moment iso={r.closed_at} /> : "Belum ditutup"), off: (r) => !r.closed_at },
          { id: "modal", label: "Modal awal", numeric: true, cell: (r) => noWrap(rp(r.opening_float)) },
          ...(wide ? [{ id: "selisih", label: "Selisih", numeric: true, cell: (r: ShiftRow) => (r.difference == null ? "" : r.difference === 0 ? "Cocok" : noWrap(`${r.difference < 0 ? "−" : "+"}${rp(Math.abs(r.difference))}`)), off: (r: ShiftRow) => !r.difference }] : []),
          { id: "status", label: "Status", cell: (r) => (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
              <StatusBadge tone={SHIFT_STATE[r.state].tone}>{SHIFT_STATE[r.state].label}</StatusBadge>
              {r.state === "pending_approval" && r.escalated && <StatusBadge tone="warning">Ke Owner</StatusBadge>}
            </span>
          ) },
        ]} /></div>
        {shown.text && <Pager text={shown.text} pages={{ current: shown.current, count: shown.count, href: (n) => `${q(d.state ?? "")}&hal=${n}` }} />}</div>
      )}
    </ListCard>
  );
  // A till role starts at its own drawer (the shift, or Buka Kasir), above every list state. Owner, finance and auditor rarely run a
  // till: they start at the list, and opening a drawer of their own is folded away below it.
  return (
    <ListPage as="section" title={TITLE} subtitle={wide ? "Buka kasir, hitung uang di laci, dan lihat riwayat shift." : "Buka shift, hitung uang di laci, lalu tutup kasir."} state={{ kind: "rows" }}>
      {mine || (!wide && l.can_open && <OpenForm ctx={d.ctx} branches={null} hint={l.role === "manager" ? "own" : "auto"} waiting={d.waiting} />)}
      <UndividedShifts rows={d.undivided} />
      {history}
      {!mine && wide && (l.can_open ? (
        <Disclosure summary="Buka shift untuk saya sendiri" tone="heading">
          <div className="pt-2"><OpenForm ctx={d.ctx} branches={l.branches} hint="own" waiting={d.waiting} /></div>
        </Disclosure>
      ) : <p className={muted}>Anda hanya dapat melihat shift.</p>)}
    </ListPage>
  );
}

export default function TutupKasirPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
