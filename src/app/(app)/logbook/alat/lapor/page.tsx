// Laporkan Alat Bermasalah (/logbook/alat/lapor; migration 0367): doctor, nurse, therapist or manager at the active branch. ?alat= fills the device in,
// ?dari=ruang goes back to Ruang Tindakan, ?dari=<visit id> to the treatment it was opened from (that page itself refuses a visit of another branch).
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { loadDevices, REPORTERS } from "../data";
import { ReportForm } from "../forms";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata: Metadata = { title: "Laporkan Alat Bermasalah" };
const TITLE = "Laporkan Alat Bermasalah";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const p = await loadDevices();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden" || (p.kind === "ok" && !REPORTERS.has(p.ctx.r)))
    return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "laporan alat bermasalah", roles: [...REPORTERS] as Role[], role: p.kind === "ok" ? p.ctx.r : p.role }} />;
  if (p.kind === "no-branch" || p.kind === "choose" /* nobody who reports reads every branch */) return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const devices = p.d.devices.filter((x) => x.active);
  const device = devices.find((x) => x.id === q.alat)?.id;
  const visit = typeof q.dari === "string" && UUID.test(q.dari) ? q.dari : null;
  const back = q.dari === "ruang" || visit ? { label: "Ruang Tindakan", href: visit ? `/ruang/${visit}` : "/ruang" } : device ? { label: "Kartu Alat", href: `/logbook/alat/${device}` } : { label: "Kartu Alat", href: "/logbook/alat" };
  if (devices.length === 0) return <ListPage as="section" title={TITLE} back={back} state={{ kind: "empty", message: "Belum ada alat aktif di cabang ini." }} />;
  return (
    <>
      <PageTitle title={TITLE} subtitle={p.branch.name} back={back} />
      <ReportForm ctx={p.ctx} branch={p.branch.id} devices={devices.map((x) => ({ id: x.id, name: x.label }))} device={device} back={back.href} />
    </>
  );
}

export default function ReportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Kartu Alat", href: "/logbook/alat" }} /><LoadingList rows={3} /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
