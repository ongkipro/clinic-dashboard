// Catat Insiden (UX-28 ▸ Insiden, PR-82; T-068): a reporter records an incident at the active branch, a clinic-wide role at the branch it picks. Its own
// page: the two texts need room on a phone. The auditor reads the register only. ?tindakan= (a stopped treatment) and ?keluhan= (a clinical
// complaint) fill the form in (0227); nothing is stored before Simpan Laporan.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../../../components/ui/states";
import { AskBranch } from "../../../pembelian/frame";
import { loadReport } from "../data";
import { ReportForm } from "../forms";
import { listHref } from "../labels";

export const metadata: Metadata = { title: "Catat Insiden" };
const TITLE = "Catat Insiden";
const BACK = { label: "Insiden Keselamatan Pasien", href: "/keluhan/insiden" };

type Q = Promise<Record<string, string | string[] | undefined>>;
async function Body({ searchParams }: { searchParams: Q }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  const d = await loadReport({ cabang: one("cabang"), tindakan: one("tindakan"), keluhan: one("keluhan") });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind === "choose") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "rows" }}><AskBranch branches={d.branches} path="/keluhan/insiden/baru" keep={{ tindakan: one("tindakan"), keluhan: one("keluhan") }} ask="Di cabang mana kejadiannya?" about="Insiden dicatat per cabang." /></ListPage>;
  if (d.kind !== "ok") return <PermissionState title={TITLE} object="pencatatan insiden" page="/keluhan/insiden" role={d.kind === "forbidden" ? d.role : undefined} />;
  return (
    <>
      <PageTitle title={TITLE} back={{ ...BACK, href: listHref(d.ctx, d.branch.id) }} subtitle={d.branch.name} />
      {d.branches.length > 1 && <div className="flex min-w-0"><BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch.id} path="/keluhan/insiden/baru" /></div>}
      {d.from === null && <p role="status" className="m-0 text-sm text-muted-foreground">Data tindakan atau keluhan tidak dapat diambil. Isi laporan ini sendiri.</p>}
      {d.from?.recorded && <p role="status" className="m-0 text-sm text-warning">Kejadian ini sudah pernah dicatat sebagai insiden. Simpan lagi hanya bila ini kejadian lain.</p>}
      <ReportForm key={d.branch.id} ctx={d.ctx} branch={d.branch.id} patients={d.patients} now={d.now} from={d.from} />
    </>
  );
}

export default function CatatInsidenPage({ searchParams }: { searchParams: Q }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={3} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
