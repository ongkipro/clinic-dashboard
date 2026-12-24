// Laporkan Keluhan (UX-28, PR-43, CLIN-024; T-057): a complaint from today's visit at the branch. `?visit=`
// preselects the patient (from the visit pages); the central CS chooses the branch (`?cabang=`). Handlers and
// other flaggers alike; the therapist and others get the permission state.
import type { Metadata } from "next";
import { UserSearch } from "lucide-react";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { loadFlag } from "../data";
import { FlagForm } from "../forms";

export const metadata: Metadata = { title: "Laporkan Keluhan — Clinic Dashboard" };

const TITLE = "Laporkan Keluhan";
const BACK = { label: "Keluhan", href: "/keluhan" };
const time = (iso: string) => new Intl.DateTimeFormat("id-ID", { timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(iso));

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadFlag(typeof q.cabang === "string" ? q.cabang : null);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <><PageTitle title={TITLE} /><PermissionState object="keluhan" page="/keluhan" role={d.role} /></>;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const kinds: ("klinis" | "layanan")[] = d.role === "manager" ? ["layanan"] : ["klinis", "layanan"];
  const visits = d.options.visits.map((v) => ({ ...v, time: time(v.checked_in_at) }));
  const branch = <BranchSelect ctx={d.ctx} branches={d.branches} active={d.options.branch_id} path="/keluhan/baru" />;
  if (visits.length === 0) {
    return (
      <ListPage as="section" title={TITLE} back={BACK} subtitle="Laporan diteruskan ke tim yang menangani." branch={branch}
        state={{ kind: "empty", message: `Belum ada kunjungan hari ini di ${d.options.branch_name}. Untuk pasien yang tidak datang hari ini, cari pasiennya.`, action: "Cari Pasien", actionHref: "/keluhan/lapor" }} />
    );
  }
  return (
    <>
      <PageTitle title={TITLE} back={BACK} subtitle={`Pasien kunjungan hari ini di ${d.options.branch_name}`} secondary={[{ label: "Cari Pasien Lain", href: "/keluhan/lapor", icon: <UserSearch /> }]} />
      <div className="flex min-w-0 empty:hidden">{branch}</div>
      {/* one form per branch: a patient of the branch before it never stays chosen */}
      <FlagForm key={d.options.branch_id} ctx={d.ctx} visits={visits} preset={typeof q.visit === "string" ? q.visit : null} kinds={kinds}
        pharmacist={d.role === "pharmacist"} branch={d.branches.length ? d.options.branch_id : null} targets={d.targets} />
    </>
  );
}

export default function BaruPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
