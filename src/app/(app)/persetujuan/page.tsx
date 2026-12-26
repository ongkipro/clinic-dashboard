// Persetujuan without an open request (UX-26): the list is @daftar/page.tsx. Here, under it, the session corrections that wait for this person.
import type { Metadata } from "next";
import { Suspense } from "react";
import { ReversalsWaiting } from "../kasir/paket-saldo/koreksi-sesi/list";

export const metadata: Metadata = { title: "Persetujuan" };

export default function PersetujuanPage() {
  return <Suspense fallback={null}><ReversalsWaiting /></Suspense>;
}
