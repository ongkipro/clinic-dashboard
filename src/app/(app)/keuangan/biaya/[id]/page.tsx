// One expense (UX-22 ▸ Biaya; T-084), beside the list from t4 (../layout.tsx is its <main>): the receipt preview, the payable when Belum Dibayar, and Batalkan Biaya for the owner and
// finance (an unpaid expense reverses with its payable; a paid one cannot be reversed).
import { cn } from "cn";
import { ChevronRight, FileText, ReceiptText } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { DetailPage, ListPage } from "../../../../../components/templates/templates";
import { buttonVariants } from "../../../../../components/ui/button";
import { LoadingList, SuccessNotice } from "../../../../../components/ui/states";
import { FOR } from "../../../pembelian/labels";
import { READERS, loadExpense } from "../data";
import { ReverseForm } from "../forms";
import { day, FUNDING, PAYABLE, ROLE, rp } from "../labels";

export const metadata: Metadata = { title: "Biaya" };
const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "h-auto min-h-8 justify-self-start gap-1.5 whitespace-normal no-underline");
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
// Label above value, as many side by side as the card holds at the reader's text size: a fixed label column squeezes the value at 200 % text.
const dl = "m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14em),1fr))] gap-x-6 gap-y-3";

async function Body({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const d = await loadExpense(id);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title="Biaya" state={{ kind: "permission", object: "biaya operasional", page: "/keuangan/biaya", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind !== "ok") return <ListPage as="section" title="Biaya" state={{ kind: "empty", message: "Biaya tidak ditemukan.", action: "Kembali ke Biaya", actionHref: "/keuangan/biaya" }} />;
  const e = d.e;
  const image = e.receipt_media_type === "image/png" || e.receipt_media_type === "image/jpeg";
  const canReverse = d.d.can_reverse && e.state === "recorded" && (!e.payable || (e.payable.paid === 0 && e.payable.credited === 0));
  const facts: [string, string][] = [
    ["Tanggal", day(e.business_date)], ["Cabang", e.branch.name], ["Kategori", e.category.name], ["Jumlah", rp(Number(e.amount))],
    ["Sumber dana", FUNDING[e.funding]], ["Keterangan", e.description], ["Dicatat oleh", [e.recorded_by, ROLE[e.recorded_as] ?? e.recorded_as].filter(Boolean).join(" · ")],
  ];
  if (e.supplier) facts.splice(5, 0, ["Pemasok", e.supplier.name]);
  return (
    <DetailPage as="section" avatar={<ReceiptText />} back={{ label: "Biaya Operasional & Kas Kecil", href: "/keuangan/biaya" }} title={`${e.category.name} · ${rp(Number(e.amount))}`} subtitle={`${day(e.business_date)} · ${e.branch.name}`}
      status={e.state === "reversed" ? { tone: "neutral", label: "Dibatalkan" } : e.payable ? { tone: PAYABLE[e.payable.state][1], label: PAYABLE[e.payable.state][0] } : undefined}
      sections={[
        { id: "rincian", label: "Rincian", content: (
          <div className="grid min-w-0 gap-3">
            {sp.baru === "1" && <SuccessNotice message="Biaya dicatat." />}
            <dl className={dl}>{facts.map(([k, v]) => <div key={k} className="grid min-w-0 content-start gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{v}</dd></div>)}</dl>
          </div>
        ) },
        { id: "bukti", label: "Bukti", content: !e.has_receipt ? <p className={muted}>Tanpa bukti.</p> : (
          <div className="grid min-w-0 gap-2">
            {image && (
              // eslint-disable-next-line @next/next/no-img-element -- a private, per-request receipt; never optimized or cached
              <img src={`/keuangan/biaya/bukti/${e.id}`} alt={`Bukti biaya ${e.category.name} ${day(e.business_date)}`} className="max-h-[420px] w-auto max-w-full rounded-[var(--radius-field)] object-contain" />
            )}
            <a href={`/keuangan/biaya/bukti/${e.id}`} className={button}><FileText aria-hidden="true" className="size-4 shrink-0" />{`Buka ${e.receipt_file_name ?? "bukti"}`}</a>
          </div>
        ) },
        ...(e.payable ? [{ id: "utang", label: "Utang pemasok", side: true, content: (
          <div className="grid min-w-0 content-start gap-2">
            <p className="m-0 text-sm [overflow-wrap:anywhere]">{`Faktur ${e.payable.number} · jatuh tempo ${day(e.payable.due_date)}`}</p>
            <p className={muted}>{`Dibayar ${rp(Number(e.payable.paid))} dari ${rp(Number(e.amount))}`}</p>
            {d.role !== "auditor" && <Link href={`/pembelian/utang/${e.payable.invoice_id}`} className={button}>{`${FOR.pay.includes(d.role as "finance") && e.payable.state === "open" ? "Bayar" : "Lihat"} di Pembelian › Utang`}<ChevronRight aria-hidden="true" className="size-4 shrink-0" /></Link>}
          </div>
        ) }] : []),
        ...(canReverse ? [{ id: "batalkan", label: "Batalkan biaya", side: true, content: (
          <div className="grid min-w-0 gap-2">
            <p className={muted}>{e.payable ? "Biaya dan utang pemasoknya dibatalkan bersama. Catatan tetap tersimpan." : "Biaya tidak dihitung lagi. Catatan tetap tersimpan."}</p>
            <ReverseForm ctx={d.ctx} expense={e.id} amount={Number(e.amount)} />
          </div>
        ) }] : []),
        ...(d.role === "manager" && !d.d.can_reverse && e.state === "recorded" ? [{ id: "batalkan", label: "Ada yang salah?", side: true, content: (
          <p className={muted}>Hanya Owner atau Keuangan yang bisa membatalkan biaya. Beri tahu mereka apa yang salah, lalu catat biaya yang benar.</p>
        ) }] : []),
        ...(d.d.can_reverse && e.state === "recorded" && !canReverse ? [{ id: "batalkan", label: "Batalkan biaya", side: true, content: (
          <p className={muted}>Utang biaya ini sudah dibayar sebagian atau lunas, jadi biaya tidak dapat dibatalkan.</p>
        ) }] : []),
      ]} />
  );
}

export default function ExpensePage(props: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense>;
}
