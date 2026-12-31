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
import { IntoDrawer } from "../drawer-question";
import { NoneYet } from "../split";
import type { ShiftRow } from "../../../../modules/cashier/shifts/shifts";
import { loadShifts } from "./data";
import { UndividedShifts } from "./cash-cards";
import { OpenForm } from "./forms";
import { HandoverCard } from "./handover";
import { todayAt } from "../../branch-time";
import { FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { FormSelect } from "../../../../components/ui/form-select";
import { day as dateAt } from "../labels";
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
  const { l, tz, zones } = d;
  const zoneOf = (id: string) => zones?.[id] ?? tz;
  const wide = !["manager", "fo_cashier"].includes(l.role);
  // AU-money-15: the day a shift was opened, and its cashier.
  // lazy: cash_shift_list answers with every shift, so this narrows what was read; give the function both once a clinic has thousands of them.
  const today = todayAt(tz), yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(s("tanggal") ?? "") ? s("tanggal")! : "";
  const cashiers = [...new Map(l.rows.map((r) => [r.cashier.id, nameParts(r.cashier.name)[0]])).entries()].sort((a, b) => a[1].localeCompare(b[1], "id"));
  const cashier = cashiers.find(([id]) => id === s("kasir")) ?? null;
  const rows = l.rows.filter((r) => (!day || todayAt(zoneOf(r.branch.id), new Date(r.opened_at)) === day) && (!cashier || r.cashier.id === cashier[0]));
  const now = { cabang: d.branch ?? "", status: d.state ?? "", tanggal: day, kasir: cashier?.[0] ?? "" };
  const to = (o: Partial<typeof now> & { hal?: string }) => { const p = new URLSearchParams(Object.entries({ ...now, ...o }).filter(([, x]) => x)); return p.size > 0 ? `/kasir/tutup?${p}` : "/kasir/tutup"; };
  const shown = pageOf(rows, sp.hal, 15);
  const filters = SEGMENTS.map(([k, label]) => ({ label, href: to({ status: k }), active: (d.state ?? "") === k }));
  const days = [{ label: "Semua hari", href: to({ tanggal: "" }), active: !day }, { label: "Hari ini", href: to({ tanggal: today }), active: day === today }, { label: "Kemarin", href: to({ tanggal: yesterday }), active: day === yesterday }];
  const applied = [...(day && day !== today && day !== yesterday ? [{ label: `Dibuka ${dateAt(`${day}T12:00:00Z`, "UTC")}`, clearHref: to({ tanggal: "" }) }] : []), ...(cashier ? [{ label: `Kasir: ${cashier[1]}`, clearHref: to({ kasir: "" }) }] : [])];
  const mine = d.mine && (
    <section aria-label="Shift saya" className={cn(card, "low:py-[10px]")}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className="m-0 text-base font-semibold text-foreground">Shift saya</h2>
            <StatusBadge tone={SHIFT_STATE[d.mine.state].tone}>{SHIFT_STATE[d.mine.state].label}</StatusBadge>
          </div>
          <p className="m-0 text-sm tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{`Dibuka ${when(d.mine.opened_at, tz)} · Modal awal ${rp(d.mine.opening_float)}${d.mine.auto_opened ? " (dibuka otomatis)" : ""}`}</p>
          {l.role === "finance" && d.mine.state !== "pending_approval" && <p className={muted}>Dihitung oleh Manajer cabang.</p>}
        </div>
        <Link href={`/kasir/tutup/${d.mine.id}`} className={`${buttonVariants({ variant: "default" })} no-underline`}>
          {l.role === "finance" ? "Lihat Shift" : d.mine.state === "open" ? "Tutup Kasir" : d.mine.state === "recount" ? "Hitung Ulang" : "Lihat Shift"}
        </Link>
      </div>
    </section>
  );
  const history = (
    <ListCard title="Riwayat shift" note={rows.length > 0 ? `${rows.length} shift` : undefined} tools={
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {wide && <BranchSelect ctx={d.ctx} branches={l.branches} active={d.branch ?? ""} path="/kasir/tutup" keep={{ status: now.status, tanggal: now.tanggal }} all />}
        <SecondTrack label="Status shift" short="Status" items={filters} />
        <SecondTrack label="Hari shift dibuka" short="Hari" items={days} />
        <form method="get" action="/kasir/tutup" aria-label="Filter shift" className={FILTER_FORM}>
          {now.cabang && <input type="hidden" name="cabang" value={now.cabang} />}
          {now.status && <input type="hidden" name="status" value={now.status} />}
          <FilterFields applied={applied}>
            <div className="grid min-w-0 content-start gap-1.5">
              <label className="text-sm font-medium text-foreground" htmlFor="tanggal">Tanggal dibuka</label>
              <FormDatePicker id="tanggal" name="tanggal" defaultValue={day} max={today} />
            </div>
            {cashiers.length > 1 && (
              <div className="grid min-w-0 content-start gap-1.5">
                <label className="text-sm font-medium text-foreground" htmlFor="kasir">Kasir</label>
                <FormSelect id="kasir" name="kasir" defaultValue={now.kasir}>
                  <option value="">Semua kasir</option>
                  {cashiers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </FormSelect>
              </div>
            )}
          </FilterFields>
        </form>
      </div>
    }>
      {rows.length === 0 ? (
        d.state || day || cashier ? <NoMatch message="Tidak ada shift untuk filter ini." clear={to({ status: "", tanggal: "", kasir: "" })} /> : <NoneYet message="Belum ada shift kasir." />
      ) : (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3"><div className={TIGHT}><DataTable caption="Shift kasir" from="40em" rows={shown.rows} rowKey={(r) => r.id} columns={[
          { id: "kasir", label: "Kasir", cell: (r) => {
            const [name, role] = nameParts(r.cashier.name);
            return <span className="grid min-w-24 @min-[40rem]:min-w-32 @min-[28rem]:@max-[40rem]:[&_[data-slot=avatar]]:hidden"><PersonCell name={name} detail={wide ? r.branch.name : role} href={`/kasir/tutup/${r.id}`} /></span>;
          } },
          { id: "dibuka", label: "Dibuka", cell: (r) => <><Moment tz={zoneOf(r.branch.id)} iso={r.opened_at} />{r.auto_opened && <span className="block text-xs text-muted-foreground">dibuka otomatis</span>}</> },
          { id: "ditutup", label: "Ditutup", cell: (r) => (r.closed_at ? <Moment tz={zoneOf(r.branch.id)} iso={r.closed_at} /> : "Belum ditutup"), off: (r) => !r.closed_at },
          { id: "modal", label: "Modal awal", numeric: true, cell: (r) => noWrap(rp(r.opening_float)) },
          ...(wide ? [{ id: "selisih", label: "Selisih", numeric: true, cell: (r: ShiftRow) => (r.difference == null ? "-" : r.difference === 0 ? "Cocok" : noWrap(`${r.difference < 0 ? "−" : "+"}${rp(Math.abs(r.difference))}`)), off: (r: ShiftRow) => r.difference == null }] : []),
          { id: "status", label: "Status", cell: (r) => (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
              <StatusBadge tone={SHIFT_STATE[r.state].tone}>{SHIFT_STATE[r.state].label}</StatusBadge>
              {r.state === "pending_approval" && r.escalated && <StatusBadge tone="warning">Ke Owner</StatusBadge>}
            </span>
          ) },
        ]} /></div>
        {shown.text && <Pager text={shown.text} pages={{ current: shown.current, count: shown.count, href: (n) => to({ hal: String(n) }) }} />}</div>
      )}
    </ListCard>
  );
  // A till role starts at its own drawer (the shift, or Buka Kasir), above every list state. Owner, finance and auditor rarely run a
  // till: they start at the list, and opening a drawer of their own is folded away below it.
  return (
    <ListPage noun="shift" as="section" title={TITLE} subtitle={wide ? "Buka kasir, hitung uang di laci, dan lihat riwayat shift." : "Buka shift, hitung uang di laci, lalu tutup kasir."} state={{ kind: "rows" }}>
      {d.helping && <IntoDrawer name={d.helping.name} />}
      {mine || (!wide && l.can_open && <OpenForm ctx={d.ctx} branches={null} hint={l.role === "manager" ? "own" : "auto"} waiting={d.waiting} drawers={d.drawers} />)}
      <UndividedShifts tz={tz} rows={d.undivided} />
      {d.handover && <HandoverCard tz={tz} ctx={d.ctx} h={d.handover} branch={wide ? d.branch : null} />}
      {history}
      {!mine && wide && (l.can_open ? (
        <Disclosure summary="Buka shift untuk saya sendiri" tone="heading">
          <div className="pt-2"><OpenForm ctx={d.ctx} branches={l.branches} hint="own" waiting={d.waiting} drawers={d.drawers} /></div>
        </Disclosure>
      ) : <p className={muted}>Anda hanya dapat melihat shift.</p>)}
    </ListPage>
  );
}

export default function TutupKasirPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense></Main>;
}
