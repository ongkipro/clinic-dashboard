// Piutang & Refund (UX-14) without an open receivable: the list and the other two views are @daftar/page.tsx. Here, beside the list from t4, the
// place of the receivable with the figures and the ages (the same choice as the filter).
import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { PaneList } from "../../../components/templates/rows";
import { loadPiutang } from "./data";
import { BUCKETS, bucketHref, left, PiutangFigures } from "./figures";

export const metadata: Metadata = { title: "Piutang & Refund — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Ages({ searchParams }: Props) {
  const { umur, status } = await searchParams;
  const d = await loadPiutang().catch(() => null); // the same read as the list, which says a refusal or a failure
  if (d?.kind !== "ok") return null;
  const open = d.d.receivables.filter((r) => r.state === "open");
  if (open.length === 0) return null;
  const chosen = status === "selesai" ? null : BUCKETS.find((b) => b === umur) ?? "semua";
  const of = (rows: typeof open) => `${rows.length} piutang · ${left(rows)}`;
  return (
    <>
      <PiutangFigures rows={d.d.receivables} />
      <SectionCard id="umur-piutang" title="Umur piutang">
        <PaneList label="Umur piutang" items={[
          { key: "semua", href: bucketHref({}), title: "Semua terbuka", note: of(open), current: chosen === "semua" },
          ...BUCKETS.map((b) => ({ key: b, href: bucketHref({ umur: b }), title: `${b} hari`, note: of(open.filter((r) => r.bucket === b)), current: chosen === b })),
        ]} />
      </SectionCard>
    </>
  );
}

export default function PiutangPage(props: Props) {
  return (
    <ChooseRecord title="Pilih piutang" text="Rincian piutang dan penerimaan pembayarannya muncul di sini.">
      <Suspense fallback={null}><Ages {...props} /></Suspense>
    </ChooseRecord>
  );
}
