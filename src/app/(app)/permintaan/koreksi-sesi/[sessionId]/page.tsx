// Koreksi Sesi Paket for the treatment room (P18): the written answer of the performer, the responsible doctor or the facility head.
import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingList } from "../../../../../components/ui/states";
import { Main } from "../../../kasir/frame";
import { ReversalView } from "../../../kasir/paket-saldo/koreksi-sesi/view";

export const metadata: Metadata = { title: "Koreksi Sesi Paket — Clinic Dashboard" };
type Props = { params: Promise<{ sessionId: string }> };
const Body = async ({ params }: Props) => <ReversalView side="ruang" back={{ label: "Permintaan Klinis", href: "/permintaan" }} session={(await params).sessionId} />;
export default function JawabKoreksiSesiPage({ params }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
