// Saya › Ganti Cabang (PR-84, 17 Navigation, 19 §2.16).
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { SwitchBody } from "../switch-page";

export const metadata: Metadata = { title: "Ganti Cabang — Clinic Dashboard" };

export default function Page() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Ganti Cabang" subtitle="Halaman menampilkan data cabang yang dipilih." back={{ label: "Saya", href: "/saya" }} />
      <Suspense fallback={<LoadingList rows={3} />}>
        <SwitchBody kind="branch" />
      </Suspense>
    </main>
  );
}
