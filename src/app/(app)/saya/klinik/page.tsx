// Saya › Ganti Klinik (PR-84, 17 Navigation, 19 §2.16).
import type { Metadata } from "next";
import { Suspense } from "react";
import { PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { SwitchBody } from "../switch-page";

export const metadata: Metadata = { title: "Ganti Klinik" };

export default function Page({ searchParams }: { searchParams: Promise<{ mulai?: string | string[] }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

// `mulai`: the question after a sign-in on a device without a valid choice (masuk/after.ts), not a change from Saya.
async function Body({ searchParams }: { searchParams: Promise<{ mulai?: string | string[] }> }) {
  const first = (await searchParams).mulai === "1";
  return (
    <>
      {first ? (
        <PageTitle title="Anda bekerja untuk klinik mana sekarang?" subtitle="Pilihan ini diingat di perangkat ini. Anda bisa menggantinya kapan saja dari menu Saya." />
      ) : (
        <PageTitle title="Ganti Klinik" subtitle="Klinik di sini adalah perusahaan (PT) tempat akun Anda terdaftar." />
      )}
      <SwitchBody kind="clinic" first={first} />
    </>
  );
}
