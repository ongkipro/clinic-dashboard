// Saya › Ganti Cabang (PR-84, 17 Navigation, 19 §2.16).
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { SwitchBody } from "../switch-page";

export const metadata: Metadata = { title: "Ganti Cabang — Clinic Dashboard" };

export default function Page() {
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 gap-4">
      <PageTitle title="Ganti Cabang" />
      <Suspense fallback={<LoadingList rows={3} />}>
        <SwitchBody kind="branch" />
      </Suspense>
    </main>
  );
}
