// Kasir ▸ DP Perlu Diputuskan (P07; rulebook 1 to 8 and 14): every booking DP that waits for a choice, a doctor, a payout or a manager, the forfeits of
// the last 12 months with their correction, and the corrections. The database decides who sees and does what; DP itself stays off until SET-10 is turned on.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { Disclosure } from "../../../../components/ui/disclosure";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { zoneOf } from "../data";
import { ListCard, Main, NotOkState } from "../frame";
import { rp, when } from "../labels";
import { loadDesk } from "./data";
import { CorrectForfeit, UndoCorrection } from "./forms";
import { FORFEIT, GROUPS } from "./model";
import { DepositRow } from "./rows";

export const metadata: Metadata = { title: "DP Perlu Diputuskan · Kasir" };
const TITLE = "DP Perlu Diputuskan";
const list = "m-0 grid min-w-0 list-none divide-y divide-border p-0";
const line = "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0";
const end = "ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-4 gap-y-2";

async function Body() {
  const d = await loadDesk();
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/kasir/dp" object="DP pasien" />;
  const { deposits, forfeited, corrections } = d.desk;
  const lead = d.role === "owner" || d.role === "manager";
  const place = (id: string) => (d.branches.length > 1 ? d.branches.find((b) => b.id === id)?.name : undefined);
  const none = d.paid.length === 0 && deposits.length === 0 && forfeited.length === 0 && corrections.length === 0;
  return (
    <>
      <ListPage as="section" title={TITLE} subtitle="DP yang menunggu pilihan pasien, dokter, atau manajer."
        state={none ? { kind: "empty", message: "Tidak ada DP yang perlu diputuskan." } : deposits.length === 0 ? { kind: "empty", message: "Semua DP sudah diputuskan." } : { kind: "rows" }} />
      <Announcement />
      {GROUPS.map((g) => ({ ...g, rows: deposits.filter((x) => x.group === g.id) })).filter((g) => g.rows.length > 0).map((g) => (
        <ListCard key={g.id} title={`${g.title} (${g.rows.length})`} note={g.note}>
          <ul className={list}>{g.rows.map((x) => <DepositRow key={x.id} tz={zoneOf(d.branches, x.branch_id)} d={x} ctx={d.ctx} role={d.role} branch={place(x.branch_id)} />)}</ul>
        </ListCard>
      ))}
      {d.paid.length > 0 && (
        <ListCard title={`DP dari Halaman Pasien (${d.paid.length})`} note="30 hari terakhir. Pembayaran latihan: jamnya jadi pasti, tetapi tidak masuk kas, laporan, atau tagihan.">
          <ul className={list}>{d.paid.map((x) => {
            const tz = zoneOf(d.branches, x.branch_id);
            return (
              <li key={x.id} className={line}>
                <PersonCell name={x.patient.name ?? "Pasien"} href={d.role === "auditor" ? undefined : `/pasien/${x.patient.id}`} detail={[x.patient.mrn, x.service, `jadwal ${when(x.starts_at, tz)}`, `dibayar ${when(x.at, tz)}`, place(x.branch_id)].filter(Boolean).join(" · ")} />
                <span className={end}>
                  <StatusBadge tone={x.flag ? "warning" : "neutral"}>{x.flag === "paid_after_expiry" ? "Masuk setelah batas, hubungi pasien" : x.flag === "paid_after_cash" ? "Dibayar dua kali, hubungi pasien" : "Latihan"}</StatusBadge>
                  <span className="text-sm font-medium tabular-nums">{rp(x.amount)}</span>
                </span>
              </li>
            );
          })}</ul>
        </ListCard>
      )}
      {forfeited.length > 0 && (
        <Disclosure summary={`DP hangus 12 bulan terakhir (${forfeited.length})`} className="rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-1 min-[700px]:px-[24px]">
          <ul className={`${list} pb-3 pt-1`}>{forfeited.map((x) => {
            const tz = zoneOf(d.branches, x.branch_id);
            return (
              <li key={x.id} className={line}>
                <ItemCell name={x.patient.name ?? "Pasien"} code={[x.patient.mrn, x.service, FORFEIT[x.code] ?? "hangus", `${when(x.at, tz)} oleh ${x.by}`, place(x.branch_id)].filter(Boolean).join(" · ")} />
                <span className={end}>
                  <span className="text-sm font-medium tabular-nums">{rp(x.amount)}</span>
                  {lead && (x.mine && d.role === "manager" ? <span className="text-xs text-muted-foreground">Anda yang menandai, minta Owner mengoreksi</span>
                    : <CorrectForfeit ctx={d.ctx} deposit={x.id} who={x.patient.name ?? "pasien"} amount={rp(x.amount)} />)}
                </span>
              </li>
            );
          })}</ul>
        </Disclosure>
      )}
      {corrections.length > 0 && (
        <Disclosure summary={`Koreksi DP hangus (${corrections.length})`} className="rounded-[var(--radius-group)] border border-border bg-card px-[16px] py-1 min-[700px]:px-[24px]">
          <ul className={`${list} pb-3 pt-1`}>{corrections.map((x) => {
            const tz = zoneOf(d.branches, x.branch_id);
            return (
              <li key={x.id} className={line}>
                <ItemCell name={x.patient.name ?? "Pasien"} badge={<StatusBadge tone={x.reversed_at ? "neutral" : "success"}>{x.reversed_at ? "Ditarik" : "Kembali ke saldo"}</StatusBadge>}
                  code={[x.patient.mrn, x.kind === "mistake" ? "salah tandai" : "keadaan darurat", x.reason, `${when(x.at, tz)} oleh ${x.by}`, place(x.branch_id)].filter(Boolean).join(" · ")} />
                <span className={end}>
                  <span className="text-sm font-medium tabular-nums">{rp(x.amount)}</span>
                  {d.role === "owner" && !x.reversed_at && <UndoCorrection ctx={d.ctx} correction={x.id} who={x.patient.name ?? "pasien"} />}
                </span>
              </li>
            );
          })}</ul>
        </Disclosure>
      )}
    </>
  );
}

export default function DpPage() {
  return <Main><Announcer><Suspense fallback={<LoadingList rows={4} />}><Body /></Suspense></Announcer></Main>;
}
