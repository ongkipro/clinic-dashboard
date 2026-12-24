// Permintaan Klinis without an open request (UX-27): the list is @daftar/page.tsx. Here, beside it from t4 and under it before, what the same person
// also decides: the Tukar Sesi Paket requests from Kasir (HYG-AUDIT-22; doctor and facility head, on Menunggu) and the session corrections.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { WorklistRefresh } from "../../../components/ui/worklist-refresh";
import { ReversalsWaiting } from "../kasir/paket-saldo/koreksi-sesi/list";
import { loadList, SUBSTITUTION_DECIDERS } from "./data";
import { SubstitutionSection } from "./forms";

export const metadata: Metadata = { title: "Permintaan Klinis — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Swaps({ searchParams }: Props) {
  if ((await searchParams).status === "diputuskan") return null;
  const d = await loadList("pending").catch(() => null); // the same read as the list, which says that it failed
  // Kept in its place also when it is empty, so the result message of the last decision stays.
  return d?.kind === "ok" && SUBSTITUTION_DECIDERS.has(d.role)
    ? <div id="tukar-sesi" className="grid min-w-0 scroll-mt-20 empty:hidden"><SubstitutionSection ctx={d.ctx} rows={d.substitutions} /></div> : null;
}

export default function PermintaanPage(props: Props) {
  return (
    <>
      <Suspense fallback={null}><Swaps {...props} /></Suspense>
      <ChooseRecord title="Pilih permintaan" text="Isi permintaan dan tombol keputusannya muncul di sini." />
      <Suspense fallback={null}><ReversalsWaiting /></Suspense>
      <WorklistRefresh />
    </>
  );
}
