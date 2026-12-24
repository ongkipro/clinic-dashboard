// Biaya Operasional & Kas Kecil (UX-22 ▸ Biaya) without an open expense: the list is @daftar/page.tsx. Here, beside it from t4, the place of the
// expense with the period's total; under the list, or beside it, where an unpaid expense is settled and that the ledger has them already.
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ChooseRecord } from "../../../../components/templates/choose-record";
import { filters, loadBiaya } from "./data";
import { BiayaTotal } from "./total";

export const metadata: Metadata = { title: "Biaya Operasional & Kas Kecil — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const link = "font-medium text-primary underline underline-offset-2";

// The same read as the list (cached), which says a refusal or a failure.
async function load(searchParams: Props["searchParams"]) {
  await connection();
  const f = filters(await searchParams);
  const d = await loadBiaya(f).catch(() => null);
  return d?.kind === "ok" ? { f, l: d.d } : null;
}

async function Total({ searchParams }: Props) {
  const x = await load(searchParams);
  return x && <BiayaTotal f={x.f} l={x.l} />;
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
      {role !== "manager" && <>Setiap biaya sudah masuk otomatis ke <Link href="/keuangan/buku-besar" className={link}>Buku Besar</Link>. Jangan dicatat lagi sebagai jurnal manual.</>}
    </p>
  );
}

export default function BiayaPage(props: Props) {
  return (
    <>
      <ChooseRecord title="Pilih biaya" text="Rincian, bukti, dan utang pemasoknya muncul di sini.">
        <Suspense fallback={null}><Total {...props} /></Suspense>
      </ChooseRecord>
      <Suspense fallback={null}><Note {...props} /></Suspense>
    </>
  );
}
