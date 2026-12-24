// Persetujuan without an open request (UX-26): the list is @daftar/page.tsx. Here, beside it from t4, the place of the request with the kinds
// that wait and their counts (the same choice as the filter); under the list, or beside it, the session corrections that wait for this person.
import type { Metadata } from "next";
import { Suspense } from "react";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { PaneList } from "../../../components/templates/rows";
import { ReversalsWaiting } from "../kasir/paket-saldo/koreksi-sesi/list";
import { loadInbox } from "./data";

export const metadata: Metadata = { title: "Persetujuan — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Kinds({ searchParams }: Props) {
  const { jenis } = await searchParams;
  const p = await loadInbox(typeof jenis === "string" ? jenis : undefined).catch(() => null); // the same read as the list, which says that it failed
  if (p?.kind !== "ok" || p.types.length < 2) return null;
  const chosen = p.types.find((t) => t.key === p.type);
  return (
    <SectionCard id="jenis-permintaan" title="Jenis permintaan">
      <PaneList label="Jenis permintaan" items={[
        { key: "semua", href: "/persetujuan", title: "Semua jenis", note: `${p.types.reduce((n, t) => n + t.count, 0)} menunggu`, current: !chosen },
        ...p.types.map((t) => ({ key: t.key, href: `/persetujuan?jenis=${encodeURIComponent(t.key)}`, title: t.label, note: `${t.count} menunggu`, current: t.key === chosen?.key })),
      ]} />
    </SectionCard>
  );
}

export default function PersetujuanPage(props: Props) {
  return (
    <>
      <ChooseRecord title="Pilih permintaan" text="Isi permintaan dan tombol keputusannya muncul di sini.">
        <Suspense fallback={null}><Kinds {...props} /></Suspense>
      </ChooseRecord>
      <Suspense fallback={null}><ReversalsWaiting /></Suspense>
    </>
  );
}
