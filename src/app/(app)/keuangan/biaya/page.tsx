// Biaya Operasional & Kas Kecil (UX-22 ▸ Biaya) without an open expense: the list is @daftar/page.tsx. Here, under it,
// where an unpaid expense is settled and that the ledger has them already.
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { filters, loadBiaya } from "./data";
import { rp } from "./labels";

export const metadata: Metadata = { title: "Biaya Operasional & Kas Kecil" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const link = "font-medium text-primary underline underline-offset-2";

// The same read as the list (cached), which says a refusal or a failure.
async function load(searchParams: Props["searchParams"]) {
  await connection();
  const f = filters(await searchParams);
  const d = await loadBiaya(f).catch(() => null);
  return d?.kind === "ok" ? { l: d.d, unposted: d.unposted } : null;
}

async function Note({ searchParams }: Props) {
  const x = await load(searchParams);
  if (!x) return null;
  const { role, can_record } = x.l;
  return (
    <p className="m-0 max-w-[80ch] text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {!can_record && "Mode baca: peran ini melihat biaya tanpa mencatat. "}
      {role !== "auditor" && <>Biaya yang belum dibayar dilunasi di{" "}<Link href="/pembelian/utang" className={link}>Utang Pemasok</Link>. </>}
      {/* expenses already post as automatic journals (ExpenseRecorded, 0100 → 0123): say so, or finance books them again by hand.
          Buku Besar refuses a manager, so no link there. */}
      {role !== "manager" && <>Setiap biaya masuk otomatis ke <Link href="/keuangan/buku-besar" className={link}>Buku Besar</Link>. Jangan dicatat lagi sebagai jurnal manual. </>}
      {/* MW-4: the two totals are compared; the ledger account also holds what is no expense of this page (CashDifferenceApproved, a manual journal) */}
      {x.unposted.count > 0 && `${x.unposted.count} biaya (${rp(x.unposted.amount)}) masih menunggu masuk Buku Besar. `}
      {role !== "manager" && "Akun Beban operasional cabang di sana juga memuat selisih kas dan jurnal manual, dan biaya yang dibatalkan dikurangi pada hari pembatalannya. Jadi totalnya bisa berbeda."}
    </p>
  );
}

export default function BiayaPage(props: Props) {
  return <Suspense fallback={null}><Note {...props} /></Suspense>;
}
