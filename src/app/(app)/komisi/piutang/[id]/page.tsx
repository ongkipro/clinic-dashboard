// Piutang Staf, one person (UX-16; rulebook 66 and 79, 0269): what someone who left still owes of commission that was taken back, the bills they can still earn
// on, and the owner's decision: received (how, when, which proof) and waived (why). Readers: owner, finance, auditor. No patient data.
import { Wallet } from "lucide-react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { DataTable } from "../../../../../components/templates/data-table";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import type { StaffDebtEntry } from "../../../../../modules/commission/commission";
import { BATCH_READERS, loadDebt } from "../../data";
import { day, rp } from "../../labels";
import { DEBT_METHOD, debtState } from "../../piutang";
import { DebtForm } from "./form";

export const metadata: Metadata = { title: "Piutang Staf — Clinic Dashboard" };
const TITLE = "Piutang Staf";
const BACK = { label: "Rekap Komisi & Batch", href: "/komisi" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const how = (e: StaffDebtEntry) => (e.kind === "waived" ? e.reason ?? "Dihapuskan" : [e.method && DEBT_METHOD[e.method], e.received_on && day(e.received_on), e.reference && `Bukti ${e.reference}`].filter(Boolean).join(" · "));

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const d = await loadDebt(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage title={TITLE} back={BACK} state={{ kind: "permission", object: "piutang staf", page: "/komisi", roles: [...BATCH_READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") notFound();
  const c = d.d;
  const owed = c.debt.reduce((s, b) => s + Number(b.amount), 0);
  const earn = c.instalments.reduce((s, i) => s + Number(i.may_earn), 0);
  const open = c.state === "open";
  const [label, tone] = debtState({ ...c, deferred: c.entries.length > 0 && c.instalments.length > 0 });
  return (
    <DetailPage back={BACK} title={c.staff} avatar={<Wallet />} subtitle="Komisi yang sudah dibayar lalu dibatalkan, dan belum dikembalikan." status={{ tone, label }}
      facts={[["Sisa utang", rp(open ? owed : 0)], ["Utang awal", rp(Number(c.amount))], ...(c.left_at ? [["Keluar", day(c.left_at)] as [string, string]] : [])]}
      sections={[
        ...(open ? [{ id: "keputusan", label: "Keputusan Owner", bare: c.can_decide && !c.waiting, content: c.waiting
          ? <p className={muted}>Batch komisi staf ini sudah diajukan dan belum dibayar. Putuskan setelah batch itu dibayar atau ditolak.</p>
          : c.can_decide ? <DebtForm ctx={d.ctx} id={c.id} staff={c.staff} owed={owed} since={c.since} today={c.today} later={c.instalments.length > 0} />
          : <p className={muted}>Menunggu keputusan Owner.</p> }] : []),
        ...(open && c.debt.length > 1 ? [{ id: "cabang", label: "Per cabang", bare: true, content: <DataTable caption="Sisa utang per cabang" rows={c.debt} rowKey={(b) => b.branch} columns={[
          { id: "cabang", label: "Cabang", cell: (b) => b.branch }, { id: "sisa", label: "Sisa utang", numeric: true, cell: (b) => rp(Number(b.amount)), total: rp(owed) }]} /> }] : []),
        ...(open ? [{ id: "cicilan", label: "Tagihan yang masih dicicil", bare: c.instalments.length > 0, content: c.instalments.length > 0
          ? <DataTable caption="Tagihan yang masih dicicil" rows={c.instalments} rowKey={(i) => i.invoice ?? i.branch} columns={[
            { id: "tagihan", label: "Tagihan", cell: (i) => i.invoice ?? "Tanpa nomor" }, { id: "cabang", label: "Cabang", cell: (i) => i.branch },
            { id: "belum", label: "Belum dibayar", numeric: true, cell: (i) => rp(Number(i.unpaid)) },
            { id: "komisi", label: "Perkiraan komisi", numeric: true, cell: (i) => rp(Number(i.may_earn)), total: rp(earn) }]} />
          : <p className={muted}>Tidak ada. Staf ini tidak akan mendapat komisi lagi, jadi seluruh sisa utang perlu diputuskan.</p> }] : []),
        ...(c.entries.length > 0 ? [{ id: "riwayat", label: "Yang sudah diputuskan", bare: true, content: <DataTable caption="Yang sudah diputuskan" from="48em" rows={c.entries}
          rowKey={(e) => `${e.decided_at}${e.kind}${e.branch}`} columns={[
            { id: "tanggal", label: "Diputuskan", cell: (e) => `${day(e.decided_at)} · ${e.by}` }, { id: "jenis", label: "Keputusan", cell: (e) => (e.kind === "collected" ? "Diterima" : "Dihapuskan") },
            { id: "rincian", label: "Rincian", cell: how }, { id: "cabang", label: "Cabang", cell: (e) => e.branch }, { id: "nilai", label: "Nominal", numeric: true, cell: (e) => rp(Number(e.amount)) }]} /> }]
          : !open && c.reason ? [{ id: "riwayat", label: "Keputusan", content: <p className={muted}>{c.reason}</p> }] : []),
      ]}>
      {(await searchParams).diputuskan === "1" && c.entries.length > 0 && <SuccessNotice message={open ? "Keputusan dicatat. Sisanya dipotong dari komisi cicilan berikutnya." : "Keputusan dicatat. Utang staf ini selesai."} />}
    </DetailPage>
  );
}

export default function PiutangStafPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ListPage title={TITLE} state={{ kind: "loading" }}><LoadingList /></ListPage>}>
      <Body params={params} searchParams={searchParams} />
    </Suspense>
  );
}
