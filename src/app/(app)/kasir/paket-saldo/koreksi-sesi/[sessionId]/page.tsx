// Koreksi Sesi Paket for the cashier side and the owner (P18): request, status, the owner's decision.
import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingList } from "../../../../../../components/ui/states";
import { Main } from "../../../frame";
import { ReversalView } from "../view";

export const metadata: Metadata = { title: "Koreksi Sesi Paket — Clinic Dashboard" };
type Props = { params: Promise<{ sessionId: string }> };
const Body = async ({ params }: Props) => <ReversalView side="kasir" back={{ label: "Paket & Saldo", href: "/kasir/paket-saldo" }} session={(await params).sessionId} />;
export default function KoreksiSesiPage({ params }: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} />}><Body params={params} /></Suspense></Main>;
}
